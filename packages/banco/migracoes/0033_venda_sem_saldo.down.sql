-- Desfaz a 0033 (DESTRUTIVA): apaga quem liberou cada venda sem saldo (o que faltou continua no
-- movimento de estoque). NÃO rodar em produção depois que houver pedido de verdade.
DROP TABLE IF EXISTS pedido_rodada_liberacao;
DROP FUNCTION IF EXISTS pedido_liberacao_so_no_envio();
