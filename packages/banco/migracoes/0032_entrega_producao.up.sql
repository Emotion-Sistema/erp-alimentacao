-- 0032: entrega dos tickets às telas da produção (E11 parte 2; RC-01 "entrega confiável ao setor";
-- decisão 0031). Só adiciona.
-- O banco e a tela não estão numa transação só: o envio da rodada grava o ticket e o evento na outbox;
-- o worker lê a outbox, oferece o ticket às telas (aviso em tempo real pelo canal "producao_ticket"),
-- repete com o MESMO identificador enquanto nenhuma tela confirmar e alerta o supervisor. A tela que
-- volta a conectar busca a fila gravada. Nada disso mexe no estoque: a baixa já foi feita no envio.

-- O worker já tratou o evento. A chave primária garante uma vez só, mesmo com dois workers.
CREATE TABLE outbox_tratado (
  evento_id bigint PRIMARY KEY REFERENCES outbox_evento (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  resultado text NOT NULL CHECK (resultado IN ('entregue', 'sem_destino'))
);

-- Cada vez que o ticket foi oferecido às telas: a primeira e as repetições, sempre o mesmo ticket.
CREATE TABLE producao_ticket_envio (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES producao_ticket (id),
  tentativa integer NOT NULL CHECK (tentativa >= 1),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT producao_ticket_envio_tentativa UNIQUE (ticket_id, tentativa)
);

-- O terminal confirmou que recebeu ("entregue ao terminal"). Não é "visto pelo operador": esse é o
-- botão Fila da tela (E14). Confirmar de novo não muda nada (chave primária).
CREATE TABLE producao_ticket_recebido (
  ticket_id  integer NOT NULL REFERENCES producao_ticket (id),
  estacao_id integer NOT NULL REFERENCES estacao (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (ticket_id, estacao_id)
);

-- Ticket que não chegou a nenhuma tela a tempo: o supervisor foi avisado (uma vez por ticket).
CREATE TABLE producao_ticket_alerta (
  ticket_id integer PRIMARY KEY REFERENCES producao_ticket (id),
  aviso_id  bigint NOT NULL REFERENCES aviso (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Procura do que falta tratar e dos tickets recentes ainda sem confirmação.
CREATE INDEX producao_ticket_criado ON producao_ticket (criado_em);

-- Nada se apaga nem muda (RC-17).
CREATE TRIGGER outbox_tratado_imutavel BEFORE UPDATE OR DELETE ON outbox_tratado FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_envio_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_recebido_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_recebido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_alerta_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_alerta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER outbox_tratado_sem_truncate BEFORE TRUNCATE ON outbox_tratado FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_envio_sem_truncate BEFORE TRUNCATE ON producao_ticket_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_recebido_sem_truncate BEFORE TRUNCATE ON producao_ticket_recebido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_alerta_sem_truncate BEFORE TRUNCATE ON producao_ticket_alerta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
