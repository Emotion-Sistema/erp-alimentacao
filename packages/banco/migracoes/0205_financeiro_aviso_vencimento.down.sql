-- Reverte a 0205 (só em desenvolvimento): tira a marca dos avisos de vencimento das contas a pagar. Com algum aviso já
-- registrado, a reversão é RECUSADA (o histórico não se apaga: RC-17). A tabela fica travada ANTES de conferir: um aviso
-- gravado ao mesmo tempo faz a volta esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar_aviso IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_aviso) THEN
    RAISE EXCEPTION 'A 0205 não volta: há aviso de vencimento de conta a pagar registrado (o histórico não se apaga).';
  END IF;
END $$;
DROP FUNCTION fin_conta_pagar_aviso_resolvido_em(bigint);
DROP TABLE fin_conta_pagar_aviso;
