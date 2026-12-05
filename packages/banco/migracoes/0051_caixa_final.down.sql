-- Volta o esquema sem perder nada (RC-17): as três tabelas ficam como arquivo. Limite: reverter uma segunda
-- vez pede renomear antes o arquivo da primeira. ATENÇÃO: com a volta, os estornos de quitação deixam de
-- valer no código (ficam só no arquivo): o saldo dos funcionários e o esperado das sessões abertas mudam.
DROP TRIGGER caixa_contagem_surpresa_regra ON caixa_contagem_surpresa;
DROP FUNCTION caixa_contagem_surpresa_regra();
DROP TRIGGER funcionario_quitacao_estorno_na_sessao ON funcionario_quitacao_estorno;
ALTER TABLE caixa_contagem_surpresa RENAME TO caixa_contagem_surpresa_arquivo_0051;
ALTER TABLE caixa_contagem_surpresa_arquivo_0051 RENAME CONSTRAINT caixa_contagem_surpresa_pkey TO caixa_contagem_surpresa_arquivo_0051_pkey;
ALTER TABLE caixa_contagem_surpresa_arquivo_0051 RENAME CONSTRAINT caixa_contagem_surpresa_chave_key TO caixa_contagem_surpresa_arquivo_0051_chave_key;
ALTER INDEX caixa_contagem_surpresa_sessao RENAME TO caixa_contagem_surpresa_arquivo_0051_sessao;
ALTER SEQUENCE caixa_contagem_surpresa_id_seq RENAME TO caixa_contagem_surpresa_arquivo_0051_id_seq;
ALTER TABLE caixa_fechamento_pendencia RENAME TO caixa_fechamento_pendencia_arquivo_0051;
ALTER TABLE caixa_fechamento_pendencia_arquivo_0051 RENAME CONSTRAINT caixa_fechamento_pendencia_pkey TO caixa_fechamento_pendencia_arquivo_0051_pkey;
ALTER TABLE funcionario_quitacao_estorno RENAME TO funcionario_quitacao_estorno_arquivo_0051;
ALTER TABLE funcionario_quitacao_estorno_arquivo_0051 RENAME CONSTRAINT funcionario_quitacao_estorno_pkey TO funcionario_quitacao_estorno_arquivo_0051_pkey;
