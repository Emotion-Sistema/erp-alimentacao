-- 0094: Clube E-MOTION, parte 3 (decisão 0072): os PONTOS. Pontos são dinheiro: extrato só de inserção por conta, em
-- pontos inteiros, e o banco é quem grava e confere cada movimento.
--   - Desligados até um sócio definir (respostas do responsável de 22/12/2026, H13 a H15: "Sócios decidem, deixe para ser
--     manual"): só valem com o Clube ligado, pontos por real acima de 0 E a validade (em meses) escolhida.
--   - O pedido online grava, no "Pagar", quantos pontos vai dar e a versão das regras (o gatilho confere a conta).
--   - O ganho entra UMA vez, quando o pagamento online é confirmado (a cobrança passa a "pago", com o Pago do pedido gravado
--     e o pedido liberado), no fim da mesma transação.
--   - O pedido cancelado ou devolvido tira por movimento compensatório o que deu e ainda não venceu (H16); se os pontos já
--     foram usados, o saldo fica negativo (H17, resposta "A": os próximos pontos cobrem a diferença).
--   - Validade por lote (grupo de pontos de um pedido), contada do ganho; os mais antigos são usados primeiro; vencer é um
--     movimento compensatório.
--   - Apagar a conta zera o saldo por um movimento "conta apagada" (H18); depois disso nada mais entra na conta.
-- Só adiciona (e troca a função da exclusão do Clube, guardada letra por letra na volta). Reversível (0094 down).

-- 1. A validade dos pontos, em meses, nas regras e nas versões. Nula: os sócios ainda não escolheram (pontos desligados).
ALTER TABLE clube_regras ADD COLUMN pontos_validade_meses smallint CHECK (pontos_validade_meses BETWEEN 1 AND 36);
ALTER TABLE clube_regras_versao ADD COLUMN pontos_validade_meses smallint CHECK (pontos_validade_meses BETWEEN 1 AND 36);
-- Versão nova com pontos ligados precisa da validade (as antigas, de antes desta migração, ficam: sem validade, os pontos
-- delas não valem).
ALTER TABLE clube_regras_versao ADD CONSTRAINT clube_regras_versao_pontos_validade
  CHECK (pontos_por_real = 0 OR pontos_validade_meses IS NOT NULL) NOT VALID;

-- 2. O que o pedido online vai dar em pontos (gravado no "Pagar", com a versão das regras que valeu). Zero: não dá pontos.
ALTER TABLE loja_pedido ADD COLUMN clube_pontos integer NOT NULL DEFAULT 0 CHECK (clube_pontos >= 0);
ALTER TABLE loja_pedido ADD COLUMN clube_pontos_versao_id integer REFERENCES clube_regras_versao (id);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_clube_pontos CHECK ((clube_pontos > 0) = (clube_pontos_versao_id IS NOT NULL));

-- 3. O extrato de pontos da conta. Só de inserção (RC-17): ajuste é sempre outro movimento. Sem dado pessoal (só o número
--    da conta), por isso fica depois da exclusão da conta, zerado.
--    - ganho: o lote de um pedido online pago (positivo), com a versão das regras e quando vence;
--    - estorno: o pedido do lote foi cancelado ou devolvido (negativo: o que o lote deu e ainda não venceu);
--    - vencimento: o que sobrou de um lote na data dele (negativo);
--    - conta_apagada: zera o saldo da conta apagada a pedido (o sinal contrário do saldo);
--    - resgate: troca por prêmio (parte 4; o banco ainda recusa).
CREATE TABLE clube_ponto_movimento (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id       integer NOT NULL REFERENCES cliente_conta (id),
  tipo           text NOT NULL CHECK (tipo IN ('ganho', 'estorno', 'vencimento', 'conta_apagada', 'resgate')),
  pontos         integer NOT NULL CHECK (pontos <> 0),
  loja_pedido_id integer REFERENCES loja_pedido (id),
  lote_id        bigint REFERENCES clube_ponto_movimento (id),
  versao_id      integer REFERENCES clube_regras_versao (id),
  expira_em      timestamptz,
  -- Quem: o autor técnico da loja online nos movimentos automáticos; quem cancelou, no estorno.
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clube_ponto_movimento_forma CHECK (CASE tipo
    WHEN 'ganho' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NOT NULL AND expira_em IS NOT NULL
    WHEN 'estorno' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL
    WHEN 'vencimento' THEN pontos < 0 AND loja_pedido_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL
    WHEN 'conta_apagada' THEN loja_pedido_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL
    ELSE pontos < 0 AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL END)
);
CREATE INDEX clube_ponto_movimento_conta ON clube_ponto_movimento (conta_id, id);
-- Idempotência (a chave de cada movimento automático): um ganho por pedido, um estorno e um vencimento por lote, uma
-- "conta apagada" por conta. Aviso repetido, reenvio e duas conferências ao mesmo tempo não gravam duas vezes.
CREATE UNIQUE INDEX clube_ponto_um_ganho ON clube_ponto_movimento (loja_pedido_id) WHERE tipo = 'ganho';
CREATE UNIQUE INDEX clube_ponto_um_estorno ON clube_ponto_movimento (lote_id) WHERE tipo = 'estorno';
CREATE UNIQUE INDEX clube_ponto_um_vencimento ON clube_ponto_movimento (lote_id) WHERE tipo = 'vencimento';
CREATE UNIQUE INDEX clube_ponto_uma_conta_apagada ON clube_ponto_movimento (conta_id) WHERE tipo = 'conta_apagada';
CREATE INDEX clube_ponto_a_vencer ON clube_ponto_movimento (expira_em) WHERE tipo = 'ganho';
CREATE TRIGGER clube_ponto_movimento_so_insercao BEFORE UPDATE OR DELETE ON clube_ponto_movimento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_ponto_movimento_sem_truncate BEFORE TRUNCATE ON clube_ponto_movimento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. O saldo e os lotes da conta. Os lotes, do mais antigo ao mais novo (os mais antigos são usados primeiro): o que cada
--    lote ainda tem = o que deu, menos o estorno e o vencimento dele, menos a parte dos usos sem lote (o resgate da parte 4)
--    que cabe nele, em ordem. Um lote estornado depois de usado não segura mais o uso: o uso passa para o lote seguinte (é
--    assim que "os próximos pontos cobrem a diferença" do saldo negativo, H17).
CREATE FUNCTION clube_pontos_saldo(p_conta integer) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(sum(m.pontos), 0)::int FROM clube_ponto_movimento m WHERE m.conta_id = p_conta
$$;
REVOKE ALL ON FUNCTION clube_pontos_saldo(integer) FROM PUBLIC;

CREATE FUNCTION clube_pontos_lotes(p_conta integer) RETURNS TABLE (lote_id bigint, pontos integer, em timestamptz, expira_em timestamptz, restante integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  usos bigint;
  l record;
  cabe bigint;
  usa bigint;
BEGIN
  SELECT coalesce(-sum(m.pontos), 0) INTO usos FROM clube_ponto_movimento m
  WHERE m.conta_id = p_conta AND m.lote_id IS NULL AND m.tipo NOT IN ('ganho', 'conta_apagada');
  FOR l IN
    SELECT g.id, g.pontos, g.em, g.expira_em,
      g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id), 0) AS sobra
    FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo = 'ganho' ORDER BY g.em, g.id
  LOOP
    cabe := greatest(l.sobra, 0);
    usa := least(cabe, usos);
    usos := usos - usa;
    lote_id := l.id;
    pontos := l.pontos;
    em := l.em;
    expira_em := l.expira_em;
    restante := (cabe - usa)::int;
    RETURN NEXT;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION clube_pontos_lotes(integer) FROM PUBLIC;

