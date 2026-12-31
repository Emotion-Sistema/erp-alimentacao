-- Reverte a 0212 (só em desenvolvimento): tira a compra que vira conta a pagar. Com alguma conta de compra (ou vencimento
-- informado numa entrada), a reversão é RECUSADA: apagaria o histórico (RC-17). As tabelas ficam travadas ANTES de conferir.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar, fin_conta_pagar_compra, fin_conta_pagar_compra_acerto, estoque_entrada_vencimento, estoque_entrada_item_informado, fin_compra_tentativa, fin_compra_falha_aviso IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_compra) OR EXISTS (SELECT 1 FROM estoque_entrada_vencimento) OR EXISTS (SELECT 1 FROM estoque_entrada_item_informado)
     OR EXISTS (SELECT 1 FROM fin_compra_tentativa) OR EXISTS (SELECT 1 FROM fin_conta_pagar WHERE origem <> 'manual') THEN
    RAISE EXCEPTION 'A 0212 não volta: há conta de compra ou vencimento informado numa entrada (o histórico não se apaga).';
  END IF;
END $$;
DROP FUNCTION fin_compra_incompleta_resolvida_em(bigint);
DROP TRIGGER fin_conta_pagar_worker_so_compra ON fin_conta_pagar;
DROP TRIGGER fin_conta_pagar_versao_worker_so_compra ON fin_conta_pagar_versao;
DROP TRIGGER fin_conta_pagar_parcela_worker_so_compra ON fin_conta_pagar_parcela;
DROP TRIGGER fin_conta_pagar_cancelamento_worker_so_compra ON fin_conta_pagar_cancelamento;
DROP FUNCTION fin_conta_pagar_worker_so_compra();
DROP TABLE fin_compra_falha_aviso;
DROP TABLE fin_compra_tentativa;
DROP TABLE estoque_entrada_item_informado;
DROP TABLE fin_conta_pagar_compra_acerto;
DROP FUNCTION fin_conta_pagar_compra_acerto_regra();
DROP TRIGGER fin_conta_pagar_compra_tem_entrada ON fin_conta_pagar;
DROP FUNCTION fin_conta_pagar_compra_tem_entrada();
DROP TABLE fin_conta_pagar_compra;
DROP FUNCTION fin_conta_pagar_compra_regra();
DROP TABLE estoque_entrada_vencimento;
DROP FUNCTION estoque_entrada_vencimento_regra();
DROP TABLE fin_compra_inicio;
ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual'));
