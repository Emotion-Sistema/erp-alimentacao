-- Totem de autoatendimento, PR T3b parte 2a: a conta do app conectada ao totem entra no pedido e ganha pontos (decisão 0066,
-- adendo H11 a H16 e as decisões do responsável de 26/12/2026; plano cerebro/frentes/totens-plano-t3b2-t2c.md, seção A;
-- hipóteses H100 a H109).
--   - O pedido do totem pode levar a conta do app, SÓ pela conexão aberta e confirmada ("Sou eu", H78) naquele totem: o
--     servidor do totem grava o número da conexão (`totem_conexao_id`) e o banco preenche a conta a partir dela. O papel do
--     totem nunca escreve nem lê o número da conta (H15: o totem só sabe o primeiro nome e os pontos);
--   - os pontos do Clube seguem a regra da 0094: calculados no "Pagar" (gravados no pedido, que é imutável), ganhos UMA vez no
--     Pago com o pedido liberado para a cozinha (gatilho adiado loja_pagamento_ganha_pontos) e estornados no cancelamento
--     (loja_pedido_cancelamento_tira_pontos). Nada novo nessa máquina; o totem só passa a poder usá-la;
--   - no pedido do totem os pontos são EXATOS (sem o "0 aceito" da 0110, que é do pagar na entrega) e o funcionário em serviço
--     (de turno na unidade, clube_conta_em_servico da 0112) não ganha pontos (decisão do responsável, 26/12, item 2);
--   - desconto, convênio, troca de pontos e presente continuam recusados no pedido do totem (ficam para a parte 2b, com a
--     confirmação no celular): a regra loja_pedido_do_totem é refeita só para aceitar a conta e os pontos;
--   - o totem lê o que a conta tem direito (as "entradas": funcionário, Clube, se está em serviço, a versão das regras e o
--     momento da unidade) por UMA função estreita, totem_conta_entradas, que só responde para a conexão aberta e confirmada
--     daquele totem e nunca devolve o número da conta, o nome, o contato ou o saldo. Com `p_travar`, ela pega as travas do
--     "Pagar" na ordem do plano: a da conta (a mesma da 0124), a linha do totem (FOR SHARE) e as regras do Clube (compartilhada);
--   - sem teto diário de pontos no totem; acima de 3 pedidos do totem com pontos no mesmo dia, os sócios recebem um alerta (um
--     por conta e por dia; decisão do responsável, 26/12, item 3).
--   - revisão do PR 538, M1: o pedido do totem feito em serviço (gravado pelo banco, `totem_em_servico`) não dá o presente de
--     boas-vindas nem conta como o primeiro pedido pago para ele (o presente sai depois, no primeiro pedido fora do serviço).
-- Só adiciona (e troca duas funções e uma regra, guardadas letra por letra na volta). Reversível (0141 down).

-- 1. A conexão que levou a conta ao pedido do totem (nula: pedido sem conta, e sempre no online).
ALTER TABLE loja_pedido ADD COLUMN totem_conexao_id bigint REFERENCES totem_conta_conexao (id);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_conexao_so_no_totem CHECK (totem_conexao_id IS NULL OR ponto_de_venda = 'totem') NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_conexao_so_no_totem;
CREATE INDEX loja_pedido_conexao_do_totem ON loja_pedido (totem_conexao_id) WHERE totem_conexao_id IS NOT NULL;
-- 1b. Feito por quem estava em serviço (funcionário de turno na unidade, clube_conta_em_servico da 0112), na hora do "Pagar".
--     Quem grava é o banco (o gatilho da seção 4 sempre sobrescreve): nem o totem nem ninguém escolhe. Vale para os pontos (0)
--     e para o presente de boas-vindas (revisão do PR 538, M1: esse pedido não dá o presente nem conta como o primeiro pedido).
ALTER TABLE loja_pedido ADD COLUMN totem_em_servico boolean NOT NULL DEFAULT false;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_em_servico_so_no_totem CHECK (NOT totem_em_servico OR (ponto_de_venda = 'totem' AND conta_id IS NOT NULL)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_em_servico_so_no_totem;

-- 2. O pedido do totem retira no balcão, sem nada do delivery. A conta (e os pontos) só com a conexão; ainda sem desconto,
--    convênio, Clube (desconto), troca de pontos ou presente (parte 2b). Refeita NOT VALID e validada em seguida (como na 0120).
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND (conta_id IS NULL) = (totem_conexao_id IS NULL)
    AND (conta_id IS NOT NULL OR (clube_pontos = 0 AND clube_pontos_versao_id IS NULL))
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;

-- 3. A conexão vale agora? Aberta, confirmada ("Sou eu"), dentro dos 30 minutos, com o totem perguntando (90 s) e a sessão da
--    conta que confirmou valendo (conta não apagada, com os dados). Os mesmos prazos de totem_conta_arrumar (0124), só lendo.
CREATE FUNCTION totem_conta_conexao_vale(c totem_conta_conexao, p_agora timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id IS NOT NULL AND c.encerrada_em IS NULL AND c.confirmada_em IS NOT NULL AND c.expira_em > p_agora
    AND c.visto_em + interval '90 seconds' > p_agora
    AND EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = c.cliente_sessao_id AND s.conta_id = c.conta_id AND s.encerrada_em IS NULL
                  AND s.expira_em > p_agora AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = s.conta_id)
                  AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = s.conta_id))
