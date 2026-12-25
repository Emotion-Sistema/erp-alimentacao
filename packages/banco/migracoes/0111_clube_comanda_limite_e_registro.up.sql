-- 0111: Clube E-MOTION, ajuste 5c (decisão 0072; H109 aprovada pelo responsável em 25/12/2026 com o teto de 2, e H150 a
-- H155): só 2 comandas por dia por conta GANHAM pontos; da 3ª em diante o membro continua identificado (o alerta de alergia,
-- a troca de pontos por prêmio e a cortesia de aniversário), mas a comanda não dá pontos, e os sócios são avisados. O
-- registro para os sócios ("Comandas do Clube", na aba "Clube: membros") é lido pela gestão das tabelas que já existem.
-- Reversível (0111 down, recusada se já houver comanda identificada sem pontos).
--
-- Responsável, 25/12/2026: "H109 ok, somente duas comandas ganha pontos e mesmo assim deve-se haver um registro para os
-- sócios saberem qual horário foi, se usou desconto de funcionário, valor pago, e quantidade de pontos recebido."

-- 1. Cada identificação diz, na hora, se a comanda ganha pontos (decidido pelo banco, sob a trava da conta; nunca muda:
--    pedido_clube é só de inserção). As identificações de antes ficam com pontos (era a regra delas).
ALTER TABLE pedido_clube ADD COLUMN ganha_pontos boolean NOT NULL DEFAULT true;
ALTER TABLE pedido_clube ALTER COLUMN ganha_pontos DROP DEFAULT;
-- Para contar as do dia de uma conta (e para a lista dos sócios por dia).
CREATE INDEX pedido_clube_conta_em ON pedido_clube (conta_id, em);
CREATE INDEX pedido_clube_em ON pedido_clube (em);

-- 2a. Identificar o membro na comanda pelo código (H98). Uma de cada vez por comanda (a trava do pedido). O código: o resumo
--     que só UMA conta tem valendo agora, ainda não usado. Respostas sem dizer nada da conta: identificado,
--     identificado_sem_pontos:<conta> (H109 com teto 2 e H150: a conta já ganha pontos em 2 comandas hoje; o membro fica
--     identificado, mas esta comanda não dá pontos; o número da conta vai para o alerta dos sócios, nunca para a tela),
--     codigo_invalido, ja_identificada, fechada, clube_desligado e proprio_funcionario (quem identifica é ligado à conta
--     como funcionário, H109). Trava: o pedido, depois a conta.
CREATE OR REPLACE FUNCTION clube_comanda_identificar(p_pedido integer, p_resumo text, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  n integer;
  v_fuso text;
  v_pontos boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Identificar na comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT clube_comanda_aberta(p_pedido) THEN
    RETURN 'fechada';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_comanda_ativa(p_pedido)) THEN
    RETURN 'ja_identificada';
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 'clube_desligado';
  END IF;
  SELECT count(*) INTO n FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id);
  IF n <> 1 THEN
    RETURN 'codigo_invalido';
  END IF;
  SELECT c.id, c.conta_id INTO k FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id)
  FOR UPDATE;
  IF clube_membro_ativo(k.conta_id) IS NULL THEN
    RETURN 'codigo_invalido';
  END IF;
  -- H109 (revisão do PR 408, M4): quem da equipe é ligado à conta (mesmo que o vínculo já tenha terminado) não identifica a
  -- conta dele.
  IF EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = k.conta_id AND f.usuario_id = p_por) THEN
    RETURN 'proprio_funcionario';
  END IF;
  -- H109 (responsável, 25/12/2026: "somente duas comandas ganha pontos"): no dia (no fuso da unidade, pela hora do banco),
  -- só 2 comandas da conta ganham pontos, uma conta de cada vez (a trava da conta). Contam as identificações com pontos que
  -- não foram tiradas da comanda (o engano do atendente não gasta a vez do cliente, H151).
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  v_pontos := (SELECT count(*) FROM pedido_clube x
               WHERE x.conta_id = k.conta_id AND x.ganha_pontos
                 AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim f WHERE f.pedido_clube_id = x.id)
                 AND x.em >= date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso) < 2;
  INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, ganha_pontos) VALUES (p_pedido, k.conta_id, k.id, p_por, v_pontos);
  IF v_pontos THEN
    RETURN 'identificado';
  END IF;
  RETURN 'identificado_sem_pontos:' || k.conta_id;
EXCEPTION WHEN unique_violation THEN
  -- O mesmo código usado ao mesmo tempo em outra comanda: só uma fica com ele.
  RETURN 'codigo_invalido';
END $$;
REVOKE ALL ON FUNCTION clube_comanda_identificar(integer, text, integer) FROM PUBLIC;

-- 3b. Os pontos de uma conta paga da comanda (H101, H43): do membro identificado (ativo) numa comanda que ganha pontos
--     (H109, teto 2), com as regras que valem agora; a base é o total pago sem a taxa de serviço e sem a parte da empresa
--     (convênio); reais inteiros. Nada: sem linha. A conferência do extrato usa esta mesma função (o ganho forjado numa
--     comanda sem pontos é recusado).
CREATE OR REPLACE FUNCTION clube_pontos_da_comanda(p_evento integer) RETURNS TABLE (conta_id integer, pontos integer, versao_id integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  pc record;
  v record;
  base integer;
  fatura integer;
  n integer;
BEGIN
  SELECT x.id, x.pedido_id, x.tipo, x.total_centavos, p.servico_porcento, p.canal INTO e
    FROM pedido_conta_evento x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = p_evento;
  IF e.id IS NULL OR e.tipo <> 'quitada' OR e.canal <> 'loja' THEN
    RETURN;
  END IF;
  SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(e.pedido_id) a;
  IF pc.id IS NULL OR clube_membro_ativo(pc.conta_id) IS NULL THEN
    RETURN;
  END IF;
  IF NOT (SELECT c.ganha_pontos FROM pedido_clube c WHERE c.id = pc.id) THEN
    RETURN;
  END IF;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF v.id IS NULL OR NOT v.ligado OR v.pontos_por_real <= 0 OR v.pontos_validade_meses IS NULL THEN
    RETURN;
  END IF;
  base := caixa_base_sem_servico(e.total_centavos, e.servico_porcento);
  SELECT coalesce(sum(g.valor_centavos), 0) INTO fatura FROM pedido_pagamento g
  WHERE g.pedido_id = e.pedido_id AND g.forma = 'fatura_empresa' AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno s WHERE s.pagamento_id = g.id);
  n := (greatest(coalesce(base, 0) - fatura, 0) / 100) * v.pontos_por_real;
  IF n > 0 THEN
    conta_id := pc.conta_id;
    pontos := n;
    versao_id := v.id;
    RETURN NEXT;
  END IF;
END $$;
REVOKE ALL ON FUNCTION clube_pontos_da_comanda(integer) FROM PUBLIC;
