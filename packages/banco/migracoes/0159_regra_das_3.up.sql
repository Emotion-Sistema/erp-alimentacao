-- Migração 0159 (era 0154, renumerada para ficar acima da 0156 da main; 0157 e 0158 estão reservadas).
-- A "regra das 3" (ideia aceita pelo responsável em 25/12/2026; decisão 0066, adendo de 26/12/2026): o produto de uma categoria
-- marcada some do app (a loja online) e do totem quando restam N porções ou menos (3 nas sobremesas); o balcão e a mesa vendem
-- até acabar. O que está à venda continua vindo do estoque e das fichas (RC-09): só o número N é configuração da categoria.
-- Só adiciona. Reversível (0159 down).

-- Espera no máximo 5 s pela vez (como a 0151): com uma venda parada na frente, quem vende ficaria esperando atrás da migração.
SET LOCAL lock_timeout = '5s';

-- Nulo: não some. Começa com 3 nas categorias que se chamam Sobremesa ou Sobremesas (a gestão muda em Cadastros, Categorias).
ALTER TABLE categoria ADD COLUMN esconder_online_com smallint CHECK (esconder_online_com BETWEEN 1 AND 99);
UPDATE categoria SET esconder_online_com = 3 WHERE nome_de_unidade(nome) ~ '^sobremesas?$';
