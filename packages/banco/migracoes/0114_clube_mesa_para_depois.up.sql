-- 0114: Clube E-MOTION, parte 5e (decisão 0072, H196 e H197; BAIXO da revisão depois do PR 419): o limite de unidades do
-- membro num item (pedido_item_clube_limite, gravado quando a quantidade aumenta depois de a conta sair do celular) segue o
-- item quando o atendente o deixa "para depois" no envio por partes (decisão 0034). A cópia na rodada seguinte nasce com a
-- quantidade inteira, a mesma hora e a coluna veio_de apontando o item de antes; o limite fica no de antes. A conta das
-- unidades do membro passa a olhar o item e toda a sua origem (veio_de, uma cadeia sem bifurcação: veio_de é UNIQUE), e vale
-- a menor quantidade gravada nela. Só troca uma função (mesmas permissões); nada de tabela. Reversível (0114 down devolve a
-- função da 0112 letra por letra).
CREATE OR REPLACE FUNCTION clube_mesa_quantidade_do_dono(p_item integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH RECURSIVE origem AS (
    SELECT i.id, i.veio_de, 1 AS passo FROM pedido_item i WHERE i.id = p_item
    UNION ALL
    SELECT a.id, a.veio_de, o.passo + 1 FROM origem o JOIN pedido_item a ON a.id = o.veio_de WHERE o.passo < 1000
  )
  SELECT least(i.quantidade, coalesce((SELECT min(x.quantidade) FROM pedido_item_clube_limite x WHERE x.pedido_item_id IN (SELECT o.id FROM origem o)), i.quantidade))
  FROM pedido_item i WHERE i.id = p_item
$$;
