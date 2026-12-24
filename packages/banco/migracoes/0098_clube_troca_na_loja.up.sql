-- 0098: Clube E-MOTION, decisões finais do responsável de 24/12/2026 (decisão 0072). Reversível (0098 down, recusada se
-- já houver alteração para conferir, membro tirado pelo gerente ou cortesia pedida).
--
-- "Ganha pontos no delivery, troca só na loja." "Pontos só podem ser trocados para consumo na loja, assim como a cortesia
-- de aniversário. Pessoa pode até marcar de retirar na loja ou levar ela mesma, mas nunca pelo delivery da empresa." Sobre
-- a H71: "Pessoa tem que pedir ao atendente, senão não ganha."
--
-- 1. A troca de pontos por prêmio nunca vai em pedido de entrega: o banco recusa o pedido online de entrega com prêmio. Os
--    pontos continuam sendo ganhos em todos os canais (inclusive no delivery). Os presentes em pontos já dados seguem a
--    mesma regra (os pontos existem, mas só se trocam na retirada).
-- 2. A cortesia de aniversário deixa de ser automática: só entra quando pedida, na semana do aniversário, uma vez por ano,
--    num pedido de retirada (H73; na parte 5, pelo atendente na mesa ou no balcão). O que já foi dado fica (RC-17).
-- 3. A reconferência ao mudar o endereço ou o telefone (item 3 da revisão do PR 396): a troca acontece e, se bater 2 entre
--    3 com outra conta do Clube, fica para o gerente conferir ("Está certo" ou "Tirar do Clube").

-- 1. A troca só na retirada (o gatilho da 0095, com a recusa do pedido de entrega).
CREATE OR REPLACE FUNCTION loja_pedido_confere_resgate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record;
BEGIN
  SELECT count(*) AS n, coalesce(sum(ri.pontos), 0) AS pontos, coalesce(sum(ri.valor_centavos), 0) AS valor,
    count(*) FILTER (WHERE ri.premio_versao_id <> clube_premio_vigente(ri.premio_id)
                       OR NOT (SELECT x.ativo FROM clube_premio_versao x WHERE x.id = ri.premio_versao_id)) AS velhos
    INTO s FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id;
  -- 0098 (responsável, 24/12/2026): a troca nunca vai em pedido entregue pela empresa, só no de retirada na loja.
  IF s.n > 0 AND NEW.receber IS DISTINCT FROM 'retirada' THEN
    RAISE EXCEPTION 'Prêmio do Clube em pedido de entrega: os prêmios do Clube são só para consumir ou retirar na loja.' USING ERRCODE = 'check_violation', HINT = 'premio_so_na_loja';
  END IF;
  IF NEW.resgate_pontos <> s.pontos OR NEW.resgate_centavos <> s.valor
     OR (s.n > 0 AND (s.velhos > 0 OR NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL
                      OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false))) THEN
    RAISE EXCEPTION 'Troca por prêmio do Clube que não confere com os itens: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 1b. A entrada para conferir guarda também o telefone da conta do momento do pedido (normalizado, só para a conferência;
--     sai com o resto do cadastro guardado, na decisão, no prazo e na exclusão): na liberação, se ele mudou durante a espera,
--     a comparação é refeita (revisão do PR 398, item 2).
ALTER TABLE clube_entrada_conferencia_dados ADD COLUMN telefone_para_comparar text CHECK (telefone_para_comparar IS NULL OR telefone_para_comparar ~ '^[0-9]{1,15}$');

