-- Reverte a 0231 (só em desenvolvimento): tira o prazo de pagamento do fornecedor e os avisos da compra sem prazo e sem valor.
-- Com algum prazo cadastrado ou algum aviso registrado, a reversão é RECUSADA (apagaria o que foi combinado e o histórico:
-- RC-17). As tabelas ficam travadas ANTES de conferir: um prazo ou um aviso gravado ao mesmo tempo faz a volta esperar e ser
-- recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fornecedor, fin_compra_sem_prazo_aviso, fin_compra_sem_valor_aviso IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fornecedor WHERE prazo_pagamento_dias IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0231 não volta: há fornecedor com prazo de pagamento cadastrado (o combinado não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM fin_compra_sem_prazo_aviso) OR EXISTS (SELECT 1 FROM fin_compra_sem_valor_aviso) THEN
    RAISE EXCEPTION 'A 0231 não volta: há aviso de compra sem prazo ou sem valor registrado (o histórico não se apaga).';
  END IF;
END $$;
DROP FUNCTION fin_compra_sem_valor_resolvido_em(bigint);
DROP FUNCTION fin_compra_sem_prazo_resolvido_em(bigint);
DROP TABLE fin_compra_sem_valor_aviso;
DROP TABLE fin_compra_sem_prazo_aviso;
ALTER TABLE fornecedor DROP COLUMN prazo_pagamento_dias;
