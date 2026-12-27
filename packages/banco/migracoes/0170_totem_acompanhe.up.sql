-- 0170: o QR do "Acompanhe" na tela final do totem (ideia 28, plano da senha para todos, PR 8; decisão 0076, adendo do totem,
-- H1 a H7). O link nasce como na gestão (linkDoAcompanhe, 0158): o servidor sorteia o sal, tira o segredo com a chave do cofre
-- (ERP_CHAVE_ACOMPANHE, que o totem passa a ter) e o banco guarda só o sal e o resumo. O papel do totem continua sem ler
-- pedido_acompanhe, pedido_senha ou pedido: ele ganha UMA função estreita, totem_acompanhe_link, que só responde para a cobrança
-- PAGA do próprio totem (pelo resumo do token do aparelho, como totem_cobranca, 0120) e só enquanto o link vale (a mesma regra,
-- pedido_acompanhe_vale, D8). Sem o sal de outro pedido, a chave sozinha não abre link nenhum (H1).
-- Só adiciona uma função. Reversível (0170 down).

-- Duas chamadas: a primeira (p_sal nulo) devolve o pedido e, se o link já nasceu, o sal e o resumo; sem link ainda, o servidor
-- tira o segredo do pedido e de um sal novo e chama de novo com o sal e o resumo, e o banco grava (a primeira vez vence; dois
-- ao mesmo tempo ficam com o mesmo, a chave é o pedido). O banco não confere o segredo (não tem a chave, H2).
CREATE FUNCTION totem_acompanhe_link(p_token_resumo text, p_cobranca integer, p_sal bytea, p_resumo bytea)
RETURNS TABLE (pedido_id integer, sal bytea, resumo bytea)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_pedido integer;
BEGIN
  -- Só a cobrança PAGA do PRÓPRIO totem (o token do aparelho; totem pareado e não revogado).
  SELECT o.pedido_id INTO v_pedido
  FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
  JOIN totem t ON t.id = o.totem_id AND t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
  WHERE lp.id = p_cobranca AND o.ponto_de_venda = 'totem' AND lp.estado = 'pago';
  IF v_pedido IS NULL OR NOT pedido_acompanhe_vale(v_pedido, now()) THEN
    RETURN;
  END IF;
  IF p_sal IS NOT NULL OR p_resumo IS NOT NULL THEN
    IF p_sal IS NULL OR p_resumo IS NULL OR length(p_sal) <> 16 OR length(p_resumo) <> 32 THEN
      RAISE EXCEPTION 'O link do Acompanhe precisa de um sal de 16 bytes e um resumo de 32.' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES (v_pedido, p_sal, p_resumo) ON CONFLICT (pedido_id) DO NOTHING;
  END IF;
  RETURN QUERY SELECT v_pedido, a.sal, a.resumo FROM (SELECT 1) x LEFT JOIN pedido_acompanhe a ON a.pedido_id = v_pedido;
END $$;

-- Permissões. Nenhuma função nova para PUBLIC. Só o papel do totem executa (papeis-regras.ts: FUNCOES_DO_TOTEM); a gestão, o
-- worker e a loja, não (a gestão dá o link pelo caminho dela, linkDoAcompanhe).
REVOKE ALL ON FUNCTION totem_acompanhe_link(text, integer, bytea, bytea) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION totem_acompanhe_link(text, integer, bytea, bytea) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_acompanhe_link(text, integer, bytea, bytea) TO erp_totem;
  END IF;
END $$;
