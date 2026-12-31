-- Reverte a 0220 (só em desenvolvimento): tira o movimento dos sócios. Com algum movimento, a reversão é RECUSADA: apagaria o
-- histórico (RC-17). As tabelas ficam travadas ANTES de conferir.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_socio_movimento, fin_socio_movimento_estorno, fin_conta_pagar_baixa, fin_conta_pagar_versao, fin_conta_pagar_cancelamento IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_socio_movimento) THEN
    RAISE EXCEPTION 'A 0220 não volta: há movimento dos sócios lançado (o histórico não se apaga).';
  END IF;
END $$;
DROP TRIGGER fin_conta_pagar_baixa_sem_aporte ON fin_conta_pagar_baixa;
DROP TRIGGER fin_conta_pagar_versao_sem_aporte ON fin_conta_pagar_versao;
DROP TRIGGER fin_conta_pagar_cancelamento_sem_aporte ON fin_conta_pagar_cancelamento;
DROP FUNCTION fin_conta_pagar_sem_aporte();
DROP FUNCTION fin_conta_pagar_aviso_pelo_socio_em(bigint);
DROP TABLE fin_socio_movimento_estorno;
DROP FUNCTION fin_socio_movimento_estorno_regra();
DROP TABLE fin_socio_movimento;
DROP FUNCTION fin_socio_movimento_regra();
DROP FUNCTION fin_pode_ver_socios(integer, integer);
