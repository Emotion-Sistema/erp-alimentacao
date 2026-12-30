-- Volta da 0215 (Segurança S7a): tira exatamente os gatilhos e as funções, sem tocar em dado. Com a volta, a loja pública volta a
-- poder encerrar a cobrança e o pedido de outro cliente (o limite L3 da S4): só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_pedido_fim_sem_cobranca_aberta ON pedido_fim;
DROP FUNCTION loja_fim_sem_cobranca_aberta();
DROP TRIGGER loja_pedido_link_so_para_o_proprio ON loja_pedido_link;
DROP FUNCTION loja_link_so_do_proprio();
DROP TRIGGER loja_pagamento_so_do_proprio_link ON loja_pagamento;
DROP FUNCTION loja_cobranca_so_do_proprio_link();
