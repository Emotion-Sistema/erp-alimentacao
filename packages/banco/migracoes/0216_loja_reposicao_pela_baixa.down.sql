-- Volta da 0216: tira exatamente os gatilhos e as funções (nada se apaga das tabelas).
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_estoque_no_fim_reposicao ON estoque_movimento_linha;
DROP TRIGGER loja_reposicao_estado_confere ON estoque_reposicao_estado;
DROP TRIGGER loja_reposicao_evento_confere ON estoque_reposicao_evento;
DROP FUNCTION loja_baixa_avaliou_reposicao();
DROP FUNCTION loja_reposicao_estado_confere();
DROP FUNCTION loja_reposicao_evento_confere();
DROP FUNCTION loja_reposicao_da_baixa(integer, text, bigint);
DROP FUNCTION loja_reposicao_gravidade(text);
DROP FUNCTION loja_reposicao_da_conta(integer, text, bigint, boolean);
