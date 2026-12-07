-- Tela Hoje (decisão 0042, parte 2): as vendas do período são lidas pela hora do envio das rodadas
-- enviadas (pedido_rodada.enviada_em, estado 'enviada'). Só adiciona um índice parcial; nada muda nos dados.
CREATE INDEX pedido_rodada_enviada_em ON pedido_rodada (enviada_em) WHERE estado = 'enviada';
