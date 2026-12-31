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
--      auditoria: sem autor, com o autor técnico, ou em nome da pessoa só nas duas tarefas que fazem isso hoje (revisão do PR
--      812, M1): a conta a pagar automática, em nome de quem fez o ato de origem (o autor da entrada, quem fechou a prestação,
--      quem registrou a diferença ou quem fez e aprovou a despesa fixa), só com a ação e a operação daquela tarefa e com a linha
--      da conta gravada NESTA transação por essa pessoa; e o código de funcionário vencido agora, em nome do dono, uma vez só;
--   4. estoque_movimento: só a baixa do pedido que existe (consumo), com o autor técnico; e o resto do estoque que o worker mexe
--      (as linhas, o item do movimento, o saldo e o total do item) só pela baixa desta transação, e no fim dela o saldo fecha
--      com as linhas e o total do item com os saldos (o molde de loja_estoque_no_fim, da 0208; revisão do PR 812, M2).
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém. Nada se apaga (RC-17); a volta tira
-- exatamente os gatilhos e as funções.

SET LOCAL lock_timeout = '5s';

-- O autor técnico (a loja online ou o totem): nunca uma pessoa.
CREATE FUNCTION worker_autor_e_tecnico(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_usuario AND u.login IN ('sistema.loja_online', 'sistema.totem'))
$$;
REVOKE ALL ON FUNCTION worker_autor_e_tecnico(integer) FROM PUBLIC;

-- A linha foi gravada por ESTA transação (ou por um ponto de volta dela, SAVEPOINT, que o worker usa no envio do pedido
-- online)? O xmin de um ponto de volta não é o da transação, mas a linha de outra transação ainda aberta nem aparece: se o
-- xmin de uma linha que se vê está "em andamento", ele é desta transação.
CREATE FUNCTION worker_desta_transacao(p_xmin xid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT pg_xact_status((((pg_current_xact_id()::text::bigint >> 32) << 32) | p_xmin::text::bigint)::text::xid8) = 'in progress'
$$;
REVOKE ALL ON FUNCTION worker_desta_transacao(xid) FROM PUBLIC;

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
        AND EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.id = NEW.pix_cobranca_id AND c.pedido_id = NEW.pedido_id AND c.estado = 'paga')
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
  conta bigint;
  operacao text := NEW.detalhes ->> 'operacao';
  quem integer := NEW.usuario_id;
  gravada boolean;
  origem boolean;
