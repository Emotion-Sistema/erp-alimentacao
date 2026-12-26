-- 0140: o banco sabe que "pode vender agora" responde UMA linha (faxina, item 32).
--
-- situacao_de_venda (migração 0010) devolve sempre exatamente uma linha, mas foi criada sem dizer isso, e o PostgreSQL supõe
-- 1.000 linhas por produto. Na conferência do lançamento, do "Pagar" e da comanda ("acabou" e horário de cada produto) a conta
-- parecia enorme e ele gastava de 100 a 125 ms COMPILANDO (JIT) uma consulta que termina em 2 ms. Medido com 3.000 "acabou"
-- já encerrados (cerca de um ano): 6 produtos, 124 ms antes e 1,7 ms depois; 45 produtos, 128 ms antes e 2,6 ms depois.
--
-- Só muda a estimativa: o corpo da função, as permissões e a resposta continuam os mesmos (ALTER, sem recriar).
ALTER FUNCTION situacao_de_venda(integer, text, integer, timestamptz) ROWS 1;
