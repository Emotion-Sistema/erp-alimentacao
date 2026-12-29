-- 0199: o escalonamento do chamado do garçom pela mesa (decisão 0034, regras 4, 5 e 7 do responsável, 29/12/2026).
--
-- Regra 4: sem resposta em 3 minutos, o sistema avisa de novo o atendente e chama o supervisor ou o gerente da unidade.
-- Regra 5: sem resposta em 6 minutos, o aviso vira urgente. "Resposta" é o "Li e entendi" de alguém em qualquer aviso da
-- cadeia do chamado (o do chamado, o que juntou os motivos depois, um reforço) ou o "Atendi" na comanda (decisão 0034).
-- Regra 7: o cliente vê o estado de verdade: enviado às HH:MM, a equipe viu, ou a casa está cheia e o chamado foi reforçado.
--
-- 1. `mesa_chamado_degrau`: cada degrau (1: 3 minutos, 2: 6 minutos) de cada chamado, uma vez só (a chave primária). Só o
--    worker grava (o reforço nasce na volta dele); só inserção (RC-17). A loja não lê nem grava (o estado vem pela função 4).
-- 2. `mesa_chamado_respondido_em(aviso)`: quando a cadeia do aviso foi respondida (ou nulo). SECURITY INVOKER: lê os avisos de
--    quem chama (a gestão e o worker já leem; a loja só por dentro das funções 3 e 4, que rodam com o dono).
-- 3. `mesa_chamados_em_aberto` (da 0196) passa a usar a 2: o aviso respondido por outro da cadeia (o reforço visto) não segura
--    mais o próximo chamado (regra c).
-- 4. `mesa_chamado_situacao(sessão)`: o que o celular mostra (só a hora do envio no fuso da loja e dois sim ou não; nada de
--    funcionário nem de id). SECURITY DEFINER, caminho de busca fixo, só para o erp_loja (e, pela regra geral, a gestão e o worker).
-- 5. Um índice dos avisos do chamado pela hora: a volta do worker (a cada 30 s) não varre todos os avisos. A tabela `aviso` é
--    usada pelo sistema inteiro: a criação espera no máximo 5 s pela trava (a migração falha e é rodada de novo).
--
-- A volta apaga o índice, a tabela (só se estiver vazia: degraus gravados são histórico, RC-17), as funções novas e devolve a
-- `mesa_chamados_em_aberto` da 0196 letra por letra.

SET LOCAL lock_timeout = '5s';

CREATE INDEX aviso_mesa_chamado_em ON aviso (criado_em) WHERE tipo IN ('mesa.chamado', 'mesa.chamado_reforco');

