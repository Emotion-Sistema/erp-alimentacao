-- Sangria cega até a recontagem (decisão 0069; resposta do responsável de 17/12/2026 à decisão 0039, item 16: "ESCONDER").
-- Ninguém que possa recontar um envelope vê o valor declarado antes de recontá-lo. O valor continua gravado em
-- caixa_movimento e caixa_envelope (RC-17); o que muda é o que se mostra, e quem pode recontar.
-- Só adiciona (tabela nova, funções e dois índices) e troca o corpo de duas regras; nenhum dado muda.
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
--    "conferido" deixariam deduzir o valor dos envelopes. Exceção (H12): o sócio confere quando só o seguinte segura.
-- 4. As regras de "caixa anterior", "envelope esperando", "cadeia do terminal", "quem vê tudo" e "caixa cego" (com o
--    motivo) ficam no banco (funções), para o aplicativo e o banco usarem a mesma conta. Caixa aberto é cego para quem não
--    é sócio, e o anterior do terminal também, enquanto o seguinte está aberto. O anterior e o seguinte andam pela cadeia
--    através dos caixas que passam o dinheiro adiante sem que ninguém tenha visto os números deles: sem envelope, não
--    conferidos à vista de todos, com fundo e troco (rodada 5: num terminal sem envelope, a cadeia tem um passo).
--    Índices novos para o anterior, o seguinte e os envelopes de um caixa.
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

-- Índices das regras abaixo (rodada 5 da revisão): o anterior e o seguinte de um caixa no terminal (pela abertura) e os
-- envelopes de um caixa saem por índice, sem percorrer o histórico do terminal.
CREATE INDEX caixa_sessao_terminal_abertura ON caixa_sessao (terminal_id, aberta_em, id);
CREATE INDEX caixa_envelope_sessao ON caixa_envelope (sessao_id);

-- O caixa anterior do mesmo terminal (o troco dele é o fundo deste): o último fechado no terminal antes de este abrir.
-- Nulo na primeira abertura do terminal. A mesma conta da abertura (caixa.ts, abrirCaixa). Um terminal tem um caixa aberto
-- por vez (índice caixa_sessao_terminal_aberta, e a abertura trava o terminal): o último aberto antes deste é o último
-- fechado antes de este abrir, e sai pelo índice da abertura.
CREATE FUNCTION caixa_sessao_anterior(p_sessao integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r integer;
BEGIN
  SELECT p.id INTO r FROM caixa_sessao s
    CROSS JOIN LATERAL (SELECT p.id FROM caixa_sessao p JOIN caixa_fechamento f ON f.sessao_id = p.id
      WHERE p.terminal_id = s.terminal_id AND p.aberta_em <= s.aberta_em AND p.id <> s.id AND f.em <= s.aberta_em
      ORDER BY p.aberta_em DESC, p.id DESC LIMIT 1) p
  WHERE s.id = p_sessao AND s.anterior_centavos IS NOT NULL;
  RETURN r;
END $$;

-- O caixa seguinte do mesmo terminal (o troco deste é o fundo dele): o primeiro aberto no terminal depois de este fechar,
-- se o anterior dele é este. Nulo enquanto este está aberto, ou se nenhum abriu depois.
CREATE FUNCTION caixa_sessao_seguinte(p_sessao integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r integer;
BEGIN
  SELECT x.id INTO r FROM caixa_sessao s JOIN caixa_fechamento fs ON fs.sessao_id = s.id
    CROSS JOIN LATERAL (SELECT x.id FROM caixa_sessao x WHERE x.terminal_id = s.terminal_id AND x.aberta_em >= fs.em AND x.id <> s.id
      ORDER BY x.aberta_em, x.id LIMIT 1) x
  WHERE s.id = p_sessao;
  IF r IS NOT NULL AND caixa_sessao_anterior(r) IS DISTINCT FROM p_sessao THEN RETURN NULL; END IF;
  RETURN r;
END $$;

-- Quem vê tudo sobre dinheiro na loja (decisão 0069; responsável, 18/12/2026): os sócios, com cargo vigente na loja. A
-- lista ÚNICA do banco (a do aplicativo é CARGOS_QUE_VEEM_TUDO, em caixa-cego.ts; um teste confere que as duas batem). Um
-- cargo novo que veja tudo entra nas duas.
CREATE FUNCTION caixa_ve_tudo(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral'))
$$;

-- O caixa passa o dinheiro adiante sem que ninguém tenha visto os números dele (a cadeia do terminal anda por ele;
-- revisão da rodada 4, item 5, e regra final da rodada 5): fechou SEM NENHUM envelope (passagem de caixa, ou nada para o
-- cofre; o troco do anterior chega ao seguinte, somado só às vendas em dinheiro dele), e
--   a) não está conferido à vista de todos (o evento do financeiro não saiu; a conferência guardada do sócio, H12, não
--      conta). Conferido assim, ele esteve sem nada cego em algum momento: nenhum envelope esperava atrás dele (e os de
--      trás não mudam mais), e o troco dele já apareceu antes de o seguinte abrir. A dedução por ele não leva a envelope
--      esperando;
--   b) tem dinheiro na entrada e na saída (fundo e troco maiores que zero). Fundo zero: o troco do anterior não chegou a
--      ele; troco zero: nada dele chega ao seguinte. Nos dois casos o dinheiro do anterior não passa.
CREATE FUNCTION caixa_passa_adiante(p_sessao integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM caixa_sessao s JOIN caixa_fechamento f ON f.sessao_id = s.id
    WHERE s.id = p_sessao AND s.fundo_centavos > 0 AND f.deixado_centavos > 0
      AND NOT EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.sessao_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = s.id::text));
