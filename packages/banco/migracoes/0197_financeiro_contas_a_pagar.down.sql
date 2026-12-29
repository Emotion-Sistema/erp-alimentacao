-- Reverte a 0197 (só em desenvolvimento): tira as contas a pagar, com as regras delas. Nenhuma tabela de antes muda. Com
-- alguma conta a pagar lançada, a reversão é RECUSADA: apagaria o histórico do financeiro (RC-17), como a 0181 e a 0185.
-- Tirar as chaves estrangeiras pede a tabela usuario, a unidade, o fornecedor e o plano de contas só para si: desiste em 5
-- segundos em vez de esperar (e segurar a loja) para sempre. As tabelas ficam travadas ANTES de conferir: uma conta gravada
-- ao mesmo tempo faz a volta esperar e ser recusada, em vez de não ser vista e ser apagada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar, fin_conta_pagar_versao, fin_conta_pagar_parcela, fin_conta_pagar_cancelamento, fin_conta_pagar_anexo IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar) OR EXISTS (SELECT 1 FROM fin_conta_pagar_versao) OR EXISTS (SELECT 1 FROM fin_conta_pagar_anexo) THEN
    RAISE EXCEPTION 'A 0197 não volta: há conta a pagar lançada (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE fin_conta_pagar_anexo;
DROP FUNCTION fin_conta_pagar_anexo_regra();
DROP TABLE fin_conta_pagar_cancelamento;
DROP FUNCTION fin_conta_pagar_cancelamento_regra();
DROP TABLE fin_conta_pagar_parcela;
DROP FUNCTION fin_conta_pagar_parcela_regra();
DROP FUNCTION fin_conta_pagar_parcela_soma();
DROP TABLE fin_conta_pagar_versao;
DROP FUNCTION fin_conta_pagar_versao_regra();
DROP FUNCTION fin_conta_pagar_versao_soma();
DROP TABLE fin_conta_pagar;
DROP FUNCTION fin_conta_pagar_tem_versao();
