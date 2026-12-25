-- Totem de autoatendimento, PR T2a: pagar antes do preparo (decisão 0066, itens 2, 3 e 5; H7; H36; hipóteses H38 a H46).
-- O pedido do totem usa o MESMO motor do pedido online (loja_pedido + loja_pagamento: chave do carrinho, reserva, só vai para
-- a cozinha com a confirmação autenticada do provedor, uma baixa, devolução automática), generalizado por um campo
-- `ponto_de_venda` ('online' | 'totem') e o totem que fez o pedido. Nada é copiado. Diferenças do totem, conferidas aqui:
--   - canal `loja` (preço e horário da loja, H1/H2), comer aqui (`balcao`) ou levar (`retirada`) (H3), sem mesa e sem taxa de
--     serviço; sem conta, desconto, convênio, Clube, taxa de entrega, endereço ou telefone (H45; a conta do app entra na T3b);
--   - feito por um totem pareado e não revogado, da mesma unidade do pedido, com o autor técnico `sistema.totem` (H39);
--   - só produto marcado "vende no totem" (H7; coluna nova no produto, ligada por padrão), cada item no preço da loja (o preço
--     versionado no item diz canal "loja") e a soma dos itens igual ao total;
--   - SEM liberação sem saldo (decisão 0066, item 3): o banco recusa a liberação do supervisor e a ida para a cozinha com
--     falta no movimento de estoque;
--   - o caixa não marca Pago no pedido do totem (só o provedor; o caixa também não o vê como conta aberta, no código);
--   - o papel do totem (`erp_totem`) só grava pedido do totem, só com o autor técnico do totem, só cancela pedido do totem que
--     não foi para a cozinha, e nunca confirma pagamento (só leva a cobrança a "aguardando" ou a "falhou").
-- Nada se apaga (RC-17). A reversão (.down.sql) recusa se houver pedido do totem ou produto desmarcado.

-- 1. "Vende no totem" por produto (H7): ligado por padrão para todos (o totem só vende o que também está à venda na loja).
ALTER TABLE produto ADD COLUMN vende_no_totem boolean NOT NULL DEFAULT true;

-- 2. O ponto de venda do pedido do motor "pagar antes do preparo" e o totem que o fez.
ALTER TABLE loja_pedido ADD COLUMN ponto_de_venda text NOT NULL DEFAULT 'online' CHECK (ponto_de_venda IN ('online', 'totem'));
ALTER TABLE loja_pedido ADD COLUMN totem_id integer REFERENCES totem (id);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_totem CHECK ((ponto_de_venda = 'totem') = (totem_id IS NOT NULL)) NOT VALID;
-- O pedido do totem retira no balcão, sem nada do delivery nem da conta (H45).
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND conta_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND clube_pontos = 0 AND clube_pontos_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos)) NOT VALID;
-- As duas regras nascem NOT VALID e são validadas em seguida (revisão do PR T2a, BAIXO 9): a validação lê a tabela sem travar a
-- gravação. As migrações rodam numa transação só (migrar.ts): o CREATE INDEX abaixo é o comum (não CONCURRENTLY, que não roda
-- dentro de transação); a tabela é pequena (um pedido online por linha) e a migração roda com a loja parada para atualizar.
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_totem;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;
-- Os limites por aparelho (H40) contam os pedidos de cada totem na última hora.
CREATE INDEX loja_pedido_do_totem ON loja_pedido (totem_id, criado_em) WHERE totem_id IS NOT NULL;

