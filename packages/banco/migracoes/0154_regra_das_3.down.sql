-- Reverte a 0154: a categoria deixa de esconder produtos do app e do totem (o número escolhido pela gestão se perde; as vendas e o
-- estoque não mudam, porque a regra só decide o que o app e o totem mostram).
SET LOCAL lock_timeout = '5s';
ALTER TABLE categoria DROP COLUMN esconder_online_com;
