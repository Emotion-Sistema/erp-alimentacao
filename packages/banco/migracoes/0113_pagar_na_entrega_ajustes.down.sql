-- Volta da 0113. RECUSADA se houver qualquer decisão dos sócios gravada (RC-17). Sem linhas, tira o que a ida criou e volta a
-- função do incidente da 0110 letra por letra.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_na_entrega_decisao) THEN
    RAISE EXCEPTION 'Volta da 0113 recusada: há decisão dos sócios sobre o pagar na entrega gravada (RC-17). Faça o backup e trate à mão.';
  END IF;
END $$;
DROP TRIGGER loja_na_entrega_cancelamento_confere ON loja_na_entrega_cancelamento;
DROP FUNCTION loja_na_entrega_cancelamento_confere();
CREATE OR REPLACE FUNCTION loja_na_entrega_incidente(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    WHERE o.id = p_loja_pedido
      AND ((EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
                    WHERE e.pedido_id = o.pedido_id AND x.motivo IN ('ausente', 'recusou', 'endereco_errado'))
            AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'fechado'))
           OR EXISTS (SELECT 1 FROM loja_na_entrega_cancelamento c WHERE c.loja_pedido_id = o.id AND c.a_pedido_do_cliente)))
$$;
DROP TABLE loja_na_entrega_decisao;
DROP FUNCTION loja_na_entrega_decisao_confere();
DROP FUNCTION loja_na_entrega_para_decidir(integer);
