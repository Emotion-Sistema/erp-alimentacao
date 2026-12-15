-- E27, condição antes do "Publique tudo" (decisão 0060; terceira revisão da 0059): o banco confere o PREÇO de cada item
-- que entra na fatura da empresa pela loja online, e de cada item do pedido de resto zero (confirmado sem provedor).
--
-- Antes: a conferência da fatura (loja_fatura_online_confere, 0077) refazia a conta pelos itens do pedido, mas usava o
-- preço que a própria loja (papel erp_loja) grava no item. Prova do revisor: um prato de R$ 25,00 gravado a
-- R$ 50.000,00 lançou R$ 40.000,00 na fatura de uma empresa, mesmo com limite de 1 compra por dia.
--
-- Agora o banco recalcula o preço EXATO do item a partir do cardápio do delivery, como o código da loja calcula
-- (precoDoItem em packages/dominio/src/produtos-comum.ts, canal delivery): o preço do produto no canal, o acréscimo do
-- tamanho, os adicionais (só os ativos dos grupos ativos ligados ao produto, até o máximo por item, com o mínimo e o
-- máximo de cada grupo) e o acréscimo de cada opção do combo. Escolha que o código recusaria (produto fora de venda,
-- tamanho que não existe, adicional de outro grupo, máximo estourado, parte do combo faltando...) não tem preço: recusa.
-- O teste loja-preco.teste.ts confere, escolha por escolha, que esta função e o código dizem o mesmo.

