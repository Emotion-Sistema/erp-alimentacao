-- 0082: capacidade da cozinha por quem entrou nos tablets (decisão 0065; resposta do responsável em 15/12/2026: "vai de
-- acordo com quem está logado no momento").
--
-- A previsão de tempo conta, para cada tipo de produção, quantas pessoas estão agora nos tablets cuja tela mostra o tipo.
-- A loja online (papel restrito erp_loja, decisão 0059) também faz a previsão, mas não lê as presenças, as estações nem a
-- equipe. Por isso a contagem fica numa função estreita (SECURITY DEFINER, search_path fixo), que devolve SÓ números:
-- nenhum id, nome ou horário de pessoa. Não muda nenhuma tabela.
--
-- Quem conta (as mesmas condições para tocar na tela, `atorDaEstacao`): presença aberta e não vencida (o fim do turno vale
-- mesmo antes de alguém fechar a presença), em tablet da unidade não desligado, de pessoa ativa que ainda tem o cargo com
-- que entrou, nessa unidade, e cujo cargo OPERA a tela do tablet (decisão 0064, a mesma regra de cada toque): a cozinha
-- (cozinheira e auxiliar) em qualquer tela; o atendente, o supervisor e os gerentes só na tela da cafeteria ("Por tipo" só
-- com tipos da cafeteria). Quem está preso num tablet cuja tela não opera não conta. Os cargos estão escritos aqui porque a
-- matriz vive no código: o teste `capacidade-quem-entrou.teste.ts` confere que batem com `permissoes.ts`.
-- A tela do tablet diz os tipos: "tipos" = os marcados; "geral" = os da cozinha; "tudo" (ou sem tela escolhida) = todos;
-- "elevador" = nenhum.
--
-- Devolve uma linha por tipo (tipo_id, área, pessoas) e uma por área (tipo_id nulo, área, pessoas distintas na área). Sem
-- ninguém, nenhuma linha. STABLE: dentro de uma consulta, vê o mesmo instante que ela (quem troca de tablet no meio conta
-- uma vez só).
--
-- Reverter: a previsão (gestão, worker e loja) chama esta função. Volte o código para a versão sem ela ANTES de rodar o
-- .down.sql; senão a previsão de tempo dá erro até o código voltar (decisão 0065).
CREATE FUNCTION capacidade_por_quem_entrou(p_unidade integer) RETURNS TABLE (tipo_id integer, area text, pessoas integer)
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

-- Nenhuma para PUBLIC; o aplicativo, o worker e a loja executam (a loja pela lista FUNCOES_DA_LOJA do papeis-regras.ts,
-- que o papeis.ts aplica a cada implantação; aqui também, para um banco que já tem os papéis).
REVOKE ALL ON FUNCTION capacidade_por_quem_entrou(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION capacidade_por_quem_entrou(integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION capacidade_por_quem_entrou(integer) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION capacidade_por_quem_entrou(integer) TO erp_loja;
  END IF;
END $$;
