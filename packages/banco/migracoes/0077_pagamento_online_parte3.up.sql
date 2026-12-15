-- E27 parte 3 (decisão 0059): o convênio da empresa no pedido online (desconto, limite e a parte da empresa na fatura do
-- mês), o teto geral do que os pedidos online juntos reservam, e os gatilhos que fecham no banco o que até aqui estava
-- só no código: a rodada do pedido online só vai para a cozinha com o pagamento confirmado, e a devolução só fica
-- confirmada pela função do sistema. O papel restrito da loja pública (erp_loja) nasce aqui sem login; as permissões
-- dele ficam em packages/banco/src/papeis-regras.ts (PERMISSOES_DA_LOJA), aplicadas pelo papeis.ts a cada implantação.

-- 1. Teto geral (hipótese H6 da 0059): somados, os pedidos online esperando o pagamento nunca reservam mais do que esta
--    parte do livre para venda de cada item (o livre contado como se nenhum pedido online estivesse reservando).
ALTER TABLE loja_online_config ADD COLUMN porcento_geral_do_livre smallint NOT NULL DEFAULT 80 CHECK (porcento_geral_do_livre BETWEEN 1 AND 100);

-- 1b. Quantas unidades a empresa cobre num pedido online (revisão, H13 da 0059): no caixa o atendente marca os itens da
--     pessoa; pela loja não há quem marque, então o acordo diz quantas unidades elegíveis (as de maior preço primeiro)
--     são "a compra da própria pessoa". O resto do carrinho vai com o preço normal e é pago online. Padrão: 1.
ALTER TABLE convenio_versao ADD COLUMN unidades_online smallint NOT NULL DEFAULT 1 CHECK (unidades_online BETWEEN 1 AND 20);

-- 2. O convênio no pedido online. O pedido guarda o convênio e a pessoa que valeram (a versão e o valor que conta no
--    limite ficam no pedido_desconto, como no caixa) e a parte que vai para a fatura da empresa. O cliente paga online só
--    o resto (total - fatura); com o resto zero não há cobrança online nenhuma (fluxo do item 4).
ALTER TABLE loja_pedido ADD COLUMN convenio_id integer REFERENCES convenio (id);
ALTER TABLE loja_pedido ADD COLUMN convenio_pessoa_id integer REFERENCES convenio_pessoa (id);
ALTER TABLE loja_pedido ADD COLUMN fatura_centavos integer NOT NULL DEFAULT 0 CHECK (fatura_centavos BETWEEN 0 AND 100000000);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_convenio CHECK (
  (convenio_id IS NULL) = (convenio_pessoa_id IS NULL)
  AND (desconto_tipo IS NOT DISTINCT FROM 'convenio') = (convenio_id IS NOT NULL)
  AND (fatura_centavos = 0 OR convenio_id IS NOT NULL)
  AND fatura_centavos <= total_centavos);
CREATE INDEX loja_pedido_convenio_pessoa ON loja_pedido (convenio_pessoa_id) WHERE convenio_pessoa_id IS NOT NULL;

-- 3. A parte da empresa entra como um Pago "fatura da empresa" sem caixa (a fatura mensal da 0047 soma os pagamentos na
--    fatura), lançado no "Pagar" e ligado ao pedido online. Desfeito só por estorno (movimento compensatório).
ALTER TABLE pedido_pagamento ADD COLUMN loja_pedido_id integer REFERENCES loja_pedido (id);
CREATE UNIQUE INDEX pedido_pagamento_fatura_online ON pedido_pagamento (loja_pedido_id) WHERE loja_pedido_id IS NOT NULL;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND loja_pedido_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND loja_pedido_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pedido_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma IN ('pix', 'credito')
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL)
  OR (loja_pedido_id IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma = 'fatura_empresa'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NOT NULL));

-- A trava do recebimento (0045, 0059, 0074, 0076) com a fatura do pedido online:
--   - o Pago na fatura sem caixa só no "Pagar" (antes de ir para a cozinha), no pedido online, com o convênio, a pessoa e
--     o valor gravados nele;
--   - o estorno sem caixa desse Pago só com o pedido online cancelado (venceu, falhou, ficou para devolver ou a gerência
--     cancelou), pelo autor técnico da loja ou por quem cancelou.
--   Revisão (15/12/2026): a fatura online só pela conferência estreita abaixo (loja_fatura_online_confere, SECURITY
--   DEFINER, que devolve sim ou não). Segunda revisão: esta função continua SECURITY INVOKER (com as permissões de quem
--   grava), porque ela confere TODO Pago e todo estorno, inclusive os do caixa: o papel da loja nunca passa pelo caminho
--   do caixa (recusado aqui e sem leitura das sessões de caixa).

