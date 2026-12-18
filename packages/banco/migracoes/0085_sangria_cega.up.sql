-- Sangria cega até a recontagem (decisão 0069; resposta do responsável de 17/12/2026 à decisão 0039, item 16: "ESCONDER").
-- Ninguém que possa recontar um envelope vê o valor declarado antes de recontá-lo. O valor continua gravado em
-- caixa_movimento e caixa_envelope (RC-17); o que muda é o que se mostra, e quem pode recontar.
-- Só adiciona (tabela nova) e troca o corpo de duas regras; nenhum dado muda.
--
-- 1. caixa_autorizacao_visto: quem viu o valor de um pedido de sangria pelo celular (Autorizações → "Ver o valor", ou
--    ao responder). Só inserção.
-- 2. A recontagem passa a recusar também (além de quem fechou, fez ou autorizou a sangria):
--    a) quem viu o valor de um pedido de sangria daquele caixa, feito até a hora da sangria: o pedido usado nela, ou um
--       pedido não usado (recusado, vencido) com o mesmo valor (o caixa pediu de novo e outra pessoa aprovou);
--    b) qualquer envelope: quem fez uma contagem surpresa naquele caixa, ou no caixa seguinte do mesmo terminal (viu o
--       esperado da gaveta, que dá o envelope pela conta).
--    Os sócios (dono e gerente_geral) não entram nesses dois bloqueios: veem tudo sobre dinheiro e recontam assim mesmo
--    (responsável, 18/12/2026). Quem autorizou a sangria continua sem recontar, sócio ou não.
-- 3. A conferência do fechamento (do sistema ou do gerente) espera o caixa deixar de estar cego: os envelopes dele e do
--    caixa anterior do terminal recontados, e o caixa seguinte fechado e com os envelopes recontados. A diferença e o
--    "conferido" deixariam deduzir o valor dos envelopes.
-- 4. As regras de "caixa anterior", "envelope esperando" e "caixa cego" (com o motivo) ficam no banco (funções), para o
--    aplicativo e o banco usarem a mesma conta. Caixa aberto é cego para quem não é sócio, e o anterior do terminal
--    também, enquanto o seguinte está aberto.
-- As duas regras passam a ter o search_path fixo (pg_catalog, public, pg_temp), como as funções da 0080 e da 0084.

CREATE TABLE caixa_autorizacao_visto (
  pedido_id  integer NOT NULL REFERENCES caixa_autorizacao_pedido (id),
  usuario_id integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (pedido_id, usuario_id)
);
CREATE INDEX caixa_autorizacao_visto_usuario ON caixa_autorizacao_visto (usuario_id);
CREATE TRIGGER caixa_autorizacao_visto_imutavel BEFORE UPDATE OR DELETE ON caixa_autorizacao_visto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_autorizacao_visto_sem_truncate BEFORE TRUNCATE ON caixa_autorizacao_visto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- Ida depois de uma volta: quem viu volta da tabela de arquivo (a volta guarda lá; nada se perde). O arquivo continua.
DO $$
BEGIN
  IF to_regclass('caixa_autorizacao_visto_arquivo_0085') IS NOT NULL THEN
    INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id, em)
      SELECT a.pedido_id, a.usuario_id, a.em FROM caixa_autorizacao_visto_arquivo_0085 a
      WHERE EXISTS (SELECT 1 FROM caixa_autorizacao_pedido p WHERE p.id = a.pedido_id) AND EXISTS (SELECT 1 FROM usuario u WHERE u.id = a.usuario_id)
      ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- O caixa anterior do mesmo terminal (o troco dele é o fundo deste): o último fechado no terminal antes de este abrir.
-- Nulo na primeira abertura do terminal. A mesma conta da abertura (caixa.ts, abrirCaixa).
CREATE FUNCTION caixa_sessao_anterior(p_sessao integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id FROM caixa_sessao s
    JOIN caixa_sessao p ON p.terminal_id = s.terminal_id
    JOIN caixa_fechamento f ON f.sessao_id = p.id
  WHERE s.id = p_sessao AND s.anterior_centavos IS NOT NULL AND f.em <= s.aberta_em
  ORDER BY f.em DESC, p.id DESC LIMIT 1
$$;

-- Algum envelope deste caixa (sangria ou fechamento) ainda sem a recontagem.
CREATE FUNCTION caixa_envelope_esperando(p_sessao integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.sessao_id = p_sessao
    AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id))
$$;

-- Por que os números de dinheiro deste caixa ficam escondidos para quem não é sócio (decisão 0069, H8), ou nulo:
--   'aberto': o caixa ainda está aberto (o dinheiro dele vai para um envelope que ainda nem existe);
--   'proprio': algum envelope dele espera a recontagem;
--   'anterior': algum envelope do caixa anterior do terminal espera (o troco daquele é o fundo deste);
--   'seguinte_aberto': o caixa seguinte do terminal está aberto (o troco deste é o fundo dele);
--   'seguinte': algum envelope do caixa seguinte do terminal espera.
CREATE FUNCTION caixa_motivo_cego(p_sessao integer) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN s.fechada_em IS NULL THEN 'aberto'
    WHEN caixa_envelope_esperando(s.id) THEN 'proprio'
    WHEN coalesce(caixa_envelope_esperando(caixa_sessao_anterior(s.id)), false) THEN 'anterior'
    WHEN EXISTS (SELECT 1 FROM caixa_sessao x WHERE x.terminal_id = s.terminal_id AND x.id <> s.id AND x.aberta_em >= s.aberta_em
                   AND x.fechada_em IS NULL AND caixa_sessao_anterior(x.id) = s.id) THEN 'seguinte_aberto'
    WHEN EXISTS (SELECT 1 FROM caixa_sessao x WHERE x.terminal_id = s.terminal_id AND x.id <> s.id AND x.aberta_em >= s.aberta_em
                   AND caixa_sessao_anterior(x.id) = s.id AND caixa_envelope_esperando(x.id)) THEN 'seguinte'
  END
  FROM caixa_sessao s WHERE s.id = p_sessao
