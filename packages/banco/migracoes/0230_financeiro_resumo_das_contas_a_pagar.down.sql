-- Reverte a 0230 (só em desenvolvimento): tira o resumo das contas a pagar. Com algum resumo já registrado, a reversão é
-- RECUSADA (o histórico não se apaga: RC-17). A tabela fica travada ANTES de conferir: um resumo gravado ao mesmo tempo faz a
-- volta esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar_resumo IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_resumo) THEN
    RAISE EXCEPTION 'A 0230 não volta: há resumo das contas a pagar registrado (o histórico não se apaga).';
  END IF;
END $$;
DROP FUNCTION fin_conta_pagar_resumo_resolvido_em(bigint);
DROP TABLE fin_conta_pagar_resumo;
DROP FUNCTION fin_conta_pagar_pendencias(integer, date);