-- 3. O autor técnico do totem (criado na 0118), sem o papel do totem ler o cadastro da equipe (como loja_autor_tecnico).
CREATE FUNCTION totem_autor_tecnico() RETURNS TABLE (id integer, nome text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.nome FROM usuario u WHERE u.login = 'sistema.totem'
$$;

-- 3b. O preço de cada item no cardápio da LOJA (revisão do PR T2a, ALTO 1): a mesma conta das funções do delivery (migração
--     0078: loja_preco_do_item e loja_item_no_preco_do_cardapio), com os preços da loja (o preço do produto, o acréscimo do
--     tamanho, o preço do adicional e o acréscimo da opção do combo, sem os do delivery). Conferido quando o pedido do totem é
--     gravado (depois, o preço fica congelado, H48).
CREATE FUNCTION totem_preco_do_item(p_produto integer, p_escolha jsonb) RETURNS bigint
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
  SELECT p.id, p.ativo, p.combo, p.preco_centavos::bigint AS base INTO pr FROM produto p WHERE p.id = p_produto;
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
    SELECT z.acrescimo_centavos INTO x FROM produto_tamanho z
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
         coalesce(sum(a.preco_centavos * e.q), 0) AS soma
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
  -- tem tamanhos ativos); soma o acréscimo de cada opção na loja.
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
         coalesce(sum(o.acrescimo_centavos), 0) AS soma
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

-- A versão do preço gravada no item (o que a equipe vê no detalhe do pedido) tem de ser IGUAL à remontada aqui pelo banco, com
-- os nomes (3ª revisão do PR T2a, BAIXO 6): o produto de cada parte do combo, o nome da parte, do tamanho e do adicional; não só
-- os números. As listas comparadas sem a ordem (a do combo segue as partes do produto).
CREATE FUNCTION totem_item_no_preco_da_loja(p_item integer) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i record;
DECLARE pv jsonb;
DECLARE es jsonb;
DECLARE esperado bigint;
DECLARE topo jsonb;
BEGIN
  SELECT x.produto_id, x.quantidade, x.escolha, x.preco, x.unitario_centavos, x.total_centavos, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = p_item;
  IF NOT FOUND OR i.unitario_centavos IS NULL OR i.canal <> 'loja' THEN
    RETURN false;
  END IF;
  esperado := totem_preco_do_item(i.produto_id, i.escolha);
  IF esperado IS NULL OR i.unitario_centavos::bigint <> esperado OR i.total_centavos::bigint <> i.unitario_centavos::bigint * i.quantidade THEN
    RETURN false;
  END IF;
  -- A escolha é válida (a função acima deu preço): daqui em diante os ids da escolha existem e estão ativos.
  pv := i.preco;
  es := i.escolha;
  IF jsonb_typeof(pv) IS DISTINCT FROM 'object' OR jsonb_typeof(pv -> 'adicionais') IS DISTINCT FROM 'array' OR jsonb_typeof(pv -> 'combo') IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  -- O topo (tudo menos as duas listas): canal, unitário, preço base e o tamanho com o nome.
  SELECT jsonb_build_object('ok', true, 'canal', 'loja', 'unitarioCentavos', esperado, 'baseCentavos', p.preco_centavos,
           'tamanho', (SELECT jsonb_build_object('id', z.id, 'nome', z.nome, 'acrescimoCentavos', z.acrescimo_centavos) FROM produto_tamanho z
                         WHERE jsonb_typeof(es -> 'tamanhoId') = 'number' AND z.produto_id = p.id AND z.id = (es ->> 'tamanhoId')::numeric))
    INTO topo FROM produto p WHERE p.id = i.produto_id;
  IF (pv - 'adicionais' - 'combo') IS DISTINCT FROM topo THEN
    RETURN false;
  END IF;
  -- Os adicionais: os da escolha, cada um com o nome, o grupo e o preço de agora na loja.
  IF (SELECT coalesce(jsonb_agg(x ORDER BY x), '[]') FROM jsonb_array_elements(pv -> 'adicionais') x)
     IS DISTINCT FROM
     (SELECT coalesce(jsonb_agg(y ORDER BY y), '[]') FROM (
        SELECT jsonb_build_object('id', a.id, 'nome', a.nome, 'grupoId', a.grupo_id, 'quantidade', (e ->> 'quantidade')::numeric,
                                  'unitarioCentavos', a.preco_centavos, 'totalCentavos', a.preco_centavos * (e ->> 'quantidade')::numeric) AS y
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(es -> 'adicionais') = 'array' THEN es -> 'adicionais' ELSE '[]' END) e
        JOIN adicional a ON a.id = (e ->> 'id')::numeric) t) THEN
    RETURN false;
  END IF;
  -- O combo: as opções da escolha, cada uma com o nome da parte, o produto (id e nome), o tamanho da opção e o acréscimo na loja.
  IF (SELECT coalesce(jsonb_agg(x ORDER BY x), '[]') FROM jsonb_array_elements(pv -> 'combo') x)
     IS DISTINCT FROM
     (SELECT coalesce(jsonb_agg(y ORDER BY y), '[]') FROM (
        SELECT jsonb_build_object('parteId', cp.id, 'parte', cp.nome, 'opcaoId', o.id, 'produtoId', op.id, 'produto', op.nome,
                                  'tamanhoId', z.id, 'tamanho', z.nome, 'acrescimoCentavos', o.acrescimo_centavos) AS y
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(es -> 'combo') = 'array' THEN es -> 'combo' ELSE '[]' END) e
        JOIN combo_parte cp ON cp.id = (e ->> 'parteId')::numeric
        JOIN combo_opcao o ON o.id = (e ->> 'opcaoId')::numeric
        JOIN produto op ON op.id = o.produto_id
        LEFT JOIN produto_tamanho z ON z.id = o.tamanho_id) t) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

