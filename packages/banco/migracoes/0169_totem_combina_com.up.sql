-- "Combina com" do totem com dados reais (A4; decisão 0066, H31 e o adendo de 26/12/2026 sobre sobremesa).
--
-- Não existe cadastro de sugestões: a regra automática usa os itens mais pedidos JUNTO com cada produto nos últimos 30 dias,
-- na unidade do totem. O papel do totem NÃO lê pedidos para isso: esta função estreita (SECURITY DEFINER) recebe o resumo do
-- token do aparelho (como as outras funções do totem), acha a unidade dele e devolve SÓ pares de ids (o produto, a sugestão e a
-- posição na lista dele, até 10 por produto). Nada de contagem, data, valor, pessoa ou pedido.
--
-- "Pedido junto": itens de rodadas que foram para a cozinha (estado 'enviada'), não tirados, do mesmo pedido, aberto nos últimos
-- 30 dias; pedido cancelado não conta. Empate: o id menor primeiro (resultado estável).
--
-- Custo: pelos índices que já existem (pedido_unidade_aberto, pedido_rodada_numero, pedido_item_rodada): lê os pedidos da unidade
-- em 30 dias, as rodadas e os itens deles e junta os pares dentro de cada pedido. O servidor do totem guarda o resultado por
-- 10 minutos (apps/totem/servidor/rotas-combina.ts): no máximo uma leitura a cada 10 minutos por servidor do totem.
-- O que está à venda agora (RC-09), o horário, "vende no totem" e "nunca sobremesa" ficam no domínio (totem-combina.ts).

CREATE FUNCTION totem_combina_com(p_token_resumo text) RETURNS TABLE (produto_id integer, sugestao_id integer, posicao integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH itens AS (
    SELECT DISTINCT r.pedido_id, i.produto_id
    FROM totem t
    JOIN pedido p ON p.unidade_id = t.unidade_id AND p.aberto_em > now() - interval '30 days'
    JOIN pedido_rodada r ON r.pedido_id = p.id AND r.estado = 'enviada'
    JOIN pedido_item i ON i.rodada_id = r.id AND i.removido_em IS NULL
    WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id AND f.situacao = 'cancelado')
  ), pares AS (
    SELECT a.produto_id, b.produto_id AS sugestao_id, count(*) AS juntos
    FROM itens a JOIN itens b ON b.pedido_id = a.pedido_id AND b.produto_id <> a.produto_id
    GROUP BY a.produto_id, b.produto_id
  ), ordem AS (
    SELECT x.produto_id, x.sugestao_id, row_number() OVER (PARTITION BY x.produto_id ORDER BY x.juntos DESC, x.sugestao_id)::integer AS posicao
    FROM pares x
  )
  SELECT o.produto_id, o.sugestao_id, o.posicao FROM ordem o WHERE o.posicao <= 10 ORDER BY o.produto_id, o.posicao
$$;
REVOKE ALL ON FUNCTION totem_combina_com(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION totem_combina_com(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION totem_combina_com(text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_combina_com(text) TO erp_totem;
  END IF;
END $$;