$$;

-- 4. O gatilho do pedido do totem com conta (BEFORE INSERT; o nome vem antes dos outros gatilhos do loja_pedido na ordem
--    alfabética, que é a ordem em que o PostgreSQL os dispara: a conta já está preenchida quando a conferência dos pontos, do
--    desconto, do presente e da troca olha para ela). A conta vem SÓ da conexão: o servidor do totem manda o número da conexão
--    e o banco confere que ela é deste totem e vale agora, trava a linha dela (FOR SHARE: ninguém a encerra até o fim desta
--    transação) e grava a conta dela. Conta sem conexão, conexão de outro totem, encerrada, sem "Sou eu", vencida, sem sinal
--    ou de sessão que acabou: recusado. SECURITY DEFINER: o papel do totem não lê as conexões.
CREATE FUNCTION loja_pedido_conexao_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c totem_conta_conexao%ROWTYPE;
BEGIN
  NEW.totem_em_servico := false;
  IF NEW.ponto_de_venda <> 'totem' OR (NEW.totem_conexao_id IS NULL AND NEW.conta_id IS NULL) THEN
    RETURN NEW;
  END IF;
  IF NEW.totem_conexao_id IS NULL THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem pela conexão confirmada naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.id = NEW.totem_conexao_id FOR SHARE;
  IF c.id IS NULL OR c.totem_id IS DISTINCT FROM NEW.totem_id OR NOT totem_conta_conexao_vale(c, clock_timestamp())
     OR (NEW.conta_id IS NOT NULL AND NEW.conta_id <> c.conta_id) THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem com a conexão aberta e confirmada ("Sou eu") naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.conta_id := c.conta_id;
  NEW.totem_em_servico := clube_conta_em_servico(c.conta_id, (SELECT p.unidade_id FROM pedido p WHERE p.id = NEW.pedido_id));
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_conexao_do_totem BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_conexao_do_totem();

-- 5. Os pontos gravados no pedido (a 0110, mais o totem). No pedido do totem: exatos já no INSERT (sem o "0 aceito" do pagar na
--    entrega, e o adiado não olha o totem) e zero para o funcionário em serviço na unidade do pedido (decisão do responsável,
--    26/12, item 2: desconto de funcionário sim; Clube e pontos, não). O resto é o da 0110.
CREATE OR REPLACE FUNCTION loja_pedido_confere_pontos_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  esperado integer := 0;
  versao integer := NULL;
