-- 0115: Clube E-MOTION, o presente de desconto em produto também no pedido pelo QR Code da mesa (decisão 0072, parte 6a com a
-- parte 5e; responsável, 25/12/2026, "Recomendações ok"; hipóteses H198 a H208). Reversível (0115 down, recusada se já houver
-- presente escolhido ou usado pelo celular da mesa).
--
-- 1. A escolha (mesa_sessao_clube_presente): o membro ligado pelo celular da mesa, com a sessão da conta valendo nele, toca
--    "Usar um presente do Clube" (ou "Não usar"): só pela função da loja clube_mesa_presente, amarrada ao segredo do celular e
--    ao da sessão da conta. Um presente por membro na comanda (como "um por pedido" na loja, H128). Escolher NÃO gasta o
--    presente: a comanda desistida antes da cozinha não usa nada (o presente continua disponível, H202). Só de inserção (a
--    última linha vale; presente nulo = "Não usar"). Nunca pelo código do atendente: só o celular ligado tem a escolha.
-- 2. O uso (clube_presente_uso, o MESMO da 6a): no envio do atendente, o gatilho novo pedido_rodada_clube_presente (depois do
--    da 0112, que grava o dono e o desconto do Clube de cada item) grava o uso do presente escolhido, com a unidade, o preço, o
--    percentual e o desconto (o presente nunca muda: é a própria versão, H124). O uso é por presente e por conta, um de pé
--    (o índice único da 6a): na disputa com o "Pagar" da loja (ou com outra mesa da mesma conta), um passa; o envio nunca
--    falha por isso (ON CONFLICT: o presente fica de fora e a comanda segue com o desconto do Clube). Entrou na cozinha, não
--    volta (H127): cancelar ou devolver depois não devolve o presente.
-- 3. O valor: a unidade de maior preço entre os itens DO MEMBRO naquela rodada que valem (o produto, ou um produto da
--    categoria; sem os prêmios; as unidades do membro, H196), o percentual do preço dela, arredondado para baixo, nunca acima
--    do preço. O presente entra no "vale o maior" com o desconto do Clube do membro na comanda (H125): no envio, só entra se
--    for MAIOR que o desconto do Clube dele até ali (empate: o do Clube; o presente que não entrou fica guardado); entrou,
--    clube_mesa_descontos_por_conta dá a cada membro o maior dos dois (nunca os dois). Não soma com o desconto do caixa nem
--    com o convênio pago pela empresa (H173, H192): com um deles lançado antes do envio, o presente não entra (fica guardado);
--    lançado depois, ele substitui o do Clube e o do presente (o presente já foi para a cozinha: não volta, H127).
-- 4. "Só o atendente envia" e "só o caixa marca Pago" continuam; RC-01: o gatilho do envio só grava o uso do presente.

