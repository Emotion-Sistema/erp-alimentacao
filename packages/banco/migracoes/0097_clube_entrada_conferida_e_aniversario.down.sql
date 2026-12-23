-- Reverte a 0097 (só em desenvolvimento e nos ensaios). Recusa se já houve alguma entrada no Clube para conferir (o
-- histórico das conferências se perderia). Volta as funções da 0094 e da 0095, letra por letra.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_entrada_conferencia)
     OR EXISTS (SELECT 1 FROM cliente_evento WHERE tipo IN ('clube_conferencia', 'clube_liberado', 'clube_entrada_recusada')) THEN
    RAISE EXCEPTION 'Há entradas no Clube conferidas ou para conferir: a 0097 não volta.';
  END IF;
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
      IF NEW.loja_pedido_id IS NOT NULL OR NEW.presente_ref <> to_char(hoje_na_loja(), 'YYYY')
         OR NOT EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = NEW.conta_id AND extract(month FROM d.nascimento) = extract(month FROM hoje_na_loja())) THEN
        RAISE EXCEPTION 'Presente de aniversário do Clube fora do mês do aniversário: nada é gravado.' USING ERRCODE = 'check_violation';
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
    NEW.expira_em := NEW.em + make_interval(days => cfg.validade_dias);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clube_presentes_dar(p_limite integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  x record;
  n integer := 0;
  autor integer := (SELECT t.id FROM loja_autor_tecnico() t);
  ano text := to_char(hoje_na_loja(), 'YYYY');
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
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF cfg.ligado AND cfg.beneficio = 'pontos' AND cfg.valor IS NOT NULL THEN
    FOR x IN
      SELECT m.conta_id FROM clube_membro m JOIN clube_membro_dados d ON d.conta_id = m.conta_id
      WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
        AND extract(month FROM d.nascimento) = extract(month FROM hoje_na_loja())
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = m.conta_id AND g.tipo = 'presente' AND g.presente = 'aniversario' AND g.presente_ref = ano)
      ORDER BY m.conta_id LIMIT p_limite
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || x.conta_id));
      IF clube_membro_ativo(x.conta_id) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = x.conta_id) THEN
        CONTINUE;
      END IF;
      BEGIN
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (x.conta_id, 'presente', cfg.valor, 'infinity', 'aniversario', ano, autor)
        ON CONFLICT DO NOTHING;
        IF FOUND THEN
          n := n + 1;
        END IF;
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING 'Presente de aniversário do Clube não entrou (conta %).', x.conta_id;
      END;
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
REVOKE ALL ON FUNCTION clube_presentes_dar(integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION loja_conta_apagar_clube(p_conta integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE saldo integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'O cadastro do Clube só se apaga por aqui com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  DELETE FROM clube_membro_alergia WHERE conta_id = p_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = p_conta;
  INSERT INTO clube_membro_fim (membro_id, motivo)
  SELECT m.id, 'conta_apagada' FROM clube_membro m
  WHERE m.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id);
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  saldo := clube_pontos_saldo(p_conta);
  IF saldo <> 0 THEN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por)
    VALUES (p_conta, 'conta_apagada', -saldo, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT (conta_id) WHERE tipo = 'conta_apagada' DO NOTHING;
  END IF;
END $$;
REVOKE ALL ON FUNCTION loja_conta_apagar_clube(integer) FROM PUBLIC;

DROP TRIGGER clube_presente_sem_reais ON clube_presente;
DROP FUNCTION clube_presente_sem_reais();
DROP FUNCTION clube_presente_aniversario(integer);
DROP FUNCTION clube_fim_do_dia_na_loja(date);
DROP FUNCTION clube_aniversario_inicio(date, date);
DROP FUNCTION clube_aniversario_no_ano(date, integer);
DROP FUNCTION clube_entradas_vencer(integer);
DROP FUNCTION clube_entrada_recusar(bigint, integer, text);
DROP FUNCTION clube_entrada_liberar(bigint, integer, text);
DROP FUNCTION clube_entrada_esperando(bigint, integer, text);
DROP FUNCTION clube_entrada_conferir(integer, text, text, date, text, jsonb, boolean, text[], boolean, text, text, text);
DROP FUNCTION clube_conta_em_conferencia(integer);
DROP FUNCTION clube_versao_do_aceite(text);
DROP FUNCTION clube_entrada_travar(text, date, text, text);
DROP FUNCTION clube_telefone_para_comparar(text);
DROP FUNCTION clube_endereco_para_comparar(text, jsonb);
DROP FUNCTION clube_texto_para_comparar(text);

DROP TABLE clube_entrada_decisao;
DROP TABLE clube_entrada_conferencia_dados;
DROP TABLE clube_entrada_conferencia_conta;
DROP TABLE clube_entrada_conferencia;

ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram',
  'endereco_mudou', 'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
  'apagada', 'clube_entrou', 'clube_saiu', 'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram',
  'alergias_retiradas', 'clube_recusado'));

-- As permissões de antes (o papeis.ts reaplica a cada implantação): a loja voltava a inserir o membro e o cadastro direto.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT INSERT ON clube_membro, clube_membro_dados TO erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT INSERT, UPDATE ON clube_membro TO erp_app;
  END IF;
  -- O worker tinha INSERT e UPDATE em todas as tabelas que não foram tiradas (PERMISSOES_DAS_TABELAS), clube_membro inclusive.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT INSERT, UPDATE ON clube_membro TO erp_worker;
  END IF;
END $$;