-- O autor técnico da loja online (migração 0074), sem ler o cadastro da equipe (segunda revisão da 0059).
CREATE FUNCTION loja_autor_tecnico() RETURNS TABLE (id integer, nome text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.nome FROM usuario u WHERE u.login = 'sistema.loja_online'
$$;

-- A fatura da empresa lançada pela loja online confere com o pedido de verdade (segunda revisão da 0059): sim ou não.
--   - o pedido online, com a conta da loja, o convênio, a pessoa, o desconto de convênio e a fatura gravados nele;
--   - a pessoa ativa neste convênio, e a conta com o vínculo aprovado e sem fim;
--   - o desconto de convênio da mesma pessoa, da versão ATUAL do acordo, "a empresa paga", com limite e o delivery;
--   - as unidades do desconto são itens reais do pedido, das categorias do acordo, no máximo as unidades por pedido online
--     (H13); o valor vem do preço gravado em cada item x quantidade, com o desconto do acordo (a mesma conta do caixa: o
--     percentual com meio centavo para cima, ou o valor fixo até os itens); a fatura é exatamente o que sobra disso;
--   - o dia do convênio é o de hoje na loja, e o limite do período (dia ou mês) cabe, contado como usadoNoPeriodo, sob a
--     mesma trava da pessoa que o caixa e o "Pagar" usam.
CREATE FUNCTION loja_fatura_online_confere(p_pedido integer, p_loja_pedido integer, p_convenio integer, p_pessoa integer, p_valor integer)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE d record;
DECLARE v record;
DECLARE n record;
DECLARE elegivel bigint;
DECLARE unidades bigint;
DECLARE desconto bigint;
DECLARE hoje date;
DECLARE ini date;
DECLARE usado_c bigint;
DECLARE usado_v bigint;
BEGIN
  SELECT * INTO o FROM loja_pedido x WHERE x.id = p_loja_pedido AND x.pedido_id = p_pedido;
  IF NOT FOUND OR o.fatura_centavos <= 0 OR o.fatura_centavos IS DISTINCT FROM p_valor OR o.fatura_centavos > o.total_centavos
     OR o.convenio_id IS DISTINCT FROM p_convenio OR o.convenio_pessoa_id IS DISTINCT FROM p_pessoa OR o.conta_id IS NULL
     OR o.desconto_tipo IS DISTINCT FROM 'convenio' THEN
    RETURN false;
  END IF;
  -- A pessoa ativa neste convênio e a conta com o vínculo aprovado, sem fim.
  IF NOT EXISTS (SELECT 1 FROM convenio_pessoa cp
                   JOIN LATERAL (SELECT a.ativa FROM convenio_pessoa_versao a WHERE a.pessoa_id = cp.id ORDER BY a.id DESC LIMIT 1) a ON a.ativa
                   WHERE cp.id = p_pessoa AND cp.convenio_id = p_convenio)
     OR NOT EXISTS (SELECT 1 FROM cliente_convenio_pedido cv JOIN cliente_convenio_decisao dc ON dc.pedido_id = cv.id AND dc.aprovado
                      WHERE cv.conta_id = o.conta_id AND cv.convenio_id = p_convenio AND cv.pessoa_id = p_pessoa
                        AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim fm WHERE fm.pedido_id = cv.id)) THEN
    RETURN false;
  END IF;
  -- O desconto de convênio que vale no pedido (o último), da versão atual do acordo.
  SELECT * INTO d FROM pedido_desconto x WHERE x.pedido_id = p_pedido ORDER BY x.id DESC LIMIT 1;
  IF NOT FOUND OR d.tipo <> 'convenio' OR d.convenio_pessoa_id IS DISTINCT FROM p_pessoa THEN
    RETURN false;
  END IF;
  SELECT * INTO v FROM convenio_versao x WHERE x.id = d.convenio_versao_id;
  IF v.convenio_id <> p_convenio OR v.quem_paga <> 'empresa' OR v.limite_tipo IS NULL OR NOT ('delivery' = ANY (v.canais))
     OR v.versao <> (SELECT max(y.versao) FROM convenio_versao y WHERE y.convenio_id = p_convenio)
     OR d.porcento IS DISTINCT FROM v.desconto_porcento OR d.valor_centavos IS DISTINCT FROM v.desconto_valor_centavos THEN
    RETURN false;
  END IF;
  -- As unidades: itens reais do pedido, das categorias do acordo, cada um no máximo a quantidade dele.
  SELECT count(*) FILTER (WHERE i.id IS NULL OR i.unitario_centavos IS NULL OR q.q < 1 OR q.q > i.quantidade
                            OR (v.categorias IS NOT NULL AND NOT (pr.categoria_id = ANY (v.categorias)))) AS ruins,
         coalesce(sum(q.q), 0) AS unidades, coalesce(sum(q.q * i.unitario_centavos), 0) AS elegivel
    INTO n
    FROM (SELECT (e ->> 'itemId')::int AS item, sum((e ->> 'quantidade')::int) AS q FROM jsonb_array_elements(d.itens) e GROUP BY 1) q
    LEFT JOIN pedido_item i ON i.id = q.item AND i.removido_em IS NULL
      AND i.rodada_id IN (SELECT r.id FROM pedido_rodada r WHERE r.pedido_id = p_pedido)
    LEFT JOIN produto pr ON pr.id = i.produto_id;
  unidades := n.unidades;
  elegivel := n.elegivel;
  IF n.ruins > 0 OR unidades < 1 OR unidades > v.unidades_online THEN
    RETURN false;
  END IF;
  desconto := CASE v.desconto_tipo WHEN 'porcento' THEN least(elegivel, floor((elegivel * v.desconto_porcento + 50) / 100.0)::bigint)
                                   ELSE least(elegivel, v.desconto_valor_centavos) END;
  IF desconto <= 0 OR o.desconto_centavos <> desconto OR d.convenio_valor_centavos <> elegivel - desconto OR p_valor <> elegivel - desconto THEN
    RETURN false;
  END IF;
  -- O dia do convênio é o de hoje na loja; o limite do período cabe (sob a trava da pessoa: o caixa e o "Pagar" usam a mesma).
  hoje := (SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date FROM convenio c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = p_convenio);
  IF d.convenio_dia IS DISTINCT FROM hoje THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('convenio_pessoa:' || p_pessoa));
  ini := CASE v.limite_periodo WHEN 'dia' THEN hoje ELSE date_trunc('month', hoje)::date END;
  WITH ult AS (
    SELECT DISTINCT ON (x.pedido_id) x.pedido_id, x.tipo, x.convenio_pessoa_id, x.convenio_valor_centavos, x.convenio_dia
    FROM pedido_desconto x
    WHERE x.pedido_id IN (SELECT y.pedido_id FROM pedido_desconto y WHERE y.convenio_pessoa_id = p_pessoa AND y.convenio_dia BETWEEN ini AND hoje)
    ORDER BY x.pedido_id, x.id DESC
  )
  SELECT count(*), coalesce(sum(u.convenio_valor_centavos), 0) INTO usado_c, usado_v FROM ult u
  WHERE u.tipo = 'convenio' AND u.convenio_pessoa_id = p_pessoa AND u.convenio_dia BETWEEN ini AND hoje AND u.pedido_id <> p_pedido
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = u.pedido_id AND f.situacao = 'cancelado');
  IF (v.limite_tipo = 'valor' AND usado_v + (elegivel - desconto) > v.limite_valor)
     OR (v.limite_tipo = 'quantidade' AND usado_c + 1 > v.limite_valor) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL AND j ->> 'loja_pedido_id' IS NOT NULL THEN
    IF NOT loja_fatura_online_confere((j ->> 'pedido_id')::int, (j ->> 'loja_pedido_id')::int, (j ->> 'convenio_id')::int,
                                      (j ->> 'convenio_pessoa_id')::int, (j ->> 'valor_centavos')::int)
       OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = (j ->> 'pedido_id')::int AND r.estado = 'enviada')
       OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Fatura da empresa sem caixa só no "Pagar" do pedido online, com o convênio, a pessoa aprovada e o desconto dela no pedido.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int
                       AND (lp.forma = 'pix') = (NEW.forma = 'pix')) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento_estorno' AND NEW.sessao_id IS NULL
     AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.id = (j ->> 'pagamento_id')::int AND p.loja_pedido_id IS NOT NULL) THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id
                     JOIN pedido_fim f ON f.pedido_id = o.pedido_id AND f.situacao = 'cancelado'
                     WHERE p.id = (j ->> 'pagamento_id')::int AND (j ->> 'autorizado_por')::int = NEW.por
                       AND (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t)
                            OR NEW.por = (SELECT c.por FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id))) THEN
      RAISE EXCEPTION 'Estorno sem caixa da fatura do pedido online só com o pedido cancelado, pelo sistema da loja ou por quem cancelou.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento_estorno' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN loja_pagamento lp ON lp.id = p.loja_pagamento_id
                     JOIN loja_pedido_cancelamento c ON c.loja_pedido_id = lp.loja_pedido_id
                     WHERE p.id = (j ->> 'pagamento_id')::int AND lp.estado = 'estorno_pendente' AND lp.motivo = 'cancelado_pela_equipe'
                       AND c.por = NEW.por AND (j ->> 'autorizado_por')::int = NEW.por) THEN
      RAISE EXCEPTION 'Estorno sem caixa só do pagamento online cancelado pela gerência, por quem cancelou.';
    END IF;
    RETURN NEW;
  END IF;
  -- O caminho do caixa (segunda revisão da 0059): nunca pelo papel da loja pública. "Só o caixa marca Pago."
  IF current_user = 'erp_loja' THEN
    RAISE EXCEPTION 'A loja pública não grava Pago nem estorno de caixa.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND j ->> 'pix_cobranca_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.id = (j ->> 'pix_cobranca_id')::int
                     AND c.sessao_id = NEW.sessao_id AND c.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Pix do provedor só entra no caixa e no pedido da cobrança.';
    END IF;
  ELSIF NEW.por IS DISTINCT FROM s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (j ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 4. Gatilho (a) (pendência da 0057): a rodada de um pedido online só vira "enviada" (vai para a cozinha) com a cobrança
--    online PAGA, ou, sem cobrança online (o convênio cobre tudo: resto zero), com a fatura da empresa do valor inteiro
--    lançada e não estornada. Conferido no FIM da transação (adiado): a confirmação envia e depois marca o pago; se o
--    envio for desfeito pelo ponto de retorno, o pedido de conferência some junto.
CREATE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.total_centavos, x.fatura_centavos INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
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
  ELSIF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
             AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                           AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
    RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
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
CREATE CONSTRAINT TRIGGER loja_rodada_so_com_pagamento AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION loja_rodada_so_com_pagamento();

-- 5. Gatilho (b) (pendência da 0058): a devolução só fica confirmada ("estornado") pela função do sistema, que o worker e a
--    rota do aviso chamam com a resposta do provedor. Um UPDATE direto (mesmo do papel do aplicativo) é recusado: só a
--    função (dona do esquema, SECURITY DEFINER) passa. O passo "devolvido" do histórico também só nasce por ela.
CREATE FUNCTION loja_estorno_confirmar(p_estorno integer, p_id_devolucao text, p_valor integer, p_rodada integer, p_origem text, p_por integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record;
DECLARE gravado text;
BEGIN
  IF p_origem NOT IN ('worker', 'aviso', 'pessoa') THEN
    RAISE EXCEPTION 'A devolução só é confirmada pela resposta do provedor (worker, aviso ou o "Tentar de novo").';
  END IF;
  SELECT x.id, x.estado, x.valor_centavos, x.rodada, x.loja_pagamento_id, x.id_devolucao, x.ocupado_ate INTO e FROM loja_estorno x WHERE x.id = p_estorno FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.';
  END IF;
  IF e.estado IN ('estornado', 'resolvido_a_mao') THEN
    RETURN false;
  END IF;
  IF p_valor IS DISTINCT FROM e.valor_centavos THEN
    RAISE EXCEPTION 'A devolução confirmada tem de ser do valor pago.';
  END IF;
  IF p_rodada IS NULL OR p_rodada < 1 OR p_rodada > e.rodada THEN
    RAISE EXCEPTION 'A confirmação não é de uma rodada pedida desta devolução.';
  END IF;
  IF p_id_devolucao IS NULL OR p_id_devolucao !~ '^[A-Za-z0-9]{1,64}$' THEN
    RAISE EXCEPTION 'Identificador da devolução do provedor inválido.';
  END IF;
  -- Revisão (15/12/2026): o identificador tem de ser o que o provedor deu quando a devolução foi pedida nesta rodada. Sem
  -- identificador gravado (o provedor devolveu na hora), só a resposta direta ao pedido confirma: o worker ou o "Tentar de
  -- novo", com a devolução ocupada por eles naquele momento. O aviso precisa do identificador gravado.
  SELECT v.id_devolucao INTO gravado FROM loja_estorno_evento v
    WHERE v.estorno_id = e.id AND v.rodada = p_rodada AND v.tipo = 'em_processamento' AND v.id_devolucao IS NOT NULL ORDER BY v.id DESC LIMIT 1;
  IF gravado IS NULL AND p_rodada = e.rodada THEN
    gravado := e.id_devolucao;
  END IF;
  IF gravado IS NOT NULL THEN
    IF p_id_devolucao <> gravado THEN
      RAISE EXCEPTION 'A confirmação não é da devolução pedida ao provedor nesta rodada.';
    END IF;
  ELSIF NOT (p_origem IN ('worker', 'pessoa') AND e.ocupado_ate IS NOT NULL AND e.ocupado_ate > clock_timestamp()) THEN
    RAISE EXCEPTION 'Sem o identificador gravado no pedido desta rodada, só a resposta direta do provedor ao pedido confirma.';
  END IF;
  INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por)
  VALUES (e.id, 'devolvido', p_origem, p_rodada, p_id_devolucao, p_valor, p_por);
  UPDATE loja_estorno SET estado = 'estornado', id_devolucao = p_id_devolucao, estornado_em = clock_timestamp(), ocupado_ate = NULL, erro = NULL WHERE id = e.id;
  UPDATE loja_pagamento SET estado = 'estornado' WHERE id = e.loja_pagamento_id AND estado = 'estorno_pendente';
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION loja_estorno_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.loja_pagamento_id AND lp.estado = 'estorno_pendente'
                     AND lp.provedor = NEW.provedor AND lp.forma = NEW.forma AND lp.id_pagamento = NEW.id_pagamento
                     AND lp.valor_pago_centavos = NEW.valor_centavos) THEN
      RAISE EXCEPTION 'A devolução só nasce de um pagamento online a devolver, com o valor pago.';
    END IF;
    IF NEW.estado IN ('estornado', 'resolvido_a_mao') THEN
      RAISE EXCEPTION 'A devolução nasce na fila, nunca já confirmada.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.loja_pagamento_id <> OLD.loja_pagamento_id OR NEW.provedor <> OLD.provedor OR NEW.forma <> OLD.forma
     OR NEW.id_pagamento <> OLD.id_pagamento OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'A devolução não muda de pagamento, provedor nem valor.';
  END IF;
  IF OLD.estado IN ('estornado', 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução já confirmada pelo provedor não muda.';
  END IF;
  -- Confirmada pelo provedor só pela função do sistema, com o passo "devolvido" (o identificador vindo do provedor).
  IF NEW.estado = 'estornado' AND ((current_user::text IS DISTINCT FROM (SELECT pg_get_userbyid(p.proowner)::text FROM pg_proc p
                                WHERE p.oid = 'loja_estorno_confirmar(integer, text, integer, integer, text, integer)'::regprocedure))
     OR NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'devolvido'
                      AND v.id_devolucao = NEW.id_devolucao AND v.valor_centavos = NEW.valor_centavos)) THEN
    RAISE EXCEPTION 'Devolução só fica confirmada pela função do sistema, com a resposta do provedor.' USING ERRCODE = 'check_violation';
  END IF;
  -- Resolvida à mão só com o passo da pessoa (motivo e autor) gravado antes.
  IF NEW.estado = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução resolvida à mão só com o motivo e o autor gravados.';
  END IF;
  IF NEW.rodada < OLD.rodada THEN
    RAISE EXCEPTION 'A rodada da devolução só aumenta.';
  END IF;
  -- O identificador da devolução no provedor só muda numa rodada nova (depois de uma recusa) ou na confirmação (vale o
  -- da devolução que o provedor confirmou).
  IF OLD.id_devolucao IS NOT NULL AND NEW.id_devolucao IS DISTINCT FROM OLD.id_devolucao AND NEW.rodada = OLD.rodada AND NEW.estado <> 'estornado' THEN
    RAISE EXCEPTION 'A devolução pedida ao provedor não muda na mesma rodada.';
  END IF;
  RETURN NEW;
