-- Reverte a 0232 (só em desenvolvimento): tira a importação do extrato, com as regras dela. Nenhuma tabela de antes muda. Com
-- algum modelo de colunas, importação ou linha gravada, a reversão é RECUSADA: apagaria o histórico do financeiro (RC-17). As
-- tabelas ficam travadas ANTES de conferir: uma importação gravada ao mesmo tempo faz a volta esperar e ser recusada, em vez
-- de não ser vista e ser apagada. Desiste em 5 segundos em vez de esperar (e segurar a loja) para sempre.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_extrato_modelo, fin_extrato_importacao, fin_extrato_estorno, fin_extrato_linha IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_extrato_modelo) OR EXISTS (SELECT 1 FROM fin_extrato_importacao) OR EXISTS (SELECT 1 FROM fin_extrato_linha)
     OR EXISTS (SELECT 1 FROM fin_extrato_estorno) THEN
    RAISE EXCEPTION 'A 0232 não volta: há extrato importado ou modelo de colunas cadastrado (o histórico não se apaga).';
  END IF;
END $$;

DROP VIEW fin_extrato_linha_valida;
DROP TABLE fin_extrato_linha;
DROP FUNCTION fin_extrato_linha_regra();
DROP FUNCTION fin_extrato_linha_soma();
DROP FUNCTION fin_extrato_chave(text, date, bigint, text, integer);
DROP TABLE fin_extrato_estorno;
DROP FUNCTION fin_extrato_estorno_regra();
DROP TABLE fin_extrato_importacao;
DROP FUNCTION fin_extrato_importacao_regra();
DROP FUNCTION fin_extrato_importacao_soma();
DROP TABLE fin_extrato_modelo;
