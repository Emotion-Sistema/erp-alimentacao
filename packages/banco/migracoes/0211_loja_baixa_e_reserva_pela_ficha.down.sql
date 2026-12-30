-- Volta da 0211 (Segurança S5): tira exatamente os gatilhos e as funções da ida, sem tocar em dado. Com a volta, a loja pública
-- volta a poder reservar e baixar fora da ficha técnica do próprio pedido online (L1 e L2 da S4): só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_so_o_proprio_baixa_pela_ficha ON pedido_rodada;
DROP TRIGGER loja_reserva_pela_ficha ON estoque_reserva;

DROP FUNCTION loja_so_o_proprio_baixa_pela_ficha();
DROP FUNCTION loja_reserva_pela_ficha();
DROP FUNCTION loja_consumo_por_item(integer);
DROP FUNCTION loja_consumo_da_rodada(integer);
DROP FUNCTION loja_ficha_completa(integer, integer, integer[]);
