-- 0115 (volta): recusada se já houver presente escolhido ou usado pelo celular da mesa (o uso é dinheiro e histórico: nada se
-- apaga, RC-17). Volta letra por letra a regra do desconto da mesa (0112) e a guarda do uso (0107).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM mesa_sessao_clube_presente) OR EXISTS (SELECT 1 FROM clube_presente_uso WHERE mesa_link_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A volta da 0115 é recusada: já há presente do Clube escolhido ou usado pelo celular da mesa.';
  END IF;
END $$;
DROP TRIGGER pedido_rodada_clube_presente ON pedido_rodada;
DROP FUNCTION pedido_rodada_clube_presente();
DROP TRIGGER pedido_rodada_clube_a_travas ON pedido_rodada;
DROP FUNCTION pedido_rodada_clube_travas();
DROP FUNCTION clube_mesa_presente_da_sessao(text);
DROP FUNCTION clube_mesa_presente(text, text, integer);
CREATE OR REPLACE FUNCTION clube_mesa_descontos_por_conta(p_pedido integer) RETURNS TABLE (pedido_item_id integer, conta_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH linhas AS (
    SELECT i.id, k.conta_id, k.desconto_pb::numeric AS pb, k.teto_centavos AS teto,
      (i.unitario_centavos::numeric * least(k.quantidade, i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))) AS valor
    FROM pedido_item_clube k JOIN pedido_item i ON i.id = k.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
    WHERE r.pedido_id = p_pedido AND r.estado = 'enviada' AND k.desconto_pb > 0 AND i.unitario_centavos IS NOT NULL
      AND coalesce((SELECT d.tipo FROM pedido_desconto d WHERE d.pedido_id = p_pedido ORDER BY d.id DESC LIMIT 1), 'nenhum') = 'nenhum'
  ), validas AS (
    SELECT * FROM linhas WHERE valor > 0
  ), por_conta AS (
    SELECT v.conta_id, sum(v.valor * v.pb) AS peso, least(floor(sum(v.valor * v.pb) / 10000), coalesce(min(v.teto), 999999999)) AS total
    FROM validas v GROUP BY v.conta_id
  ), partes AS (
    SELECT v.id, v.conta_id, pc.total, floor(pc.total * v.valor * v.pb / pc.peso) AS base,
      row_number() OVER (PARTITION BY v.conta_id ORDER BY v.id) AS ordem
    FROM validas v JOIN por_conta pc ON pc.conta_id = v.conta_id WHERE pc.peso > 0
  ), resto AS (
    SELECT p.conta_id, max(p.total) - sum(p.base) AS sobra FROM partes p GROUP BY p.conta_id
  )
  SELECT p.id, p.conta_id, (p.base + CASE WHEN p.ordem <= r.sobra THEN 1 ELSE 0 END)::int
  FROM partes p JOIN resto r ON r.conta_id = p.conta_id
  WHERE p.base + CASE WHEN p.ordem <= r.sobra THEN 1 ELSE 0 END > 0
  ORDER BY p.id
$$;
DROP FUNCTION clube_mesa_presentes_da_comanda(integer);
DROP FUNCTION clube_mesa_descontos_so_do_clube(integer);
CREATE OR REPLACE FUNCTION clube_presente_uso_so_desfaz() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.desfeito_em IS NOT NULL OR NEW.desfeito_em IS NULL
     OR (NEW.id, NEW.presente_id, NEW.conta_id, NEW.loja_pedido_id, NEW.pedido_item_id, NEW.unitario_centavos, NEW.desconto_centavos, NEW.percentual_pb, NEW.em)
        IS DISTINCT FROM (OLD.id, OLD.presente_id, OLD.conta_id, OLD.loja_pedido_id, OLD.pedido_item_id, OLD.unitario_centavos, OLD.desconto_centavos, OLD.percentual_pb, OLD.em) THEN
    RAISE EXCEPTION 'Registro de clube_presente_uso não pode ser alterado nem apagado (RC-17): só desfeito, uma vez.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE clube_presente_uso DROP CONSTRAINT clube_presente_uso_onde;
ALTER TABLE clube_presente_uso DROP COLUMN mesa_link_id;
ALTER TABLE clube_presente_uso ALTER COLUMN loja_pedido_id SET NOT NULL;
DROP TABLE mesa_sessao_clube_presente;
