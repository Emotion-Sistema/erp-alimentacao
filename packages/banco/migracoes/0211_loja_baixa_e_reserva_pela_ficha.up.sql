-- Segurança S5 do papel da loja pública (erp_loja), 30/12/2026, RC-01 e RC-09 (decisão 0059, adendo S5).
-- Condição: alguém executar SQL como erp_loja (processo da loja invadido ou injeção).
--
-- O furo (limites L1 e L2 da S4, revisão do PR 760): a baixa e a reserva que a loja grava no envio e no "Pagar" do próprio
-- pedido online não eram conferidas contra a ficha técnica. A loja podia:
--   - reservar a mais (uma reserva gigante segura o livre para venda do item por até 1 hora, e o balcão para de vendê-lo);
--   - baixar zero (a rodada vai para a cozinha sem baixar o estoque) ou baixar a mais.
-- Agora o banco faz a conta da ficha, como o código faz (montarConsumo em pedidos.ts, consumosDasFichas e analisarFichas em
-- fichas.ts e fichas-comum.ts), e confere, no fim da transação:
--   - a reserva que a loja grava: as linhas são EXATAMENTE o que a ficha da rodada pede (item do estoque, área, quantidade);
--   - a rodada que a loja manda para a cozinha: as linhas de saída da baixa são EXATAMENTE o que a ficha pede (sem a passagem
--     automática do guardado, que fecha em zero, 0208); sem nada a baixar, sem baixa.
-- A conta (loja_consumo_da_rodada), item a item vivo da rodada:
--   - as partes: no combo, o produto e o tamanho de cada opção escolhida; senão, o produto e o tamanho escolhido; cada parte
--     vezes a quantidade do item; a área da parte é a do tipo de produção do produto da parte;
--   - os adicionais escolhidos: a quantidade do adicional vezes a do item; a área é a do tipo do produto do item (no combo,
--     nenhuma);
--   - a ficha de cada parte: a do tamanho, se o tamanho tem ficha ativa; senão, a do produto; a do adicional. Sem ficha: sem
--     baixa. Ficha desligada, sem versão, com pendência anotada, sem itens, sem rendimento, item sem quantidade, ingrediente
--     ou preparo desligado, preparo incompleto, preparo circular ou mais de 8 níveis, ou o que ela descreve fora do cardápio:
--     sem baixa (a "ficha pendente" do código);
--   - o consumo direto da ficha (cada ingrediente ou preparo da versão atual, somado, dividido pelo rendimento) vezes as vezes
--     do alvo, em fração exata; a área sem a do alvo é a do ingrediente (ou a do preparo no estoque, ou cozinha);
--   - somado por item do estoque e área em fração exata, arredondado UMA vez em 4 casas (meio para cima); fica só o positivo.
-- A escolha do item tem de ter preço no cardápio do delivery (loja_preco_do_item, 0078): o código recusa a que não tem.
-- ATENÇÃO (S5-H2): esta conta é a MESMA do código. Mudar a regra da baixa em pedidos.ts, fichas.ts ou fichas-comum.ts pede
-- mudar estas funções numa migração nova (senão loja-baixa-e-reserva-pela-ficha.teste.ts fica vermelho e, no ar, a loja para de
-- vender o que mudou). A conta usa a ficha de agora (S5-H1): uma ficha salva no meio de um "Pagar" pode recusá-lo, sem gravar nada.
-- Nada se apaga (RC-17); só funções e gatilhos novos. A volta (.down.sql) tira exatamente eles, sem tocar em dado.

SET LOCAL lock_timeout = '5s';