BEGIN
  IF quem IS NULL OR worker_autor_e_tecnico(quem) THEN
    RETURN NEW;
  END IF;
  -- A conta a pagar automática (as tarefas da compra, do motoboy e da despesa fixa; as ações e operações do código delas).
  IF NEW.alvo_tipo = 'fin_conta_pagar' AND NEW.alvo_id ~ '^[0-9]{1,18}$' AND NEW.resultado = 'permitido'
     AND (NEW.acao, operacao) IN (('custos.ver', 'lancar_conta_a_pagar'), ('custos.ver', 'mudar_conta_a_pagar'),
                                  ('estoque.desfazer', 'cancelar_conta_a_pagar'), ('motoboys.organizar', 'lancar_conta_a_pagar'),
                                  ('financeiro.gerenciar', 'mudar_conta_a_pagar'), ('financeiro.gerenciar', 'cancelar_conta_a_pagar'),
                                  ('financeiro.despesas_fixas', 'lancar_conta_a_pagar'),
                                  ('financeiro.contas_pagar_aprovar', 'aprovar_conta_a_pagar')) THEN
    conta := NEW.alvo_id::bigint;
    -- A linha da conta que a tarefa gravou agora, com esta pessoa como autor.
    gravada := CASE operacao
      WHEN 'lancar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar c WHERE c.id = conta AND c.criado_por = quem AND worker_desta_transacao(c.xmin))
      WHEN 'mudar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_versao v WHERE v.conta_id = conta AND v.por = quem AND worker_desta_transacao(v.xmin))
      WHEN 'cancelar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = conta AND x.por = quem AND worker_desta_transacao(x.xmin))
      WHEN 'aprovar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao a WHERE a.conta_id = conta AND a.por = quem AND worker_desta_transacao(a.xmin))
    END;
    -- E a pessoa é quem fez o ato de origem da conta.
    origem := CASE NEW.acao
      -- A compra: o autor da entrada (lançar), da correção do custo (mudar) ou de quem a desfez (cancelar).
      WHEN 'custos.ver' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_compra cc JOIN estoque_movimento m
                                       ON (operacao = 'lancar_conta_a_pagar' AND m.id = cc.movimento_id)
                                       OR (operacao = 'mudar_conta_a_pagar' AND m.corrige_custo_de = cc.movimento_id)
                                     WHERE cc.conta_id = conta AND m.autor_id = quem)
      WHEN 'estoque.desfazer' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_compra cc JOIN estoque_movimento m ON m.estorno_de = cc.movimento_id
                                           WHERE cc.conta_id = conta AND m.autor_id = quem)
      -- O motoboy: quem fechou a prestação (lançar) ou quem registrou a diferença nela (mudar, cancelar).
      WHEN 'motoboys.organizar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy cm JOIN entrega_prestacao p ON p.id = cm.prestacao_id
                                             WHERE cm.conta_id = conta AND p.fechada_por = quem)
      WHEN 'financeiro.gerenciar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy cm JOIN entrega_prestacao_ajuste aj ON aj.prestacao_id = cm.prestacao_id
                                               WHERE cm.conta_id = conta AND aj.por = quem)
      -- A despesa fixa: o autor da versão do modelo (lançar) ou quem aprovou o modelo (aprovar).
      WHEN 'financeiro.despesas_fixas' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa df JOIN fin_despesa_fixa_versao v ON v.id = df.despesa_versao_id
                                                    WHERE df.conta_id = conta AND v.por = quem)
      WHEN 'financeiro.contas_pagar_aprovar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa df JOIN fin_despesa_fixa_aprovacao a ON a.id = df.despesa_aprovacao_id
                                                          WHERE df.conta_id = conta AND a.por = quem)
    END;
    IF gravada AND origem THEN
      RETURN NEW;
    END IF;
  END IF;
  -- O código de funcionário da loja que venceu agora: em nome do dono do código, uma vez só.
  IF NEW.acao = 'loja_online.ligar_minha_conta' AND NEW.alvo_tipo = 'loja_online_codigo' AND NEW.alvo_id ~ '^[0-9]{1,18}$'
     AND NEW.resultado = 'permitido' AND operacao = 'vencido'
     AND EXISTS (SELECT 1 FROM loja_codigo_funcionario k WHERE k.id = NEW.alvo_id::bigint AND k.usuario_id = quem
                   AND k.encerramento = 'vencido' AND worker_desta_transacao(k.xmin))
     AND NOT EXISTS (SELECT 1 FROM auditoria a WHERE a.alvo_tipo = 'loja_online_codigo' AND a.alvo_id = NEW.alvo_id
                       AND a.detalhes ->> 'operacao' = 'vencido') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'O worker só grava auditoria sem autor, com o autor técnico ou do que a tarefa dele gravou agora.'
    USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION worker_auditoria_tecnica() FROM PUBLIC;
-- A busca do "uma vez só" do código vencido (só as linhas dos códigos da loja).
CREATE INDEX auditoria_codigo_da_loja ON auditoria (alvo_id) WHERE alvo_tipo = 'loja_online_codigo';
CREATE TRIGGER auditoria_a_regra_do_worker BEFORE INSERT ON auditoria
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_auditoria_tecnica();

-- 4. O estoque: só a baixa do pedido, com o autor técnico (nunca entrada, perda, ajuste, transferência...).
CREATE FUNCTION worker_estoque_so_a_baixa() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.tipo IS DISTINCT FROM 'consumo' OR NEW.origem_tipo IS DISTINCT FROM 'pedido' OR NOT worker_autor_e_tecnico(NEW.autor_id)
     OR NEW.origem_id !~ '^[0-9]{1,10}$' OR NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.origem_id::integer) THEN
    RAISE EXCEPTION 'O worker só grava a baixa do pedido (consumo), com o autor técnico.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_estoque_so_a_baixa() FROM PUBLIC;
CREATE TRIGGER estoque_movimento_a_regra_do_worker BEFORE INSERT ON estoque_movimento
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_so_a_baixa();

-- 4b. O resto do estoque (revisão do PR 812, M2; o molde de loja_estoque_na_hora e loja_estoque_no_fim, da 0208). A baixa desta
--     transação: o movimento de consumo que o worker acabou de gravar.
CREATE FUNCTION worker_baixa_desta_transacao(p_movimento bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM estoque_movimento m WHERE m.id = p_movimento AND worker_desta_transacao(m.xmin)
                   AND m.tipo = 'consumo' AND m.origem_tipo = 'pedido' AND worker_autor_e_tecnico(m.autor_id))
$$;
REVOKE ALL ON FUNCTION worker_baixa_desta_transacao(bigint) FROM PUBLIC;

