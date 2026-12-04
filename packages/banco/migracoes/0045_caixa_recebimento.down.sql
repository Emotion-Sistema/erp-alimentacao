-- DESTRUTIVA: apaga contas pedidas, descontos, pagamentos, estornos e quitações.
DROP TABLE pedido_conta_evento;
DROP TABLE pedido_pagamento_estorno;
DROP TABLE pedido_pagamento;
DROP TABLE pedido_desconto;
DROP TABLE pedido_conta_pedida;
DROP FUNCTION caixa_recebimento_na_sessao();
