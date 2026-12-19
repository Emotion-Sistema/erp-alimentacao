-- Reverte a 0089 (só em desenvolvimento). Recusa se alguém está com senha provisória: sem a marca, a senha provisória
-- (que outra pessoa conhece) viraria a senha de sempre da pessoa, sem ela trocar.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario WHERE senha_provisoria) THEN
    RAISE EXCEPTION 'Há pessoas com senha provisória (usuario.senha_provisoria): defina a senha delas antes de reverter a 0089.';
  END IF;
END $$;

ALTER TABLE usuario DROP COLUMN senha_provisoria;

-- A capacidade volta a contar só a cozinha (e, na tela da cafeteria, os cargos dela), como na 0082.
CREATE OR REPLACE FUNCTION capacidade_por_quem_entrou(p_unidade integer) RETURNS TABLE (tipo_id integer, area text, pessoas integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH telas AS (
    SELECT e.id AS estacao_id, coalesce(t.tela, 'tudo') AS tela, t.tipos,
      -- Tela da cafeteria (decisão 0064, `ehConfigDaCafeteria`): "Por tipo" com pelo menos um tipo e todos da cafeteria.
      coalesce(t.tela = 'tipos' AND cardinality(t.tipos) > 0
        AND NOT EXISTS (SELECT 1 FROM tipo_producao x WHERE x.id = ANY (t.tipos) AND x.area <> 'cafeteria'), false) AS da_cafeteria
    FROM estacao e
    LEFT JOIN LATERAL (SELECT y.tela, y.tipos FROM estacao_tela y WHERE y.estacao_id = e.id ORDER BY y.id DESC LIMIT 1) t ON true
    WHERE e.revogada_em IS NULL AND e.unidade_id = p_unidade
  ), presentes AS (
    SELECT DISTINCT p.usuario_id, tp.id AS tipo_id, tp.area
    FROM estacao_presenca p
    JOIN telas s ON s.estacao_id = p.estacao_id
    JOIN usuario u ON u.id = p.usuario_id AND u.ativo
    JOIN tipo_producao tp ON CASE s.tela
        WHEN 'tipos' THEN tp.id = ANY (s.tipos)
        WHEN 'geral' THEN tp.area = 'cozinha'
        WHEN 'tudo' THEN true
        ELSE false END
    WHERE p.saiu_em IS NULL AND p.expira_em > now()
      AND (p.cargo IN ('cozinheira', 'auxiliar_cozinha')
           OR (s.da_cafeteria AND p.cargo IN ('atendente', 'supervisor', 'gerente', 'gerente_geral')))
      AND EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p.usuario_id AND up.perfil_codigo = p.cargo
                  AND up.unidade_id = p_unidade AND up.removido_em IS NULL))
  SELECT x.tipo_id, x.area, count(DISTINCT x.usuario_id)::int
  FROM presentes x
  GROUP BY GROUPING SETS ((x.tipo_id, x.area), (x.area))
$$;