BEGIN
  IF TG_WHEN = 'AFTER' AND NEW.ponto_de_venda = 'totem' THEN
    RETURN NULL;
  END IF;
  IF NEW.conta_id IS NOT NULL AND clube_membro_ativo(NEW.conta_id) IS NOT NULL
     AND NOT NEW.totem_em_servico THEN
    SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
    IF v.id IS NOT NULL AND v.ligado AND v.pontos_por_real > 0 AND v.pontos_validade_meses IS NOT NULL THEN
      esperado := (greatest(NEW.total_centavos - NEW.fatura_centavos - NEW.taxa_entrega_centavos, 0) / 100) * v.pontos_por_real;
      IF esperado > 0 THEN
        versao := v.id;
      END IF;
    END IF;
  END IF;
  IF TG_WHEN = 'AFTER' THEN
    IF NEW.clube_pontos = 0 AND esperado > 0 AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = NEW.id) THEN
      RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.ponto_de_venda = 'totem' THEN
    IF NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao THEN
      RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido do totem não é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao)
     AND NOT (NEW.clube_pontos = 0 AND NEW.clube_pontos_versao_id IS NULL) THEN
    RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 6. Totem: as entradas da conta conectada (o que ela tem direito agora), para o totem mostrar e gravar os pontos (e, na parte
--    2b, escolher o desconto). Só para a conexão aberta e confirmada deste totem (pelo resumo do token do aparelho); sem ela,
--    nenhuma linha. Nunca o número da conta, o nome, o contato ou o saldo. Devolve: a conexão (o número que vai no pedido), se
--    é membro ativo do Clube, se está em serviço (funcionário de turno na unidade do totem), o vínculo de funcionário (nulo sem
--    vínculo; `funcionario_vale`: a chave "Desconto de funcionário" ligada) e o percentual de hoje, a versão das regras do
--    Clube que vale agora (as categorias que participam já sem as desativadas, como descontoDoClubeDaConta) e o dia (1 a 7) e
--    a hora ("HH:MM") da unidade do totem.
--    Com `p_travar` (o "Pagar", em READ COMMITTED), as travas na ordem do plano: a da conta (a mesma da 0124: conectar e
--    "Desconectar" no celular esperam), a linha do totem FOR SHARE (o totem não desconecta, não troca de conta e não é revogado
--    até o fim do "Pagar") e as regras do Clube (compartilhada: a troca de regra espera). Depois das travas, tudo é lido de novo.
CREATE FUNCTION totem_conta_entradas(p_token_resumo text, p_travar boolean)
RETURNS TABLE (conexao_id bigint, membro boolean, em_servico boolean, funcionario boolean, funcionario_vale boolean, funcionario_porcento integer,
               versao_id integer, ligado boolean, desconto_pb integer, todas_as_categorias boolean, categorias integer[], teto_desconto_centavos integer,
               pontos_por_real integer, pontos_validade_meses integer, horarios jsonb, dia integer, hora text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  v_unidade integer;
  v_conta integer;
  v_agora timestamptz;
  c totem_conta_conexao%ROWTYPE;
  v_func boolean;
  v_func_vale boolean;
  v clube_regras_versao%ROWTYPE;
  v_cats integer[];
  v_dia integer;
  v_hora text;
BEGIN
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NULL THEN
    RETURN;
  END IF;
  IF p_travar THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'As entradas da conta no "Pagar" do totem só são lidas em READ COMMITTED (a releitura depois das travas).' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.conta_id INTO v_conta FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL;
    IF v_conta IS NULL THEN
      RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('totem_conta_conexao'), v_conta);
    SELECT t.id INTO v_totem FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL AND t.pareado_em IS NOT NULL FOR SHARE;
    IF v_totem IS NULL THEN
      RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock_shared(hashtext('clube_regras'));
  END IF;
  v_agora := clock_timestamp();
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL;
  IF c.id IS NULL OR NOT totem_conta_conexao_vale(c, v_agora) OR (p_travar AND c.conta_id IS DISTINCT FROM v_conta) THEN
    RETURN;
  END IF;
  SELECT t.unidade_id INTO v_unidade FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL;
  IF v_unidade IS NULL THEN
    RETURN;
  END IF;
  SELECT true, x.vale INTO v_func, v_func_vale FROM loja_funcionario_da_conta(c.conta_id) x;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF v.id IS NOT NULL THEN
    v_cats := CASE WHEN v.todas_as_categorias OR cardinality(v.categorias) = 0 THEN v.categorias
                   ELSE ARRAY(SELECT k.id FROM categoria k WHERE k.id = ANY (v.categorias) AND k.ativo ORDER BY k.id) END;
  END IF;
  SELECT extract(isodow FROM now() AT TIME ZONE u.fuso_horario)::int, to_char(now() AT TIME ZONE u.fuso_horario, 'HH24:MI')
    INTO v_dia, v_hora FROM unidade u WHERE u.id = v_unidade;
  RETURN QUERY SELECT c.id, clube_membro_ativo(c.conta_id) IS NOT NULL, clube_conta_em_servico(c.conta_id, v_unidade),
    coalesce(v_func, false), coalesce(v_func_vale, false),
    coalesce((SELECT k.porcento FROM funcionario_desconto_config k ORDER BY k.id DESC LIMIT 1), 15),
    v.id, v.ligado, v.desconto_pb, v.todas_as_categorias, v_cats, v.teto_desconto_centavos, v.pontos_por_real, v.pontos_validade_meses::int,
    v.horarios, v_dia, v_hora;
