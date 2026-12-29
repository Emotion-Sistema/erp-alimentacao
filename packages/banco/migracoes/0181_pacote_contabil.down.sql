-- Reverte a 0181 (só em desenvolvimento): tira as tabelas do pacote contábil e dos dados da empresa, com as regras delas.
-- Nenhuma tabela de antes muda. Com algum pacote ou algum dado da empresa gravado, a reversão é RECUSADA: apagaria o
-- histórico do que foi gerado e enviado ao contador (RC-17).
-- Tirar as chaves estrangeiras pede a tabela usuario e a unidade só para si, e uma venda aberta segura a linha da pessoa:
-- desiste em 5 segundos em vez de esperar (e segurar a loja) para sempre, como a 0152.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM contabil_pacote) OR EXISTS (SELECT 1 FROM empresa_cadastro) THEN
    RAISE EXCEPTION 'A 0181 não volta: há pacote contábil ou dados da empresa registrados (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE contabil_pacote_entrega;
DROP FUNCTION contabil_pacote_entrega_regra();
DROP TABLE contabil_pacote_versao;
DROP FUNCTION contabil_pacote_versao_regra();
DROP TABLE contabil_pacote;
DROP FUNCTION contabil_pacote_regra();
DROP FUNCTION contabil_mes_acabou(integer, date, timestamptz);
DROP FUNCTION contabil_dia_da_loja(integer, timestamptz);
DROP TABLE empresa_cadastro;
DROP FUNCTION empresa_cadastro_hora_do_banco();
