-- 0138: índices para a vigia do caixa (faxina, item 31).
--
-- A cada desconto, convênio ou estorno, o sistema conta quantos aquele operador já fez hoje. Sem índice por operador e hora, o
-- banco lia a tabela inteira de descontos (duas vezes) e a de estornos, dentro da transação do caixa: com 1 ano de dados
-- (16 mil descontos), 3 a 5 ms por contagem, crescendo todo mês; com o índice, 0,3 ms, e não cresce mais.
CREATE INDEX pedido_desconto_por ON pedido_desconto (por, em);
CREATE INDEX pedido_pagamento_estorno_por ON pedido_pagamento_estorno (por, em);
