-- Volta o esquema sem perder nada (RC-17): a apuração e a conferência dos fechamentos ficam guardadas em
-- tabelas de arquivo (só leitura), e a natureza 'alerta' continua aceita nos avisos, que não se apagam.
-- Os eventos já gerados no outbox ficam. Reaplicar a 0048 apura de novo os fechamentos.
-- Limite: reverter uma segunda vez pede renomear antes o arquivo da primeira.
DROP TRIGGER caixa_conferencia_regra ON caixa_conferencia;
DROP FUNCTION caixa_conferencia_outro();
ALTER TABLE caixa_conferencia RENAME TO caixa_conferencia_arquivo_0048;
ALTER TABLE caixa_conferencia_arquivo_0048 RENAME CONSTRAINT caixa_conferencia_pkey TO caixa_conferencia_arquivo_0048_pkey;
ALTER TABLE caixa_conferencia_arquivo_0048 DROP CONSTRAINT caixa_conferencia_sessao_id_fkey;
ALTER TABLE caixa_apuracao RENAME TO caixa_apuracao_arquivo_0048;
ALTER TABLE caixa_apuracao_arquivo_0048 RENAME CONSTRAINT caixa_apuracao_pkey TO caixa_apuracao_arquivo_0048_pkey;
ALTER TABLE caixa_apuracao_arquivo_0048 DROP CONSTRAINT caixa_apuracao_sessao_id_fkey;
ALTER TABLE caixa_config DROP COLUMN tolerancia_centavos;
