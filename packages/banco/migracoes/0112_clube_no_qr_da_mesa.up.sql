-- 0112: Clube E-MOTION, parte 5e (decisão 0072; decisão do responsável de 25/12/2026, "Plano da mesa ok"; H170 a H185): o
-- Clube no QR da mesa. Reversível (0112 down, recusada se já houver celular da mesa ligado a uma conta do Clube).
--
-- Responsável, 25/12/2026: o desconto e os pontos do Clube valem para os pedidos feitos pelo app da E-MOTION, INCLUSIVE pelo
-- QR Code da mesa. O cliente escaneia, fica ligado àquela mesa e ao app; o atendente vê tudo o que ele pede; o pedido só vai
-- para a cozinha quando o ATENDENTE confirma com o cliente e envia. Pedido feito só com o atendente (o código do Clube na
-- comanda): só o alerta de alergia e a cortesia (0111: sem pontos, sem troca, sem desconto).
--
-- 1. O celular da mesa ligado à conta do Clube (mesa_sessao_clube): só pela função da loja, amarrada ao segredo do celular e
--    ao da conta (o banco acha os dois pelo resumo; a loja não lê a tabela). Uma conta por celular, um celular por conta na
--    comanda; vários membros na mesma comanda, cada um no seu celular (H185). Na inserção, um gatilho decide se a comanda
--    ganha pontos (H109, teto 2 por dia: a função da 0111, que passa a contar também os celulares da mesa, com a trava da
--    conta), ignorando o valor enviado; o mesmo gatilho passa a valer para pedido_clube (o atendente nunca ganha pontos; o
--    pedido pelo app, pelo teto), e recusa um segundo membro de pé na mesma comanda em pedido_clube.
-- 2. O que é de cada membro (pedido_item_clube): no envio para a cozinha (a rodada vira "enviada"), o gatilho grava, para cada
--    item do celular ligado, a conta dona e o desconto do Clube que vale naquele instante (a versão vigente, ligada, no
--    horário do desconto pelo relógio da unidade, a categoria que participa e ativa, o prêmio fora), com a versão. Ninguém
--    grava direto. O desconto em centavos sai da função clube_mesa_descontos (a regra única: a gestão, a loja e os pontos
--    leem dela): por conta, piso(soma(valor x pb) / 10000), com o teto da versão, repartido pelos itens; só quando o caixa
--    não lançou outro desconto (H173: o desconto do caixa, maior ou igual, substitui o do Clube).
-- 3. Os pontos da conta paga: um ganho POR CONTA (o membro de cada celular, pelos itens dele; o membro da comanda
--    identificado pelo app, se houver, pelo resto; o do atendente, nada), proporcional ao valor de cada um no total pago sem a taxa de serviço e sem a parte da empresa.
--    Reaberta: um estorno por ganho. As chaves únicas passam a ser (marca da conta, conta).
-- 4. A troca de pontos por prêmio pelo app na mesa (clube_mesa_trocar, da loja): o item do prêmio no celular do membro, a
--    mesma conferência da 5b (o dono do item pelo app no lugar do membro da comanda; até 3 prêmios por membro); a segunda
--    camada da 0111 ("troca só pelo app") passa a aceitar o celular da mesa.
-- 5. As alergias: o dono do item (o membro do celular; sem celular ligado, o membro do código) no ticket; "para outra pessoa"
--    também nos itens do celular; a comanda mostra o alerta de cada membro (clube_mesa_membros, só a gestão).
-- 6. "Só o atendente envia" e "só o caixa marca Pago" continuam: nada aqui envia, recebe ou marca pagamento. RC-01: o gatilho
--    do envio só grava a marca do Clube; a baixa continua uma só, no envio.

-- 1. O celular ligado à conta do Clube. Só de inserção; só pela função da loja.
CREATE TABLE mesa_sessao_clube (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sessao_id    integer NOT NULL UNIQUE REFERENCES mesa_sessao (id),
  pedido_id    integer NOT NULL REFERENCES pedido (id),
  conta_id     integer NOT NULL REFERENCES cliente_conta (id),
  -- H109 (teto 2) decidido pelo banco na hora de ligar; não muda depois (H152).
  ganha_pontos boolean NOT NULL,
  em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Um celular por conta na comanda (H172).
  CONSTRAINT mesa_sessao_clube_uma_por_comanda UNIQUE (pedido_id, conta_id)
);
CREATE INDEX mesa_sessao_clube_conta_em ON mesa_sessao_clube (conta_id, em);
CREATE INDEX mesa_sessao_clube_em ON mesa_sessao_clube (em);
CREATE TRIGGER mesa_sessao_clube_so_insercao BEFORE UPDATE OR DELETE ON mesa_sessao_clube FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_sessao_clube_sem_truncate BEFORE TRUNCATE ON mesa_sessao_clube FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
COMMENT ON TABLE mesa_sessao_clube IS 'Clube (0072, parte 5e): o celular da mesa (QR) ligado à conta do Clube. Só pela função clube_mesa_ligar (loja).';