-- 2a. A cortesia de aniversário deixa de ser automática: o worker não dá mais (o "sentimos sua falta" continua), e a
--     entrada e a liberação no Clube não dão mais na hora (H71 passa a ser o direito de pedir naquela semana).
CREATE OR REPLACE FUNCTION clube_presentes_dar(p_limite integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  x record;
  n integer := 0;
  autor integer := (SELECT t.id FROM loja_autor_tecnico() t);
  hoje date := hoje_na_loja();
BEGIN
  IF p_limite IS NULL OR p_limite < 1 OR p_limite > 5000 THEN
    RAISE EXCEPTION 'Limite de presentes por volta inválido.' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma volta por vez (revisão do PR 385, item 9): dois workers ao mesmo tempo travariam as contas em ordens diferentes
  -- (aniversário e depois "sentimos sua falta") e poderiam se esperar para sempre. Quem não pega a trava pula esta volta.
  IF NOT pg_try_advisory_xact_lock(hashtext('clube_presentes_dar')) THEN
    RETURN 0;
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 0;
  END IF;
  -- O aniversário não é mais do worker (0098, responsável, 24/12/2026): a cortesia só entra quando a pessoa pede.
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'sentimos_falta';
  IF cfg.ligado AND cfg.beneficio = 'pontos' AND cfg.valor IS NOT NULL AND cfg.dias_sem_pedir IS NOT NULL THEN
    FOR x IN
      SELECT q.conta_id, q.ref FROM (
        SELECT m.conta_id, CASE WHEN u.id IS NULL THEN 'membro:' || m.id ELSE 'pedido:' || u.id END AS ref, coalesce(u.criado_em, m.entrou_em) AS desde
        FROM clube_membro m
        LEFT JOIN LATERAL (SELECT o.id, o.criado_em FROM loja_pedido o
                           WHERE o.conta_id = m.conta_id AND o.criado_em >= m.entrou_em
                             AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
                           ORDER BY o.criado_em DESC, o.id DESC LIMIT 1) u ON true
        WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
          AND EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = m.conta_id)
      ) q
      WHERE q.desde + make_interval(days => cfg.dias_sem_pedir) <= clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = q.conta_id AND g.tipo = 'presente' AND g.presente = 'sentimos_falta' AND g.presente_ref = q.ref)
      ORDER BY q.conta_id LIMIT p_limite
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || x.conta_id));
      IF clube_membro_ativo(x.conta_id) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = x.conta_id) THEN
        CONTINUE;
      END IF;
      BEGIN
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (x.conta_id, 'presente', cfg.valor, 'infinity', 'sentimos_falta', x.ref, autor)
        ON CONFLICT DO NOTHING;
        IF FOUND THEN
          n := n + 1;
        END IF;
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING 'Presente "sentimos sua falta" do Clube não entrou (conta %).', x.conta_id;
      END;
    END LOOP;
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION clube_entrada_conferir(p_conta integer, p_cpf_resumo text, p_cpf_cifrado text, p_nascimento date, p_cep text, p_endereco jsonb,
                                       p_ofertas boolean, p_alergenicos text[], p_outra boolean,
                                       p_aceite_clube text, p_aceite_ofertas text, p_aceite_alergias text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_tel text;
  v_end text;
  v_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RAISE EXCEPTION 'Conta apagada ou inexistente: não entra no Clube.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NOT NULL THEN
    RAISE EXCEPTION 'A conta já é do Clube.' USING ERRCODE = 'unique_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_entrada_conferencia e WHERE e.conta_id = p_conta
             AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = e.id)) THEN
    RETURN 'em_conferencia';
  END IF;
  -- Com o Clube desligado ninguém entra (H6), nem chamando a função direto (revisão 2 do PR 396, item 1).
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'O Clube está desligado: ninguém entra agora.' USING ERRCODE = 'check_violation', HINT = 'clube_desligado';
  END IF;
  -- Os aceites valem desde já, também para a entrada que fica para conferir (liberada, ela entra com eles). O do Clube é
  -- obrigatório; o das alergias, obrigatório com alergias (e só com elas); o das ofertas, só se marcou. Cada um na versão
  -- que vale agora (revisão 2 do PR 396, item 2).
  IF p_aceite_clube IS NULL OR (p_alergenicos IS NOT NULL) <> (p_aceite_alergias IS NOT NULL) OR p_ofertas <> (p_aceite_ofertas IS NOT NULL) THEN
    RAISE EXCEPTION 'Entrada no Clube sem o aceite: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_aceite_clube <> clube_versao_do_aceite('clube')
     OR p_aceite_alergias IS DISTINCT FROM (CASE WHEN p_alergenicos IS NULL THEN NULL ELSE clube_versao_do_aceite('alergias') END)
     OR p_aceite_ofertas IS DISTINCT FROM (CASE WHEN p_ofertas THEN clube_versao_do_aceite('ofertas') END) THEN
    RAISE EXCEPTION 'Entrada no Clube com um aceite de outra versão: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'aceite_antigo';
  END IF;
  INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'clube', p_aceite_clube);
  IF p_aceite_ofertas IS NOT NULL THEN
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'ofertas', p_aceite_ofertas);
  END IF;
  IF p_alergenicos IS NOT NULL THEN
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'alergias', p_aceite_alergias);
  END IF;
  SELECT clube_telefone_para_comparar(d.telefone) INTO v_tel FROM cliente_dados d WHERE d.conta_id = p_conta;
  v_end := clube_endereco_para_comparar(p_cep, p_endereco);
  PERFORM clube_entrada_travar(p_cpf_resumo, p_nascimento, v_end, v_tel);
  WITH outras AS (
    SELECT d.conta_id,
           array_remove(ARRAY[CASE WHEN d.cpf_resumo = p_cpf_resumo THEN 'cpf' END,
                              CASE WHEN d.nascimento = p_nascimento THEN 'nascimento' END,
                              CASE WHEN clube_endereco_para_comparar(d.cep, d.endereco) = v_end THEN 'endereco' END,
                              CASE WHEN clube_telefone_para_comparar(c.telefone) = v_tel THEN 'telefone' END], NULL) AS criterios
    FROM clube_membro_dados d
    JOIN cliente_dados c ON c.conta_id = d.conta_id
    WHERE d.conta_id <> p_conta
      AND EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = d.conta_id AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id))
  ), batidas AS (
    SELECT o.conta_id, o.criterios FROM outras o
    WHERE 'cpf' = ANY (o.criterios) OR cardinality(o.criterios) >= 2
    ORDER BY o.conta_id LIMIT 20
  ), e AS (
    INSERT INTO clube_entrada_conferencia (conta_id) SELECT p_conta WHERE EXISTS (SELECT 1 FROM batidas) RETURNING id
  ), f AS (
    INSERT INTO clube_entrada_conferencia_conta (conferencia_id, conta_id, criterios) SELECT e.id, b.conta_id, b.criterios FROM e, batidas b RETURNING 1
  ), g AS (
    INSERT INTO clube_entrada_conferencia_dados (conferencia_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas, alergenicos, outra, telefone_para_comparar)
    SELECT e.id, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas, p_alergenicos, CASE WHEN p_alergenicos IS NULL THEN NULL ELSE coalesce(p_outra, false) END, v_tel FROM e
    RETURNING 1
  )
  SELECT e.id INTO v_id FROM e WHERE (SELECT count(*) FROM f) > 0 AND (SELECT count(*) FROM g) = 1;
  IF v_id IS NOT NULL THEN
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (p_conta, 'clube_conferencia');
    RETURN 'conferir';
  END IF;
  -- Nada bateu: entra (com as travas ainda seguras, ninguém com os mesmos dados entra junto). O CPF único do cadastro não
  -- dispara aqui: toda gravação nele passa por esta função ou pela liberação, as duas com a trava do CPF e a comparação.
  INSERT INTO clube_membro (conta_id) VALUES (p_conta);
  INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
  VALUES (p_conta, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas);
  IF p_alergenicos IS NOT NULL THEN
    INSERT INTO clube_membro_alergia (conta_id, alergenicos, outra) VALUES (p_conta, p_alergenicos, coalesce(p_outra, false));
  END IF;
  INSERT INTO cliente_evento (conta_id, tipo) VALUES (p_conta, 'clube_entrou');
  RETURN 'livre';
