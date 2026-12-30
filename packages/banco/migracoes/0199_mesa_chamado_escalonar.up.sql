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
-- 4. `mesa_chamado_situacao(sessão)`: o que o celular mostra (a situação, a hora no fuso da loja e os motivos; nada de
--    funcionário nem de id). SECURITY DEFINER, caminho de busca fixo, só para o erp_loja (e, pela regra geral, a gestão e o worker).
-- 4b. `mesa_sem_entrar_em_aberto(loja, mesa)`: se a mesa já tem um chamado sem celular ainda sem resposta (só sim ou
--    não; SECURITY DEFINER, só para o erp_loja e, pela regra geral, a gestão e o worker).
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
-- Só o worker grava (revisão do PR 735, L3): a gestão só lê (a regra geral dá SELECT, INSERT e UPDATE a ela e ao worker).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON mesa_chamado_degrau TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON mesa_chamado_degrau FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT SELECT, INSERT ON mesa_chamado_degrau TO erp_worker;
    REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON mesa_chamado_degrau FROM erp_worker;
  END IF;
END $$;

-- Quando a cadeia do aviso `p_aviso_id` (um `mesa.chamado` ou um `mesa.chamado_reforco`) foi respondida. A cadeia vai da hora
-- do aviso até 12 horas depois (o celular vale no máximo 12 horas; revisão do PR 735, L2: a janela é a do chamado, e não a de
-- agora, para o cartão resolvido continuar resolvido depois de 12 horas). Começa na hora do próprio aviso (no reforço, na do aviso que ele reforça, `ancoraId`): responde o "Li e entendi" (com o "Desfazer"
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
      AND q.criado_em >= p.desde AND q.criado_em <= p.desde + interval '12 hours'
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
      AND e.em <= p.desde + interval '12 hours'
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

-- O que o celular mostra do último chamado dele (regra 7), sempre de um mesmo chamado (revisão do PR 735, L1): se o último
-- chamado depois do "Atendi" ainda não saiu em nenhum aviso (gravado e esperando para sair junto: regra b), "registrado", com a
-- hora e o motivo dele; senão, o do último aviso que saiu: a hora (no fuso da loja, HH:MM), os motivos dele e se foi visto (a
-- cadeia respondida) ou reforçado (um reforço depois dele, sem resposta). Sem linha: nenhum chamado desde o último "Atendi".
-- O chamado coberto por um aviso: o aviso guarda o chamado (`chamadoId`); o de antes da 0196, sem ele, cobre o do mesmo motivo
-- da mesma transação (até 10 s antes ou depois), como em `mesa-qr.ts` (AVISO_COBRE_O_CHAMADO).
CREATE FUNCTION mesa_chamado_situacao(p_sessao_id integer)
RETURNS TABLE (situacao text, as_hhmm text, motivos text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH s AS (
    SELECT s.id, p.unidade_id, u.fuso_horario,
      coalesce((SELECT max(e.em) FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'atendido'), '-infinity'::timestamptz) AS atendido
    FROM mesa_sessao s JOIN pedido p ON p.id = s.pedido_id JOIN unidade u ON u.id = p.unidade_id
    WHERE s.id = p_sessao_id
  ),
  chamado AS (
    SELECT e.id, e.motivo, e.em FROM s JOIN mesa_sessao_evento e ON e.sessao_id = s.id AND e.tipo = 'chamou' AND e.em > s.atendido
    ORDER BY e.id DESC LIMIT 1
  ),
  ultimo_aviso AS (
    SELECT a.id, a.criado_em, a.dados FROM s JOIN aviso a ON a.unidade_id = s.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = s.id::text
    WHERE a.criado_em > now() - interval '12 hours' AND a.criado_em >= s.atendido
    ORDER BY a.id DESC LIMIT 1
  ),
  coberto AS (
    SELECT c.id FROM chamado c, s
    WHERE EXISTS (
      SELECT 1 FROM aviso a WHERE a.unidade_id = s.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = s.id::text
        AND a.criado_em > now() - interval '12 hours'
        AND (CASE WHEN a.dados ? 'chamadoId' THEN (a.dados->>'chamadoId')::bigint >= c.id
             ELSE a.dados->>'motivo' = c.motivo AND a.criado_em >= c.em - interval '10 seconds' END))
  )
  SELECT 'registrado', to_char(c.em AT TIME ZONE s.fuso_horario, 'HH24:MI'), ARRAY[c.motivo]
  FROM chamado c, s WHERE NOT EXISTS (SELECT 1 FROM coberto)
  UNION ALL
  SELECT CASE WHEN mesa_chamado_respondido_em(x.id) IS NOT NULL THEN 'visto'
              WHEN EXISTS (SELECT 1 FROM aviso r WHERE r.tipo = 'mesa.chamado_reforco' AND r.unidade_id = s.unidade_id
                             AND r.dados->>'sessaoId' = s.id::text AND r.criado_em >= x.criado_em) THEN 'reforcado'
              ELSE 'enviado' END,
    to_char(x.criado_em AT TIME ZONE s.fuso_horario, 'HH24:MI'),
    ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(x.dados->'motivos') = 'array' THEN x.dados->'motivos' ELSE jsonb_build_array(x.dados->>'motivo') END))
  FROM ultimo_aviso x, s WHERE NOT EXISTS (SELECT 1 FROM chamado c WHERE NOT EXISTS (SELECT 1 FROM coberto))
