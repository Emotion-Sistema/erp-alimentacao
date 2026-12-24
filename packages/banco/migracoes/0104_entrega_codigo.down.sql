-- DESTRUTIVA: apaga os códigos de confirmação, as tentativas do motoboy e as liberações do caixa (E29 parte 2, decisão 0073).
-- Depois da volta, o Entregue do motoboy volta a entrar sem código (como na parte 1).
DROP TRIGGER entrega_evento_exige_codigo ON entrega_evento;
DROP TABLE entrega_codigo_liberacao;
DROP TABLE entrega_codigo_tentativa;
DROP TABLE entrega_codigo;
DROP FUNCTION entrega_codigo_tentar(integer, bytea, uuid, integer, timestamptz);
DROP FUNCTION entrega_evento_codigo_confere();
DROP FUNCTION entrega_codigo_liberacao_confere();
DROP FUNCTION entrega_codigo_confere();
DROP FUNCTION entrega_codigo_erros_seguidos(integer);
DROP FUNCTION entrega_na_rua(integer);
