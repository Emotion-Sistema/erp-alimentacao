-- 0160: "Repetir o último pedido" no totem (decisão 0066, PR T3b parte 2c; plano cerebro/frentes/totens-plano-t3b2-t2c.md,
-- item A8; decisão do responsável de 25/12/2026, item 4: "último pedido pago em qualquer ponto, sem observação").
-- O papel do totem continua sem ler conta, pedido de outra pessoa, pagamento ou Clube. Ele ganha UMA função estreita,
-- totem_conta_ultimo_pedido, que:
--   - só responde para a conexão aberta e confirmada ("Sou eu", H78) deste totem (a mesma regra das entradas, 0141, e dos
--     prêmios, 0151): sem ela, NULO (o totem errado, a conta desligada, a que ainda espera o "Sou eu" ou a sessão que acabou);
--   - acha o último pedido PAGO da conta: o do app ou do totem (loja_pedido) e a comanda fechada com a conta do Clube
--     (pedido_clube), com pagamento maior que zero que não foi estornado, e o pedido não cancelado (H230, H231);
--   - devolve só produto, nome do produto, quantidade e escolha (tamanho, adicionais, combo) de cada item enviado à cozinha:
--     sem preço, sem observação (texto livre: pode ter apartamento ou telefone), sem o prêmio do Clube, sem número da conta, do
--     pedido, data ou valores (H232, H233). No máximo 30 linhas (o carrinho do totem).
-- Só leitura; nada é gravado. Só adiciona uma função. Reversível (0160 down).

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
  -- sem exigir o pedido concluído: o pedido do app pago há pouco, ainda na cozinha, já conta).
  SELECT q.pedido_id INTO v_pedido
  FROM (
    SELECT o.pedido_id FROM loja_pedido o WHERE o.conta_id = v_conta
    UNION
    -- A comanda com a conta do Clube (mesa ou balcão) só depois de fechada: antes, ela ainda está sendo paga.
    SELECT c.pedido_id FROM pedido_clube c
    WHERE c.conta_id = v_conta AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim x WHERE x.pedido_clube_id = c.id)
      AND EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = c.pedido_id AND f.situacao = 'fechado')
  ) q
  CROSS JOIN LATERAL (
    SELECT max(g.em) AS pago_em FROM pedido_pagamento g
    WHERE g.pedido_id = q.pedido_id AND g.valor_centavos > 0
      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado IN ('estorno_pendente', 'estornado'))
  ) p
  WHERE p.pago_em IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = q.pedido_id AND f.situacao = 'cancelado')
  ORDER BY p.pago_em DESC, q.pedido_id DESC
  LIMIT 1;
  IF v_pedido IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('produtoId', l.produto_id, 'nome', l.nome, 'quantidade', l.quantidade, 'escolha', l.escolha) ORDER BY l.id)
    FROM (
      SELECT i.id, i.produto_id, pr.nome, i.escolha,
        i.quantidade - coalesce((SELECT sum(k.quantidade) FROM pedido_item_cancelamento k WHERE k.pedido_item_id = i.id), 0)::integer AS quantidade
      FROM pedido_item i
      JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada'
      JOIN produto pr ON pr.id = i.produto_id
      WHERE r.pedido_id = v_pedido AND i.removido_em IS NULL
        -- Envio por partes: a cópia que seguiu na rodada seguinte é o mesmo item (conta uma vez só, como no "pedir de novo").
        AND NOT EXISTS (SELECT 1 FROM pedido_item c WHERE c.veio_de = i.id)
        -- O prêmio do Clube não volta: a troca se escolhe de novo, com a confirmação no celular.
        AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
        -- O que foi cancelado inteiro (não foi pago) não volta.
        AND i.quantidade > coalesce((SELECT sum(k.quantidade) FROM pedido_item_cancelamento k WHERE k.pedido_item_id = i.id), 0)
      ORDER BY i.id
      LIMIT 30
    ) l
  ), '[]'::jsonb);
END $$;

-- Permissões. Nenhuma função nova para PUBLIC. Só o papel do totem executa (papeis-regras.ts: FUNCOES_DO_TOTEM); a gestão, o
-- worker e a loja, não.
REVOKE ALL ON FUNCTION totem_conta_ultimo_pedido(text) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text) TO erp_totem;
  END IF;
END $$;