-- 1. O preço de UMA unidade do item no delivery, pelo cardápio de agora; nulo = escolha que o código recusaria.
CREATE FUNCTION loja_preco_do_item(p_produto integer, p_escolha jsonb) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pr record;
DECLARE t jsonb;
DECLARE lista jsonb;
DECLARE preco bigint;
DECLARE x bigint;
DECLARE ids numeric[];
DECLARE qs numeric[];
DECLARE n record;
BEGIN
  IF p_escolha IS NULL OR jsonb_typeof(p_escolha) <> 'object' THEN
    RETURN NULL;
  END IF;
  SELECT p.id, p.ativo, p.combo, coalesce(p.preco_delivery_centavos, p.preco_centavos)::bigint AS base INTO pr FROM produto p WHERE p.id = p_produto;
  IF NOT FOUND OR NOT pr.ativo THEN
    RETURN NULL;
  END IF;
  preco := pr.base;

  -- O tamanho: obrigatório (e ativo, deste produto) se o produto tem tamanhos ativos; proibido se não tem.
  t := p_escolha -> 'tamanhoId';
  IF jsonb_typeof(t) = 'null' THEN
    t := NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM produto_tamanho z WHERE z.produto_id = pr.id AND z.ativo) THEN
    IF t IS NULL OR jsonb_typeof(t) <> 'number' THEN
      RETURN NULL;
    END IF;
    SELECT coalesce(z.acrescimo_delivery_centavos, z.acrescimo_centavos) INTO x FROM produto_tamanho z
      WHERE z.produto_id = pr.id AND z.ativo AND z.id::numeric = t::numeric;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    preco := preco + x;
  ELSIF t IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- Os adicionais: [{id, quantidade}], inteiros positivos, sem repetir; cada um ativo, de um grupo ativo ligado (ativo) ao
  -- produto, até o máximo por item; cada grupo oferecido entre o mínimo e o máximo de escolhas.
  lista := p_escolha -> 'adicionais';
  IF lista IS NULL OR jsonb_typeof(lista) = 'null' THEN
    lista := '[]';
  END IF;
  IF jsonb_typeof(lista) <> 'array' THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(array_agg(CASE WHEN jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'id') = 'number' THEN (e -> 'id')::numeric END), '{}'),
         coalesce(array_agg(CASE WHEN jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'quantidade') = 'number' THEN (e -> 'quantidade')::numeric END), '{}')
    INTO ids, qs FROM jsonb_array_elements(lista) e;
  SELECT count(*) AS total,
         count(*) FILTER (WHERE e.id IS NULL OR e.q IS NULL OR e.id <= 0 OR e.q <= 0 OR e.id <> trunc(e.id) OR e.q <> trunc(e.q)) AS ruins,
         count(DISTINCT e.id) AS distintos,
         count(a.id) AS achados,
         count(*) FILTER (WHERE e.q > a.maximo_por_item) AS demais,
         coalesce(sum(coalesce(a.preco_delivery_centavos, a.preco_centavos) * e.q), 0) AS soma
    INTO n
    FROM unnest(ids, qs) AS e (id, q)
    LEFT JOIN adicional a ON a.id = e.id AND a.ativo
      AND EXISTS (SELECT 1 FROM grupo_adicional g JOIN produto_grupo_adicional l ON l.grupo_id = g.id AND l.produto_id = pr.id AND l.ativo
                    WHERE g.id = a.grupo_id AND g.ativo);
  IF n.ruins > 0 OR n.distintos <> n.total OR n.achados <> n.total OR n.demais > 0 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM produto_grupo_adicional l JOIN grupo_adicional g ON g.id = l.grupo_id AND g.ativo
               WHERE l.produto_id = pr.id AND l.ativo
                 AND (SELECT coalesce(sum(e.q), 0) FROM unnest(ids, qs) AS e (id, q) JOIN adicional a ON a.id = e.id WHERE a.grupo_id = g.id)
                     NOT BETWEEN g.minimo AND g.maximo) THEN
    RETURN NULL;
  END IF;
  preco := preco + n.soma::bigint;

  -- O combo: [{parteId, opcaoId}]. Produto comum: nenhuma escolha. Combo: uma opção ativa em cada parte ativa, com o
  -- produto da opção à venda (ativo, não combo, não o próprio) e o tamanho da opção ativo nele (ou nenhum, se ele não
  -- tem tamanhos ativos); soma o acréscimo de cada opção no delivery.
  lista := p_escolha -> 'combo';
  IF lista IS NULL OR jsonb_typeof(lista) = 'null' THEN
    lista := '[]';
  END IF;
  IF jsonb_typeof(lista) <> 'array' THEN
    RETURN NULL;
  END IF;
  IF NOT pr.combo THEN
    IF jsonb_array_length(lista) > 0 THEN
      RETURN NULL;
    END IF;
    RETURN preco;
  END IF;
  SELECT coalesce(array_agg(CASE WHEN jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'parteId') = 'number' THEN (e -> 'parteId')::numeric END), '{}'),
         coalesce(array_agg(CASE WHEN jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'opcaoId') = 'number' THEN (e -> 'opcaoId')::numeric END), '{}')
    INTO ids, qs FROM jsonb_array_elements(lista) e;
  SELECT count(*) AS total,
         count(*) FILTER (WHERE e.parte IS NULL OR e.opcao IS NULL OR e.parte <= 0 OR e.opcao <= 0 OR e.parte <> trunc(e.parte) OR e.opcao <> trunc(e.opcao)) AS ruins,
         count(DISTINCT e.parte) AS distintos,
         count(cp.id) AS partes,
         count(*) FILTER (WHERE o.id IS NOT NULL AND op.id IS NOT NULL AND op.ativo AND NOT op.combo AND op.id <> pr.id
                            AND CASE WHEN o.tamanho_id IS NULL
                                     THEN NOT EXISTS (SELECT 1 FROM produto_tamanho z WHERE z.produto_id = op.id AND z.ativo)
                                     ELSE EXISTS (SELECT 1 FROM produto_tamanho z WHERE z.produto_id = op.id AND z.ativo AND z.id = o.tamanho_id) END) AS boas,
         coalesce(sum(coalesce(o.acrescimo_delivery_centavos, o.acrescimo_centavos)), 0) AS soma
    INTO n
    FROM unnest(ids, qs) AS e (parte, opcao)
    LEFT JOIN combo_parte cp ON cp.id = e.parte AND cp.combo_id = pr.id AND cp.ativo
    LEFT JOIN combo_opcao o ON o.id = e.opcao AND o.parte_id = cp.id AND o.ativo
    LEFT JOIN produto op ON op.id = o.produto_id;
  IF n.ruins > 0 OR n.distintos <> n.total OR n.partes <> n.total OR n.boas <> n.total
     OR n.total <> (SELECT count(*) FROM combo_parte cp WHERE cp.combo_id = pr.id AND cp.ativo) THEN
    RETURN NULL;
  END IF;
  RETURN preco + n.soma::bigint;
END $$;