END $$;

-- Os passos: "devolvido" só pela função do sistema; "resolvido à mão" só por uma pessoa de verdade (ativa, nunca o autor
-- técnico da loja), com o motivo.
CREATE FUNCTION loja_estorno_evento_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Só o dono da função (erp_dono na homologação; quem roda as migrações no desenvolvimento) passa: dentro da função
  -- SECURITY DEFINER, o usuário corrente é ele.
  IF NEW.tipo = 'devolvido' AND (current_user::text IS DISTINCT FROM (SELECT pg_get_userbyid(p.proowner)::text FROM pg_proc p
                                WHERE p.oid = 'loja_estorno_confirmar(integer, text, integer, integer, text, integer)'::regprocedure)) THEN
    RAISE EXCEPTION 'O passo "devolvido" só nasce pela função do sistema, com a resposta do provedor.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.por AND u.ativo AND u.login <> 'sistema.loja_online') THEN
    RAISE EXCEPTION '"Resolvido à mão" só por uma pessoa da equipe, ativa.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_estorno_evento_confere BEFORE INSERT ON loja_estorno_evento FOR EACH ROW EXECUTE FUNCTION loja_estorno_evento_confere();

-- A devolução que nasce junto com o "a devolver" (0076) roda com as permissões do dono: a loja pública (cartão
-- confirmado logo depois de cobrar) não precisa gravar direto nas tabelas da devolução.
ALTER FUNCTION loja_pagamento_cria_estorno() SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION loja_pagamento_cria_estorno() FROM PUBLIC;

