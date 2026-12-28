-- A mesa no Pronto da TV (plano "senha para todo pedido", PR 6; S2 e D5 aprovadas pelo responsável em 26/12/2026; decisão 0077,
-- adendo H10 a H14).
--
-- "Mesa sem senha ('Mesa 12' na TV)" (S2) e "mesa e bancada só no Pronto, sem nome" (D5): o pedido de MESA (a comanda, que não tem
-- senha do dia) entra na fila da TV só quando fica pronto, pela MESMA regra das senhas (a produção, o Elevador, a rodada já
-- entregue que não segura, os 5 minutos no Pronto, sai quando a casa entrega todas as rodadas enviadas ou o pedido termina).
--
-- A função `painel_fila` ganha duas colunas: `mesa` (o código da mesa no mapa da loja) e `mesa_numero` (o número que a casa gravou;
-- nulo: vale o padrão do mapa, que mora no domínio, `MESAS_DA_LOJA`). O servidor da TV troca o código pelo número e manda à TV
-- só o número e a hora do pronto: nada de nome, itens, valores, código interno ou número de pedido. As linhas das senhas não
-- mudam (mesa e número nulos). O retorno muda de forma: a função é apagada e criada de novo (só função; nenhuma tabela de venda
-- é travada), com as mesmas permissões (só o erp_totem executa).
--
-- Custo (corrigido pela revisão do PR 665): esta versão lê o `pedido` e o `pedido_fim` inteiros (o índice pedido_mesa não é usado:
-- com 40 mil comandas encerradas, de 14 a 24 ms por chamada, e cresce com o histórico). A 0171 limita a busca às rodadas enviadas
-- nas últimas 12 horas. Só este comentário mudou depois da 0162 ter entrado na main; a função é a mesma.

DROP FUNCTION painel_fila(text);