-- 4. O pedido do totem confere com o totem, o pedido e os itens (SECURITY DEFINER: o papel do totem não lê o cadastro dos
--    totens). Chamada pelo gatilho do loja_pedido; levanta erro com a frase do que não confere.
CREATE FUNCTION totem_pedido_confere(p_pedido integer, p_totem integer, p_subtotal integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record;
DECLARE p record;
DECLARE n record;
BEGIN
  SELECT x.unidade_id, x.pareado_em, x.revogado_em INTO t FROM totem x WHERE x.id = p_totem FOR SHARE;
  IF NOT FOUND OR t.pareado_em IS NULL OR t.revogado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Totem não pareado ou revogado: o pedido do totem não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.unidade_id, x.canal, x.tipo, x.mesa, x.servico_porcento, x.aberto_por INTO p FROM pedido x WHERE x.id = p_pedido;
  IF NOT FOUND OR p.canal <> 'loja' OR p.tipo NOT IN ('balcao', 'retirada') OR p.mesa IS NOT NULL OR p.servico_porcento <> 0
     OR p.unidade_id <> t.unidade_id OR p.aberto_por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
    RAISE EXCEPTION 'O pedido do totem é do canal da loja (comer aqui ou levar), da unidade do totem e aberto pelo totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p_pedido AND r.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p_pedido)
     OR EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'O pedido do totem nasce antes de ir para a cozinha e antes de qualquer pagamento.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) AS itens, count(*) FILTER (WHERE NOT pr.vende_no_totem) AS fora,
         count(*) FILTER (WHERE NOT totem_item_no_preco_da_loja(i.id)) AS ruins,
         coalesce(sum(i.total_centavos), 0) AS soma
    INTO n
    FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
    WHERE r.pedido_id = p_pedido AND i.removido_em IS NULL;
  IF n.itens = 0 THEN
    RAISE EXCEPTION 'O pedido do totem precisa de pelo menos um item.' USING ERRCODE = 'check_violation';
  END IF;
  IF n.fora > 0 THEN
    RAISE EXCEPTION 'Produto que não vende no totem não entra no pedido do totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF n.ruins > 0 OR n.soma <> p_subtotal THEN
    RAISE EXCEPTION 'O preço de um item do totem não é o da loja (ou o total não é a soma dos itens).' USING ERRCODE = 'check_violation';
  END IF;
END $$;

-- 4b. Quem grava qual ponto de venda: o papel do totem só o totem, o papel da loja pública só o online. Sem SECURITY DEFINER
--     de propósito (o usuário corrente é o de quem grava); a conferência do totem vai pela função acima.
CREATE FUNCTION loja_pedido_ponto_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' AND NEW.ponto_de_venda <> 'totem' THEN
    RAISE EXCEPTION 'O totem só grava pedido do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'erp_loja' AND NEW.ponto_de_venda <> 'online' THEN
    RAISE EXCEPTION 'A loja online só grava pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.ponto_de_venda = 'totem' THEN
    PERFORM totem_pedido_confere(NEW.pedido_id, NEW.totem_id, NEW.subtotal_centavos);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_ponto_confere BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_ponto_confere();

-- 5. O papel do totem só abre pedido do canal da loja (comer aqui ou levar), sem mesa, com o autor técnico do totem.
CREATE FUNCTION pedido_aberto_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NEW.canal <> 'loja' OR NEW.tipo NOT IN ('balcao', 'retirada') OR NEW.mesa IS NOT NULL OR NEW.servico_porcento <> 0
       OR NEW.aberto_por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
      RAISE EXCEPTION 'O totem só abre pedido para comer aqui ou levar, com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_aberto_pelo_totem BEFORE INSERT ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_aberto_pelo_totem();

-- 5b. ... e todo pedido que o papel do totem abre termina a transação como pedido do totem, COM a cobrança (revisão do PR T2a,
--     ALTO 2a; 3ª revisão, MÉDIO 2, S8): nada de pedido "fantasma" sem loja_pedido (que não espera o Pix e apareceria para a
--     equipe), nem pedido do totem sem cobrança segurando o estoque fora do limite de 2 esperando o Pix. No fim da transação.
CREATE FUNCTION pedido_do_totem_tem_loja_pedido() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user <> 'erp_totem' THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.pedido_id = NEW.id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'O totem só abre pedido que vira pedido do totem (esperando o Pix, com a cobrança) na mesma transação.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_do_totem_tem_loja_pedido AFTER INSERT ON pedido
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pedido_do_totem_tem_loja_pedido();

-- 6. Sem liberação sem saldo no totem (decisão 0066, item 3: não há pessoa ao lado). A liberação do supervisor é recusada...
CREATE FUNCTION pedido_rodada_liberacao_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id WHERE r.id = NEW.rodada_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'Pedido do totem não é liberado sem saldo (não há pessoa ao lado): sem estoque, o pagamento volta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_liberacao_do_totem BEFORE INSERT ON pedido_rodada_liberacao FOR EACH ROW EXECUTE FUNCTION pedido_rodada_liberacao_do_totem();

-- 6b. ... e a ida para a cozinha com falta no movimento de estoque também (no fim da transação, como a 0077).
CREATE FUNCTION totem_rodada_sem_falta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RETURN NULL;
  END IF;
  SELECT y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada_liberacao l WHERE l.rodada_id = NEW.id)
     OR EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = r.movimento_id AND mi.faltou > 0) THEN
    RAISE EXCEPTION 'Pedido do totem só vai para a cozinha com todo o estoque (sem venda sem saldo).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER totem_rodada_sem_falta AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION totem_rodada_sem_falta();

