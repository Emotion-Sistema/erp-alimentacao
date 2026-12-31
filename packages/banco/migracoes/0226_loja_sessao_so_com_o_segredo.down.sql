-- Volta da 0226 (Segurança S8d): tira exatamente o gatilho e a função, sem tocar em dado. Com a volta, a loja pública volta a
-- poder encerrar a sessão de outro cliente, com a hora que quiser: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER cliente_sessao_so_encerra_com_o_segredo ON cliente_sessao;
DROP FUNCTION loja_sessao_so_com_o_segredo();
