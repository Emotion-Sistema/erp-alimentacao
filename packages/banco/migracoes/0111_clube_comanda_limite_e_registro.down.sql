-- Volta da 0111 (Clube, ajuste 5c). Recusada se já houver comanda identificada sem pontos: a volta faria essa comanda ganhar
-- pontos quando paga (e apagaria a marca, RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pedido_clube WHERE NOT ganha_pontos) THEN
    RAISE EXCEPTION 'Volta da 0111 recusada: há comanda do Clube identificada sem pontos (passou do limite do dia).';
  END IF;
END $$;

-- As funções da 0106, letra por letra.
CREATE OR REPLACE FUNCTION clube_comanda_identificar(p_pedido integer, p_resumo text, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  n integer;
  v_fuso text;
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
  -- conta dele; e cada conta entra em no máximo 5 comandas por dia (no fuso da unidade), uma conta de cada vez.
  IF EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = k.conta_id AND f.usuario_id = p_por) THEN
    RETURN 'proprio_funcionario';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  IF (SELECT count(*) FROM pedido_clube x
      WHERE x.conta_id = k.conta_id AND x.em >= date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso) >= 5 THEN
    RETURN 'teto_do_dia:' || k.conta_id;
  END IF;
  INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por) VALUES (p_pedido, k.conta_id, k.id, p_por);
  RETURN 'identificado';
EXCEPTION WHEN unique_violation THEN
  -- O mesmo código usado ao mesmo tempo em outra comanda: só uma fica com ele.
  RETURN 'codigo_invalido';
END $$;
REVOKE ALL ON FUNCTION clube_comanda_identificar(integer, text, integer) FROM PUBLIC;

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

DROP INDEX pedido_clube_em;
DROP INDEX pedido_clube_conta_em;
ALTER TABLE pedido_clube DROP COLUMN ganha_pontos;