-- 7. Só o provedor marca Pago no pedido do totem: nada de Pago do caixa (com sessão) nem sem a cobrança do totem.
CREATE FUNCTION pedido_pagamento_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.sessao_id IS NOT NULL OR NEW.loja_pagamento_id IS NULL)
     AND EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'Pedido do totem é pago só pelo provedor (o Pix da tela do totem): o caixa não marca Pago nele.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_pagamento_do_totem BEFORE INSERT ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION pedido_pagamento_do_totem();

-- 8. A cobrança pelo papel do totem: só a do pedido do totem, nascendo em "criando", e só leva a "aguardando" (o Pix gerado)
--    ou a "falhou" (o provedor não gerou, ou o cliente cancelou). Pago, vencido e a devolver são do provedor e do worker.
CREATE FUNCTION loja_pagamento_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'O totem só mexe na cobrança do pedido do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (TG_OP = 'INSERT' AND NEW.estado <> 'criando')
       OR (TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou')) THEN
      RAISE EXCEPTION 'O totem não confirma pagamento: só o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- O prazo do Pix do totem (H36: 15 minutos), com 1 minuto de folga para o provedor responder, contado da hora em que o
    -- banco gravou a cobrança (4ª revisão do PR T2a, MÉDIO): o worker só encerra depois deste prazo, então um prazo longo
    -- seguraria a vaga dos 2 esperando o Pix.
    IF TG_OP = 'UPDATE' AND NEW.expira_em IS NOT NULL AND NEW.expira_em > OLD.criado_em + interval '16 minutes' THEN
      RAISE EXCEPTION 'O Pix do totem vale no máximo 15 minutos.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- A hora do encerramento é a do banco (4ª revisão, BAIXO 1): o totem não grava outro horário.
    IF TG_OP = 'UPDATE' AND NEW.encerrado_em IS DISTINCT FROM OLD.encerrado_em
       AND (NEW.encerrado_em IS NULL OR abs(extract(epoch FROM NEW.encerrado_em - clock_timestamp())) > 60) THEN
      RAISE EXCEPTION 'O totem grava só a hora do banco.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_pelo_totem BEFORE INSERT OR UPDATE ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_pelo_totem();

-- 9. O fim do pedido pelo totem: só "cancelado", só com o autor técnico do totem (o papel do totem)...
CREATE FUNCTION pedido_fim_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NEW.situacao <> 'cancelado' OR NEW.por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
      RAISE EXCEPTION 'O totem só cancela pedido, com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_fim_pelo_totem BEFORE INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION pedido_fim_pelo_totem();

-- 9b. ... e o autor técnico do totem (por qualquer papel: o worker encerra o Pix vencido) só encerra pedido do totem, nunca
--     "fechado" (quem fecha é o Pago com o Entregue), nunca o que já foi para a cozinha e nunca com Pago em pé. No fim da
--     transação, como a 0083.
CREATE FUNCTION pedido_fim_do_totem_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
    RETURN NULL;
  END IF;
  IF NEW.situacao <> 'cancelado' OR NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'O totem só cancela pedido do totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada') THEN
    RAISE EXCEPTION 'O totem não cancela pedido que já foi para a cozinha (só a gerência cancela, com a devolução).' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id
               AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RAISE EXCEPTION 'O totem não cancela pedido pago.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_fim_do_totem_confere AFTER INSERT ON pedido_fim
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pedido_fim_do_totem_confere();