-- 5. O banco confere cada movimento (gravado só pelas funções e gatilhos abaixo: a gestão e o worker não inserem à mão, e
--    a loja só lê). A trava da conta faz os movimentos de uma conta passarem um de cada vez, e cada conta é relida depois
--    dela. Conta apagada: nada mais entra (só o próprio "conta apagada").
CREATE FUNCTION clube_ponto_movimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  g record;
  v integer;
  esperado integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || NEW.conta_id));
  IF NEW.tipo <> 'conta_apagada' AND EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Pontos do Clube em conta apagada: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    -- Pago de verdade (revisão do PR 381, item 2): a cobrança "pago" COM o Pago gravado no pedido e o pedido liberado para
    -- a cozinha. Só mudar o estado da cobrança não basta.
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
    -- A validade conta do ganho, pela versão que o pedido gravou (uma troca de validade depois não muda este lote).
    NEW.expira_em := NEW.em + make_interval(months => v);
  ELSIF NEW.tipo = 'estorno' THEN
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.tipo = 'ganho' AND x.conta_id = NEW.conta_id;
    IF g.id IS NULL OR g.loja_pedido_id IS DISTINCT FROM NEW.loja_pedido_id
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = g.loja_pedido_id AND c.por = NEW.por) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem o pedido cancelado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    -- Sai tudo o que o lote deu e ainda não venceu, mesmo que já usado (o saldo pode ficar negativo, H17).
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
  ELSE
    RAISE EXCEPTION 'O resgate de pontos do Clube ainda não existe (parte 4).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_ponto_movimento_confere() FROM PUBLIC;
CREATE TRIGGER clube_ponto_movimento_confere BEFORE INSERT ON clube_ponto_movimento FOR EACH ROW EXECUTE FUNCTION clube_ponto_movimento_confere();

-- 6. O "Pagar": os pontos gravados no pedido online são exatamente os da conta (membro ativo), pela versão que vale agora
--    (ligada, com pontos por real e validade): reais inteiros do que a pessoa paga online em produtos (o total, menos a
--    parte da empresa na fatura, menos a taxa de entrega) vezes os pontos por real. Sem isso, zero e sem versão.
CREATE FUNCTION loja_pedido_confere_pontos_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  esperado integer := 0;
  versao integer := NULL;
