-- Reverte a 0083: apaga o gatilho do cancelado pela loja e volta a função da 0077 (nenhum dado muda).
-- ATENÇÃO: reabre o furo da fatura do convênio (a loja cancelando pedido enviado). Só com a loja online fora do ar.
DROP TRIGGER pedido_fim_cancelado_pela_loja ON pedido_fim;
DROP FUNCTION pedido_fim_cancelado_pela_loja();

CREATE OR REPLACE FUNCTION pedido_fim_da_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja')
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só encerra pedido da loja online.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
