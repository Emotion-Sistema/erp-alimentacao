-- Volta da 0183: a loja volta a gravar qualquer evento na fila interna e qualquer aviso, e o gatilho do Pago que pede a
-- nota volta a rodar com o papel de quem grava (o caminho de busca fixo continua, como na 0083).
SET LOCAL lock_timeout = '5s';
DROP TRIGGER aviso_a_loja_confere ON aviso;
DROP FUNCTION aviso_confere_loja();
DROP TRIGGER outbox_evento_a_loja_confere ON outbox_evento;
DROP FUNCTION outbox_evento_confere_loja();
ALTER FUNCTION fiscal_pedir_nota_no_pago() SECURITY INVOKER;