CREATE TABLE mesa_chamado_degrau (
  -- O aviso do chamado que ficou sem resposta (a âncora da cadeia: o mais antigo em aberto do celular).
  aviso_id   bigint NOT NULL REFERENCES aviso (id),
  degrau     smallint NOT NULL CHECK (degrau IN (1, 2)),
  -- O aviso de reforço que este degrau mandou (um por degrau).
  reforco_id bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (aviso_id, degrau)
);
CREATE TRIGGER mesa_chamado_degrau_so_insercao BEFORE UPDATE OR DELETE ON mesa_chamado_degrau FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_chamado_degrau_sem_truncate BEFORE TRUNCATE ON mesa_chamado_degrau FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Quando a cadeia do aviso `p_aviso_id` (um `mesa.chamado` ou um `mesa.chamado_reforco`) foi respondida. A cadeia começa na
-- hora do próprio aviso (no reforço, na do aviso que ele reforça, `ancoraId`): responde o "Li e entendi" (com o "Desfazer"
-- contando: vale a última resolução de cada pessoa) de qualquer aviso do mesmo celular nascido desde então (ele junta tudo o
-- que estava pendente) ou de um reforço da mesma âncora, e o "Atendi" do celular desde então. Sem celular (quem só abriu a
-- página do QR), só o próprio aviso e os reforços dele.
CREATE FUNCTION mesa_chamado_respondido_em(p_aviso_id bigint)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH p AS (
    SELECT a.id, a.unidade_id, a.dados->>'sessaoId' AS sessao,
      CASE WHEN a.tipo = 'mesa.chamado_reforco'
        THEN coalesce((SELECT x.criado_em FROM aviso x WHERE x.id = (a.dados->>'ancoraId')::bigint), a.criado_em) ELSE a.criado_em END AS desde,
      CASE WHEN a.tipo = 'mesa.chamado_reforco' THEN (a.dados->>'ancoraId')::bigint ELSE a.id END AS ancora
    FROM aviso a WHERE a.id = p_aviso_id AND a.tipo IN ('mesa.chamado', 'mesa.chamado_reforco')
  ),
  cadeia AS (
    SELECT q.id FROM p JOIN aviso q ON q.unidade_id = p.unidade_id AND q.tipo IN ('mesa.chamado', 'mesa.chamado_reforco')
      AND q.criado_em >= p.desde AND q.criado_em > now() - interval '12 hours'
    WHERE (p.sessao IS NOT NULL AND q.dados->>'sessaoId' = p.sessao)
       OR q.id = p.ancora OR (q.tipo = 'mesa.chamado_reforco' AND (q.dados->>'ancoraId')::bigint = p.ancora)
  ),
  respostas AS (
    SELECT (CASE
        WHEN EXISTS (SELECT 1 FROM aviso_resolucao r WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id)
        THEN (SELECT CASE WHEN r.resolvido THEN r.em END FROM aviso_resolucao r WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id ORDER BY r.id DESC LIMIT 1)
        ELSE d.resolvido_em END) AS em
    FROM cadeia c JOIN aviso_destino d ON d.aviso_id = c.id
    UNION ALL
    SELECT e.em FROM p JOIN mesa_sessao_evento e ON e.sessao_id = p.sessao::integer AND e.tipo = 'atendido' AND e.em >= p.desde
    WHERE p.sessao IS NOT NULL
  )
  SELECT min(em) FROM respostas
$$;
REVOKE ALL ON FUNCTION mesa_chamado_respondido_em(bigint) FROM PUBLIC;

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
    AND (a.expira_em IS NULL OR a.expira_em > now())
    -- 0199: respondido por qualquer aviso da cadeia (o próprio, um reforço visto, um aviso mais novo do celular visto) ou pelo
    -- "Atendi" desde ele.
    AND mesa_chamado_respondido_em(a.id) IS NULL
  ORDER BY a.id, x.motivo
$$;

-- O que o celular mostra do último chamado dele (regra 7): a hora do último aviso que saiu, no fuso da loja (HH:MM); se a cadeia
-- já foi respondida ("A equipe viu"); se houve reforço depois dele sem resposta ("A casa está cheia, reforçamos"). Sem linha:
-- nenhum chamado desde o último "Atendi" (ou só um que ainda não saiu).
CREATE FUNCTION mesa_chamado_situacao(p_sessao_id integer)
RETURNS TABLE (enviado_as text, visto boolean, reforcado boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH ultimo AS (
    SELECT a.id, a.criado_em, u.fuso_horario
    FROM mesa_sessao s
    JOIN pedido p ON p.id = s.pedido_id
    JOIN unidade u ON u.id = p.unidade_id
    JOIN aviso a ON a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = s.id::text
    WHERE s.id = p_sessao_id AND a.criado_em > now() - interval '12 hours'
      AND a.criado_em >= coalesce((SELECT max(e.em) FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'atendido'), '-infinity'::timestamptz)
    ORDER BY a.id DESC LIMIT 1
  )
  SELECT to_char(x.criado_em AT TIME ZONE x.fuso_horario, 'HH24:MI'),
    mesa_chamado_respondido_em(x.id) IS NOT NULL,
    EXISTS (SELECT 1 FROM aviso r WHERE r.tipo = 'mesa.chamado_reforco' AND r.dados->>'sessaoId' = p_sessao_id::text AND r.criado_em >= x.criado_em
              AND r.criado_em > now() - interval '12 hours')
  FROM ultimo x
$$;
REVOKE ALL ON FUNCTION mesa_chamado_situacao(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION mesa_chamado_situacao(integer) TO erp_loja;
  END IF;
END $$;
