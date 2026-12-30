-- Reverte a 0202 (só em desenvolvimento): tira as baixas, os comprovantes e os estornos das contas a pagar, com as regras
-- deles, e devolve a frase antiga da aprovação (0200). Com algum pagamento registrado, a reversão é RECUSADA: apagaria o
-- histórico do dinheiro (RC-17). As tabelas ficam travadas ANTES de conferir: um pagamento gravado ao mesmo tempo faz a volta
-- esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_conta_pagar_baixa, fin_conta_pagar_baixa_comprovante, fin_conta_pagar_baixa_estorno IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa) THEN
    RAISE EXCEPTION 'A 0202 não volta: há pagamento de conta a pagar registrado (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER fin_conta_pagar_versao_sem_pagamento ON fin_conta_pagar_versao;
DROP TRIGGER fin_conta_pagar_cancelamento_sem_pagamento ON fin_conta_pagar_cancelamento;
DROP FUNCTION fin_conta_pagar_sem_pagamento();
DROP TABLE fin_conta_pagar_baixa_estorno;
DROP FUNCTION fin_conta_pagar_baixa_estorno_regra();
DROP TABLE fin_conta_pagar_baixa_comprovante;
DROP FUNCTION fin_conta_pagar_baixa_comprovante_regra();
DROP TABLE fin_conta_pagar_baixa;
DROP FUNCTION fin_conta_pagar_baixa_regra();
DROP FUNCTION fin_conta_pagar_pode_sair_de(text);

-- A frase da 0200.
CREATE OR REPLACE FUNCTION fin_conta_pagar_aprovacao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual fin_conta_pagar_versao;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se aprova.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id ORDER BY versao DESC LIMIT 1;
  IF atual.versao IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: aprove a versão que vale agora.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fin_pode_aprovar_conta(NEW.por, conta.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios aprovam contas a pagar.' USING ERRCODE = 'check_violation';
  END IF;
  -- Quem criou a conta ou gravou QUALQUER versão dela não aprova (revisão do PR 736, L2).
  IF NEW.por = conta.criado_por OR EXISTS (SELECT 1 FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id AND por = NEW.por) THEN
    RAISE EXCEPTION 'Quem lançou ou mudou a conta não a aprova: peça a outro sócio.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
