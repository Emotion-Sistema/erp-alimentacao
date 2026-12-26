-- Portão 3, revisão de segurança da área pública (parte A, achados M2 e M5).
--
-- M2: o papel da loja pública (erp_loja) gravava o "pago" da cobrança online (a consulta do cartão logo depois de cobrar e o
--     "Simular pagamento" rodavam no processo da loja). Com o processo da loja comprometido, um pagamento inventado punha o
--     pedido na cozinha de graça, porque o gatilho da rodada (0077) confia no "pago" gravado. Agora:
--     1. quem confirma é só o worker (consulta ao provedor) ou a rota do aviso assinado na gestão. A loja só PEDE a
--        conferência (conferir_pedido_em) e espera a resposta;
--     2. o banco recusa, quando quem grava é a loja (ou o totem), o "pago", o "a devolver" e o "devolvido", e qualquer
--        gravação do pagamento do provedor (identificador, valor pago, hora) e da hora da consulta. Sem o "pago", o gatilho
--        da 0077 não deixa a rodada ir para a cozinha e o gatilho do Pago sem caixa (0077) não aceita o Pago.
-- M5: a chave do carrinho ficava em texto em loja_pedido.chave e servia como senha do pedido (o "Pagar" repetido devolvia um
--     link novo, o primeiro nome e o endereço para qualquer corpo). Agora:
--     1. só o RESUMO da chave fica gravado (loja_chave_resumo; o código calcula o mesmo). Os pedidos que já existem passam
--        ao resumo aqui (é a única mudança na linha; nada mais muda);
--     2. o "Pagar" repetido só vale com o MESMO corpo: o resumo do corpo (com a chave e a conta, calculado no servidor) fica
--        em loja_pedido.corpo_resumo; corpo diferente recebe 409 sem dado nenhum.

-- 1. A conferência pedida pela loja: a hora em que a loja pediu ao worker que consultasse o provedor agora (o cartão logo
--    depois de cobrar; o "Simular pagamento" da homologação). O worker consulta e limpa (nulo: respondida ou nunca pedida).
ALTER TABLE loja_pagamento ADD COLUMN conferir_pedido_em timestamptz;
CREATE INDEX loja_pagamento_conferir_pedido ON loja_pagamento (conferir_pedido_em) WHERE conferir_pedido_em IS NOT NULL;

-- 2. O que a loja pública e o totem gravam na cobrança online. Sem SECURITY DEFINER de propósito: o usuário corrente tem de
--    ser o de quem grava (como os gatilhos da 0077 e da 0083). As funções do sistema (SECURITY DEFINER) rodam como o dono.
CREATE FUNCTION loja_pagamento_so_o_provedor_confirma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('erp_loja', 'erp_totem') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'criando' OR NEW.id_pagamento IS NOT NULL OR NEW.valor_pago_centavos IS NOT NULL OR NEW.pago_em IS NOT NULL
       OR NEW.conferida_em IS NOT NULL THEN
      RAISE EXCEPTION 'A loja pública só cria a cobrança online em "criando": quem confirma é o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id_pagamento IS DISTINCT FROM OLD.id_pagamento OR NEW.valor_pago_centavos IS DISTINCT FROM OLD.valor_pago_centavos
     OR NEW.pago_em IS DISTINCT FROM OLD.pago_em OR NEW.conferida_em IS DISTINCT FROM OLD.conferida_em THEN
    RAISE EXCEPTION 'A loja pública não grava o pagamento do provedor nem a consulta a ele.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A loja só leva a cobrança ao "aguardando" (o provedor gerou ou recebeu) e às saídas sem dinheiro: "falhou" (o provedor
  -- não gerou, ou a operadora recusou na hora), "expirado" (venceu sem pagar) e "incerto" (o provedor não respondeu: o
  -- worker continua consultando). Nunca "pago", "a devolver" nem "devolvido": esses só com o pagamento do provedor.
  IF NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou', 'expirado', 'incerto') THEN
    RAISE EXCEPTION 'A loja pública não confirma pagamento online: só o aviso assinado do provedor ou a consulta do worker.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_so_o_provedor_confirma() FROM PUBLIC;
-- O nome do gatilho começa por "a_": os gatilhos BEFORE rodam em ordem alfabética, e este roda antes do
-- loja_pagamento_so_avanca (a recusa da loja vem primeiro, com a frase certa, sem ler outras tabelas).

CREATE TRIGGER loja_pagamento_a_loja_nao_confirma BEFORE INSERT OR UPDATE ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_so_o_provedor_confirma();