BEGIN
  IF NEW.conta_id IS NOT NULL AND clube_membro_ativo(NEW.conta_id) IS NOT NULL THEN
    SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
    IF v.id IS NOT NULL AND v.ligado AND v.pontos_por_real > 0 AND v.pontos_validade_meses IS NOT NULL THEN
      esperado := (greatest(NEW.total_centavos - NEW.fatura_centavos - NEW.taxa_entrega_centavos, 0) / 100) * v.pontos_por_real;
      IF esperado > 0 THEN
        versao := v.id;
      END IF;
    END IF;
  END IF;
  IF NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao THEN
    RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_confere_pontos_clube() FROM PUBLIC;
CREATE TRIGGER loja_pedido_pontos_clube BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_confere_pontos_clube();
-- Os pontos do pedido não mudam depois: o pedido online inteiro já é imutável (gatilho loja_pedido_imutavel, 0074).

-- 7. O ganho: na confirmação do pagamento (a cobrança online passa a "pago", uma vez só: a cobrança não volta de "pago").
--    Gatilho ADIADO para o fim da transação (revisão do PR 381, item 2): só então a confirmação já gravou o Pago do pedido
--    (pedido_pagamento da cobrança) e liberou o pedido para a cozinha; sem os dois (alguém só mudou o estado da cobrança),
--    nenhum ponto entra. Conta apagada no meio: não entra. A chave única segura qualquer repetição.
CREATE FUNCTION loja_pagamento_ganha_pontos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
  IF o.clube_pontos = 0 OR o.conta_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                 WHERE lp.id = NEW.id AND lp.estado = 'pago')
     OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || o.conta_id));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = o.conta_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
  VALUES (o.conta_id, 'ganho', o.clube_pontos, o.id, o.clube_pontos_versao_id, 'infinity', (SELECT t.id FROM loja_autor_tecnico() t))
  ON CONFLICT (loja_pedido_id) WHERE tipo = 'ganho' DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_ganha_pontos() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER loja_pagamento_ganha_pontos AFTER UPDATE OF estado ON loja_pagamento DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.estado = 'pago' AND OLD.estado <> 'pago') EXECUTE FUNCTION loja_pagamento_ganha_pontos();

-- 8. O cancelamento (e a devolução) do pedido online pago pela gerência: sai o que o lote deu e ainda não venceu, por quem
--    cancelou, na mesma transação. Nada a tirar (sem pontos, tudo vencido ou conta apagada): nada.
CREATE FUNCTION loja_pedido_cancelamento_tira_pontos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  g record;
  tira integer;
BEGIN
  SELECT x.id, x.conta_id, x.pontos INTO g FROM clube_ponto_movimento x WHERE x.loja_pedido_id = NEW.loja_pedido_id AND x.tipo = 'ganho';
  IF g.id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || g.conta_id));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = g.conta_id) THEN
    RETURN NULL;
  END IF;
  tira := g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0);
  IF tira > 0 THEN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, lote_id, por)
    VALUES (g.conta_id, 'estorno', -tira, NEW.loja_pedido_id, g.id, NEW.por)
    ON CONFLICT (lote_id) WHERE tipo = 'estorno' DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_cancelamento_tira_pontos() FROM PUBLIC;
CREATE TRIGGER loja_pedido_cancelamento_tira_pontos AFTER INSERT ON loja_pedido_cancelamento FOR EACH ROW EXECUTE FUNCTION loja_pedido_cancelamento_tira_pontos();

-- 9. O vencimento de uma conta: cada lote vencido com o que sobrou dele (o worker, de hora em hora, e a conta da pessoa ao
--    abrir). Devolve quantos pontos venceram agora. Idempotente: um vencimento por lote, e a conta travada.
CREATE FUNCTION clube_pontos_vencer(p_conta integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l record;
  total integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN 0;
  END IF;
  FOR l IN SELECT x.lote_id, x.restante FROM clube_pontos_lotes(p_conta) x WHERE x.expira_em <= clock_timestamp() AND x.restante > 0 ORDER BY x.em, x.lote_id LOOP
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, lote_id, por)
    VALUES (p_conta, 'vencimento', -l.restante, l.lote_id, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT (lote_id) WHERE tipo = 'vencimento' DO NOTHING;
    IF FOUND THEN
      total := total + l.restante;
    END IF;
  END LOOP;
  RETURN total;
END $$;
REVOKE ALL ON FUNCTION clube_pontos_vencer(integer) FROM PUBLIC;

-- 10. A exclusão a pedido (LGPD): a mesma da 0090 e, no fim, os pontos da conta zerados por um movimento "conta apagada"
--     (H18). O extrato fica (só números, sem dado pessoal), e nada mais entra na conta.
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
