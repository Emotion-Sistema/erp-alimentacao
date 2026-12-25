-- 0117 (volta): só sem itens do Clube gravados (os registros não se apagam, RC-17). Saem o gatilho, a tabela e as funções; o
-- código de antes da 0117 não usa nada disso.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido_clube_item) THEN
    RAISE EXCEPTION 'A 0117 não volta: já há itens do Clube gravados em pedidos online (loja_pedido_clube_item; RC-17).';
  END IF;
END $$;
DROP TRIGGER loja_pedido_grava_clube_item ON loja_pedido;
DROP FUNCTION loja_pedido_grava_clube_item();
DROP TABLE loja_pedido_clube_item;
DROP FUNCTION loja_pedido_clube_item_so_pelo_pedido();
DROP FUNCTION clube_presente_item_do_pedido(integer);