$$;
REVOKE ALL ON FUNCTION mesa_chamado_situacao(integer) FROM PUBLIC;

-- O chamado sem ter entrado (revisão do PR 735, B2 e, na 2ª rodada, L3): se a mesa já tem um aviso do chamado sem celular, de
-- qualquer motivo, ainda em aberto (sem resposta da cadeia, não vencido), o toque novo é o mesmo chamado (regra 6) e o
-- escalonamento cuida dele. Só sim ou não; a loja não lê quem resolveu.
CREATE FUNCTION mesa_sem_entrar_em_aberto(p_unidade_id integer, p_mesa text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM aviso a
    WHERE a.unidade_id = p_unidade_id AND a.tipo = 'mesa.chamado' AND a.dados->>'mesa' = p_mesa
      AND NOT (a.dados ? 'sessaoId') AND a.criado_em > now() - interval '12 hours'
      AND (a.expira_em IS NULL OR a.expira_em > now())
      AND mesa_chamado_respondido_em(a.id) IS NULL)
$$;
REVOKE ALL ON FUNCTION mesa_sem_entrar_em_aberto(integer, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION mesa_chamado_situacao(integer), mesa_sem_entrar_em_aberto(integer, text) TO erp_loja;
  END IF;
END $$;

-- 6. A conferência dos avisos que a loja grava (migração 0198, PR 715) com as regras do chamado desta migração: o aviso do
--    chamado sai "normal" (H-G4-3) e, sem ter entrado, "Pedir a conta" junta só os toques de 30 s e não repete com a conta
--    da mesa ainda em aberto (B2). O resto da função é o da 0198, letra por letra; a volta devolve o dela inteiro.
CREATE OR REPLACE FUNCTION aviso_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := NEW.dados;
  v_chaves text[];
  v_cargos text[];
  v_turno boolean;
  v_alerta boolean;
  ok boolean := false;
  v_mesa text;
  v_rotulo text;
  v_sufixo text;
  v_item integer;
  v_area text;
  v_nome text;
  v_lugar text;
  v_pedido integer;
  v_cheio boolean;
  v_mov bigint;
  v_motivos text[];
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR NEW.para_usuario_id IS NOT NULL OR NEW.criado_em IS DISTINCT FROM now()
     OR NEW.para_cargos IS NULL OR array_position(NEW.para_cargos, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(k ORDER BY k COLLATE "C"), '{}') INTO v_chaves FROM jsonb_object_keys(d) k;
  SELECT coalesce(array_agg(DISTINCT c COLLATE "C" ORDER BY c COLLATE "C"), '{}') INTO v_cargos FROM unnest(NEW.para_cargos) c;
  IF cardinality(v_cargos) <> cardinality(NEW.para_cargos) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Aviso do turno (criarAviso) ou alerta de 7 dias (criarAlerta), como o código grava.
  v_turno := NEW.natureza = 'operacional' AND NEW.expira_em IS NOT DISTINCT FROM fim_do_aviso(NEW.unidade_id, now());
  v_alerta := NEW.natureza = 'alerta' AND NEW.expira_em IS NOT DISTINCT FROM now() + make_interval(days => 7);

  IF NEW.tipo IN ('mesa.chamado', 'mesa.cliente_encerrou') THEN
    -- O nome da mesa no começo do texto ("Mesa", "Mesa 4", "Mesa 4 (Varanda)"), como mesaDoCodigo/nomeDaMesa.
    IF NEW.tipo = 'mesa.chamado' THEN
      -- Como avisoDoChamado (mesa-qr.ts, PR 710): o motivo (o último), os motivos juntos quando são mais de um, e, com o
      -- celular, a sessão, o pedido e o chamado (o evento "chamou" gravado nesta transação).
      v_mesa := CASE WHEN jsonb_typeof(d -> 'mesa') = 'string' THEN d ->> 'mesa' END;
      IF v_chaves @> ARRAY['motivos'] THEN
        v_motivos := CASE WHEN jsonb_typeof(d -> 'motivos') = 'array' AND jsonb_array_length(d -> 'motivos') BETWEEN 2 AND 3
                            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d -> 'motivos') x(e) WHERE jsonb_typeof(x.e) <> 'string')
                          THEN ARRAY(SELECT x.e #>> '{}' FROM jsonb_array_elements(d -> 'motivos') WITH ORDINALITY x(e, n) ORDER BY x.n) END;
      ELSE
        v_motivos := ARRAY[d ->> 'motivo'];
      END IF;
      ok := v_motivos IS NOT NULL AND jsonb_typeof(d -> 'motivo') = 'string' AND v_motivos[cardinality(v_motivos)] = d ->> 'motivo'
        AND v_motivos <@ ARRAY['ajustar', 'conta', 'outro']
        AND cardinality(v_motivos) = (SELECT count(DISTINCT x) FROM unnest(v_motivos) x);
      IF v_chaves = ARRAY['mesa', 'motivo'] THEN
        v_rotulo := 'um cliente';
        -- Sem ter entrado: um por mesa e motivo a cada 5 minutos ("Pedir a conta": 30 s) e, com um chamado da mesa sem celular
        -- ainda em aberto (sem resposta, de qualquer motivo), é o mesmo chamado (a mesma regra do código, sob a trava dele;
        -- 0199, regra 2 do responsável e revisão do PR 735, B2 e L3).
        ok := ok AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = NEW.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados ->> 'mesa' = v_mesa
                            AND a.dados ->> 'motivo' = d ->> 'motivo' AND NOT (a.dados ? 'sessaoId')
                            AND a.criado_em > now() - CASE WHEN d ->> 'motivo' = 'conta' THEN interval '30 seconds' ELSE interval '5 minutes' END)
          AND NOT mesa_sem_entrar_em_aberto(NEW.unidade_id, v_mesa);
      ELSIF v_chaves IN (ARRAY['chamadoId', 'mesa', 'motivo', 'pedidoId', 'sessaoId'], ARRAY['chamadoId', 'mesa', 'motivo', 'motivos', 'pedidoId', 'sessaoId']) THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number' AND jsonb_typeof(d -> 'chamadoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND q.mesa = v_mesa AND p.unidade_id = NEW.unidade_id
          -- O chamado deste aviso: o "chamou" deste celular gravado nesta transação, de um dos motivos.
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.id::text = d ->> 'chamadoId' AND e.sessao_id = s.id AND e.tipo = 'chamou'
                        AND e.motivo = ANY (v_motivos) AND e.em >= now())
          -- Cada motivo junto: um "chamou" deste celular depois do último "Atendi".
          AND NOT EXISTS (SELECT 1 FROM unnest(v_motivos) mo WHERE NOT EXISTS (
                SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'chamou' AND e.motivo = mo
                  AND e.id > coalesce((SELECT max(t.id) FROM mesa_sessao_evento t WHERE t.sessao_id = s.id AND t.tipo = 'atendido'), 0)));
        ok := ok AND v_rotulo IS NOT NULL;
      ELSE
        ok := false;
      END IF;
      -- 0199 (H-G4-3, decidida pelo responsável em 30/12/2026): o aviso do chamado sai "normal"; o urgente é o degrau 2 do
      -- escalonamento, que o worker grava.
      -- Aceita também "urgente" (revisão do PR 735, 2ª rodada, L1): o atualizador migra o banco antes de trocar os apps, e a loja
      -- de antes grava "urgente"; sem isso, o "Chamar o atendente" quebrava até a loja nova subir (ou para sempre, se a
      -- atualização voltasse só os apps). O resto da conferência (cargos, texto, dados, janela) é o mesmo.
      ok := ok AND NEW.prioridade IN ('normal', 'urgente') AND EXISTS (SELECT 1 FROM mesa_qr q WHERE q.unidade_id = NEW.unidade_id AND q.mesa = v_mesa);
      v_sufixo := ': ' || v_rotulo || ' chamou o atendente ('
        || (SELECT string_agg(CASE x.mo WHEN 'ajustar' THEN 'ajustar o pedido' WHEN 'conta' THEN 'pedir a conta' ELSE 'outra coisa' END, ' + ' ORDER BY x.n)
            FROM unnest(v_motivos) WITH ORDINALITY x(mo, n)) || ').';
    ELSE
      IF v_chaves = ARRAY['pedidoId', 'sessaoId'] THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'encerrou' AND e.em >= now());
      END IF;
      ok := v_rotulo IS NOT NULL AND NEW.prioridade = 'informativo';
      v_sufixo := ': ' || v_rotulo || ' pediu para confirmar o pedido com o atendente.';
    END IF;
    ok := ok AND v_turno AND v_cargos = ARRAY['atendente', 'supervisor']
      AND length(NEW.texto) > length(v_sufixo) AND right(NEW.texto, length(v_sufixo)) = v_sufixo
      AND left(NEW.texto, length(NEW.texto) - length(v_sufixo)) ~ '^Mesa( [0-9]{1,4}( \([^()[:cntrl:]]{1,40}\))?)?$';

  ELSIF NEW.tipo = 'clube_mesa_funcionario' THEN
    ok := v_alerta AND NEW.prioridade = 'normal' AND v_cargos = ARRAY['dono', 'gerente_geral', 'programador']
      AND v_chaves = ARRAY['contaId', 'pedidoId'] AND jsonb_typeof(d -> 'contaId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'string'
      AND EXISTS (SELECT 1 FROM pedido p WHERE p.id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id AND p.mesa IS NOT NULL)
      AND EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id::text = d ->> 'contaId')
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'clube_mesa_funcionario' AND a.dados ->> 'pedidoId' = d ->> 'pedidoId'
                        AND a.dados ->> 'contaId' = d ->> 'contaId' AND a.criado_em > now() - interval '1 day')
      AND NEW.texto = 'Clube E-MOTION: a conta nº ' || (d ->> 'contaId') || ', ligada a alguém da equipe, usou o Clube pelo QR Code da mesa fora do serviço (pedido '
        || (d ->> 'pedidoId') || '). Veja em "Clube: membros", na visão "Comandas do Clube".';

  ELSIF NEW.tipo = 'loja_online.preco_divergente' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su)
      AND v_chaves = ARRAY['itens'] AND jsonb_typeof(d -> 'itens') = 'array' AND jsonb_array_length(d -> 'itens') BETWEEN 1 AND 100
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(d -> 'itens') x(e)
        WHERE jsonb_typeof(x.e) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(x.e) k) <> ARRAY['produtoId', 'unitarioCentavos']
           OR jsonb_typeof(x.e -> 'produtoId') <> 'number' OR jsonb_typeof(x.e -> 'unitarioCentavos') <> 'number'
           OR (x.e ->> 'produtoId') !~ '^[1-9][0-9]{0,8}$' OR (x.e ->> 'unitarioCentavos') !~ '^[0-9]{1,9}$'
           OR NOT EXISTS (SELECT 1 FROM produto pr WHERE pr.id = (CASE WHEN (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$' THEN (x.e ->> 'produtoId')::integer END)))
      AND NEW.texto = 'A loja online recusou um pedido porque o preço calculado pelo sistema não conferiu com o banco (produtos '
        || (SELECT string_agg(t.id, ', ' ORDER BY t.n) FROM (
              SELECT x.e ->> 'produtoId' AS id, min(x.n) AS n FROM jsonb_array_elements(d -> 'itens') WITH ORDINALITY x(e, n) GROUP BY 1) t)
        || '). Nada foi cobrado. Avise o suporte do sistema.';

  ELSIF NEW.tipo = 'loja_online.codigo_fusivel' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su) AND v_chaves = '{}'
      AND NEW.texto = 'Muitos códigos de entrada pedidos na loja online: a entrada por código parou por até 10 minutos. Pode ser um ataque à loja. Quem já entrou e o pedido sem conta seguem normais.'
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'loja_online.codigo_fusivel'
                        AND a.criado_em >= date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00'));

  ELSIF NEW.tipo IN ('estoque.repor', 'estoque.emergencia', 'estoque.esgotado', 'estoque.usando_guardado', 'estoque.abastecer') THEN
    v_item := CASE WHEN jsonb_typeof(d -> 'itemId') = 'number' AND (d ->> 'itemId') ~ '^[1-9][0-9]{0,8}$' THEN (d ->> 'itemId')::integer END;
    v_area := CASE WHEN jsonb_typeof(d -> 'area') = 'string' THEN d ->> 'area' END;
    v_lugar := CASE v_area WHEN 'cozinha' THEN 'Alimentos da cozinha' WHEN 'bebidas_salao' THEN 'Bebidas do salão' WHEN 'cafeteria' THEN 'Cafeteria'
                           WHEN 'sorvete' THEN 'Potes de sorvete (60 Sabores)' END;
    SELECT coalesce(i.nome, f.nome) INTO v_nome FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE e.id = v_item;
    -- O movimento da baixa do PRÓPRIO pedido online (o que a loja manda à cozinha), com o item do aviso.
    v_mov := CASE WHEN jsonb_typeof(d -> 'movimentoId') = 'string' AND (d ->> 'movimentoId') ~ '^[1-9][0-9]{0,17}$' THEN (d ->> 'movimentoId')::bigint END;
    SELECT CASE WHEN m.origem_id ~ '^[1-9][0-9]{0,8}$' THEN m.origem_id::integer END INTO v_pedido
    -- A baixa DESTA transação (revisão do PR 715, 2ª rodada, L1): o aviso de uma baixa antiga, repetido com outra quantidade,
    -- não passa.
    FROM estoque_movimento m WHERE m.id = v_mov AND m.tipo = 'consumo' AND m.origem_tipo = 'pedido'
      AND m.criado_em >= now() AND m.criado_em <= clock_timestamp();
    ok := v_turno AND v_nome IS NOT NULL AND v_lugar IS NOT NULL AND v_pedido IS NOT NULL
      AND NEW.unidade_id = (SELECT u.id FROM unidade u ORDER BY u.id LIMIT 1)
      AND (EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = v_mov AND mi.item_id = v_item)
           OR EXISTS (SELECT 1 FROM estoque_movimento_linha ml WHERE ml.movimento_id = v_mov AND ml.item_id = v_item))
      AND EXISTS (
        SELECT 1 FROM loja_pedido o JOIN pedido p0 ON p0.id = o.pedido_id
        WHERE o.pedido_id = v_pedido AND o.ponto_de_venda = 'online' AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
          AND p0.canal = 'delivery' AND p0.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
          AND (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
               OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                   AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.pedido_id = o.pedido_id AND p.forma = 'fatura_empresa'))))
      AND d ->> 'estado' IN ('saudavel', 'repor', 'emergencia', 'esgotado') AND jsonb_typeof(d -> 'estado') = 'string'
      AND jsonb_typeof(d -> 'acao') = 'string';
    -- Os dados para a gestão de compras (com as quantidades) e os "cegos" (sem quantidades, para quem cuida da área).
    v_cheio := v_chaves = ARRAY['abastecimento', 'acao', 'area', 'emUso', 'emergencia', 'estado', 'guardado', 'ingredienteId', 'itemId', 'movimentoId',
                                'paraRepor', 'preparoId', 'quantidade', 'saudavel', 'unidade']
      AND EXISTS (SELECT 1 FROM estoque_item e WHERE e.id = v_item
                    AND (d ->> 'ingredienteId') IS NOT DISTINCT FROM e.ingrediente_id::text AND (d ->> 'preparoId') IS NOT DISTINCT FROM e.preparo_id::text)
      AND jsonb_typeof(d -> 'unidade') = 'string' AND length(d ->> 'unidade') BETWEEN 1 AND 20
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['quantidade', 'emUso', 'guardado']) k WHERE jsonb_typeof(d -> k) <> 'string' OR (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$')
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['saudavel', 'emergencia', 'abastecimento', 'paraRepor']) k
                        WHERE jsonb_typeof(d -> k) NOT IN ('string', 'null') OR (jsonb_typeof(d -> k) = 'string' AND (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$'));
    v_cheio := coalesce(v_cheio, false);
    ok := ok AND CASE NEW.tipo
      WHEN 'estoque.repor' THEN NEW.prioridade = 'normal' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'repor' AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ')) = '"' || v_nome || '" entrou em reposição (' || v_lugar || '): há '
        AND substr(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha saudável -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Coloque na lista de compras\.$'
      WHEN 'estoque.emergencia' THEN NEW.prioridade = 'urgente' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'emergencia' AND d ->> 'acao' = 'comprar_agora'
        AND left(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '))
            = 'Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '
        AND substr(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Comprar agora\.$'
      WHEN 'estoque.esgotado' THEN NEW.prioridade = 'urgente' AND NOT v_cheio
        AND v_cargos = (SELECT array_agg(c ORDER BY c COLLATE "C") FROM unnest(ARRAY['gerente_geral', 'gerente'] || (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)) c)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'estado' = 'esgotado' AND d ->> 'acao' = 'ver_produtos_afetados'
        AND NEW.texto = '"' || v_nome || '" esgotou (' || v_lugar || '). Registre a entrada ou confira os produtos afetados.'
      WHEN 'estoque.usando_guardado' THEN NEW.prioridade IN ('urgente', 'normal', 'informativo') AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '))
            = 'Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '
        AND substr(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20} no guardado\. Coloque na lista de compras\.$'
      ELSE NEW.prioridade = 'normal' AND NOT v_cheio
        AND v_cargos = (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'acao' = 'confirmar_que_trouxe'
        AND NEW.texto = 'Abastecer a linha: trazer "' || v_nome || '" do guardado para o em uso (' || v_lugar || ').'
    END;
  END IF;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
