-- 0207: o "Cancelar pedido" do totem sabe se o banco já disse que o Pix foi pago (revisão do PR 744, L1). O papel do totem não lê
-- totem_pago_visto (migração 0167); esta função estreita responde só sim ou não, e só da cobrança do PRÓPRIO totem (achado pelo
-- resumo do token do aparelho, como totem_cobranca). Com o pago visto, o cancelar encerra "sem confirmação" (o totem mostra "Não
-- conseguimos confirmar o pagamento"), nunca "cancelado" ("nada foi cobrado"). Só adiciona uma função; nada muda nas tabelas.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION totem_cobranca_pago_visto(p_token_resumo text, p_cobranca integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM totem_pago_visto v
    JOIN loja_pagamento lp ON lp.id = v.loja_pagamento_id
    JOIN loja_pedido o ON o.id = lp.loja_pedido_id AND o.ponto_de_venda = 'totem'
    JOIN totem t ON t.id = o.totem_id AND t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
    WHERE v.loja_pagamento_id = p_cobranca)
$$;
REVOKE ALL ON FUNCTION totem_cobranca_pago_visto(text, integer) FROM PUBLIC;