-- Na hora: a linha, o item do movimento e o total do item só pela baixa desta transação, e só saindo.
CREATE FUNCTION worker_estoque_na_hora() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_movimento_linha' THEN
      -- Só a saída do em uso e a passagem automática do guardado para o em uso (que fecha em zero, no fim); nunca lote bloqueado.
      ok := worker_baixa_desta_transacao(NEW.movimento_id) AND NOT NEW.bloqueado
        AND ((NOT NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'guardado' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade > 0))
        AND EXISTS (SELECT 1 FROM estoque_lote l WHERE l.id = NEW.lote_id AND l.item_id = NEW.item_id);
    WHEN 'estoque_movimento_item' THEN
      ok := worker_baixa_desta_transacao(NEW.movimento_id) AND NEW.quantidade <= 0 AND NEW.valor_centavos <= 0 AND NEW.valor_informado IS NULL;
    WHEN 'estoque_item' THEN
      -- O item que falta nasce vazio. Mudar: só o total, pelo item do movimento da baixa desta transação (o antes mais a diferença
      -- dá o depois gravado nele).
      IF TG_OP = 'INSERT' THEN
        ok := NEW.quantidade = 0 AND NEW.valor_centavos = 0 AND NEW.ultimo_custo_centavos IS NULL AND NEW.ultimo_custo_quantidade IS NULL;
        IF NOT ok THEN
          RAISE EXCEPTION 'O worker só mexe no estoque pela baixa do pedido desta transação (% recusado).', TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
      END IF;
      ok := NEW.ingrediente_id IS NOT DISTINCT FROM OLD.ingrediente_id AND NEW.preparo_id IS NOT DISTINCT FROM OLD.preparo_id
        AND NEW.area_preparo IS NOT DISTINCT FROM OLD.area_preparo AND NEW.criado_em = OLD.criado_em
        AND NEW.ultimo_custo_centavos IS NOT DISTINCT FROM OLD.ultimo_custo_centavos
        AND NEW.ultimo_custo_quantidade IS NOT DISTINCT FROM OLD.ultimo_custo_quantidade
        AND EXISTS (SELECT 1 FROM estoque_movimento_item mi
                    WHERE mi.item_id = NEW.id AND worker_desta_transacao(mi.xmin) AND worker_baixa_desta_transacao(mi.movimento_id)
                      AND OLD.quantidade + mi.quantidade = NEW.quantidade AND mi.quantidade_depois = NEW.quantidade
                      AND OLD.valor_centavos + mi.valor_centavos = NEW.valor_centavos AND mi.valor_depois = NEW.valor_centavos);
    ELSE
      RAISE EXCEPTION 'worker_estoque_na_hora: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O worker só mexe no estoque pela baixa do pedido desta transação (% recusado).', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_estoque_na_hora() FROM PUBLIC;
CREATE TRIGGER estoque_movimento_linha_a_regra_do_worker BEFORE INSERT ON estoque_movimento_linha
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_na_hora();
CREATE TRIGGER estoque_movimento_item_a_regra_do_worker BEFORE INSERT ON estoque_movimento_item
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_na_hora();
CREATE TRIGGER estoque_item_a_regra_do_worker BEFORE INSERT OR UPDATE ON estoque_item
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_na_hora();

-- No fim da transação: o pedaço do saldo é a soma das linhas dele; o item do movimento é a soma das linhas do item; o total do
-- item é a soma dos saldos; a passagem automática fecha em zero no lote e na área.
CREATE FUNCTION worker_estoque_no_fim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_saldo' THEN
      ok := (SELECT s.quantidade FROM estoque_saldo s
             WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado)
        AND (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.item_id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.item_id);
    WHEN 'estoque_movimento_linha' THEN
      ok := coalesce((SELECT s.quantidade FROM estoque_saldo s
                      WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado), 0)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado)
        AND EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = NEW.movimento_id AND mi.item_id = NEW.item_id
                      AND mi.quantidade = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                           WHERE l.movimento_id = NEW.movimento_id AND l.item_id = NEW.item_id))
        AND (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.item_id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.item_id)
        AND (NOT NEW.automatica OR (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                    WHERE l.movimento_id = NEW.movimento_id AND l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.automatica) = 0);
    WHEN 'estoque_item' THEN
      ok := (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.id);
    ELSE
      RAISE EXCEPTION 'worker_estoque_no_fim: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O worker só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos (% recusado).', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION worker_estoque_no_fim() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER INSERT OR UPDATE ON estoque_saldo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_no_fim();
CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER INSERT ON estoque_movimento_linha DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_no_fim();
CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER UPDATE ON estoque_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_no_fim();
