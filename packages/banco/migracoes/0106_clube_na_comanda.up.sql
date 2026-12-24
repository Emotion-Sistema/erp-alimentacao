-- 0106: Clube E-MOTION, parte 5b (decisão 0072; H20, H43, H71, H73, H78 e H98 a H109): o Clube na mesa e no balcão. Reversível
-- (0106 down, recusada se já houver código do Clube, comanda identificada ou movimento de pontos da comanda).
--
-- 1. O membro mostra no app um código do Clube que muda (6 números, 5 minutos, uso único); o atendente (ou o caixa) digita o
--    código na comanda e o membro fica identificado nela (um por comanda). Nada de CPF digitado: o código é a única porta.
-- 2. Na comanda identificada: os pontos entram quando a conta é paga (o mesmo extrato, H43; uma vez por marca de conta paga;
--    reaberta, sai o que entrou, compensatório); a troca de pontos por prêmio, lançada pelo atendente, cobre o item inteiro
--    (consumo na loja); a cortesia de aniversário pedida (H73), com a mesma regra da loja; as alergias do membro como alerta
--    na comanda e no ticket (como na 5a). O desconto do Clube não entra: é o desconto do aplicativo (H99).
-- 3. "Só o caixa marca Pago" continua: nada aqui recebe nem marca pagamento; os pontos seguem a marca de conta paga.

ALTER TABLE clube_ponto_movimento ADD COLUMN conta_evento_id integer REFERENCES pedido_conta_evento (id);
ALTER TABLE clube_ponto_movimento ADD COLUMN pedido_item_id integer REFERENCES pedido_item (id);

-- 1. O código do Clube para a comanda (H98): o membro pede no app ("Sua conta") um código de 6 números que vale 5 minutos e
--    serve uma vez. No banco, só o resumo (nunca o código). A loja grava; a hora e o prazo são do banco; só de membro ativo.
CREATE TABLE clube_codigo_comanda (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  resumo    text NOT NULL CHECK (resumo ~ '^[0-9a-f]{64}$'),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em timestamptz NOT NULL
);
CREATE INDEX clube_codigo_comanda_resumo ON clube_codigo_comanda (resumo, expira_em);
CREATE INDEX clube_codigo_comanda_conta ON clube_codigo_comanda (conta_id, criado_em);
CREATE TRIGGER clube_codigo_comanda_so_insercao BEFORE UPDATE ON clube_codigo_comanda FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
-- Apagar, só pelas funções de limpeza (revisão do PR 408, BAIXO 8): o código não usado, depois do prazo ou na exclusão da
-- conta. A marca é um parâmetro que as funções ligam só na transação delas; a proteção de verdade é nenhum papel ter DELETE.
CREATE FUNCTION clube_codigo_comanda_so_pela_limpeza() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('erp.codigo_comanda_limpeza', true), '') <> 'sim' THEN
    RAISE EXCEPTION 'O código do Clube só sai pela limpeza do banco.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION clube_codigo_comanda_so_pela_limpeza() FROM PUBLIC;
CREATE TRIGGER clube_codigo_comanda_so_pela_limpeza BEFORE DELETE ON clube_codigo_comanda FOR EACH ROW EXECUTE FUNCTION clube_codigo_comanda_so_pela_limpeza();
CREATE TRIGGER clube_codigo_comanda_sem_truncate BEFORE TRUNCATE ON clube_codigo_comanda FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE FUNCTION clube_codigo_comanda_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF clube_membro_ativo(NEW.conta_id) IS NULL THEN
    RAISE EXCEPTION 'Código do Clube só para membro ativo.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.criado_em := clock_timestamp();
  NEW.expira_em := clock_timestamp() + interval '5 minutes';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_codigo_comanda_confere() FROM PUBLIC;
CREATE TRIGGER clube_codigo_comanda_confere BEFORE INSERT ON clube_codigo_comanda FOR EACH ROW EXECUTE FUNCTION clube_codigo_comanda_confere();

-- O primeiro dos códigos sorteados que não bate com um código ainda valendo e não usado (nulo se todos batem). Só as funções
-- do banco usam.
CREATE FUNCTION clube_codigo_comanda_livre(p_candidatos text[]) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT x.c FROM unnest(p_candidatos) WITH ORDINALITY AS x(c, n)
  WHERE x.c ~ '^[0-9]{6}$' AND NOT EXISTS (
    SELECT 1 FROM clube_codigo_comanda k
    WHERE k.resumo = encode(sha256(convert_to('clube-comanda:' || x.c, 'UTF8')), 'hex') AND k.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM pedido_clube p WHERE p.codigo_id = k.id))
  ORDER BY x.n LIMIT 1);
END $$;
REVOKE ALL ON FUNCTION clube_codigo_comanda_livre(text[]) FROM PUBLIC;

-- 1a. O código novo (revisão do PR 408, BAIXOS 5 e 7): a loja passa o segredo da sessão do aparelho; o banco acha a conta
--     (sessão aberta e no prazo, conta não apagada), sorteia os 6 números e sorteia de novo se o resumo bater com um código
--     ainda valendo e não usado. Um sorteio de cada vez (a trava do banco). Devolve o código (só desta vez) ou nulo sem sessão.
CREATE FUNCTION clube_codigo_comanda_novo(p_segredo text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v_codigo text;
BEGIN
  SELECT s.conta_id INTO v_conta FROM cliente_sessao s
  WHERE s.resumo = sha256(convert_to(p_segredo, 'UTF8')) AND s.encerrada_em IS NULL AND s.expira_em > now()
    AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = s.conta_id);
  IF v_conta IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_codigo_comanda'));
  -- 50 sorteios de 32 bits do sorteio forte do banco (gen_random_uuid), cada um em 6 números; fica o primeiro que não bate.
  v_codigo := clube_codigo_comanda_livre(ARRAY(
    SELECT lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0')
    FROM generate_series(1, 50)));
  IF v_codigo IS NOT NULL THEN
    INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em)
    VALUES (v_conta, encode(sha256(convert_to('clube-comanda:' || v_codigo, 'UTF8')), 'hex'), clock_timestamp());
    RETURN v_codigo;
  END IF;
  RAISE EXCEPTION 'Não deu para sortear um código do Clube agora.' USING ERRCODE = 'check_violation';
END $$;
REVOKE ALL ON FUNCTION clube_codigo_comanda_novo(text) FROM PUBLIC;

-- 1b. A limpeza dos códigos (revisão do PR 408, BAIXO 8): o worker apaga os não usados vencidos há mais de 1 dia; os usados
--     ficam (a comanda identificada aponta para eles; só o resumo de um código que não vale mais).
CREATE FUNCTION clube_codigos_comanda_limpar() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('erp.codigo_comanda_limpeza', 'sim', true);
  DELETE FROM clube_codigo_comanda c WHERE c.expira_em < clock_timestamp() - interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.codigo_comanda_limpeza', '', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION clube_codigos_comanda_limpar() FROM PUBLIC;

