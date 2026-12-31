-- Volta da 0223 (Segurança S8c): tira exatamente os dois gatilhos e as duas funções, sem tocar em dado. Com a volta, a loja
-- pública volta a poder encerrar ou tirar da mesa o celular de outro cliente e mudar o item dele: só para desfazer uma
-- implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER pedido_item_vem_do_proprio_celular ON pedido_item;
DROP FUNCTION loja_mesa_item_so_do_dono();
DROP TRIGGER mesa_sessao_evento_so_do_celular ON mesa_sessao_evento;
DROP FUNCTION loja_mesa_so_com_o_segredo();
