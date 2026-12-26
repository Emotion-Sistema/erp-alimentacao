-- Totem T5-2a (decisão 0066, H80 a H87 e H240 a H249): o cartão presencial (a maquininha Mercado Pago Point ao lado do totem,
-- decisão do responsável de 26/12/2026) ligado ao motor do "Pagar" do totem, só com o SIMULADOR (o adaptador real é outro PR).
-- O pedido do totem pago no cartão usa o MESMO motor do Pix do totem (loja_pedido + loja_pagamento, o gatilho
-- loja_rodada_so_com_pagamento, a baixa uma vez só na liberação, RC-01, e a devolução automática do valor inteiro), com a forma
-- nova "cartao_presencial".
--   1. totem_terminal: a maquininha ligada a cada totem, com quem ligou e quando (e quem desligou e quando). Nada se apaga.
--   2. totem_cartao_cobranca: a ordem de cobrança mandada ao terminal (qual terminal, de qual cobrança). Só inserção. Um
--      terminal tem no máximo UMA cobrança esperando (H243).
--   3. loja_pagamento e loja_estorno aceitam a forma "cartao_presencial"; o prazo do cartão é sempre o do banco (3 minutos,
--      H245); o "incerto" (o provedor não confirmou nem negou) vale também para ela.
--   4. totem_cartao_terminal: o totem lê só o PRÓPRIO terminal (pelo resumo do token) e a cobrança dele que ainda espera.
--   5. O simulador ganha funções estreitas (nota B4 da revisão do PR 458): o papel do totem inicia, consulta e cancela uma
--      cobrança simulada sem acesso às tabelas; aprovar e recusar continuam só da gestão e do worker (os testes e a
--      homologação). E as regras da documentação do Mercado Pago Point (H242 a H244): "a conferir no terminal", uma cobrança
--      esperando por terminal, o cancelamento que o terminal pode não aceitar e a idempotência de 24 horas.
SET LOCAL lock_timeout = '5s';

-- 1. O terminal ligado ao totem. Um terminal ligado por totem e um totem por terminal (de cada provedor), ao mesmo tempo.
CREATE TABLE totem_terminal (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id      integer NOT NULL REFERENCES totem (id),
  provedor      text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  terminal      text NOT NULL CHECK (terminal ~ '^[A-Za-z0-9_-]{1,64}$'),
  ligado_por    integer NOT NULL REFERENCES usuario (id),
  ligado_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  desligado_por integer REFERENCES usuario (id),
  desligado_em  timestamptz,
  CONSTRAINT totem_terminal_desligado CHECK ((desligado_por IS NULL) = (desligado_em IS NULL))
);
CREATE UNIQUE INDEX totem_terminal_um_por_totem ON totem_terminal (totem_id) WHERE desligado_em IS NULL;
CREATE UNIQUE INDEX totem_terminal_um_totem_por_terminal ON totem_terminal (provedor, terminal) WHERE desligado_em IS NULL;

