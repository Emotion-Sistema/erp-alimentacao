-- Reverte a 0200 (só em desenvolvimento): tira as aprovações das contas a pagar. Com alguma aprovação gravada, a reversão é
-- RECUSADA: apagaria o histórico de quem aprovou (RC-17), como a 0197. As tabelas ficam travadas ANTES de conferir: uma
-- aprovação gravada ao mesmo tempo faz a volta esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar_aprovacao IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao) THEN
    RAISE EXCEPTION 'A 0200 não volta: há conta a pagar aprovada (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE fin_conta_pagar_aprovacao;
DROP FUNCTION fin_conta_pagar_aprovacao_regra();
DROP FUNCTION fin_pode_aprovar_conta(integer, integer);
DROP INDEX fin_conta_pagar_parcela_boleto;