-- Na exclusão da conta (a marca do fim da conta): os códigos dela ainda não usados saem na hora.
CREATE FUNCTION cliente_conta_fim_apaga_codigos_do_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM set_config('erp.codigo_comanda_limpeza', 'sim', true);
  DELETE FROM clube_codigo_comanda c WHERE c.conta_id = NEW.conta_id AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id);
  PERFORM set_config('erp.codigo_comanda_limpeza', '', true);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION cliente_conta_fim_apaga_codigos_do_clube() FROM PUBLIC;
CREATE TRIGGER cliente_conta_fim_apaga_codigos_do_clube AFTER INSERT ON cliente_conta_fim FOR EACH ROW EXECUTE FUNCTION cliente_conta_fim_apaga_codigos_do_clube();

-- 2. A comanda identificada (mesa ou balcão; um membro por comanda). Só pelas funções da gestão; só de inserção.
CREATE TABLE pedido_clube (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id integer NOT NULL REFERENCES pedido (id),
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  codigo_id bigint NOT NULL UNIQUE REFERENCES clube_codigo_comanda (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_clube_pedido ON pedido_clube (pedido_id, id);
CREATE INDEX pedido_clube_conta ON pedido_clube (conta_id);
CREATE TABLE pedido_clube_fim (
  pedido_clube_id integer PRIMARY KEY REFERENCES pedido_clube (id),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- A cortesia de aniversário pedida na comanda (H73): quem lançou e quando (os pontos entram na conta, como pela loja).
CREATE TABLE pedido_clube_cortesia (
  pedido_clube_id integer NOT NULL REFERENCES pedido_clube (id),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_clube_cortesia_pc ON pedido_clube_cortesia (pedido_clube_id);
CREATE TRIGGER pedido_clube_so_insercao BEFORE UPDATE OR DELETE ON pedido_clube FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_clube_sem_truncate BEFORE TRUNCATE ON pedido_clube FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_clube_fim_so_insercao BEFORE UPDATE OR DELETE ON pedido_clube_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_clube_fim_sem_truncate BEFORE TRUNCATE ON pedido_clube_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_clube_cortesia_so_insercao BEFORE UPDATE OR DELETE ON pedido_clube_cortesia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_clube_cortesia_sem_truncate BEFORE TRUNCATE ON pedido_clube_cortesia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O membro identificado agora na comanda (sem fim), ou nulo.
CREATE FUNCTION clube_comanda_ativa(p_pedido integer) RETURNS TABLE (id integer, conta_id integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.conta_id FROM pedido_clube c
  WHERE c.pedido_id = p_pedido AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim f WHERE f.pedido_clube_id = c.id)
  ORDER BY c.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION clube_comanda_ativa(integer) FROM PUBLIC;

-- A comanda aberta: da loja física, sem fim e sem a conta paga (a última marca da conta não é "quitada").
CREATE FUNCTION clube_comanda_aberta(p_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM pedido p WHERE p.id = p_pedido AND p.canal = 'loja')
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p_pedido)
    AND coalesce((SELECT e.tipo FROM pedido_conta_evento e WHERE e.pedido_id = p_pedido ORDER BY e.id DESC LIMIT 1), '') <> 'quitada'
$$;
REVOKE ALL ON FUNCTION clube_comanda_aberta(integer) FROM PUBLIC;

-- Os prêmios do Clube que valem na comanda (só da loja física; os da loja online seguem a regra da 0095): o item do prêmio ainda na conta (não tirado, não cancelado inteiro) e a troca
-- não desfeita.
CREATE FUNCTION clube_premios_da_comanda(p_pedido integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::int FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id JOIN pedido p ON p.id = ri.pedido_id
  WHERE ri.pedido_id = p_pedido AND p.canal = 'loja' AND i.removido_em IS NULL
    AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)
    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = i.id AND m.tipo = 'resgate_desfeito')
$$;
REVOKE ALL ON FUNCTION clube_premios_da_comanda(integer) FROM PUBLIC;

-- 2a. Identificar o membro na comanda pelo código (H98). Uma de cada vez por comanda (a trava do pedido). O código: o resumo
--     que só UMA conta tem valendo agora, ainda não usado. Respostas sem dizer nada da conta: identificado, codigo_invalido,
--     ja_identificada, fechada, clube_desligado, proprio_funcionario (quem identifica é ligado à conta como funcionário,
--     H109) e teto_do_dia:<conta> (a conta já está em 5 comandas identificadas hoje, H109; o número da conta vai para o
--     alerta dos sócios, nunca para a tela). Trava: o pedido, depois a conta.
CREATE FUNCTION clube_comanda_identificar(p_pedido integer, p_resumo text, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  n integer;
  v_fuso text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Identificar na comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT clube_comanda_aberta(p_pedido) THEN
    RETURN 'fechada';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_comanda_ativa(p_pedido)) THEN
    RETURN 'ja_identificada';
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 'clube_desligado';
  END IF;
  SELECT count(*) INTO n FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id);
  IF n <> 1 THEN
    RETURN 'codigo_invalido';
  END IF;
  SELECT c.id, c.conta_id INTO k FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id)
  FOR UPDATE;
  IF clube_membro_ativo(k.conta_id) IS NULL THEN
    RETURN 'codigo_invalido';
  END IF;
  -- H109 (revisão do PR 408, M4): quem da equipe é ligado à conta (mesmo que o vínculo já tenha terminado) não identifica a
  -- conta dele; e cada conta entra em no máximo 5 comandas por dia (no fuso da unidade), uma conta de cada vez.
  IF EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = k.conta_id AND f.usuario_id = p_por) THEN
    RETURN 'proprio_funcionario';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  IF (SELECT count(*) FROM pedido_clube x
      WHERE x.conta_id = k.conta_id AND x.em >= date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso) >= 5 THEN
    RETURN 'teto_do_dia:' || k.conta_id;
  END IF;
  INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por) VALUES (p_pedido, k.conta_id, k.id, p_por);
  RETURN 'identificado';
EXCEPTION WHEN unique_violation THEN
  -- O mesmo código usado ao mesmo tempo em outra comanda: só uma fica com ele.
  RETURN 'codigo_invalido';
END $$;
REVOKE ALL ON FUNCTION clube_comanda_identificar(integer, text, integer) FROM PUBLIC;

