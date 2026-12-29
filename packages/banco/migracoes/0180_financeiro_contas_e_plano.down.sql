-- Volta o esquema sem perder nada (RC-17): as contas, os saldos iniciais e o plano de contas ficam em tabelas de arquivo
-- (os gatilhos que recusam apagar continuam nelas). A primeira volta cria o arquivo (renomeia as tabelas); uma volta
-- seguinte junta nele as linhas novas (as que voltaram do arquivo na ida têm os mesmos números e não se repetem). A ida
-- depois de uma volta traz tudo de volta do arquivo (o arquivo continua).
DROP TRIGGER fin_conta_regra ON fin_conta;
DROP FUNCTION fin_conta_regra();
DROP TRIGGER fin_conta_saldo_inicial_regra ON fin_conta_saldo_inicial;
DROP FUNCTION fin_conta_saldo_inicial_regra();
DROP TRIGGER fin_categoria_regra ON fin_categoria;
DROP FUNCTION fin_categoria_regra();

DO $$
BEGIN
  IF to_regclass('fin_categoria_arquivo_0180') IS NOT NULL THEN
    INSERT INTO fin_conta_saldo_inicial_arquivo_0180 OVERRIDING SYSTEM VALUE SELECT * FROM fin_conta_saldo_inicial ON CONFLICT (id) DO NOTHING;
    INSERT INTO fin_conta_arquivo_0180 OVERRIDING SYSTEM VALUE SELECT * FROM fin_conta ON CONFLICT (id) DO NOTHING;
    INSERT INTO fin_categoria_arquivo_0180 OVERRIDING SYSTEM VALUE SELECT * FROM fin_categoria ON CONFLICT (id) DO NOTHING;
    DROP TABLE fin_conta_saldo_inicial;
    DROP TABLE fin_conta;
    DROP TABLE fin_categoria;
    RETURN;
  END IF;
  ALTER TABLE fin_conta_saldo_inicial RENAME TO fin_conta_saldo_inicial_arquivo_0180;
  ALTER TABLE fin_conta_saldo_inicial_arquivo_0180 RENAME CONSTRAINT fin_conta_saldo_inicial_pkey TO fin_conta_saldo_inicial_arquivo_0180_pkey;
  ALTER TABLE fin_conta_saldo_inicial_arquivo_0180 DROP CONSTRAINT fin_conta_saldo_inicial_conta_id_fkey;
  ALTER TABLE fin_conta_saldo_inicial_arquivo_0180 DROP CONSTRAINT fin_conta_saldo_inicial_por_fkey;
  ALTER SEQUENCE fin_conta_saldo_inicial_id_seq RENAME TO fin_conta_saldo_inicial_arquivo_0180_id_seq;
  ALTER INDEX fin_conta_saldo_inicial_conta RENAME TO fin_conta_saldo_inicial_arquivo_0180_conta;

  ALTER TABLE fin_conta RENAME TO fin_conta_arquivo_0180;
  ALTER TABLE fin_conta_arquivo_0180 RENAME CONSTRAINT fin_conta_pkey TO fin_conta_arquivo_0180_pkey;
  ALTER TABLE fin_conta_arquivo_0180 DROP CONSTRAINT fin_conta_unidade_id_fkey;
  ALTER TABLE fin_conta_arquivo_0180 DROP CONSTRAINT fin_conta_criado_por_fkey;
  ALTER TABLE fin_conta_arquivo_0180 DROP CONSTRAINT fin_conta_atualizado_por_fkey;
  ALTER SEQUENCE fin_conta_id_seq RENAME TO fin_conta_arquivo_0180_id_seq;
  ALTER INDEX fin_conta_nome RENAME TO fin_conta_arquivo_0180_nome;
  ALTER INDEX fin_conta_um_cofre RENAME TO fin_conta_arquivo_0180_um_cofre;

  ALTER TABLE fin_categoria RENAME TO fin_categoria_arquivo_0180;
  ALTER TABLE fin_categoria_arquivo_0180 RENAME CONSTRAINT fin_categoria_pkey TO fin_categoria_arquivo_0180_pkey;
  ALTER TABLE fin_categoria_arquivo_0180 RENAME CONSTRAINT fin_categoria_chave_key TO fin_categoria_arquivo_0180_chave_key;
  ALTER TABLE fin_categoria_arquivo_0180 DROP CONSTRAINT fin_categoria_pai_id_fkey;
  ALTER TABLE fin_categoria_arquivo_0180 DROP CONSTRAINT fin_categoria_criado_por_fkey;
  ALTER TABLE fin_categoria_arquivo_0180 DROP CONSTRAINT fin_categoria_atualizado_por_fkey;
  ALTER SEQUENCE fin_categoria_id_seq RENAME TO fin_categoria_arquivo_0180_id_seq;
  ALTER INDEX fin_categoria_nome RENAME TO fin_categoria_arquivo_0180_nome;
  ALTER INDEX fin_categoria_pai RENAME TO fin_categoria_arquivo_0180_pai;
END $$;
