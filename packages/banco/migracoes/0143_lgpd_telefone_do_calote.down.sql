-- Volta da 0143 (só em desenvolvimento). RECUSADA se algum resumo guardado é de um pedido já sem o telefone (anonimizado): sem
-- o resumo, a regra antiga (o telefone em claro) não acha mais quem está suspenso, e a suspensão sumiria em silêncio. Sem isso,
-- tira a tabela, os gatilhos e as funções, e devolve as funções da 0110 e da 0133 letra por letra.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_na_entrega_telefone r JOIN loja_pedido_contato k ON k.loja_pedido_id = r.loja_pedido_id
             WHERE r.resumo IS NOT NULL AND k.anonimizado_em IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0143 não volta: há resumo de telefone de pedido anonimizado com o problema do pagar na entrega em aberto (LGPD).';
  END IF;
END $$;

DROP TRIGGER loja_na_entrega_decisao_telefone ON loja_na_entrega_decisao;
DROP TRIGGER loja_na_entrega_liberacao_telefone ON loja_na_entrega_liberacao;
DROP TRIGGER pedido_fim_na_entrega_telefone ON pedido_fim;
DROP TABLE loja_na_entrega_telefone;
DROP TABLE loja_na_entrega_telefone_vencido;
DROP FUNCTION loja_na_entrega_telefones_vencer(integer);
DROP FUNCTION loja_na_entrega_telefone_vencido_confere();
DROP FUNCTION loja_na_entrega_telefone_venceu(integer);
DROP FUNCTION loja_na_entrega_telefone_prazo();
DROP FUNCTION loja_na_entrega_telefone_gatilho();
DROP FUNCTION loja_na_entrega_telefone_conferir(integer);
DROP FUNCTION loja_na_entrega_telefone_so_resolvido();
DROP FUNCTION loja_na_entrega_telefone_nasce();
DROP FUNCTION loja_na_entrega_da_conta(integer, bytea);
DROP FUNCTION loja_na_entrega_suspensa(integer, bytea, text);
DROP FUNCTION loja_na_entrega_resolvido(integer);

-- A suspensão como era na 0110.
CREATE FUNCTION loja_na_entrega_suspensa(p_conta integer, p_telefone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    WHERE ((p_conta IS NOT NULL AND o.conta_id = p_conta) OR (p_telefone IS NOT NULL AND k.telefone = p_telefone))
      AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = o.id)
      AND loja_na_entrega_incidente(o.id))
$$;

-- A função da revisão do carrinho como era na 0133.
CREATE FUNCTION loja_na_entrega_da_conta(p_conta integer) RETURNS TABLE (aberto boolean, suspensa boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS (SELECT (SELECT d.telefone FROM cliente_dados d WHERE d.conta_id = p_conta) AS telefone)
  SELECT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
                 WHERE (o.conta_id = p_conta OR k.telefone = t.telefone)
                   AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id)),
         loja_na_entrega_suspensa(p_conta, t.telefone)
  FROM t
$$;

-- O pedido para pagar na entrega como era na 0110.
CREATE OR REPLACE FUNCTION loja_pedido_na_entrega_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  c record;
  v_tel text;
  v_feitos integer;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.receber, x.total_centavos, x.fatura_centavos, x.resgate_pontos, p.unidade_id INTO o
    FROM loja_pedido x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = NEW.loja_pedido_id;
  PERFORM 1 FROM pedido WHERE id = o.pedido_id FOR UPDATE;
  SELECT x.id, x.pagar_na_entrega, x.na_entrega_maximo_centavos, x.na_entrega_pedidos_antes INTO c
    FROM loja_online_config x WHERE x.unidade_id = o.unidade_id ORDER BY x.id DESC LIMIT 1;
  IF c.id IS NULL OR NOT c.pagar_na_entrega OR NEW.config_id IS DISTINCT FROM c.id THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_desligado: pagar na entrega está desligado na loja online' USING ERRCODE = 'check_violation';
  END IF;
  IF o.receber <> 'entrega' OR o.conta_id IS NULL OR o.fatura_centavos <> 0 OR o.resgate_pontos <> 0 THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_pedido: só pedido de entrega de uma conta, sem fatura de empresa nem troca por prêmio' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.valor_centavos <> o.total_centavos OR NEW.valor_centavos > c.na_entrega_maximo_centavos THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_valor: o valor não é o total do pedido ou passa do máximo' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
     OR EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = o.pedido_id)
     OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_pago: pagar na entrega só no "Pagar", sem cobrança nem Pago' USING ERRCODE = 'check_violation';
  END IF;
  SELECT k.telefone INTO v_tel FROM loja_pedido_contato k WHERE k.loja_pedido_id = o.id;
  IF v_tel IS NULL THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_contato: o contato do pedido vem antes' USING ERRCODE = 'check_violation';
  END IF;
  -- As travas do cliente do "Pagar" (as mesmas chaves, na mesma ordem: conta antes do telefone): dois pedidos juntos da mesma
  -- conta ou do mesmo telefone passam um de cada vez.
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:conta:' || o.conta_id));
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:tel:' || v_tel));
  SELECT count(*) INTO v_feitos FROM loja_pedido x JOIN pedido_fim f ON f.pedido_id = x.pedido_id AND f.situacao = 'fechado'
    WHERE x.conta_id = o.conta_id AND x.id <> o.id;
  IF v_feitos < c.na_entrega_pedidos_antes THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_historico: a conta ainda não tem os pedidos concluídos que a loja pede' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido x ON x.id = n.loja_pedido_id
             LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = x.id
             WHERE (x.conta_id = o.conta_id OR k.telefone = v_tel) AND x.id <> o.id
               AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = x.pedido_id)) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_aberto: já há um pedido para pagar na entrega em aberto desta conta ou deste telefone' USING ERRCODE = 'check_violation';
  END IF;
  -- Revisão do PR 414, M2 (H74): um pedido para pagar na entrega não entregue ou cancelado suspende a conta e o telefone até um
  -- sócio liberar.
  IF loja_na_entrega_suspensa(o.conta_id, v_tel) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_suspensa: a conta ou o telefone está suspenso para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION loja_na_entrega_suspensa(integer, text), loja_na_entrega_da_conta(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_suspensa(integer, text), loja_na_entrega_da_conta(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_suspensa(integer, text), loja_na_entrega_da_conta(integer) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_na_entrega_suspensa(integer, text), loja_na_entrega_da_conta(integer) TO erp_loja;
  END IF;
END $$;