-- 2. O item tem o preço do cardápio do delivery: o preço gravado (por unidade) é o que a função acima calcula agora pelas
--    escolhas gravadas no item; o total é o preço x a quantidade; e a versão do preço guardada no item (o jsonb "preco",
--    "receita e preço aplicados na venda ficam versionados no pedido") diz o mesmo, parte por parte (revisão da 0060,
--    achado 4): o canal delivery, o preço da unidade, o preço base do produto, o tamanho escolhido e o acréscimo dele, cada
--    adicional escolhido (mesma quantidade, preço e total) e cada opção do combo escolhida (mesmo acréscimo).
CREATE FUNCTION loja_item_no_preco_do_cardapio(p_item integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i record;
DECLARE pv jsonb;
DECLARE es jsonb;
DECLARE lista jsonb;
DECLARE esperado bigint;
DECLARE base bigint;
DECLARE acrescimo bigint;
BEGIN
  SELECT x.produto_id, x.quantidade, x.escolha, x.preco, x.unitario_centavos, x.total_centavos, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = p_item;
  IF NOT FOUND OR i.unitario_centavos IS NULL OR i.canal <> 'delivery' THEN
    RETURN false;
  END IF;
  esperado := loja_preco_do_item(i.produto_id, i.escolha);
  IF esperado IS NULL OR i.unitario_centavos::bigint <> esperado OR i.total_centavos::bigint <> i.unitario_centavos::bigint * i.quantidade THEN
    RETURN false;
  END IF;
  -- A versão do preço (o escolhido é válido: a função acima deu preço).
  pv := i.preco;
  es := i.escolha;
  IF jsonb_typeof(pv) IS DISTINCT FROM 'object' OR pv ->> 'canal' IS DISTINCT FROM 'delivery' OR pv ->> 'unitarioCentavos' IS DISTINCT FROM i.unitario_centavos::text
     OR jsonb_typeof(pv -> 'adicionais') IS DISTINCT FROM 'array' OR jsonb_typeof(pv -> 'combo') IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  SELECT coalesce(p.preco_delivery_centavos, p.preco_centavos) INTO base FROM produto p WHERE p.id = i.produto_id;
  IF pv ->> 'baseCentavos' IS DISTINCT FROM base::text THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(es -> 'tamanhoId') = 'number' THEN
    SELECT coalesce(z.acrescimo_delivery_centavos, z.acrescimo_centavos) INTO acrescimo FROM produto_tamanho z WHERE z.id = (es -> 'tamanhoId')::numeric;
    IF jsonb_typeof(pv -> 'tamanho') IS DISTINCT FROM 'object' OR pv -> 'tamanho' ->> 'id' IS DISTINCT FROM ((es -> 'tamanhoId')::numeric)::bigint::text
       OR pv -> 'tamanho' ->> 'acrescimoCentavos' IS DISTINCT FROM acrescimo::text THEN
      RETURN false;
    END IF;
  ELSIF jsonb_typeof(pv -> 'tamanho') IS DISTINCT FROM 'null' THEN
    RETURN false;
  END IF;
  -- Os adicionais: os mesmos (id e quantidade) da escolha, cada um com o preço de agora no delivery e o total certo.
  lista := CASE WHEN jsonb_typeof(es -> 'adicionais') = 'array' THEN es -> 'adicionais' ELSE '[]' END;
  IF (SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM (SELECT ((x -> 'id')::numeric)::bigint || ':' || ((x -> 'quantidade')::numeric)::bigint AS k FROM jsonb_array_elements(lista) x) e)
     IS DISTINCT FROM (SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM (SELECT (x ->> 'id') || ':' || (x ->> 'quantidade') AS k FROM jsonb_array_elements(pv -> 'adicionais') x) e)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(pv -> 'adicionais') x LEFT JOIN adicional a ON a.id::text = x ->> 'id'
                  WHERE a.id IS NULL OR x ->> 'unitarioCentavos' IS DISTINCT FROM coalesce(a.preco_delivery_centavos, a.preco_centavos)::text
                     OR x ->> 'totalCentavos' IS DISTINCT FROM (coalesce(a.preco_delivery_centavos, a.preco_centavos)::bigint * (x ->> 'quantidade')::bigint)::text) THEN
    RETURN false;
  END IF;
  -- O combo: as mesmas opções (parte e opção) da escolha, cada uma com o acréscimo de agora no delivery.
  lista := CASE WHEN jsonb_typeof(es -> 'combo') = 'array' THEN es -> 'combo' ELSE '[]' END;
  IF (SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM (SELECT ((x -> 'parteId')::numeric)::bigint || ':' || ((x -> 'opcaoId')::numeric)::bigint AS k FROM jsonb_array_elements(lista) x) e)
     IS DISTINCT FROM (SELECT coalesce(array_agg(k ORDER BY k), '{}') FROM (SELECT (x ->> 'parteId') || ':' || (x ->> 'opcaoId') AS k FROM jsonb_array_elements(pv -> 'combo') x) e)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(pv -> 'combo') x LEFT JOIN combo_opcao o ON o.id::text = x ->> 'opcaoId'
                  WHERE o.id IS NULL OR x ->> 'acrescimoCentavos' IS DISTINCT FROM coalesce(o.acrescimo_delivery_centavos, o.acrescimo_centavos)::text) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