-- 1. A escolha do presente pelo celular da mesa.
CREATE TABLE mesa_sessao_clube_presente (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id     integer NOT NULL REFERENCES mesa_sessao_clube (id),
  -- Nulo: "Não usar" (desfaz a escolha antes do envio).
  presente_id integer REFERENCES clube_presente_desconto (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX mesa_sessao_clube_presente_link ON mesa_sessao_clube_presente (link_id, id);
CREATE TRIGGER mesa_sessao_clube_presente_so_insercao BEFORE UPDATE OR DELETE ON mesa_sessao_clube_presente FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_sessao_clube_presente_sem_truncate BEFORE TRUNCATE ON mesa_sessao_clube_presente FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_sessao_clube_presente_hora_do_banco BEFORE INSERT ON mesa_sessao_clube_presente FOR EACH ROW EXECUTE FUNCTION mesa_sessao_clube_hora_do_banco();
COMMENT ON TABLE mesa_sessao_clube_presente IS 'Clube (0072, H198): o presente escolhido pelo celular da mesa ligado ao Clube (a última linha vale). Só pela função clube_mesa_presente (loja).';

-- 2. O uso do presente pela mesa: o mesmo registro da 6a, com o celular ligado no lugar do pedido online.
ALTER TABLE clube_presente_uso ALTER COLUMN loja_pedido_id DROP NOT NULL;
ALTER TABLE clube_presente_uso ADD COLUMN mesa_link_id integer UNIQUE REFERENCES mesa_sessao_clube (id);
ALTER TABLE clube_presente_uso ADD CONSTRAINT clube_presente_uso_onde CHECK ((loja_pedido_id IS NULL) <> (mesa_link_id IS NULL));

-- O uso nunca se apaga, e a única mudança é o "desfeito", uma vez, com o resto igual (agora também o celular da mesa).
CREATE OR REPLACE FUNCTION clube_presente_uso_so_desfaz() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.desfeito_em IS NOT NULL OR NEW.desfeito_em IS NULL
     OR (NEW.id, NEW.presente_id, NEW.conta_id, NEW.loja_pedido_id, NEW.mesa_link_id, NEW.pedido_item_id, NEW.unitario_centavos, NEW.desconto_centavos, NEW.percentual_pb, NEW.em)
        IS DISTINCT FROM (OLD.id, OLD.presente_id, OLD.conta_id, OLD.loja_pedido_id, OLD.mesa_link_id, OLD.pedido_item_id, OLD.unitario_centavos, OLD.desconto_centavos, OLD.percentual_pb, OLD.em) THEN
    RAISE EXCEPTION 'Registro de clube_presente_uso não pode ser alterado nem apagado (RC-17): só desfeito, uma vez.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O uso pela mesa já foi para a cozinha: não se desfaz (H127, H202).
  IF OLD.mesa_link_id IS NOT NULL THEN
    RAISE EXCEPTION 'O presente usado pela mesa já foi para a cozinha: não volta.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- 3. O desconto do Clube da mesa SEM o presente (o corpo da 0112), para o "vale o maior" e a conta do presente.
CREATE FUNCTION clube_mesa_descontos_so_do_clube(p_pedido integer) RETURNS TABLE (pedido_item_id integer, conta_id integer, desconto_centavos integer)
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
REVOKE ALL ON FUNCTION clube_mesa_descontos_so_do_clube(integer) FROM PUBLIC;

-- O desconto do presente usado pela mesa, por conta: o do uso, nunca acima do preço da unidade, só com a unidade ainda na
-- comanda (as unidades do membro menos o cancelado) e sem desconto do caixa (H173).
CREATE FUNCTION clube_mesa_presentes_da_comanda(p_pedido integer) RETURNS TABLE (pedido_item_id integer, conta_id integer, link_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.pedido_item_id, l.conta_id, l.id, least(u.desconto_centavos, i.unitario_centavos)
  FROM clube_presente_uso u
  JOIN mesa_sessao_clube l ON l.id = u.mesa_link_id
  JOIN pedido_item i ON i.id = u.pedido_item_id
  JOIN pedido_item_clube k ON k.pedido_item_id = i.id
  WHERE l.pedido_id = p_pedido AND u.desfeito_em IS NULL AND i.unitario_centavos > 0
    AND least(k.quantidade, i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)) >= 1
    AND coalesce((SELECT d.tipo FROM pedido_desconto d WHERE d.pedido_id = p_pedido ORDER BY d.id DESC LIMIT 1), 'nenhum') = 'nenhum'
$$;
REVOKE ALL ON FUNCTION clube_mesa_presentes_da_comanda(integer) FROM PUBLIC;

-- A regra única do desconto da mesa (a conta do caixa, o celular e os pontos leem dela): por membro, o MAIOR entre o desconto
-- do Clube nos itens dele e o presente usado (empate: o do Clube; nunca os dois). Com o presente, a linha é a da unidade dele.
CREATE OR REPLACE FUNCTION clube_mesa_descontos_por_conta(p_pedido integer) RETURNS TABLE (pedido_item_id integer, conta_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH clube AS (
    SELECT * FROM clube_mesa_descontos_so_do_clube(p_pedido)
  ), vence AS (
    SELECT p.pedido_item_id, p.conta_id, p.desconto_centavos FROM clube_mesa_presentes_da_comanda(p_pedido) p
    WHERE p.desconto_centavos > coalesce((SELECT sum(c.desconto_centavos) FROM clube c WHERE c.conta_id = p.conta_id), 0)
  )
  SELECT x.pedido_item_id, x.conta_id, x.desconto_centavos FROM (
    SELECT c.pedido_item_id, c.conta_id, c.desconto_centavos FROM clube c WHERE NOT EXISTS (SELECT 1 FROM vence v WHERE v.conta_id = c.conta_id)
    UNION ALL
    SELECT v.pedido_item_id, v.conta_id, v.desconto_centavos FROM vence v
  ) x
  ORDER BY x.pedido_item_id
$$;

-- 4. A escolha pelo celular (loja). Recebe os dois segredos e acha tudo pelo resumo no banco; confere a sessão da conta
--    gravada e valendo para este celular (H191), o membro ativo, o Clube ligado, o presente que vale e que a conta ainda não
--    usou, e que este membro ainda não usou presente nesta comanda. Nulo: "Não usar". Respostas: escolhido, tirado.
--    Trava: o pedido.
CREATE FUNCTION clube_mesa_presente(p_segredo_mesa text, p_segredo_conta text, p_presente integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  l record;
BEGIN
  SELECT x.sessao_id, x.pedido_id INTO s FROM clube_mesa_sessao(p_segredo_mesa) x;
  IF s.sessao_id IS NULL THEN
    RAISE EXCEPTION 'Presente pela mesa sem o celular: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'presente_sem_mesa';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = s.pedido_id FOR UPDATE;
  SELECT x.id, x.conta_id INTO l FROM mesa_sessao_clube x WHERE x.sessao_id = s.sessao_id
    AND EXISTS (SELECT 1 FROM mesa_sessao_clube_acesso a JOIN cliente_sessao cs ON cs.id = a.cliente_sessao_id
                WHERE a.link_id = x.id AND p_segredo_conta IS NOT NULL AND cs.resumo = sha256(convert_to(p_segredo_conta, 'UTF8'))
                  AND cs.conta_id = x.conta_id AND cs.encerrada_em IS NULL AND cs.expira_em > now());
  IF l.id IS NULL OR clube_membro_ativo(l.conta_id) IS NULL
     OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'Presente pela mesa sem o membro do Clube neste celular: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'presente_sem_membro';
  END IF;
  -- Depois de "Confirmar com o atendente", o celular não muda a comanda até o atendente enviar ou devolver (como marcar e
  -- mudar itens, RC-20): a escolha do presente também (o servidor confere antes; o banco, de novo).
  IF (SELECT e.tipo FROM mesa_sessao_evento e WHERE e.sessao_id = s.sessao_id AND e.tipo IN ('encerrou', 'voltou', 'enviado') ORDER BY e.id DESC LIMIT 1) = 'encerrou' THEN
    RAISE EXCEPTION 'O celular pediu para confirmar com o atendente: a escolha do presente espera.' USING ERRCODE = 'check_violation', HINT = 'presente_encerrou';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_presente_uso u WHERE u.mesa_link_id = l.id) THEN
    RAISE EXCEPTION 'Este membro já usou um presente nesta comanda.' USING ERRCODE = 'check_violation', HINT = 'presente_ja_na_comanda';
  END IF;
  IF p_presente IS NULL THEN
    IF coalesce((SELECT e.presente_id IS NOT NULL FROM mesa_sessao_clube_presente e WHERE e.link_id = l.id ORDER BY e.id DESC LIMIT 1), false) THEN
      INSERT INTO mesa_sessao_clube_presente (link_id, presente_id) VALUES (l.id, NULL);
    END IF;
    RETURN 'tirado';
  END IF;
  IF NOT clube_presente_desconto_vale(p_presente)
     OR EXISTS (SELECT 1 FROM clube_presente_uso u WHERE u.presente_id = p_presente AND u.conta_id = l.conta_id AND u.desfeito_em IS NULL) THEN
    RAISE EXCEPTION 'Presente do Clube que não está disponível para esta conta.' USING ERRCODE = 'check_violation', HINT = 'presente_mudou';
  END IF;
  IF coalesce((SELECT e.presente_id FROM mesa_sessao_clube_presente e WHERE e.link_id = l.id ORDER BY e.id DESC LIMIT 1), 0) <> p_presente THEN
    INSERT INTO mesa_sessao_clube_presente (link_id, presente_id) VALUES (l.id, p_presente);
  END IF;
  RETURN 'escolhido';
END $$;
REVOKE ALL ON FUNCTION clube_mesa_presente(text, text, integer) FROM PUBLIC;

-- 4b. O presente do próprio celular (loja): o escolhido (ou o usado), o desconto do uso e se ele vale agora (é o maior e não
--     há desconto do caixa). Nada dos outros celulares.
CREATE FUNCTION clube_mesa_presente_da_sessao(p_segredo_mesa text) RETURNS TABLE (presente_id integer, usado boolean, desconto_centavos integer, vale boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH eu AS (
    SELECT l.id, l.conta_id, l.pedido_id FROM clube_mesa_sessao(p_segredo_mesa) s JOIN mesa_sessao_clube l ON l.sessao_id = s.sessao_id
  )
  SELECT u.presente_id, true, u.desconto_centavos,
    EXISTS (SELECT 1 FROM clube_mesa_presentes_da_comanda(eu.pedido_id) p WHERE p.link_id = eu.id
            AND p.desconto_centavos > coalesce((SELECT sum(c.desconto_centavos) FROM clube_mesa_descontos_so_do_clube(eu.pedido_id) c WHERE c.conta_id = eu.conta_id), 0))
  FROM eu JOIN clube_presente_uso u ON u.mesa_link_id = eu.id
  UNION ALL
  SELECT e.presente_id, false, NULL::integer, false
  FROM eu CROSS JOIN LATERAL (SELECT x.presente_id FROM mesa_sessao_clube_presente x WHERE x.link_id = eu.id ORDER BY x.id DESC LIMIT 1) e
  WHERE e.presente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clube_presente_uso u WHERE u.mesa_link_id = eu.id)
$$;
REVOKE ALL ON FUNCTION clube_mesa_presente_da_sessao(text) FROM PUBLIC;

-- 4c. As travas das contas no envio, todas de uma vez e em ordem (revisão do PR 427, 1): o gatilho da 0112 trava as contas
--     do primeiro envio (o limite do dia) e o do presente, as dos presentes escolhidos; uma depois da outra, em duas comandas
--     com as mesmas contas trocadas, a ordem se cruzaria (40P01). Este gatilho vem antes dos dois (pela ordem do nome) e trava
--     de uma vez, pela ordem do número da conta, todas as contas com celular ligado ao Clube que têm item nesta rodada; as
--     travas seguintes, na mesma transação, já são dela (a trava de transação vale de novo para quem já a tem).
CREATE FUNCTION pedido_rodada_clube_travas() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
BEGIN
  FOR k IN SELECT DISTINCT l.conta_id FROM pedido_item i JOIN mesa_sessao_clube l ON l.sessao_id = i.sessao_id
           WHERE i.rodada_id = NEW.id ORDER BY l.conta_id LOOP
    PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_rodada_clube_travas() FROM PUBLIC;
CREATE TRIGGER pedido_rodada_clube_a_travas AFTER UPDATE OF estado ON pedido_rodada FOR EACH ROW
  WHEN (NEW.estado = 'enviada' AND OLD.estado IS DISTINCT FROM 'enviada') EXECUTE FUNCTION pedido_rodada_clube_travas();

-- 5. O uso no envio do atendente (depois do gatilho da 0112, pela ordem do nome): para cada membro desta rodada com presente
--    escolhido e ainda sem uso na comanda. A trava da conta (a mesma da 0111) antes do uso; o pedido já está travado pelo envio.
CREATE FUNCTION pedido_rodada_clube_presente() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  u record;
  v_clube integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido_item_clube x JOIN pedido_item i ON i.id = x.pedido_item_id WHERE i.rodada_id = NEW.id) THEN
    RETURN NULL;
  END IF;
  -- O desconto do caixa (ou o convênio) já lançado: o presente não entra e fica guardado (H173, H192).
  IF coalesce((SELECT d.tipo FROM pedido_desconto d WHERE d.pedido_id = NEW.pedido_id ORDER BY d.id DESC LIMIT 1), 'nenhum') <> 'nenhum'
     OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN NULL;
  END IF;
  FOR k IN
    SELECT DISTINCT x.link_id, x.conta_id, e.presente_id
    FROM pedido_item_clube x JOIN pedido_item i ON i.id = x.pedido_item_id
    CROSS JOIN LATERAL (SELECT y.presente_id FROM mesa_sessao_clube_presente y WHERE y.link_id = x.link_id ORDER BY y.id DESC LIMIT 1) e
    WHERE i.rodada_id = NEW.id AND e.presente_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM clube_presente_uso w WHERE w.mesa_link_id = x.link_id)
    ORDER BY x.conta_id, x.link_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
    IF clube_membro_ativo(k.conta_id) IS NULL OR NOT clube_presente_desconto_vale(k.presente_id) THEN
      CONTINUE;
    END IF;
    -- A unidade: a de maior preço entre os itens do membro nesta rodada que valem (no empate, o item gravado primeiro).
    SELECT i.id, i.unitario_centavos AS unitario, ((i.unitario_centavos::bigint * x.percentual_pb) / 10000)::integer AS desconto, x.percentual_pb
    INTO u
    FROM clube_presente_desconto x
    JOIN pedido_item_clube kk ON kk.link_id = k.link_id
    JOIN pedido_item i ON i.id = kk.pedido_item_id AND i.rodada_id = NEW.id
    JOIN produto p ON p.id = i.produto_id
    WHERE x.id = k.presente_id AND i.removido_em IS NULL AND i.unitario_centavos > 0 AND kk.quantidade >= 1
      AND ((x.alvo = 'produto' AND i.produto_id = x.produto_id) OR (x.alvo = 'categoria' AND p.categoria_id = x.categoria_id))
      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
    ORDER BY i.unitario_centavos DESC, i.id
    LIMIT 1;
    IF u.id IS NULL OR u.desconto <= 0 THEN
      CONTINUE;
    END IF;
    -- "Vale o maior" (H125): só entra se for maior que o desconto do Clube do membro na comanda até aqui.
    SELECT coalesce(sum(c.desconto_centavos), 0) INTO v_clube FROM clube_mesa_descontos_so_do_clube(NEW.pedido_id) c WHERE c.conta_id = k.conta_id;
    IF u.desconto <= v_clube THEN
      CONTINUE;
    END IF;
    -- O presente de 100% precisa de pelo menos um outro item pago na comanda (como na loja, B6 do PR 411).
    IF u.desconto >= (SELECT coalesce(sum(i.unitario_centavos::bigint * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))), 0)
                      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                      WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada' AND i.removido_em IS NULL AND i.unitario_centavos > 0
                        AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)) THEN
      CONTINUE;
    END IF;
    INSERT INTO clube_presente_uso (presente_id, conta_id, mesa_link_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb)
    VALUES (k.presente_id, k.conta_id, k.link_id, u.id, u.unitario, least(u.desconto, u.unitario), u.percentual_pb)
    ON CONFLICT (presente_id, conta_id) WHERE desfeito_em IS NULL DO NOTHING;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_rodada_clube_presente() FROM PUBLIC;
CREATE TRIGGER pedido_rodada_clube_presente AFTER UPDATE OF estado ON pedido_rodada FOR EACH ROW
  WHEN (NEW.estado = 'enviada' AND OLD.estado IS DISTINCT FROM 'enviada') EXECUTE FUNCTION pedido_rodada_clube_presente();

-- 6. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele). A gestão
--    lê a escolha (números) e nunca grava; a loja escolhe e lê só o próprio celular pelas funções; o worker nada.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON mesa_sessao_clube_presente TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON mesa_sessao_clube_presente FROM erp_app;
    REVOKE EXECUTE ON FUNCTION clube_mesa_presente(text, text, integer), clube_mesa_presente_da_sessao(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON mesa_sessao_clube_presente FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_mesa_presente(text, text, integer), clube_mesa_presente_da_sessao(text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON mesa_sessao_clube_presente FROM erp_loja;
    GRANT EXECUTE ON FUNCTION clube_mesa_presente(text, text, integer), clube_mesa_presente_da_sessao(text) TO erp_loja;
  END IF;
END $$;
