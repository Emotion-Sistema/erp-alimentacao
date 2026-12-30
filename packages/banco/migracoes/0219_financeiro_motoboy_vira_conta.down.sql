-- Reverte a 0219 (só em desenvolvimento): tira a prestação que vira conta. Com alguma conta do motoboy (ou tentativa), a
-- reversão é RECUSADA: apagaria o histórico (RC-17). As tabelas ficam travadas ANTES de conferir.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar, fin_conta_pagar_motoboy, fin_conta_pagar_motoboy_acerto, fin_automatico_tentativa, fin_automatico_aviso, fin_motoboy_inicio IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar WHERE origem = 'motoboy') OR EXISTS (SELECT 1 FROM fin_automatico_tentativa) OR EXISTS (SELECT 1 FROM fin_automatico_aviso) THEN
    RAISE EXCEPTION 'A 0219 não volta: há conta do motoboy ou tentativa registrada (o histórico não se apaga).';
  END IF;
END $$;
-- O worker volta a gravar só a conta da compra e a da despesa fixa (como na 0214).
CREATE OR REPLACE FUNCTION fin_conta_pagar_worker_so_compra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  origem text;
  conta integer;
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
  IF origem IS NULL OR origem NOT IN ('compra', 'despesa_fixa') THEN
    RAISE EXCEPTION 'O worker só grava a conta da compra recebida e a da despesa fixa.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Na conta da despesa fixa lançada à mão, o worker não grava versão, parcela nem cancelamento (revisão do PR 771, L2).
  IF origem = 'despesa_fixa' AND TG_TABLE_NAME <> 'fin_conta_pagar' THEN
    IF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
      SELECT v.conta_id INTO conta FROM fin_conta_pagar_versao v WHERE v.id = NEW.versao_id;
    ELSE
      conta := NEW.conta_id;
    END IF;
  END IF;
  IF origem = 'despesa_fixa' AND EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa l WHERE l.conta_id = conta AND NOT l.automatica) THEN
    RAISE EXCEPTION 'O worker não mexe na conta da despesa fixa lançada à mão.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP FUNCTION fin_motoboy_demora_resolvida_em(bigint);
DROP TABLE fin_automatico_aviso;
DROP TABLE fin_automatico_tentativa;
DROP TABLE fin_conta_pagar_motoboy_acerto;
DROP FUNCTION fin_conta_pagar_motoboy_acerto_regra();
DROP TRIGGER fin_conta_pagar_motoboy_tem_ligacao ON fin_conta_pagar;
DROP FUNCTION fin_conta_pagar_motoboy_tem_ligacao();
DROP TABLE fin_conta_pagar_motoboy;
DROP FUNCTION fin_conta_pagar_motoboy_regra();
DROP TABLE fin_motoboy_inicio;
ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra', 'despesa_fixa'));