-- 2b. Tirar o membro da comanda (engano do atendente): só com a comanda aberta e sem prêmio do Clube valendo nela.
CREATE FUNCTION clube_comanda_tirar(p_pedido integer, p_por integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Tirar da comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  SELECT a.id INTO v_id FROM clube_comanda_ativa(p_pedido) a;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  IF NOT clube_comanda_aberta(p_pedido) THEN
    RAISE EXCEPTION 'A conta desta comanda já foi paga ou fechada: o Clube fica como está.' USING ERRCODE = 'check_violation', HINT = 'comanda_fechada';
  END IF;
  IF clube_premios_da_comanda(p_pedido) > 0 THEN
    RAISE EXCEPTION 'Esta comanda tem prêmio do Clube: tire o prêmio antes.' USING ERRCODE = 'check_violation', HINT = 'premio_na_comanda';
  END IF;
  INSERT INTO pedido_clube_fim (pedido_clube_id, por) VALUES (v_id, p_por);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_tirar(integer, integer) FROM PUBLIC;

-- 2c. "Para outra pessoa" num item da comanda identificada (H32 na mesa, H100): só antes de ir para a cozinha; uma vez.
CREATE FUNCTION clube_comanda_para_outra(p_pedido integer, p_item integer, p_por integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Marcar o item sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  -- A trava do pedido primeiro (a mesma ordem das outras funções da comanda: o pedido, depois a conta).
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM clube_comanda_ativa(p_pedido))
     OR NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = p_item AND r.pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'Item não encontrado nesta comanda do Clube.' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (p_item, 'outra') ON CONFLICT (pedido_item_id) DO NOTHING;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_para_outra(integer, integer, integer) FROM PUBLIC;

-- 2d. O que a comanda mostra do Clube (só a gestão): as alergias do membro (só os nomes) e os itens "para outra pessoa".
--     Só com a comanda aberta.
CREATE FUNCTION clube_comanda_alerta(p_pedido integer) RETURNS TABLE (nomes text[], outra boolean, itens_para_outra integer[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT
    (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
       FROM unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo),
    a.outra,
    (SELECT coalesce(array_agg(q.pedido_item_id ORDER BY q.pedido_item_id), '{}') FROM pedido_item_para_quem q
       JOIN pedido_item i ON i.id = q.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
       WHERE r.pedido_id = p_pedido AND q.para = 'outra')
  FROM clube_comanda_ativa(p_pedido) pc
  JOIN clube_membro_alergia a ON a.conta_id = pc.conta_id
  WHERE clube_comanda_aberta(p_pedido) AND clube_membro_ativo(pc.conta_id) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION clube_comanda_alerta(integer) FROM PUBLIC;

-- 2e. A cortesia de aniversário pedida na comanda (H73): a mesma regra da loja (clube_cortesia_pedir: na semana, uma vez
--     por ano, ligada), com quem lançou registrado.
CREATE FUNCTION clube_comanda_cortesia(p_pedido integer, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  pc record;
  r text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Cortesia na comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(p_pedido) a;
  IF pc.id IS NULL OR NOT clube_comanda_aberta(p_pedido) THEN
    RETURN 'sem_membro';
  END IF;
  r := clube_cortesia_pedir(pc.conta_id);
  IF r = 'dada' THEN
    INSERT INTO pedido_clube_cortesia (pedido_clube_id, por) VALUES (pc.id, p_por);
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_cortesia(integer, integer) FROM PUBLIC;

-- Até quando a cortesia de aniversário dá para pedir, para o membro identificado na comanda aberta (só a data; a gestão não
-- executa a função da loja, que é por conta).
CREATE FUNCTION clube_comanda_cortesia_disponivel(p_pedido integer) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT clube_cortesia_disponivel(a.conta_id) FROM clube_comanda_ativa(p_pedido) a WHERE clube_comanda_aberta(p_pedido)
$$;
REVOKE ALL ON FUNCTION clube_comanda_cortesia_disponivel(integer) FROM PUBLIC;

-- 2f. A troca de pontos por prêmio na comanda (lançada pelo atendente a pedido do cliente): o item do prêmio já lançado na
--     rodada aberta (1 unidade, sem escolha), a linha da troca (versão e pontos do dia) e os pontos saem na hora. O banco
--     confere tudo (clube_resgate_item_confere e clube_ponto_movimento_confere).
CREATE FUNCTION clube_comanda_trocar(p_item integer, p_premio integer, p_por integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
  pc record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Troca na comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.id, x.produto_id, r.pedido_id INTO i FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = p_item;
  -- A trava do pedido primeiro (o pedido, depois a conta, como nas outras funções da comanda).
  PERFORM 1 FROM pedido p WHERE p.id = i.pedido_id FOR UPDATE;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = clube_premio_vigente(p_premio);
  SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(i.pedido_id) a;
  IF i.id IS NULL OR v.id IS NULL OR pc.id IS NULL THEN
    RAISE EXCEPTION 'Troca na comanda sem o item, o prêmio ou o membro: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM clube_pontos_vencer(pc.conta_id);
  INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
  VALUES (i.id, i.pedido_id, p_premio, v.id, v.pontos, (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id));
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por) VALUES (pc.conta_id, 'resgate', -v.pontos, i.id, p_por);
  RETURN v.pontos;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_trocar(integer, integer, integer) FROM PUBLIC;

-- 3. Os movimentos do extrato da comanda: o ganho e o estorno ligados à marca da conta (quitada e reaberta), a troca e a
--    troca desfeita ligadas ao item do prêmio.
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_forma;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_forma CHECK (CASE tipo
  WHEN 'ganho' THEN pontos > 0 AND num_nonnulls(loja_pedido_id, conta_evento_id) = 1 AND pedido_item_id IS NULL AND lote_id IS NULL AND versao_id IS NOT NULL AND expira_em IS NOT NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'estorno' THEN pontos < 0 AND num_nonnulls(loja_pedido_id, conta_evento_id) = 1 AND pedido_item_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'vencimento' THEN pontos < 0 AND loja_pedido_id IS NULL AND conta_evento_id IS NULL AND pedido_item_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'conta_apagada' THEN loja_pedido_id IS NULL AND conta_evento_id IS NULL AND pedido_item_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate' THEN pontos < 0 AND num_nonnulls(loja_pedido_id, pedido_item_id) = 1 AND conta_evento_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate_desfeito' THEN pontos > 0 AND num_nonnulls(loja_pedido_id, pedido_item_id) = 1 AND conta_evento_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  ELSE pontos > 0 AND conta_evento_id IS NULL AND pedido_item_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NOT NULL AND presente IS NOT NULL AND presente_ref IS NOT NULL
END);
CREATE UNIQUE INDEX clube_ponto_um_ganho_da_comanda ON clube_ponto_movimento (conta_evento_id) WHERE tipo = 'ganho';
CREATE UNIQUE INDEX clube_ponto_um_estorno_da_comanda ON clube_ponto_movimento (conta_evento_id) WHERE tipo = 'estorno';
CREATE UNIQUE INDEX clube_ponto_um_resgate_do_item ON clube_ponto_movimento (pedido_item_id) WHERE tipo = 'resgate';
CREATE UNIQUE INDEX clube_ponto_um_resgate_desfeito_do_item ON clube_ponto_movimento (pedido_item_id) WHERE tipo = 'resgate_desfeito';

-- 3a. A conta sem a taxa de serviço (H101): a base (itens menos o desconto) de um total que já tem o serviço arredondado
--     (serviço = piso((base * % + 50) / 100), a regra de parteEmCentavos). A conta cresce sempre: há no máximo uma base.
CREATE FUNCTION caixa_base_sem_servico(p_total integer, p_porcento integer) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT b::int FROM generate_series(greatest(0, (p_total::bigint * 100) / (100 + p_porcento) - 2), (p_total::bigint * 100) / (100 + p_porcento) + 2) AS b
  WHERE b + (b * p_porcento + 50) / 100 = p_total ORDER BY b LIMIT 1
$$;
REVOKE ALL ON FUNCTION caixa_base_sem_servico(integer, integer) FROM PUBLIC;

-- 3b. Os pontos de uma conta paga da comanda (H101, H43): do membro identificado (ativo), com as regras que valem agora; a
--     base é o total pago sem a taxa de serviço e sem a parte da empresa (convênio); reais inteiros. Nada: sem linha.
CREATE FUNCTION clube_pontos_da_comanda(p_evento integer) RETURNS TABLE (conta_id integer, pontos integer, versao_id integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  pc record;
  v record;
  base integer;
  fatura integer;
  n integer;
BEGIN
  SELECT x.id, x.pedido_id, x.tipo, x.total_centavos, p.servico_porcento, p.canal INTO e
    FROM pedido_conta_evento x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = p_evento;
  IF e.id IS NULL OR e.tipo <> 'quitada' OR e.canal <> 'loja' THEN
    RETURN;
  END IF;
  SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(e.pedido_id) a;
  IF pc.id IS NULL OR clube_membro_ativo(pc.conta_id) IS NULL THEN
    RETURN;
  END IF;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF v.id IS NULL OR NOT v.ligado OR v.pontos_por_real <= 0 OR v.pontos_validade_meses IS NULL THEN
    RETURN;
  END IF;
  base := caixa_base_sem_servico(e.total_centavos, e.servico_porcento);
  SELECT coalesce(sum(g.valor_centavos), 0) INTO fatura FROM pedido_pagamento g
  WHERE g.pedido_id = e.pedido_id AND g.forma = 'fatura_empresa' AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno s WHERE s.pagamento_id = g.id);
  n := (greatest(coalesce(base, 0) - fatura, 0) / 100) * v.pontos_por_real;
  IF n > 0 THEN
    conta_id := pc.conta_id;
    pontos := n;
    versao_id := v.id;
    RETURN NEXT;
  END IF;
END $$;
REVOKE ALL ON FUNCTION clube_pontos_da_comanda(integer) FROM PUBLIC;

-- O ganho mais novo da comanda que ainda não saiu por estorno.
CREATE FUNCTION clube_ganho_da_comanda(p_pedido integer) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id
  WHERE e.pedido_id = p_pedido AND m.tipo = 'ganho' AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.lote_id = m.id AND x.tipo = 'estorno')
  ORDER BY m.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION clube_ganho_da_comanda(integer) FROM PUBLIC;

-- 3c. Conta paga (quitada): os pontos entram, uma vez por marca (a chave única). Conta reaberta (um pagamento estornado):
--     sai o que o ganho deu e ainda não venceu (compensatório, H40); paga de novo, um ganho novo. Um ganho que não confere
--     nunca derruba o pagamento (só não entra, com um aviso no registro do banco).
CREATE FUNCTION pedido_conta_evento_pontos_do_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  g record;
  tira integer;
  autor integer := coalesce(NEW.por, (SELECT t.id FROM loja_autor_tecnico() t));
BEGIN
  IF NEW.tipo = 'quitada' THEN
    SELECT x.* INTO r FROM clube_pontos_da_comanda(NEW.id) x;
    IF r.conta_id IS NULL THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || r.conta_id));
    IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = r.conta_id) THEN
      RETURN NULL;
    END IF;
    BEGIN
      INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
      VALUES (r.conta_id, 'ganho', r.pontos, NEW.id, r.versao_id, 'infinity', autor)
      ON CONFLICT (conta_evento_id) WHERE tipo = 'ganho' DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      RAISE WARNING 'Pontos do Clube da comanda não entraram (pedido %).', NEW.pedido_id;
    END;
  ELSIF NEW.tipo = 'reaberta' THEN
    SELECT x.id, x.conta_id, x.pontos INTO g FROM clube_ponto_movimento x WHERE x.id = clube_ganho_da_comanda(NEW.pedido_id);
    IF g.id IS NULL THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || g.conta_id));
    IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = g.conta_id) THEN
      RETURN NULL;
    END IF;
    tira := g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0);
    IF tira > 0 THEN
      INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, lote_id, por)
      VALUES (g.conta_id, 'estorno', -tira, NEW.id, g.id, autor)
      ON CONFLICT (lote_id) WHERE tipo = 'estorno' DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_conta_evento_pontos_do_clube() FROM PUBLIC;