-- A fração exata num / den em dez-milésimos, meio para cima (q4DaFracao e Fracao.arredondado do código: o módulo e o sinal
-- de volta). Divisão INTEIRA (div), nunca floor(x / y): com denominadores grandes (somas de muitas frações), a divisão do numeric
-- arredonda o quociente antes do floor e erra (revisão do PR 764, L3: floor((2 x 3 x d - 1) / 2d) dá 3; div dá 2). E vezes 0,0001
-- (exato), nunca / 10000: com um quociente grande, a divisão do numeric corta as casas.
CREATE FUNCTION loja_fracao_em_q4(p_num numeric, p_den numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT sign(p_num) * div(2 * abs(p_num) * 10000 + p_den, 2 * p_den) * 0.0001
$$;
REVOKE ALL ON FUNCTION loja_fracao_em_q4(numeric, numeric) FROM PUBLIC;

-- A ficha está completa para a conta (o "completa" de analisarFichas): ativa, com a versão atual, sem pendência anotada, com
-- itens, rendimento e quantidade em todos; cada ingrediente ativo; cada preparo ativo e completo, sem voltar a si mesmo e com no
-- máximo 8 níveis (PROFUNDIDADE_MAXIMA, a contar da ficha de cima, nível 0).
CREATE FUNCTION loja_ficha_completa(p_ficha integer, p_nivel integer, p_caminho integer[]) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f record;
  x record;
BEGIN
  IF p_nivel >= 8 OR p_ficha = ANY (p_caminho) THEN
    RETURN false;
  END IF;
  SELECT y.id, y.ativo, y.versao_atual_id, v.rende INTO f FROM ficha y LEFT JOIN ficha_versao v ON v.id = y.versao_atual_id WHERE y.id = p_ficha;
  IF NOT FOUND OR NOT f.ativo OR f.versao_atual_id IS NULL OR f.rende IS NULL THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM ficha_pendencia d WHERE d.versao_id = f.versao_atual_id)
     OR NOT EXISTS (SELECT 1 FROM ficha_item i WHERE i.versao_id = f.versao_atual_id)
     OR EXISTS (SELECT 1 FROM ficha_item i WHERE i.versao_id = f.versao_atual_id AND i.quantidade IS NULL)
     OR EXISTS (SELECT 1 FROM ficha_item i LEFT JOIN ingrediente g ON g.id = i.ingrediente_id
                WHERE i.versao_id = f.versao_atual_id AND i.ingrediente_id IS NOT NULL AND g.ativo IS DISTINCT FROM true) THEN
    RETURN false;
  END IF;
  FOR x IN SELECT DISTINCT i.preparo_id FROM ficha_item i WHERE i.versao_id = f.versao_atual_id AND i.preparo_id IS NOT NULL LOOP
    IF NOT loja_ficha_completa(x.preparo_id, p_nivel + 1, p_caminho || p_ficha) THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loja_ficha_completa(integer, integer, integer[]) FROM PUBLIC;

