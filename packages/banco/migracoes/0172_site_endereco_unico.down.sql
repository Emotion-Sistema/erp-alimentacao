-- Reverte a 0172 (só em desenvolvimento): as duas visões voltam à definição da 0052 (os endereços que colidiam voltam a
-- colidir). Nada se apaga.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW site_categoria_publica AS
SELECT x.id, x.nome, x.descricao, x.ordem,
  CASE WHEN x.n = 1 THEN x.base ELSE x.base || '-' || x.n END AS slug
FROM (
  SELECT c.id, c.nome, c.descricao, c.ordem, site_slug(c.nome) AS base,
    row_number() OVER (PARTITION BY site_slug(c.nome) ORDER BY c.id) AS n
  FROM categoria c
  WHERE c.ativo AND EXISTS (SELECT 1 FROM produto p WHERE p.categoria_id = c.id AND p.ativo)
) x;

CREATE OR REPLACE VIEW site_produto_publico AS
SELECT x.id, x.categoria_id, x.nome, x.descricao, x.ordem, x.preco_centavos,
  CASE WHEN x.n = 1 THEN x.base ELSE x.base || '-' || x.n END AS slug
FROM (
  SELECT p.id, p.categoria_id, p.nome, p.descricao, p.ordem, p.preco_centavos, site_slug(p.nome) AS base,
    row_number() OVER (PARTITION BY site_slug(p.nome) ORDER BY p.id) AS n
  FROM produto p JOIN site_categoria_publica c ON c.id = p.categoria_id
  WHERE p.ativo
) x;