END $$;

-- A cadeia de caixas do terminal em que o dinheiro passa de um para o outro (o troco de um é o fundo do seguinte). O
-- vizinho imediato entra sempre; a cadeia continua depois dele só enquanto ele passa o dinheiro adiante
-- (caixa_passa_adiante). Para no primeiro caixa com envelope (que entra), no conferido à vista de todos, no sem dinheiro,
-- no aberto (que entra) ou no fim do terminal. No máximo 100 passos. Assim, num terminal que fecha sempre sem envelope, a
-- cadeia tem um passo: um caixa aberto deixa cego só ele e o anterior imediato.
-- Para trás: o anterior e, enquanto ele passa o dinheiro adiante, o anterior dele.
CREATE FUNCTION caixa_cadeia_atras(p_sessao integer) RETURNS SETOF integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x integer := caixa_sessao_anterior(p_sessao); passos integer := 1;
BEGIN
  WHILE x IS NOT NULL LOOP
    RETURN NEXT x;
    EXIT WHEN passos >= 100 OR NOT caixa_passa_adiante(x);
    x := caixa_sessao_anterior(x);
    passos := passos + 1;
  END LOOP;
END $$;

-- Para frente: o seguinte e, enquanto ele passa o dinheiro adiante, o seguinte dele.
CREATE FUNCTION caixa_cadeia_frente(p_sessao integer) RETURNS SETOF integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x integer := caixa_sessao_seguinte(p_sessao); passos integer := 1;
BEGIN
  WHILE x IS NOT NULL LOOP
    RETURN NEXT x;
    EXIT WHEN passos >= 100 OR NOT caixa_passa_adiante(x);
    x := caixa_sessao_seguinte(x);
    passos := passos + 1;
  END LOOP;
END $$;

-- Algum envelope deste caixa (sangria ou fechamento) ainda sem a recontagem.
CREATE FUNCTION caixa_envelope_esperando(p_sessao integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.sessao_id = p_sessao
    AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id));
END $$;

-- Por que os números de dinheiro deste caixa ficam escondidos para quem não é sócio (decisão 0069, H8), ou nulo:
--   'aberto': o caixa ainda está aberto (o dinheiro dele vai para um envelope que ainda nem existe);
--   'proprio': algum envelope dele espera a recontagem;
--   'anterior': algum envelope do caixa anterior do terminal espera (o troco daquele é o fundo deste), ou de um caixa
--     antes dele, pela cadeia (o do meio passou o dinheiro adiante: caixa_passa_adiante);
--   'seguinte_aberto': o caixa seguinte do terminal está aberto (o troco deste é o fundo dele), ou um caixa depois dele,
--     pela cadeia;
--   'seguinte': algum envelope do caixa seguinte do terminal espera, ou de um caixa depois dele, pela cadeia.
-- Uma chamada por caixa basta (a lista calcula o motivo uma vez por linha).
CREATE FUNCTION caixa_motivo_cego(p_sessao integer) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fechada timestamptz; x integer; aberto boolean := false; esperando boolean := false;
BEGIN
  SELECT s.fechada_em INTO fechada FROM caixa_sessao s WHERE s.id = p_sessao;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF fechada IS NULL THEN RETURN 'aberto'; END IF;
  IF caixa_envelope_esperando(p_sessao) THEN RETURN 'proprio'; END IF;
  FOR x IN SELECT a.id FROM caixa_cadeia_atras(p_sessao) a(id) LOOP
    IF caixa_envelope_esperando(x) THEN RETURN 'anterior'; END IF;
  END LOOP;
  FOR x IN SELECT f.id FROM caixa_cadeia_frente(p_sessao) f(id) LOOP
    IF EXISTS (SELECT 1 FROM caixa_sessao y WHERE y.id = x AND y.fechada_em IS NULL) THEN aberto := true;
    ELSIF caixa_envelope_esperando(x) THEN esperando := true;
    END IF;
  END LOOP;
  IF aberto THEN RETURN 'seguinte_aberto'; END IF;
  IF esperando THEN RETURN 'seguinte'; END IF;
  RETURN NULL;