-- 9c. O papel do totem só mexe no PRÓPRIO pedido (revisão do PR T2a, A1): nos itens, nas rodadas, no histórico da rodada e na
--     reserva de estoque, só do pedido aberto pelo autor técnico do totem (e que não é online); o saldo e o item do estoque, o
--     papel do totem só trava (FOR UPDATE), nunca muda. Os outros papéis passam direto (um teste do usuário corrente).
--     Na reserva (3ª revisão do PR T2a, MÉDIO 2; 4ª revisão, MÉDIO), além disso:
--       'reservar' (a rodada): SÓ no pedido nascido NESTA transação (o domínio só reserva dentro do "Pagar"); depois, nunca
--                  mais (nada de reservar de novo quando a reserva vence); e sem outra reserva ativa na mesma rodada;
--       'reserva_nova' (a reserva): a linha (quanto de cada insumo) só entra na reserva nascida nesta transação;
--       'soltar' (a reserva): só depois de a cobrança do pedido deixar de esperar o Pix (cancelar, Pix não gerado).
CREATE FUNCTION totem_alvo_proprio(p_tipo text, p_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pedido p
    WHERE p.id = CASE
                   WHEN p_tipo = 'pedido' THEN p_id
                   WHEN p_tipo IN ('rodada', 'reservar') THEN (SELECT r.pedido_id FROM pedido_rodada r WHERE r.id = p_id)
                   WHEN p_tipo IN ('reserva', 'reserva_nova', 'soltar') THEN
                     (SELECT r.pedido_id FROM estoque_reserva e JOIN pedido_rodada r ON r.id = e.rodada_id WHERE e.id = p_id)
                 END
      AND p.aberto_por = (SELECT a.id FROM totem_autor_tecnico() a)
      AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda <> 'totem')
      -- Já é pedido do totem, ou nasceu NESTA transação (o "Pagar" grava o pedido, os itens e a reserva antes do loja_pedido;
      -- revisão do PR T2a, ALTO 2c): um pedido do autor do totem largado sem loja_pedido não recebe nada.
      AND (EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda = 'totem') OR p.xmin = xid(pg_current_xact_id()))
      AND CASE
            WHEN p_tipo = 'reservar' THEN
              p.xmin = xid(pg_current_xact_id())
              AND NOT EXISTS (SELECT 1 FROM estoque_reserva e WHERE e.rodada_id = p_id AND e.expira_em > clock_timestamp()
                                AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = e.id))
            WHEN p_tipo = 'reserva_nova' THEN
              EXISTS (SELECT 1 FROM estoque_reserva e WHERE e.id = p_id AND e.xmin = xid(pg_current_xact_id()))
            WHEN p_tipo = 'soltar' THEN
              NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
                            WHERE o.pedido_id = p.id AND lp.estado IN ('criando', 'aguardando'))
            ELSE true
          END)
