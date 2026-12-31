-- Segurança S11c do papel do worker (erp_worker), 31/12/2026 (decisão 0011, adendo S11c; sonda da revisão do PR 807).
-- Condição: alguém executar SQL como erp_worker (o processo do worker invadido ou uma injeção).
--
-- Depois da S11b o worker grava só nas tabelas das tarefas dele, mas a permissão não olha a linha. Com o login dele ainda dava:
--   - um Pago em dinheiro (ou cartão) no caixa, em nome do operador, e um estorno de caixa em nome do gerente ("só o caixa marca
--     Pago", RC e decisão 0011);
--   - mudar produto, categoria, tipo de produção e sabor de sorvete (ele só trava a linha, FOR UPDATE ou FOR SHARE);
--   - encerrar qualquer pedido, ou gravar auditoria, em nome de qualquer pessoa;
--   - uma entrada de estoque (ou perda, ajuste...) falsa, que muda o livre para venda (RC-09).
-- A correção: um gatilho em cada tabela, só para current_user = 'erp_worker', que aceita só o que as tarefas dele fazem (a sonda
-- com o login real do worker em todas as tarefas testadas e o caminho do código):
--   1. pedido_pagamento: só o Pago do provedor (o Pix do caixa da cobrança, ou o pagamento online), sem autor;
--      pedido_pagamento_estorno: só o estorno sem caixa (o da loja online), com o autor técnico;
--   2. produto, categoria, tipo_producao, sorvete_sabor: nada muda (o UPDATE dele é só na coluna id, só para travar);
--   3. pedido_fim: o cancelado só de pedido da loja online ou do totem, com o autor técnico; o fechado só pelo Pix do caixa
--      (sem autor, com a cobrança paga neste pedido);
--      auditoria: sem autor, com o autor técnico, ou em nome da pessoa só nas duas tarefas que fazem isso hoje, e só do que a
--      tarefa gravou NESTA transação (a conta a pagar automática, em nome de quem fez o ato de origem; o código de funcionário
--      vencido, em nome do dono do código);
--   4. estoque_movimento: só a baixa do pedido (consumo), com o autor técnico.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém. Nada se apaga (RC-17); a volta tira
-- exatamente os gatilhos e as funções.

SET LOCAL lock_timeout = '5s';

-- O autor técnico (a loja online ou o totem): nunca uma pessoa.
CREATE FUNCTION worker_autor_e_tecnico(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_usuario AND u.login IN ('sistema.loja_online', 'sistema.totem'))
$$;
REVOKE ALL ON FUNCTION worker_autor_e_tecnico(integer) FROM PUBLIC;

-- 1. O Pago e o estorno.
CREATE FUNCTION worker_pagamento_so_do_provedor() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT ((NEW.pix_cobranca_id IS NOT NULL AND NEW.forma = 'pix') OR NEW.loja_pagamento_id IS NOT NULL)
     OR NEW.por IS NOT NULL THEN
    RAISE EXCEPTION 'O worker só grava o Pago do provedor (o Pix da cobrança ou o pagamento online), sem autor: só o caixa marca Pago.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_pagamento_so_do_provedor() FROM PUBLIC;
CREATE TRIGGER pedido_pagamento_a_regra_do_worker BEFORE INSERT ON pedido_pagamento
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_pagamento_so_do_provedor();

CREATE FUNCTION worker_estorno_so_sem_caixa() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.sessao_id IS NOT NULL OR NOT worker_autor_e_tecnico(NEW.por) THEN
    RAISE EXCEPTION 'O worker só grava o estorno sem caixa (o da loja online), com o autor técnico.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_estorno_so_sem_caixa() FROM PUBLIC;
CREATE TRIGGER pedido_pagamento_estorno_a_regra_do_worker BEFORE INSERT ON pedido_pagamento_estorno
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estorno_so_sem_caixa();

-- 2. O cardápio: o worker trava, nunca muda nem apaga.
CREATE FUNCTION worker_so_trava() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'O worker só trava % (nunca muda).', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION worker_so_trava() FROM PUBLIC;
CREATE TRIGGER produto_a_regra_do_worker BEFORE UPDATE OR DELETE ON produto
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_so_trava();
CREATE TRIGGER categoria_a_regra_do_worker BEFORE UPDATE OR DELETE ON categoria
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_so_trava();
CREATE TRIGGER tipo_producao_a_regra_do_worker BEFORE UPDATE OR DELETE ON tipo_producao
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_so_trava();
CREATE TRIGGER sorvete_sabor_a_regra_do_worker BEFORE UPDATE OR DELETE ON sorvete_sabor
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_so_trava();

-- 3. O fim do pedido e a auditoria: o autor é técnico (ou nenhum), fora as tarefas que gravam em nome de uma pessoa.
CREATE FUNCTION worker_fim_do_pedido_tecnico() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (
       (NEW.situacao = 'cancelado' AND worker_autor_e_tecnico(NEW.por) AND NEW.pix_cobranca_id IS NULL
        AND EXISTS (SELECT 1 FROM loja_pedido lp WHERE lp.pedido_id = NEW.pedido_id))
    OR (NEW.situacao = 'fechado' AND NEW.por IS NULL AND NEW.pix_cobranca_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id AND p.pix_cobranca_id = NEW.pix_cobranca_id))) THEN
    RAISE EXCEPTION 'O worker só encerra o pedido da loja online ou do totem que venceu (autor técnico) e fecha o pago pelo Pix do caixa.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_fim_do_pedido_tecnico() FROM PUBLIC;
