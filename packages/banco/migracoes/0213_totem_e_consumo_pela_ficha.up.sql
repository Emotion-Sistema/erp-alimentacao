-- Segurança S6, 30/12/2026, RC-01 e RC-09 (decisão 0059, adendo S6): o totem e o detalhamento do consumo pela ficha técnica.
-- Condição: alguém executar SQL como a loja pública (erp_loja) ou o totem (erp_totem), com o processo invadido.
--
-- Os furos (limites da S5, PR 764):
--   1. O totem reserva no "Pagar" pelo código, no papel dele, e a 0211 só conferia a reserva da loja: o totem invadido reservava
--      a mais (o livre para venda do item preso por até 25 minutos, o balcão parando de vender) ou zero.
--   2. O detalhamento do consumo (pedido_item_consumo, item a item e ficha a ficha) que a loja grava no envio não era
--      conferido: dentro do envio a loja gravava o que quisesse (na sondagem, 150000/1 no lugar de 150/1). O cancelamento não cria
--      estoque com isso (a devolução nunca passa do que a rodada tirou de cada lote: conferido em PostgreSQL real), mas a divisão
--      entre os itens e os relatórios que leem o detalhamento (custo por produto) ficavam errados. Gravar depois do envio já era
--      recusado ("A rodada já foi enviada: nada novo entra nela.").
--      O totem não grava o detalhamento (nem tem a permissão); o worker e a gestão gravam pelo código, em outro papel.
-- A correção:
--   - loja_consumo_do_item: o detalhamento que a ficha pede para UM item, linha por linha, como montarConsumo (pedidos.ts) grava
--     em pedido_item_consumo: cada alvo (parte, parte do combo, adicional) com a ficha dele, ou "sem_ficha", ou "ficha_pendente";
--     cada ingrediente ou preparo do consumo direto da ficha, em fração exata reduzida (o "exata") e arredondada (a quantidade).
--   - loja_consumo_da_rodada (0211) passa a somar desse detalhamento (uma conta só para a baixa, a reserva e o detalhamento).
--   - No fim da transação: o detalhamento que a loja grava para um item é EXATAMENTE o da ficha (as mesmas linhas, sem contar o
--     motivo da ficha pendente, que é o texto da pendência); e a reserva que o totem grava é EXATAMENTE a conta da ficha.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'
-- ou 'erp_totem'. Nada se apaga (RC-17); a volta (.down.sql) tira exatamente o que a ida pôs e devolve a conta da 0211.
-- ATENÇÃO (S5-H2): esta conta é a MESMA do código (montarConsumo); mudar uma pede mudar a outra numa migração nova.

SET LOCAL lock_timeout = '5s';

