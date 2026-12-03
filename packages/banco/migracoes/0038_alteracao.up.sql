-- 0038: alterar pedido já enviado (E13 parte 2; decisão 0034; decisão 0011). Só adiciona.
-- O cancelamento de item enviado ganha o tipo do motivo, para o gerente separar "lançado errado"
-- de "cliente trocou" na aba de alterações. Linhas antigas ficam sem tipo.
ALTER TABLE pedido_item_cancelamento ADD COLUMN motivo_tipo text
  CHECK (motivo_tipo IN ('lancado_errado', 'cliente_trocou', 'outro'));
CREATE INDEX pedido_item_cancelamento_em ON pedido_item_cancelamento (em DESC);
