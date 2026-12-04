-- DESTRUTIVA: apaga os avisos de retirada, os "Peguei" e os "Entregue".
DROP TABLE pedido_rodada_entregue;
DROP TABLE retirada_evento;
DROP TABLE retirada;
DROP TABLE pedido_rodada_receber;
DROP FUNCTION pedido_receber_antes_do_envio();
