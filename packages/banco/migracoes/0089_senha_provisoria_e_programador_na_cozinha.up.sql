-- 0089: senha provisória (decisão 0011, seção 2; responsável, 19/12/2026: "Programador pode conseguir excluir qualquer um,
-- inclusive em casos de perda de celular ou senha"). "Definir nova senha" (sócio investidor fora da quarentena e
-- programador) grava uma senha gerada pelo sistema e liga esta marca: com ela, o login não abre sessão; a pessoa cria a
-- senha dela na mesma tela de entrada, e a marca desliga. A senha provisória nunca é guardada (só o hash, como toda senha).
-- Só adiciona: as linhas que já existem ficam com "não" (nada muda para quem já entra).
--
-- No mesmo dia o responsável respondeu "Programador pode fazer tudo!!!" (marca Pago, opera o caixa e a cozinha): o
-- programador entra no tablet da cozinha com o código (CARGOS_DA_ESTACAO) e, quando está lá, conta como uma pessoa a mais
-- na capacidade da estimativa de tempo (RC-10, decisão 0065), como a cozinheira e a auxiliar. A função muda só nessa
-- lista; a assinatura e as permissões (erp_app, erp_worker, erp_loja) ficam as mesmas.

ALTER TABLE usuario ADD COLUMN senha_provisoria boolean NOT NULL DEFAULT false;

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
      AND (p.cargo IN ('cozinheira', 'auxiliar_cozinha', 'programador')
           OR (s.da_cafeteria AND p.cargo IN ('atendente', 'supervisor', 'gerente', 'gerente_geral')))
      AND EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p.usuario_id AND up.perfil_codigo = p.cargo
                  AND up.unidade_id = p_unidade AND up.removido_em IS NULL))
  SELECT x.tipo_id, x.area, count(DISTINCT x.usuario_id)::int
  FROM presentes x
  GROUP BY GROUPING SETS ((x.tipo_id, x.area), (x.area))
$$;
