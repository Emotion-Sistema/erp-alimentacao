-- Reverte a 0132 (só em desenvolvimento). Com algum pedido online gravado DEPOIS dela (com o resumo do corpo), algum pedido
-- do totem ou uma conferência pedida em aberto, a reversão é RECUSADA (o histórico não se apaga, RC-17). Os pedidos de antes, que a ida
-- passou ao resumo, ficam com o resumo: ele não volta a ser texto (o "Pagar" repetido deles não acha mais o pedido).
DO $$
BEGIN
  -- Os pedidos do totem (0120) não têm o resumo do corpo, mas a chave deles também só está como resumo: contam também.
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE corpo_resumo IS NOT NULL OR ponto_de_venda = 'totem')
     OR EXISTS (SELECT 1 FROM loja_pagamento WHERE conferir_pedido_em IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0132 não volta: há pedido online gravado com ela (o resumo do corpo), pedido do totem ou conferência pedida em aberto.';
  END IF;
END $$;

-- O carrinho do Clube volta a procurar a chave em texto (como na 0100).
CREATE OR REPLACE FUNCTION clube_carrinho_guardar(p_conta integer, p_chave text, p_itens jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_conta IS NULL OR p_chave IS NULL OR p_chave !~ '^[A-Za-z0-9_-]{8,100}$' OR p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array'
     OR jsonb_array_length(p_itens) > 30 THEN
    RAISE EXCEPTION 'Carrinho do Clube em formato inválido: nada é guardado.' USING ERRCODE = 'check_violation';
  END IF;
  -- A mesma trava do "Pagar" para esta chave (revisão do PR 401, item 6): um "Pagar" em andamento com a chave termina antes
  -- (e o carrinho fica como estava), ou este guardar termina antes do "Pagar" gravar o pedido. Depois, uma volta por conta
  -- (dois aparelhos ao mesmo tempo não passam juntos do teto). O "Pagar" não pega a trava da conta: sem espera cruzada.
  PERFORM pg_advisory_xact_lock(hashtext('loja_pedido:' || p_chave));
  PERFORM pg_advisory_xact_lock(hashtext('clube_carrinho:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  -- O carrinho que já virou pedido (o "Pagar" gravou o pedido com esta chave) fica como estava.
  IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = p_chave) THEN
    RETURN false;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('produtoId', (x.e ->> 'produtoId')::integer, 'quantidade', (x.e ->> 'quantidade')::integer) ORDER BY x.n)
    INTO v
  FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS x(e, n)
  WHERE jsonb_typeof(x.e) = 'object'
    AND jsonb_typeof(x.e -> 'produtoId') = 'number' AND (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$'
    AND jsonb_typeof(x.e -> 'quantidade') = 'number' AND (x.e ->> 'quantidade') ~ '^[1-9][0-9]?$'
    AND EXISTS (SELECT 1 FROM produto p WHERE p.id = (x.e ->> 'produtoId')::integer);
  IF v IS NULL THEN
    RETURN false;
  END IF;
  -- O carrinho "fantasma" (revisão do PR 401, item 1): depois de um "Pagar", a loja continua com os mesmos itens numa chave
  -- nova. Um carrinho NOVO com exatamente os mesmos produtos e quantidades do último pedido da conta feito nas últimas 2
  -- horas (qualquer situação: pago, esperando o pagamento ou não pago, porque esse já aparece como "chegou ao Pagar") não é
  -- guardado. Compara a soma por produto, sem os prêmios do Clube (que não vão no carrinho guardado).
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT jsonb_object_agg(t.k, t.q) FROM (SELECT x.e ->> 'produtoId' AS k, sum((x.e ->> 'quantidade')::integer) AS q
                                                  FROM jsonb_array_elements(v) AS x(e) GROUP BY 1) t)
       = (SELECT (SELECT jsonb_object_agg(t.k, t.q) FROM (
                    SELECT i.produto_id::text AS k, sum(i.quantidade) AS q
                    FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id
                    WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL
                      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
                    GROUP BY 1) t)
          FROM loja_pedido o
          WHERE o.conta_id = p_conta AND o.criado_em > clock_timestamp() - interval '2 hours'
          ORDER BY o.id DESC LIMIT 1) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT count(*) FROM clube_carrinho c WHERE c.conta_id = p_conta) >= clube_carrinhos_por_conta() THEN
    RETURN false;
  END IF;
  INSERT INTO clube_carrinho AS c (conta_id, chave, itens) VALUES (p_conta, p_chave, v)
  ON CONFLICT (conta_id, chave) DO UPDATE SET itens = EXCLUDED.itens, mudou_em = clock_timestamp()
    WHERE c.itens IS DISTINCT FROM EXCLUDED.itens;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) FROM PUBLIC;

ALTER TABLE loja_pedido DROP COLUMN corpo_resumo;
DROP FUNCTION loja_chave_resumo(text);
DROP TRIGGER loja_pagamento_a_loja_nao_confirma ON loja_pagamento;
DROP FUNCTION loja_pagamento_so_o_provedor_confirma();
DROP INDEX loja_pagamento_conferir_pedido;
ALTER TABLE loja_pagamento DROP COLUMN conferir_pedido_em;
