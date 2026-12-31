-- Reverte a 0243 (só em desenvolvimento): tira o "já pago" da entrada, o pagamento pelo sócio na própria conta e a fatura do
-- cartão, e devolve as regras da 0202 e da 0220 como eram. Com algum "já pago" informado, alguma fatura, algum pagamento pelo
-- sócio ou informado na entrada, ou alguma conta na categoria da fatura, a reversão é RECUSADA (apagaria o histórico: RC-17).
-- As tabelas ficam travadas ANTES de conferir: um registro gravado ao mesmo tempo faz a volta esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE estoque_entrada_pago, fin_compra_pago_desfeita_aviso, fin_cartao_fatura, fin_cartao_fatura_item, fin_cartao_fatura_fechamento, fin_conta_pagar_baixa,
  fin_conta_pagar, fin_conta_pagar_versao, fin_socio_movimento IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM estoque_entrada_pago) OR EXISTS (SELECT 1 FROM fin_compra_pago_desfeita_aviso) THEN
    RAISE EXCEPTION 'A 0243 não volta: há compra informada como já paga na entrada (o histórico não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM fin_cartao_fatura) OR EXISTS (SELECT 1 FROM fin_conta_pagar WHERE origem = 'fatura') THEN
    RAISE EXCEPTION 'A 0243 não volta: há fatura do cartão registrada (o histórico não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa WHERE socio_movimento_id IS NOT NULL OR entrada_id IS NOT NULL OR conta_financeira_id IS NULL) THEN
    RAISE EXCEPTION 'A 0243 não volta: há pagamento pelo sócio ou informado na entrada registrado (o histórico não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_versao v JOIN fin_categoria c ON c.id = v.categoria_id WHERE c.chave = 'financeiras.fatura_cartao') THEN
    RAISE EXCEPTION 'A 0243 não volta: há conta na categoria da fatura do cartão (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE fin_compra_pago_desfeita_aviso;
DROP TRIGGER fin_conta_pagar_fatura_sem_cancelar ON fin_conta_pagar_cancelamento;
DROP TRIGGER fin_despesa_fixa_versao_categoria_da_fatura ON fin_despesa_fixa_versao;
DROP TRIGGER fin_conta_pagar_versao_categoria_da_fatura ON fin_conta_pagar_versao;
DROP FUNCTION fin_conta_pagar_fatura_sem_cancelar();
DROP FUNCTION fin_categoria_da_fatura_so_na_fatura();
DROP TRIGGER fin_socio_movimento_estorno_depois ON fin_socio_movimento_estorno;
DROP TRIGGER fin_socio_movimento_depois ON fin_socio_movimento;
DROP TRIGGER fin_cartao_da_baixa_estorno ON fin_conta_pagar_baixa_estorno;
DROP TRIGGER fin_cartao_da_baixa ON fin_conta_pagar_baixa;
DROP TRIGGER fin_conta_pagar_fatura_tem_fechamento ON fin_conta_pagar;
DROP TRIGGER fin_conta_cartao_com_fatura ON fin_conta;
DROP TRIGGER fin_conta_pagar_baixa_estorno_do_socio ON fin_conta_pagar_baixa_estorno;
DROP TRIGGER fin_conciliacao_item_sem_socio ON fin_conciliacao_item;
DROP FUNCTION fin_compra_pagar_na_entrada(integer);
DROP FUNCTION fin_cartao_fatura_fechar(bigint);
DROP FUNCTION fin_socio_movimento_depois();
DROP FUNCTION fin_cartao_da_baixa();
DROP FUNCTION fin_cartao_fatura_incluir(integer, date, bigint, text, bigint, integer, integer, bigint);
DROP FUNCTION fin_conta_pagar_fatura_tem_fechamento();
DROP FUNCTION fin_conta_cartao_com_fatura();
DROP FUNCTION fin_conta_pagar_baixa_estorno_do_socio();
DROP FUNCTION fin_conciliacao_item_sem_socio();
DROP TABLE fin_cartao_fatura_fechamento;
DROP TABLE fin_cartao_fatura_item;
DROP TABLE fin_cartao_fatura;
DROP FUNCTION fin_cartao_proximo_dia(date, integer);
DROP FUNCTION fin_dia_no_mes(date, integer);

-- A regra da auditoria do worker como era (0242).
CREATE OR REPLACE FUNCTION worker_auditoria_tecnica() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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


