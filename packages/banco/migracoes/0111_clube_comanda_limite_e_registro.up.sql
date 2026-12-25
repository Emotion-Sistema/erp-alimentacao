-- 0111: Clube E-MOTION, ajuste 5c (decisão 0072; H109 aprovada pelo responsável em 25/12/2026 com o teto de 2; decisão do
-- responsável de 25/12/2026 sobre o pedido com o atendente, "Plano da mesa ok"; H150 a H156 e H160 a H167). Reversível
-- (0111 down, recusada se já houver comanda identificada depois desta migração: sem pontos ou pelo app).
--
-- 1. Pedido feito com o ATENDENTE (o código do Clube digitado na comanda): o código serve SÓ para o alerta de alergia (na
--    comanda e no ticket) e para a cortesia de aniversário (a mesma regra da loja). Sem pontos, sem troca de pontos por
--    prêmio, sem desconto. As comandas identificadas antes ficam como estão (histórico não se reescreve: o ganho e a troca
--    já gravados ficam; daqui para frente nenhuma comanda do atendente ganha pontos nem troca).
-- 2. Pontos e troca só para o pedido feito PELO APP na mesa (QR Code; outra parte constrói): a marca de origem ('app') e o
--    teto de 2 comandas por dia que ganham pontos (H109) ficam prontos, numa função reutilizável
--    (clube_comanda_ganha_pontos_hoje), com a trava da conta e o fuso da unidade.
-- 3. O registro dos sócios ("Comandas do Clube", na aba "Clube: membros") é lido pela gestão das tabelas que já existem.
--
-- Responsável, 25/12/2026: "H109 ok, somente duas comandas ganha pontos e mesmo assim deve-se haver um registro para os
-- sócios saberem qual horário foi, se usou desconto de funcionário, valor pago, e quantidade de pontos recebido." E, sobre
-- o pedido com o atendente: "Serve só para alerta de alergia e cortesia."

-- 1. De onde veio a identificação (o atendente, pelo código; ou o app, na mesa) e se a comanda ganha pontos (decidido na
--    hora, nunca muda: pedido_clube é só de inserção). As de antes: do atendente, com a marca de pontos da regra delas.
ALTER TABLE pedido_clube ADD COLUMN origem text NOT NULL DEFAULT 'atendente' CHECK (origem IN ('atendente', 'app'));
ALTER TABLE pedido_clube ALTER COLUMN origem DROP DEFAULT;
ALTER TABLE pedido_clube ADD COLUMN ganha_pontos boolean NOT NULL DEFAULT true;
ALTER TABLE pedido_clube ALTER COLUMN ganha_pontos DROP DEFAULT;
-- O pedido pelo app não tem o código do atendente; o do atendente sempre tem. O do atendente nunca ganha pontos daqui para
-- frente (só as linhas de antes, que já existiam).
ALTER TABLE pedido_clube ALTER COLUMN codigo_id DROP NOT NULL;
ALTER TABLE pedido_clube ADD CONSTRAINT pedido_clube_codigo_do_atendente CHECK ((origem = 'atendente') = (codigo_id IS NOT NULL));
-- Para contar as do dia de uma conta (e para a lista dos sócios por dia).
CREATE INDEX pedido_clube_conta_em ON pedido_clube (conta_id, em);
CREATE INDEX pedido_clube_em ON pedido_clube (em);

-- 2. O teto do dia (H109, responsável 25/12/2026: "somente duas comandas ganha pontos"), reutilizável pelo pedido pelo app
--    na mesa: se uma comanda nova desta conta, agora, ainda ganha pontos. Pega a trava da conta (a mesma da identificação;
--    vale até o fim da transação, então quem chama grava a identificação na mesma transação). Contam as identificações com
--    pontos e não tiradas da comanda (o engano não gasta a vez, H151), no dia do fuso da unidade do pedido, pela hora do banco.
CREATE FUNCTION clube_comanda_ganha_pontos_hoje(p_conta integer, p_pedido integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_fuso text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), p_conta);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  IF v_fuso IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN (SELECT count(*) FROM pedido_clube x
          WHERE x.conta_id = p_conta AND x.ganha_pontos
            AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim f WHERE f.pedido_clube_id = x.id)
            AND x.em >= date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso) < 2;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_ganha_pontos_hoje(integer, integer) FROM PUBLIC;