CREATE TRIGGER pedido_conta_evento_pontos_do_clube AFTER INSERT ON pedido_conta_evento FOR EACH ROW EXECUTE FUNCTION pedido_conta_evento_pontos_do_clube();

-- 3d. A conferência própria dos movimentos da comanda (chamada pela conferência do extrato).
CREATE FUNCTION clube_ponto_movimento_confere_comanda(m clube_ponto_movimento) RETURNS clube_ponto_movimento
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  r record;
  g record;
  ri record;
  rs record;
  pc record;
  v integer;
  esperado integer;
BEGIN
  IF m.loja_pedido_id IS NOT NULL THEN
    RAISE EXCEPTION 'Movimento do Clube da comanda com pedido online: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF m.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO r FROM clube_pontos_da_comanda(m.conta_evento_id) x;
    IF e.id IS NULL OR e.tipo <> 'quitada' OR e.id <> (SELECT max(x.id) FROM pedido_conta_evento x WHERE x.pedido_id = e.pedido_id)
       OR r.conta_id IS DISTINCT FROM m.conta_id OR r.pontos IS DISTINCT FROM m.pontos OR r.versao_id IS DISTINCT FROM m.versao_id
       OR clube_ganho_da_comanda(e.pedido_id) IS NOT NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com a conta paga da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = m.versao_id;
    m.expira_em := m.em + make_interval(months => v);
  ELSIF m.tipo = 'estorno' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = m.lote_id AND x.conta_id = m.conta_id AND x.tipo = 'ganho';
    IF e.id IS NULL OR e.tipo <> 'reaberta' OR g.id IS NULL OR g.id IS DISTINCT FROM clube_ganho_da_comanda(e.pedido_id) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem a conta reaberta da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF m.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF m.tipo = 'resgate' THEN
    -- A troca na comanda: o item de prêmio desta comanda, do membro identificado (ativo), o Clube ligado, nada vencido por
    -- gravar e o saldo (positivo) que cobre a troca. Duas trocas da mesma conta passam uma de cada vez (a trava da conta).
    SELECT x.pedido_id, x.pontos INTO ri FROM clube_resgate_item x WHERE x.pedido_item_id = m.pedido_item_id;
    SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(ri.pedido_id) a;
    IF ri.pedido_id IS NULL OR pc.conta_id IS DISTINCT FROM m.conta_id OR m.pontos <> -ri.pontos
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
REVOKE ALL ON FUNCTION clube_ponto_movimento_confere_comanda(clube_ponto_movimento) FROM PUBLIC;

