-- Volta da 0208 (Segurança S4): tira exatamente os gatilhos e as funções da ida, sem tocar em dado. Com a volta, a loja
-- pública volta a poder plantar a chave da baixa de uma rodada que não é dela (o furo da S4): só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_estoque_no_fim ON estoque_reserva_fim;
DROP TRIGGER loja_estoque_no_fim ON estoque_reserva;
DROP TRIGGER loja_estoque_no_fim ON estoque_saldo;
DROP TRIGGER loja_estoque_no_fim ON estoque_movimento_linha;
DROP TRIGGER loja_estoque_no_fim ON estoque_movimento;

DROP TRIGGER loja_estoque_na_hora ON estoque_reserva_fim;
DROP TRIGGER loja_estoque_na_hora ON estoque_reserva_linha;
DROP TRIGGER loja_estoque_na_hora ON estoque_reserva;
DROP TRIGGER loja_estoque_na_hora ON estoque_item;
DROP TRIGGER loja_estoque_na_hora ON estoque_movimento_item;
DROP TRIGGER loja_estoque_na_hora ON estoque_movimento_linha;
DROP TRIGGER loja_estoque_na_hora ON estoque_movimento;

DROP FUNCTION loja_estoque_no_fim();
DROP FUNCTION loja_estoque_na_hora();
DROP FUNCTION loja_baixa_desta_transacao(bigint);
DROP FUNCTION loja_pedido_e_da_loja(integer, boolean);
DROP FUNCTION loja_rodada_da_chave(text);