-- 2. A ordem de cobrança mandada ao terminal: uma por cobrança do cartão presencial, só inserção.
CREATE TABLE totem_cartao_cobranca (
  loja_pagamento_id integer PRIMARY KEY REFERENCES loja_pagamento (id),
  terminal_id       integer NOT NULL REFERENCES totem_terminal (id),
  criada_em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX totem_cartao_cobranca_terminal ON totem_cartao_cobranca (terminal_id);
CREATE TRIGGER totem_cartao_cobranca_imutavel BEFORE UPDATE OR DELETE ON totem_cartao_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER totem_cartao_cobranca_sem_truncate BEFORE TRUNCATE ON totem_cartao_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A hora é sempre a do banco; nasce ligado a um totem pareado e não revogado; depois, só o desligar (uma vez). Desligar com uma
-- cobrança esperando nele é recusado (o cliente está na frente da maquininha).
CREATE FUNCTION totem_terminal_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.ligado_em := clock_timestamp();
    IF NEW.desligado_por IS NOT NULL OR NEW.desligado_em IS NOT NULL THEN
      RAISE EXCEPTION 'O terminal nasce ligado.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM totem t WHERE t.id = NEW.totem_id AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL) THEN
      RAISE EXCEPTION 'A maquininha só liga a um totem pareado e não revogado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.totem_id <> OLD.totem_id OR NEW.provedor <> OLD.provedor OR NEW.terminal <> OLD.terminal
     OR NEW.ligado_por <> OLD.ligado_por OR NEW.ligado_em <> OLD.ligado_em OR OLD.desligado_em IS NOT NULL OR NEW.desligado_por IS NULL THEN
    RAISE EXCEPTION 'A ligação da maquininha não muda: só é desligada, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.desligado_em := clock_timestamp();
  IF EXISTS (SELECT 1 FROM totem_cartao_cobranca c JOIN loja_pagamento lp ON lp.id = c.loja_pagamento_id
             WHERE c.terminal_id = OLD.id AND lp.estado IN ('criando', 'aguardando')) THEN
    RAISE EXCEPTION 'A maquininha tem um pagamento esperando: espere terminar para desligar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_terminal_confere BEFORE INSERT OR UPDATE ON totem_terminal FOR EACH ROW EXECUTE FUNCTION totem_terminal_confere();
CREATE TRIGGER totem_terminal_sem_apagar BEFORE DELETE ON totem_terminal FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER totem_terminal_sem_truncate BEFORE TRUNCATE ON totem_terminal FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A ordem só nasce para uma cobrança do cartão presencial ainda em "criando", de um pedido do totem, no terminal LIGADO AGORA a
-- esse mesmo totem e do mesmo provedor; e só se esse terminal (o mesmo provedor e identificador, em qualquer ligação) não tem
-- outra cobrança esperando (H243). A trava da linha do terminal faz dois "Pagar" no mesmo terminal passarem um de cada vez.
-- SECURITY DEFINER: o papel do totem não lê os terminais nem as cobranças dos outros.
CREATE FUNCTION totem_cartao_cobranca_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  lp record;
  t record;
BEGIN
  NEW.criada_em := clock_timestamp();
  SELECT p.forma, p.provedor, p.estado, o.totem_id, o.ponto_de_venda INTO lp
  FROM loja_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id WHERE p.id = NEW.loja_pagamento_id;
  IF lp.forma IS DISTINCT FROM 'cartao_presencial' OR lp.estado <> 'criando' OR lp.ponto_de_venda <> 'totem' THEN
    RAISE EXCEPTION 'A ordem para a maquininha só nasce de uma cobrança do cartão presencial do totem, em "criando".' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.id, x.totem_id, x.provedor, x.terminal, x.desligado_em INTO t FROM totem_terminal x WHERE x.id = NEW.terminal_id FOR UPDATE;
  IF t.id IS NULL OR t.desligado_em IS NOT NULL OR t.totem_id <> lp.totem_id OR t.provedor <> lp.provedor THEN
    RAISE EXCEPTION 'Esta maquininha não está ligada a este totem.' USING ERRCODE = 'check_violation', HINT = 'totem_terminal_outro';
  END IF;
  IF EXISTS (SELECT 1 FROM totem_cartao_cobranca c JOIN totem_terminal y ON y.id = c.terminal_id JOIN loja_pagamento p ON p.id = c.loja_pagamento_id
             WHERE y.provedor = t.provedor AND y.terminal = t.terminal AND p.estado IN ('criando', 'aguardando') AND p.id <> NEW.loja_pagamento_id) THEN
    RAISE EXCEPTION 'A maquininha já tem um pagamento esperando.' USING ERRCODE = 'check_violation', HINT = 'totem_terminal_ocupado';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_cartao_cobranca_confere BEFORE INSERT ON totem_cartao_cobranca FOR EACH ROW EXECUTE FUNCTION totem_cartao_cobranca_confere();

-- 3. A cobrança online aceita o cartão presencial (só no pedido do totem). Como o cartão online, o identificador (txid) é a
--    NOSSA referência, gravada já no "Pagar", antes de falar com o provedor; sem "copia e cola".
--    As regras novas entram NOT VALID (a troca da regra não lê a tabela com a trava pesada) e são conferidas logo depois, com a
--    trava leve (revisão do PR 633, L7).
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_forma_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_forma_check CHECK (forma IN ('pix', 'cartao', 'cartao_presencial')) NOT VALID;
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_incerto;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_incerto CHECK (estado <> 'incerto' OR forma IN ('cartao', 'cartao_presencial')) NOT VALID;
ALTER TABLE loja_estorno DROP CONSTRAINT loja_estorno_forma_check;
ALTER TABLE loja_estorno ADD CONSTRAINT loja_estorno_forma_check CHECK (forma IN ('pix', 'cartao', 'cartao_presencial')) NOT VALID;
ALTER TABLE loja_pagamento VALIDATE CONSTRAINT loja_pagamento_forma_check;
ALTER TABLE loja_pagamento VALIDATE CONSTRAINT loja_pagamento_incerto;
ALTER TABLE loja_estorno VALIDATE CONSTRAINT loja_estorno_forma_check;

-- O papel do totem leva a PRÓPRIA cobrança do cartão presencial também a "incerto" (revisão do PR 633, B1): o cliente cancelou no
-- totem e o provedor não conhece a cobrança (a resposta do "mandar" pode ter se perdido e a ordem estar na maquininha). Nunca
-- "nada cobrado" sem o provedor dizer: o pedido não é feito, a reserva é solta e o worker continua consultando. Só com o motivo
-- "sem_confirmacao" (o totem não grava outro porquê). O resto é a regra da 0120, sem mudança.
CREATE OR REPLACE FUNCTION loja_pagamento_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'O totem só mexe na cobrança do pedido do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (TG_OP = 'INSERT' AND NEW.estado <> 'criando')
       OR (TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou')
           AND NOT (NEW.estado = 'incerto' AND NEW.forma = 'cartao_presencial' AND NEW.motivo = 'sem_confirmacao')) THEN
      RAISE EXCEPTION 'O totem não confirma pagamento: só o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.expira_em IS NOT NULL AND NEW.expira_em > OLD.criado_em + interval '16 minutes' THEN
      RAISE EXCEPTION 'O Pix do totem vale no máximo 15 minutos.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.encerrado_em IS DISTINCT FROM OLD.encerrado_em
       AND (NEW.encerrado_em IS NULL OR abs(extract(epoch FROM NEW.encerrado_em - clock_timestamp())) > 60) THEN
      RAISE EXCEPTION 'O totem grava só a hora do banco.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- E a reserva sai junto também quando o totem leva a própria cobrança a "incerto" (a mesma regra da 0135).
DROP TRIGGER totem_cobranca_encerrada_solta_reserva ON loja_pagamento;
CREATE TRIGGER totem_cobranca_encerrada_solta_reserva AFTER UPDATE OF estado ON loja_pagamento
  FOR EACH ROW WHEN (NEW.estado IN ('falhou', 'expirado', 'incerto') AND OLD.estado IS DISTINCT FROM NEW.estado)
  EXECUTE FUNCTION totem_cobranca_encerrada_solta_reserva();

-- Os avisos do cartão do totem na gestão: UM por cobrança e tipo (o aviso repetido e o worker não repetem; revisão do PR 633, L4).
CREATE UNIQUE INDEX aviso_do_cartao_do_totem ON aviso (tipo, (dados->>'lojaPagamentoId'))
  WHERE tipo IN ('totem.maquininha_sem_resposta', 'totem.cartao_conferir', 'totem.cartao_sem_confirmacao', 'totem.cartao_conflito');

-- O cartão presencial: só no pedido do totem; o prazo é o do banco (3 minutos da gravação, H245), nunca o que o servidor mandar.
-- O papel do totem só grava a referência (txid) na cobrança do cartão presencial (no Pix, quem dá o txid é o provedor).
CREATE FUNCTION loja_pagamento_cartao_presencial() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.forma = 'cartao_presencial' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'O cartão presencial só existe no pedido do totem.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.expira_em := clock_timestamp() + interval '3 minutes';
  ELSIF current_user = 'erp_totem' AND (NEW.txid IS NOT NULL OR NEW.expira_em IS NOT NULL) THEN
    RAISE EXCEPTION 'O totem não grava o identificador nem o prazo do Pix: só o provedor.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_cartao_presencial BEFORE INSERT ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_cartao_presencial();

-- Toda cobrança do cartão presencial termina a transação com a ordem para a maquininha (nada de cobrança sem terminal).
CREATE FUNCTION loja_pagamento_cartao_com_terminal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM totem_cartao_cobranca c WHERE c.loja_pagamento_id = NEW.id) THEN
    RAISE EXCEPTION 'A cobrança do cartão presencial precisa da maquininha do totem.' USING ERRCODE = 'check_violation', HINT = 'totem_sem_terminal';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER loja_pagamento_cartao_com_terminal AFTER INSERT ON loja_pagamento DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.forma = 'cartao_presencial') EXECUTE FUNCTION loja_pagamento_cartao_com_terminal();