-- 3e. O prêmio tirado da comanda antes da cozinha (ou a comanda desistida): os pontos voltam, uma vez.
CREATE FUNCTION clube_comanda_desfaz_troca(p_item integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rs record;
BEGIN
  SELECT x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.pedido_item_id = p_item AND x.tipo = 'resgate';
  IF rs.conta_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || rs.conta_id));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = rs.conta_id) THEN
    RETURN;
  END IF;
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por)
  VALUES (rs.conta_id, 'resgate_desfeito', -rs.pontos, p_item, (SELECT t.id FROM loja_autor_tecnico() t))
  ON CONFLICT (pedido_item_id) WHERE tipo = 'resgate_desfeito' DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_desfaz_troca(integer) FROM PUBLIC;

CREATE FUNCTION pedido_item_premio_do_clube() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- O envio por partes (decisão 0034) copia o que fica para depois: o prêmio do Clube vai na rodada em que foi trocado; o
    -- "para quem" vai junto com o item.
    IF EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = NEW.veio_de) THEN
      RAISE EXCEPTION 'O prêmio do Clube vai na rodada em que foi trocado: envie com ele.' USING ERRCODE = 'check_violation', HINT = 'premio_fica';
    END IF;
    INSERT INTO pedido_item_para_quem (pedido_item_id, para) SELECT NEW.id, q.para FROM pedido_item_para_quem q WHERE q.pedido_item_id = NEW.veio_de;
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = NEW.id) THEN
    RETURN NULL;
  END IF;
  IF NEW.quantidade <> 1 OR NEW.escolha IS DISTINCT FROM OLD.escolha THEN
    RAISE EXCEPTION 'O prêmio do Clube é 1 unidade, sem escolha: para mudar, tire o prêmio.' USING ERRCODE = 'check_violation', HINT = 'premio_fica';
  END IF;
  IF NEW.removido_em IS NOT NULL AND OLD.removido_em IS NULL
     AND (SELECT r.estado FROM pedido_rodada r WHERE r.id = NEW.rodada_id) <> 'enviada' THEN
    PERFORM clube_comanda_desfaz_troca(NEW.id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_item_premio_do_clube() FROM PUBLIC;
CREATE TRIGGER pedido_item_premio_do_clube_copia AFTER INSERT ON pedido_item FOR EACH ROW WHEN (NEW.veio_de IS NOT NULL) EXECUTE FUNCTION pedido_item_premio_do_clube();
CREATE TRIGGER pedido_item_premio_do_clube AFTER UPDATE OF quantidade, escolha, removido_em ON pedido_item FOR EACH ROW EXECUTE FUNCTION pedido_item_premio_do_clube();

-- A comanda desistida (nada foi para a cozinha): os prêmios trocados nela voltam.
CREATE FUNCTION pedido_fim_desfaz_trocas_do_clube() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x record;
BEGIN
  FOR x IN SELECT ri.pedido_item_id FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
           WHERE ri.pedido_id = NEW.pedido_id AND r.estado <> 'enviada' ORDER BY ri.pedido_item_id LOOP
    PERFORM clube_comanda_desfaz_troca(x.pedido_item_id);
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_fim_desfaz_trocas_do_clube() FROM PUBLIC;
CREATE TRIGGER pedido_fim_desfaz_trocas_do_clube AFTER INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION pedido_fim_desfaz_trocas_do_clube();

-- 3f. Prêmio do Clube na comanda não soma com outro desconto (H102): com um prêmio valendo, nenhum desconto (funcionário,
--     convênio, cortesia, valor ou percentual) entra; tirar o desconto ("nenhum") sempre pode.
CREATE FUNCTION pedido_desconto_sem_premio_do_clube() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.tipo <> 'nenhum' AND clube_premios_da_comanda(NEW.pedido_id) > 0 THEN
    RAISE EXCEPTION 'Esta comanda tem prêmio do Clube: outro desconto não entra junto.' USING ERRCODE = 'check_violation', HINT = 'premio_na_comanda';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_desconto_sem_premio_do_clube() FROM PUBLIC;
CREATE TRIGGER pedido_desconto_sem_premio_do_clube BEFORE INSERT ON pedido_desconto FOR EACH ROW EXECUTE FUNCTION pedido_desconto_sem_premio_do_clube();

-- 6. A entrada no Clube que espera a conferência, para a cópia dos dados (revisão do PR 404, rodada 2, BAIXO 1): a função
--    recebe o segredo da sessão do aparelho e acha a conta pelo resumo calculado dentro do banco (revisão do PR 408, BAIXO 5) (sessão aberta, no prazo, conta com dados),
--    e não aceita mais o número de uma conta qualquer. A de antes (por conta) sai.
DROP FUNCTION clube_entrada_da_conta(integer);
CREATE FUNCTION clube_entrada_da_sessao(p_segredo text)
RETURNS TABLE (pedida_em timestamptz, cpf_cifrado text, nascimento date, cep text, endereco jsonb, ofertas boolean, alergenicos text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.pedida_em, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas, d.alergenicos, d.outra
  FROM cliente_sessao s
  JOIN clube_entrada_conferencia c ON c.conta_id = s.conta_id
  JOIN clube_entrada_conferencia_dados d ON d.conferencia_id = c.id
  WHERE s.resumo = sha256(convert_to(p_segredo, 'UTF8')) AND s.encerrada_em IS NULL AND s.expira_em > now()
    AND EXISTS (SELECT 1 FROM cliente_dados x WHERE x.conta_id = s.conta_id)
  ORDER BY c.id
$$;
REVOKE ALL ON FUNCTION clube_entrada_da_sessao(text) FROM PUBLIC;

-- 4. As funções trocadas (a volta devolve as de antes, letra por letra).
CREATE OR REPLACE FUNCTION clube_pontos_lotes(p_conta integer) RETURNS TABLE (lote_id bigint, pontos integer, em timestamptz, expira_em timestamptz, restante integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
-- Custo (revisão 2 do PR 385, item B): quase linear no tamanho do extrato. Os lotes vêm de uma consulta só, com a posição
-- de cada um na ordem de uso (os que vencem primeiro); os que podem pagar uma troca ficam num heap por essa posição (o de
-- cima é sempre o próximo a usar; os mortos, vazios ou vencidos saem quando chegam ao topo); a dívida é uma fila com o
-- total corrido (sem dívida, nada a percorrer); a troca desfeita só olha as partes nascidas depois da troca; o lote do
-- estorno e do vencimento é achado por busca binária. Listas com atribuição por posição (sem copiar a lista a cada parte).
DECLARE
  m record;
  -- os lotes, na ordem em que entraram no extrato: id, pontos, quando, vence, o que tem, se foi estornado, a posição na
  -- ordem de uso, e a primeira parte que pode ser dele
  lid bigint[];
  lpt integer[];
  lem timestamptz[];
  lvc timestamptz[];
  lrs bigint[];
  lmo boolean[];
  pos integer[];
  lp1 integer[];
  npos integer[];
  total integer;
  n integer := 0;
  -- o heap dos lotes que podem pagar (índices dos lotes), pela posição
  h integer[] := '{}';
  hs integer := 0;
  c integer;
  f integer;
  t integer;
  -- as partes das trocas: a troca (o pedido online), o lote que segura, quanto
  ptr bigint[] := '{}';
  plo integer[] := '{}';
  pqt bigint[] := '{}';
  np integer := 0;
  -- cada troca e a primeira parte dela
  tl bigint[] := '{}';
  ti integer[] := '{}';
  nt integer := 0;
  -- a dívida: fila (a troca, quanto), o começo e o total
  dtr bigint[] := '{}';
  dqt bigint[] := '{}';
  nd integer := 0;
  dini integer := 1;
  divida bigint := 0;
  -- os pedidos de lote a atender (a troca, quanto)
  rqt bigint[] := '{}';
  rqq bigint[] := '{}';
  rn integer := 0;
  ri integer;
  i integer;
  k integer;
  lo integer;
  hi integer;
  falta bigint;
  x bigint;
  tira boolean;
  -- o relógio do extrato: o maior "quando" visto até o movimento (o vencido num momento continua vencido depois)
  relogio timestamptz := '-infinity';
BEGIN
  SELECT array_agg(g.id ORDER BY g.id), array_agg(g.pontos ORDER BY g.id), array_agg(g.em ORDER BY g.id), array_agg(g.expira_em ORDER BY g.id),
         array_agg(g.p ORDER BY g.id), array_agg(g.c ORDER BY g.p)
    INTO lid, lpt, lem, lvc, pos, npos
  FROM (SELECT mv.id, mv.pontos, mv.em, mv.expira_em,
          row_number() OVER (ORDER BY mv.expira_em, mv.em, mv.id)::int AS p,
          row_number() OVER (ORDER BY mv.id)::int AS c
        FROM clube_ponto_movimento mv WHERE mv.conta_id = p_conta AND mv.tipo IN ('ganho', 'presente')) g;
  total := coalesce(array_length(lid, 1), 0);
  IF total = 0 THEN
    RETURN;
  END IF;
  lrs := array_fill(0::bigint, ARRAY[total]);
  lmo := array_fill(false, ARRAY[total]);
  lp1 := array_fill(1, ARRAY[total]);
  FOR m IN SELECT g.id, g.tipo, g.pontos, g.lote_id, coalesce(g.loja_pedido_id::bigint, -g.pedido_item_id::bigint) AS loja_pedido_id, g.em FROM clube_ponto_movimento g
           WHERE g.conta_id = p_conta ORDER BY g.id LOOP
    relogio := greatest(relogio, m.em);
    IF m.tipo IN ('ganho', 'presente') THEN
      n := n + 1;
      lrs[n] := m.pontos;
      lp1[n] := np + 1;
      -- A dívida, na ordem em que nasceu, é coberta primeiro pelo lote novo (H17 "A").
      WHILE divida > 0 AND lrs[n] > 0 AND dini <= nd LOOP
        IF dqt[dini] > 0 THEN
          x := least(dqt[dini], lrs[n]);
          lrs[n] := lrs[n] - x;
          dqt[dini] := dqt[dini] - x;
          divida := divida - x;
          np := np + 1; ptr[np] := dtr[dini]; plo[np] := n; pqt[np] := x;
        END IF;
        IF dqt[dini] <= 0 THEN
          dini := dini + 1;
        END IF;
      END LOOP;
      IF lrs[n] > 0 THEN
        hs := hs + 1; h[hs] := n; c := hs;
        WHILE c > 1 LOOP
          f := c / 2;
          EXIT WHEN pos[h[f]] <= pos[h[c]];
          t := h[f]; h[f] := h[c]; h[c] := t; c := f;
        END LOOP;
      END IF;
    ELSIF m.tipo = 'resgate' THEN
      nt := nt + 1; tl[nt] := m.loja_pedido_id; ti[nt] := np + 1;
      rn := rn + 1; rqt[rn] := m.loja_pedido_id; rqq[rn] := -m.pontos;
    ELSIF m.tipo = 'resgate_desfeito' THEN
      k := array_position(tl, m.loja_pedido_id::bigint);
      IF k IS NOT NULL THEN
        FOR k IN ti[k] .. np LOOP
          IF ptr[k] = m.loja_pedido_id AND pqt[k] > 0 THEN
            i := plo[k];
            IF lrs[i] <= 0 THEN
              -- O lote volta a ter pontos: entra de novo no heap (se estiver vencido, sai na próxima vez que chegar ao topo).
              hs := hs + 1; h[hs] := i; c := hs;
              WHILE c > 1 LOOP
                f := c / 2;
                EXIT WHEN pos[h[f]] <= pos[h[c]];
                t := h[f]; h[f] := h[c]; h[c] := t; c := f;
              END LOOP;
            END IF;
            lrs[i] := lrs[i] + pqt[k];
            pqt[k] := 0;
          END IF;
        END LOOP;
        IF divida > 0 THEN
          FOR k IN dini .. nd LOOP
            IF dtr[k] = m.loja_pedido_id AND dqt[k] > 0 THEN
              divida := divida - dqt[k];
              dqt[k] := 0;
            END IF;
          END LOOP;
        END IF;
      END IF;
    ELSIF m.tipo IN ('vencimento', 'estorno') THEN
      lo := 1; hi := total; i := NULL;
      WHILE lo <= hi LOOP
        k := (lo + hi) / 2;
        IF lid[k] = m.lote_id THEN
          i := k;
          EXIT;
        ELSIF lid[k] < m.lote_id THEN
          lo := k + 1;
        ELSE
          hi := k - 1;
        END IF;
      END LOOP;
      IF i IS NOT NULL THEN
        IF m.tipo = 'vencimento' THEN
          lrs[i] := lrs[i] + m.pontos;
        ELSE
          lrs[i] := 0;
          lmo[i] := true;
          -- As partes que o lote estornado segurava pedem outro lote (ou viram dívida).
          FOR k IN lp1[i] .. np LOOP
            IF plo[k] = i AND pqt[k] > 0 THEN
              rn := rn + 1; rqt[rn] := ptr[k]; rqq[rn] := pqt[k];
              pqt[k] := 0;
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
    -- Os pedidos de lote (da troca ou do estorno): os lotes que existem e não venceram neste momento (pelo relógio do
    -- extrato; o vencido sai do heap de vez, e só volta se uma troca desfeita lhe devolver pontos), os que vencem primeiro
    -- (H51); o que faltar vira dívida.
    FOR ri IN 1 .. rn LOOP
      falta := rqq[ri];
      WHILE falta > 0 AND hs > 0 LOOP
        i := h[1];
        tira := lmo[i] OR lrs[i] <= 0 OR lvc[i] <= relogio;
        IF NOT tira THEN
          x := least(falta, lrs[i]);
          lrs[i] := lrs[i] - x;
          falta := falta - x;
          np := np + 1; ptr[np] := rqt[ri]; plo[np] := i; pqt[np] := x;
          tira := lrs[i] <= 0;
        END IF;
        IF tira THEN
          h[1] := h[hs]; hs := hs - 1; c := 1;
          LOOP
            f := 2 * c;
            EXIT WHEN f > hs;
            IF f < hs AND pos[h[f + 1]] < pos[h[f]] THEN
              f := f + 1;
            END IF;
            EXIT WHEN pos[h[c]] <= pos[h[f]];
            t := h[f]; h[f] := h[c]; h[c] := t; c := f;
          END LOOP;
        END IF;
      END LOOP;
      IF falta > 0 THEN
        nd := nd + 1; dtr[nd] := rqt[ri]; dqt[nd] := falta;
        divida := divida + falta;
      END IF;
    END LOOP;
    rn := 0;
  END LOOP;
  FOR k IN 1 .. total LOOP
    i := npos[k];
    lote_id := lid[i];
    pontos := lpt[i];
    em := lem[i];
    expira_em := lvc[i];
    restante := greatest(lrs[i], 0)::int;
    RETURN NEXT;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  g record;
  v integer;
  esperado integer;
  cfg record;
  mb record;
  rs record;
  ini date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || NEW.conta_id));
  IF NEW.tipo <> 'conta_apagada' AND EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Pontos do Clube em conta apagada: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  -- 0106 (parte 5b): os movimentos da comanda (mesa e balcão) têm a conferência própria.
  IF NEW.conta_evento_id IS NOT NULL OR NEW.pedido_item_id IS NOT NULL THEN
    RETURN clube_ponto_movimento_confere_comanda(NEW);
  END IF;
  IF NEW.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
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
    NEW.expira_em := NEW.em + make_interval(months => v);
  ELSIF NEW.tipo = 'estorno' THEN
    -- O lote de um pedido: o ganho dele ou o presente de boas-vindas que ele deu (H59: sai junto com o pedido).
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.conta_id = NEW.conta_id
      AND (x.tipo = 'ganho' OR (x.tipo = 'presente' AND x.presente = 'boas_vindas'));
    IF g.id IS NULL OR g.loja_pedido_id IS DISTINCT FROM NEW.loja_pedido_id
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = g.loja_pedido_id AND c.por = NEW.por) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem o pedido cancelado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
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
  ELSIF NEW.tipo = 'resgate' THEN
    -- A troca: o pedido online desta conta com o prêmio, o membro ativo, o Clube ligado, nada vencido por gravar e o saldo
    -- (positivo) que cobre a troca inteira. Duas trocas da mesma conta passam uma de cada vez (a trava da conta).
    SELECT x.id, x.conta_id, x.resgate_pontos INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.resgate_pontos <= 0 OR NEW.pontos <> -o.resgate_pontos
       OR clube_membro_ativo(NEW.conta_id) IS NULL
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
       OR (clube_pontos_algum_vencido(NEW.conta_id)
           AND EXISTS (SELECT 1 FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0))
       OR clube_pontos_saldo(NEW.conta_id) < o.resgate_pontos THEN
      RAISE EXCEPTION 'Troca de pontos do Clube que não confere com o saldo ou o pedido: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'resgate_desfeito' THEN
    -- A troca desfeita: a troca deste pedido, o mesmo número, e o pedido que não foi feito (a cobrança vencida, que falhou,
    -- incerta ou a devolver, sem nada enviado para a cozinha). Pedido feito e depois devolvido: nunca (H17).
    SELECT x.id, x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.loja_pedido_id = NEW.loja_pedido_id AND x.tipo = 'resgate';
    IF rs.id IS NULL OR rs.conta_id <> NEW.conta_id OR NEW.pontos <> -rs.pontos
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = NEW.loja_pedido_id AND lp.estado IN ('expirado', 'falhou', 'incerto', 'estorno_pendente'))
       OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id WHERE x.id = NEW.loja_pedido_id AND y.estado = 'enviada') THEN
      RAISE EXCEPTION 'Troca desfeita de pontos do Clube sem o pedido que não foi feito: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    -- O presente: o membro ativo, o Clube ligado, o presente ligado em pontos com este número, a validade dele em dias e a
    -- referência certa de cada tipo.
    SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = NEW.presente;
    SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(NEW.conta_id);
    IF mb.id IS NULL OR cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS DISTINCT FROM NEW.pontos
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
      RAISE EXCEPTION 'Presente de pontos do Clube que não confere com o presente ligado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.presente = 'boas_vindas' THEN
      -- No primeiro pedido online pago da conta desde que entrou no Clube (sem contar os cancelados ou devolvidos), e sem
      -- outro presente de boas-vindas de pé na conta (H59: o do pedido cancelado saiu por estorno e volta a valer).
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      IF o.id IS NULL OR NEW.presente_ref <> 'pedido:' || o.id OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em
         OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                        WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id)
         OR EXISTS (SELECT 1 FROM clube_ponto_movimento b WHERE b.conta_id = NEW.conta_id AND b.tipo = 'presente' AND b.presente = 'boas_vindas'
                    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = b.id AND e.tipo = 'estorno'))
         OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                    WHERE x.conta_id = NEW.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em
                      AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)) THEN
        RAISE EXCEPTION 'Presente de boas-vindas do Clube fora do primeiro pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.presente = 'aniversario' THEN
      -- H55 (responsável, 23/12/2026): na semana do aniversário, do dia do aniversário até 6 dias depois, pelo relógio da
      -- loja; uma vez por ano, e o ano é o do dia do aniversário (a semana que vira o ano conta no ano em que começou).
      SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = NEW.conta_id;
      IF NEW.loja_pedido_id IS NOT NULL OR ini IS NULL OR NEW.presente_ref IS DISTINCT FROM to_char(ini, 'YYYY') THEN
        RAISE EXCEPTION 'Presente de aniversário do Clube fora da semana do aniversário: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
      -- 0098 (responsável, 24/12/2026): a cortesia de aniversário só entra quando a pessoa pede (clube_cortesia_pedir).
      IF current_setting('erp.clube_cortesia_pedida', true) IS DISTINCT FROM NEW.conta_id::text THEN
        RAISE EXCEPTION 'Cortesia de aniversário do Clube que não foi pedida: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      -- Sentimos sua falta: o último pedido online feito da conta desde que entrou (ou a entrada, sem pedido) há pelo menos
      -- os dias do presente.
      SELECT x.id, x.criado_em INTO o FROM loja_pedido x
      WHERE x.conta_id = NEW.conta_id AND x.criado_em >= mb.entrou_em
        AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = x.pedido_id AND y.estado = 'enviada')
      ORDER BY x.criado_em DESC, x.id DESC LIMIT 1;
      IF NEW.loja_pedido_id IS NOT NULL OR cfg.dias_sem_pedir IS NULL
         OR NEW.presente_ref <> (CASE WHEN o.id IS NULL THEN 'membro:' || mb.id ELSE 'pedido:' || o.id END)
         OR coalesce(o.criado_em, mb.entrou_em) + make_interval(days => cfg.dias_sem_pedir) > clock_timestamp() THEN
        RAISE EXCEPTION 'Presente "sentimos sua falta" do Clube antes do prazo: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- O de aniversário vence no fim do 6º dia depois do aniversário, no relógio da loja (H55); os outros, pela validade em
    -- dias do presente.
    NEW.expira_em := CASE WHEN NEW.presente = 'aniversario' THEN clube_fim_do_dia_na_loja(ini + 6)
                          ELSE NEW.em + make_interval(days => cfg.validade_dias) END;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
  -- 0106 (parte 5b): a troca na comanda (mesa ou balcão), lançada pelo atendente: a comanda aberta e identificada, o item na
  -- rodada que ainda não foi para a cozinha, no preço da loja, até 3 prêmios valendo, sem outro desconto na conta (H100).
  IF i.canal = 'loja' THEN
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR (SELECT r.estado FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = i.id) = 'enviada'
       OR NOT EXISTS (SELECT 1 FROM clube_comanda_ativa(NEW.pedido_id)) OR NOT clube_comanda_aberta(NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id)
       OR clube_premios_da_comanda(NEW.pedido_id) >= 3
       OR coalesce((SELECT d.tipo FROM pedido_desconto d WHERE d.pedido_id = NEW.pedido_id ORDER BY d.id DESC LIMIT 1), 'nenhum') <> 'nenhum' THEN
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
                                 (SELECT c.conta_id FROM clube_comanda_ativa(r.pedido_id) c)) AS conta_id) lp ON true
  JOIN clube_membro_alergia a ON a.conta_id = lp.conta_id
  WHERE ti.id = ANY (p_itens[1:2000])
    AND t.criado_em > clock_timestamp() - interval '12 hours'
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
    AND clube_membro_ativo(lp.conta_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_item_para_quem q WHERE q.pedido_item_id = ti.pedido_item_id AND q.para = 'outra')
