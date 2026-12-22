-- Reverte a 0091 (só em desenvolvimento e nos ensaios). Recusa se já há troca do Clube cancelada (o registro de quem
-- cancelou e por quê se perderia). Volta a versão vigente e o gatilho do pedido online ao texto da 0090, letra por letra, e
-- o padrão de 1 ponto por real (na linha que ninguém salvou).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_regras_versao_cancelada) THEN
    RAISE EXCEPTION 'Há troca do Clube cancelada: a 0091 não volta (o registro do cancelamento se perderia).';
  END IF;
END $$;

DROP TRIGGER clube_regras_versao_confere ON clube_regras_versao;
DROP FUNCTION clube_regras_versao_confere();
-- A versão de 0 ponto que a 0091 criou (sem autor, depois da versão 1): sai, se nenhum pedido a usou (com pedido, recusa).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido p JOIN clube_regras_versao v ON v.id = p.clube_versao_id
             WHERE v.criada_por IS NULL AND v.vale_desde > timestamptz '2000-01-02 00:00:00+00') THEN
    RAISE EXCEPTION 'Há pedido online com a versão de 0 ponto da 0091: a 0091 não volta.';
  END IF;
END $$;
ALTER TABLE clube_regras_versao DISABLE TRIGGER clube_regras_versao_so_insercao;
DELETE FROM clube_regras_versao WHERE criada_por IS NULL AND vale_desde > timestamptz '2000-01-02 00:00:00+00';
ALTER TABLE clube_regras_versao ENABLE TRIGGER clube_regras_versao_so_insercao;
UPDATE clube_regras SET pontos_por_real = 1 WHERE atualizado_por IS NULL AND pontos_por_real = 0;
ALTER TABLE clube_regras ALTER COLUMN pontos_por_real SET DEFAULT 1;

CREATE OR REPLACE FUNCTION loja_pedido_confere_desconto_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_base bigint;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'clube' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL THEN
    RAISE EXCEPTION 'Desconto do Clube sem membro ativo: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v FROM clube_regras_versao x WHERE x.id = NEW.clube_versao_id;
  IF v.id IS DISTINCT FROM clube_versao_vigente() OR NOT v.ligado OR v.desconto_pb <= 0 THEN
    RAISE EXCEPTION 'Desconto do Clube com regra que não vale agora: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(i.total_centavos), 0) INTO v_base
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id JOIN categoria c ON c.id = p.categoria_id
  WHERE r.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND c.ativo AND (v.todas_as_categorias OR c.id = ANY(v.categorias));
  v_base := least(v_base, NEW.subtotal_centavos::bigint);
  IF NEW.desconto_centavos > (v_base * v.desconto_pb) / 10000
     OR (v.teto_desconto_centavos IS NOT NULL AND NEW.desconto_centavos > v.teto_desconto_centavos) THEN
    RAISE EXCEPTION 'Desconto do Clube acima do percentual ou do teto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clube_versao_vigente() RETURNS integer LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM clube_regras_versao v WHERE v.vale_desde <= clock_timestamp() ORDER BY v.vale_desde DESC, v.id DESC LIMIT 1
$$;

DROP TABLE clube_regras_versao_cancelada;
DROP FUNCTION clube_horario_vale(jsonb, timestamp);
DROP FUNCTION clube_regras_versao_cancelada_confere();