-- 2b. Revisão da 0060 (achado 1): a fatura continua conferindo com o pedido na ida para a cozinha. Sem nada que dependa
--     do relógio ou do cardápio de agora (a confirmação do Pix chega minutos depois): o Pago da fatura do valor gravado,
--     sem estorno; o último desconto do pedido é o de convênio da mesma pessoa, com o percentual ou o valor da versão do
--     acordo que ele guarda, da empresa que paga; os itens dele são itens vivos do pedido (não tirados), das categorias do
--     acordo, cada um no máximo a quantidade dele, no máximo as unidades por pedido online; e o valor refeito pelos
--     preços gravados (conferidos com o cardápio no lançamento, item 3) é o da fatura e o do desconto.
CREATE FUNCTION loja_fatura_confere_no_envio(p_pedido integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE d record;
DECLARE v record;
DECLARE n record;
DECLARE desconto bigint;
BEGIN
  SELECT * INTO o FROM loja_pedido x WHERE x.pedido_id = p_pedido;
  IF NOT FOUND OR o.fatura_centavos <= 0 OR o.convenio_id IS NULL OR o.desconto_tipo IS DISTINCT FROM 'convenio'
     OR NOT EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.forma = 'fatura_empresa' AND p.valor_centavos = o.fatura_centavos
                      AND p.convenio_id = o.convenio_id AND p.convenio_pessoa_id = o.convenio_pessoa_id
                      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RETURN false;
  END IF;
  SELECT * INTO d FROM pedido_desconto x WHERE x.pedido_id = p_pedido ORDER BY x.id DESC LIMIT 1;
  IF NOT FOUND OR d.tipo <> 'convenio' OR d.convenio_pessoa_id IS DISTINCT FROM o.convenio_pessoa_id THEN
    RETURN false;
  END IF;
  SELECT * INTO v FROM convenio_versao x WHERE x.id = d.convenio_versao_id;
  IF NOT FOUND OR v.convenio_id <> o.convenio_id OR v.quem_paga <> 'empresa'
     OR d.porcento IS DISTINCT FROM v.desconto_porcento OR d.valor_centavos IS DISTINCT FROM v.desconto_valor_centavos THEN
    RETURN false;
  END IF;
  SELECT count(*) FILTER (WHERE i.id IS NULL OR i.unitario_centavos IS NULL OR q.q < 1 OR q.q > i.quantidade
                            OR (v.categorias IS NOT NULL AND NOT (pr.categoria_id = ANY (v.categorias)))) AS ruins,
         coalesce(sum(q.q), 0) AS unidades, coalesce(sum(q.q * i.unitario_centavos), 0) AS elegivel
    INTO n
    FROM (SELECT (e ->> 'itemId')::int AS item, sum((e ->> 'quantidade')::int) AS q FROM jsonb_array_elements(d.itens) e GROUP BY 1) q
    LEFT JOIN pedido_item i ON i.id = q.item AND i.removido_em IS NULL
      AND i.rodada_id IN (SELECT r.id FROM pedido_rodada r WHERE r.pedido_id = p_pedido)
    LEFT JOIN produto pr ON pr.id = i.produto_id;
  IF n.ruins > 0 OR n.unidades < 1 OR n.unidades > v.unidades_online THEN
    RETURN false;
  END IF;
  desconto := CASE v.desconto_tipo WHEN 'porcento' THEN least(n.elegivel, floor((n.elegivel * v.desconto_porcento + 50) / 100.0)::bigint)
                                   ELSE least(n.elegivel, v.desconto_valor_centavos) END;
  RETURN desconto > 0 AND o.desconto_centavos = desconto AND d.convenio_valor_centavos = n.elegivel - desconto
         AND o.fatura_centavos = n.elegivel - desconto;
END $$;

-- 2c. Revisão da 0060 (achado 1): os itens do pedido online não mudam depois que o pedido online existe. O "Pagar" grava
--     os itens e o preço deles ANTES do pedido online (loja_pedido), da fatura e da cobrança, e o envio não mexe nos
--     itens que já têm preço. Depois disso, nem a loja nem ninguém tira, põe ou troca item (a fatura e a cobrança foram
--     conferidas com eles). Um UPDATE que não muda nada passa.
CREATE FUNCTION pedido_item_do_pedido_online() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    r := OLD.rodada_id;
  ELSE
    r := NEW.rodada_id;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada y JOIN loja_pedido o ON o.pedido_id = y.pedido_id WHERE y.id IN (r, NEW.rodada_id)) THEN
    RAISE EXCEPTION 'Os itens do pedido online não mudam depois de o pedido ser gravado (o preço, a fatura e a cobrança já foram conferidos com eles).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_item_do_pedido_online BEFORE INSERT OR UPDATE ON pedido_item FOR EACH ROW EXECUTE FUNCTION pedido_item_do_pedido_online();

