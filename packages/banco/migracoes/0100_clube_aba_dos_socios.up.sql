-- 0100: Clube E-MOTION, parte 7: a aba dos sócios (decisão 0072; H25 mudada pelo responsável em 22/12/2026; H28 a H31
-- aprovadas pela autorização de 24/12/2026, noite). Reversível (0100 down, recusada se já houver carrinho guardado).
--
-- "Sócios poderão ver quem são as pessoas e um relatório com toda a movimentação delas: compras, uso de pontos, itens que
-- estavam no carrinho e não viraram compra. Com uma aba só para isso." A aba é só da gestão (permissão clube.ver_membros,
-- no código); o banco guarda o que faltava: os carrinhos que não viraram compra.
--
-- 1. clube_carrinho: o carrinho de um membro do Clube na loja online, guardado no servidor a cada revisão que deu certo
--    (uma linha por carrinho: a chave do carrinho, a mesma do "Pagar"). Dado pessoal ligado à conta: só o produto e a
--    quantidade (nem a observação, que é texto livre). Fica 6 MESES depois da última mudança (H28) e é apagado de vez pelo
--    worker; apagar a conta apaga os carrinhos NA HORA (H29, o gatilho da exclusão). Só de membro ATIVO (H80): quem saiu do
--    Clube não ganha carrinho novo, e os que já existiam ficam até o prazo (a pessoa aparece como "saiu"; H35 continua com o
--    jurídico). O carrinho que já foi ao "Pagar" não muda mais, e um carrinho novo igual ao último pedido da conta (das últimas
--    2 horas) não é guardado (o "fantasma" do carrinho que continua na loja depois do "Pagar").
--    Ninguém grava direto: a loja só pela função clube_carrinho_guardar; a gestão só lê; o worker só vence pela função.
-- 2. O aceite do Clube em versão nova (2026-12-24b, H31): diz que os sócios veem as compras, os pontos e os carrinhos.

-- 1. Os carrinhos dos membros.
CREATE TABLE clube_carrinho (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   integer NOT NULL REFERENCES cliente_conta (id),
  -- A chave do carrinho na loja (a mesma do "Pagar"): um carrinho por chave e por conta.
  chave      text NOT NULL CHECK (chave ~ '^[A-Za-z0-9_-]{8,100}$'),
  -- [{"produtoId": 12, "quantidade": 2}, ...]: só o produto e a quantidade, na ordem do carrinho (até 30 linhas).
  itens      jsonb NOT NULL CHECK (jsonb_typeof(itens) = 'array' AND jsonb_array_length(itens) BETWEEN 1 AND 30 AND octet_length(itens::text) <= 4000),
  comecou_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  mudou_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clube_carrinho_um_por_chave UNIQUE (conta_id, chave),
  CONSTRAINT clube_carrinho_ordem CHECK (mudou_em >= comecou_em)
);
CREATE INDEX clube_carrinho_prazo ON clube_carrinho (mudou_em);

-- Quantos carrinhos uma conta guarda no máximo (nos 6 meses): o carrinho muda de chave só a cada "Pagar", então isto é muito
-- acima do uso de verdade; segura uma loja comprometida (ou um aparelho com defeito) mandando chaves novas sem parar.
CREATE FUNCTION clube_carrinhos_por_conta() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 200
$$;
REVOKE ALL ON FUNCTION clube_carrinhos_por_conta() FROM PUBLIC;

