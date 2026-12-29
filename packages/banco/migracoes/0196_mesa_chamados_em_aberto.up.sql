-- 0196: os chamados do garçom ainda em aberto de um celular da mesa (G4, item 20, revisão do PR 710; decisão 0034, H-G4-2).
--
-- A loja (erp_loja) precisa saber, ao receber um chamado pelo celular da mesa, se este celular já tem aviso de chamado que
-- ninguém resolveu ("Li e entendi" na central de alertas) e que ainda não foi atendido na comanda ("Atendi"). A loja lê o
-- `aviso` mas não lê quem recebeu nem quem resolveu (`aviso_destino`, `aviso_resolucao`: os funcionários). Em vez de abrir as
-- duas tabelas, uma função estreita: só os avisos `mesa.chamado` deste celular, depois do último "Atendi", que não venceram e
-- que ninguém resolveu (a mesma conta do RESOLVIDO_EM de packages/dominio/src/avisos.ts, com o "Desfazer"), devolvendo só o
-- motivo e quando o aviso nasceu. Nada de quem recebeu, quem resolveu nem o texto.
--
-- Só cria uma função (nenhuma tabela é travada nem muda). A volta apaga a função.

CREATE FUNCTION mesa_chamados_em_aberto(p_sessao_id integer)
RETURNS TABLE (motivo text, criado_em timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.dados->>'motivo', a.criado_em
  FROM mesa_sessao s
  JOIN pedido p ON p.id = s.pedido_id
  JOIN aviso a ON a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = s.id::text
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
  ORDER BY a.id
$$;

REVOKE ALL ON FUNCTION mesa_chamados_em_aberto(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION mesa_chamados_em_aberto(integer) TO erp_loja;
  END IF;
END $$;
