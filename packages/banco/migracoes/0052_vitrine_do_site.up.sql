-- 0052: vitrine do site (E25 parte 2; RC-07 seção 3 "vitrine só de leitura"; decisão 0040 itens 3 e 4).
-- Só adiciona. O site emotionjf.com.br lê o banco por um papel próprio, `erp_site`, que enxerga SÓ as
-- visões públicas `vitrine_*` abaixo: nome, descrição, categoria, ordem, foto, alergênicos, ingredientes
-- por nome (sem quantidade), "acabou", horários e, quando a página estiver ligada, o preço.
-- Nunca: custo, saldo, quantidade, identificador interno, funcionário ou cliente. Os produtos e as
-- categorias aparecem por um nome de endereço (slug), nunca pelo id.
--
-- O papel: quem roda a migração com poder de criar papéis (desenvolvimento, CI) cria `erp_site` sem
-- login; na homologação o papel já vem criado pelo `papeis.ts` (como superusuário, com a senha da
-- variável ERP_SENHA_SITE), e aqui só se dão as permissões. A senha nunca está no código.

-- 1. Preço no site, por página (decisão 0040 item 4). Cada mudança é uma linha nova com autor e horário
--    (RC-17: nada se altera nem se apaga); vale a última de cada página. Sem linha = desligado: o site
--    começa sem preço, como o requisito antigo, até um gerente ligar.
CREATE TABLE site_preco_mudanca (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pagina  text NOT NULL CHECK (pagina IN ('inicio', 'cardapio', 'produto')),
  ligado  boolean NOT NULL,
  por     integer NOT NULL REFERENCES usuario (id),
  em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX site_preco_mudanca_pagina ON site_preco_mudanca (pagina, id DESC);
CREATE TRIGGER site_preco_mudanca_imutavel BEFORE UPDATE OR DELETE ON site_preco_mudanca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_preco_mudanca_sem_truncate BEFORE TRUNCATE ON site_preco_mudanca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. O que só a conta do sistema sabe (fichas e estoque), calculado pelo worker a cada 15 segundos:
--    alergênicos e ingredientes da ficha e se o estoque cobre ao menos uma porção (RC-09). É uma cópia
--    calculada, refeita por cima (não é histórico: o histórico está nas fichas e no estoque).
CREATE TABLE site_vitrine_calculo (
  produto_id   integer PRIMARY KEY REFERENCES produto (id),
  sem_estoque  boolean NOT NULL,
  alergenicos  jsonb NOT NULL CHECK (jsonb_typeof(alergenicos) = 'object'),
  ingredientes jsonb NOT NULL CHECK (jsonb_typeof(ingredientes) = 'array'),
  sem_gluten   boolean NOT NULL,
  sem_lactose  boolean NOT NULL,
  calculado_em timestamptz NOT NULL
);

-- 3. Nome de endereço: "Pão de queijo" vira "pao-de-queijo".
CREATE FUNCTION site_slug(t text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(nullif(btrim(regexp_replace(
    translate(lower(t), 'áàâãäåéèêëíìîïóòôõöúùûüçñýÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ', 'aaaaaaeeeeiiiiooooouuuucnyaaaaaaeeeeiiiiooooouuuucny'),
    '[^a-z0-9]+', '-', 'g'), '-'), ''), 'item')
$$;
-- Só quem lê as visões que a usam (o site, o aplicativo e o worker; o dono do esquema já pode).
REVOKE ALL ON FUNCTION site_slug(text) FROM PUBLIC;

-- A unidade que o site mostra: a primeira cadastrada (hoje a casa tem uma loja; hipótese da E25.2).
CREATE VIEW site_unidade AS SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1;

-- 4. Internas (com id, NÃO liberadas ao site): categorias e produtos que aparecem, com o slug.
--    Categoria aparece se está ativa e tem produto ativo. Slug repetido ganha "-2", "-3" (o mais antigo fica com o limpo).
CREATE VIEW site_categoria_publica AS
SELECT x.id, x.nome, x.descricao, x.ordem,
  CASE WHEN x.n = 1 THEN x.base ELSE x.base || '-' || x.n END AS slug
FROM (
  SELECT c.id, c.nome, c.descricao, c.ordem, site_slug(c.nome) AS base,
    row_number() OVER (PARTITION BY site_slug(c.nome) ORDER BY c.id) AS n
  FROM categoria c
  WHERE c.ativo AND EXISTS (SELECT 1 FROM produto p WHERE p.categoria_id = c.id AND p.ativo)
) x;

CREATE VIEW site_produto_publico AS
SELECT x.id, x.categoria_id, x.nome, x.descricao, x.ordem, x.preco_centavos,
  CASE WHEN x.n = 1 THEN x.base ELSE x.base || '-' || x.n END AS slug
FROM (
  SELECT p.id, p.categoria_id, p.nome, p.descricao, p.ordem, p.preco_centavos, site_slug(p.nome) AS base,
    row_number() OVER (PARTITION BY site_slug(p.nome) ORDER BY p.id) AS n
  FROM produto p JOIN site_categoria_publica c ON c.id = p.categoria_id
  WHERE p.ativo
) x;

-- Situação de venda da categoria agora, na loja (regra única: situacao_de_venda, migração 0010).
-- SECURITY DEFINER: o site não lê as tabelas de horário; a função lê por ele e devolve só aberta,
-- motivo e a hora em que volta. Caminho de busca fixo (ninguém troca a função chamada).
CREATE FUNCTION site_situacao_da_categoria(p_categoria integer)
RETURNS TABLE (aberta boolean, motivo text, volta_as text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.aberta, s.motivo, to_char(s.abre_as AT TIME ZONE u.fuso_horario, 'HH24:MI')
  FROM public.site_unidade u
  CROSS JOIN LATERAL public.situacao_de_venda(u.id, 'loja', p_categoria, now()) s
  -- Só categorias públicas (ativas e com produto ativo): outro id não devolve nada.
  WHERE EXISTS (SELECT 1 FROM public.site_categoria_publica c WHERE c.id = p_categoria)
$$;
REVOKE ALL ON FUNCTION site_situacao_da_categoria(integer) FROM PUBLIC;

-- 5. Visões públicas: só elas são liberadas ao papel erp_site.

-- Fuso da casa (Juiz de Fora: America/Sao_Paulo).
CREATE VIEW vitrine_unidade AS SELECT fuso_horario AS fuso FROM site_unidade;

-- Categorias com a situação de venda agora (loja).
CREATE VIEW vitrine_categoria AS
SELECT c.slug, c.nome, c.descricao, c.ordem, h.aberta AS vendendo_agora, h.motivo AS motivo_fora, h.volta_as
FROM site_categoria_publica c
CROSS JOIN LATERAL site_situacao_da_categoria(c.id) h;

-- Produtos. "acabou" = botão "acabou" da produção (na hora) ou estoque sem nenhuma porção (cálculo do
-- worker com até 10 minutos; mais velho que isso não afirma nada). Nunca o número de porções.
CREATE VIEW vitrine_produto AS
SELECT p.slug, c.slug AS categoria, p.nome, p.descricao, p.ordem,
  f.produto_id IS NOT NULL AS tem_foto,
  left(f.sha256, 16) AS foto_versao,
  f.largura AS foto_largura,
  f.altura AS foto_altura,
  coalesce(k.alergenicos, '{"conferido": false, "contem": [], "tracos": [], "opcionais": []}'::jsonb) AS alergenicos,
  coalesce(k.ingredientes, '[]'::jsonb) AS ingredientes,
  -- Sem informação no cadastro: nulo (o site não oferece o filtro).
  NULL::boolean AS vegetariano,
  coalesce(k.sem_gluten, false) AS sem_gluten,
  coalesce(k.sem_lactose, false) AS sem_lactose,
  (EXISTS (SELECT 1 FROM produto_acabou a JOIN site_unidade u ON u.id = a.unidade_id
           WHERE a.produto_id = p.id AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim x WHERE x.acabou_id = a.id))
   OR coalesce(k.sem_estoque AND k.calculado_em > now() - interval '10 minutes', false)) AS acabou
FROM site_produto_publico p
JOIN site_categoria_publica c ON c.id = p.categoria_id
LEFT JOIN produto_foto f ON f.produto_id = p.id AND f.ativa
LEFT JOIN site_vitrine_calculo k ON k.produto_id = p.id;

-- Foto do produto (WebP já refeito pelo servidor na gravação, sem dados da câmera: migração 0016).
CREATE VIEW vitrine_foto AS
SELECT p.slug AS produto, f.conteudo, f.sha256, f.largura, f.altura
FROM site_produto_publico p JOIN produto_foto f ON f.produto_id = p.id AND f.ativa;

-- Chave de preço de cada página (decisão 0040 item 4): a última mudança vale; sem mudança, desligada.
CREATE VIEW vitrine_preco_pagina AS
SELECT x.pagina, coalesce(m.ligado, false) AS ligado
FROM (VALUES ('inicio'), ('cardapio'), ('produto')) AS x (pagina)
LEFT JOIN LATERAL (SELECT s.ligado FROM site_preco_mudanca s WHERE s.pagina = x.pagina ORDER BY s.id DESC LIMIT 1) m ON true;

-- Preço da loja, em centavos, SÓ das páginas ligadas (desligada = nenhuma linha). Com tamanhos: o menor,
-- com "a partir de" quando os tamanhos têm preços diferentes.
CREATE VIEW vitrine_preco AS
SELECT l.pagina, p.slug AS produto, p.preco_centavos + coalesce(t.menor, 0) AS preco_centavos, coalesce(t.varia, false) AS a_partir_de
FROM vitrine_preco_pagina l
CROSS JOIN site_produto_publico p
LEFT JOIN LATERAL (
  SELECT min(z.acrescimo_centavos) AS menor, count(DISTINCT z.acrescimo_centavos) > 1 AS varia
  FROM produto_tamanho z WHERE z.produto_id = p.id AND z.ativo
) t ON true
WHERE l.ligado;

-- Os 3 mais pedidos de cada turno (P1), pelas vendas enviadas à produção nos últimos 30 dias, sem os
-- cancelamentos. HIPÓTESE da E25.2: o P1 fala em "da semana"; 30 dias dão uma lista mais estável numa
-- casa nova (a confirmar com o responsável; mudar é só trocar o intervalo abaixo). Só a posição: nunca a quantidade. Turnos pela hora do envio (hipótese da E25.2, igual
-- à do site): manhã até 11h, almoço até 15h, tarde até 18h, noite depois; "fechado" = os da casa no total.
CREATE VIEW vitrine_mais_pedidos AS
WITH vendas AS (
  SELECT i.produto_id,
    i.quantidade - coalesce((SELECT sum(x.quantidade) FROM pedido_item_cancelamento x WHERE x.pedido_item_id = i.id), 0) AS q,
    (r.enviada_em AT TIME ZONE u.fuso_horario)::time AS hora
  FROM pedido_rodada r
  JOIN pedido pe ON pe.id = r.pedido_id
  JOIN site_unidade u ON u.id = pe.unidade_id
  JOIN pedido_item i ON i.rodada_id = r.id
  WHERE r.estado = 'enviada' AND r.enviada_em >= now() - interval '30 days' AND i.removido_em IS NULL
), por_turno AS (
  SELECT CASE WHEN hora < time '11:00' THEN 'manha' WHEN hora < time '15:00' THEN 'almoco'
              WHEN hora < time '18:00' THEN 'tarde' ELSE 'noite' END AS turno, produto_id, sum(q) AS q
  FROM vendas GROUP BY 1, 2
  UNION ALL
  SELECT 'fechado', produto_id, sum(q) FROM vendas GROUP BY 2
), ranking AS (
  SELECT t.turno, p.slug, row_number() OVER (PARTITION BY t.turno ORDER BY t.q DESC, p.ordem, p.id) AS posicao
  FROM por_turno t JOIN site_produto_publico p ON p.id = t.produto_id
  WHERE t.q > 0
)
SELECT turno, posicao::integer AS posicao, slug AS produto FROM ranking WHERE posicao <= 3;

-- Horário da unidade: a semana (data nula) e as datas especiais (feriado, evento: P4) de ontem a 60 dias.
CREATE VIEW vitrine_horario_unidade AS
SELECT h.dia::integer AS dia, NULL::date AS data, h.aberta,
  to_char(h.abre, 'HH24:MI') AS abre, to_char(h.ultimo_pedido, 'HH24:MI') AS ultimo_pedido, to_char(h.fecha, 'HH24:MI') AS fecha,
  NULL::text AS motivo
FROM horario_unidade h JOIN site_unidade u ON u.id = h.unidade_id
UNION ALL
SELECT extract(isodow FROM d.data)::integer, d.data, d.aberta,
  to_char(d.abre, 'HH24:MI'), to_char(d.ultimo_pedido, 'HH24:MI'), to_char(d.fecha, 'HH24:MI'), d.motivo
FROM horario_unidade_data d JOIN site_unidade u ON u.id = d.unidade_id
WHERE d.ativo AND d.data BETWEEN (now() AT TIME ZONE u.fuso_horario)::date - 1 AND (now() AT TIME ZONE u.fuso_horario)::date + 60;

-- Horário de cada categoria na loja: a semana (só os dias que não seguem a unidade) e as datas especiais.
CREATE VIEW vitrine_horario_categoria AS
SELECT c.slug AS categoria, v.dia::integer AS dia, NULL::date AS data, v.modo, to_char(v.inicio, 'HH24:MI') AS inicio, to_char(v.fim, 'HH24:MI') AS fim
FROM horario_venda v JOIN site_unidade u ON u.id = v.unidade_id JOIN site_categoria_publica c ON c.id = v.categoria_id
WHERE v.canal = 'loja' AND v.modo <> 'segue'
UNION ALL
SELECT c.slug, extract(isodow FROM d.data)::integer, d.data, d.modo, to_char(d.inicio, 'HH24:MI'), to_char(d.fim, 'HH24:MI')
FROM horario_venda_data d JOIN site_unidade u ON u.id = d.unidade_id JOIN site_categoria_publica c ON c.id = d.categoria_id
WHERE d.canal = 'loja' AND d.ativo
  AND d.data BETWEEN (now() AT TIME ZONE u.fuso_horario)::date - 1 AND (now() AT TIME ZONE u.fuso_horario)::date + 60;

-- 6. O papel do site e o que ele pode ler (só as visões vitrine_* e a função da situação).
DO $$
BEGIN
  -- Homologação: o aplicativo e o worker leem as visões com o nome de endereço (o worker grava a vitrine).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN GRANT EXECUTE ON FUNCTION site_slug(text) TO erp_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN GRANT EXECUTE ON FUNCTION site_slug(text) TO erp_worker; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      CREATE ROLE erp_site NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSE
      RAISE NOTICE 'Papel erp_site não existe e este usuário não cria papéis: rode o papeis.ts (homologação) ou crie o papel antes.';
      RETURN;
    END IF;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO erp_site', current_database());
  GRANT USAGE ON SCHEMA public TO erp_site;
  GRANT SELECT ON vitrine_unidade, vitrine_categoria, vitrine_produto, vitrine_foto, vitrine_preco_pagina, vitrine_preco,
    vitrine_mais_pedidos, vitrine_horario_unidade, vitrine_horario_categoria TO erp_site;
  GRANT EXECUTE ON FUNCTION site_situacao_da_categoria(integer), site_slug(text) TO erp_site;
  -- Limites do papel (precisa de quem gerencia papéis; na homologação o papeis.ts faz o mesmo): cada
  -- consulta do site para em 3 s e o site abre no máximo 10 conexões.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
    ALTER ROLE erp_site CONNECTION LIMIT 10;
    ALTER ROLE erp_site SET statement_timeout = '3s';
    ALTER ROLE erp_site SET idle_in_transaction_session_timeout = '10s';
  END IF;
END $$;