$$;
CREATE FUNCTION totem_so_o_proprio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
DECLARE autor integer;
DECLARE autor_ok boolean := true;
BEGIN
  IF current_user <> 'erp_totem' THEN
    RETURN NEW;
  END IF;
  -- As contas sob trava (uma reserva ativa por rodada, 2 esperando o Pix) só valem em READ COMMITTED: cada comando vê o que
  -- as outras transações já gravaram depois da trava (3ª revisão do PR T2a, MÉDIO 3).
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O totem grava só em READ COMMITTED.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  autor := (SELECT a.id FROM totem_autor_tecnico() a);
  CASE TG_TABLE_NAME
    WHEN 'estoque_saldo' THEN
      RAISE EXCEPTION 'O totem não muda o estoque (só reserva o do próprio pedido).' USING ERRCODE = 'insufficient_privilege';
    WHEN 'estoque_item' THEN
      -- O item do estoque que ainda não existe nasce vazio (revisão do PR T2a, MÉDIO 3); mudar, nunca.
      IF TG_OP <> 'INSERT' OR NEW.quantidade <> 0 OR NEW.valor_centavos <> 0 OR NEW.ultimo_custo_centavos IS NOT NULL OR NEW.ultimo_custo_quantidade IS NOT NULL THEN
        RAISE EXCEPTION 'O totem não muda o estoque (só reserva o do próprio pedido).' USING ERRCODE = 'insufficient_privilege';
      END IF;
      ok := true;
    WHEN 'pedido_item' THEN
      -- Quem lançou é sempre o autor técnico do totem (RC-17; 3ª revisão, MÉDIO 2), também ao tirar o item.
      autor_ok := NEW.lancado_por IS NOT DISTINCT FROM autor AND (NEW.removido_por IS NULL OR NEW.removido_por = autor);
      ok := totem_alvo_proprio('rodada', NEW.rodada_id) AND (TG_OP = 'INSERT' OR totem_alvo_proprio('rodada', OLD.rodada_id));
    WHEN 'pedido_rodada' THEN
      -- A rodada do totem nasce aberta e o totem nunca a muda: o envio para a cozinha é da gestão e do worker, depois do Pix
      -- confirmado (revisão do PR T2a, ALTO 2b).
      IF (TG_OP = 'INSERT' AND NEW.estado <> 'aberta') OR (TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado) THEN
        RAISE EXCEPTION 'O totem não envia pedido para a cozinha (só o pagamento confirmado envia).' USING ERRCODE = 'insufficient_privilege';
      END IF;
      IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'O totem não muda a rodada depois de aberta.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      autor_ok := NEW.criada_por IS NOT DISTINCT FROM autor;
      ok := totem_alvo_proprio('pedido', NEW.pedido_id);
    WHEN 'pedido_rodada_evento' THEN
      autor_ok := NEW.por IS NOT DISTINCT FROM autor;
      ok := totem_alvo_proprio('rodada', NEW.rodada_id);
    WHEN 'estoque_reserva' THEN
      -- (Mudar a reserva, ninguém muda: estoque_reserva_imutavel.)
      autor_ok := NEW.por IS NOT DISTINCT FROM autor;
      IF NEW.expira_em > clock_timestamp() + interval '25 minutes' THEN
        RAISE EXCEPTION 'A reserva do totem dura no máximo 25 minutos.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      -- Só a transação que criou o pedido reserva (e ninguém mais vê a rodada antes do fim dela): uma ativa por rodada é
      -- conferida aqui mesmo, sem trava.
      ok := totem_alvo_proprio('reservar', NEW.rodada_id);
    WHEN 'estoque_reserva_linha' THEN
      ok := totem_alvo_proprio('reserva_nova', NEW.reserva_id);
    WHEN 'estoque_reserva_fim' THEN
      IF NEW.situacao <> 'solta' THEN
        RAISE EXCEPTION 'O totem só solta a reserva.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      autor_ok := NEW.por IS NOT DISTINCT FROM autor;
      ok := totem_alvo_proprio('soltar', NEW.reserva_id);
    ELSE
      ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O totem só mexe no próprio pedido.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Quem gravou é sempre o autor técnico do totem (RC-17; 3ª revisão do PR T2a, MÉDIO 2): no item (também ao tirar), na
  -- rodada, no histórico da rodada, na reserva e no fim da reserva.
  IF NOT autor_ok THEN
    RAISE EXCEPTION 'O totem grava só com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON pedido_item FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON pedido_rodada FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON pedido_rodada_evento FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON estoque_reserva FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON estoque_reserva_linha FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON estoque_reserva_fim FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON estoque_saldo FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON estoque_item FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();

