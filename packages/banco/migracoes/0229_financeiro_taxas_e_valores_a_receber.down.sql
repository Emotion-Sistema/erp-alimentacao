-- Reverte a 0229 (só em desenvolvimento): tira as taxas do cartão e os valores a receber. Com alguma taxa cadastrada, algum
-- valor a receber ou previsto, ou uma tentativa ou um aviso deles, a reversão é RECUSADA: apagaria o histórico (RC-17). As
-- tabelas ficam travadas ANTES de conferir: uma taxa ou um valor a receber gravado ao mesmo tempo faz a volta esperar e ser
-- recusada, em vez de ser apagado.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_taxa, fin_taxa_versao, fin_recebivel, fin_recebivel_previsto, fin_recebivel_inicio, fin_automatico_tentativa, fin_automatico_aviso IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_taxa) OR EXISTS (SELECT 1 FROM fin_taxa_versao) OR EXISTS (SELECT 1 FROM fin_recebivel) OR EXISTS (SELECT 1 FROM fin_recebivel_previsto)
     OR EXISTS (SELECT 1 FROM fin_automatico_tentativa WHERE origem = 'recebivel') OR EXISTS (SELECT 1 FROM fin_automatico_aviso WHERE origem = 'recebivel') THEN
    RAISE EXCEPTION 'A 0229 não volta: há taxa cadastrada, valor a receber, ou tentativa ou aviso dele (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION fin_recebivel_aviso_resolvido_em(bigint);
-- As listas voltam a ser exatamente as da 0224.
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_demora;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_demora CHECK (tipo <> 'demora' OR origem IN ('motoboy_conta', 'sem_caixa_dia'));
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_origem_check;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia'));
ALTER TABLE fin_automatico_tentativa DROP CONSTRAINT fin_automatico_tentativa_origem_check;
ALTER TABLE fin_automatico_tentativa ADD CONSTRAINT fin_automatico_tentativa_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia'));
DROP FUNCTION fin_recebivel_pendentes(bigint);
DROP TABLE fin_recebivel_inicio;

DROP TRIGGER fin_recebivel_com_previsto ON fin_recebivel;
DROP FUNCTION fin_recebivel_com_previsto();
DROP TABLE fin_recebivel_previsto;
DROP FUNCTION fin_recebivel_previsto_regra();
DROP FUNCTION fin_recebivel_calculo(bigint);
DROP TABLE fin_recebivel;
DROP FUNCTION fin_recebivel_regra();
DROP VIEW fin_recebivel_fato;

DROP FUNCTION fin_taxa_centavos(bigint, integer);
DROP FUNCTION fin_taxa_do_dia(integer, text, text, text, date);
DROP TRIGGER fin_taxa_com_versao ON fin_taxa;
DROP FUNCTION fin_taxa_com_versao();
DROP TABLE fin_taxa_versao;
DROP FUNCTION fin_taxa_versao_regra();
DROP FUNCTION fin_taxa_travar(integer, text, text);
DROP TABLE fin_taxa;
