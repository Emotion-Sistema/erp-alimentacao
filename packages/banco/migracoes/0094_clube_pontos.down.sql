-- Reverte a 0094 (só em desenvolvimento e nos ensaios). Recusa se já há movimento de pontos, pedido online que gravou
-- pontos ou versão das regras com validade dos pontos (o extrato e as regras dos sócios se perderiam). Volta a função da
-- exclusão do Clube ao texto da 0090, letra por letra.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_ponto_movimento) OR EXISTS (SELECT 1 FROM loja_pedido WHERE clube_pontos > 0)
     OR EXISTS (SELECT 1 FROM clube_regras_versao WHERE pontos_validade_meses IS NOT NULL) THEN
    RAISE EXCEPTION 'Há pontos do Clube gravados (extrato, pedido ou validade nas regras): a 0094 não volta.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION loja_conta_apagar_clube(p_conta integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'O cadastro do Clube só se apaga por aqui com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  DELETE FROM clube_membro_alergia WHERE conta_id = p_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = p_conta;
  INSERT INTO clube_membro_fim (membro_id, motivo)
  SELECT m.id, 'conta_apagada' FROM clube_membro m
  WHERE m.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id);
END $$;
REVOKE ALL ON FUNCTION loja_conta_apagar_clube(integer) FROM PUBLIC;

DROP FUNCTION clube_pontos_vencer(integer);
DROP TRIGGER loja_pedido_cancelamento_tira_pontos ON loja_pedido_cancelamento;
DROP FUNCTION loja_pedido_cancelamento_tira_pontos();
DROP TRIGGER loja_pagamento_ganha_pontos ON loja_pagamento;
DROP FUNCTION loja_pagamento_ganha_pontos();
DROP TRIGGER loja_pedido_pontos_clube ON loja_pedido;
DROP FUNCTION loja_pedido_confere_pontos_clube();
DROP TABLE clube_ponto_movimento;
DROP FUNCTION clube_ponto_movimento_confere();
DROP FUNCTION clube_pontos_lotes(integer);
DROP FUNCTION clube_pontos_saldo(integer);
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_clube_pontos;
ALTER TABLE loja_pedido DROP COLUMN clube_pontos_versao_id;
ALTER TABLE loja_pedido DROP COLUMN clube_pontos;
ALTER TABLE clube_regras_versao DROP CONSTRAINT clube_regras_versao_pontos_validade;
ALTER TABLE clube_regras_versao DROP COLUMN pontos_validade_meses;
ALTER TABLE clube_regras DROP COLUMN pontos_validade_meses;
