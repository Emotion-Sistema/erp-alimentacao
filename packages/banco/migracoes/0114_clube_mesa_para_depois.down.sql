-- 0114 (volta): a conta das unidades do membro volta a olhar só o próprio item (a função da 0112, letra por letra).
CREATE OR REPLACE FUNCTION clube_mesa_quantidade_do_dono(p_item integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(i.quantidade, coalesce((SELECT min(x.quantidade) FROM pedido_item_clube_limite x WHERE x.pedido_item_id = i.id), i.quantidade))
  FROM pedido_item i WHERE i.id = p_item
$$;