-- 3. A conferência da fatura (0077) com o preço: cada item do desconto de convênio tem o preço do cardápio do delivery.
--    Fora dele não é um "não" genérico: é recusa com mensagem própria (o "Pagar" a traduz para o cliente).
CREATE OR REPLACE FUNCTION loja_fatura_online_confere(p_pedido integer, p_loja_pedido integer, p_convenio integer, p_pessoa integer, p_valor integer)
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
  -- Decisão 0060 (terceira revisão): o preço gravado em cada item do convênio é o do cardápio do delivery agora (com o
  -- tamanho, os adicionais e o combo escolhidos). Sem isso, a loja gravava o preço que quisesse e a fatura seguia.
  IF EXISTS (SELECT 1 FROM (SELECT DISTINCT (e ->> 'itemId')::int AS item FROM jsonb_array_elements(d.itens) e) q
               WHERE NOT loja_item_no_preco_do_cardapio(q.item)) THEN
    RAISE EXCEPTION 'O preço de um item do convênio não é o do cardápio do delivery: a fatura da empresa não foi lançada.'
      USING ERRCODE = 'check_violation';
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

-- 4. O gatilho (a) (0077), na ida do pedido online para a cozinha (a rodada enviada não muda mais: confere uma vez):
--    - nos dois caminhos (revisão da 0060, achado 3): o pedido online soma os itens (subtotal = soma dos itens vivos; o
--      total = subtotal + taxa - desconto já é regra da tabela, loja_pedido_total);
--    - com cobrança online: a cobrança paga é do total menos a fatura da empresa (achado 3: uma cobrança de 1 centavo não
--      passa mais por "resto zero"); os itens fora do convênio ficam com o preço que o cliente viu e pagou (H3), conferido
--      pelo provedor;
--    - sem cobrança online (resto zero): a fatura do valor inteiro e cada item no preço do cardápio do delivery de agora
--      (é a mesma transação do "Pagar");
--    - com fatura da empresa (achado 1): a fatura continua conferindo com os itens do pedido (2b).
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

-- 5. As funções novas: nenhuma para PUBLIC; o aplicativo e o worker executam (como todas, decisão 0053). A loja não
--    chama nenhuma: elas rodam dentro da conferência da fatura e dos gatilhos, com as permissões do dono.
REVOKE ALL ON FUNCTION loja_preco_do_item(integer, jsonb), loja_item_no_preco_do_cardapio(integer), loja_fatura_confere_no_envio(integer),
  pedido_item_do_pedido_online() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION loja_preco_do_item(integer, jsonb), loja_item_no_preco_do_cardapio(integer), loja_fatura_confere_no_envio(integer),
      pedido_item_do_pedido_online() TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION loja_preco_do_item(integer, jsonb), loja_item_no_preco_do_cardapio(integer), loja_fatura_confere_no_envio(integer),
      pedido_item_do_pedido_online() TO erp_worker;
  END IF;
END $$;