-- 2. O que é de cada membro, gravado no envio (só pelo gatilho da rodada).
CREATE TABLE pedido_item_clube (
  pedido_item_id integer PRIMARY KEY REFERENCES pedido_item (id),
  link_id        integer NOT NULL REFERENCES mesa_sessao_clube (id),
  conta_id       integer NOT NULL REFERENCES cliente_conta (id),
  versao_id      integer REFERENCES clube_regras_versao (id),
  -- Pontos-base do desconto que vale neste item (0 = sem desconto: fora do horário, da categoria, prêmio, Clube desligado).
  desconto_pb    integer NOT NULL CHECK (desconto_pb BETWEEN 0 AND 5000),
  teto_centavos  integer CHECK (teto_centavos BETWEEN 1 AND 999999),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (desconto_pb = 0 OR versao_id IS NOT NULL)
);
CREATE INDEX pedido_item_clube_link ON pedido_item_clube (link_id);
CREATE INDEX pedido_item_clube_conta ON pedido_item_clube (conta_id);
CREATE TRIGGER pedido_item_clube_so_insercao BEFORE UPDATE OR DELETE ON pedido_item_clube FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_clube_sem_truncate BEFORE TRUNCATE ON pedido_item_clube FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE FUNCTION pedido_item_clube_so_pelo_envio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('erp.clube_mesa_envio', true) IS DISTINCT FROM 'sim' THEN
    RAISE EXCEPTION 'O Clube da mesa nos itens só é gravado no envio para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_item_clube_so_pelo_envio() FROM PUBLIC;
CREATE TRIGGER pedido_item_clube_so_pelo_envio BEFORE INSERT ON pedido_item_clube FOR EACH ROW EXECUTE FUNCTION pedido_item_clube_so_pelo_envio();
COMMENT ON TABLE pedido_item_clube IS 'Clube (0072, parte 5e): o dono (membro do celular da mesa) e o desconto do Clube de cada item, gravados no envio pelo gatilho da rodada.';

-- O celular da mesa (pelo segredo do cookie) que ainda vale: o QR vigente, não tirado pelo atendente, a comanda aberta.
CREATE FUNCTION clube_mesa_sessao(p_segredo text) RETURNS TABLE (sessao_id integer, pedido_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, s.pedido_id FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id
  WHERE p_segredo IS NOT NULL AND s.resumo = sha256(convert_to(p_segredo, 'UTF8'))
    AND NOT EXISTS (SELECT 1 FROM mesa_qr n WHERE n.unidade_id = q.unidade_id AND n.mesa = q.mesa AND n.id > q.id)
    AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida')
    AND clube_comanda_aberta(s.pedido_id)
$$;
REVOKE ALL ON FUNCTION clube_mesa_sessao(text) FROM PUBLIC;

-- O dono do item para o Clube: o membro do celular ligado que marcou o item; sem celular ligado, o membro identificado pelo
-- código na comanda (a regra da 5b). Nulo: ninguém do Clube.
CREATE FUNCTION clube_dono_do_item(p_item integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN l.id IS NOT NULL THEN l.conta_id ELSE (SELECT a.conta_id FROM clube_comanda_ativa(r.pedido_id) a) END
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
  LEFT JOIN mesa_sessao_clube l ON l.sessao_id = i.sessao_id
  WHERE i.id = p_item
$$;
REVOKE ALL ON FUNCTION clube_dono_do_item(integer) FROM PUBLIC;

-- O dono do item para os pontos e a troca: só o pedido PELO APP (o membro do celular ligado; sem celular ligado, o membro da
-- comanda identificado pelo app, origem 'app'). O pedido com o atendente (o código) não troca nem ganha pontos (0111).
CREATE FUNCTION clube_dono_app_do_item(p_item integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN l.id IS NOT NULL THEN l.conta_id
              ELSE (SELECT a.conta_id FROM clube_comanda_ativa(r.pedido_id) a JOIN pedido_clube c ON c.id = a.id WHERE c.origem = 'app') END
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
  LEFT JOIN mesa_sessao_clube l ON l.sessao_id = i.sessao_id
  WHERE i.id = p_item
$$;
REVOKE ALL ON FUNCTION clube_dono_app_do_item(integer) FROM PUBLIC;

-- Os prêmios do Clube que valem na comanda, de um dono (até 3 por membro, H178).
CREATE FUNCTION clube_premios_do_dono(p_pedido integer, p_conta integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::int FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id JOIN pedido p ON p.id = ri.pedido_id
  WHERE ri.pedido_id = p_pedido AND p.canal = 'loja' AND i.removido_em IS NULL
    AND clube_dono_app_do_item(i.id) IS NOT DISTINCT FROM p_conta
    AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)
    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = i.id AND m.tipo = 'resgate_desfeito')
$$;
REVOKE ALL ON FUNCTION clube_premios_do_dono(integer, integer) FROM PUBLIC;

-- H109 (teto 2; 0111): esta comanda nova da conta, agora, ainda ganha pontos? Pega a trava da conta (a mesma da 0111; vale até o
-- fim da transação). Desde a 0112 contam juntos, numa conta só: o pedido pelo app em pedido_clube (origem 'app', com pontos,
-- não tirado, H151) e o celular da mesa ligado com pontos (não tirado da mesa pelo atendente, ou que já mandou algo para a
-- cozinha: o engano não gasta a vez, H174). A comanda que já ganha pontos para esta conta continua ganhando (mais de uma
-- identificação da mesma conta na mesma comanda conta uma vez). O dia é o do fuso da unidade do pedido, pela hora do banco.
CREATE OR REPLACE FUNCTION clube_comanda_ganha_pontos_hoje(p_conta integer, p_pedido integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fuso text;
  v_desde timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), p_conta);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  IF v_fuso IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'no_data_found';
  END IF;
  v_desde := date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso;
  RETURN (
    WITH com_pontos AS (
      SELECT x.pedido_id FROM pedido_clube x
      WHERE x.conta_id = p_conta AND x.ganha_pontos AND x.em >= v_desde
        AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim f WHERE f.pedido_clube_id = x.id)
      UNION
      SELECT l.pedido_id FROM mesa_sessao_clube l
      WHERE l.conta_id = p_conta AND l.ganha_pontos AND l.em >= v_desde
        AND (NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = l.sessao_id AND e.tipo = 'removida')
             OR EXISTS (SELECT 1 FROM pedido_item_clube k WHERE k.link_id = l.id))
    )
    SELECT EXISTS (SELECT 1 FROM com_pontos c WHERE c.pedido_id = p_pedido) OR (SELECT count(*) FROM com_pontos) < 2);
