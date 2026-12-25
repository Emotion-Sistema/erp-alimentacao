-- 0117: o item do presente de desconto do Clube na nota fiscal (decisão 0048, H10 revista em 25/12/2026 com a resposta do
-- contador ao responsável: "O desconto do Clube e o prêmio trocado por pontos aparecem na nota fiscal como desconto no item?
-- Sim!"). A nota é montada pelo worker (papel erp_worker), que não lê nada dos presentes (migração 0107: clube_presente_uso
-- fica fora do worker). Para o desconto do presente ir na nota NO ITEM em que o banco o pôs, esta função devolve só o item e
-- o desconto do uso do pedido (nada da conta, do presente nem de quem usou). Só leitura; nenhuma tabela muda.
-- Reversível (0117 down: a função sai; o código de antes não a usa).
CREATE FUNCTION clube_presente_item_do_pedido(p_pedido integer) RETURNS TABLE (pedido_item_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.pedido_item_id, u.desconto_centavos
  FROM clube_presente_uso u JOIN loja_pedido o ON o.id = u.loja_pedido_id
  WHERE o.pedido_id = p_pedido
  ORDER BY u.id
$$;
REVOKE ALL ON FUNCTION clube_presente_item_do_pedido(integer) FROM PUBLIC;
COMMENT ON FUNCTION clube_presente_item_do_pedido(integer) IS 'Nota fiscal (0048, H10): o item e o desconto do presente do Clube no pedido online, para o desconto ir no item.';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION clube_presente_item_do_pedido(integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION clube_presente_item_do_pedido(integer) TO erp_worker;
  END IF;
END $$;