-- O que a ficha técnica da rodada pede do estoque, como o envio e a reserva do código calculam (paraBaixar de montarConsumo).
CREATE FUNCTION loja_consumo_da_rodada(p_rodada integer)
RETURNS TABLE (ingrediente_id integer, preparo_id integer, area text, quantidade numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  pr record;
  pt record;
  al record;
  c record;
  fid integer;
  fora boolean;
  chaves text[] := '{}';
  nums numeric[] := '{}';
  dens numeric[] := '{}';
  k text;
  pos integer;
  num numeric;
  den numeric;
  g numeric;
  ar text;
BEGIN
  FOR i IN SELECT x.id, x.produto_id, x.quantidade, x.escolha FROM pedido_item x WHERE x.rodada_id = p_rodada AND x.removido_em IS NULL ORDER BY x.id LOOP
    -- A escolha que o código recusaria não tem conta: a conferência recusa (o envio e a reserva do código também falham).
    IF loja_preco_do_item(i.produto_id, i.escolha) IS NULL THEN
      RAISE EXCEPTION 'A escolha do item % não tem preço no cardápio do delivery.', i.id USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT p.id, p.combo, t.area INTO pr FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = i.produto_id;
    -- Os alvos do item: as partes (no combo, as opções escolhidas) e os adicionais.
    FOR al IN
      SELECT a.tipo, a.alvo, a.produto_tamanho, a.vezes, a.area FROM (
        -- Parte do produto comum: o produto e o tamanho escolhido.
        SELECT 'parte'::text AS tipo, pr.id AS alvo, nullif(i.escolha ->> 'tamanhoId', '')::int AS produto_tamanho, i.quantidade::numeric AS vezes, pr.area AS area
        WHERE NOT pr.combo
        UNION ALL
        -- Partes do combo: o produto e o tamanho de cada opção escolhida.
        SELECT 'parte', o.produto_id, o.tamanho_id, i.quantidade::numeric, t.area
        FROM jsonb_array_elements(CASE WHEN pr.combo THEN i.escolha -> 'combo' ELSE '[]'::jsonb END) e
        JOIN combo_opcao o ON o.id = (e ->> 'opcaoId')::int
        JOIN produto op ON op.id = o.produto_id LEFT JOIN tipo_producao t ON t.id = op.tipo_producao_id
        UNION ALL
        -- Os adicionais: a quantidade dele vezes a do item; a área do item (no combo, nenhuma).
        SELECT 'adicional', (e ->> 'id')::int, NULL::int, (e ->> 'quantidade')::numeric * i.quantidade, CASE WHEN pr.combo THEN NULL ELSE pr.area END
        FROM jsonb_array_elements(coalesce(nullif(i.escolha -> 'adicionais', 'null'::jsonb), '[]'::jsonb)) e
      ) a
    LOOP
      -- A ficha ativa do alvo (a de menor número, como fichasAtivas): a do tamanho, se houver; senão, a do produto.
      fid := NULL;
      IF al.tipo = 'parte' AND al.produto_tamanho IS NOT NULL THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'tamanho' AND f.tamanho_id = al.produto_tamanho;
        IF fid IS NOT NULL THEN
          SELECT NOT (z.ativo AND p.ativo) INTO fora FROM produto_tamanho z JOIN produto p ON p.id = z.produto_id WHERE z.id = al.produto_tamanho;
        END IF;
      END IF;
      IF fid IS NULL AND al.tipo = 'parte' THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'produto' AND f.produto_id = al.alvo;
        IF fid IS NOT NULL THEN
          SELECT NOT p.ativo INTO fora FROM produto p WHERE p.id = al.alvo;
        END IF;
      ELSIF al.tipo = 'adicional' THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'adicional' AND f.adicional_id = al.alvo;
        IF fid IS NOT NULL THEN
          SELECT NOT (a.ativo AND g.ativo) INTO fora FROM adicional a JOIN grupo_adicional g ON g.id = a.grupo_id WHERE a.id = al.alvo;
        END IF;
      END IF;
      -- Sem ficha, ou com pendência, ou fora do cardápio: sem baixa (o código grava "sem_ficha" ou "ficha_pendente").
      IF fid IS NULL OR fora IS DISTINCT FROM false OR NOT loja_ficha_completa(fid, 0, '{}') THEN
        CONTINUE;
      END IF;
      -- O consumo direto da versão atual: cada ingrediente ou preparo somado, dividido pelo rendimento, vezes as vezes do alvo.
      FOR c IN
        SELECT y.ingrediente_id, y.preparo_id, sum(y.quantidade) AS q, v.rende
        FROM ficha f JOIN ficha_versao v ON v.id = f.versao_atual_id JOIN ficha_item y ON y.versao_id = v.id
        WHERE f.id = fid GROUP BY y.ingrediente_id, y.preparo_id, v.rende
      LOOP
        ar := al.area;
        IF ar IS NULL THEN
          IF c.ingrediente_id IS NOT NULL THEN
            SELECT g.area_estoque INTO ar FROM ingrediente g WHERE g.id = c.ingrediente_id;
          ELSE
            ar := coalesce((SELECT e.area_preparo FROM estoque_item e WHERE e.preparo_id = c.preparo_id), 'cozinha');
          END IF;
        END IF;
        -- Fração exata: (soma x 10000 x vezes) / (rendimento x 10000).
        num := c.q * 10000 * al.vezes;
        den := c.rende * 10000;
        IF num = 0 THEN
          CONTINUE;
        END IF;
        k := coalesce('i' || c.ingrediente_id, 'p' || c.preparo_id) || ':' || ar;
        pos := array_position(chaves, k);
        IF pos IS NULL THEN
          chaves := chaves || k;
          nums := nums || num;
          dens := dens || den;
        ELSE
          num := nums[pos] * den + num * dens[pos];
          den := dens[pos] * den;
          g := gcd(num, den);
          nums[pos] := div(num, g);
          dens[pos] := div(den, g);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  -- Arredonda cada soma uma vez, em 4 casas, meio para cima (q4DaFracao); fica só o positivo.
  FOR pos IN 1 .. coalesce(array_length(chaves, 1), 0) LOOP
    num := loja_fracao_em_q4(nums[pos], dens[pos]);
    IF num > 0 THEN
      k := split_part(chaves[pos], ':', 1);
      ingrediente_id := CASE WHEN left(k, 1) = 'i' THEN substr(k, 2)::int END;
      preparo_id := CASE WHEN left(k, 1) = 'p' THEN substr(k, 2)::int END;
      area := split_part(chaves[pos], ':', 2);
      quantidade := num::numeric(16, 4);
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION loja_consumo_da_rodada(integer) FROM PUBLIC;

-- A conta da rodada por item do estoque (o número do item; o que ainda não tem item fica sem número e nunca bate).
CREATE FUNCTION loja_consumo_por_item(p_rodada integer) RETURNS TABLE (item_id integer, area text, quantidade numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT e.id, c.area, c.quantidade FROM loja_consumo_da_rodada(p_rodada) c
  LEFT JOIN estoque_item e ON (c.ingrediente_id IS NOT NULL AND e.ingrediente_id = c.ingrediente_id) OR (c.preparo_id IS NOT NULL AND e.preparo_id = c.preparo_id)
$$;
REVOKE ALL ON FUNCTION loja_consumo_por_item(integer) FROM PUBLIC;

-- 1. A reserva que a loja grava (no fim da transação): as linhas são exatamente o que a ficha da rodada pede.
CREATE FUNCTION loja_reserva_pela_ficha() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (
       (SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(NEW.rodada_id) c
        EXCEPT SELECT l.item_id, l.area, l.quantidade FROM estoque_reserva_linha l WHERE l.reserva_id = NEW.id)
       UNION ALL
       (SELECT l.item_id, l.area, l.quantidade FROM estoque_reserva_linha l WHERE l.reserva_id = NEW.id
        EXCEPT SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(NEW.rodada_id) c)) THEN
    RAISE EXCEPTION 'A loja pública só reserva o que a ficha técnica do pedido pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_reserva_pela_ficha() FROM PUBLIC;

-- 2. A rodada que a loja manda para a cozinha (no fim da transação): a saída da baixa é exatamente o que a ficha pede (as linhas
--    que não são a passagem automática, por item e área); sem nada a baixar, sem baixa. Só o pedido online da loja (o resto, a
--    0182 recusa antes de chegar aqui).
CREATE FUNCTION loja_so_o_proprio_baixa_pela_ficha() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
BEGIN
  -- Só o evento do envio (a rodada que a loja abre também entra na fila, no INSERT, e sai aqui).
  IF NEW.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  SELECT y.id, y.estado, y.movimento_id, y.pedido_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' OR NOT loja_pedido_e_da_loja(r.pedido_id, true) THEN
    RETURN NULL;
  END IF;
  IF r.movimento_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM loja_consumo_da_rodada(r.id)) THEN
      RAISE EXCEPTION 'A loja pública só manda para a cozinha com a baixa que a ficha técnica do pedido pede.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NULL;
  END IF;
  IF EXISTS (
       (SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(r.id) c
        EXCEPT SELECT l.item_id, l.area, -sum(l.quantidade) FROM estoque_movimento_linha l WHERE l.movimento_id = r.movimento_id AND NOT l.automatica GROUP BY 1, 2)
       UNION ALL
       (SELECT l.item_id, l.area, -sum(l.quantidade) FROM estoque_movimento_linha l WHERE l.movimento_id = r.movimento_id AND NOT l.automatica GROUP BY 1, 2
        EXCEPT SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(r.id) c)) THEN
    RAISE EXCEPTION 'A loja pública só manda para a cozinha com a baixa que a ficha técnica do pedido pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_so_o_proprio_baixa_pela_ficha() FROM PUBLIC;

CREATE CONSTRAINT TRIGGER loja_reserva_pela_ficha AFTER INSERT ON estoque_reserva DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_reserva_pela_ficha();
-- Na rodada, o MESMO evento dos outros adiados dela (INSERT ou UPDATE da coluna estado; senha-do-dia.teste.ts confere). O nome
-- vem depois de loja_so_o_proprio (0182) e antes da senha do balcão (ultima_trava_senha_do_balcao): só lê, nenhuma trava.
CREATE CONSTRAINT TRIGGER loja_so_o_proprio_baixa_pela_ficha AFTER INSERT OR UPDATE OF estado ON pedido_rodada DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio_baixa_pela_ficha();

-- 3. O alerta da conferência da ficha (revisão do PR 764, L2 e S5-H1): o "Pagar" recusado por ela tenta mais uma vez sozinho;
--    recusado de novo, a gerência recebe este alerta (como o do preço divergente) e o cliente, "O cardápio mudou agora". A
--    conferência dos avisos da loja (0198, 0199) passa a aceitar o tipo novo, com o texto do código; o resto, letra por letra.
CREATE OR REPLACE FUNCTION aviso_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := NEW.dados;
  v_chaves text[];
  v_cargos text[];
  v_turno boolean;
  v_alerta boolean;
  ok boolean := false;
  v_mesa text;
  v_rotulo text;
  v_sufixo text;
  v_item integer;
  v_area text;
  v_nome text;
  v_lugar text;
  v_pedido integer;
  v_cheio boolean;
  v_mov bigint;
  v_motivos text[];
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR NEW.para_usuario_id IS NOT NULL OR NEW.criado_em IS DISTINCT FROM now()
     OR NEW.para_cargos IS NULL OR array_position(NEW.para_cargos, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(k ORDER BY k COLLATE "C"), '{}') INTO v_chaves FROM jsonb_object_keys(d) k;
  SELECT coalesce(array_agg(DISTINCT c COLLATE "C" ORDER BY c COLLATE "C"), '{}') INTO v_cargos FROM unnest(NEW.para_cargos) c;
  IF cardinality(v_cargos) <> cardinality(NEW.para_cargos) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Aviso do turno (criarAviso) ou alerta de 7 dias (criarAlerta), como o código grava.
  v_turno := NEW.natureza = 'operacional' AND NEW.expira_em IS NOT DISTINCT FROM fim_do_aviso(NEW.unidade_id, now());
  v_alerta := NEW.natureza = 'alerta' AND NEW.expira_em IS NOT DISTINCT FROM now() + make_interval(days => 7);

  IF NEW.tipo IN ('mesa.chamado', 'mesa.cliente_encerrou') THEN
    -- O nome da mesa no começo do texto ("Mesa", "Mesa 4", "Mesa 4 (Varanda)"), como mesaDoCodigo/nomeDaMesa.
    IF NEW.tipo = 'mesa.chamado' THEN
      -- Como avisoDoChamado (mesa-qr.ts, PR 710): o motivo (o último), os motivos juntos quando são mais de um, e, com o
      -- celular, a sessão, o pedido e o chamado (o evento "chamou" gravado nesta transação).
      v_mesa := CASE WHEN jsonb_typeof(d -> 'mesa') = 'string' THEN d ->> 'mesa' END;
      IF v_chaves @> ARRAY['motivos'] THEN
        v_motivos := CASE WHEN jsonb_typeof(d -> 'motivos') = 'array' AND jsonb_array_length(d -> 'motivos') BETWEEN 2 AND 3
                            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d -> 'motivos') x(e) WHERE jsonb_typeof(x.e) <> 'string')
                          THEN ARRAY(SELECT x.e #>> '{}' FROM jsonb_array_elements(d -> 'motivos') WITH ORDINALITY x(e, n) ORDER BY x.n) END;
      ELSE
        v_motivos := ARRAY[d ->> 'motivo'];
      END IF;
      ok := v_motivos IS NOT NULL AND jsonb_typeof(d -> 'motivo') = 'string' AND v_motivos[cardinality(v_motivos)] = d ->> 'motivo'
        AND v_motivos <@ ARRAY['ajustar', 'conta', 'outro']
        AND cardinality(v_motivos) = (SELECT count(DISTINCT x) FROM unnest(v_motivos) x);
      IF v_chaves = ARRAY['mesa', 'motivo'] THEN
        v_rotulo := 'um cliente';
        -- Sem ter entrado: um por mesa e motivo a cada 5 minutos ("Pedir a conta": 30 s) e, com um chamado da mesa sem celular
        -- ainda em aberto (sem resposta, de qualquer motivo), é o mesmo chamado (a mesma regra do código, sob a trava dele;
        -- 0199, regra 2 do responsável e revisão do PR 735, B2 e L3).
        ok := ok AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = NEW.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados ->> 'mesa' = v_mesa
                            AND a.dados ->> 'motivo' = d ->> 'motivo' AND NOT (a.dados ? 'sessaoId')
                            AND a.criado_em > now() - CASE WHEN d ->> 'motivo' = 'conta' THEN interval '30 seconds' ELSE interval '5 minutes' END)
          AND NOT mesa_sem_entrar_em_aberto(NEW.unidade_id, v_mesa);
      ELSIF v_chaves IN (ARRAY['chamadoId', 'mesa', 'motivo', 'pedidoId', 'sessaoId'], ARRAY['chamadoId', 'mesa', 'motivo', 'motivos', 'pedidoId', 'sessaoId']) THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number' AND jsonb_typeof(d -> 'chamadoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND q.mesa = v_mesa AND p.unidade_id = NEW.unidade_id
          -- O chamado deste aviso: o "chamou" deste celular gravado nesta transação, de um dos motivos.
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.id::text = d ->> 'chamadoId' AND e.sessao_id = s.id AND e.tipo = 'chamou'
                        AND e.motivo = ANY (v_motivos) AND e.em >= now())
          -- Cada motivo junto: um "chamou" deste celular depois do último "Atendi".
          AND NOT EXISTS (SELECT 1 FROM unnest(v_motivos) mo WHERE NOT EXISTS (
                SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'chamou' AND e.motivo = mo
                  AND e.id > coalesce((SELECT max(t.id) FROM mesa_sessao_evento t WHERE t.sessao_id = s.id AND t.tipo = 'atendido'), 0)));
        ok := ok AND v_rotulo IS NOT NULL;
      ELSE
        ok := false;
      END IF;
      -- 0199 (H-G4-3, decidida pelo responsável em 30/12/2026): o aviso do chamado sai "normal"; o urgente é o degrau 2 do
      -- escalonamento, que o worker grava.
      -- Aceita também "urgente" (revisão do PR 735, 2ª rodada, L1): o atualizador migra o banco antes de trocar os apps, e a loja
      -- de antes grava "urgente"; sem isso, o "Chamar o atendente" quebrava até a loja nova subir (ou para sempre, se a
      -- atualização voltasse só os apps). O resto da conferência (cargos, texto, dados, janela) é o mesmo.
      ok := ok AND NEW.prioridade IN ('normal', 'urgente') AND EXISTS (SELECT 1 FROM mesa_qr q WHERE q.unidade_id = NEW.unidade_id AND q.mesa = v_mesa);
      v_sufixo := ': ' || v_rotulo || ' chamou o atendente ('
        || (SELECT string_agg(CASE x.mo WHEN 'ajustar' THEN 'ajustar o pedido' WHEN 'conta' THEN 'pedir a conta' ELSE 'outra coisa' END, ' + ' ORDER BY x.n)
            FROM unnest(v_motivos) WITH ORDINALITY x(mo, n)) || ').';
    ELSE
      IF v_chaves = ARRAY['pedidoId', 'sessaoId'] THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'encerrou' AND e.em >= now());
      END IF;
      ok := v_rotulo IS NOT NULL AND NEW.prioridade = 'informativo';
      v_sufixo := ': ' || v_rotulo || ' pediu para confirmar o pedido com o atendente.';
    END IF;
    ok := ok AND v_turno AND v_cargos = ARRAY['atendente', 'supervisor']
      AND length(NEW.texto) > length(v_sufixo) AND right(NEW.texto, length(v_sufixo)) = v_sufixo
      AND left(NEW.texto, length(NEW.texto) - length(v_sufixo)) ~ '^Mesa( [0-9]{1,4}( \([^()[:cntrl:]]{1,40}\))?)?$';

  ELSIF NEW.tipo = 'clube_mesa_funcionario' THEN
    ok := v_alerta AND NEW.prioridade = 'normal' AND v_cargos = ARRAY['dono', 'gerente_geral', 'programador']
      AND v_chaves = ARRAY['contaId', 'pedidoId'] AND jsonb_typeof(d -> 'contaId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'string'
      AND EXISTS (SELECT 1 FROM pedido p WHERE p.id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id AND p.mesa IS NOT NULL)
      AND EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id::text = d ->> 'contaId')
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'clube_mesa_funcionario' AND a.dados ->> 'pedidoId' = d ->> 'pedidoId'
                        AND a.dados ->> 'contaId' = d ->> 'contaId' AND a.criado_em > now() - interval '1 day')
      AND NEW.texto = 'Clube E-MOTION: a conta nº ' || (d ->> 'contaId') || ', ligada a alguém da equipe, usou o Clube pelo QR Code da mesa fora do serviço (pedido '
        || (d ->> 'pedidoId') || '). Veja em "Clube: membros", na visão "Comandas do Clube".';

  ELSIF NEW.tipo = 'loja_online.preco_divergente' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su)
      AND v_chaves = ARRAY['itens'] AND jsonb_typeof(d -> 'itens') = 'array' AND jsonb_array_length(d -> 'itens') BETWEEN 1 AND 100
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(d -> 'itens') x(e)
        WHERE jsonb_typeof(x.e) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(x.e) k) <> ARRAY['produtoId', 'unitarioCentavos']
           OR jsonb_typeof(x.e -> 'produtoId') <> 'number' OR jsonb_typeof(x.e -> 'unitarioCentavos') <> 'number'
           OR (x.e ->> 'produtoId') !~ '^[1-9][0-9]{0,8}$' OR (x.e ->> 'unitarioCentavos') !~ '^[0-9]{1,9}$'
           OR NOT EXISTS (SELECT 1 FROM produto pr WHERE pr.id = (CASE WHEN (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$' THEN (x.e ->> 'produtoId')::integer END)))
      AND NEW.texto = 'A loja online recusou um pedido porque o preço calculado pelo sistema não conferiu com o banco (produtos '
        || (SELECT string_agg(t.id, ', ' ORDER BY t.n) FROM (
              SELECT x.e ->> 'produtoId' AS id, min(x.n) AS n FROM jsonb_array_elements(d -> 'itens') WITH ORDINALITY x(e, n) GROUP BY 1) t)
        || '). Nada foi cobrado. Avise o suporte do sistema.';

  ELSIF NEW.tipo = 'loja_online.ficha_divergente' THEN
    -- Revisão do PR 764 (L2 e S5-H1): o "Pagar" que a conferência da ficha (0211) recusou duas vezes seguidas. Só os números dos
    -- produtos (nenhum dado do cliente), sem repetir, cada um existindo; o texto do código (textoDaFichaDivergente).
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su)
      AND v_chaves = ARRAY['produtos'] AND jsonb_typeof(d -> 'produtos') = 'array' AND jsonb_array_length(d -> 'produtos') BETWEEN 1 AND 100
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(d -> 'produtos') x(e)
        WHERE jsonb_typeof(x.e) <> 'number' OR (x.e #>> '{}') !~ '^[1-9][0-9]{0,8}$'
           OR NOT EXISTS (SELECT 1 FROM produto pr WHERE pr.id = (CASE WHEN (x.e #>> '{}') ~ '^[1-9][0-9]{0,8}$' THEN (x.e #>> '{}')::integer END)))
      AND (SELECT count(DISTINCT x.e) FROM jsonb_array_elements(d -> 'produtos') x(e)) = jsonb_array_length(d -> 'produtos')
      AND NEW.texto = 'A loja online recusou um pedido duas vezes seguidas porque a reserva ou a baixa do estoque calculada pelo sistema não conferiu com a ficha técnica no banco (produtos '
        || (SELECT string_agg(x.e #>> '{}', ', ' ORDER BY x.n) FROM jsonb_array_elements(d -> 'produtos') WITH ORDINALITY x(e, n))
        || '). Nada foi cobrado. Confira se a ficha mudou nesse instante; se não, avise o suporte do sistema.';

  ELSIF NEW.tipo = 'loja_online.codigo_fusivel' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su) AND v_chaves = '{}'
      AND NEW.texto = 'Muitos códigos de entrada pedidos na loja online: a entrada por código parou por até 10 minutos. Pode ser um ataque à loja. Quem já entrou e o pedido sem conta seguem normais.'
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'loja_online.codigo_fusivel'
                        AND a.criado_em >= date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00'));

  ELSIF NEW.tipo IN ('estoque.repor', 'estoque.emergencia', 'estoque.esgotado', 'estoque.usando_guardado', 'estoque.abastecer') THEN
    v_item := CASE WHEN jsonb_typeof(d -> 'itemId') = 'number' AND (d ->> 'itemId') ~ '^[1-9][0-9]{0,8}$' THEN (d ->> 'itemId')::integer END;
    v_area := CASE WHEN jsonb_typeof(d -> 'area') = 'string' THEN d ->> 'area' END;
    v_lugar := CASE v_area WHEN 'cozinha' THEN 'Alimentos da cozinha' WHEN 'bebidas_salao' THEN 'Bebidas do salão' WHEN 'cafeteria' THEN 'Cafeteria'
                           WHEN 'sorvete' THEN 'Potes de sorvete (60 Sabores)' END;
    SELECT coalesce(i.nome, f.nome) INTO v_nome FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE e.id = v_item;
    -- O movimento da baixa do PRÓPRIO pedido online (o que a loja manda à cozinha), com o item do aviso.
    v_mov := CASE WHEN jsonb_typeof(d -> 'movimentoId') = 'string' AND (d ->> 'movimentoId') ~ '^[1-9][0-9]{0,17}$' THEN (d ->> 'movimentoId')::bigint END;
    SELECT CASE WHEN m.origem_id ~ '^[1-9][0-9]{0,8}$' THEN m.origem_id::integer END INTO v_pedido
    -- A baixa DESTA transação (revisão do PR 715, 2ª rodada, L1): o aviso de uma baixa antiga, repetido com outra quantidade,
    -- não passa.
    FROM estoque_movimento m WHERE m.id = v_mov AND m.tipo = 'consumo' AND m.origem_tipo = 'pedido'
      AND m.criado_em >= now() AND m.criado_em <= clock_timestamp();
    ok := v_turno AND v_nome IS NOT NULL AND v_lugar IS NOT NULL AND v_pedido IS NOT NULL
      AND NEW.unidade_id = (SELECT u.id FROM unidade u ORDER BY u.id LIMIT 1)
      AND (EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = v_mov AND mi.item_id = v_item)
           OR EXISTS (SELECT 1 FROM estoque_movimento_linha ml WHERE ml.movimento_id = v_mov AND ml.item_id = v_item))
      AND EXISTS (
        SELECT 1 FROM loja_pedido o JOIN pedido p0 ON p0.id = o.pedido_id
        WHERE o.pedido_id = v_pedido AND o.ponto_de_venda = 'online' AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
          AND p0.canal = 'delivery' AND p0.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
          AND (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
               OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                   AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.pedido_id = o.pedido_id AND p.forma = 'fatura_empresa'))))
      AND d ->> 'estado' IN ('saudavel', 'repor', 'emergencia', 'esgotado') AND jsonb_typeof(d -> 'estado') = 'string'
      AND jsonb_typeof(d -> 'acao') = 'string';
    -- Os dados para a gestão de compras (com as quantidades) e os "cegos" (sem quantidades, para quem cuida da área).
    v_cheio := v_chaves = ARRAY['abastecimento', 'acao', 'area', 'emUso', 'emergencia', 'estado', 'guardado', 'ingredienteId', 'itemId', 'movimentoId',
                                'paraRepor', 'preparoId', 'quantidade', 'saudavel', 'unidade']
      AND EXISTS (SELECT 1 FROM estoque_item e WHERE e.id = v_item
                    AND (d ->> 'ingredienteId') IS NOT DISTINCT FROM e.ingrediente_id::text AND (d ->> 'preparoId') IS NOT DISTINCT FROM e.preparo_id::text)
      AND jsonb_typeof(d -> 'unidade') = 'string' AND length(d ->> 'unidade') BETWEEN 1 AND 20
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['quantidade', 'emUso', 'guardado']) k WHERE jsonb_typeof(d -> k) <> 'string' OR (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$')
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['saudavel', 'emergencia', 'abastecimento', 'paraRepor']) k
                        WHERE jsonb_typeof(d -> k) NOT IN ('string', 'null') OR (jsonb_typeof(d -> k) = 'string' AND (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$'));
    v_cheio := coalesce(v_cheio, false);
    ok := ok AND CASE NEW.tipo
      WHEN 'estoque.repor' THEN NEW.prioridade = 'normal' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'repor' AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ')) = '"' || v_nome || '" entrou em reposição (' || v_lugar || '): há '
        AND substr(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha saudável -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Coloque na lista de compras\.$'
      WHEN 'estoque.emergencia' THEN NEW.prioridade = 'urgente' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'emergencia' AND d ->> 'acao' = 'comprar_agora'
        AND left(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '))
            = 'Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '
        AND substr(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Comprar agora\.$'
      WHEN 'estoque.esgotado' THEN NEW.prioridade = 'urgente' AND NOT v_cheio
        AND v_cargos = (SELECT array_agg(c ORDER BY c COLLATE "C") FROM unnest(ARRAY['gerente_geral', 'gerente'] || (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)) c)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'estado' = 'esgotado' AND d ->> 'acao' = 'ver_produtos_afetados'
        AND NEW.texto = '"' || v_nome || '" esgotou (' || v_lugar || '). Registre a entrada ou confira os produtos afetados.'
      WHEN 'estoque.usando_guardado' THEN NEW.prioridade IN ('urgente', 'normal', 'informativo') AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '))
            = 'Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '
        AND substr(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20} no guardado\. Coloque na lista de compras\.$'
      ELSE NEW.prioridade = 'normal' AND NOT v_cheio
        AND v_cargos = (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'acao' = 'confirmar_que_trouxe'
        AND NEW.texto = 'Abastecer a linha: trazer "' || v_nome || '" do guardado para o em uso (' || v_lugar || ').'
    END;
  END IF;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
