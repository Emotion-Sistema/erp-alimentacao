-- 0100 down: tira os carrinhos dos membros e volta o aceite do Clube à versão da 0098 (letra por letra). Recusada se já
-- houver carrinho guardado: a volta apagaria dado que o aceite promete guardar e mostrar aos sócios até o prazo (apague com
-- o prazo, ou apague a conta de teste, antes de voltar).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_carrinho) THEN
    RAISE EXCEPTION 'A 0100 não volta: já há carrinho do Clube guardado.';
  END IF;
END $$;

DROP TRIGGER clube_carrinhos_da_conta_apagada ON cliente_conta_fim;
DROP FUNCTION clube_carrinhos_da_conta_apagada();
DROP FUNCTION clube_carrinhos_vencer();
DROP FUNCTION clube_carrinho_guardar(integer, text, jsonb);
DROP FUNCTION clube_carrinhos_por_conta();
DROP TABLE clube_carrinho;

CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-24' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;