END $$;

CREATE OR REPLACE FUNCTION clube_entrada_liberar(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer := clube_entrada_esperando(p_id, p_por, p_motivo);
  d record;
BEGIN
  -- Com o Clube desligado ninguém entra (H6), nem pela liberação (revisão do PR 396, item 5).
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'O Clube está desligado: ninguém entra agora.' USING ERRCODE = 'check_violation', HINT = 'clube_desligado';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || v_conta));
  IF NOT EXISTS (SELECT 1 FROM cliente_dados c WHERE c.conta_id = v_conta) OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = v_conta) THEN
    RAISE EXCEPTION 'A conta desta entrada foi apagada.' USING ERRCODE = 'check_violation';
  END IF;
  IF clube_membro_ativo(v_conta) IS NOT NULL THEN
    RAISE EXCEPTION 'A conta desta entrada já está no Clube.' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT x.* INTO d FROM clube_entrada_conferencia_dados x WHERE x.conferencia_id = p_id;
  IF d.conferencia_id IS NULL THEN
    RAISE EXCEPTION 'O cadastro desta entrada não está mais guardado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM clube_entrada_travar(d.cpf_resumo, d.nascimento, clube_endereco_para_comparar(d.cep, d.endereco),
                               (SELECT clube_telefone_para_comparar(c.telefone) FROM cliente_dados c WHERE c.conta_id = v_conta));
  IF EXISTS (SELECT 1 FROM clube_membro_dados x WHERE x.cpf_resumo = d.cpf_resumo) THEN
    RAISE EXCEPTION 'CPF da entrada ainda em outra conta do Clube.' USING ERRCODE = 'unique_violation', HINT = 'cpf_em_outra_conta';
  END IF;
  INSERT INTO clube_membro (conta_id) VALUES (v_conta);
  INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
  VALUES (v_conta, d.cpf_resumo, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas);
  IF d.alergenicos IS NOT NULL THEN
    INSERT INTO clube_membro_alergia (conta_id, alergenicos, outra) VALUES (v_conta, d.alergenicos, d.outra);
  END IF;
  DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = p_id;
  INSERT INTO clube_entrada_decisao (conferencia_id, decisao, por, motivo) VALUES (p_id, 'liberada', p_por, p_motivo);
  INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'clube_liberado'), (v_conta, 'clube_entrou');
  -- Revisão do PR 398, item 2: o telefone da conta mudou enquanto a entrada esperava (o gerente conferiu o de antes). Com a
  -- pessoa já no Clube, a comparação é refeita como na troca do telefone de um membro (a alteração vai para a lista). O
  -- endereço do Clube não muda durante a espera (a pessoa ainda não é membro). Entrada sem o telefone guardado (de antes da
  -- 0098): nada a comparar.
  IF d.telefone_para_comparar IS NOT NULL
     AND d.telefone_para_comparar IS DISTINCT FROM (SELECT clube_telefone_para_comparar(c.telefone) FROM cliente_dados c WHERE c.conta_id = v_conta) THEN
    PERFORM clube_alteracao_reconferir(v_conta, 'telefone');
  END IF;
  RETURN v_conta;
