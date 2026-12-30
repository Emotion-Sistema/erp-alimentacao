-- Os presentes do worker ("sentimos sua falta"), uma conta por transação (revisão do PR 752, L2). Antes, a função
-- clube_presentes_dar dava o presente a até 500 contas NUMA transação só, e cada conta ficava travada (a trava da conta do
-- Clube) até o fim da volta inteira: um cancelamento de pedido de uma dessas contas, que já tinha travado os itens do estoque
-- e a fatura (a ordem única: a cobrança, o pedido, o estoque, a fatura do convênio e, por último, a conta do Clube), esperava
-- a volta toda com o ingrediente preso. Agora:
--   - clube_presentes_candidatas(limite, conta, depois_de): quem pode receber o presente agora (a mesma escolha de antes, na
--     mesma ordem das contas), sem travar nada e sem gravar nada; `depois_de` continua a lista a partir da última conta
--     tentada (revisão do PR 762, L1: uma conta que dá erro sempre não fica na frente das outras para sempre);
--   - clube_presente_sentimos_falta_dar(conta, ref): dá o presente a UMA conta, com a trava só dela, conferindo tudo de novo
--     (o Clube e o presente ligados, o membro ativo, a conta não apagada e que ela ainda é candidata com essa referência).
--   O worker chama a segunda uma vez por conta, cada uma na sua transação: a conta fica travada só o tempo do próprio
--   presente, e um erro numa conta não para as outras. Uma trava só por transação: dois workers ao mesmo tempo não se
--   esperam (a trava "uma volta por vez" deixa de ser necessária); a chave do presente impede o mesmo presente duas vezes.
-- A função antiga fica (a volta desta migração e o histórico); o worker deixa de usá-la. Só funções novas (sem tabela, sem
-- dado). Reversível: a volta tira as duas.
SET LOCAL lock_timeout = '5s';

-- 1. Quem pode receber o "sentimos sua falta" agora (a escolha da clube_presentes_dar, sem travar): o membro ativo, com o
--    cadastro do Clube, sem pedido feito há os dias escolhidos (desde o último pedido feito desde a entrada, ou desde a
--    entrada), que ainda não recebeu o presente por esse último pedido. Nada com o Clube ou o presente desligados. Com
--    `p_conta`, só aquela conta (a conferência do presente de uma conta). Com `p_depois_de`, só as contas de número maior.
CREATE FUNCTION clube_presentes_candidatas(p_limite integer, p_conta integer DEFAULT NULL, p_depois_de integer DEFAULT NULL) RETURNS TABLE (conta_id integer, ref text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
BEGIN
  IF p_limite IS NULL OR p_limite < 1 OR p_limite > 5000 THEN
    RAISE EXCEPTION 'Limite de presentes por volta inválido.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'sentimos_falta';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL OR cfg.dias_sem_pedir IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT q.conta_id, q.ref FROM (
      SELECT m.conta_id, CASE WHEN u.id IS NULL THEN 'membro:' || m.id ELSE 'pedido:' || u.id END AS ref, coalesce(u.criado_em, m.entrou_em) AS desde
      FROM clube_membro m
      LEFT JOIN LATERAL (SELECT o.id, o.criado_em FROM loja_pedido o
                         WHERE o.conta_id = m.conta_id AND o.criado_em >= m.entrou_em
                           AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
                         ORDER BY o.criado_em DESC, o.id DESC LIMIT 1) u ON true
      WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
        AND EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = m.conta_id)
        AND (p_conta IS NULL OR m.conta_id = p_conta)
        AND (p_depois_de IS NULL OR m.conta_id > p_depois_de)
    ) q
    WHERE q.desde + make_interval(days => cfg.dias_sem_pedir) <= clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = q.conta_id AND g.tipo = 'presente' AND g.presente = 'sentimos_falta' AND g.presente_ref = q.ref)
    ORDER BY q.conta_id LIMIT p_limite;
END $$;
REVOKE ALL ON FUNCTION clube_presentes_candidatas(integer, integer, integer) FROM PUBLIC;

-- 2. O presente de UMA conta, na transação de quem chama (o worker: uma por conta). Trava só a conta (a última da ordem única);
--    depois da trava, confere de novo que a conta ainda é candidata com esta referência (o que mudou no meio, como um pedido
--    novo ou o Clube desligado, vale) e lê o valor do presente (revisão do PR 762, L4: o valor que vale é o de depois da
--    trava). Devolve se gravou. Um presente que não confere não derruba nada (fica o aviso no registro do banco).
CREATE FUNCTION clube_presente_sentimos_falta_dar(p_conta integer, p_ref text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  gravou boolean := false;
BEGIN
  IF p_conta IS NULL OR p_ref IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     -- Ainda candidata, com esta referência (a escolha de clube_presentes_candidatas, só desta conta).
     OR NOT EXISTS (SELECT 1 FROM clube_presentes_candidatas(1, p_conta) c WHERE c.conta_id = p_conta AND c.ref = p_ref) THEN
    RETURN false;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'sentimos_falta';
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
    VALUES (p_conta, 'presente', cfg.valor, 'infinity', 'sentimos_falta', p_ref, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
    gravou := FOUND;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente "sentimos sua falta" do Clube não entrou (conta %).', p_conta;
  END;
  RETURN gravou;
END $$;
REVOKE ALL ON FUNCTION clube_presente_sentimos_falta_dar(integer, text) FROM PUBLIC;

-- 3. Só o worker (como a clube_presentes_dar na prática): a gestão não dá presentes.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION clube_presentes_candidatas(integer, integer, integer), clube_presente_sentimos_falta_dar(integer, text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION clube_presentes_candidatas(integer, integer, integer), clube_presente_sentimos_falta_dar(integer, text) TO erp_worker;
  END IF;
END $$;