-- 4. O terminal do próprio totem (pelo resumo do token, como totem_cobranca) e a cobrança dele que ainda espera na maquininha
--    (para o "Pagar" cancelar antes de mandar outra, H83). Nada de outro totem.
CREATE FUNCTION totem_cartao_terminal(p_token_resumo text)
RETURNS TABLE (terminal_id integer, provedor text, terminal text, aberta_id integer, aberta_referencia text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.provedor, t.terminal, a.id, a.txid
  FROM totem x JOIN totem_terminal t ON t.totem_id = x.id AND t.desligado_em IS NULL
  LEFT JOIN LATERAL (
    SELECT p.id, p.txid FROM totem_cartao_cobranca c JOIN loja_pagamento p ON p.id = c.loja_pagamento_id
    JOIN loja_pedido o ON o.id = p.loja_pedido_id
    WHERE c.terminal_id = t.id AND o.totem_id = x.id AND p.estado IN ('criando', 'aguardando') ORDER BY p.id LIMIT 1
  ) a ON true
  WHERE x.token_resumo = p_token_resumo AND x.pareado_em IS NOT NULL AND x.revogado_em IS NULL
$$;

-- 5. O simulador (só homologação e testes; o código recusa ligá-lo em produção). Ele imita as situações da ordem no Mercado Pago
--    Point: created e at_terminal (aguardando), action_required (a conferir), processed (aprovado), failed (recusado), canceled,
--    expired e refunded (a devolução, na simulador_devolucao). Marcas que não são fim (H242, H243): "no terminal" (at_terminal:
--    o cliente está pagando e o cancelamento não vale), "a conferir no terminal" e "o prazo passou" (o relógio dos testes, sem
--    esperar 30 s). Só inserção.
CREATE TABLE cartao_presencial_simulador_marca (
  referencia text NOT NULL REFERENCES cartao_presencial_simulador_cobranca (referencia),
  marca      text NOT NULL CHECK (marca IN ('no_terminal', 'a_conferir', 'prazo_passou')),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (referencia, marca)
);
CREATE TRIGGER cartao_presencial_simulador_marca_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_simulador_marca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_simulador_marca_sem_truncate BEFORE TRUNCATE ON cartao_presencial_simulador_marca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE INDEX cartao_presencial_simulador_cobranca_terminal ON cartao_presencial_simulador_cobranca (terminal);

-- A cobrança simulada como o provedor a vê agora. "vencida": passou o prazo (ou a marca do teste).
CREATE FUNCTION cartao_presencial_simulador_linha(p_ref text)
RETURNS TABLE (referencia text, terminal text, valor integer, criada_em timestamptz, expira_em timestamptz, vencida boolean, fim text, id_pagamento text,
               em timestamptz, no_terminal boolean, a_conferir boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.referencia, c.terminal, c.valor_centavos, c.criada_em, c.expira_em,
         c.expira_em <= clock_timestamp() OR EXISTS (SELECT 1 FROM cartao_presencial_simulador_marca m WHERE m.referencia = c.referencia AND m.marca = 'prazo_passou'),
         f.situacao, f.id_pagamento, f.em,
         EXISTS (SELECT 1 FROM cartao_presencial_simulador_marca m WHERE m.referencia = c.referencia AND m.marca = 'no_terminal'),
         EXISTS (SELECT 1 FROM cartao_presencial_simulador_marca m WHERE m.referencia = c.referencia AND m.marca = 'a_conferir')
  FROM cartao_presencial_simulador_cobranca c LEFT JOIN cartao_presencial_simulador_fim f ON f.referencia = c.referencia
  WHERE c.referencia = p_ref
$$;

-- Grava o fim, se ainda não tem (o primeiro vale; H83). A trava da cobrança num comando e a leitura do fim no seguinte (quem
-- esperou a trava vê o fim que o outro acabou de gravar). O prazo vencido vira "expirado" antes de qualquer outro fim, menos
-- quando o resultado ficou na tela da maquininha (a conferir): aí só a equipe resolve. O cancelamento NÃO vale com o valor já na
-- tela da maquininha (o terminal prioriza o pagamento em andamento, H243) nem a conferir: devolve a situação como está.
CREATE FUNCTION cartao_presencial_simulador_terminar(p_ref text, p_fim text, p_id_pagamento text)
RETURNS TABLE (referencia text, terminal text, valor integer, criada_em timestamptz, expira_em timestamptz, vencida boolean, fim text, id_pagamento text,
               em timestamptz, no_terminal boolean, a_conferir boolean)
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  l record;
  v_fim text;
BEGIN
  IF p_fim IS NULL OR p_fim NOT IN ('aprovado', 'recusado', 'cancelado', 'expirado') OR (p_fim = 'aprovado') <> (p_id_pagamento IS NOT NULL) THEN
    RAISE EXCEPTION 'Fim inválido.';
  END IF;
  PERFORM 1 FROM cartao_presencial_simulador_cobranca c WHERE c.referencia = p_ref FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO l FROM cartao_presencial_simulador_linha(p_ref) x;
  IF l.fim IS NULL AND NOT (p_fim = 'cancelado' AND (l.no_terminal OR l.a_conferir)) THEN
    v_fim := CASE WHEN l.vencida AND NOT l.a_conferir THEN 'expirado' ELSE p_fim END;
    INSERT INTO cartao_presencial_simulador_fim (referencia, situacao, id_pagamento)
    VALUES (p_ref, v_fim, CASE WHEN v_fim = 'aprovado' THEN p_id_pagamento END);
  END IF;
  RETURN QUERY SELECT * FROM cartao_presencial_simulador_linha(p_ref);
END $$;

-- Iniciar: a mesma referência devolve a mesma cobrança (por 24 horas, H244; depois, recusada); outra referência no terminal com
-- uma esperando é recusada (H243: o 409 already_queued_order_for_terminal do Mercado Pago Point). O prazo de 30 s a 3 h (H244).
CREATE FUNCTION cartao_presencial_simulador_iniciar(p_ref text, p_terminal text, p_valor integer, p_segundos integer)
RETURNS TABLE (referencia text, terminal text, valor integer, criada_em timestamptz, expira_em timestamptz, vencida boolean, fim text, id_pagamento text,
               em timestamptz, no_terminal boolean, a_conferir boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_criada timestamptz;
BEGIN
  IF p_ref IS NULL OR p_ref !~ '^[A-Za-z0-9]{1,35}$' OR p_terminal IS NULL OR p_terminal !~ '^[A-Za-z0-9_-]{1,64}$' OR p_valor IS NULL
     OR p_valor NOT BETWEEN 1 AND 100000000 OR p_segundos IS NULL OR p_segundos NOT BETWEEN 30 AND 10800 THEN
    RAISE EXCEPTION 'A maquininha simulada recusa: cobrança inválida.' USING ERRCODE = 'check_violation';
  END IF;
  -- Um terminal de cada vez (dois "iniciar" ao mesmo tempo no mesmo aparelho).
  PERFORM pg_advisory_xact_lock(hashtext('cartao_presencial_simulador_terminal:' || p_terminal));
  SELECT c.criada_em INTO v_criada FROM cartao_presencial_simulador_cobranca c WHERE c.referencia = p_ref;
  IF v_criada IS NULL THEN
    IF EXISTS (SELECT 1 FROM cartao_presencial_simulador_cobranca c, cartao_presencial_simulador_linha(c.referencia) l
               WHERE c.terminal = p_terminal AND l.fim IS NULL AND (NOT l.vencida OR l.a_conferir)) THEN
      RAISE EXCEPTION 'A maquininha simulada já tem uma cobrança esperando.' USING ERRCODE = 'check_violation', HINT = 'terminal_ocupado';
    END IF;
    INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em)
    VALUES (p_ref, p_terminal, p_valor, clock_timestamp() + make_interval(secs => p_segundos)) ON CONFLICT (referencia) DO NOTHING;
  ELSIF v_criada < clock_timestamp() - interval '24 hours' THEN
    RAISE EXCEPTION 'A maquininha simulada recusa: a referência passou das 24 horas.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY SELECT * FROM cartao_presencial_simulador_linha(p_ref);
END $$;

-- Consultar: vencida sem fim (e sem resultado a conferir) grava "expirado" agora, para nenhuma aprovação atrasada passar.
CREATE FUNCTION cartao_presencial_simulador_consultar(p_ref text)
RETURNS TABLE (referencia text, terminal text, valor integer, criada_em timestamptz, expira_em timestamptz, vencida boolean, fim text, id_pagamento text,
               em timestamptz, no_terminal boolean, a_conferir boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  l record;
BEGIN
  SELECT * INTO l FROM cartao_presencial_simulador_linha(p_ref) x;
  IF l.referencia IS NULL THEN
    RETURN;
  END IF;
  IF l.fim IS NULL AND l.vencida AND NOT l.a_conferir THEN
    PERFORM 1 FROM cartao_presencial_simulador_terminar(p_ref, 'expirado', NULL);
  END IF;
  RETURN QUERY SELECT * FROM cartao_presencial_simulador_linha(p_ref);
END $$;

-- Cancelar: PEDE o cancelamento (pode não valer: o valor já na tela da maquininha ou a conferir; H243).
CREATE FUNCTION cartao_presencial_simulador_cancelar(p_ref text)
RETURNS TABLE (referencia text, terminal text, valor integer, criada_em timestamptz, expira_em timestamptz, vencida boolean, fim text, id_pagamento text,
               em timestamptz, no_terminal boolean, a_conferir boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM cartao_presencial_simulador_terminar(p_ref, 'cancelado', NULL)
$$;

-- 6. Permissões. Nenhuma função nova para PUBLIC. O papel do totem: ler o próprio terminal, gravar a referência na cobrança do
--    cartão e a ordem para a maquininha, e iniciar, consultar e cancelar no simulador (nunca aprovar nem recusar: essas são do
--    teste e da homologação, pela gestão). A gestão e o worker não leem o terminal pelo token (só o totem); as tabelas novas,
--    eles usam pela regra geral (papeis-regras.ts), e o simulador continua sem nada para a loja, o site e o totem.
REVOKE ALL ON FUNCTION totem_terminal_confere(), totem_cartao_cobranca_confere(), loja_pagamento_cartao_presencial(), loja_pagamento_cartao_com_terminal(),
  totem_cartao_terminal(text), cartao_presencial_simulador_linha(text), cartao_presencial_simulador_terminar(text, text, text),
  cartao_presencial_simulador_iniciar(text, text, integer, integer), cartao_presencial_simulador_consultar(text), cartao_presencial_simulador_cancelar(text) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON totem_terminal, totem_cartao_cobranca, cartao_presencial_simulador_marca TO %I', r);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE totem_terminal_id_seq TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION cartao_presencial_simulador_linha(text), cartao_presencial_simulador_terminar(text, text, text), '
        'cartao_presencial_simulador_iniciar(text, text, integer, integer), cartao_presencial_simulador_consultar(text), cartao_presencial_simulador_cancelar(text) TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_cartao_terminal(text), cartao_presencial_simulador_iniciar(text, text, integer, integer),
      cartao_presencial_simulador_consultar(text), cartao_presencial_simulador_cancelar(text) TO erp_totem;
    GRANT INSERT (txid) ON loja_pagamento TO erp_totem;
    GRANT INSERT (loja_pagamento_id, terminal_id) ON totem_cartao_cobranca TO erp_totem;
  END IF;
END $$;