-- 9d. O que o totem lê do próprio pedido, pelas funções do banco (o papel do totem não lê a chave, o contato, o nome, as
--     observações nem a cobrança dos outros; revisão do PR T2a, A1): a cobrança do totem, a chave do carrinho já usada (só se
--     é de um pedido do totem e de qual totem; a do online responde vazia) e os pedidos do totem na última hora (H40).
CREATE FUNCTION totem_cobranca(p_token_resumo text, p_cobranca integer)
RETURNS TABLE (id integer, pedido_id integer, estado text, motivo text, valor_centavos integer, copia_e_cola text, expira_em timestamptz,
               pago_em timestamptz, txid text, fim text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT lp.id, o.pedido_id, lp.estado, lp.motivo, lp.valor_centavos, lp.copia_e_cola, lp.expira_em, lp.pago_em, lp.txid, f.situacao
  FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
  -- Só a cobrança do PRÓPRIO totem, achado pelo resumo do token do aparelho (revisão do PR T2a, MÉDIO 5), como as funções do
  -- aparelho: quem não tem o token do totem não lê a cobrança dele.
  JOIN totem t ON t.id = o.totem_id AND t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
  WHERE lp.id = p_cobranca AND o.ponto_de_venda = 'totem'
$$;
CREATE FUNCTION totem_chave_usada(p_chave text) RETURNS TABLE (totem_id integer, pagamento integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN o.ponto_de_venda = 'totem' THEN o.totem_id END,
         CASE WHEN o.ponto_de_venda = 'totem' THEN (SELECT lp.id FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) END
  FROM loja_pedido o WHERE o.chave = p_chave
$$;
CREATE FUNCTION totem_pedidos_na_hora(p_totem integer) RETURNS TABLE (abertos integer, na_hora integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) FILTER (WHERE lp.estado IN ('criando', 'aguardando'))::int,
         count(*) FILTER (WHERE lp.estado NOT IN ('falhou', 'expirado'))::int
  FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
  WHERE o.totem_id = p_totem AND o.ponto_de_venda = 'totem' AND o.criado_em > now() - interval '1 hour'
$$;

-- 9d2. No máximo 2 cobranças esperando o Pix por totem, também no banco (revisão do PR T2a, MÉDIO 5; H40), sob a mesma trava do
--      "Pagar" (dois ao mesmo tempo passam um de cada vez). Só em READ COMMITTED (3ª revisão, MÉDIO 3): em REPEATABLE READ a
--      conta usaria a foto tirada ANTES da trava e três ao mesmo tempo passariam.
CREATE FUNCTION totem_cobrancas_abertas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t integer;
BEGIN
  SELECT o.totem_id INTO t FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem';
  IF t IS NULL THEN
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A cobrança do totem só é gravada em READ COMMITTED (a conta dos que esperam o Pix tem de ver os outros).' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_pedido:' || t));
  IF (SELECT count(*) FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        WHERE o.totem_id = t AND o.ponto_de_venda = 'totem' AND lp.estado IN ('criando', 'aguardando')) >= 2 THEN
    RAISE EXCEPTION 'Já há 2 pedidos esperando o Pix neste totem.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_cobrancas_abertas BEFORE INSERT ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION totem_cobrancas_abertas();

