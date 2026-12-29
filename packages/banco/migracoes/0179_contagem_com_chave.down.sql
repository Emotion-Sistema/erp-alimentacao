-- Volta da 0179: tira a chave contra repetição da contagem (o índice sai junto com a coluna; tirado antes por clareza).
SET LOCAL lock_timeout = '5s';

DROP INDEX estoque_contagem_chave;
ALTER TABLE estoque_contagem
  DROP CONSTRAINT estoque_contagem_chave_assinada,
  DROP COLUMN assinatura,
  DROP COLUMN chave;
