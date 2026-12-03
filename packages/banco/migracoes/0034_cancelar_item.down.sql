-- Desfaz a 0034 (DESTRUTIVA): apaga os cancelamentos. Só funciona se nenhum movimento 'devolucao'
-- existir (o CHECK antigo recusaria); NÃO rodar em produção depois que houver pedido de verdade.
DROP TABLE IF EXISTS pedido_item_cancelamento;
DROP FUNCTION IF EXISTS pedido_cancelamento_confere();
ALTER TABLE estoque_movimento DROP CONSTRAINT estoque_movimento_tipo_check;
ALTER TABLE estoque_movimento ADD CONSTRAINT estoque_movimento_tipo_check CHECK (tipo IN (
  'entrada', 'saldo_inicial', 'transferencia', 'perda', 'bloqueio', 'desbloqueio', 'consumo',
  'producao', 'ajuste', 'custo', 'estorno'));
