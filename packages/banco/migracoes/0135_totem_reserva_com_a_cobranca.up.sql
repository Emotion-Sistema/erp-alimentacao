-- Totem de autoatendimento, depois do PR T2a (decisão 0066, H40 e H56; sonda (i) da 4ª revisão do PR 443): a reserva do pedido do
-- totem só fica em pé enquanto a cobrança dele espera o Pix.
--   1. Quando o papel do totem leva a própria cobrança a "falhou" (ou "expirado"), a reserva ativa daquele pedido é solta NA
--      MESMA transação, com o autor técnico do totem. Antes, um servidor do totem adulterado podia encerrar a cobrança sem
--      soltar a reserva e fazer outro "Pagar": 4 "Pagar" seguidos deixavam 4 reservas ativas. A gestão e o worker já soltam a
--      reserva ao encerrar (encerrarSemPagamento); o gatilho não mexe neles.
--   2. "No máximo 2 esperando o Pix por totem" conta também o pedido do totem com reserva ativa (não só a cobrança em
--      "criando" ou "aguardando"): no banco (o gatilho da cobrança nova) e na conta que o "Pagar" lê (totem_pedidos_na_hora).
-- Nada se apaga (RC-17): soltar a reserva é uma linha nova em estoque_reserva_fim.

-- 1. Solta a reserva junto com o fim da cobrança. Sem SECURITY DEFINER de propósito: grava como o papel do totem, e os gatilhos
--    da 0120 (totem_so_o_proprio: só o próprio pedido, só "solta", só com o autor técnico) continuam valendo.
CREATE FUNCTION totem_cobranca_encerrada_solta_reserva() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user <> 'erp_totem' THEN
    RETURN NULL;
  END IF;
  INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
  SELECT r.id, 'solta', (SELECT a.id FROM totem_autor_tecnico() a)
  FROM loja_pedido o JOIN pedido_rodada d ON d.pedido_id = o.pedido_id JOIN estoque_reserva r ON r.rodada_id = d.id
  WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem'
    AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id);
  RETURN NULL;
END $$;
CREATE TRIGGER totem_cobranca_encerrada_solta_reserva AFTER UPDATE OF estado ON loja_pagamento
  FOR EACH ROW WHEN (NEW.estado IN ('falhou', 'expirado') AND OLD.estado IS DISTINCT FROM NEW.estado)
  EXECUTE FUNCTION totem_cobranca_encerrada_solta_reserva();

-- 2. A conta dos que "esperam o Pix": a cobrança em "criando" ou "aguardando", ou o pedido com reserva ativa.
CREATE OR REPLACE FUNCTION totem_pedidos_na_hora(p_totem integer) RETURNS TABLE (abertos integer, na_hora integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) FILTER (WHERE lp.estado IN ('criando', 'aguardando')
                            OR EXISTS (SELECT 1 FROM pedido_rodada d JOIN estoque_reserva r ON r.rodada_id = d.id
                                       WHERE d.pedido_id = o.pedido_id AND r.expira_em > clock_timestamp()
                                         AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)))::int,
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
  -- Os OUTROS pedidos do totem (o desta cobrança já tem a reserva do "Pagar") que esperam o Pix ou seguram estoque.
  IF (SELECT count(*) FROM loja_pedido o
        WHERE o.totem_id = t AND o.ponto_de_venda = 'totem' AND o.id <> NEW.loja_pedido_id
          AND (EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado IN ('criando', 'aguardando'))
               OR EXISTS (SELECT 1 FROM pedido_rodada d JOIN estoque_reserva r ON r.rodada_id = d.id
                          WHERE d.pedido_id = o.pedido_id AND r.expira_em > clock_timestamp()
                            AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)))) >= 2 THEN
    RAISE EXCEPTION 'Já há 2 pedidos esperando o Pix neste totem.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION totem_cobranca_encerrada_solta_reserva() FROM PUBLIC;