END $$;

-- A garantia do teto não depende de quem grava (revisão do PR 419): na inserção, o banco decide a marca dele mesmo, ignorando o
-- valor enviado. Pedido com o ATENDENTE (o código): nunca ganha pontos (decisão do responsável de 25/12/2026). Pelo app: pelo
-- teto do dia. Também aqui: uma comanda tem no máximo um membro identificado de pé em pedido_clube (clube_comanda_ativa pega
-- a última linha; os vários membros da mesa ficam nos celulares, mesa_sessao_clube, H185).
CREATE FUNCTION pedido_clube_ganha_pontos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM clube_comanda_ativa(NEW.pedido_id)) THEN
    RAISE EXCEPTION 'Esta comanda já tem um membro do Clube identificado.' USING ERRCODE = 'check_violation', HINT = 'ja_identificada';
  END IF;
  NEW.ganha_pontos := CASE WHEN NEW.origem = 'app' THEN clube_comanda_ganha_pontos_hoje(NEW.conta_id, NEW.pedido_id) ELSE false END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_clube_ganha_pontos() FROM PUBLIC;
CREATE TRIGGER pedido_clube_ganha_pontos BEFORE INSERT ON pedido_clube FOR EACH ROW EXECUTE FUNCTION pedido_clube_ganha_pontos();

-- O mesmo para o celular da mesa: o banco decide a marca (o teto do dia), ignorando o valor enviado.
CREATE FUNCTION mesa_sessao_clube_ganha_pontos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.ganha_pontos := clube_comanda_ganha_pontos_hoje(NEW.conta_id, NEW.pedido_id);
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mesa_sessao_clube_ganha_pontos() FROM PUBLIC;
CREATE TRIGGER mesa_sessao_clube_ganha_pontos BEFORE INSERT ON mesa_sessao_clube FOR EACH ROW EXECUTE FUNCTION mesa_sessao_clube_ganha_pontos();

-- 1a. Ligar o celular da mesa à conta do Clube (loja). Recebe os dois segredos (o do celular da mesa e o da sessão da conta)
--     e acha tudo pelo resumo dentro do banco. Respostas: ligado, ligado_sem_pontos:<conta> (H109: o número da conta vai só
--     para o alerta dos sócios), ja_ligado (o mesmo celular com a mesma conta: repetir não muda nada), outra_conta (o
--     celular já está ligado a outra conta), em_outro_celular (a conta já está em outro celular desta comanda), sem_mesa,
--     sem_conta, nao_membro, clube_desligado. Trava: o pedido, depois a conta (a ordem da 0106 e da 0111).
CREATE FUNCTION clube_mesa_ligar(p_segredo_mesa text, p_segredo_conta text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  v_conta integer;
  l record;
  v_pontos boolean;
BEGIN
  SELECT x.sessao_id, x.pedido_id INTO s FROM clube_mesa_sessao(p_segredo_mesa) x;
  IF s.sessao_id IS NULL THEN
    RETURN 'sem_mesa';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = s.pedido_id FOR UPDATE;
  -- Depois da trava, de novo (a conta pode ter sido paga ou o celular tirado enquanto esperava).
  IF NOT EXISTS (SELECT 1 FROM clube_mesa_sessao(p_segredo_mesa)) THEN
    RETURN 'sem_mesa';
  END IF;
  SELECT c.conta_id INTO v_conta FROM cliente_sessao c
  WHERE p_segredo_conta IS NOT NULL AND c.resumo = sha256(convert_to(p_segredo_conta, 'UTF8')) AND c.encerrada_em IS NULL AND c.expira_em > now()
    AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = c.conta_id);
  IF v_conta IS NULL THEN
    RETURN 'sem_conta';
  END IF;
  SELECT x.id, x.conta_id INTO l FROM mesa_sessao_clube x WHERE x.sessao_id = s.sessao_id;
  IF l.id IS NOT NULL THEN
    RETURN CASE WHEN l.conta_id = v_conta THEN 'ja_ligado' ELSE 'outra_conta' END;
  END IF;
  IF clube_membro_ativo(v_conta) IS NULL THEN
    RETURN 'nao_membro';
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 'clube_desligado';
  END IF;
  IF EXISTS (SELECT 1 FROM mesa_sessao_clube x WHERE x.pedido_id = s.pedido_id AND x.conta_id = v_conta) THEN
    RETURN 'em_outro_celular';
  END IF;
  -- O gatilho da inserção decide a marca (o teto do dia), com a trava da conta: o pedido já está travado (o pedido, depois a
  -- conta, a ordem da 0106 e da 0111).
  INSERT INTO mesa_sessao_clube (sessao_id, pedido_id, conta_id, ganha_pontos) VALUES (s.sessao_id, s.pedido_id, v_conta, false)
  RETURNING ganha_pontos INTO v_pontos;
  IF v_pontos THEN
    RETURN 'ligado';
  END IF;
  RETURN 'ligado_sem_pontos:' || v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_mesa_ligar(text, text) FROM PUBLIC;

