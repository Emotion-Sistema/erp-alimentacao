-- A loja pública não marca a conta paga sozinha (recomendação de segurança pendente desde a 0132; regra do projeto: "só o
-- caixa, o Programador ou o provedor marcam Pago").
--
-- O furo: a "conta paga" de um pedido é o último evento dele em pedido_conta_evento ser 'quitada' (o caixa tira o pedido da
-- lista "a receber", a mesa fecha, o Clube dá os pontos da comanda, a nota fiscal é pedida, o pedido pode ser concluído).
-- Desde a 0077 o papel da loja (erp_loja) podia INSERIR nessa tabela sem nenhuma conferência, para o "resto zero" do
-- convênio (a empresa paga tudo, sem provedor). Com o processo da loja comprometido, ele gravava 'quitada' em QUALQUER
-- pedido (balcão, mesa, totem, o próprio pedido online esperando o Pix) e 'reaberta' em pedido já pago (os pontos do
-- Clube saíam e o caixa voltava a cobrar). A 0132 fechou o "pago" da cobrança online (loja_pagamento); este era o que
-- faltava.
--
-- Agora:
--   1. o erp_loja só LÊ pedido_conta_evento (a mesa e a página do pedido conferem se a conta está paga);
--   2. a única conta paga que a loja grava é a do resto zero, pela função estreita loja_conta_quitada_na_fatura (SECURITY
--      DEFINER, só do erp_loja, só em READ COMMITTED), que confere no banco: pedido online (não do totem) da unidade da loja,
--      com o convênio dessa unidade, sem cobrança online e sem pagar na
--      entrega, a fatura da empresa do valor inteiro sem estorno (e nada além dela pago), a rodada já enviada (com a baixa,
--      conferida pelo gatilho da 0078), sem fim e sem nenhuma conta paga ou reaberta antes. O autor é o sistema da loja
--      (loja_autor_tecnico) e o valor é o total do pedido online: nada vem de quem chama, além do número do pedido;
--   3. o pago com dinheiro continua só do caixa (erp_app) e o pago online só do provedor (worker ou aviso assinado na gestão),
--      como antes: eles não executam a função nova.
-- Sem trava em tabela usada pela venda (só permissões e uma função nova).

CREATE FUNCTION loja_conta_quitada_na_fatura(p_pedido integer) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  v_id bigint;
BEGIN
  -- Só em READ COMMITTED (revisão do PR 691, B1; como a 0079 e a 0080): em REPEATABLE READ ou SERIALIZABLE, a conferência
  -- depois da trava leria a foto do começo da transação (sem a conta paga, o cancelamento ou o estorno que outra transação
  -- gravou e confirmou enquanto esta esperava), e a loja comprometida gravaria duas contas pagas ou a conta paga de um pedido
  -- cancelado.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A loja pública só marca a conta paga do resto zero em READ COMMITTED.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O pedido travado (no "Pagar" ele nasceu nesta mesma transação; a trava não espera ninguém). Em READ COMMITTED, cada
  -- consulta seguinte já vê o que a outra chamada gravou antes de soltar a trava (a segunda é recusada pela conta paga).
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  SELECT x.id, x.total_centavos, x.fatura_centavos, x.ponto_de_venda, p.unidade_id, p.canal INTO o
    FROM loja_pedido x JOIN pedido p ON p.id = x.pedido_id WHERE x.pedido_id = p_pedido;
  -- A unidade (revisão do PR 691, L3): o pedido é da unidade da loja online (site_unidade, a mesma do "Pagar") e o convênio
  -- da fatura é dessa unidade (o acordo é por unidade, decisão 0047).
  IF NOT FOUND OR o.ponto_de_venda IS DISTINCT FROM 'online' OR o.canal IS DISTINCT FROM 'delivery'
     OR o.unidade_id IS DISTINCT FROM (SELECT s.id FROM site_unidade s)
     OR o.fatura_centavos <= 0 OR o.fatura_centavos <> o.total_centavos
     OR EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
     OR EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
     OR NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN convenio c ON c.id = p.convenio_id
                    WHERE p.loja_pedido_id = o.id AND p.pedido_id = p_pedido AND p.forma = 'fatura_empresa' AND c.unidade_id = o.unidade_id
                      AND p.valor_centavos = o.total_centavos AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))
     OR (SELECT coalesce(sum(p.valor_centavos), 0) FROM pedido_pagamento p WHERE p.pedido_id = p_pedido
           AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) <> o.total_centavos
     OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p_pedido AND r.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p_pedido)
     OR EXISTS (SELECT 1 FROM pedido_conta_evento e WHERE e.pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'A loja pública só marca a conta paga do pedido online pago inteiro na fatura da empresa (o convênio), uma vez: o resto é do caixa e do provedor.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por)
  VALUES (p_pedido, 'quitada', o.total_centavos, (SELECT t.id FROM loja_autor_tecnico() t))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION loja_conta_quitada_na_fatura(integer) FROM PUBLIC;

-- Permissões (as mesmas do papeis-regras.ts, que o papeis.ts aplica a cada implantação): a função só para a loja; a loja só lê
-- a conta. A gestão e o worker continuam gravando a conta paga direto (caixa e provedor), sem a função.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_quitada_na_fatura(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_quitada_na_fatura(integer) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    -- Até aqui a loja lia e inseria (TABELAS_DA_LOJA.inserir); agora só lê (TABELAS_DA_LOJA.ler). A leitura fica como estava.
    REVOKE INSERT ON pedido_conta_evento FROM erp_loja;
    GRANT EXECUTE ON FUNCTION loja_conta_quitada_na_fatura(integer) TO erp_loja;
  END IF;
END $$;
