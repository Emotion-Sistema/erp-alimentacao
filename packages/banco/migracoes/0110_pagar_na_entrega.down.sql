-- Volta da 0110 (E29 parte 5, decisão 0073). RECUSADA se houver qualquer pedido para pagar na entrega, recebimento do motoboy
-- ou falta gravados, ou a chave ligada em alguma linha da configuração (RC-17: o histórico de dinheiro não se perde em
-- silêncio). Sem linhas, tira tudo o que a ida criou e volta a função da 0095 letra por letra. As permissões dos papéis somem
-- junto com as tabelas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega) OR EXISTS (SELECT 1 FROM entrega_recebimento) OR EXISTS (SELECT 1 FROM entrega_recebimento_falta)
     OR EXISTS (SELECT 1 FROM pedido_pagamento WHERE entrega_id IS NOT NULL) OR EXISTS (SELECT 1 FROM loja_online_config WHERE pagar_na_entrega)
     OR EXISTS (SELECT 1 FROM loja_na_entrega_liberacao) OR EXISTS (SELECT 1 FROM entrega_recebimento_forma_diferente)
     OR EXISTS (SELECT 1 FROM loja_na_entrega_cancelamento) THEN
    RAISE EXCEPTION 'Volta da 0110 recusada: há pedido para pagar na entrega, recebimento do motoboy, falta ou a chave ligada (RC-17). Faça o backup e trate à mão.';
  END IF;
END $$;

DROP TRIGGER loja_pedido_pontos_zero_so_na_entrega ON loja_pedido;
DROP TRIGGER entrega_prestacao_item_com_dinheiro ON entrega_prestacao_item;
DROP FUNCTION entrega_prestacao_item_com_dinheiro();
DROP TRIGGER pedido_conta_quitada_na_entrega ON pedido_conta_evento;
DROP TRIGGER pedido_pagamento_na_entrega ON pedido_pagamento;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_na_entrega;
DROP INDEX pedido_pagamento_um_por_recebimento;
ALTER TABLE pedido_pagamento DROP COLUMN entrega_id;
DROP TABLE entrega_recebimento_forma_diferente;
DROP FUNCTION entrega_recebimento_forma_diferente_confere();
DROP TABLE entrega_recebimento_falta;
DROP TRIGGER entrega_entregue_com_recebimento ON entrega_evento;
DROP TABLE entrega_recebimento;
DROP TRIGGER loja_pagamento_nao_na_entrega ON loja_pagamento;
DROP TRIGGER pedido_fim_na_entrega_quem_pediu ON pedido_fim;
DROP FUNCTION pedido_fim_na_entrega_quem_pediu();
DROP TABLE loja_na_entrega_liberacao;
DROP TABLE loja_na_entrega_cancelamento;
DROP FUNCTION loja_na_entrega_liberacao_confere();
DROP TABLE loja_pedido_na_entrega;
DROP TRIGGER loja_online_config_na_entrega_socio ON loja_online_config;
ALTER TABLE loja_online_config DROP COLUMN na_entrega_pedidos_antes;
ALTER TABLE loja_online_config DROP COLUMN na_entrega_maximo_centavos;
ALTER TABLE loja_online_config ADD CONSTRAINT loja_online_config_pagar_na_entrega_check CHECK (NOT pagar_na_entrega);

DROP FUNCTION entrega_recebimento_falta_confere();
DROP FUNCTION pedido_conta_quitada_na_entrega();
DROP FUNCTION pedido_pagamento_na_entrega();
DROP FUNCTION entrega_entregue_com_recebimento();
DROP FUNCTION entrega_recebimento_confere();
DROP FUNCTION loja_pagamento_nao_na_entrega();
DROP FUNCTION loja_pedido_na_entrega_confere();
DROP FUNCTION loja_na_entrega_suspensa(integer, text);
DROP FUNCTION loja_na_entrega_incidente(integer);
DROP FUNCTION loja_online_config_na_entrega_socio();

-- A ida do pedido online para a cozinha como era na 0095.
CREATE OR REPLACE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.subtotal_centavos, x.taxa_entrega_centavos, x.desconto_centavos, x.total_centavos, x.fatura_centavos, x.resgate_pontos, x.resgate_centavos INTO o
    FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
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
    -- Decisão 0060 (revisão, achado 3): a cobrança paga é exatamente o total do pedido menos a parte da empresa.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago'
                     AND lp.valor_centavos = o.total_centavos - o.fatura_centavos AND lp.valor_pago_centavos = lp.valor_centavos) THEN
      RAISE EXCEPTION 'A cobrança online não é o total do pedido menos a fatura da empresa: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
            AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                          AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
      RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060: o resto zero (confirmado sem provedor) só com cada item no preço do cardápio do delivery.
    IF EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                 WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND NOT loja_item_no_preco_do_cardapio(i.id)) THEN
      RAISE EXCEPTION 'O preço de um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Nos dois caminhos: o pedido online soma os itens (nada vai para a cozinha fora da conta). Com prêmio do Clube (0095):
  -- os itens vivos somam o subtotal mais a troca, a troca é exatamente os itens de prêmio vivos.
  IF o.subtotal_centavos::bigint + o.resgate_centavos IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                                             WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL)
     OR o.total_centavos IS DISTINCT FROM o.subtotal_centavos + o.taxa_entrega_centavos - o.desconto_centavos
     OR o.resgate_centavos::bigint IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id
                                                    WHERE ri.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND i.total_centavos = ri.valor_centavos)
     OR o.resgate_pontos::bigint IS DISTINCT FROM (SELECT coalesce(sum(ri.pontos), 0) FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'O total do pedido online não é a soma dos itens: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- A troca (0095): os pontos saíram no "Pagar" e não foram devolvidos; nenhum item de prêmio no desconto do convênio.
  IF o.resgate_pontos > 0 AND (NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate' AND m.pontos = -o.resgate_pontos)
                               OR EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate_desfeito')
                               OR EXISTS (SELECT 1 FROM pedido_desconto d CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.itens) = 'array' THEN d.itens ELSE '[]' END) e
                                          JOIN clube_resgate_item ri ON ri.pedido_item_id::text = e ->> 'itemId'
                                          WHERE d.pedido_id = NEW.pedido_id)) THEN
    RAISE EXCEPTION 'A troca por prêmio do Clube não confere: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- Com a fatura da empresa: ela continua conferindo com os itens do pedido.
  IF o.fatura_centavos > 0 AND NOT loja_fatura_confere_no_envio(NEW.pedido_id) THEN
    RAISE EXCEPTION 'A fatura da empresa não confere mais com os itens do pedido: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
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

-- A conferência dos pontos do Clube como era na 0094.
CREATE OR REPLACE FUNCTION loja_pedido_confere_pontos_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  esperado integer := 0;
  versao integer := NULL;
BEGIN
  IF NEW.conta_id IS NOT NULL AND clube_membro_ativo(NEW.conta_id) IS NOT NULL THEN
    SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
    IF v.id IS NOT NULL AND v.ligado AND v.pontos_por_real > 0 AND v.pontos_validade_meses IS NOT NULL THEN
      esperado := (greatest(NEW.total_centavos - NEW.fatura_centavos - NEW.taxa_entrega_centavos, 0) / 100) * v.pontos_por_real;
      IF esperado > 0 THEN
        versao := v.id;
      END IF;
    END IF;
  END IF;
  IF NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao THEN
    RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
