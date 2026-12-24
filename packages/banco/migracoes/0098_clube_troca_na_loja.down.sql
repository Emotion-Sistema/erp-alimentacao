-- 0098 down: volta às funções da 0097 (e da 0095, a do pedido com prêmio) letra por letra e tira o que a 0098 criou.
-- Recusada se já houver alteração para conferir, membro tirado pelo gerente ou cortesia de aniversário pedida depois da
-- 0098 (apagar isso perderia histórico, RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_alteracao_conferencia) OR EXISTS (SELECT 1 FROM clube_membro_fim WHERE motivo = 'gerente')
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.tipo = 'presente' AND m.presente = 'aniversario'
                AND m.em >= (SELECT a.aplicada_em FROM migracao_aplicada a WHERE a.versao = '0098')) THEN
    RAISE EXCEPTION 'A 0098 não volta: já há alteração do Clube para conferir, membro tirado pelo gerente ou cortesia de aniversário pedida.';
  END IF;
END $$;

DROP TRIGGER clube_membro_fim_fecha_alteracoes ON clube_membro_fim;
DROP TRIGGER cliente_dados_reconferir_clube ON cliente_dados;
DROP TRIGGER clube_membro_dados_reconferir ON clube_membro_dados;
DROP FUNCTION clube_alteracao_tirar(bigint, integer, text);
DROP FUNCTION clube_alteracao_certo(bigint, integer, text);
DROP FUNCTION clube_alteracao_esperando(bigint, integer, text);
DROP FUNCTION clube_membro_fim_fecha_alteracoes();
DROP FUNCTION cliente_dados_reconferir_clube();
DROP FUNCTION clube_membro_dados_reconferir();
DROP FUNCTION clube_alteracao_reconferir(integer, text);
DROP TABLE clube_alteracao_decisao;
DROP TABLE clube_alteracao_conferencia_conta;
DROP TABLE clube_alteracao_conferencia;
ALTER TABLE clube_membro_fim DROP CONSTRAINT clube_membro_fim_motivo_check;
ALTER TABLE clube_membro_fim ADD CONSTRAINT clube_membro_fim_motivo_check CHECK (motivo IN ('cliente', 'conta_apagada'));
DROP FUNCTION clube_cortesia_pedir(integer);
DROP FUNCTION clube_cortesia_disponivel(integer);
ALTER TABLE clube_entrada_conferencia_dados DROP COLUMN telefone_para_comparar;

CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-23' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;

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
  PERFORM clube_presente_aniversario(v_conta);
  RETURN v_conta;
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
    INSERT INTO clube_entrada_conferencia_dados (conferencia_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas, alergenicos, outra)
    SELECT e.id, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas, p_alergenicos, CASE WHEN p_alergenicos IS NULL THEN NULL ELSE coalesce(p_outra, false) END FROM e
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
  PERFORM clube_presente_aniversario(p_conta);
  RETURN 'livre';
END $$;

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
  -- O aniversário (H55): quem está na semana do aniversário hoje e ainda não ganhou o deste ano; cada conta pela função de
  -- uma conta (a mesma que a entrada no Clube chama), que trava a conta e confere tudo de novo.
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF cfg.ligado AND cfg.beneficio = 'pontos' AND cfg.valor IS NOT NULL THEN
    FOR x IN
      SELECT q.conta_id FROM (
        SELECT m.conta_id, clube_aniversario_inicio(d.nascimento, hoje) AS ini
        FROM clube_membro m JOIN clube_membro_dados d ON d.conta_id = m.conta_id
        WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
      ) q
      WHERE q.ini IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = q.conta_id AND g.tipo = 'presente' AND g.presente = 'aniversario' AND g.presente_ref = to_char(q.ini, 'YYYY'))
      ORDER BY q.conta_id LIMIT p_limite
    LOOP
      IF clube_presente_aniversario(x.conta_id) THEN
        n := n + 1;
      END IF;
    END LOOP;
  END IF;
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

CREATE OR REPLACE FUNCTION loja_pedido_confere_resgate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record;
BEGIN
  SELECT count(*) AS n, coalesce(sum(ri.pontos), 0) AS pontos, coalesce(sum(ri.valor_centavos), 0) AS valor,
    count(*) FILTER (WHERE ri.premio_versao_id <> clube_premio_vigente(ri.premio_id)
                       OR NOT (SELECT x.ativo FROM clube_premio_versao x WHERE x.id = ri.premio_versao_id)) AS velhos
    INTO s FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id;
  IF NEW.resgate_pontos <> s.pontos OR NEW.resgate_centavos <> s.valor
     OR (s.n > 0 AND (s.velhos > 0 OR NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL
                      OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false))) THEN
    RAISE EXCEPTION 'Troca por prêmio do Clube que não confere com os itens: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- O EXECUTE do presente de aniversário de uma conta volta exatamente a quem tinha antes da 0098 (anotado na ida, no comentário
-- da função), e o comentário sai (a função não tinha).
DO $$
DECLARE
  c text := obj_description('clube_presente_aniversario(integer)'::regprocedure, 'pg_proc');
  r text;
BEGIN
  IF c IS NULL OR c NOT LIKE '0098, executavam antes: %' THEN
    RAISE EXCEPTION 'A 0098 não volta: falta a anotação de quem executava clube_presente_aniversario antes.';
  END IF;
  FOREACH r IN ARRAY string_to_array(substr(c, length('0098, executavam antes: ') + 1), ',') LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION clube_presente_aniversario(integer) TO %I', r);
    END IF;
  END LOOP;
  COMMENT ON FUNCTION clube_presente_aniversario(integer) IS NULL;
END $$;