-- 1b. O Clube do próprio celular (loja): a conta ligada e se a comanda ganha pontos. Nada dos outros celulares.
CREATE FUNCTION clube_mesa_da_sessao(p_segredo_mesa text) RETURNS TABLE (conta_id integer, ganha_pontos boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.conta_id, l.ganha_pontos FROM clube_mesa_sessao(p_segredo_mesa) s JOIN mesa_sessao_clube l ON l.sessao_id = s.sessao_id
$$;
REVOKE ALL ON FUNCTION clube_mesa_da_sessao(text) FROM PUBLIC;

-- 2a. No envio (a rodada vira "enviada"), o dono e o desconto do Clube de cada item dos celulares ligados (membro ativo).
--     O instante é o da transação do envio (now(), como o "Pagar" da loja online), no relógio da unidade do pedido.
CREATE FUNCTION pedido_rodada_clube_da_mesa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_vale boolean;
  v_momento timestamp;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido_item i JOIN mesa_sessao_clube l ON l.sessao_id = i.sessao_id WHERE i.rodada_id = NEW.id AND i.removido_em IS NULL) THEN
    RETURN NULL;
  END IF;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  SELECT now() AT TIME ZONE coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_momento FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = NEW.pedido_id;
  v_vale := v.id IS NOT NULL AND v.ligado AND v.desconto_pb > 0 AND clube_horario_vale(v.horarios, v_momento) IS TRUE;
  PERFORM set_config('erp.clube_mesa_envio', 'sim', true);
  INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, versao_id, desconto_pb, teto_centavos)
  SELECT i.id, l.id, l.conta_id, v.id,
    CASE WHEN v_vale AND c.ativo AND (v.todas_as_categorias OR c.id = ANY (v.categorias))
              AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
         THEN v.desconto_pb ELSE 0 END,
    v.teto_desconto_centavos
  FROM pedido_item i
  JOIN mesa_sessao_clube l ON l.sessao_id = i.sessao_id
  JOIN produto p ON p.id = i.produto_id
  LEFT JOIN categoria c ON c.id = p.categoria_id
  WHERE i.rodada_id = NEW.id AND i.removido_em IS NULL AND clube_membro_ativo(l.conta_id) IS NOT NULL
  ORDER BY i.id;
  PERFORM set_config('erp.clube_mesa_envio', '', true);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_rodada_clube_da_mesa() FROM PUBLIC;
CREATE TRIGGER pedido_rodada_clube_da_mesa AFTER UPDATE OF estado ON pedido_rodada FOR EACH ROW
  WHEN (NEW.estado = 'enviada' AND OLD.estado IS DISTINCT FROM 'enviada') EXECUTE FUNCTION pedido_rodada_clube_da_mesa();

-- 2b. O desconto do Clube da mesa, item por item, com a conta dona (a regra única). Só quando o caixa não lançou outro desconto
--     (a última linha de pedido_desconto é "nenhum" ou não existe; H173). Por conta: piso(soma(valor x pb) / 10000), no máximo
--     o menor teto das versões usadas (H175), repartido pelos itens em proporção a valor x pb, o centavo que sobra para os
--     primeiros (pela ordem do item). O valor é o do item enviado (preço gravado no envio) menos o cancelado.
CREATE FUNCTION clube_mesa_descontos_por_conta(p_pedido integer) RETURNS TABLE (pedido_item_id integer, conta_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH linhas AS (
    SELECT i.id, k.conta_id, k.desconto_pb::numeric AS pb, k.teto_centavos AS teto,
      (i.unitario_centavos::numeric * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))) AS valor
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
REVOKE ALL ON FUNCTION clube_mesa_descontos_por_conta(integer) FROM PUBLIC;

