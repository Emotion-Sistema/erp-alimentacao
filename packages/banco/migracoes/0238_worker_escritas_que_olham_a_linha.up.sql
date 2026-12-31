-- Segurança S11b do papel do worker (erp_worker), 31/12/2026 (decisão 0011, adendo S11b; pontos da revisão do PR 796).
-- Condição: alguém executar SQL como erp_worker (o processo do worker invadido ou uma injeção).
--
-- Com a regra invertida nas tabelas (papeis-regras.ts, ESCRITAS_DO_WORKER), o worker grava só onde as tarefas dele gravam. Duas
-- escritas que ficam ainda precisam olhar a linha:
--   1. limite_tentativa, apagar: o worker zerava qualquer contador de tentativa (o de login da equipe, o do código de entrada,
--      o do segundo fator) e voltava a ter as tentativas. A tarefa dele (limparDadosCurtosDaLoja) só apaga os de mais de 2 dias:
--      um gatilho só para current_user = 'erp_worker' aceita só esses.
--   2. loja_estorno_confirmar (a devolução online confirmada, SECURITY DEFINER): aceitava qualquer `p_por` e qualquer origem. A
--      tarefa do worker (processarUmaDevolucao) confirma só a resposta do provedor ao pedido DELE ("worker"), com o autor técnico
--      da loja online. Pelo login do worker (session_user, a função roda como o dono), só isso; a gestão ("Tentar de novo",
--      com a pessoa) e a rota do aviso continuam como antes.
-- E um furo do S11a (PR 796) que a análise do caminho achou: a conferência do Pix do caixa pelo worker (conferirCobrancasPix ->
-- tratarPagamentoPix -> o Pago no caixa) trava o caixa da cobrança com SELECT ... FOR SHARE (no código e no gatilho
-- caixa_recebimento_na_sessao), e o PostgreSQL pede UPDATE em ao menos uma coluna para isso. O S11a tirou do worker toda escrita
-- em caixa_sessao: o Pix do caixa pago sem o aviso do banco não entrava pela conferência ("permission denied for table
-- caixa_sessao"; o aviso, que roda na gestão, continuava). 3. O worker volta a ter UPDATE só na coluna id (papeis-regras.ts),
-- para travar, e este gatilho recusa qualquer mudança ou exclusão por ele: trava, nunca muda.
-- Funções com o caminho de busca fixo, sem EXECUTE para ninguém novo. Nada se apaga (RC-17); a volta devolve exatamente o que
-- havia.

SET LOCAL lock_timeout = '5s';

-- 1. Os contadores de tentativa: o worker apaga só os de mais de 2 dias.
CREATE FUNCTION worker_limite_tentativa_so_os_velhos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (OLD.janela < now() - interval '2 days') THEN
    RAISE EXCEPTION 'O worker só apaga contador de tentativa de mais de 2 dias.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION worker_limite_tentativa_so_os_velhos() FROM PUBLIC;
CREATE TRIGGER limite_tentativa_worker_so_os_velhos BEFORE DELETE ON limite_tentativa
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_limite_tentativa_so_os_velhos();

-- 2. A devolução online confirmada: pelo worker, só a resposta à tarefa dele, com o autor técnico da loja online. O resto, igual
--    ao da 0077.
CREATE OR REPLACE FUNCTION loja_estorno_confirmar(p_estorno integer, p_id_devolucao text, p_valor integer, p_rodada integer, p_origem text, p_por integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record;
DECLARE gravado text;
BEGIN
  IF session_user = 'erp_worker'
     AND (p_origem IS DISTINCT FROM 'worker' OR p_por IS DISTINCT FROM (SELECT u.id FROM usuario u WHERE u.login = 'sistema.loja_online')) THEN
    RAISE EXCEPTION 'O worker só confirma a devolução da tarefa dele, com o autor técnico da loja online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_origem NOT IN ('worker', 'aviso', 'pessoa') THEN
    RAISE EXCEPTION 'A devolução só é confirmada pela resposta do provedor (worker, aviso ou o "Tentar de novo").';
  END IF;
  SELECT x.id, x.estado, x.valor_centavos, x.rodada, x.loja_pagamento_id, x.id_devolucao, x.ocupado_ate INTO e FROM loja_estorno x WHERE x.id = p_estorno FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.';
  END IF;
  IF e.estado IN ('estornado', 'resolvido_a_mao') THEN
    RETURN false;
  END IF;
  IF p_valor IS DISTINCT FROM e.valor_centavos THEN
    RAISE EXCEPTION 'A devolução confirmada tem de ser do valor pago.';
  END IF;
  IF p_rodada IS NULL OR p_rodada < 1 OR p_rodada > e.rodada THEN
    RAISE EXCEPTION 'A confirmação não é de uma rodada pedida desta devolução.';
  END IF;
  IF p_id_devolucao IS NULL OR p_id_devolucao !~ '^[A-Za-z0-9]{1,64}$' THEN
    RAISE EXCEPTION 'Identificador da devolução do provedor inválido.';
  END IF;
  -- Revisão (15/12/2026): o identificador tem de ser o que o provedor deu quando a devolução foi pedida nesta rodada. Sem
  -- identificador gravado (o provedor devolveu na hora), só a resposta direta ao pedido confirma: o worker ou o "Tentar de
  -- novo", com a devolução ocupada por eles naquele momento. O aviso precisa do identificador gravado.
  SELECT v.id_devolucao INTO gravado FROM loja_estorno_evento v
    WHERE v.estorno_id = e.id AND v.rodada = p_rodada AND v.tipo = 'em_processamento' AND v.id_devolucao IS NOT NULL ORDER BY v.id DESC LIMIT 1;
  IF gravado IS NULL AND p_rodada = e.rodada THEN
    gravado := e.id_devolucao;
  END IF;
  IF gravado IS NOT NULL THEN
    IF p_id_devolucao <> gravado THEN
      RAISE EXCEPTION 'A confirmação não é da devolução pedida ao provedor nesta rodada.';
    END IF;
  ELSIF NOT (p_origem IN ('worker', 'pessoa') AND e.ocupado_ate IS NOT NULL AND e.ocupado_ate > clock_timestamp()) THEN
    RAISE EXCEPTION 'Sem o identificador gravado no pedido desta rodada, só a resposta direta do provedor ao pedido confirma.';
  END IF;
  INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por)
  VALUES (e.id, 'devolvido', p_origem, p_rodada, p_id_devolucao, p_valor, p_por);
  UPDATE loja_estorno SET estado = 'estornado', id_devolucao = p_id_devolucao, estornado_em = clock_timestamp(), ocupado_ate = NULL, erro = NULL WHERE id = e.id;
  UPDATE loja_pagamento SET estado = 'estornado' WHERE id = e.loja_pagamento_id AND estado = 'estorno_pendente';
  RETURN true;
END $$;

-- 3. O caixa: o worker trava (FOR SHARE), nunca muda nem apaga.
CREATE FUNCTION worker_caixa_sessao_so_trava() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'O worker só trava o caixa (para conferir o Pix), nunca muda.' USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION worker_caixa_sessao_so_trava() FROM PUBLIC;
-- O nome vem antes de caixa_sessao_imutavel (0044) na ordem alfabética: a recusa do worker aparece primeiro.
CREATE TRIGGER caixa_sessao_do_worker_so_trava BEFORE UPDATE OR DELETE ON caixa_sessao
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_caixa_sessao_so_trava();