-- 5b. Revisão (15/12/2026): a loja pública só encerra pedido da loja online. Com o autor técnico da loja, ou pelo papel
--     da loja (erp_loja), o fim de um pedido do salão, do balcão ou da mesa é recusado.
-- (Sem SECURITY DEFINER de propósito: o usuário corrente tem de ser o de quem grava.)
CREATE FUNCTION pedido_fim_da_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja')
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só encerra pedido da loja online.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_fim_da_loja BEFORE INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION pedido_fim_da_loja();

-- 5c. Revisão (15/12/2026): o que a loja precisa saber do cadastro da equipe e da lista do convênio, sem ler as tabelas.
--     Cada função devolve só o necessário (SECURITY DEFINER, search_path fixo).
-- Ligar o desconto de funcionário (decisão 0053): o resumo da senha de UM login, e só de quem pode ligar o desconto pela
-- loja: ativo e com TODOS os cargos vigentes na lista abaixo (segunda revisão: fora os sócios, o administrador, o gerente
-- e quem vê o financeiro). Dos outros, só que existe. A senha é Argon2id e só confere no aplicativo.
-- A lista é a CARGOS_COM_DESCONTO_PELA_LOJA de packages/dominio/src/permissoes.ts; o teste loja-papel.teste.ts confere,
-- cargo por cargo, que esta função e o código dizem o mesmo.
CREATE FUNCTION loja_funcionario_para_ligar(p_login text) RETURNS TABLE (id integer, senha_hash text, ativo boolean, elegivel boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, CASE WHEN x.elegivel THEN u.senha_hash END, u.ativo, x.elegivel
  FROM usuario u
  CROSS JOIN LATERAL (SELECT u.ativo AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)
                        AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL
                                          AND p.perfil_codigo NOT IN ('supervisor', 'atendente', 'caixa', 'cozinheira', 'auxiliar_cozinha', 'motoboy')) AS elegivel) x
  WHERE lower(u.login) = lower(p_login) AND u.login <> 'sistema.loja_online'