-- O mesmo, sem a conta (a loja e a gestão montam a conta da mesa com ele; a loja não fica sabendo de quem é cada desconto).
CREATE FUNCTION clube_mesa_descontos(p_pedido integer) RETURNS TABLE (pedido_item_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.pedido_item_id, d.desconto_centavos FROM clube_mesa_descontos_por_conta(p_pedido) d
$$;
REVOKE ALL ON FUNCTION clube_mesa_descontos(integer) FROM PUBLIC;

-- 2c. Os membros dos celulares da comanda, para a gestão (o atendente e o caixa): o primeiro nome, se ainda é membro, se a
--     comanda ganha pontos, o alerta de alergia (só os nomes, só com a comanda aberta e o membro ativo) e os itens dele
--     marcados "para outra pessoa". Nunca CPF, telefone, e-mail ou saldo.
CREATE FUNCTION clube_mesa_membros(p_pedido integer)
RETURNS TABLE (sessao_id integer, nome text, ativo boolean, ganha_pontos boolean, alergias text[], outra boolean, itens_para_outra integer[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.sessao_id,
    CASE WHEN EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = l.conta_id) THEN NULL
         ELSE split_part((SELECT d.nome FROM cliente_dados d WHERE d.conta_id = l.conta_id), ' ', 1) END,
    clube_membro_ativo(l.conta_id) IS NOT NULL,
    l.ganha_pontos,
    CASE WHEN clube_comanda_aberta(p_pedido) AND clube_membro_ativo(l.conta_id) IS NOT NULL
              AND EXISTS (SELECT 1 FROM clube_membro_alergia a WHERE a.conta_id = l.conta_id) THEN
      (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
         FROM clube_membro_alergia a CROSS JOIN LATERAL unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo
         WHERE a.conta_id = l.conta_id) END,
    CASE WHEN clube_comanda_aberta(p_pedido) AND clube_membro_ativo(l.conta_id) IS NOT NULL THEN
      (SELECT a.outra FROM clube_membro_alergia a WHERE a.conta_id = l.conta_id) END,
    CASE WHEN clube_comanda_aberta(p_pedido) AND EXISTS (SELECT 1 FROM clube_membro_alergia a WHERE a.conta_id = l.conta_id) THEN
      (SELECT coalesce(array_agg(q.pedido_item_id ORDER BY q.pedido_item_id), '{}') FROM pedido_item_para_quem q
         JOIN pedido_item i ON i.id = q.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
         WHERE r.pedido_id = p_pedido AND i.sessao_id = l.sessao_id AND q.para = 'outra')
      ELSE '{}' END
  FROM mesa_sessao_clube l
  WHERE l.pedido_id = p_pedido
  ORDER BY l.sessao_id
$$;
REVOKE ALL ON FUNCTION clube_mesa_membros(integer) FROM PUBLIC;

-- 4. A troca de pontos por prêmio pelo app na mesa (loja): o item do prêmio já lançado pelo próprio celular, na rodada aberta
--    (1 unidade, sem escolha); a linha da troca (a versão e os pontos do dia) e os pontos saem na hora. O banco confere tudo
--    (clube_resgate_item_confere e clube_ponto_movimento_confere). Trava: o pedido, depois a conta.
CREATE FUNCTION clube_mesa_trocar(p_segredo_mesa text, p_item integer, p_premio integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s record;
  i record;
  v record;
  l record;
BEGIN
  SELECT x.sessao_id, x.pedido_id INTO s FROM clube_mesa_sessao(p_segredo_mesa) x;
  SELECT x.id, x.produto_id, x.sessao_id, r.pedido_id INTO i FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = p_item;
  IF s.sessao_id IS NULL OR i.id IS NULL OR i.sessao_id IS DISTINCT FROM s.sessao_id OR i.pedido_id <> s.pedido_id THEN
    RAISE EXCEPTION 'Troca pela mesa sem o celular ou o item: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = i.pedido_id FOR UPDATE;
  SELECT x.id, x.conta_id INTO l FROM mesa_sessao_clube x WHERE x.sessao_id = s.sessao_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = clube_premio_vigente(p_premio);
  IF l.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'Troca na comanda sem o item, o prêmio ou o membro: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM clube_pontos_vencer(l.conta_id);
  INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
  VALUES (i.id, i.pedido_id, p_premio, v.id, v.pontos, (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id));
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por)
  VALUES (l.conta_id, 'resgate', -v.pontos, i.id, (SELECT t.id FROM loja_autor_tecnico() t));
  RETURN v.pontos;
END $$;
REVOKE ALL ON FUNCTION clube_mesa_trocar(text, integer, integer) FROM PUBLIC;

-- 3. Os pontos: um ganho e um estorno por conta em cada marca da conta (as chaves de antes eram uma por marca).
DROP INDEX clube_ponto_um_ganho_da_comanda;
DROP INDEX clube_ponto_um_estorno_da_comanda;
CREATE UNIQUE INDEX clube_ponto_um_ganho_da_comanda ON clube_ponto_movimento (conta_evento_id, conta_id) WHERE tipo = 'ganho';
CREATE UNIQUE INDEX clube_ponto_um_estorno_da_comanda ON clube_ponto_movimento (conta_evento_id, conta_id) WHERE tipo = 'estorno';

-- O ganho mais novo da comanda de uma conta que ainda não saiu por estorno.
CREATE FUNCTION clube_ganho_da_comanda_da_conta(p_pedido integer, p_conta integer) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id
  WHERE e.pedido_id = p_pedido AND m.conta_id = p_conta AND m.tipo = 'ganho'
    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.lote_id = m.id AND x.tipo = 'estorno')
  ORDER BY m.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION clube_ganho_da_comanda_da_conta(integer, integer) FROM PUBLIC;

-- 3b. Os pontos de uma conta paga da comanda (H101, H43, H109 e H176): a base é o total pago sem a taxa de serviço e sem a
--     parte da empresa (convênio). Cada linha da conta (o item enviado menos o cancelado, menos o desconto do Clube da mesa; o
--     prêmio vale zero) é de um dono: o membro do celular que a marcou (gravado no envio), se a comanda dele ganha pontos; as
--     outras, do membro da comanda identificado PELO APP (origem 'app'), se ela ganha pontos. O pedido com o atendente (o
--     código) não dá pontos (0111). Cada dono ativo fica com a parte da base na
--     proporção das linhas dele (piso), em reais inteiros. Sem dono do Clube na comanda: nada. A conferência do extrato usa
--     esta mesma função.
CREATE OR REPLACE FUNCTION clube_pontos_da_comanda(p_evento integer) RETURNS TABLE (conta_id integer, pontos integer, versao_id integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  v record;
  base integer;
  fatura integer;
  r record;
BEGIN
  SELECT x.id, x.pedido_id, x.tipo, x.total_centavos, p.servico_porcento, p.canal INTO e
    FROM pedido_conta_evento x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = p_evento;
  IF e.id IS NULL OR e.tipo <> 'quitada' OR e.canal <> 'loja' THEN
    RETURN;
  END IF;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF v.id IS NULL OR NOT v.ligado OR v.pontos_por_real <= 0 OR v.pontos_validade_meses IS NULL THEN
    RETURN;
  END IF;
  base := caixa_base_sem_servico(e.total_centavos, e.servico_porcento);
  SELECT coalesce(sum(g.valor_centavos), 0) INTO fatura FROM pedido_pagamento g
  WHERE g.pedido_id = e.pedido_id AND g.forma = 'fatura_empresa' AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno s WHERE s.pagamento_id = g.id);
  base := greatest(coalesce(base, 0) - fatura, 0);
  FOR r IN
    WITH codigo AS (
      SELECT a.conta_id, c.ganha_pontos AND c.origem = 'app' AS ganha_pontos FROM clube_comanda_ativa(e.pedido_id) a JOIN pedido_clube c ON c.id = a.id
    ), descontos AS (
      SELECT d.pedido_item_id, d.desconto_centavos FROM clube_mesa_descontos_por_conta(e.pedido_id) d
    ), linhas AS (
      SELECT
        CASE WHEN EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id
                          AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = i.id AND m.tipo = 'resgate_desfeito')) THEN 0::numeric
             ELSE i.unitario_centavos::numeric * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))
                  - coalesce((SELECT d.desconto_centavos FROM descontos d WHERE d.pedido_item_id = i.id), 0) END AS valor,
        CASE WHEN k.pedido_item_id IS NOT NULL THEN (CASE WHEN l.ganha_pontos THEN k.conta_id END)
             ELSE (SELECT CASE WHEN cd.ganha_pontos THEN cd.conta_id END FROM codigo cd) END AS dono
      FROM pedido_item i JOIN pedido_rodada ro ON ro.id = i.rodada_id
      LEFT JOIN pedido_item_clube k ON k.pedido_item_id = i.id
      LEFT JOIN mesa_sessao_clube l ON l.id = k.link_id
      WHERE ro.pedido_id = e.pedido_id AND ro.estado = 'enviada' AND i.unitario_centavos IS NOT NULL
        AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)
    ), total AS (
      SELECT sum(x.valor) AS w FROM linhas x
    )
    SELECT x.dono, floor(base::numeric * sum(x.valor) / t.w)::int AS parte
    FROM linhas x, total t
    WHERE x.dono IS NOT NULL AND t.w > 0 AND clube_membro_ativo(x.dono) IS NOT NULL
    GROUP BY x.dono, t.w
    ORDER BY x.dono
  LOOP
    IF (r.parte / 100) * v.pontos_por_real > 0 THEN
      conta_id := r.dono;
      pontos := (r.parte / 100) * v.pontos_por_real;
      versao_id := v.id;
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION clube_pontos_da_comanda(integer) FROM PUBLIC;