-- 9e. O link de acompanhamento é só do pedido online (revisão do PR T2a, M1): o "Pagar" da loja com a chave de um pedido do
--     totem não abre um link para ele.
CREATE FUNCTION loja_pedido_link_so_online() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'online') THEN
    RAISE EXCEPTION 'Link de acompanhamento só de pedido online.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_link_so_online BEFORE INSERT ON loja_pedido_link FOR EACH ROW EXECUTE FUNCTION loja_pedido_link_so_online();

-- 10. Permissões. Nenhuma função nova para PUBLIC. O aplicativo e o worker executam todas (papeis-regras.ts); o papel do
--     totem, só as que ele chama (FUNCOES_DO_TOTEM: o autor técnico, a conferência do pedido e as leituras do próprio pedido). Se o papel do totem já existe,
--     aplica agora (a cada implantação o papeis.ts aplica de novo).
REVOKE ALL ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer), loja_pedido_ponto_confere(), pedido_aberto_pelo_totem(),
  pedido_rodada_liberacao_do_totem(), totem_rodada_sem_falta(), pedido_pagamento_do_totem(), loja_pagamento_pelo_totem(), pedido_fim_pelo_totem(),
  pedido_fim_do_totem_confere(), totem_alvo_proprio(text, bigint), totem_so_o_proprio(), totem_cobranca(text, integer), totem_chave_usada(text),
  totem_pedidos_na_hora(integer), loja_pedido_link_so_online(), totem_preco_do_item(integer, jsonb), totem_item_no_preco_da_loja(integer),
  pedido_do_totem_tem_loja_pedido(), totem_cobrancas_abertas() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer), totem_alvo_proprio(text, bigint),
      totem_cobranca(text, integer), totem_chave_usada(text), totem_pedidos_na_hora(integer) TO erp_totem;
  END IF;
END $$;