END $$;

-- 7. Sem teto diário de pontos no totem (decisão do responsável, 26/12, item 3): acima de 3 pedidos do totem com pontos no
--    mesmo dia (no fuso da unidade), os sócios (quem vê os membros do Clube: os dois sócios e o programador, como o alerta da
--    comanda sem pontos) recebem UM alerta por conta e por dia, com o número da conta e do pedido (sem nome). Dispara no
--    ganho (dentro da confirmação, já com a trava clube_pontos:<conta>: duas confirmações da mesma conta passam uma de cada
--    vez e o alerta não sai duas vezes). Não trava mais nada (a senha do dia continua a última trava da confirmação, 0123).
CREATE FUNCTION clube_ponto_totem_alerta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  v_dia date;
  v_n integer;
BEGIN
  SELECT x.pedido_id, p.unidade_id, u.fuso_horario INTO o
  FROM loja_pedido x JOIN pedido p ON p.id = x.pedido_id JOIN unidade u ON u.id = p.unidade_id
  WHERE x.id = NEW.loja_pedido_id AND x.ponto_de_venda = 'totem';
  IF o.pedido_id IS NULL THEN
    RETURN NULL;
  END IF;
  v_dia := (NEW.em AT TIME ZONE o.fuso_horario)::date;
  SELECT count(*)::int INTO v_n FROM clube_ponto_movimento g JOIN loja_pedido x ON x.id = g.loja_pedido_id JOIN pedido p ON p.id = x.pedido_id
  WHERE g.conta_id = NEW.conta_id AND g.tipo = 'ganho' AND x.ponto_de_venda = 'totem' AND p.unidade_id = o.unidade_id
    AND g.em >= (v_dia::timestamp AT TIME ZONE o.fuso_horario) AND g.em < ((v_dia + 1)::timestamp AT TIME ZONE o.fuso_horario);
  IF v_n > 3 AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'clube_totem_muitos_pedidos' AND a.unidade_id = o.unidade_id
                               AND a.dados ->> 'contaId' = NEW.conta_id::text AND a.dados ->> 'dia' = v_dia::text) THEN
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
    VALUES (o.unidade_id, ARRAY['dono', 'gerente_geral', 'programador'], 'clube_totem_muitos_pedidos',
            format('Clube E-MOTION: a conta nº %s ganhou pontos em %s pedidos do totem hoje (mais de 3; o último é o pedido %s). Não há limite de pontos no totem: veja em "Clube: membros" a ficha da conta e confira se está tudo certo.', NEW.conta_id, v_n, o.pedido_id),
            'normal', 'alerta', now() + interval '7 days',
            jsonb_build_object('contaId', NEW.conta_id::text, 'dia', v_dia::text, 'pedidoId', o.pedido_id::text));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER clube_ponto_totem_alerta AFTER INSERT ON clube_ponto_movimento FOR EACH ROW WHEN (NEW.tipo = 'ganho')
  EXECUTE FUNCTION clube_ponto_totem_alerta();

