-- Volta o esquema sem perder nada (RC-17): envelopes e recontagens ficam em tabelas de arquivo.
-- Limite: reverter uma segunda vez pede renomear antes o arquivo da primeira.
DROP TRIGGER caixa_envelope_recontagem_regra ON caixa_envelope_recontagem;
DROP FUNCTION caixa_envelope_recontagem_regra();
ALTER TABLE caixa_envelope_recontagem RENAME TO caixa_envelope_recontagem_arquivo_0049;
ALTER TABLE caixa_envelope_recontagem_arquivo_0049 RENAME CONSTRAINT caixa_envelope_recontagem_pkey TO caixa_envelope_recontagem_arquivo_0049_pkey;
ALTER TABLE caixa_envelope_recontagem_arquivo_0049 DROP CONSTRAINT caixa_envelope_recontagem_envelope_id_fkey;
ALTER TABLE caixa_envelope RENAME TO caixa_envelope_arquivo_0049;
ALTER TABLE caixa_envelope_arquivo_0049 RENAME CONSTRAINT caixa_envelope_pkey TO caixa_envelope_arquivo_0049_pkey;
ALTER TABLE caixa_envelope_arquivo_0049 RENAME CONSTRAINT caixa_envelope_movimento_id_key TO caixa_envelope_arquivo_0049_movimento_id_key;
ALTER INDEX caixa_envelope_numero RENAME TO caixa_envelope_arquivo_0049_numero;
ALTER INDEX caixa_envelope_fechamento RENAME TO caixa_envelope_arquivo_0049_fechamento;
ALTER SEQUENCE caixa_envelope_id_seq RENAME TO caixa_envelope_arquivo_0049_id_seq;
-- A faixa maior da apuração fica (apurações com esperado negativo continuam válidas).
