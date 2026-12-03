-- Desfaz a 0032 (DESTRUTIVA). Apaga o registro das entregas às telas (os tickets e a outbox ficam): NÃO rodar em
-- produção depois que houver pedido de verdade.
DROP INDEX IF EXISTS producao_ticket_criado;
DROP INDEX IF EXISTS outbox_evento_tipo_criado;
DROP TABLE IF EXISTS outbox_falha;
DROP TABLE IF EXISTS producao_ticket_alerta;
DROP TABLE IF EXISTS producao_ticket_recebido;
DROP TABLE IF EXISTS producao_ticket_envio;
DROP TABLE IF EXISTS outbox_tratado;
