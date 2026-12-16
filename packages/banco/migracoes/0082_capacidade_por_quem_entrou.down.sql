-- Reverte a 0082: a previsão volta a não ter como contar quem entrou (só a função; nenhum dado é apagado).
-- ANTES de rodar: volte o código (gestão, worker e loja) para a versão que não chama capacidade_por_quem_entrou. Com o
-- código novo no ar e a função apagada, a previsão de tempo dá erro (decisão 0065).
DROP FUNCTION capacidade_por_quem_entrou(integer);