$$;

-- O caixa está cego (decisão 0069, H8): para quem não é sócio, nenhum número de dinheiro dele aparece, e a conferência
-- (do sistema, com o alerta da diferença, ou do gerente) espera.
CREATE FUNCTION caixa_cego(p_sessao integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT caixa_motivo_cego(p_sessao) IS NOT NULL
$$;

-- A regra única de "esta pessoa já conhece o valor deste envelope" (o aplicativo usa a mesma função). Os sócios (dono e
-- gerente_geral com cargo vigente na loja do caixa) veem tudo sobre dinheiro e recontam mesmo assim (responsável,
-- 18/12/2026): para eles, nunca. Para os outros:
--   a) envelope de sangria: viu o valor do pedido usado nela, ou de um pedido não usado do mesmo caixa, feito antes dela,
--      com o mesmo valor;
--   b) qualquer envelope: fez uma contagem surpresa naquele caixa (viu o esperado), ou no caixa seguinte do terminal (o
--      esperado dele começa pelo troco deste).
CREATE FUNCTION caixa_conhece_o_envelope(p_usuario integer, p_envelope integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (
      SELECT 1 FROM caixa_envelope en
      JOIN usuario_perfil up ON up.usuario_id = p_usuario AND up.unidade_id = en.unidade_id AND up.removido_em IS NULL
        AND up.perfil_codigo IN ('dono', 'gerente_geral')
      WHERE en.id = p_envelope)
  AND (EXISTS (
      SELECT 1 FROM caixa_envelope en JOIN caixa_movimento m ON m.id = en.movimento_id
      JOIN caixa_autorizacao_pedido p ON p.sessao_id = m.sessao_id AND p.operacao = 'sangria'
      JOIN caixa_autorizacao_visto v ON v.pedido_id = p.id AND v.usuario_id = p_usuario
      WHERE en.id = p_envelope AND p.criado_em <= m.em
        AND (
          -- o pedido usado nesta sangria
          EXISTS (SELECT 1 FROM caixa_autorizacao_uso u WHERE u.pedido_id = p.id AND u.alvo_tipo = 'caixa_movimento' AND u.alvo_id = m.id::text)
          -- ou um pedido não usado (recusado, vencido) com o mesmo valor
          OR (NOT EXISTS (SELECT 1 FROM caixa_autorizacao_uso u WHERE u.pedido_id = p.id)
              AND p.contexto->>'valorCentavos' = m.valor_centavos::text)))
    OR EXISTS (
      SELECT 1 FROM caixa_envelope en JOIN caixa_contagem_surpresa c ON c.por = p_usuario
        AND (c.sessao_id = en.sessao_id OR caixa_sessao_anterior(c.sessao_id) = en.sessao_id)
      WHERE en.id = p_envelope))
$$;

CREATE OR REPLACE FUNCTION caixa_envelope_recontagem_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record;
BEGIN
  SELECT en.valor_centavos, s.operador_id, en.por, m.autorizado_por, en.movimento_id INTO e
    FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id LEFT JOIN caixa_movimento m ON m.id = en.movimento_id
    WHERE en.id = NEW.envelope_id;
  IF NEW.por = e.operador_id OR NEW.por = e.por THEN
    RAISE EXCEPTION 'Quem fechou o caixa não reconta o próprio envelope.';
  END IF;
  IF NEW.por = e.autorizado_por THEN
    RAISE EXCEPTION 'Quem autorizou a sangria não reconta o envelope dela.';
  END IF;
  IF caixa_conhece_o_envelope(NEW.por, NEW.envelope_id) THEN
    RAISE EXCEPTION 'Quem já viu o valor deste envelope (no pedido ou no esperado da contagem surpresa) não reconta o envelope.';
  END IF;
  IF (NOT NEW.encontrado AND NEW.contado_detalhe <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Envelope não encontrado não tem contagem.';
  END IF;
  IF NEW.diferenca_centavos <> NEW.contado_centavos - e.valor_centavos THEN
    RAISE EXCEPTION 'Diferença da recontagem não confere.';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION caixa_conferencia_outro() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record;
BEGIN
  SELECT s.operador_id, ap.diferenca_centavos, ap.tolerancia_centavos INTO a
    FROM caixa_sessao s JOIN caixa_apuracao ap ON ap.sessao_id = s.id WHERE s.id = NEW.sessao_id;
  IF NEW.por IS NOT NULL AND NEW.por = a.operador_id THEN
    RAISE EXCEPTION 'Quem fechou o caixa não confere o próprio fechamento.';
  END IF;
  IF NEW.automatica AND abs(a.diferenca_centavos) > a.tolerancia_centavos THEN
    RAISE EXCEPTION 'Diferença acima da tolerância: só o gerente confere.';
  END IF;
  IF caixa_cego(NEW.sessao_id) THEN
    RAISE EXCEPTION 'Reconte antes os envelopes deste caixa e dos vizinhos do terminal (o seguinte também precisa ter fechado).';
  END IF;
  RETURN NEW;
END $$;

-- Permissões de sempre: nenhuma para PUBLIC; o aplicativo e o worker executam as regras.
REVOKE ALL ON FUNCTION caixa_sessao_anterior(integer), caixa_envelope_esperando(integer),
  caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION caixa_sessao_anterior(integer), caixa_envelope_esperando(integer),
      caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION caixa_sessao_anterior(integer), caixa_envelope_esperando(integer),
      caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) TO erp_worker;
  END IF;
END $$;
