-- Volta da 0221 (Segurança S8a): tira exatamente o gatilho e a função, sem tocar em dado. Com a volta, a loja pública volta a
-- poder marcar "para outra pessoa" no item do pedido de outro cliente: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER pedido_item_para_quem_so_do_proprio ON pedido_item_para_quem;
DROP FUNCTION loja_para_quem_so_do_proprio();
