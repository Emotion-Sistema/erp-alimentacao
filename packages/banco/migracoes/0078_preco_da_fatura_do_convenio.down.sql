-- Reverte a 0078 (só em desenvolvimento): a fatura da empresa e o resto zero voltam a confiar no preço que a loja grava
-- no item (o risco da 0059). Com algum pedido online de convênio ou fatura da empresa lançada pela loja online, a
-- reversão é RECUSADA: essas faturas foram aceitas sob a conferência do preço, e um banco com dinheiro de convênio não
-- volta para a regra mais fraca (decisão 0060).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE convenio_id IS NOT NULL OR fatura_centavos > 0) OR EXISTS (SELECT 1 FROM pedido_pagamento WHERE loja_pedido_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0078 não volta: há pedido online com convênio ou fatura da empresa gravado (conferido pelo preço do cardápio).';
  END IF;
END $$;

-- A conferência da fatura e o gatilho (a) como estavam na 0077 (sem o preço do cardápio).
CREATE OR REPLACE FUNCTION loja_fatura_online_confere(p_pedido integer, p_loja_pedido integer, p_convenio integer, p_pessoa integer, p_valor integer)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE d record;
DECLARE v record;
DECLARE n record;
DECLARE elegivel bigint;
DECLARE unidades bigint;
DECLARE desconto bigint;
DECLARE hoje date;
DECLARE ini date;
DECLARE usado_c bigint;
DECLARE usado_v bigint;
BEGIN
  SELECT * INTO o FROM loja_pedido x WHERE x.id = p_loja_pedido AND x.pedido_id = p_pedido;
  IF NOT FOUND OR o.fatura_centavos <= 0 OR o.fatura_centavos IS DISTINCT FROM p_valor OR o.fatura_centavos > o.total_centavos
     OR o.convenio_id IS DISTINCT FROM p_convenio OR o.convenio_pessoa_id IS DISTINCT FROM p_pessoa OR o.conta_id IS NULL
     OR o.desconto_tipo IS DISTINCT FROM 'convenio' THEN
    RETURN false;
  END IF;
  -- A pessoa ativa neste convênio e a conta com o vínculo aprovado, sem fim.
  IF NOT EXISTS (SELECT 1 FROM convenio_pessoa cp
                   JOIN LATERAL (SELECT a.ativa FROM convenio_pessoa_versao a WHERE a.pessoa_id = cp.id ORDER BY a.id DESC LIMIT 1) a ON a.ativa
                   WHERE cp.id = p_pessoa AND cp.convenio_id = p_convenio)
     OR NOT EXISTS (SELECT 1 FROM cliente_convenio_pedido cv JOIN cliente_convenio_decisao dc ON dc.pedido_id = cv.id AND dc.aprovado
                      WHERE cv.conta_id = o.conta_id AND cv.convenio_id = p_convenio AND cv.pessoa_id = p_pessoa
                        AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim fm WHERE fm.pedido_id = cv.id)) THEN
    RETURN false;
  END IF;
  -- O desconto de convênio que vale no pedido (o último), da versão atual do acordo.
  SELECT * INTO d FROM pedido_desconto x WHERE x.pedido_id = p_pedido ORDER BY x.id DESC LIMIT 1;
  IF NOT FOUND OR d.tipo <> 'convenio' OR d.convenio_pessoa_id IS DISTINCT FROM p_pessoa THEN
    RETURN false;
  END IF;
  SELECT * INTO v FROM convenio_versao x WHERE x.id = d.convenio_versao_id;
  IF v.convenio_id <> p_convenio OR v.quem_paga <> 'empresa' OR v.limite_tipo IS NULL OR NOT ('delivery' = ANY (v.canais))
     OR v.versao <> (SELECT max(y.versao) FROM convenio_versao y WHERE y.convenio_id = p_convenio)
     OR d.porcento IS DISTINCT FROM v.desconto_porcento OR d.valor_centavos IS DISTINCT FROM v.desconto_valor_centavos THEN
    RETURN false;
  END IF;
  -- As unidades: itens reais do pedido, das categorias do acordo, cada um no máximo a quantidade dele.
  SELECT count(*) FILTER (WHERE i.id IS NULL OR i.unitario_centavos IS NULL OR q.q < 1 OR q.q > i.quantidade
                            OR (v.categorias IS NOT NULL AND NOT (pr.categoria_id = ANY (v.categorias)))) AS ruins,
         coalesce(sum(q.q), 0) AS unidades, coalesce(sum(q.q * i.unitario_centavos), 0) AS elegivel
    INTO n
    FROM (SELECT (e ->> 'itemId')::int AS item, sum((e ->> 'quantidade')::int) AS q FROM jsonb_array_elements(d.itens) e GROUP BY 1) q
    LEFT JOIN pedido_item i ON i.id = q.item AND i.removido_em IS NULL
      AND i.rodada_id IN (SELECT r.id FROM pedido_rodada r WHERE r.pedido_id = p_pedido)
    LEFT JOIN produto pr ON pr.id = i.produto_id;
  unidades := n.unidades;
  elegivel := n.elegivel;
  IF n.ruins > 0 OR unidades < 1 OR unidades > v.unidades_online THEN
    RETURN false;
  END IF;
  desconto := CASE v.desconto_tipo WHEN 'porcento' THEN least(elegivel, floor((elegivel * v.desconto_porcento + 50) / 100.0)::bigint)
                                   ELSE least(elegivel, v.desconto_valor_centavos) END;
  IF desconto <= 0 OR o.desconto_centavos <> desconto OR d.convenio_valor_centavos <> elegivel - desconto OR p_valor <> elegivel - desconto THEN
    RETURN false;
  END IF;
  -- O dia do convênio é o de hoje na loja; o limite do período cabe (sob a trava da pessoa: o caixa e o "Pagar" usam a mesma).
  hoje := (SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date FROM convenio c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = p_convenio);
  IF d.convenio_dia IS DISTINCT FROM hoje THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('convenio_pessoa:' || p_pessoa));
  ini := CASE v.limite_periodo WHEN 'dia' THEN hoje ELSE date_trunc('month', hoje)::date END;
  WITH ult AS (
    SELECT DISTINCT ON (x.pedido_id) x.pedido_id, x.tipo, x.convenio_pessoa_id, x.convenio_valor_centavos, x.convenio_dia
    FROM pedido_desconto x
    WHERE x.pedido_id IN (SELECT y.pedido_id FROM pedido_desconto y WHERE y.convenio_pessoa_id = p_pessoa AND y.convenio_dia BETWEEN ini AND hoje)
    ORDER BY x.pedido_id, x.id DESC
  )
  SELECT count(*), coalesce(sum(u.convenio_valor_centavos), 0) INTO usado_c, usado_v FROM ult u
  WHERE u.tipo = 'convenio' AND u.convenio_pessoa_id = p_pessoa AND u.convenio_dia BETWEEN ini AND hoje AND u.pedido_id <> p_pedido
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = u.pedido_id AND f.situacao = 'cancelado');
  IF (v.limite_tipo = 'valor' AND usado_v + (elegivel - desconto) > v.limite_valor)
     OR (v.limite_tipo = 'quantidade' AND usado_c + 1 > v.limite_valor) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.total_centavos, x.fatura_centavos INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT y.id, y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) THEN
    -- A cobrança online paga E o Pago online gravado (o do provedor, sem estorno), do valor pago.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id
                     WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago' AND lp.id_pagamento IS NOT NULL AND p.valor_centavos = lp.valor_pago_centavos
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
      RAISE EXCEPTION 'Pedido online só vai para a cozinha com o pagamento online confirmado pelo provedor.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
             AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                           AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
    RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
  END IF;
  -- E a baixa da rodada (RC-01): todo item com o consumo gravado, e o movimento de estoque quando a ficha baixa algo.
  IF EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.removido_em IS NULL
               AND NOT EXISTS (SELECT 1 FROM pedido_item_consumo c WHERE c.pedido_item_id = i.id))
     OR (r.movimento_id IS NULL AND EXISTS (SELECT 1 FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
                                             WHERE i.rodada_id = r.id AND c.sem_baixa IS NULL AND c.quantidade > 0)) THEN
    RAISE EXCEPTION 'Pedido online só vai para a cozinha com a baixa do estoque da rodada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER pedido_item_do_pedido_online ON pedido_item;
DROP FUNCTION pedido_item_do_pedido_online();
DROP FUNCTION loja_fatura_confere_no_envio(integer);
DROP FUNCTION loja_item_no_preco_do_cardapio(integer);
DROP FUNCTION loja_preco_do_item(integer, jsonb);