-- 7b. O presente de boas-vindas do Clube (revisão do PR 538, M1; decisão do responsável de 26/12, item 2: em serviço, sem
--     Clube nem pontos). O pedido do totem feito em serviço não dá o presente e não conta como "o primeiro pedido pago": a
--     pessoa ainda ganha o presente depois, num pedido fora do serviço. As duas funções são as da 0095 (o gatilho do Pago) e da
--     0106 (a conferência do movimento) com só essas mudanças; a volta as devolve letra por letra.
CREATE OR REPLACE FUNCTION loja_pagamento_presente_boas_vindas() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
  -- 0141 (revisão do PR 538, M1): o pedido do totem feito em serviço não dá o presente de boas-vindas.
  IF o.conta_id IS NULL OR o.totem_em_servico THEN
    RETURN NULL;
  END IF;
  SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = 'boas_vindas';
  IF cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                 WHERE lp.id = NEW.id AND lp.estado = 'pago')
     OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || o.conta_id));
  SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(o.conta_id);
  IF mb.id IS NULL OR o.criado_em < mb.entrou_em
     OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = o.conta_id)
     OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.conta_id = o.conta_id AND x.tipo = 'presente' AND x.presente = 'boas_vindas'
                AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = x.id AND e.tipo = 'estorno'))
     OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                WHERE x.conta_id = o.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em AND NOT x.totem_em_servico
                  AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)) THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
    VALUES (o.conta_id, 'presente', cfg.valor, o.id, 'infinity', 'boas_vindas', 'pedido:' || o.id, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de boas-vindas do Clube não entrou (pedido online %).', o.id;
  END;
  RETURN NULL;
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
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      -- 0141 (revisão do PR 538, M1): o pedido do totem feito em serviço não dá o presente nem conta como o primeiro pedido.
      IF o.id IS NULL OR NEW.presente_ref <> 'pedido:' || o.id OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em OR o.totem_em_servico
         OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                        WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id)
         OR EXISTS (SELECT 1 FROM clube_ponto_movimento b WHERE b.conta_id = NEW.conta_id AND b.tipo = 'presente' AND b.presente = 'boas_vindas'
                    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = b.id AND e.tipo = 'estorno'))
         OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                    WHERE x.conta_id = NEW.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em AND NOT x.totem_em_servico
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


-- 7c. A condição do presente de aniversário (0137: "a conta tem pelo menos 1 pedido pago"): o pedido do totem feito em serviço
--     não conta, pela mesma regra do M1 (em serviço, sem Clube). É a da 0137 com só essa mudança; a volta a devolve.
CREATE OR REPLACE FUNCTION clube_conta_tem_pedido_pago(p_conta integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM (
      SELECT o.pedido_id FROM loja_pedido o WHERE o.conta_id = p_conta AND NOT o.totem_em_servico
      UNION
      SELECT c.pedido_id FROM pedido_clube c WHERE c.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim x WHERE x.pedido_clube_id = c.id)
    ) q
    JOIN pedido_fim f ON f.pedido_id = q.pedido_id AND f.situacao = 'fechado'
    WHERE EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = q.pedido_id AND g.valor_centavos > 0
                    AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
                    AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado IN ('estorno_pendente', 'estornado'))))
$$;

-- 8. Permissões. Nenhuma função nova para PUBLIC. As entradas só para o papel do totem (FUNCOES_DO_TOTEM); a gestão e o worker
--    não executam (papeis-regras.ts). O papel do totem grava no loja_pedido só o número da conexão e os pontos (a conta, o banco
--    preenche); continua sem ler conta, Clube, conexões ou o número da conta do pedido.
REVOKE ALL ON FUNCTION totem_conta_conexao_vale(totem_conta_conexao, timestamptz), loja_pedido_conexao_do_totem(), totem_conta_entradas(text, boolean),
  clube_ponto_totem_alerta() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION totem_conta_entradas(text, boolean), totem_conta_conexao_vale(totem_conta_conexao, timestamptz) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION totem_conta_entradas(text, boolean), totem_conta_conexao_vale(totem_conta_conexao, timestamptz) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_entradas(text, boolean) TO erp_totem;
    GRANT INSERT (totem_conexao_id, clube_pontos, clube_pontos_versao_id) ON loja_pedido TO erp_totem;
  END IF;
END $$;
