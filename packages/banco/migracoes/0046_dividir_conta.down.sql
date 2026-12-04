-- DESTRUTIVA: apaga as divisões de conta e de quem era cada pagamento.
ALTER TABLE pedido_pagamento DROP COLUMN pagador;
DROP TABLE pedido_divisao_regra;
DROP FUNCTION pedido_divisao_regra_confere();
DROP TABLE pedido_divisao;
