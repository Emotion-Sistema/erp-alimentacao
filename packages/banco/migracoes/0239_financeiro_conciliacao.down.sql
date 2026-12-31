-- Reverte a 0239 (só em desenvolvimento): tira a conciliação, com as regras dela, e devolve exatamente as regras de antes do
-- estorno da importação (0232), do estorno do pagamento (0202) e do estorno do aporte do sócio (0220). Com alguma conciliação
-- gravada (mesmo desfeita), a reversão é RECUSADA: apagaria o histórico do financeiro (RC-17). As tabelas ficam travadas ANTES
-- de conferir: uma conciliação gravada ao mesmo tempo faz a volta esperar e ser recusada, em vez de não ser vista e ser apagada.
-- Desiste em 5 segundos em vez de esperar (e segurar a loja) para sempre.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conciliacao, fin_conciliacao_linha, fin_conciliacao_item, fin_conciliacao_desfeita IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conciliacao) OR EXISTS (SELECT 1 FROM fin_conciliacao_linha) OR EXISTS (SELECT 1 FROM fin_conciliacao_item)
     OR EXISTS (SELECT 1 FROM fin_conciliacao_desfeita) THEN
    RAISE EXCEPTION 'A 0239 não volta: há conciliação do extrato gravada (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER fin_socio_movimento_estorno_conciliado ON fin_socio_movimento_estorno;
DROP FUNCTION fin_socio_movimento_estorno_conciliado();
DROP TRIGGER fin_conta_pagar_baixa_estorno_conciliada ON fin_conta_pagar_baixa_estorno;
DROP FUNCTION fin_conta_pagar_baixa_estorno_conciliada();

-- A regra do estorno da importação, exatamente como a 0232 deixou.
CREATE OR REPLACE FUNCTION fin_extrato_estorno_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  loja integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O extrato só é estornado em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT unidade_id INTO loja FROM public.fin_extrato_importacao WHERE id = NEW.importacao_id;
  IF loja IS NULL THEN
    RAISE EXCEPTION 'Importação não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || loja));
  RETURN NEW;
END $$;

DROP VIEW fin_conciliacao_vigente;
DROP TABLE fin_conciliacao_desfeita;
DROP FUNCTION fin_conciliacao_desfeita_regra();
DROP TABLE fin_conciliacao_item;
DROP FUNCTION fin_conciliacao_item_regra();
DROP FUNCTION fin_conciliacao_item_soma();
DROP TABLE fin_conciliacao_linha;
DROP FUNCTION fin_conciliacao_linha_regra();
DROP TABLE fin_conciliacao;
DROP FUNCTION fin_conciliacao_regra();
DROP FUNCTION fin_conciliacao_confere();