$$;
-- O pedido de vínculo pelo CPF ou código (decisão 0053): o sal do convênio e os parâmetros do resumo das pessoas ativas com
-- aquele documento, só de convênio da unidade, cuja versão atual vale no delivery e se identifica por aquele documento.
-- O sal sozinho não revela ninguém: os resumos ficam no banco.
CREATE FUNCTION loja_convenio_para_conferir(p_convenio integer, p_tipo text) RETURNS TABLE (sal text, parametros text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT c.sal, a.resumo_parametros
  FROM convenio c
  JOIN LATERAL (SELECT * FROM convenio_versao v WHERE v.convenio_id = c.id ORDER BY v.versao DESC LIMIT 1) v ON true
  JOIN convenio_pessoa p ON p.convenio_id = c.id
  JOIN LATERAL (SELECT * FROM convenio_pessoa_versao x WHERE x.pessoa_id = p.id ORDER BY x.id DESC LIMIT 1) a ON true
  WHERE c.id = p_convenio AND p_tipo IN ('cpf', 'codigo') AND v.identificacao = p_tipo AND 'delivery' = ANY (v.canais)
    AND a.ativa AND a.resumo_parametros IS NOT NULL AND (CASE p_tipo WHEN 'cpf' THEN a.cpf_resumo ELSE a.codigo_resumo END) IS NOT NULL
$$;
-- A pessoa ativa daquele convênio com aquele resumo (o aplicativo calcula o resumo lento com o sal): o id, ou nada.
CREATE FUNCTION loja_convenio_pessoa_do_resumo(p_convenio integer, p_tipo text, p_parametros text, p_resumo text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id FROM convenio_pessoa p
  JOIN LATERAL (SELECT * FROM convenio_pessoa_versao x WHERE x.pessoa_id = p.id ORDER BY x.id DESC LIMIT 1) a ON true
  WHERE p.convenio_id = p_convenio AND a.ativa AND a.resumo_parametros = p_parametros
    AND (CASE p_tipo WHEN 'cpf' THEN a.cpf_resumo WHEN 'codigo' THEN a.codigo_resumo END) = p_resumo
  ORDER BY p.id LIMIT 1
$$;
-- A pessoa continua ativa na lista do convênio? (O desconto pela loja depende disso; o nome não sai.)
CREATE FUNCTION loja_convenio_pessoa_ativa(p_convenio integer, p_pessoa integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT a.ativa FROM convenio_pessoa p
    JOIN LATERAL (SELECT x.ativa FROM convenio_pessoa_versao x WHERE x.pessoa_id = p.id ORDER BY x.id DESC LIMIT 1) a ON true
    WHERE p.id = p_pessoa AND p.convenio_id = p_convenio), false)
$$;

-- 6. Funções novas: nenhuma para PUBLIC; o aplicativo e o worker executam (como todas, decisão 0053).
REVOKE ALL ON FUNCTION loja_autor_tecnico(), loja_fatura_online_confere(integer, integer, integer, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION loja_rodada_so_com_pagamento(), loja_estorno_evento_confere(), pedido_fim_da_loja(), loja_funcionario_para_ligar(text),
  loja_convenio_para_conferir(integer, text), loja_convenio_pessoa_do_resumo(integer, text, text, text), loja_convenio_pessoa_ativa(integer, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer), loja_funcionario_para_ligar(text),
      loja_convenio_para_conferir(integer, text), loja_convenio_pessoa_do_resumo(integer, text, text, text), loja_convenio_pessoa_ativa(integer, integer),
      loja_autor_tecnico(), loja_fatura_online_confere(integer, integer, integer, integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer), loja_funcionario_para_ligar(text),
      loja_convenio_para_conferir(integer, text), loja_convenio_pessoa_do_resumo(integer, text, text, text), loja_convenio_pessoa_ativa(integer, integer),
      loja_autor_tecnico(), loja_fatura_online_confere(integer, integer, integer, integer, integer) TO erp_worker;
  END IF;
END $$;

-- 7. O papel da loja pública (pendência da 0051): sem login aqui. Onde a migração pode criar papéis (desenvolvimento,
--    CI), cria; na homologação o papeis.ts cria com a senha da variável ERP_SENHA_LOJA (nunca no código) e aplica as
--    permissões (PERMISSOES_DA_LOJA).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      CREATE ROLE erp_loja NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSE
      RAISE NOTICE 'Papel erp_loja não existe e este usuário não cria papéis: rode o papeis.ts (homologação) ou crie o papel antes.';
    END IF;
  END IF;
END $$;