-- 2a. Identificar o membro na comanda pelo código (H98), o pedido com o ATENDENTE: só o alerta de alergia e a cortesia
--     (decisão do responsável de 25/12/2026); a identificação fica com origem 'atendente' e sem pontos. Uma de cada vez por
--     comanda (a trava do pedido). Respostas sem dizer nada da conta: identificado, codigo_invalido, ja_identificada,
--     fechada, clube_desligado e proprio_funcionario (H109). Trava: o pedido, depois a conta.
CREATE OR REPLACE FUNCTION clube_comanda_identificar(p_pedido integer, p_resumo text, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  n integer;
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
  -- conta dele.
  IF EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = k.conta_id AND f.usuario_id = p_por) THEN
    RETURN 'proprio_funcionario';
  END IF;
  -- Uma conta de cada vez (a mesma trava do teto do dia, que o pedido pelo app usa).
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (p_pedido, k.conta_id, k.id, p_por, 'atendente', false);
  RETURN 'identificado';
EXCEPTION WHEN unique_violation THEN
  -- O mesmo código usado ao mesmo tempo em outra comanda: só uma fica com ele.
  RETURN 'codigo_invalido';
END $$;
REVOKE ALL ON FUNCTION clube_comanda_identificar(integer, text, integer) FROM PUBLIC;

-- 3b. Os pontos de uma conta paga da comanda (H101, H43): do membro identificado (ativo) PELO APP numa comanda que ganha
--     pontos (H109, teto 2; o pedido com o atendente não dá pontos, decisão de 25/12/2026), com as regras que valem agora; a base é o total pago sem a taxa de serviço e sem a parte da empresa
--     (convênio); reais inteiros. Nada: sem linha. A conferência do extrato usa esta mesma função (o ganho forjado numa
--     comanda sem pontos é recusado).
CREATE OR REPLACE FUNCTION clube_pontos_da_comanda(p_evento integer) RETURNS TABLE (conta_id integer, pontos integer, versao_id integer)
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
  IF NOT coalesce((SELECT c.ganha_pontos AND c.origem = 'app' FROM pedido_clube c WHERE c.id = pc.id), false) THEN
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

-- 4. A troca de pontos por prêmio na comanda: só no pedido pelo app (o atendente não troca, decisão de 25/12/2026). A
--    primeira camada, na função da troca; a segunda, num gatilho da linha da troca (nada grava a troca da comanda do
--    atendente). As trocas que já existiam ficam como estão (e tirar o prêmio antes da cozinha ainda devolve os pontos).
CREATE OR REPLACE FUNCTION clube_comanda_trocar(p_item integer, p_premio integer, p_por integer) RETURNS integer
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
  IF (SELECT c.origem FROM pedido_clube c WHERE c.id = pc.id) <> 'app' THEN
    RAISE EXCEPTION 'A troca de pontos por prêmio é só no pedido pelo app: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'troca_so_pelo_app';
  END IF;
  PERFORM clube_pontos_vencer(pc.conta_id);
  INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
  VALUES (i.id, i.pedido_id, p_premio, v.id, v.pontos, (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id));
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por) VALUES (pc.conta_id, 'resgate', -v.pontos, i.id, p_por);
  RETURN v.pontos;
END $$;
REVOKE ALL ON FUNCTION clube_comanda_trocar(integer, integer, integer) FROM PUBLIC;

CREATE FUNCTION clube_resgate_item_comanda_pelo_app() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja')
     AND coalesce((SELECT c.origem FROM clube_comanda_ativa(NEW.pedido_id) a JOIN pedido_clube c ON c.id = a.id), '') <> 'app' THEN
    RAISE EXCEPTION 'A troca de pontos por prêmio é só no pedido pelo app: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'troca_so_pelo_app';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_resgate_item_comanda_pelo_app() FROM PUBLIC;
CREATE TRIGGER clube_resgate_item_comanda_pelo_app BEFORE INSERT ON clube_resgate_item FOR EACH ROW EXECUTE FUNCTION clube_resgate_item_comanda_pelo_app();
