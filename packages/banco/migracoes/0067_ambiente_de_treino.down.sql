-- Reversão da 0067 (só desenvolvimento). Tira a marca e o registro do treino; reverta junto o código que os usa
-- (packages/dominio/src/treino.ts e a tela /treino). Num banco de treino, o que foi marcado se perde (zere o treino).
DROP TABLE IF EXISTS treino_registro;
DROP TABLE IF EXISTS treino_ambiente;
DROP FUNCTION IF EXISTS treino_so_em_banco_de_treino();
