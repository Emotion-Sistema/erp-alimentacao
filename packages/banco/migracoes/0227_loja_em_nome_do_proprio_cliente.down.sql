-- Volta da 0227 (Segurança S8e): tira exatamente os cinco gatilhos e a função, sem tocar em dado. Com a volta, a loja pública
-- volta a poder gravar o aceite, o registro, o pedido de convênio e o fim das ofertas e dos avisos de outro cliente: só para
-- desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_em_nome_do_proprio_cliente ON loja_aviso_inscricao_fim;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON clube_ofertas_inscricao_fim;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_convenio_pedido;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_evento;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_aceite;
DROP FUNCTION loja_em_nome_do_proprio_cliente();
