-- Reverte a 0095 (só em desenvolvimento e nos ensaios). Recusa se já há prêmio, troca, presente ou valor de referência
-- gravado por alguém (o extrato, os pedidos com prêmio e as versões dos sócios se perderiam). Volta as funções da 0078, da
-- 0091 e da 0094, letra por letra.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_ponto_movimento WHERE tipo IN ('resgate', 'resgate_desfeito', 'presente'))
     OR EXISTS (SELECT 1 FROM clube_resgate_item) OR EXISTS (SELECT 1 FROM loja_pedido WHERE resgate_pontos > 0)
     OR EXISTS (SELECT 1 FROM clube_premio_versao WHERE por IS NOT NULL) OR EXISTS (SELECT 1 FROM clube_ponto_referencia)
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento WHERE tipo = 'vencimento' GROUP BY lote_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Há prêmios, trocas, presentes ou valor de referência do Clube gravados: a 0095 não volta.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.subtotal_centavos, x.taxa_entrega_centavos, x.desconto_centavos, x.total_centavos, x.fatura_centavos INTO o
    FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT y.id, y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) THEN
    -- A cobrança online paga E o Pago online gravado (o do provedor, sem estorno), do valor pago.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id
                     WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago' AND lp.id_pagamento IS NOT NULL AND p.valor_centavos = lp.valor_pago_centavos
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
      RAISE EXCEPTION 'Pedido online só vai para a cozinha com o pagamento online confirmado pelo provedor.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060 (revisão, achado 3): a cobrança paga é exatamente o total do pedido menos a parte da empresa.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago'
                     AND lp.valor_centavos = o.total_centavos - o.fatura_centavos AND lp.valor_pago_centavos = lp.valor_centavos) THEN
      RAISE EXCEPTION 'A cobrança online não é o total do pedido menos a fatura da empresa: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
            AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                          AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
      RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060: o resto zero (confirmado sem provedor) só com cada item no preço do cardápio do delivery.
    IF EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                 WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND NOT loja_item_no_preco_do_cardapio(i.id)) THEN
      RAISE EXCEPTION 'O preço de um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Nos dois caminhos: o pedido online soma os itens (nada vai para a cozinha fora da conta).
  IF o.subtotal_centavos IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                                             WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL)
     OR o.total_centavos IS DISTINCT FROM o.subtotal_centavos + o.taxa_entrega_centavos - o.desconto_centavos THEN
    RAISE EXCEPTION 'O total do pedido online não é a soma dos itens: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- Com a fatura da empresa: ela continua conferindo com os itens do pedido.
  IF o.fatura_centavos > 0 AND NOT loja_fatura_confere_no_envio(NEW.pedido_id) THEN
    RAISE EXCEPTION 'A fatura da empresa não confere mais com os itens do pedido: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- E a baixa da rodada (RC-01): todo item com o consumo gravado, e o movimento de estoque quando a ficha baixa algo.
  IF EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.removido_em IS NULL
               AND NOT EXISTS (SELECT 1 FROM pedido_item_consumo c WHERE c.pedido_item_id = i.id))
     OR (r.movimento_id IS NULL AND EXISTS (SELECT 1 FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
                                             WHERE i.rodada_id = r.id AND c.sem_baixa IS NULL AND c.quantidade > 0)) THEN
    RAISE EXCEPTION 'Pedido online só vai para a cozinha com a baixa do estoque da rodada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION loja_pedido_confere_desconto_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_base bigint;
  v_momento timestamp;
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
  SELECT now() AT TIME ZONE u.fuso_horario INTO v_momento
  FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = NEW.pedido_id;
  -- "IS NOT TRUE": um resultado vazio (horário quebrado) também recusa (revisão do PR 371, item 5).
  IF v_momento IS NULL OR clube_horario_vale(v.horarios, v_momento) IS NOT TRUE THEN
    RAISE EXCEPTION 'Desconto do Clube fora do horário do desconto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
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

DROP FUNCTION clube_presentes_dar(integer);
DROP TRIGGER loja_pagamento_presente_boas_vindas ON loja_pagamento;
DROP FUNCTION loja_pagamento_presente_boas_vindas();
DROP TRIGGER loja_pagamento_desfaz_resgate ON loja_pagamento;
DROP FUNCTION loja_pagamento_desfaz_resgate();
DROP TRIGGER loja_pedido_resgata_pontos ON loja_pedido;
DROP FUNCTION loja_pedido_resgata_pontos();
DROP TRIGGER loja_pedido_confere_resgate ON loja_pedido;
DROP FUNCTION loja_pedido_confere_resgate();
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_resgate;
ALTER TABLE loja_pedido DROP COLUMN resgate_centavos;
ALTER TABLE loja_pedido DROP COLUMN resgate_pontos;
DROP TABLE clube_resgate_item;
DROP FUNCTION clube_resgate_item_confere();

CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  g record;
  v integer;
  esperado integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || NEW.conta_id));
  IF NEW.tipo <> 'conta_apagada' AND EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Pontos do Clube em conta apagada: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    -- Pago de verdade (revisão do PR 381, item 2): a cobrança "pago" COM o Pago gravado no pedido e o pedido liberado para
    -- a cozinha. Só mudar o estado da cobrança não basta.
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.clube_pontos <> NEW.pontos OR o.clube_pontos_versao_id IS DISTINCT FROM NEW.versao_id
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                      WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
       OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
       OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id) THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com o pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = NEW.versao_id;
    IF v IS NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube sem validade nas regras: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    -- A validade conta do ganho, pela versão que o pedido gravou (uma troca de validade depois não muda este lote).
    NEW.expira_em := NEW.em + make_interval(months => v);
  ELSIF NEW.tipo = 'estorno' THEN
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.tipo = 'ganho' AND x.conta_id = NEW.conta_id;
    IF g.id IS NULL OR g.loja_pedido_id IS DISTINCT FROM NEW.loja_pedido_id
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = g.loja_pedido_id AND c.por = NEW.por) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem o pedido cancelado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    -- Sai tudo o que o lote deu e ainda não venceu, mesmo que já usado (o saldo pode ficar negativo, H17).
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF NEW.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'vencimento' THEN
    SELECT l.restante, l.expira_em INTO g FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.lote_id = NEW.lote_id;
    IF g.expira_em IS NULL OR g.expira_em > clock_timestamp() OR NEW.pontos <> -g.restante THEN
      RAISE EXCEPTION 'Vencimento de pontos do Clube que não confere com o lote: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'conta_apagada' THEN
    IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id)
       OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = NEW.conta_id)
       OR NEW.pontos <> -clube_pontos_saldo(NEW.conta_id) THEN
      RAISE EXCEPTION 'Zerar os pontos do Clube só com a conta apagada e pelo saldo: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'O resgate de pontos do Clube ainda não existe (parte 4).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clube_pontos_vencer(p_conta integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l record;
  total integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN 0;
  END IF;
  FOR l IN SELECT x.lote_id, x.restante FROM clube_pontos_lotes(p_conta) x WHERE x.expira_em <= clock_timestamp() AND x.restante > 0 ORDER BY x.em, x.lote_id LOOP
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, lote_id, por)
    VALUES (p_conta, 'vencimento', -l.restante, l.lote_id, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT (lote_id) WHERE tipo = 'vencimento' DO NOTHING;
    IF FOUND THEN
      total := total + l.restante;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION clube_pontos_lotes(p_conta integer) RETURNS TABLE (lote_id bigint, pontos integer, em timestamptz, expira_em timestamptz, restante integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  usos bigint;
  l record;
  cabe bigint;
  usa bigint;
BEGIN
  SELECT coalesce(-sum(m.pontos), 0) INTO usos FROM clube_ponto_movimento m
  WHERE m.conta_id = p_conta AND m.lote_id IS NULL AND m.tipo NOT IN ('ganho', 'conta_apagada');
  FOR l IN
    SELECT g.id, g.pontos, g.em, g.expira_em,
      g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id), 0) AS sobra
    FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo = 'ganho' ORDER BY g.em, g.id
  LOOP
    cabe := greatest(l.sobra, 0);
    usa := least(cabe, usos);
    usos := usos - usa;
    lote_id := l.id;
    pontos := l.pontos;
    em := l.em;
    expira_em := l.expira_em;
    restante := (cabe - usa)::int;
    RETURN NEXT;
  END LOOP;
END $$;

DROP INDEX clube_ponto_a_vencer;
CREATE INDEX clube_ponto_a_vencer ON clube_ponto_movimento (expira_em) WHERE tipo = 'ganho';
DROP INDEX clube_ponto_vencimento_do_lote;
CREATE UNIQUE INDEX clube_ponto_um_vencimento ON clube_ponto_movimento (lote_id) WHERE tipo = 'vencimento';
DROP INDEX clube_ponto_uma_boas_vindas;
DROP INDEX clube_ponto_um_presente;
DROP INDEX clube_ponto_um_resgate_desfeito;
DROP INDEX clube_ponto_um_resgate;
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_forma;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_forma CHECK (CASE tipo
    WHEN 'ganho' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NOT NULL AND expira_em IS NOT NULL
    WHEN 'estorno' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL
    WHEN 'vencimento' THEN pontos < 0 AND loja_pedido_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL
    WHEN 'conta_apagada' THEN loja_pedido_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL
    ELSE pontos < 0 AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL END);
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_tipo_check;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_tipo_check CHECK (tipo IN ('ganho', 'estorno', 'vencimento', 'conta_apagada', 'resgate'));
ALTER TABLE clube_ponto_movimento DROP COLUMN presente_ref;
ALTER TABLE clube_ponto_movimento DROP COLUMN presente;

ALTER TABLE clube_presente DROP CONSTRAINT clube_presente_so_pontos;

DROP TRIGGER clube_premio_sem_apagar ON clube_premio;
DROP TRIGGER clube_premio_versionar ON clube_premio;
DROP FUNCTION clube_premio_versionar();
DROP FUNCTION clube_premio_vigente(integer);
DROP TABLE clube_premio_versao;
ALTER TABLE clube_premio DROP COLUMN atualizado_por;

DROP TABLE clube_ponto_referencia;
