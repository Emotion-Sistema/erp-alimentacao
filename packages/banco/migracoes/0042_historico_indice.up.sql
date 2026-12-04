-- E15 parte 2 (RC-17; decisão 0036): o Histórico de pedidos busca por unidade e período.
-- Só adiciona um índice; nada muda nos dados.
CREATE INDEX pedido_unidade_aberto ON pedido (unidade_id, aberto_em DESC);
