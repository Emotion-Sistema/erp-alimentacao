-- Desfaz a 0031. Apaga os pedidos, os tickets e a outbox: NÃO rodar em produção depois que houver
-- pedido de verdade (o consumo de estoque dos envios continua nos movimentos, sem o vínculo).
DROP TABLE IF EXISTS outbox_evento;
DROP TABLE IF EXISTS producao_ticket_item;
DROP TABLE IF EXISTS producao_ticket;
DROP TABLE IF EXISTS pedido_item_consumo;
DROP TABLE IF EXISTS pedido_item;
DROP TABLE IF EXISTS pedido_rodada_evento;
DROP TABLE IF EXISTS pedido_rodada;
DROP TABLE IF EXISTS pedido_fim;
DROP TABLE IF EXISTS pedido;
DROP FUNCTION IF EXISTS pedido_so_no_envio();
DROP FUNCTION IF EXISTS pedido_item_trava();
DROP FUNCTION IF EXISTS pedido_rodada_trava();