END $$;

-- 2b. A conferência do extrato (a da 0097), com o aniversário só pela cortesia pedida.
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

-- 2e. O aceite do Clube em versão nova (2026-12-24): a reconferência ao mudar o endereço ou o telefone e a cortesia pedida.
CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-24' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;

-- 2c. A cortesia de aniversário que está à disposição da conta agora: o último dia da semana do aniversário (do dia do
--     aniversário até 6 dias depois, no relógio da loja), ou nulo (fora da semana, já pedida neste ano, não é membro, o
--     Clube ou o presente desligado, conta apagada). Estreita: só uma data da própria conta (a loja mostra o botão).
CREATE FUNCTION clube_cortesia_disponivel(p_conta integer) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN NULL;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL OR EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo = 'presente'
                            AND g.presente = 'aniversario' AND g.presente_ref = to_char(ini, 'YYYY')) THEN
    RETURN NULL;
  END IF;
  RETURN ini + 6;
END $$;
REVOKE ALL ON FUNCTION clube_cortesia_disponivel(integer) FROM PUBLIC;

-- 2d. Pedir a cortesia (H73 da 0072): a pessoa pede, na semana dela (pelo app, o botão fica só no carrinho de retirada; na
--     parte 5, o atendente lança na mesa ou no balcão). A cortesia não fica ligada a um pedido: ela vira pontos da conta, e a
--     garantia "nunca na entrega" é a da troca (os pontos só se trocam em pedido de retirada, loja_pedido_confere_resgate;
--     revisão do PR 398, item 1: a forma de receber vinha do navegador e o banco não tinha como conferir). Devolve 'dada', ou
--     por que não: 'fora_da_semana', 'ja_pediu' (uma vez por ano) ou 'indisponivel' (não é membro, Clube ou presente
--     desligado). Trava a conta. Só por aqui o presente de aniversário entra: a conferência do extrato exige a marca desta
--     transação (abaixo). Os pontos vencem no fim do 6º dia depois do aniversário.
CREATE FUNCTION clube_cortesia_pedir(p_conta integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ini date;
  dada boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_cortesia_disponivel(p_conta) IS NULL THEN
    SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
    IF clube_membro_ativo(p_conta) IS NULL OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
       OR NOT coalesce((SELECT p.ligado AND p.beneficio = 'pontos' AND p.valor IS NOT NULL FROM clube_presente p WHERE p.tipo = 'aniversario'), false) THEN
      RETURN 'indisponivel';
    END IF;
    RETURN CASE WHEN ini IS NULL THEN 'fora_da_semana' ELSE 'ja_pediu' END;
  END IF;
  PERFORM set_config('erp.clube_cortesia_pedida', p_conta::text, true);
  dada := clube_presente_aniversario(p_conta);
  PERFORM set_config('erp.clube_cortesia_pedida', '', true);
  RETURN CASE WHEN dada THEN 'dada' ELSE 'indisponivel' END;
END $$;
REVOKE ALL ON FUNCTION clube_cortesia_pedir(integer) FROM PUBLIC;

-- 3. A reconferência (decisão sobre o item 3 da revisão do PR 396, responsável, 24/12/2026): quando um membro troca o
--    endereço do Clube ou o telefone da conta, o banco refaz a comparação de 2 entre 3 (nascimento, endereço e telefone)
--    com os outros membros. Se bater (com o dado trocado entre os que bateram, H74), a troca acontece assim mesmo, e a
--    alteração fica "para conferir" na gestão. Não bloqueia a pessoa nem mexe nos pontos. O gerente marca "Está certo" ou
--    "Tirar do Clube" (o mesmo caminho do "Sair do Clube": o cadastro do Clube sai, a conta continua, os pontos ficam
--    parados). Sem dado pessoal; só inserção (RC-17).
CREATE TABLE clube_alteracao_conferencia (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  mudou     text NOT NULL CHECK (mudou IN ('endereco', 'telefone')),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clube_alteracao_conferencia_da_conta ON clube_alteracao_conferencia (conta_id, id);
CREATE TABLE clube_alteracao_conferencia_conta (
  alteracao_id bigint NOT NULL REFERENCES clube_alteracao_conferencia (id),
  -- A outra conta do Clube que bateu.
  conta_id     integer NOT NULL REFERENCES cliente_conta (id),
  criterios    text[] NOT NULL CHECK (criterios <@ ARRAY['nascimento', 'endereco', 'telefone']::text[] AND cardinality(criterios) BETWEEN 2 AND 3),
  PRIMARY KEY (alteracao_id, conta_id)
);
CREATE TABLE clube_alteracao_decisao (
  alteracao_id bigint PRIMARY KEY REFERENCES clube_alteracao_conferencia (id),
  -- certo e tirada: pela gestão (com o autor); saiu: a pessoa saiu do Clube antes da conferência; conta_apagada: apagou a
  -- conta antes.
  decisao      text NOT NULL CHECK (decisao IN ('certo', 'tirada', 'saiu', 'conta_apagada')),
  por          integer REFERENCES usuario (id),
  motivo       text CHECK (motivo IS NULL OR (length(motivo) BETWEEN 2 AND 120 AND motivo = btrim(motivo) AND motivo !~ '[[:cntrl:]]')),
  em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clube_alteracao_decisao_autor CHECK ((decisao IN ('certo', 'tirada')) = (por IS NOT NULL) AND (motivo IS NULL OR por IS NOT NULL))
);
CREATE TRIGGER clube_alteracao_conferencia_so_insercao BEFORE UPDATE OR DELETE ON clube_alteracao_conferencia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_alteracao_conferencia_sem_truncate BEFORE TRUNCATE ON clube_alteracao_conferencia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_alteracao_conferencia_conta_so_insercao BEFORE UPDATE OR DELETE ON clube_alteracao_conferencia_conta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_alteracao_conferencia_conta_sem_truncate BEFORE TRUNCATE ON clube_alteracao_conferencia_conta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_alteracao_decisao_so_insercao BEFORE UPDATE OR DELETE ON clube_alteracao_decisao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_alteracao_decisao_sem_truncate BEFORE TRUNCATE ON clube_alteracao_decisao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O fim do membro ganha o motivo 'gerente': tirado do Clube pela conferência de uma alteração.
ALTER TABLE clube_membro_fim DROP CONSTRAINT clube_membro_fim_motivo_check;
ALTER TABLE clube_membro_fim ADD CONSTRAINT clube_membro_fim_motivo_check CHECK (motivo IN ('cliente', 'conta_apagada', 'gerente'));

-- 3a. Refazer a comparação de uma conta do Clube depois de trocar o endereço ou o telefone (pelos gatilhos abaixo). Trava a
--     conta e os critérios (as mesmas travas da entrada, na mesma ordem: duas trocas, ou uma troca e uma entrada, que se
--     cruzam passam uma de cada vez, e a segunda vê a primeira). Grava a alteração para conferir com as contas que bateram
--     (até 20). Devolve se gravou.
CREATE FUNCTION clube_alteracao_reconferir(p_conta integer, p_mudou text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me record;
  v_id bigint;
BEGIN
  IF p_mudou NOT IN ('endereco', 'telefone') THEN
    RAISE EXCEPTION 'Alteração do Clube inválida.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL THEN
    RETURN false;
  END IF;
  SELECT d.cpf_resumo, d.nascimento, clube_endereco_para_comparar(d.cep, d.endereco) AS endereco, clube_telefone_para_comparar(c.telefone) AS telefone
    INTO me FROM clube_membro_dados d JOIN cliente_dados c ON c.conta_id = d.conta_id WHERE d.conta_id = p_conta;
  IF me.cpf_resumo IS NULL THEN
    RETURN false;
  END IF;
  PERFORM clube_entrada_travar(me.cpf_resumo, me.nascimento, me.endereco, me.telefone);
  WITH outras AS (
    SELECT d.conta_id,
           array_remove(ARRAY[CASE WHEN d.nascimento = me.nascimento THEN 'nascimento' END,
                              CASE WHEN clube_endereco_para_comparar(d.cep, d.endereco) = me.endereco THEN 'endereco' END,
                              CASE WHEN clube_telefone_para_comparar(c.telefone) = me.telefone THEN 'telefone' END], NULL) AS criterios
    FROM clube_membro_dados d
    JOIN cliente_dados c ON c.conta_id = d.conta_id
    WHERE d.conta_id <> p_conta
      AND EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = d.conta_id AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id))
  ), batidas AS (
    SELECT o.conta_id, o.criterios FROM outras o
    WHERE cardinality(o.criterios) >= 2 AND p_mudou = ANY (o.criterios)
    ORDER BY o.conta_id LIMIT 20
  ), a AS (
    INSERT INTO clube_alteracao_conferencia (conta_id, mudou) SELECT p_conta, p_mudou WHERE EXISTS (SELECT 1 FROM batidas) RETURNING id
  ), b AS (
    INSERT INTO clube_alteracao_conferencia_conta (alteracao_id, conta_id, criterios) SELECT a.id, x.conta_id, x.criterios FROM a, batidas x RETURNING 1
  )
  SELECT a.id INTO v_id FROM a WHERE (SELECT count(*) FROM b) > 0;
  RETURN v_id IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION clube_alteracao_reconferir(integer, text) FROM PUBLIC;

-- 3b. Os gatilhos: o endereço do Clube (CEP, número ou complemento diferentes depois de normalizar) e o telefone da conta (o
--     DDD e os últimos 8 diferentes). Corrigir só a grafia ("Apto. 4" -> "apto 4") ou a rua não confere de novo.
CREATE FUNCTION clube_membro_dados_reconferir() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF clube_endereco_para_comparar(OLD.cep, OLD.endereco) IS DISTINCT FROM clube_endereco_para_comparar(NEW.cep, NEW.endereco) THEN
    PERFORM clube_alteracao_reconferir(NEW.conta_id, 'endereco');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_membro_dados_reconferir() FROM PUBLIC;
CREATE TRIGGER clube_membro_dados_reconferir AFTER UPDATE OF cep, endereco ON clube_membro_dados FOR EACH ROW EXECUTE FUNCTION clube_membro_dados_reconferir();

CREATE FUNCTION cliente_dados_reconferir_clube() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF clube_telefone_para_comparar(OLD.telefone) IS DISTINCT FROM clube_telefone_para_comparar(NEW.telefone)
     AND EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = NEW.conta_id) THEN
    PERFORM clube_alteracao_reconferir(NEW.conta_id, 'telefone');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION cliente_dados_reconferir_clube() FROM PUBLIC;
