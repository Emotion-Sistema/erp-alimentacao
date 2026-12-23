-- Fotos dos produtos no cardápio da loja online (ideia 27 do cliente, 23/12/2026; decisão 0051, H13 revista; decisão 0022).
-- A loja mostra a MESMA foto que o site pode mostrar: a foto ATIVA de um produto que o site mostra (site_produto_publico,
-- migração 0052: produto ativo de categoria ativa), como a vitrine_foto do site. A ligação é pelo ID do produto, nunca pelo
-- endereço do site (o slug): dois nomes diferentes podem dar o mesmo slug ("Xås" e "Xas 2" viram "xas-2"), e ligar por ele
-- mostraria a foto de um produto no outro (revisão do PR 394). O id é a referência da loja (o carrinho e o pedido usam o id);
-- a foto ativa é uma só por produto (índice único produto_foto_ativa, migração 0016).
-- Só o necessário para mostrar: a versão (os 16 primeiros caracteres do sha256, a mesma do site, para o endereço mudar
-- quando a foto muda), o tamanho e o arquivo. Nada de quem enviou, quando, o id da foto ou as fotos inativas.
-- O papel da loja (erp_loja) recebe só a leitura desta visão (packages/banco/src/papeis-regras.ts, aplicado a cada
-- implantação); a tabela produto_foto passa a ser lida por ele só nas colunas id, produto_id e ativa.
-- A site_produto_publico monta o endereço de cada produto com a função site_slug (mesmo sem a loja usar o endereço), e o
-- PostgreSQL confere a permissão das FUNÇÕES de uma visão em quem consulta: a loja precisa executar a site_slug (só troca
-- letras de um texto). Como toda função que a loja alcança (revisão da 0083), ela ganha o caminho de busca fixo; o resultado
-- não muda.
-- Só adiciona uma visão e fixa o caminho de busca de uma função: reversível sem perder nada.

ALTER FUNCTION site_slug(text) SET search_path = pg_catalog, public, pg_temp;

CREATE VIEW loja_foto AS
SELECT p.id AS produto_id, left(f.sha256, 16) AS versao, f.largura, f.altura, f.conteudo
FROM site_produto_publico p
JOIN produto_foto f ON f.produto_id = p.id AND f.ativa;
