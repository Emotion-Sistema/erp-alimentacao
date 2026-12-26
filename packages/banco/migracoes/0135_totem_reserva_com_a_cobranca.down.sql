-- Reverte a 0135 (só em desenvolvimento): tira o gatilho e volta as duas contas da 0120 (só a cobrança esperando o Pix).
-- Não apaga nada: as reservas soltas pelo gatilho ficam soltas.
DROP TRIGGER totem_cobranca_encerrada_solta_reserva ON loja_pagamento;
DROP FUNCTION totem_cobranca_encerrada_solta_reserva();
CREATE OR REPLACE FUNCTION totem_pedidos_na_hora(p_totem integer) RETURNS TABLE (abertos integer, na_hora integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) FILTER (WHERE lp.estado IN ('criando', 'aguardando'))::int,
         count(*) FILTER (WHERE lp.estado NOT IN ('falhou', 'expirado'))::int
  FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
  WHERE o.totem_id = p_totem AND o.ponto_de_venda = 'totem' AND o.criado_em > now() - interval '1 hour'
$$;
CREATE OR REPLACE FUNCTION totem_cobrancas_abertas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t integer;
BEGIN
  SELECT o.totem_id INTO t FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem';
  IF t IS NULL THEN
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A cobrança do totem só é gravada em READ COMMITTED (a conta dos que esperam o Pix tem de ver os outros).' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_pedido:' || t));
  IF (SELECT count(*) FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        WHERE o.totem_id = t AND o.ponto_de_venda = 'totem' AND lp.estado IN ('criando', 'aguardando')) >= 2 THEN
    RAISE EXCEPTION 'Já há 2 pedidos esperando o Pix neste totem.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
