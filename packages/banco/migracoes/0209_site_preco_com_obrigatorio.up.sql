-- O preço do site (vitrine_preco, 0052) com a conta do cartão da loja online, da mesa e do totem (`precoDoCartao`,
-- cardapio-comum.ts; decisão 0021, adendo de 30/12/2026), SEM o estoque (o site não lê estoque; decisão 0040): o menor preço que
-- dá para montar com o cadastro de agora, com cada adicional uma vez.
--
-- Antes a visão somava só o tamanho mais barato. Agora, no preço da loja (o canal do site):
--   - o tamanho ativo mais barato;
--   - em cada parte ativa do combo, a opção ativa de menor acréscimo, só a que o cardápio aceita (cardapio.ts): produto ativo,
--     que não é combo nem o próprio produto, e o tamanho da opção ativo nesse produto (sem tamanho, só se o produto não tem
--     tamanho ativo);
--   - em cada grupo OBRIGATÓRIO ativo do produto (mínimo 1 ou mais), os `minimo` adicionais ativos mais baratos, cada um uma vez
--     (as telas do público só marcam cada adicional uma vez).
--   "A partir de" quando há escolha obrigatória ou quando o tamanho ou a opção do combo muda o preço. Adicional opcional não muda.
--   Sem como montar (parte do combo sem opção ou grupo obrigatório com menos adicionais ativos que o mínimo): o preço do cadastro,
--   com "a partir de" (a hipótese do cartão; o "acabou" do site diz se está à venda).
-- O site não lê estoque: o esgotado de agora é o "acabou" da vitrine_produto. Os dados para o Google (Offer) saem do mesmo preço
-- e só vão sem "a partir de" (apps/site).
--
-- Mesmas colunas e tipos: CREATE OR REPLACE mantém a permissão do erp_site (só a visão; nenhuma tabela nova para o papel). Só
-- uma visão: trava curta no catálogo, nenhuma tabela da venda travada.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW vitrine_preco AS
SELECT l.pagina, p.slug AS produto,
  CASE WHEN coalesce(k.monta, true) AND coalesce(g.monta, true)
    THEN p.preco_centavos + coalesce(t.menor, 0) + coalesce(k.extra, 0)::integer + coalesce(g.extra, 0)::integer
    ELSE p.preco_centavos END AS preco_centavos,
  CASE WHEN coalesce(k.monta, true) AND coalesce(g.monta, true)
    THEN coalesce(t.varia, false) OR coalesce(k.varia, false) OR coalesce(g.tem, false)
    ELSE coalesce(t.tem, false) OR coalesce(k.tem, false) OR coalesce(g.tem, false) END AS a_partir_de
FROM vitrine_preco_pagina l
CROSS JOIN site_produto_publico p
LEFT JOIN LATERAL (
  SELECT min(z.acrescimo_centavos) AS menor, count(DISTINCT z.acrescimo_centavos) > 1 AS varia, count(*) > 0 AS tem
  FROM produto_tamanho z WHERE z.produto_id = p.id AND z.ativo
) t ON true
LEFT JOIN LATERAL (
  SELECT sum(x.menor) AS extra, bool_or(x.varia) AS varia, bool_and(x.n > 0) AS monta, count(*) > 0 AS tem
  FROM (
    SELECT min(o.acrescimo_centavos) AS menor, count(DISTINCT o.acrescimo_centavos) > 1 AS varia, count(o.id) AS n
    FROM combo_parte cp
    LEFT JOIN combo_opcao o ON o.parte_id = cp.id AND o.ativo AND EXISTS (
      SELECT 1 FROM produto op
      WHERE op.id = o.produto_id AND op.ativo AND NOT op.combo AND op.id <> p.id
        AND CASE WHEN o.tamanho_id IS NULL
          THEN NOT EXISTS (SELECT 1 FROM produto_tamanho zt WHERE zt.produto_id = op.id AND zt.ativo)
          ELSE EXISTS (SELECT 1 FROM produto_tamanho zt WHERE zt.id = o.tamanho_id AND zt.produto_id = op.id AND zt.ativo) END)
    WHERE cp.combo_id = p.id AND cp.ativo
    GROUP BY cp.id
  ) x
) k ON true
LEFT JOIN LATERAL (
  SELECT sum(y.soma) AS extra, bool_and(y.n >= y.minimo) AS monta, count(*) > 0 AS tem
  FROM (
    SELECT ga.minimo, count(a.id) AS n,
      coalesce(sum(a.preco_centavos) FILTER (WHERE a.posicao <= ga.minimo), 0) AS soma
    FROM produto_grupo_adicional pg
    JOIN grupo_adicional ga ON ga.id = pg.grupo_id AND ga.ativo AND ga.minimo > 0
    LEFT JOIN LATERAL (
      SELECT ad.id, ad.preco_centavos, row_number() OVER (ORDER BY ad.preco_centavos, ad.ordem, ad.id) AS posicao
      FROM adicional ad WHERE ad.grupo_id = ga.id AND ad.ativo
    ) a ON true
    WHERE pg.produto_id = p.id AND pg.ativo
    GROUP BY ga.id, ga.minimo
  ) y
) g ON true
WHERE l.ligado;