CREATE TRIGGER pedido_fim_a_regra_do_worker BEFORE INSERT ON pedido_fim
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_fim_do_pedido_tecnico();

CREATE FUNCTION worker_auditoria_tecnica() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  agora xid := pg_current_xact_id()::xid;
BEGIN
  IF NEW.usuario_id IS NULL OR worker_autor_e_tecnico(NEW.usuario_id) THEN
    RETURN NEW;
  END IF;
  -- A conta a pagar que a tarefa do worker lançou ou mudou agora (a da compra, do motoboy ou da despesa fixa): em nome de
  -- quem fez o ato de origem (quem recebeu a compra, quem fechou a prestação, quem aprovou a despesa).
  IF NEW.alvo_tipo = 'fin_conta_pagar' AND NEW.alvo_id ~ '^[0-9]{1,18}$'
     AND (EXISTS (SELECT 1 FROM fin_conta_pagar c WHERE c.id = NEW.alvo_id::bigint AND c.xmin = agora)
          OR EXISTS (SELECT 1 FROM fin_conta_pagar_versao v WHERE v.conta_id = NEW.alvo_id::bigint AND v.xmin = agora)
          OR EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = NEW.alvo_id::bigint AND x.xmin = agora)
          OR EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao a WHERE a.conta_id = NEW.alvo_id::bigint AND a.xmin = agora)) THEN
    RETURN NEW;
  END IF;
  -- O código de funcionário da loja que venceu agora: em nome do dono do código.
  IF NEW.acao = 'loja_online.ligar_minha_conta' AND NEW.alvo_tipo = 'loja_online_codigo' AND NEW.alvo_id ~ '^[0-9]{1,18}$'
     AND EXISTS (SELECT 1 FROM loja_codigo_funcionario k WHERE k.id = NEW.alvo_id::bigint AND k.usuario_id = NEW.usuario_id
                   AND k.encerramento = 'vencido' AND k.xmin = agora) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'O worker só grava auditoria sem autor, com o autor técnico ou do que a tarefa dele gravou agora.'
    USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION worker_auditoria_tecnica() FROM PUBLIC;
CREATE TRIGGER auditoria_a_regra_do_worker BEFORE INSERT ON auditoria
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_auditoria_tecnica();

-- 4. O estoque: só a baixa do pedido, com o autor técnico (nunca entrada, perda, ajuste, transferência...).
CREATE FUNCTION worker_estoque_so_a_baixa() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.tipo IS DISTINCT FROM 'consumo' OR NEW.origem_tipo IS DISTINCT FROM 'pedido' OR NOT worker_autor_e_tecnico(NEW.autor_id) THEN
    RAISE EXCEPTION 'O worker só grava a baixa do pedido (consumo), com o autor técnico.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_estoque_so_a_baixa() FROM PUBLIC;
CREATE TRIGGER estoque_movimento_a_regra_do_worker BEFORE INSERT ON estoque_movimento
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_so_a_baixa();
