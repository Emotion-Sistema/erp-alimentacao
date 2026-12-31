-- Reverte a 0214 (só em desenvolvimento): tira as despesas fixas. Com alguma despesa fixa (ou conta dela), a reversão é
-- RECUSADA: apagaria o histórico (RC-17). As tabelas ficam travadas ANTES de conferir.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar, fin_conta_pagar_aprovacao, fin_compra_demora_aviso, fin_despesa_fixa, fin_despesa_fixa_versao, fin_despesa_fixa_rateio, fin_despesa_fixa_aprovacao, fin_conta_pagar_despesa_fixa, fin_despesa_fixa_falha IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_despesa_fixa) OR EXISTS (SELECT 1 FROM fin_conta_pagar WHERE origem = 'despesa_fixa') OR EXISTS (SELECT 1 FROM fin_compra_demora_aviso) THEN
    RAISE EXCEPTION 'A 0214 não volta: há despesa fixa lançada (o histórico não se apaga).';
  END IF;
END $$;
DROP FUNCTION fin_despesa_fixa_falha_resolvida_em(bigint);
DROP FUNCTION fin_compra_demora_resolvida_em(bigint);
DROP TABLE fin_compra_demora_aviso;
DROP TRIGGER fin_conta_pagar_aprovacao_do_worker ON fin_conta_pagar_aprovacao;
DROP FUNCTION fin_conta_pagar_aprovacao_do_worker();
-- O worker volta a gravar só a conta da compra (como na 0212).
CREATE OR REPLACE FUNCTION fin_conta_pagar_worker_so_compra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  origem text;
BEGIN
  IF current_user <> 'erp_worker' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar' THEN
    origem := NEW.origem;
  ELSIF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
    SELECT c.origem INTO origem FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE v.id = NEW.versao_id;
  ELSE
    SELECT c.origem INTO origem FROM fin_conta_pagar c WHERE c.id = NEW.conta_id;
  END IF;
  IF origem IS DISTINCT FROM 'compra' THEN
    RAISE EXCEPTION 'O worker só grava a conta da compra recebida.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER fin_conta_pagar_despesa_fixa_tem_ligacao ON fin_conta_pagar;
DROP FUNCTION fin_conta_pagar_despesa_fixa_tem_ligacao();
DROP TABLE fin_despesa_fixa_falha;
DROP TABLE fin_conta_pagar_despesa_fixa;
DROP FUNCTION fin_conta_pagar_despesa_fixa_regra();
DROP TABLE fin_despesa_fixa_aprovacao;
DROP FUNCTION fin_despesa_fixa_aprovacao_regra();
DROP TABLE fin_despesa_fixa_rateio;
DROP FUNCTION fin_despesa_fixa_rateio_regra();
DROP TABLE fin_despesa_fixa_versao;
DROP FUNCTION fin_despesa_fixa_rateio_soma();
DROP FUNCTION fin_despesa_fixa_versao_regra();
DROP TABLE fin_despesa_fixa;
DROP FUNCTION fin_despesa_fixa_tem_versao();
DROP FUNCTION fin_vencimento_no_mes(date, smallint);
DROP FUNCTION fin_mes_da_loja(integer);
DROP FUNCTION fin_pode_lancar_despesa_fixa(integer, integer);
ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra'));
