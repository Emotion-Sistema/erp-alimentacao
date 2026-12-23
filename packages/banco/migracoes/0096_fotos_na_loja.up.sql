-- Fotos dos produtos no cardápio da loja online (ideia 27 do cliente, 23/12/2026; decisão 0051, H13 revista; decisão 0022).
-- A loja mostra a MESMA foto que o site pode mostrar: a regra fica numa visão só, a vitrine_foto do site (migração 0052:
-- foto ATIVA de produto ativo de categoria ativa). Esta visão não repete a regra: só lê a vitrine_foto e troca o endereço
-- do site (o slug) pelo id do produto, que é a referência da loja (o carrinho e o pedido usam o id).
-- Só o necessário para mostrar: a versão (os 16 primeiros caracteres do sha256, a mesma do site, para o endereço mudar
-- quando a foto muda), o tamanho e o arquivo. Nada de quem enviou, quando, o id da foto ou as fotos inativas.
-- O papel da loja (erp_loja) recebe só a leitura desta visão (packages/banco/src/papeis-regras.ts, aplicado a cada
-- implantação); a tabela produto_foto passa a ser lida por ele só nas colunas id, produto_id e ativa.
-- A visão do site monta o endereço do produto com a função site_slug, e o PostgreSQL confere a permissão das FUNÇÕES de
-- uma visão em quem consulta: a loja passa a executar a site_slug (só troca letras de um texto). Como toda função que a
-- loja alcança (revisão da 0083), ela ganha o caminho de busca fixo; o resultado não muda.
-- Só adiciona uma visão e fixa o caminho de busca de uma função: reversível sem perder nada.

ALTER FUNCTION site_slug(text) SET search_path = pg_catalog, public, pg_temp;

CREATE VIEW loja_foto AS
SELECT p.id AS produto_id, left(v.sha256, 16) AS versao, v.largura, v.altura, v.conteudo
FROM vitrine_foto v
JOIN site_produto_publico p ON p.slug = v.produto;
