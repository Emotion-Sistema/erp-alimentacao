-- Desfaz a 0038 (DESTRUTIVA): apaga o tipo do motivo das alterações. NÃO rodar em produção com uso.
DROP INDEX IF EXISTS pedido_item_cancelamento_em;
ALTER TABLE pedido_item_cancelamento DROP COLUMN IF EXISTS motivo_tipo;
