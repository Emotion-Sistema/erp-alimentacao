-- Volta da 0210: sem as duas funções (o worker volta a usar clube_presentes_dar, que ficou como era).
SET LOCAL lock_timeout = '5s';

DROP FUNCTION clube_presente_sentimos_falta_dar(integer, text);
DROP FUNCTION clube_presentes_candidatas(integer, integer, integer);