-- O detalhamento que a ficha pede para um item (as linhas de pedido_item_consumo que montarConsumo grava), na ordem dos alvos.
-- num/den: a fração exata reduzida (nula nas linhas sem baixa).
CREATE FUNCTION loja_consumo_do_item(p_item integer)
RETURNS TABLE (pedido_item_id integer, produto_id integer, adicional_id integer, ficha_id integer, ficha_versao_id integer,
               ingrediente_id integer, preparo_id integer, area text, num numeric, den numeric, sem_baixa text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  pr record;
  al record;
  c record;
  fid integer;
  fora boolean;
  g numeric;
  n numeric;
  d numeric;
BEGIN
  SELECT x.id, x.produto_id, x.quantidade, x.escolha INTO i FROM pedido_item x WHERE x.id = p_item AND x.removido_em IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- A escolha que o código recusaria não tem conta (o envio e a reserva do código também falham).
  IF loja_preco_do_item(i.produto_id, i.escolha) IS NULL THEN
    RAISE EXCEPTION 'A escolha do item % não tem preço no cardápio do delivery.', i.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT p.id, p.combo, t.area INTO pr FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = i.produto_id;
  FOR al IN
    SELECT a.tipo, a.alvo, a.produto, a.adicional, a.produto_tamanho, a.vezes, a.area FROM (
      -- Parte do produto comum: o produto e o tamanho escolhido.
      SELECT 1 AS ordem, 0::bigint AS n, 'parte'::text AS tipo, pr.id AS alvo, pr.id AS produto, NULL::int AS adicional,
             nullif(i.escolha ->> 'tamanhoId', '')::int AS produto_tamanho, i.quantidade::numeric AS vezes, pr.area AS area
      WHERE NOT pr.combo
      UNION ALL
      -- Partes do combo: o produto e o tamanho de cada opção escolhida, na ordem da escolha.
      SELECT 1, e.n, 'parte', o.produto_id, o.produto_id, NULL, o.tamanho_id, i.quantidade::numeric, t.area
      FROM jsonb_array_elements(CASE WHEN pr.combo THEN i.escolha -> 'combo' ELSE '[]'::jsonb END) WITH ORDINALITY e(x, n)
      JOIN combo_opcao o ON o.id = (e.x ->> 'opcaoId')::int
      JOIN produto op ON op.id = o.produto_id LEFT JOIN tipo_producao t ON t.id = op.tipo_producao_id
      UNION ALL
      -- Os adicionais: a quantidade dele vezes a do item; a área do item (no combo, nenhuma).
      SELECT 2, e.n, 'adicional', (e.x ->> 'id')::int, pr.id, (e.x ->> 'id')::int, NULL::int, (e.x ->> 'quantidade')::numeric * i.quantidade,
             CASE WHEN pr.combo THEN NULL ELSE pr.area END
      FROM jsonb_array_elements(coalesce(nullif(i.escolha -> 'adicionais', 'null'::jsonb), '[]'::jsonb)) WITH ORDINALITY e(x, n)
    ) a ORDER BY a.ordem, a.n
  LOOP
    -- A ficha ativa do alvo (a de menor número, como fichasAtivas): a do tamanho, se houver; senão, a do produto.
    fid := NULL;
    fora := NULL;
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
        SELECT NOT (a.ativo AND g2.ativo) INTO fora FROM adicional a JOIN grupo_adicional g2 ON g2.id = a.grupo_id WHERE a.id = al.alvo;
      END IF;
    END IF;
    pedido_item_id := i.id;
    produto_id := al.produto;
    adicional_id := al.adicional;
    -- Sem ficha: "sem_ficha". Com pendência ou fora do cardápio: "ficha_pendente" (com a ficha, sem a versão).
    IF fid IS NULL THEN
      ficha_id := NULL; ficha_versao_id := NULL; ingrediente_id := NULL; preparo_id := NULL; area := NULL; num := NULL; den := NULL;
      sem_baixa := 'sem_ficha';
      RETURN NEXT;
      CONTINUE;
    END IF;
    IF fora IS DISTINCT FROM false OR NOT loja_ficha_completa(fid, 0, '{}') THEN
      ficha_id := fid; ficha_versao_id := NULL; ingrediente_id := NULL; preparo_id := NULL; area := NULL; num := NULL; den := NULL;
      sem_baixa := 'ficha_pendente';
      RETURN NEXT;
      CONTINUE;
    END IF;
    -- O consumo direto da versão atual: cada ingrediente ou preparo somado, dividido pelo rendimento, vezes as vezes do alvo.
    FOR c IN
      SELECT y.ingrediente_id AS ing, y.preparo_id AS prep, sum(y.quantidade) AS q, v.rende, v.id AS versao
      FROM ficha f JOIN ficha_versao v ON v.id = f.versao_atual_id JOIN ficha_item y ON y.versao_id = v.id
      WHERE f.id = fid GROUP BY y.ingrediente_id, y.preparo_id, v.rende, v.id
    LOOP
      ficha_id := fid;
      ficha_versao_id := c.versao;
      ingrediente_id := c.ing;
      preparo_id := c.prep;
      area := al.area;
      IF area IS NULL THEN
        IF c.ing IS NOT NULL THEN
          SELECT x.area_estoque INTO area FROM ingrediente x WHERE x.id = c.ing;
        ELSE
          area := coalesce((SELECT e.area_preparo FROM estoque_item e WHERE e.preparo_id = c.prep), 'cozinha');
        END IF;
      END IF;
      -- Fração exata reduzida: (soma x 10000 x vezes) / (rendimento x 10000).
      n := round(c.q * 10000 * al.vezes, 0);
      d := round(c.rende * 10000, 0);
      g := gcd(n, d);
      num := div(n, g);
      den := div(d, g);
      sem_baixa := NULL;
      RETURN NEXT;
    END LOOP;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION loja_consumo_do_item(integer) FROM PUBLIC;

-- A conta da rodada (0211) passa a somar do detalhamento: a mesma conta para a baixa, a reserva e o detalhamento.
CREATE OR REPLACE FUNCTION loja_consumo_da_rodada(p_rodada integer)
RETURNS TABLE (ingrediente_id integer, preparo_id integer, area text, quantidade numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x record;
  i record;
  chaves text[] := '{}';
  nums numeric[] := '{}';
  dens numeric[] := '{}';
  k text;
  pos integer;
  num numeric;
  den numeric;
  g numeric;
BEGIN
  FOR i IN SELECT y.id FROM pedido_item y WHERE y.rodada_id = p_rodada AND y.removido_em IS NULL ORDER BY y.id LOOP
    FOR x IN SELECT * FROM loja_consumo_do_item(i.id) c WHERE c.sem_baixa IS NULL AND c.num <> 0 LOOP
      k := coalesce('i' || x.ingrediente_id, 'p' || x.preparo_id) || ':' || x.area;
      pos := array_position(chaves, k);
      IF pos IS NULL THEN
        chaves := chaves || k;
        nums := nums || x.num;
        dens := dens || x.den;
      ELSE
        num := nums[pos] * x.den + x.num * dens[pos];
        den := dens[pos] * x.den;
        g := gcd(num, den);
        nums[pos] := div(num, g);
        dens[pos] := div(den, g);
      END IF;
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

-- 1. O detalhamento que a loja grava (no fim da transação): para o item, as linhas são EXATAMENTE as da ficha (sem o motivo).
CREATE FUNCTION loja_so_o_proprio_consumo_pela_ficha() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Uma conferência por item (revisão do PR 769, L1): só a linha de maior número do item confere todas as dele. No fim da
  -- transação todas já estão gravadas, e uma linha a mais gravada depois na mesma transação vira a de maior número e confere de
  -- novo. (Carrinho de 30 linhas: de 1248 ms para 682 ms na revisão.)
  -- ATENÇÃO: esta saída depende do FOR SHARE na rodada em pedido_so_no_envio (0031), o gatilho que todo consumo passa antes de
  -- gravar. A trava segura a rodada aberta enquanto esta transação grava o consumo: o envio de outra transação espera, e o consumo
  -- só entra numa rodada que ainda não foi enviada. Quem tirar essa trava abre o furo de duas transações ao mesmo tempo gravarem
  -- consumo no mesmo item, cada uma vendo só as próprias linhas como as de maior número (cada conferência passa sozinha, e a soma
  -- das duas não é a da ficha).
  IF NEW.id <> (SELECT max(g.id) FROM pedido_item_consumo g WHERE g.pedido_item_id = NEW.pedido_item_id) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (
       (SELECT c.pedido_item_id, c.produto_id, c.adicional_id, c.ficha_id, c.ficha_versao_id, c.ingrediente_id, c.preparo_id, c.area,
               CASE WHEN c.num IS NULL THEN NULL ELSE loja_fracao_em_q4(c.num, c.den)::numeric(16, 4) END,
               CASE WHEN c.num IS NULL THEN NULL ELSE c.num::text || '/' || c.den::text END, c.sem_baixa
        FROM loja_consumo_do_item(NEW.pedido_item_id) c
        EXCEPT ALL
        SELECT g.pedido_item_id, g.produto_id, g.adicional_id, g.ficha_id, g.ficha_versao_id, g.ingrediente_id, g.preparo_id, g.area,
               g.quantidade, g.exata, g.sem_baixa
        FROM pedido_item_consumo g WHERE g.pedido_item_id = NEW.pedido_item_id)
       UNION ALL
       (SELECT g.pedido_item_id, g.produto_id, g.adicional_id, g.ficha_id, g.ficha_versao_id, g.ingrediente_id, g.preparo_id, g.area,
               g.quantidade, g.exata, g.sem_baixa
        FROM pedido_item_consumo g WHERE g.pedido_item_id = NEW.pedido_item_id
        EXCEPT ALL
        SELECT c.pedido_item_id, c.produto_id, c.adicional_id, c.ficha_id, c.ficha_versao_id, c.ingrediente_id, c.preparo_id, c.area,
               CASE WHEN c.num IS NULL THEN NULL ELSE loja_fracao_em_q4(c.num, c.den)::numeric(16, 4) END,
               CASE WHEN c.num IS NULL THEN NULL ELSE c.num::text || '/' || c.den::text END, c.sem_baixa
        FROM loja_consumo_do_item(NEW.pedido_item_id) c)) THEN
    RAISE EXCEPTION 'A loja pública só grava o consumo que a ficha técnica do pedido pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_so_o_proprio_consumo_pela_ficha() FROM PUBLIC;

-- 2. A reserva que o totem grava (no fim da transação): as linhas são exatamente o que a ficha da rodada pede.
CREATE FUNCTION totem_reserva_pela_ficha() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (
       (SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(NEW.rodada_id) c
        EXCEPT SELECT l.item_id, l.area, l.quantidade FROM estoque_reserva_linha l WHERE l.reserva_id = NEW.id)
       UNION ALL
       (SELECT l.item_id, l.area, l.quantidade FROM estoque_reserva_linha l WHERE l.reserva_id = NEW.id
        EXCEPT SELECT c.item_id, c.area, c.quantidade FROM loja_consumo_por_item(NEW.rodada_id) c)) THEN
    RAISE EXCEPTION 'O totem só reserva o que a ficha técnica do pedido pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION totem_reserva_pela_ficha() FROM PUBLIC;

-- O nome vem depois de loja_so_o_proprio (0182) na ordem alfabética: no mesmo evento do consumo, a recusa do que não é o envio
-- do próprio pedido online continua aparecendo primeiro.
CREATE CONSTRAINT TRIGGER loja_so_o_proprio_consumo_pela_ficha AFTER INSERT ON pedido_item_consumo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio_consumo_pela_ficha();
-- 3. O alerta do totem (revisão do PR 769, L2), no modelo de totem_chamado_abrir: o "Pagar" do totem recusado duas vezes pela
--    conferência da ficha avisa a gerência por esta função estreita (o papel do totem não grava avisos). Pelo resumo do token do
--    totem pareado; só os números dos produtos (nenhum dado do cliente), de 1 a 100, sem repetir, existindo; um aviso por hora por
--    unidade (a segunda recusa na mesma hora não repete o aviso). Devolve se gravou.
CREATE FUNCTION totem_ficha_divergente_avisar(p_token_resumo text, p_produtos integer[]) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_totem integer;
  v_unid  integer;
  v_nome  text;
BEGIN
  -- O limite por hora (a conferência abaixo, sob a trava da unidade) só vale em READ COMMITTED: cada comando vê o aviso que a
  -- transação de antes gravou depois da trava. Em REPEATABLE READ, 5 transações ao mesmo tempo gravaram 5 avisos (conferência do
  -- PR 769, L1): fora do READ COMMITTED, não grava nada (o código do totem nunca muda o isolamento).
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN false;
  END IF;
  IF p_token_resumo IS NULL OR p_token_resumo !~ '^[0-9a-f]{64}$' OR p_produtos IS NULL OR cardinality(p_produtos) NOT BETWEEN 1 AND 100
     OR array_position(p_produtos, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT x) FROM unnest(p_produtos) x) <> cardinality(p_produtos)
     OR (SELECT count(*) FROM produto pr WHERE pr.id = ANY (p_produtos)) <> cardinality(p_produtos) THEN
    RETURN false;
  END IF;
  SELECT t.id, t.unidade_id, t.nome INTO v_totem, v_unid, v_nome FROM totem t
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL;
  IF v_totem IS NULL THEN
    RETURN false;
  END IF;
  -- Um de cada vez por unidade: o segundo espera o primeiro e vê o aviso que ele gravou.
  PERFORM pg_advisory_xact_lock(hashtext('totem_ficha_divergente'), v_unid);
  IF EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = v_unid AND a.tipo = 'totem.ficha_divergente' AND a.criado_em > now() - interval '1 hour') THEN
    RETURN false;
  END IF;
  INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
  VALUES (
    v_unid, ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']::text[], 'totem.ficha_divergente',
    left(v_nome || ': o totem recusou um pedido duas vezes seguidas porque a reserva do estoque calculada pelo sistema não conferiu com a ficha técnica no banco (produtos '
      || array_to_string(p_produtos, ', ') || '). Nada foi cobrado. Confira se a ficha mudou nesse instante; se não, avise o suporte do sistema.', 500),
    'urgente', 'alerta', now() + make_interval(days => 7),
    jsonb_build_object('produtos', to_jsonb(p_produtos), 'totemId', v_totem)
  );
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION totem_ficha_divergente_avisar(text, integer[]) FROM PUBLIC;
-- Permissões (as mesmas listas do papeis-regras.ts, que o papeis.ts aplica a cada implantação): só o papel do totem executa.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION totem_ficha_divergente_avisar(text, integer[]) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION totem_ficha_divergente_avisar(text, integer[]) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_ficha_divergente_avisar(text, integer[]) TO erp_totem;
  END IF;
END $$;

CREATE CONSTRAINT TRIGGER totem_reserva_pela_ficha AFTER INSERT ON estoque_reserva DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_totem') EXECUTE FUNCTION totem_reserva_pela_ficha();
