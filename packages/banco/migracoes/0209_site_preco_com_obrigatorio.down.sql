-- Reverte a 0209: o preço do site volta a somar só o tamanho mais barato (a visão da 0052). Mesmas colunas: a permissão do
-- erp_site fica.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW vitrine_preco AS
SELECT l.pagina, p.slug AS produto, p.preco_centavos + coalesce(t.menor, 0) AS preco_centavos, coalesce(t.varia, false) AS a_partir_de
FROM vitrine_preco_pagina l
CROSS JOIN site_produto_publico p
LEFT JOIN LATERAL (
  SELECT min(z.acrescimo_centavos) AS menor, count(DISTINCT z.acrescimo_centavos) > 1 AS varia
  FROM produto_tamanho z WHERE z.produto_id = p.id AND z.ativo
) t ON true
WHERE l.ligado;
