-- Volta o esquema da 0064 sem apagar nada (RC-17):
-- - As tabelas do convênio (cadastro, versões, pessoas, faturas e quitações) ficam como arquivo (_arquivo_0064), só para ler.
-- - O que o pedido guardou do convênio (desconto e pagamento na fatura) vai para duas tabelas de arquivo antes de as
--   colunas saírem; os registros dos pedidos continuam (pedido_desconto e pedido_pagamento não perdem linha).
-- - As regras antigas de forma e de tipo voltam sem conferir as linhas que já existem (NOT VALID): um pedido que usou o
--   convênio continua registrado, mas a conta dele só se lê com o código da 0064.
-- Limite: reaplicar a 0064 depois de reverter com convênios já usados pede restaurar o arquivo antes (a regra nova
-- recusaria as linhas de convênio sem as colunas). Reverter uma segunda vez pede renomear o arquivo da primeira.

CREATE TABLE pedido_desconto_convenio_arquivo_0064 AS
  SELECT id AS pedido_desconto_id, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia
  FROM pedido_desconto WHERE convenio_versao_id IS NOT NULL;
CREATE TABLE pedido_pagamento_convenio_arquivo_0064 AS
  SELECT id AS pedido_pagamento_id, convenio_id, convenio_pessoa_id FROM pedido_pagamento WHERE convenio_id IS NOT NULL;

DROP TRIGGER pedido_pagamento_convenio_mes_aberto ON pedido_pagamento;
DROP TRIGGER pedido_pagamento_estorno_convenio_mes_aberto ON pedido_pagamento_estorno;
DROP FUNCTION convenio_mes_aberto();

ALTER TABLE fin_lancamento_linha DROP CONSTRAINT fin_lancamento_linha_forma_check;
ALTER TABLE fin_lancamento_linha ADD CONSTRAINT fin_lancamento_linha_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario')) NOT VALID;

DROP INDEX pedido_pagamento_convenio;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_fatura_empresa;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_forma_check;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario')) NOT VALID;
ALTER TABLE pedido_pagamento DROP COLUMN convenio_pessoa_id;
ALTER TABLE pedido_pagamento DROP COLUMN convenio_id;

DROP INDEX pedido_desconto_convenio_pessoa;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_convenio;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_forma;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_forma CHECK (
  (tipo = 'nenhum' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'porcento' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'valor' AND porcento IS NULL AND valor_centavos IS NOT NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'cortesia' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NOT NULL AND funcionario_id IS NULL)
  OR (tipo = 'funcionario' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NOT NULL
      AND autorizado_por = funcionario_id AND por <> funcionario_id)) NOT VALID;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_tipo_check;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_tipo_check CHECK (tipo IN ('nenhum', 'porcento', 'valor', 'cortesia', 'funcionario')) NOT VALID;
ALTER TABLE pedido_desconto DROP COLUMN convenio_dia;
ALTER TABLE pedido_desconto DROP COLUMN convenio_valor_centavos;
ALTER TABLE pedido_desconto DROP COLUMN convenio_pessoa_id;
ALTER TABLE pedido_desconto DROP COLUMN convenio_versao_id;

DROP TRIGGER convenio_fatura_quitacao_cabe ON convenio_fatura_quitacao;
DROP FUNCTION convenio_quitacao_cabe();
DROP TRIGGER convenio_fatura_mes_terminado ON convenio_fatura;
DROP FUNCTION convenio_fatura_mes_terminado();
DROP TRIGGER convenio_versao_em_ordem ON convenio_versao;
DROP FUNCTION convenio_versao_em_ordem();

ALTER TABLE convenio_fatura_quitacao_estorno RENAME TO convenio_fatura_quitacao_estorno_arquivo_0064;
ALTER TABLE convenio_fatura_quitacao_estorno_arquivo_0064 RENAME CONSTRAINT convenio_fatura_quitacao_estorno_pkey TO convenio_fatura_quitacao_estorno_arquivo_0064_pkey;
ALTER TABLE convenio_fatura_quitacao RENAME TO convenio_fatura_quitacao_arquivo_0064;
ALTER TABLE convenio_fatura_quitacao_arquivo_0064 RENAME CONSTRAINT convenio_fatura_quitacao_pkey TO convenio_fatura_quitacao_arquivo_0064_pkey;
ALTER TABLE convenio_fatura_quitacao_arquivo_0064 RENAME CONSTRAINT convenio_fatura_quitacao_chave_key TO convenio_fatura_quitacao_arquivo_0064_chave_key;
ALTER SEQUENCE convenio_fatura_quitacao_id_seq RENAME TO convenio_fatura_quitacao_arquivo_0064_id_seq;
ALTER INDEX convenio_fatura_quitacao_fatura RENAME TO convenio_fatura_quitacao_arquivo_0064_fatura;
ALTER TABLE convenio_fatura RENAME TO convenio_fatura_arquivo_0064;
ALTER TABLE convenio_fatura_arquivo_0064 RENAME CONSTRAINT convenio_fatura_pkey TO convenio_fatura_arquivo_0064_pkey;
ALTER TABLE convenio_fatura_arquivo_0064 RENAME CONSTRAINT convenio_fatura_uma_por_mes TO convenio_fatura_arquivo_0064_uma_por_mes;
ALTER SEQUENCE convenio_fatura_id_seq RENAME TO convenio_fatura_arquivo_0064_id_seq;
ALTER TABLE convenio_pessoa_versao RENAME TO convenio_pessoa_versao_arquivo_0064;
ALTER TABLE convenio_pessoa_versao_arquivo_0064 RENAME CONSTRAINT convenio_pessoa_versao_pkey TO convenio_pessoa_versao_arquivo_0064_pkey;
ALTER SEQUENCE convenio_pessoa_versao_id_seq RENAME TO convenio_pessoa_versao_arquivo_0064_id_seq;
ALTER INDEX convenio_pessoa_versao_atual RENAME TO convenio_pessoa_versao_arquivo_0064_atual;
ALTER TABLE convenio_pessoa RENAME TO convenio_pessoa_arquivo_0064;
ALTER TABLE convenio_pessoa_arquivo_0064 RENAME CONSTRAINT convenio_pessoa_pkey TO convenio_pessoa_arquivo_0064_pkey;
ALTER SEQUENCE convenio_pessoa_id_seq RENAME TO convenio_pessoa_arquivo_0064_id_seq;
ALTER INDEX convenio_pessoa_convenio RENAME TO convenio_pessoa_arquivo_0064_convenio;
ALTER TABLE convenio_versao RENAME TO convenio_versao_arquivo_0064;
ALTER TABLE convenio_versao_arquivo_0064 RENAME CONSTRAINT convenio_versao_pkey TO convenio_versao_arquivo_0064_pkey;
ALTER TABLE convenio_versao_arquivo_0064 RENAME CONSTRAINT convenio_versao_unica TO convenio_versao_arquivo_0064_unica;
ALTER SEQUENCE convenio_versao_id_seq RENAME TO convenio_versao_arquivo_0064_id_seq;
ALTER INDEX convenio_versao_atual RENAME TO convenio_versao_arquivo_0064_atual;
ALTER TABLE convenio RENAME TO convenio_arquivo_0064;
ALTER TABLE convenio_arquivo_0064 RENAME CONSTRAINT convenio_pkey TO convenio_arquivo_0064_pkey;
ALTER SEQUENCE convenio_id_seq RENAME TO convenio_arquivo_0064_id_seq;
