-- Volta da 0149: sem a lista. Nenhum dado se perde: ela é só o resumo de pedido e pedido_fim.
SET LOCAL lock_timeout = '5s'; -- como na ida: não segura as vendas esperando a vez
DROP TRIGGER pedido_terminou ON pedido_fim;
DROP TRIGGER pedido_abriu ON pedido;
DROP TABLE pedido_aberto;
DROP FUNCTION pedido_aberto_confere();
DROP FUNCTION pedido_terminou();
DROP FUNCTION pedido_abriu();