-- 3. O resumo da chave do carrinho: SHA-256 de "loja_pedido_chave:" + chave, em base64url sem "=" (43 caracteres; cabe na
--    regra da coluna). A chave tem pelo menos 20 caracteres sorteados no aparelho: o resumo não a revela.
CREATE FUNCTION loja_chave_resumo(p_chave text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT translate(rtrim(encode(sha256(convert_to('loja_pedido_chave:' || p_chave, 'UTF8')), 'base64'), '='), '+/', '-_')
$$;

-- Os pedidos que já existem passam ao resumo (a única mudança de linha permitida, aqui, com o gatilho do "só inserção"
-- desligado só nesta migração). Resumo de resumo não acontece: cada linha passa uma vez, nesta migração.
ALTER TABLE loja_pedido DISABLE TRIGGER loja_pedido_imutavel;
UPDATE loja_pedido SET chave = loja_chave_resumo(chave);
ALTER TABLE loja_pedido ENABLE TRIGGER loja_pedido_imutavel;

-- 4. O resumo do corpo do "Pagar" (calculado no servidor com a chave em texto, a conta e o corpo validado): o "Pagar"
--    repetido só devolve o pedido com o mesmo corpo. Nulo nos pedidos de antes desta migração (o "Pagar" repetido deles
--    recebe 409 sem dado) e nos do totem.
ALTER TABLE loja_pedido ADD COLUMN corpo_resumo text CHECK (corpo_resumo ~ '^[A-Za-z0-9_-]{43}$');

-- 5. O carrinho do Clube (0100) procura o pedido da chave pelo resumo.
CREATE OR REPLACE FUNCTION clube_carrinho_guardar(p_conta integer, p_chave text, p_itens jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_conta IS NULL OR p_chave IS NULL OR p_chave !~ '^[A-Za-z0-9_-]{8,100}$' OR p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array'
     OR jsonb_array_length(p_itens) > 30 THEN
    RAISE EXCEPTION 'Carrinho do Clube em formato inválido: nada é guardado.' USING ERRCODE = 'check_violation';
  END IF;
  -- A mesma trava do "Pagar" para esta chave (revisão do PR 401, item 6): um "Pagar" em andamento com a chave termina antes
  -- (e o carrinho fica como estava), ou este guardar termina antes do "Pagar" gravar o pedido. Depois, uma volta por conta
  -- (dois aparelhos ao mesmo tempo não passam juntos do teto). O "Pagar" não pega a trava da conta: sem espera cruzada.
  -- Desde a 0132, a trava é pelo RESUMO da chave (a mesma do "Pagar" e do link novo da conta).
  PERFORM pg_advisory_xact_lock(hashtext('loja_pedido:' || loja_chave_resumo(p_chave)));
  PERFORM pg_advisory_xact_lock(hashtext('clube_carrinho:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  -- O carrinho que já virou pedido (o "Pagar" gravou o pedido com o resumo desta chave; 0132) fica como estava.
  IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = loja_chave_resumo(p_chave)) THEN
    RETURN false;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('produtoId', (x.e ->> 'produtoId')::integer, 'quantidade', (x.e ->> 'quantidade')::integer) ORDER BY x.n)
    INTO v
  FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS x(e, n)
  WHERE jsonb_typeof(x.e) = 'object'
    AND jsonb_typeof(x.e -> 'produtoId') = 'number' AND (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$'
    AND jsonb_typeof(x.e -> 'quantidade') = 'number' AND (x.e ->> 'quantidade') ~ '^[1-9][0-9]?$'
    AND EXISTS (SELECT 1 FROM produto p WHERE p.id = (x.e ->> 'produtoId')::integer);
  IF v IS NULL THEN
    RETURN false;
  END IF;
  -- O carrinho "fantasma" (revisão do PR 401, item 1): depois de um "Pagar", a loja continua com os mesmos itens numa chave
  -- nova. Um carrinho NOVO com exatamente os mesmos produtos e quantidades do último pedido da conta feito nas últimas 2
  -- horas (qualquer situação: pago, esperando o pagamento ou não pago, porque esse já aparece como "chegou ao Pagar") não é
  -- guardado. Compara a soma por produto, sem os prêmios do Clube (que não vão no carrinho guardado).
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT jsonb_object_agg(t.k, t.q) FROM (SELECT x.e ->> 'produtoId' AS k, sum((x.e ->> 'quantidade')::integer) AS q
                                                  FROM jsonb_array_elements(v) AS x(e) GROUP BY 1) t)
       = (SELECT (SELECT jsonb_object_agg(t.k, t.q) FROM (
                    SELECT i.produto_id::text AS k, sum(i.quantidade) AS q
                    FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id
                    WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL
                      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
                    GROUP BY 1) t)
          FROM loja_pedido o
          WHERE o.conta_id = p_conta AND o.criado_em > clock_timestamp() - interval '2 hours'
          ORDER BY o.id DESC LIMIT 1) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT count(*) FROM clube_carrinho c WHERE c.conta_id = p_conta) >= clube_carrinhos_por_conta() THEN
    RETURN false;
  END IF;
  INSERT INTO clube_carrinho AS c (conta_id, chave, itens) VALUES (p_conta, p_chave, v)
  ON CONFLICT (conta_id, chave) DO UPDATE SET itens = EXCLUDED.itens, mudou_em = clock_timestamp()
    WHERE c.itens IS DISTINCT FROM EXCLUDED.itens;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) FROM PUBLIC;