END $$;

-- O caixa está cego (decisão 0069, H8): para quem não é sócio, nenhum número de dinheiro dele aparece, e a conferência
-- (do sistema, com o alerta da diferença, ou do gerente) espera.
CREATE FUNCTION caixa_cego(p_sessao integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN caixa_motivo_cego(p_sessao) IS NOT NULL;
END $$;

-- A regra única de "esta pessoa já conhece o valor deste envelope" (o aplicativo usa a mesma função). Os sócios (dono e
-- gerente_geral com cargo vigente na loja do caixa) veem tudo sobre dinheiro e recontam mesmo assim (responsável,
-- 18/12/2026): para eles, nunca. Para os outros:
--   a) envelope de sangria: viu o valor do pedido usado nela, ou de um pedido não usado do mesmo caixa, feito antes dela,
--      com o mesmo valor;
--   b) qualquer envelope: fez uma contagem surpresa naquele caixa (viu o esperado), ou no caixa seguinte do terminal (o
--      esperado dele começa pelo troco deste), também pela cadeia (o do meio passou o dinheiro adiante).
CREATE FUNCTION caixa_conhece_o_envelope(p_usuario integer, p_envelope integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.id = p_envelope AND caixa_ve_tudo(p_usuario, en.unidade_id))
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
        AND (c.sessao_id = en.sessao_id OR en.sessao_id IN (SELECT caixa_cadeia_atras(c.sessao_id)))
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

-- A conferência espera o caixa deixar de estar cego (decisão 0069). Exceção (H12, rodada 4): o SÓCIO (que vê tudo) confere
-- pela mão quando o caixa só está cego pelo SEGUINTE do terminal (aberto ou com envelope no cofre), que pode demorar um
-- turno ou mais; os envelopes dele e do anterior continuam pedindo a recontagem antes. A do sistema sempre espera.
CREATE OR REPLACE FUNCTION caixa_conferencia_outro() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; m text;
BEGIN
  SELECT s.operador_id, s.unidade_id, ap.diferenca_centavos, ap.tolerancia_centavos INTO a
    FROM caixa_sessao s JOIN caixa_apuracao ap ON ap.sessao_id = s.id WHERE s.id = NEW.sessao_id;
  IF NEW.por IS NOT NULL AND NEW.por = a.operador_id THEN
    RAISE EXCEPTION 'Quem fechou o caixa não confere o próprio fechamento.';
  END IF;
  IF NEW.automatica AND abs(a.diferenca_centavos) > a.tolerancia_centavos THEN
    RAISE EXCEPTION 'Diferença acima da tolerância: só o gerente confere.';
  END IF;
  m := caixa_motivo_cego(NEW.sessao_id);
  IF m IS NOT NULL AND NOT (NOT NEW.automatica AND NEW.por IS NOT NULL AND m IN ('seguinte_aberto', 'seguinte') AND caixa_ve_tudo(NEW.por, a.unidade_id)) THEN
    RAISE EXCEPTION 'Reconte antes os envelopes deste caixa e dos vizinhos do terminal (o seguinte também precisa ter fechado).';
  END IF;
  RETURN NEW;
END $$;

-- Permissões de sempre: nenhuma para PUBLIC; o aplicativo e o worker executam as regras.
REVOKE ALL ON FUNCTION caixa_sessao_anterior(integer), caixa_sessao_seguinte(integer), caixa_passa_adiante(integer),
  caixa_envelope_esperando(integer), caixa_ve_tudo(integer, integer), caixa_cadeia_atras(integer), caixa_cadeia_frente(integer),
  caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION caixa_sessao_anterior(integer), caixa_sessao_seguinte(integer), caixa_passa_adiante(integer),
      caixa_envelope_esperando(integer), caixa_ve_tudo(integer, integer), caixa_cadeia_atras(integer), caixa_cadeia_frente(integer),
      caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION caixa_sessao_anterior(integer), caixa_sessao_seguinte(integer), caixa_passa_adiante(integer),
      caixa_envelope_esperando(integer), caixa_ve_tudo(integer, integer), caixa_cadeia_atras(integer), caixa_cadeia_frente(integer),
      caixa_motivo_cego(integer), caixa_cego(integer), caixa_conhece_o_envelope(integer, integer) TO erp_worker;
  END IF;
END $$;
