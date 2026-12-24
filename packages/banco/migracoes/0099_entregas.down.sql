-- DESTRUTIVA: apaga as saídas, as entregas e os passos do motoboy (E29 parte 1, decisão 0073). As permissões dos papéis
-- (o REVOKE do worker da ida) somem junto com as tabelas.
-- A lista dos pedidos de entrega abertos (B2): os gatilhos ficam em tabelas que continuam (loja_pedido, pedido_fim).
DROP TRIGGER entrega_pedido_abriu ON loja_pedido;
DROP TRIGGER entrega_pedido_terminou ON pedido_fim;
DROP TABLE entrega_pedido_aberto;
DROP FUNCTION entrega_pedido_abriu();
DROP FUNCTION entrega_pedido_terminou();
DROP TABLE entrega_evento;
DROP TABLE entrega;
DROP TABLE entrega_saida;
DROP FUNCTION entrega_evento_confere();
DROP FUNCTION entrega_confere();
DROP FUNCTION entrega_saida_confere();
