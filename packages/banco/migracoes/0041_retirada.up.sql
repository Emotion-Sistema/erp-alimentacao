-- E15 (RC-10 §5 e §6; RC-17; decisão 0036): aviso ao atendente, "Peguei" e "Entregue". Só adiciona e
-- tudo só por inserção (RC-17). Nada disto mexe no estoque: a baixa continua uma só, no envio (RC-01).

-- Como o cliente quer receber a rodada que tem mais de uma área (cozinha e cafeteria): "junto" (um
-- aviso quando tudo fica pronto; o padrão) ou "partes" (um aviso a cada área). Vale a última escolha
-- feita antes do envio.
CREATE TABLE pedido_rodada_receber (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id integer NOT NULL REFERENCES pedido_rodada (id),
  modo      text NOT NULL CHECK (modo IN ('junto', 'partes')),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_rodada_receber_rodada ON pedido_rodada_receber (rodada_id, id DESC);
CREATE FUNCTION pedido_receber_antes_do_envio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado = 'enviada') THEN
    RAISE EXCEPTION 'A rodada já foi enviada: como receber não muda mais.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_receber_antes BEFORE INSERT ON pedido_rodada_receber FOR EACH ROW EXECUTE FUNCTION pedido_receber_antes_do_envio();

-- Retirada: uma parte da rodada pronta para o atendente buscar. "tudo" (modo junto) ou uma por área
-- (modo partes). Uma só por rodada, parte e vez: toque duplo, dois tablets ou worker repetido não
-- avisam em dobro. Se a produção desfaz o Pronto, a retirada ganha o evento "desfeito" e, quando ficar
-- pronta de novo, nasce a vez seguinte. `para_usuario`: quem enviou a rodada (recebe primeiro).
CREATE TABLE retirada (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id    integer NOT NULL REFERENCES pedido_rodada (id),
  pedido_id    integer NOT NULL REFERENCES pedido (id),
  unidade_id   integer NOT NULL REFERENCES unidade (id),
  parte        text NOT NULL CHECK (parte IN ('tudo', 'cozinha', 'cafeteria')),
  -- Onde buscar: elevador, cozinha (sem elevador) e/ou cafeteria.
  locais       text[] NOT NULL CHECK (cardinality(locais) BETWEEN 1 AND 3 AND locais <@ ARRAY['elevador', 'cozinha', 'cafeteria']),
  para_usuario integer NOT NULL REFERENCES usuario (id),
  vez          smallint NOT NULL DEFAULT 1 CHECK (vez BETWEEN 1 AND 1000),
  criada_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT retirada_uma_por_parte UNIQUE (rodada_id, parte, vez)
);
CREATE INDEX retirada_unidade ON retirada (unidade_id, criada_em DESC);
CREATE INDEX retirada_pedido ON retirada (pedido_id);
-- O worker sobe os avisos sem Peguei a cada segundo: procura pelos recentes.
CREATE INDEX retirada_criada ON retirada (criada_em);

-- O que aconteceu com a retirada: "subiu" (foi para todos: sem Peguei a tempo, ou quem enviou não
-- está no turno ou não pode pegar), "peguei" (quem foi buscar), "entregue" (na mesa) e "desfeito" (a
-- produção desfez o Pronto: o aviso sai da faixa). Cada um uma vez só.
CREATE TABLE retirada_evento (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  retirada_id integer NOT NULL REFERENCES retirada (id),
  tipo        text NOT NULL CHECK (tipo IN ('subiu', 'peguei', 'entregue', 'desfeito')),
  -- Nulo só no "subiu" e no "desfeito" (o sistema).
  por         integer REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT retirada_evento_um UNIQUE (retirada_id, tipo),
  CONSTRAINT retirada_evento_autor CHECK ((tipo IN ('subiu', 'desfeito')) = (por IS NULL))
);

-- "Entregue" da rodada inteira marcado pelo atendente (ex.: só bebida da geladeira, que não passa
-- pela produção). Uma vez só.
CREATE TABLE pedido_rodada_entregue (
  rodada_id integer PRIMARY KEY REFERENCES pedido_rodada (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TRIGGER pedido_rodada_receber_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_receber FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_receber_sem_truncate BEFORE TRUNCATE ON pedido_rodada_receber FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER retirada_imutavel BEFORE UPDATE OR DELETE ON retirada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER retirada_sem_truncate BEFORE TRUNCATE ON retirada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER retirada_evento_imutavel BEFORE UPDATE OR DELETE ON retirada_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER retirada_evento_sem_truncate BEFORE TRUNCATE ON retirada_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_entregue_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_entregue FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_entregue_sem_truncate BEFORE TRUNCATE ON pedido_rodada_entregue FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
