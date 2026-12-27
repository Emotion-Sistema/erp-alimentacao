-- 0160: "Repetir o último pedido" no totem (decisão 0066, PR T3b parte 2c; plano cerebro/frentes/totens-plano-t3b2-t2c.md,
-- item A8; decisão do responsável de 25/12/2026, item 4: "último pedido pago em qualquer ponto, sem observação"; o "qualquer
-- ponto" ficou app e totem, H230).
-- O papel do totem continua sem ler conta, pedido de outra pessoa, pagamento ou Clube. Ele ganha UMA função estreita,
-- totem_conta_ultimo_pedido, que:
--   - só responde para a conexão aberta e confirmada ("Sou eu", H78) deste totem (a mesma regra das entradas, 0141, e dos
--     prêmios, 0151): sem ela, NULO (o totem errado, a conta desligada, a que ainda espera o "Sou eu" ou a sessão que acabou);
--   - acha o último pedido PAGO que a própria pessoa fez com a conta: o do app (entrega ou retirada) ou o do totem
--     (loja_pedido). A comanda de mesa ou balcão ligada à conta do Clube NÃO conta: repetir a comanda da mesa inteira confunde
--     (H230, decisão do coordenador de 26/12/2026). Pago: pagamento maior que zero que não foi estornado, e o pedido não
--     cancelado (H231);
--   - devolve só produto, quantidade e escolha (tamanho, adicionais, combo) de cada item enviado à cozinha (o nome vem do
--     cardápio, no servidor do totem, só para o que está no cardápio):
--     sem preço, sem observação (texto livre: pode ter apartamento ou telefone), sem o prêmio do Clube, sem número da conta, do
--     pedido, data ou valores (H232, H233). No máximo 30 linhas (o carrinho do totem).
-- Só leitura; nada é gravado. Só adiciona duas funções. Reversível (0160 down).

-- Os itens que voltam de um pedido (H232): só os que foram para a cozinha; sem os tirados antes do envio; o envio por partes uma
-- vez (a cópia que seguiu na rodada seguinte); sem o prêmio do Clube; a quantidade menos a cancelada (o que foi cancelado
-- inteiro não volta). Sem preço, observação ou nome. Só para a função de baixo (nenhum papel executa).
CREATE FUNCTION totem_repetir_itens(p_pedido integer)
RETURNS TABLE (item_id integer, produto_id integer, quantidade integer, escolha jsonb)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.id, x.produto_id, x.sobra, x.escolha
  FROM (
    SELECT i.id, i.produto_id, i.escolha,
      i.quantidade - coalesce((SELECT sum(k.quantidade) FROM pedido_item_cancelamento k WHERE k.pedido_item_id = i.id), 0)::integer AS sobra
    FROM pedido_item i
    JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada'
    WHERE r.pedido_id = p_pedido AND i.removido_em IS NULL
      -- Envio por partes: a cópia que seguiu na rodada seguinte é o mesmo item (conta uma vez só, como no "pedir de novo").
      AND NOT EXISTS (SELECT 1 FROM pedido_item c WHERE c.veio_de = i.id)
      -- O prêmio do Clube não volta: a troca se escolhe de novo, com a confirmação no celular.
      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
  ) x
  -- O que foi cancelado inteiro (não foi pago) não volta.
  WHERE x.sobra > 0
$$;

CREATE FUNCTION totem_conta_ultimo_pedido(p_token_resumo text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v_pedido integer;
BEGIN
  SELECT c.conta_id INTO v_conta FROM totem_conta_conexao_do_totem(p_token_resumo) c;
  IF v_conta IS NULL THEN
    RETURN NULL;
  END IF;
  -- O último pedido pago da conta, pela hora do último pagamento que vale (o mesmo "pago" de clube_conta_tem_pedido_pago, 0137,
  -- sem exigir o pedido concluído: o pedido do app pago há pouco, ainda na cozinha, já conta; e sem a comanda do Clube). O
  -- pagamento parcial conta (H231). O pedido sem nenhum item que volte (tudo cancelado) é pulado: vale o anterior.
  SELECT o.pedido_id INTO v_pedido
  -- Só o que a pessoa pediu com a conta (app e totem); a comanda da mesa com a conta do Clube fica de fora (H230).
  FROM loja_pedido o
  CROSS JOIN LATERAL (
    SELECT max(g.em) AS pago_em FROM pedido_pagamento g
    WHERE g.pedido_id = o.pedido_id AND g.valor_centavos > 0
      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado IN ('estorno_pendente', 'estornado'))
  ) p
  WHERE o.conta_id = v_conta AND p.pago_em IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'cancelado')
    AND EXISTS (SELECT 1 FROM totem_repetir_itens(o.pedido_id))
  ORDER BY p.pago_em DESC, o.pedido_id DESC
  LIMIT 1;
  IF v_pedido IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  -- No máximo 30 linhas (o carrinho do totem). Nada de preço, observação, conta, pedido ou data.
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('produtoId', l.produto_id, 'quantidade', l.quantidade, 'escolha', l.escolha) ORDER BY l.item_id)
    FROM (SELECT * FROM totem_repetir_itens(v_pedido) ORDER BY item_id LIMIT 30) l
  ), '[]'::jsonb);
END $$;

-- Permissões. Nenhuma função nova para PUBLIC. Só o papel do totem executa (papeis-regras.ts: FUNCOES_DO_TOTEM); a gestão, o
-- worker e a loja, não.
REVOKE ALL ON FUNCTION totem_conta_ultimo_pedido(text), totem_repetir_itens(integer) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja', 'erp_totem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text), totem_repetir_itens(integer) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text) TO erp_totem;
  END IF;
END $$;