-- 3c. Conta paga (quitada): os pontos entram, um ganho por conta, uma vez por marca (a chave única); as contas em ordem (a
--     trava de cada uma, sem disputa entre dois pagamentos). Conta reaberta (um pagamento estornado): cada ganho que ainda não
--     saiu sai (o que ele deu e ainda não venceu, compensatório, H40); paga de novo, ganhos novos. Um ganho que não confere
--     nunca derruba o pagamento (só não entra, com um aviso no registro do banco).
CREATE OR REPLACE FUNCTION pedido_conta_evento_pontos_do_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  g record;
  tira integer;
  autor integer := coalesce(NEW.por, (SELECT t.id FROM loja_autor_tecnico() t));
BEGIN
  IF NEW.tipo = 'quitada' THEN
    FOR r IN SELECT x.* FROM clube_pontos_da_comanda(NEW.id) x ORDER BY x.conta_id LOOP
      PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || r.conta_id));
      CONTINUE WHEN EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = r.conta_id);
      BEGIN
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
        VALUES (r.conta_id, 'ganho', r.pontos, NEW.id, r.versao_id, 'infinity', autor)
        ON CONFLICT (conta_evento_id, conta_id) WHERE tipo = 'ganho' DO NOTHING;
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING 'Pontos do Clube da comanda não entraram (pedido %).', NEW.pedido_id;
      END;
    END LOOP;
  ELSIF NEW.tipo = 'reaberta' THEN
    FOR g IN
      SELECT x.id, x.conta_id, x.pontos FROM clube_ponto_movimento x
      WHERE x.id IN (SELECT clube_ganho_da_comanda_da_conta(NEW.pedido_id, y.conta_id)
                     FROM (SELECT DISTINCT m.conta_id FROM clube_ponto_movimento m JOIN pedido_conta_evento ev ON ev.id = m.conta_evento_id
                           WHERE ev.pedido_id = NEW.pedido_id AND m.tipo = 'ganho') y)
      ORDER BY x.conta_id
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || g.conta_id));
      CONTINUE WHEN EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = g.conta_id);
      tira := g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0);
      IF tira > 0 THEN
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, lote_id, por)
        VALUES (g.conta_id, 'estorno', -tira, NEW.id, g.id, autor)
        ON CONFLICT (lote_id) WHERE tipo = 'estorno' DO NOTHING;
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;