-- Guarda (ou atualiza) o carrinho da conta, se ela é membro ativo do Clube. Devolve se guardou. Estreita (SECURITY DEFINER):
-- só o carrinho desta conta; não devolve nada de outra; o que não é membro, a conta apagada, o carrinho que já foi ao
-- "Pagar" e o que passa do teto não gravam (falso). Itens de produto que não existe são deixados de fora.
CREATE FUNCTION clube_carrinho_guardar(p_conta integer, p_chave text, p_itens jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_conta IS NULL OR p_chave IS NULL OR p_chave !~ '^[A-Za-z0-9_-]{8,100}$' OR p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array'
     OR jsonb_array_length(p_itens) > 30 THEN
    RAISE EXCEPTION 'Carrinho do Clube em formato inválido: nada é guardado.' USING ERRCODE = 'check_violation';
  END IF;
  -- A mesma trava do "Pagar" para esta chave (revisão do PR 401, item 6): um "Pagar" em andamento com a chave termina antes
  -- (e o carrinho fica como estava), ou este guardar termina antes do "Pagar" gravar o pedido. Depois, uma volta por conta
  -- (dois aparelhos ao mesmo tempo não passam juntos do teto). O "Pagar" não pega a trava da conta: sem espera cruzada.
  PERFORM pg_advisory_xact_lock(hashtext('loja_pedido:' || p_chave));
  PERFORM pg_advisory_xact_lock(hashtext('clube_carrinho:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  -- O carrinho que já virou pedido (o "Pagar" gravou o pedido com esta chave) fica como estava.
  IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = p_chave) THEN
    RETURN false;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('produtoId', (x.e ->> 'produtoId')::integer, 'quantidade', (x.e ->> 'quantidade')::integer) ORDER BY x.n)
    INTO v
  FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS x(e, n)
  WHERE jsonb_typeof(x.e) = 'object'
    AND jsonb_typeof(x.e -> 'produtoId') = 'number' AND (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$'
    AND jsonb_typeof(x.e -> 'quantidade') = 'number' AND (x.e ->> 'quantidade') ~ '^[1-9][0-9]?$'
    AND EXISTS (SELECT 1 FROM produto p WHERE p.id = (x.e ->> 'produtoId')::integer);
  IF v IS NULL THEN
    RETURN false;
  END IF;
  -- O carrinho "fantasma" (revisão do PR 401, item 1): depois de um "Pagar", a loja continua com os mesmos itens numa chave
  -- nova. Um carrinho NOVO com exatamente os mesmos produtos e quantidades do último pedido da conta feito nas últimas 2
  -- horas (qualquer situação: pago, esperando o pagamento ou não pago, porque esse já aparece como "chegou ao Pagar") não é
  -- guardado. Compara a soma por produto, sem os prêmios do Clube (que não vão no carrinho guardado).
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT jsonb_object_agg(t.k, t.q) FROM (SELECT x.e ->> 'produtoId' AS k, sum((x.e ->> 'quantidade')::integer) AS q
                                                  FROM jsonb_array_elements(v) AS x(e) GROUP BY 1) t)
       = (SELECT (SELECT jsonb_object_agg(t.k, t.q) FROM (
                    SELECT i.produto_id::text AS k, sum(i.quantidade) AS q
                    FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id
                    WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL
                      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
                    GROUP BY 1) t)
          FROM loja_pedido o
          WHERE o.conta_id = p_conta AND o.criado_em > clock_timestamp() - interval '2 hours'
          ORDER BY o.id DESC LIMIT 1) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT count(*) FROM clube_carrinho c WHERE c.conta_id = p_conta) >= clube_carrinhos_por_conta() THEN
    RETURN false;
  END IF;
  INSERT INTO clube_carrinho AS c (conta_id, chave, itens) VALUES (p_conta, p_chave, v)
  ON CONFLICT (conta_id, chave) DO UPDATE SET itens = EXCLUDED.itens, mudou_em = clock_timestamp()
    WHERE c.itens IS DISTINCT FROM EXCLUDED.itens;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) FROM PUBLIC;

-- O worker, de hora em hora: os carrinhos sem mudança há mais de 6 meses são apagados de vez (H28). O prazo é fixo aqui
-- (é a promessa do aceite): quem chama não escolhe.
CREATE FUNCTION clube_carrinhos_vencer() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM clube_carrinho c WHERE c.mudou_em < clock_timestamp() - interval '6 months';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION clube_carrinhos_vencer() FROM PUBLIC;

-- A exclusão a pedido (LGPD, decisão 0053; H29): no mesmo instante em que a conta é apagada (o fim gravado), os carrinhos
-- dela saem. Vale para qualquer caminho que apague a conta.
CREATE FUNCTION clube_carrinhos_da_conta_apagada() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM clube_carrinho c WHERE c.conta_id = NEW.conta_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_carrinhos_da_conta_apagada() FROM PUBLIC;
CREATE TRIGGER clube_carrinhos_da_conta_apagada AFTER INSERT ON cliente_conta_fim FOR EACH ROW EXECUTE FUNCTION clube_carrinhos_da_conta_apagada();

-- 2. O aceite do Clube em versão nova (2026-12-24b, H31): os sócios veem as compras, os pontos e os carrinhos.
CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-24b' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;

-- 3. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele).
--    A gestão só lê os carrinhos (a aba dos sócios); a loja só guarda pela função; o worker só vence pela função.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON clube_carrinho TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON clube_carrinho FROM erp_app;
    REVOKE EXECUTE ON FUNCTION clube_carrinho_guardar(integer, text, jsonb), clube_carrinhos_vencer() FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_carrinho FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) FROM erp_worker;
    GRANT EXECUTE ON FUNCTION clube_carrinhos_vencer() TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON clube_carrinho FROM erp_loja;
    GRANT EXECUTE ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) TO erp_loja;
  END IF;
END $$;
