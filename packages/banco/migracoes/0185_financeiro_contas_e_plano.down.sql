-- Reverte a 0185 (só em desenvolvimento): tira as contas, o saldo inicial e o plano de contas, com as regras deles. Nenhuma
-- tabela de antes muda. Com alguma conta, algum saldo inicial ou alguma categoria criada ou mudada por uma pessoa, a
-- reversão é RECUSADA: apagaria o histórico do financeiro (RC-17). O plano inicial que a migração gravou, sem mudança, sai.
-- Tirar as chaves estrangeiras pede a tabela usuario e a unidade só para si, e uma venda aberta segura a linha da pessoa:
-- desiste em 5 segundos em vez de esperar (e segurar a loja) para sempre, como a 0152 e a 0181.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta) OR EXISTS (SELECT 1 FROM fin_conta_saldo_inicial)
     OR EXISTS (SELECT 1 FROM fin_categoria WHERE criado_por IS NOT NULL OR atualizado_por IS NOT NULL OR atualizado_em <> criado_em) THEN
    RAISE EXCEPTION 'A 0185 não volta: há conta, saldo inicial ou categoria do plano registrados por alguém (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE fin_conta_saldo_inicial;
DROP FUNCTION fin_conta_saldo_inicial_regra();
DROP TABLE fin_conta;
DROP FUNCTION fin_conta_regra();
DROP TABLE fin_categoria;
DROP FUNCTION fin_categoria_regra();
