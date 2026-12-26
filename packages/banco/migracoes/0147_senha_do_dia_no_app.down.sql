-- Volta da 0147: o gatilho volta a dar a senha só ao pedido do totem (como na 0123) e a loja deixa de ler a senha do link.
-- Nada se apaga: as senhas já dadas a pedidos do app ficam (RC-17; a tabela é só de inserção), e a gestão continua lendo.
DROP FUNCTION loja_senha_do_pedido(bytea);
DROP TRIGGER pedido_conta_evento_senha_do_dia ON pedido_conta_evento;
DROP FUNCTION pedido_conta_evento_senha_do_dia();

CREATE OR REPLACE FUNCTION loja_pagamento_senha_do_dia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_em     timestamptz;
BEGIN
  -- A linha como está agora (o gatilho é adiado): só conta se a cobrança continua paga.
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.id AND lp.estado = 'pago') THEN
    RETURN NULL;
  END IF;
  SELECT o.pedido_id INTO v_pedido FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT r.enviada_em INTO v_em FROM pedido_rodada r WHERE r.pedido_id = v_pedido AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  PERFORM pedido_senha_dar(v_pedido, v_em);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_senha_do_dia() FROM PUBLIC;
