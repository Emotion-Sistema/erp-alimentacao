-- Volta da 0240: tira só a função de conferência (não tem dado). A loja volta a conferir pela loja_conta_apagar_vinculos.
SET LOCAL lock_timeout = '5s';
DROP FUNCTION loja_conta_esta_apagada(integer);