-- 3d. A conferência própria dos movimentos da comanda: o ganho e o estorno por conta; a troca pelo dono do item (o membro do
--     celular que trocou, ou o membro do código).
CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere_comanda(m clube_ponto_movimento) RETURNS clube_ponto_movimento
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  r record;
  g record;
  ri record;
  rs record;
  v integer;
  esperado integer;
BEGIN
  IF m.loja_pedido_id IS NOT NULL THEN
    RAISE EXCEPTION 'Movimento do Clube da comanda com pedido online: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF m.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO r FROM clube_pontos_da_comanda(m.conta_evento_id) x WHERE x.conta_id = m.conta_id;
    IF e.id IS NULL OR e.tipo <> 'quitada' OR e.id <> (SELECT max(x.id) FROM pedido_conta_evento x WHERE x.pedido_id = e.pedido_id)
       OR r.conta_id IS NULL OR r.pontos IS DISTINCT FROM m.pontos OR r.versao_id IS DISTINCT FROM m.versao_id
       OR clube_ganho_da_comanda_da_conta(e.pedido_id, m.conta_id) IS NOT NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com a conta paga da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = m.versao_id;
    m.expira_em := m.em + make_interval(months => v);
  ELSIF m.tipo = 'estorno' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = m.lote_id AND x.conta_id = m.conta_id AND x.tipo = 'ganho';
    IF e.id IS NULL OR e.tipo <> 'reaberta' OR g.id IS NULL OR g.id IS DISTINCT FROM clube_ganho_da_comanda_da_conta(e.pedido_id, m.conta_id) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem a conta reaberta da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF m.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF m.tipo = 'resgate' THEN
    -- A troca na comanda: o item de prêmio desta comanda, do dono do item (o membro do celular ou o do código, ativo), o Clube
    -- ligado, nada vencido por gravar e o saldo (positivo) que cobre a troca. Duas trocas da mesma conta passam uma de cada
    -- vez (a trava da conta).
    SELECT x.pedido_id, x.pontos INTO ri FROM clube_resgate_item x WHERE x.pedido_item_id = m.pedido_item_id;
    IF ri.pedido_id IS NULL OR clube_dono_app_do_item(m.pedido_item_id) IS DISTINCT FROM m.conta_id OR m.pontos <> -ri.pontos
       OR clube_membro_ativo(m.conta_id) IS NULL
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
       OR (clube_pontos_algum_vencido(m.conta_id)
           AND EXISTS (SELECT 1 FROM clube_pontos_lotes(m.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0))
       OR clube_pontos_saldo(m.conta_id) < ri.pontos THEN
      RAISE EXCEPTION 'Troca de pontos do Clube que não confere com o saldo ou a comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF m.tipo = 'resgate_desfeito' THEN
    -- A troca desfeita na comanda: o prêmio que nunca foi para a cozinha e foi tirado (ou a comanda desistida). Depois da
    -- cozinha, os pontos não voltam (H17).
    SELECT x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.pedido_item_id = m.pedido_item_id AND x.tipo = 'resgate';
    SELECT it.removido_em, ro.estado, ro.pedido_id INTO g FROM pedido_item it JOIN pedido_rodada ro ON ro.id = it.rodada_id WHERE it.id = m.pedido_item_id;
    IF rs.conta_id IS NULL OR rs.conta_id <> m.conta_id OR m.pontos <> -rs.pontos OR g.estado = 'enviada'
       OR (g.removido_em IS NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = g.pedido_id)) THEN
      RAISE EXCEPTION 'Troca desfeita de pontos do Clube sem o prêmio tirado antes da cozinha: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'Movimento do Clube da comanda que não existe: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN m;
END $$;

-- 4a. O item do prêmio na comanda: o dono do item pelo app (o membro do celular que trocou, ou o da comanda pelo app) no lugar
--     do membro da comanda; até 3 prêmios valendo por membro (H178). O resto é o da 0106.
CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
  d integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
  -- 0106 (parte 5b) e 0112 (parte 5e): a troca na comanda (mesa ou balcão), lançada pelo atendente ou pelo app na mesa: a
  -- comanda aberta, o item de um dono do Clube, na rodada que ainda não foi para a cozinha, no preço da loja, até 3 prêmios
  -- valendo por dono, sem outro desconto na conta (H100).
  IF i.canal = 'loja' THEN
    d := clube_dono_app_do_item(i.id);
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR (SELECT r.estado FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = i.id) = 'enviada'
       OR d IS NULL OR NOT clube_comanda_aberta(NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id)
       OR clube_premios_do_dono(NEW.pedido_id, d) >= 3
       OR coalesce((SELECT x.tipo FROM pedido_desconto x WHERE x.pedido_id = NEW.pedido_id ORDER BY x.id DESC LIMIT 1), 'nenhum') <> 'nenhum' THEN
      RAISE EXCEPTION 'Prêmio do Clube na comanda que não confere com o prêmio, a comanda ou o cardápio: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.canal <> 'delivery' OR i.removido_em IS NOT NULL OR i.quantidade <> 1
     OR i.escolha IS DISTINCT FROM '{}'::jsonb
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id)
     OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
     OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
     OR NEW.valor_centavos IS DISTINCT FROM i.total_centavos OR NOT loja_item_no_preco_do_cardapio(i.id)
     OR (SELECT count(*) FROM clube_resgate_item x WHERE x.pedido_id = NEW.pedido_id) >= 3 THEN
    RAISE EXCEPTION 'Item de prêmio do Clube que não confere com o prêmio e o cardápio: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 4b. A troca só pelo app (0111, a segunda camada): o celular da mesa ligado ao Clube também é pedido pelo app.
