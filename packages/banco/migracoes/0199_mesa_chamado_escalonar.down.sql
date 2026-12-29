-- Reverte a 0199. Os degraus gravados são histórico (RC-17): com algum, a volta é recusada (apagar exige decisão).
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mesa_chamado_degrau) THEN
    RAISE EXCEPTION 'A 0199 não volta: já há degraus de chamado gravados (histórico).';
  END IF;
END $$;
DROP FUNCTION mesa_conta_sem_entrar_em_aberto(integer, text);
DROP FUNCTION mesa_chamado_situacao(integer);
-- A da 0196, letra por letra.
CREATE OR REPLACE FUNCTION mesa_chamados_em_aberto(p_sessao_id integer)
RETURNS TABLE (motivo text, criado_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.motivo, a.criado_em
  FROM mesa_sessao s
  JOIN pedido p ON p.id = s.pedido_id
  JOIN aviso a ON a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = s.id::text
  -- Um aviso pode juntar vários motivos (regra 3 do responsável, 29/12/2026: "ajustar o pedido + outra coisa"): uma linha por
  -- motivo. O aviso de um motivo só (e os de antes) tem só `motivo`.
  CROSS JOIN LATERAL jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(a.dados->'motivos') = 'array' THEN a.dados->'motivos' ELSE jsonb_build_array(a.dados->>'motivo') END) AS x(motivo)
  WHERE s.id = p_sessao_id
    -- O celular vale no máximo 12 horas (o cookie): o índice (unidade_id, criado_em) só olha esse pedaço.
    AND a.criado_em > now() - interval '12 hours'
    AND a.criado_em >= coalesce((SELECT max(e.em) FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'atendido'), '-infinity'::timestamptz)
    AND (a.expira_em IS NULL OR a.expira_em > now())
    AND NOT EXISTS (
      SELECT 1 FROM aviso_destino d
      WHERE d.aviso_id = a.id
        AND (CASE
          WHEN EXISTS (SELECT 1 FROM aviso_resolucao r WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id)
          THEN (SELECT r.resolvido FROM aviso_resolucao r WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id ORDER BY r.id DESC LIMIT 1)
          ELSE d.resolvido_em IS NOT NULL END))
  ORDER BY a.id, x.motivo
$$;
DROP FUNCTION mesa_chamado_respondido_em(bigint);
DROP TABLE mesa_chamado_degrau;
DROP INDEX aviso_mesa_chamado_em;