CREATE TRIGGER cliente_dados_reconferir_clube AFTER UPDATE OF telefone ON cliente_dados FOR EACH ROW EXECUTE FUNCTION cliente_dados_reconferir_clube();

-- 3c. Quem sai do Clube (sozinho, pela exclusão da conta, ou tirado pelo gerente) fecha as alterações que esperavam.
CREATE FUNCTION clube_membro_fim_fecha_alteracoes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO clube_alteracao_decisao (alteracao_id, decisao)
  SELECT a.id, CASE WHEN NEW.motivo = 'conta_apagada' THEN 'conta_apagada' ELSE 'saiu' END
  FROM clube_alteracao_conferencia a JOIN clube_membro m ON m.conta_id = a.conta_id AND m.id = NEW.membro_id
  WHERE NOT EXISTS (SELECT 1 FROM clube_alteracao_decisao x WHERE x.alteracao_id = a.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_membro_fim_fecha_alteracoes() FROM PUBLIC;
CREATE TRIGGER clube_membro_fim_fecha_alteracoes AFTER INSERT ON clube_membro_fim FOR EACH ROW EXECUTE FUNCTION clube_membro_fim_fecha_alteracoes();

-- 3d. Quem decide (a gestão confere `clube.conferir_entradas`; o banco confere a pessoa ativa e que a alteração espera).
CREATE FUNCTION clube_alteracao_esperando(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Conferência da alteração do Clube sem uma pessoa ativa da equipe: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_motivo IS NOT NULL AND (length(p_motivo) NOT BETWEEN 2 AND 120 OR p_motivo <> btrim(p_motivo) OR p_motivo ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'Motivo da conferência inválido.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT a.conta_id INTO v_conta FROM clube_alteracao_conferencia a WHERE a.id = p_id FOR UPDATE;
  IF v_conta IS NULL THEN
    RAISE EXCEPTION 'Alteração do Clube não encontrada.' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || v_conta));
  IF EXISTS (SELECT 1 FROM clube_alteracao_decisao x WHERE x.alteracao_id = p_id) THEN
    RAISE EXCEPTION 'Esta alteração do Clube já foi conferida.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_alteracao_esperando(bigint, integer, text) FROM PUBLIC;

-- "Está certo": a pessoa continua no Clube como está.
CREATE FUNCTION clube_alteracao_certo(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer := clube_alteracao_esperando(p_id, p_por, p_motivo);
BEGIN
  INSERT INTO clube_alteracao_decisao (alteracao_id, decisao, por, motivo) VALUES (p_id, 'certo', p_por, p_motivo);
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_alteracao_certo(bigint, integer, text) FROM PUBLIC;

-- "Tirar do Clube": o mesmo caminho do "Sair do Clube" (o cadastro do Clube e as alergias saem, fica a marca de que foi
-- membro, com o fim "gerente"; a conta continua; os pontos ficam parados, H18). As outras alterações esperando desta conta
-- ficam "tirada" pela mesma pessoa. Sem mensagem ao cliente.
CREATE FUNCTION clube_alteracao_tirar(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer := clube_alteracao_esperando(p_id, p_por, p_motivo);
  v_membro integer := clube_membro_ativo(v_conta);
BEGIN
  IF v_membro IS NULL THEN
    RAISE EXCEPTION 'A conta desta alteração já não está no Clube.' USING ERRCODE = 'check_violation', HINT = 'ja_saiu';
  END IF;
  INSERT INTO clube_alteracao_decisao (alteracao_id, decisao, por, motivo) VALUES (p_id, 'tirada', p_por, p_motivo);
  INSERT INTO clube_alteracao_decisao (alteracao_id, decisao, por)
  SELECT a.id, 'tirada', p_por FROM clube_alteracao_conferencia a
  WHERE a.conta_id = v_conta AND a.id <> p_id AND NOT EXISTS (SELECT 1 FROM clube_alteracao_decisao x WHERE x.alteracao_id = a.id);
  DELETE FROM clube_membro_alergia WHERE conta_id = v_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = v_conta;
  INSERT INTO clube_membro_fim (membro_id, motivo) VALUES (v_membro, 'gerente');
  INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'clube_saiu');
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_alteracao_tirar(bigint, integer, text) FROM PUBLIC;

-- 4a. Quem executava o presente de aniversário de uma conta antes desta migração, anotado no comentário da função (que não
--     tinha comentário): a volta devolve o EXECUTE exatamente a esses papéis (revisão do PR 398, item 3).
DO $$ BEGIN
  EXECUTE format('COMMENT ON FUNCTION clube_presente_aniversario(integer) IS %L', '0098, executavam antes: ' || coalesce((
    SELECT string_agg(r.rolname, ',' ORDER BY r.rolname) FROM pg_roles r
    WHERE r.rolname IN ('erp_app', 'erp_worker', 'erp_loja') AND has_function_privilege(r.rolname, 'clube_presente_aniversario(integer)', 'EXECUTE')), ''));
END $$;

-- 4. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele).
--    A gestão lê as alterações para conferir (sem dado pessoal) e só decide pelas funções; o worker e a loja não leem nada
--    delas (os gatilhos gravam). A loja pede a cortesia e lê se ela está à disposição; o presente de aniversário de uma
--    conta deixa de ser da loja (só a cortesia pedida o chama).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao FROM erp_app;
    GRANT EXECUTE ON FUNCTION clube_alteracao_certo(bigint, integer, text), clube_alteracao_tirar(bigint, integer, text) TO erp_app;
    REVOKE EXECUTE ON FUNCTION clube_alteracao_reconferir(integer, text), clube_cortesia_pedir(integer), clube_cortesia_disponivel(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_alteracao_reconferir(integer, text), clube_alteracao_certo(bigint, integer, text), clube_alteracao_tirar(bigint, integer, text),
      clube_cortesia_pedir(integer), clube_cortesia_disponivel(integer) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION clube_cortesia_pedir(integer), clube_cortesia_disponivel(integer) TO erp_loja;
    REVOKE EXECUTE ON FUNCTION clube_presente_aniversario(integer) FROM erp_loja;
  END IF;
  -- Ninguém chama o presente de aniversário de uma conta direto (só a cortesia pedida, por dentro).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION clube_presente_aniversario(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION clube_presente_aniversario(integer) FROM erp_worker;
  END IF;
END $$;