-- As regras como eram (0202 e 0220).
CREATE OR REPLACE FUNCTION fin_conta_pagar_baixa_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual integer;
  valor_parcela bigint;
  pago bigint;
  origem fin_conta;
  hoje date;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT max(versao) INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id;
  IF atual IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: abra de novo antes de pagar.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao WHERE conta_id = NEW.conta_id AND versao = NEW.versao) THEN
    RAISE EXCEPTION 'A conta ainda não foi aprovada: só conta aprovada é paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.valor_centavos INTO valor_parcela
  FROM fin_conta_pagar_parcela p JOIN fin_conta_pagar_versao v ON v.id = p.versao_id
  WHERE v.conta_id = NEW.conta_id AND v.versao = NEW.versao AND p.numero = NEW.parcela;
  IF valor_parcela IS NULL THEN
    RAISE EXCEPTION 'Parcela não encontrada nesta conta.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(b.principal_centavos), 0) INTO pago FROM fin_conta_pagar_baixa b
  WHERE b.conta_id = NEW.conta_id AND b.versao = NEW.versao AND b.parcela = NEW.parcela
    AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id);
  IF pago + NEW.principal_centavos > valor_parcela THEN
    RAISE EXCEPTION 'O pagamento passa do que falta pagar desta parcela.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO origem FROM fin_conta WHERE id = NEW.conta_financeira_id;
  IF origem.id IS NULL OR origem.unidade_id <> conta.unidade_id OR NOT origem.ativa OR NOT fin_conta_pagar_pode_sair_de(origem.tipo) THEN
    RAISE EXCEPTION 'Escolha uma conta ativa da loja de onde saiu o dinheiro (banco, cofre ou cartão da empresa).' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = conta.unidade_id;
  IF NEW.dia > hoje THEN
    RAISE EXCEPTION 'O pagamento é de hoje ou de um dia que já passou.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION fin_conta_pagar_sem_aporte() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'fin_conta_pagar_versao' THEN
    IF NEW.versao = 1 THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM 1 FROM public.fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.fin_socio_movimento m WHERE m.conta_pagar_id = NEW.conta_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_socio_movimento_estorno x WHERE x.movimento_id = m.id)) THEN
    RAISE EXCEPTION '%', CASE TG_TABLE_NAME
      WHEN 'fin_conta_pagar_baixa' THEN 'Esta conta já foi paga com o dinheiro do sócio (aporte): não registre outro pagamento.'
      WHEN 'fin_conta_pagar_versao' THEN 'Esta conta foi paga pelo sócio (aporte): peça a um sócio para estornar o aporte antes de mudar a conta.'
      ELSE 'Esta conta foi paga pelo sócio (aporte): peça a um sócio para estornar o aporte antes de cancelar a conta.' END
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION fin_socio_movimento_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT fin_pode_ver_socios(NEW.por, NEW.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios lançam o movimento dos sócios.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = NEW.socio_id AND up.unidade_id = NEW.unidade_id
                 AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')) THEN
    RAISE EXCEPTION 'O movimento é de um sócio da loja (sócio investidor ou sócio gerente).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conta_financeira_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM fin_conta c WHERE c.id = NEW.conta_financeira_id AND c.unidade_id = NEW.unidade_id AND c.ativa) THEN
    RAISE EXCEPTION 'Escolha uma conta do financeiro ativa da loja.' USING ERRCODE = 'check_violation';
  END IF;
  -- A conta paga pelo sócio, uma vez só (o dobro): a conta travada PRIMEIRO, como no pagamento e no cancelamento (a mesma
  -- ordem: sem impasse; revisão do PR 775, L2), e TODA conferência do estado da conta DEPOIS da trava (2ª rodada, B1: o
  -- cancelamento que entra enquanto o aporte espera é visto). A conta da loja e não cancelada; nenhum outro aporte em vigor
  -- (não estornado) para ela; sem pagamento em vigor (já paga pela empresa: não); o aporte IGUAL ao valor da versão que vale.
  IF NEW.conta_pagar_id IS NOT NULL THEN
    PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_pagar_id FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM fin_conta_pagar c WHERE c.id = NEW.conta_pagar_id AND c.unidade_id = NEW.unidade_id
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id)) THEN
      RAISE EXCEPTION 'A conta a pagar é de outra loja ou está cancelada.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fin_socio_movimento m WHERE m.conta_pagar_id = NEW.conta_pagar_id
               AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno x WHERE x.movimento_id = m.id)) THEN
      RAISE EXCEPTION 'Esta conta a pagar já foi paga por um aporte do sócio: peça a um sócio para estornar aquele aporte antes.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = NEW.conta_pagar_id
               AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) THEN
      RAISE EXCEPTION 'Esta conta a pagar já tem pagamento registrado: o sócio não paga de novo.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.valor_centavos IS DISTINCT FROM (SELECT v.valor_centavos FROM fin_conta_pagar_versao v WHERE v.conta_id = NEW.conta_pagar_id ORDER BY v.versao DESC LIMIT 1) THEN
      RAISE EXCEPTION 'O aporte que paga uma conta a pagar tem de ser igual ao valor da conta.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.dia > (SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date FROM unidade u WHERE u.id = NEW.unidade_id) THEN
    RAISE EXCEPTION 'O dia do movimento não pode ser depois de hoje.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


DROP INDEX fin_conta_pagar_baixa_da_entrada;
DROP INDEX fin_conta_pagar_baixa_do_socio;
ALTER TABLE fin_conta_pagar_baixa DROP CONSTRAINT fin_conta_pagar_baixa_sem_acrescimo;
ALTER TABLE fin_conta_pagar_baixa DROP CONSTRAINT fin_conta_pagar_baixa_de_onde;
ALTER TABLE fin_conta_pagar_baixa DROP COLUMN entrada_id;
ALTER TABLE fin_conta_pagar_baixa DROP COLUMN socio_movimento_id;
ALTER TABLE fin_conta_pagar_baixa ALTER COLUMN conta_financeira_id SET NOT NULL;

DROP TABLE estoque_entrada_pago;
DROP FUNCTION fin_compra_valor_da_entrada(bigint);
DROP FUNCTION estoque_entrada_pago_regra();

-- A categoria da fatura (nenhuma conta a usa: conferido acima) sai, e o contador das categorias volta ao que era.
ALTER TABLE fin_categoria DISABLE TRIGGER fin_categoria_sem_apagar;
DELETE FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao';
ALTER TABLE fin_categoria ENABLE TRIGGER fin_categoria_sem_apagar;
SELECT setval(pg_get_serial_sequence('fin_categoria', 'id'), (SELECT max(id) FROM fin_categoria));

ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra', 'despesa_fixa', 'motoboy'));
