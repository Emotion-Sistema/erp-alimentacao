-- Volta da 0140: a estimativa padrão do PostgreSQL para uma função que devolve linhas.
ALTER FUNCTION situacao_de_venda(integer, text, integer, timestamptz) ROWS 1000;
