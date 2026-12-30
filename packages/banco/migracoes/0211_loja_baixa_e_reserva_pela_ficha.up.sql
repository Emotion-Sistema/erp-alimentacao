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
          nums[pos] := num / g;
          dens[pos] := den / g;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  -- Arredonda cada soma uma vez, em 4 casas, meio para cima (q4DaFracao); fica só o positivo.
  FOR pos IN 1 .. coalesce(array_length(chaves, 1), 0) LOOP
    num := floor((2 * nums[pos] * 10000 + dens[pos]) / (2 * dens[pos]));
    IF num > 0 THEN
      k := split_part(chaves[pos], ':', 1);
      ingrediente_id := CASE WHEN left(k, 1) = 'i' THEN substr(k, 2)::int END;
      preparo_id := CASE WHEN left(k, 1) = 'p' THEN substr(k, 2)::int END;
      area := split_part(chaves[pos], ':', 2);
      quantidade := (num / 10000)::numeric(16, 4);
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
