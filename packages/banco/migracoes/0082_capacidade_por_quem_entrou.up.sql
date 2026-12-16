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
-- que entrou, nessa unidade. A tela do tablet diz os tipos: "tipos" = os marcados; "geral" = os da cozinha; "tudo" (ou sem
-- tela escolhida) = todos; "elevador" = nenhum.
--
-- Devolve uma linha por tipo (tipo_id, área, pessoas) e uma por área (tipo_id nulo, área, pessoas distintas na área). Sem
-- ninguém, nenhuma linha. STABLE: dentro de uma consulta, vê o mesmo instante que ela (quem troca de tablet no meio conta
-- uma vez só).
CREATE FUNCTION capacidade_por_quem_entrou(p_unidade integer) RETURNS TABLE (tipo_id integer, area text, pessoas integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH presentes AS (
    SELECT DISTINCT p.usuario_id, tp.id AS tipo_id, tp.area
    FROM estacao_presenca p
    JOIN estacao e ON e.id = p.estacao_id AND e.revogada_em IS NULL AND e.unidade_id = p_unidade
    JOIN usuario u ON u.id = p.usuario_id AND u.ativo
    LEFT JOIN LATERAL (SELECT t.tela, t.tipos FROM estacao_tela t WHERE t.estacao_id = e.id ORDER BY t.id DESC LIMIT 1) t ON true
    JOIN tipo_producao tp ON CASE coalesce(t.tela, 'tudo')
        WHEN 'tipos' THEN tp.id = ANY (t.tipos)
        WHEN 'geral' THEN tp.area = 'cozinha'
        WHEN 'tudo' THEN true
        ELSE false END
    WHERE p.saiu_em IS NULL AND p.expira_em > now()
      AND EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p.usuario_id AND up.perfil_codigo = p.cargo
                  AND up.unidade_id = e.unidade_id AND up.removido_em IS NULL))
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
