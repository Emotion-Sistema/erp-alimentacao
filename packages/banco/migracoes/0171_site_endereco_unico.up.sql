-- Endereço (slug) único no cardápio do site (pendência da revisão do PR 394; decisão 0051, "Fotos no cardápio", item 1).
-- A 0052 dá a cada produto e categoria o nome de endereço site_slug(nome) e, quando dois nomes dão o mesmo, "-2", "-3"
-- pela ordem de cadastro. Mas o "-2" pode cair em cima do endereço limpo de OUTRO nome: "Xås" (segundo "xas", vira
-- "xas-2") e "Xas 2" (limpo "xas-2") ficavam com o mesmo endereço. O site acha a página, a foto, o preço, o "almoço do dia"
-- e a medição pelo endereço: um produto mostrava a foto ou o preço do outro, e uma das páginas não abria.
--
-- A correção muda SÓ quem colide: o endereço de antes é calculado igual (nenhum outro endereço muda), e quando ele se
-- repete fica com o cadastro mais antigo (o menor id, como a 0052 já fazia: "o mais antigo fica com o limpo"); o outro
-- ganha "--2" ("xas-2--2"). No máximo dois disputam um endereço (um limpo e um com número). O site_slug nunca gera "--"
-- (troca qualquer sequência de outros caracteres por UM "-"), então "xas-2--2" não bate com nenhum outro endereço. O id
-- nunca aparece no endereço (0052).
-- Os endereços que mudam nesta migração são só os de produtos e categorias que hoje colidem (consulta no PR).
--
-- Só troca a definição das duas visões internas (mesmas colunas, mesma ordem): as visões do site que leem delas (vitrine_*,
-- medição, almoço do dia) passam a ver o endereço novo sem mudar. Reversível: a volta devolve a definição da 0052.

-- As visões são lidas pelo site e pela loja (loja_foto): desiste em 5 s em vez de fazer fila atrás de uma leitura longa.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW site_categoria_publica AS
SELECT y.id, y.nome, y.descricao, y.ordem,
  CASE WHEN y.r = 1 THEN y.antes ELSE y.antes || '--' || y.r END AS slug
FROM (
  SELECT x.id, x.nome, x.descricao, x.ordem, x.antes,
    row_number() OVER (PARTITION BY x.antes ORDER BY x.id) AS r
  FROM (
    -- O endereço de antes (0052), igual.
    SELECT w.id, w.nome, w.descricao, w.ordem,
      CASE WHEN w.n = 1 THEN w.base ELSE w.base || '-' || w.n END AS antes
    FROM (
      SELECT c.id, c.nome, c.descricao, c.ordem, site_slug(c.nome) AS base,
        row_number() OVER (PARTITION BY site_slug(c.nome) ORDER BY c.id) AS n
      FROM categoria c
      WHERE c.ativo AND EXISTS (SELECT 1 FROM produto p WHERE p.categoria_id = c.id AND p.ativo)
    ) w
  ) x
) y;

CREATE OR REPLACE VIEW site_produto_publico AS
SELECT y.id, y.categoria_id, y.nome, y.descricao, y.ordem, y.preco_centavos,
  CASE WHEN y.r = 1 THEN y.antes ELSE y.antes || '--' || y.r END AS slug
FROM (
  SELECT x.id, x.categoria_id, x.nome, x.descricao, x.ordem, x.preco_centavos, x.antes,
    row_number() OVER (PARTITION BY x.antes ORDER BY x.id) AS r
  FROM (
    -- O endereço de antes (0052), igual.
    SELECT w.id, w.categoria_id, w.nome, w.descricao, w.ordem, w.preco_centavos,
      CASE WHEN w.n = 1 THEN w.base ELSE w.base || '-' || w.n END AS antes
    FROM (
      SELECT p.id, p.categoria_id, p.nome, p.descricao, p.ordem, p.preco_centavos, site_slug(p.nome) AS base,
        row_number() OVER (PARTITION BY site_slug(p.nome) ORDER BY p.id) AS n
      FROM produto p JOIN site_categoria_publica c ON c.id = p.categoria_id
      WHERE p.ativo
    ) w
  ) x
) y;
