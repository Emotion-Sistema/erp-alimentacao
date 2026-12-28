-- 0171: os três leves do revisor na mesa do Pronto da TV (PR 665; migração 0162; decisão 0077, adendo da 0171, H15 e H16).
--
-- L1 (custo): a `painel_fila` roda a cada 5 s por TV. Na 0162, a busca da mesa lia o `pedido` e o `pedido_fim` inteiros (com 40 mil
-- comandas fictícias encerradas e 5 abertas, de 14 a 24 ms por chamada, e crescendo com o histórico). Agora a comanda entra só se
-- tem alguma rodada enviada nas últimas 12 horas, achada antes, numa lista, pelo índice que já existe (pedido_rodada_enviada_em,
-- 0056); o pedido e o pedido_fim, só pela chave. Uma rodada que fica pronta mais de 12 horas depois do envio não leva a mesa à
-- TV (não acontece num dia de loja; a senha também só vale no dia).
-- L2 (H15): a rodada nova (com item da produção) com a anterior pronta e não entregue: a mesa sai da TV até a nova ficar pronta.
-- É a regra das senhas e já era assim: a função não muda por ela (só o teste e a decisão).
-- L3 (H16): a rodada só de bebida (sem item da produção que vale) conta como pronta no envio. A hora do pronto da mesa é a mais
-- nova entre o último toque e esse envio; antes, com a anterior pronta há mais de 5 minutos e não entregue, a mesa não voltava.
-- As linhas das senhas não mudam.
--
-- Só função, mesmo retorno: CREATE OR REPLACE (as permissões continuam; mesmo assim, reafirmadas abaixo: só o erp_totem executa).
-- Nenhuma tabela é travada nem muda. A volta põe a função da 0162 letra por letra.

CREATE OR REPLACE FUNCTION painel_fila(p_token_resumo text)
RETURNS TABLE (senha integer, situacao text, pronto_em timestamptz, modo text, origem text, mesa text, mesa_numero integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_unidade integer;
  v_dia date;
  v_elevador boolean;
  v_recentes integer[];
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
  -- 0171 (L1): os pedidos com alguma rodada enviada nas últimas 12 horas (de todos os tipos e unidades; poucas centenas num dia
  -- cheio), pelo índice pedido_rodada_enviada_em (0056). Numa lista à parte, para a busca da mesa ir pela chave do pedido
  -- qualquer que seja o tamanho do histórico (numa junção, o planejador ainda lia o pedido inteiro com 20 mil comandas).
  v_recentes := ARRAY(SELECT DISTINCT r.pedido_id FROM pedido_rodada r WHERE r.estado = 'enviada' AND r.enviada_em > now() - interval '12 hours');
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
    -- enviada; a "hora de entrada" é a do último envio. Só sai no Pronto (abaixo), com o código da mesa; o número que aparece é
    -- o da casa (o gravado, ou o do mapa no servidor).
    -- 0171 (L1): só os pedidos de v_recentes (acima), pela chave; o pedido_fim também pela chave. Antes, a busca lia o pedido e
    -- o pedido_fim inteiros (cresciam com o histórico).
    SELECT p.id, NULL::integer, x.enviada, p.tipo, false, NULL::text, p.mesa
    FROM pedido p
    CROSS JOIN LATERAL (SELECT max(ro.enviada_em) AS enviada FROM pedido_rodada ro WHERE ro.pedido_id = p.id AND ro.estado = 'enviada') x
    WHERE p.id = ANY (v_recentes) AND p.unidade_id = v_unidade AND p.tipo = 'mesa' AND p.mesa IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
  ),
  -- Cada rodada enviada do pedido e se a casa já a entregou (a regra de entregasDasRodadas, retiradas.ts). 0171 (H16): a hora
  -- do envio e se a rodada não tem item da produção que ainda vale (só bebida ou item do balcão: pronta desde o envio).
  rodada AS (
    SELECT s.pedido_id, ro.id AS rodada_id, ro.enviada_em AS enviada,
      NOT EXISTS (SELECT 1 FROM producao_ticket t JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
                  WHERE t.rodada_id = ro.id
                    AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade) AS sem_producao,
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
      -- A senha: a hora do último toque (sem toque, a da senha). 0171 (H16), a mesa: a mais nova entre o último toque e o envio
      -- da rodada ainda não entregue que não tem item da produção (a rodada só de bebida conta como pronta no envio; assim,
      -- cada rodada nova pronta faz a mesa voltar, H11, mesmo com a anterior pronta há mais de 5 minutos e não entregue).
      CASE WHEN p.prontos THEN
        CASE WHEN s.mesa IS NULL THEN coalesce(p.ultimo, s.em)
             ELSE coalesce(greatest(p.ultimo, (SELECT max(r.enviada) FROM rodada r WHERE r.pedido_id = s.pedido_id AND NOT r.entregue AND r.sem_producao)), s.em) END
      END AS pronto_em,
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
