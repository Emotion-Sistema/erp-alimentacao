-- Chave contra repetição ao abrir uma contagem (anotado na E09, agenda de sugestões, "Para a E11"): o toque duplo
-- em "Começar a contar" (ou o reenvio depois de uma queda da rede) só era barrado pela tela e podia abrir duas
-- contagens iguais. Agora o servidor guarda a chave do envio com a assinatura do conteúdo, como o estoque_movimento
-- (0021): a mesma chave com o mesmo conteúdo devolve a contagem já aberta; com outro conteúdo, recusa.
-- Só adiciona (contagens antigas ficam sem chave). Reversível: a volta tira as colunas e o índice.

-- A tabela é lida e gravada pela tela do estoque: desiste em 5 s em vez de fazer fila atrás de uma leitura longa.
SET LOCAL lock_timeout = '5s';

ALTER TABLE estoque_contagem
  ADD COLUMN chave text CHECK (length(chave) BETWEEN 8 AND 200 AND chave !~ '[[:cntrl:]]'),
  ADD COLUMN assinatura text CHECK (length(assinatura) = 64),
  ADD CONSTRAINT estoque_contagem_chave_assinada CHECK ((chave IS NULL) = (assinatura IS NULL));

-- Uma contagem por chave, mesmo com dois envios ao mesmo tempo (o domínio trava a chave antes; o índice é a garantia final).
CREATE UNIQUE INDEX estoque_contagem_chave ON estoque_contagem (chave) WHERE chave IS NOT NULL;