CREATE OR REPLACE FUNCTION clube_resgate_item_comanda_pelo_app() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja') AND clube_dono_app_do_item(NEW.pedido_item_id) IS NULL THEN
    RAISE EXCEPTION 'A troca de pontos por prêmio é só no pedido pelo app: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'troca_so_pelo_app';
  END IF;
  RETURN NEW;
END $$;

-- 5. "Para outra pessoa" pelo atendente: também nos itens do celular de um membro (o dono do item).
CREATE OR REPLACE FUNCTION clube_comanda_para_outra(p_pedido integer, p_item integer, p_por integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Marcar o item sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  -- A trava do pedido primeiro (a mesma ordem das outras funções da comanda: o pedido, depois a conta).
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = p_item AND r.pedido_id = p_pedido)
     OR clube_dono_do_item(p_item) IS NULL THEN
    RAISE EXCEPTION 'Item não encontrado nesta comanda do Clube.' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (p_item, 'outra') ON CONFLICT (pedido_item_id) DO NOTHING;
  RETURN FOUND;
END $$;

-- 5a. O alerta de alergia no ticket: o dono do item (o membro do celular; sem celular ligado, o membro do código; no pedido
--     online, a conta do pedido).
CREATE OR REPLACE FUNCTION producao_alertas_de_alergia(p_itens bigint[]) RETURNS TABLE (ticket_item_id bigint, nomes text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ti.id,
    (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
       FROM unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo),
    a.outra
  FROM producao_ticket_item ti
  JOIN producao_ticket t ON t.id = ti.ticket_id
  JOIN pedido_rodada r ON r.id = t.rodada_id
  JOIN LATERAL (SELECT coalesce((SELECT x.conta_id FROM loja_pedido x WHERE x.pedido_id = r.pedido_id),
                                 clube_dono_do_item(ti.pedido_item_id)) AS conta_id) lp ON true
  JOIN clube_membro_alergia a ON a.conta_id = lp.conta_id
  WHERE ti.id = ANY (p_itens[1:2000])
    AND t.criado_em > clock_timestamp() - interval '12 hours'
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
    AND clube_membro_ativo(lp.conta_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_item_para_quem q WHERE q.pedido_item_id = ti.pedido_item_id AND q.para = 'outra')
$$;

-- 5b. As alergias da conta saíram: as escolhas "para quem" saem também nas comandas em que um celular dela esteve.
CREATE OR REPLACE FUNCTION clube_membro_alergia_limpa_para_quem() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  -- 0106: os pedidos online da conta e as comandas em que ela foi identificada; 0112: os itens dos celulares dela na mesa.
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id
    AND (EXISTS (SELECT 1 FROM loja_pedido lp WHERE lp.pedido_id = r.pedido_id AND lp.conta_id = OLD.conta_id)
         OR EXISTS (SELECT 1 FROM pedido_clube pc WHERE pc.pedido_id = r.pedido_id AND pc.conta_id = OLD.conta_id)
         OR EXISTS (SELECT 1 FROM mesa_sessao_clube l WHERE l.sessao_id = i.sessao_id AND l.conta_id = OLD.conta_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('alergias_saiu', n);
  END IF;
  RETURN NULL;
END $$;

-- 6. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele). A gestão
--    lê as tabelas novas (sem dado pessoal: números de conta e de item) e só grava pelo gatilho do envio; o worker não lê
--    nada delas; a loja liga, troca e lê só o próprio celular pelas funções (amarradas ao segredo), e o desconto de cada item
--    sem a conta. Ninguém grava direto.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON mesa_sessao_clube, pedido_item_clube TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON mesa_sessao_clube, pedido_item_clube FROM erp_app;
    REVOKE EXECUTE ON FUNCTION clube_mesa_ligar(text, text), clube_mesa_trocar(text, integer, integer), clube_mesa_da_sessao(text), clube_mesa_sessao(text) FROM erp_app;
    GRANT EXECUTE ON FUNCTION clube_mesa_descontos(integer), clube_mesa_descontos_por_conta(integer), clube_mesa_membros(integer), clube_dono_do_item(integer),
      clube_dono_app_do_item(integer), clube_premios_do_dono(integer, integer), clube_ganho_da_comanda_da_conta(integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON mesa_sessao_clube, pedido_item_clube FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_mesa_ligar(text, text), clube_mesa_trocar(text, integer, integer), clube_mesa_da_sessao(text), clube_mesa_sessao(text),
      clube_mesa_membros(integer) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON mesa_sessao_clube, pedido_item_clube FROM erp_loja;
    GRANT EXECUTE ON FUNCTION clube_mesa_ligar(text, text), clube_mesa_trocar(text, integer, integer), clube_mesa_da_sessao(text), clube_mesa_descontos(integer) TO erp_loja;
  END IF;
END $$;