$$;

CREATE OR REPLACE FUNCTION clube_membro_alergia_limpa_para_quem() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  -- 0106: os pedidos online da conta e as comandas em que ela foi identificada.
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id
    AND (EXISTS (SELECT 1 FROM loja_pedido lp WHERE lp.pedido_id = r.pedido_id AND lp.conta_id = OLD.conta_id)
         OR EXISTS (SELECT 1 FROM pedido_clube pc WHERE pc.pedido_id = r.pedido_id AND pc.conta_id = OLD.conta_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('alergias_saiu', n);
  END IF;
  RETURN NULL;
END $$;

-- 5. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele). A
--    gestão lê as tabelas da comanda (sem dado pessoal) e só grava pelas funções; o worker não lê nada delas; a loja só
--    pede o código do próprio membro pela função (amarrada à sessão), sem ler nem gravar a tabela.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON pedido_clube, pedido_clube_fim, pedido_clube_cortesia TO erp_app;
    REVOKE SELECT ON clube_codigo_comanda FROM erp_app;
    REVOKE EXECUTE ON FUNCTION clube_codigo_comanda_novo(text), clube_codigos_comanda_limpar(), clube_codigo_comanda_livre(text[]) FROM erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON clube_codigo_comanda, pedido_clube, pedido_clube_fim, pedido_clube_cortesia FROM erp_app;
    GRANT EXECUTE ON FUNCTION clube_comanda_identificar(integer, text, integer), clube_comanda_tirar(integer, integer), clube_comanda_para_outra(integer, integer, integer),
      clube_comanda_alerta(integer), clube_comanda_cortesia(integer, integer), clube_comanda_trocar(integer, integer, integer),
      clube_comanda_cortesia_disponivel(integer), clube_comanda_ativa(integer), clube_comanda_aberta(integer), clube_premios_da_comanda(integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_codigo_comanda, pedido_clube, pedido_clube_fim, pedido_clube_cortesia FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_codigo_comanda_novo(text), clube_codigo_comanda_livre(text[]) FROM erp_worker;
    GRANT EXECUTE ON FUNCTION clube_codigos_comanda_limpar() TO erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_comanda_identificar(integer, text, integer), clube_comanda_tirar(integer, integer), clube_comanda_para_outra(integer, integer, integer),
      clube_comanda_alerta(integer), clube_comanda_cortesia(integer, integer), clube_comanda_trocar(integer, integer, integer),
      clube_comanda_cortesia_disponivel(integer) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON clube_codigo_comanda FROM erp_loja;
    GRANT EXECUTE ON FUNCTION clube_codigo_comanda_novo(text), clube_entrada_da_sessao(text) TO erp_loja;
    REVOKE EXECUTE ON FUNCTION clube_codigos_comanda_limpar() FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN REVOKE EXECUTE ON FUNCTION clube_entrada_da_sessao(text) FROM erp_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN REVOKE EXECUTE ON FUNCTION clube_entrada_da_sessao(text) FROM erp_worker; END IF;
END $$;
