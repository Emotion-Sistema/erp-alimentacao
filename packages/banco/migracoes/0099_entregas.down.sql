-- DESTRUTIVA: apaga as saídas, as entregas e os passos do motoboy (E29 parte 1, decisão 0073). As permissões dos papéis
-- (o REVOKE do worker da ida) somem junto com as tabelas.
DROP TABLE entrega_evento;
DROP TABLE entrega;
DROP TABLE entrega_saida;
DROP FUNCTION entrega_evento_confere();
DROP FUNCTION entrega_confere();
DROP FUNCTION entrega_saida_confere();
