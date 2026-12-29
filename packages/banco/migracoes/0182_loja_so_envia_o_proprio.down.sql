-- Reverte a 0182: tira os gatilhos e as funções. Não toca em dado (os gatilhos só recusam; nada foi gravado por eles).
SET LOCAL lock_timeout = '5s';
DROP TRIGGER loja_so_o_proprio ON pedido_item_consumo;
DROP TRIGGER loja_so_o_proprio ON producao_ticket_item;
DROP TRIGGER loja_so_o_proprio ON producao_ticket;
DROP TRIGGER loja_so_o_proprio ON pedido_item;
DROP TRIGGER loja_so_o_proprio ON pedido_rodada;
DROP FUNCTION loja_so_o_proprio();
DROP TRIGGER loja_rodada_so_aberta_ou_envio ON pedido_rodada;
DROP FUNCTION loja_rodada_so_aberta_ou_envio();
