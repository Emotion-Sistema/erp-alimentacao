-- Volta da 0242 (Segurança S11c): tira exatamente os gatilhos e as funções, sem tocar em dado. Com a volta, o worker volta a
-- poder gravar Pago e estorno de caixa, fim de pedido, auditoria e movimento de estoque em nome de qualquer pessoa e de
-- qualquer tipo: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER worker_estoque_no_fim ON estoque_item;
DROP TRIGGER worker_estoque_no_fim ON estoque_movimento_linha;
DROP TRIGGER worker_estoque_no_fim ON estoque_saldo;
DROP FUNCTION worker_estoque_no_fim();
DROP TRIGGER estoque_item_a_regra_do_worker ON estoque_item;
DROP TRIGGER estoque_movimento_item_a_regra_do_worker ON estoque_movimento_item;
DROP TRIGGER estoque_movimento_linha_a_regra_do_worker ON estoque_movimento_linha;
DROP FUNCTION worker_estoque_na_hora();
DROP FUNCTION worker_baixa_desta_transacao(bigint);
DROP INDEX auditoria_codigo_da_loja;
DROP TRIGGER estoque_movimento_a_regra_do_worker ON estoque_movimento;
DROP FUNCTION worker_estoque_so_a_baixa();
DROP TRIGGER auditoria_a_regra_do_worker ON auditoria;
DROP FUNCTION worker_auditoria_tecnica();
DROP TRIGGER pedido_fim_a_regra_do_worker ON pedido_fim;
DROP FUNCTION worker_fim_do_pedido_tecnico();
DROP TRIGGER sorvete_sabor_a_regra_do_worker ON sorvete_sabor;
DROP TRIGGER tipo_producao_a_regra_do_worker ON tipo_producao;
DROP TRIGGER categoria_a_regra_do_worker ON categoria;
DROP TRIGGER produto_a_regra_do_worker ON produto;
DROP FUNCTION worker_so_trava();
DROP TRIGGER pedido_pagamento_estorno_a_regra_do_worker ON pedido_pagamento_estorno;
DROP FUNCTION worker_estorno_so_sem_caixa();
DROP TRIGGER pedido_pagamento_a_regra_do_worker ON pedido_pagamento;
DROP FUNCTION worker_pagamento_so_do_provedor();
DROP FUNCTION worker_autor_e_tecnico(integer);
DROP FUNCTION worker_desta_transacao(xid);
