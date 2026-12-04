-- E14 (RC-10; decisão 0035): telas da produção. Cada item do ticket anda por situações (Novo, Na fila,
-- Em preparo, Pronto e, na cozinha, Enviado pelo elevador), cada toque com quem, de qual tablet e
-- quando. Nada disso mexe no estoque: a baixa já foi feita no envio (RC-01). Tudo só por inserção
-- (RC-17): a situação de agora é a do último toque que não foi desfeito.

-- Situação de cada item do ticket. "desfeito" desfaz o toque indicado (volta ao anterior).
CREATE TABLE producao_item_evento (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_item_id bigint NOT NULL REFERENCES producao_ticket_item (id),
  situacao       text NOT NULL CHECK (situacao IN ('fila', 'preparo', 'pronto', 'enviado', 'desfeito')),
  -- No "Em preparo": o tempo de preparo do produto naquele momento (o relógio usa este).
  prazo_s        integer CHECK (prazo_s BETWEEN 60 AND 10800),
  desfaz         bigint REFERENCES producao_item_evento (id),
  por            integer NOT NULL REFERENCES usuario (id),
  estacao_id     integer NOT NULL REFERENCES estacao (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT producao_item_evento_prazo CHECK ((situacao = 'preparo') = (prazo_s IS NOT NULL)),
  CONSTRAINT producao_item_evento_desfaz CHECK ((situacao = 'desfeito') = (desfaz IS NOT NULL)),
  -- Um toque só se desfaz uma vez.
  CONSTRAINT producao_item_evento_desfaz_um UNIQUE (desfaz)
);
CREATE INDEX producao_item_evento_item ON producao_item_evento (ticket_item_id, id DESC);
CREATE TRIGGER producao_item_evento_imutavel BEFORE UPDATE OR DELETE ON producao_item_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_item_evento_sem_truncate BEFORE TRUNCATE ON producao_item_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O que cada tablet mostra (RC-10 §1: telas por tipo, configuráveis sem programação). A última linha
-- da estação vale. "tudo": todos os tipos (estação ainda não configurada); "geral": todos da cozinha;
-- "tipos": só os tipos escolhidos (ex.: Hambúrgueres; a Cafeteria); "elevador": pedidos da cozinha por mesa.
CREATE TABLE estacao_tela (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  estacao_id integer NOT NULL REFERENCES estacao (id),
  tela       text NOT NULL CHECK (tela IN ('tudo', 'geral', 'tipos', 'elevador')),
  tipos      integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(tipos) <= 50),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT estacao_tela_tipos CHECK ((tela = 'tipos') = (cardinality(tipos) > 0))
);
CREATE INDEX estacao_tela_estacao ON estacao_tela (estacao_id, id DESC);
CREATE TRIGGER estacao_tela_imutavel BEFORE UPDATE OR DELETE ON estacao_tela FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estacao_tela_sem_truncate BEFORE TRUNCATE ON estacao_tela FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Ticket com item parado em Novo: o supervisor foi avisado (uma vez por ticket).
CREATE TABLE producao_ticket_parado (
  ticket_id integer PRIMARY KEY REFERENCES producao_ticket (id),
  aviso_id  bigint NOT NULL REFERENCES aviso (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER producao_ticket_parado_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_parado FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_parado_sem_truncate BEFORE TRUNCATE ON producao_ticket_parado FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