CREATE FUNCTION painel_fila(p_token_resumo text)
RETURNS TABLE (senha integer, situacao text, pronto_em timestamptz, modo text, origem text, mesa text, mesa_numero integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_unidade integer;
  v_dia date;
  v_elevador boolean;
BEGIN
  IF p_token_resumo IS NOT NULL AND p_token_resumo ~ '^[0-9a-f]{64}$' THEN
    SELECT t.unidade_id, (now() AT TIME ZONE u.fuso_horario)::date INTO v_unidade, v_dia
    FROM painel_tv t JOIN unidade u ON u.id = t.unidade_id
    WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL;
  END IF;
  IF v_unidade IS NULL THEN
    RAISE EXCEPTION 'TV não pareada ou revogada.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O Elevador (a regra de areasDasRodadas, retiradas.ts): com uma estação da unidade, não revogada, na tela "elevador", a
  -- comida da cozinha só está pronta para o cliente quando sobe ("enviado"); o "pronto" na chapa ainda não chegou ao balcão.
  v_elevador := EXISTS (
    SELECT 1 FROM estacao e
    JOIN LATERAL (SELECT x.tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
    WHERE e.unidade_id = v_unidade AND e.revogada_em IS NULL AND t.tela = 'elevador');
  RETURN QUERY
  WITH s AS (
    SELECT s.pedido_id, s.numero, s.em, p.tipo, o.pedido_id IS NOT NULL AS online, o.ponto_de_venda, NULL::text AS mesa
    FROM pedido_senha s
    JOIN pedido p ON p.id = s.pedido_id
    LEFT JOIN loja_pedido o ON o.pedido_id = s.pedido_id
    WHERE s.unidade_id = v_unidade AND s.dia = v_dia
      AND p.tipo IN ('balcao', 'retirada')
      AND o.receber IS DISTINCT FROM 'entrega'
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)
    UNION ALL
    -- 0162 (PR 6 do plano da senha, D5): o pedido de MESA (a comanda, sem senha) da unidade da TV, aberto e com alguma rodada
    -- enviada; a "hora de entrada" é a do último envio (o pedido sem nada pendente na produção fica pronto desde ela). Só sai no
    -- Pronto (abaixo), com o código da mesa; o número que aparece é o da casa (o gravado, ou o do mapa no servidor).
    SELECT p.id, NULL::integer, x.enviada, p.tipo, false, NULL::text, p.mesa
    FROM pedido p
    CROSS JOIN LATERAL (SELECT max(ro.enviada_em) AS enviada FROM pedido_rodada ro WHERE ro.pedido_id = p.id AND ro.estado = 'enviada') x
    WHERE p.unidade_id = v_unidade AND p.tipo = 'mesa' AND p.mesa IS NOT NULL AND x.enviada IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
  ),
  -- Cada rodada enviada do pedido e se a casa já a entregou (a regra de entregasDasRodadas, retiradas.ts).
  rodada AS (
    SELECT s.pedido_id, ro.id AS rodada_id,
      EXISTS (SELECT 1 FROM pedido_rodada_entregue pe WHERE pe.rodada_id = ro.id)
      OR (EXISTS (SELECT 1 FROM producao_ticket t JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
                  WHERE t.rodada_id = ro.id
                    AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade)
          AND (EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue'
                       WHERE rt.rodada_id = ro.id AND rt.parte = 'tudo')
               OR (coalesce((SELECT m.modo FROM pedido_rodada_receber m WHERE m.rodada_id = ro.id ORDER BY m.id DESC LIMIT 1), 'junto') = 'partes'
                   AND NOT EXISTS (
                     SELECT 1 FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
                       JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
                     WHERE t.rodada_id = ro.id
                       AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
                       AND NOT EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue'
                                       WHERE rt.rodada_id = ro.id AND rt.parte = tp.area))))) AS entregue
    FROM s JOIN pedido_rodada ro ON ro.pedido_id = s.pedido_id AND ro.estado = 'enviada'
  ),
  -- Cada item da produção que ainda vale, das rodadas que a casa ainda não entregou (a rodada entregue não segura a
  -- situação), e se ele já está pronto para o cliente pelo último toque que vale (não é "desfeito" nem foi desfeito; sem
  -- toque, não está): na cafeteria, "pronto" ou "enviado"; na cozinha, "enviado", ou "pronto" quando a unidade não tem
  -- Elevador (a mesma conta de areasDasRodadas).
  item AS (
    SELECT r.pedido_id, v.em,
      coalesce(CASE WHEN tp.area = 'cozinha' THEN v.situacao = 'enviado' OR (v.situacao = 'pronto' AND NOT v_elevador)
                    ELSE v.situacao IN ('pronto', 'enviado') END, false) AS pronta
    FROM rodada r
    JOIN producao_ticket t ON t.rodada_id = r.rodada_id
    JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    JOIN producao_ticket_item i ON i.ticket_id = t.id
    JOIN pedido_item pi ON pi.id = i.pedido_item_id
    LEFT JOIN LATERAL (
      SELECT x.situacao, x.em FROM producao_item_evento x
      WHERE x.ticket_item_id = i.id AND x.situacao <> 'desfeito'
        AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id)
      ORDER BY x.id DESC LIMIT 1) v ON true
    WHERE NOT r.entregue
      AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
  ),
  fila AS (
    SELECT s.numero, s.em, s.mesa,
      CASE WHEN p.prontos THEN 'pronto' ELSE 'preparando' END AS situacao,
      CASE WHEN p.prontos THEN coalesce(p.ultimo, s.em) END AS pronto_em,
      CASE WHEN s.tipo = 'balcao' AND (NOT s.online OR s.ponto_de_venda = 'totem') THEN 'aqui' ELSE 'levar' END AS modo,
      CASE WHEN NOT s.online THEN 'balcao' WHEN s.ponto_de_venda = 'totem' THEN 'totem' ELSE 'app' END AS origem
    FROM s
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_and(i.pronta), true) AS prontos, max(i.em) AS ultimo
      FROM item i WHERE i.pedido_id = s.pedido_id) p
    WHERE NOT coalesce((SELECT bool_and(r.entregue) FROM rodada r WHERE r.pedido_id = s.pedido_id), false)
  )
  (SELECT f.numero, f.situacao, f.pronto_em, f.modo, f.origem, NULL::text, NULL::integer FROM fila f
   WHERE f.mesa IS NULL AND f.situacao = 'preparando' ORDER BY f.em, f.numero LIMIT 150)
  UNION ALL
  (SELECT f.numero, f.situacao, f.pronto_em, f.modo, f.origem, NULL::text, NULL::integer FROM fila f
   WHERE f.mesa IS NULL AND f.situacao = 'pronto' AND f.pronto_em > now() - interval '5 minutes' ORDER BY f.pronto_em DESC, f.numero DESC LIMIT 50)
  UNION ALL
  -- A mesa, SÓ no Pronto (D5): sem senha, sem modo e sem origem; o código da mesa e o número gravado pela casa (nulo: vale o do
  -- mapa). Nunca no Preparando.
  (SELECT NULL::integer, f.situacao, f.pronto_em, 'aqui'::text, NULL::text, f.mesa, mn.numero FROM fila f
   LEFT JOIN mesa_numero mn ON mn.unidade_id = v_unidade AND mn.codigo = f.mesa
   WHERE f.mesa IS NOT NULL AND f.situacao = 'pronto' AND f.pronto_em > now() - interval '5 minutes' ORDER BY f.pronto_em DESC, f.mesa DESC LIMIT 30);
END $$;

REVOKE ALL ON FUNCTION painel_fila(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION painel_fila(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION painel_fila(text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE EXECUTE ON FUNCTION painel_fila(text) FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION painel_fila(text) TO erp_totem;
  END IF;
END $$;
