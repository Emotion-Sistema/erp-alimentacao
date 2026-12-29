-- 0196: os chamados do garçom ainda em aberto de um celular da mesa (G4, item 20, revisão do PR 710; decisão 0034, H-G4-2).
--
-- A loja (erp_loja) precisa saber, ao receber um chamado pelo celular da mesa, se este celular já tem aviso de chamado que
-- ninguém resolveu ("Li e entendi" na central de alertas) e que ainda não foi atendido na comanda ("Atendi"). A loja lê o
-- `aviso` mas não lê quem recebeu nem quem resolveu (`aviso_destino`, `aviso_resolucao`: os funcionários). Em vez de abrir as
-- duas tabelas, uma função estreita: só os avisos `mesa.chamado` deste celular, depois do último "Atendi", que não venceram e
-- que ninguém resolveu (a mesma conta do RESOLVIDO_EM de packages/dominio/src/avisos.ts, com o "Desfazer"), devolvendo só o
-- motivo (cada um, se o aviso junta vários) e quando o aviso nasceu. Nada de quem recebeu, quem resolveu nem o texto.
--
-- Quem executa: a loja (GRANT abaixo) e, pela regra geral do papeis-regras.ts (o aplicativo e o worker executam todas as
-- funções, salvo as exceções listadas), também a gestão e o worker; o worker a usa na volta dos chamados calados (regra d).
--
-- A regra (d) da H-G4-2 (revisão do PR 710, 2ª rodada): o worker procura, a cada 30 s, o último chamado de cada celular que
-- ficou gravado sem aviso. Para não varrer a tabela inteira dos eventos da mesa (todo o histórico) a cada volta, um índice
-- só dos chamados e dos "Atendi", pela hora. A tabela é usada pela mesa: a criação do índice espera no máximo 5 s pela trava
-- (a migração falha e é rodada de novo, em vez de parar a mesa). A volta apaga o índice e a função.

SET LOCAL lock_timeout = '5s';
CREATE INDEX mesa_sessao_evento_chamado_em ON mesa_sessao_evento (em) WHERE tipo IN ('chamou', 'atendido');

CREATE FUNCTION mesa_chamados_em_aberto(p_sessao_id integer)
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

REVOKE ALL ON FUNCTION mesa_chamados_em_aberto(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION mesa_chamados_em_aberto(integer) TO erp_loja;
  END IF;
END $$;
