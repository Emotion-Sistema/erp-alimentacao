-- 0095: Clube E-MOTION, parte 4 (decisão 0072): PRÊMIOS e TROCA de pontos, e os PRESENTES automáticos. Pontos são
-- dinheiro: o banco grava e confere cada movimento; a loja, a gestão e o worker não inserem no extrato.
--   - Prêmios em versões (só de inserção): cada mudança de um prêmio na gestão grava uma versão nova; a troca usa a versão
--     que vale no "Pagar" ("preço do dia", 18/12/2026) e fica gravada no pedido.
--   - O prêmio é um produto do cardápio do delivery: entra no pedido como item comum (no preço do cardápio, a mesma baixa
--     da ficha técnica na liberação para a cozinha, RC-01) e os pontos cobrem esse item inteiro (linha "Prêmio do Clube").
--     O "vale o maior" (funcionário, convênio ou Clube) vale só sobre os itens pagos; o prêmio nunca entra nele.
--   - Os pontos saem no "Pagar" (movimento "resgate", na mesma transação do pedido). O pedido que não chega a ser feito
--     (cobrança vencida, falhou, incerta ou a devolver sem ir para a cozinha) devolve os pontos ("resgate_desfeito"). O
--     pedido feito e depois cancelado ou devolvido NÃO devolve os pontos usados (H17, resposta de 22/12/2026).
--   - Presentes automáticos (boas-vindas no primeiro pedido pago, aniversário no mês, "sentimos sua falta"), só em pontos,
--     desligados até um sócio ligar: cada um é um lote com a validade em dias do próprio presente.
--   - Ordem dos lotes: os que vencem primeiro são usados primeiro (decisão da parte 4).
--   - O valor de referência do ponto (H14): só para a gestão (sugestão de preço dos prêmios e quanto os pontos em aberto
--     valem); vazio até um sócio preencher; o cliente nunca vê dinheiro.
-- Troca funções da 0078, 0091 e 0094 (guardadas letra por letra na volta). Reversível (0095 down).

-- 1. O valor de referência do ponto (H14 e H41): só de inserção, vale a última linha; nula = vazio. Decimal exato, em
--    centavos com 2 casas (5.00 = R$ 0,05 por ponto; 0.50 = meio centavo por ponto). Nunca float.
CREATE TABLE clube_ponto_referencia (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  valor_centavos numeric(10, 2) CHECK (valor_centavos > 0 AND valor_centavos <= 100000),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER clube_ponto_referencia_so_insercao BEFORE UPDATE OR DELETE ON clube_ponto_referencia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_ponto_referencia_sem_truncate BEFORE TRUNCATE ON clube_ponto_referencia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Os prêmios em versões. O catálogo (clube_premio, migração 0018) continua sendo a ficha de agora; cada gravação nele
--    gera, pelo banco, uma versão só de inserção com o retrato completo e quem gravou. A versão que vale é a última.
ALTER TABLE clube_premio ADD COLUMN atualizado_por integer REFERENCES usuario (id);
CREATE TABLE clube_premio_versao (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  premio_id  integer NOT NULL REFERENCES clube_premio (id),
  numero     integer NOT NULL CHECK (numero >= 1),
  nome       text NOT NULL,
  descricao  text,
  pontos     integer NOT NULL CHECK (pontos BETWEEN 1 AND 100000),
  produto_id integer REFERENCES produto (id),
  ativo      boolean NOT NULL,
  -- Quem gravou (nulo só nas versões 1 que esta migração faz dos prêmios que já existiam).
  por        integer REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (premio_id, numero)
);
CREATE INDEX clube_premio_versao_premio ON clube_premio_versao (premio_id, id DESC);
CREATE TRIGGER clube_premio_versao_so_insercao BEFORE UPDATE OR DELETE ON clube_premio_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_premio_versao_sem_truncate BEFORE TRUNCATE ON clube_premio_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
INSERT INTO clube_premio_versao (premio_id, numero, nome, descricao, pontos, produto_id, ativo, em)
SELECT p.id, 1, p.nome, p.descricao, p.pontos, p.produto_id, p.ativo, p.atualizado_em FROM clube_premio p ORDER BY p.id;

CREATE FUNCTION clube_premio_vigente(p_premio integer) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM clube_premio_versao v WHERE v.premio_id = p_premio ORDER BY v.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION clube_premio_vigente(integer) FROM PUBLIC;

-- Cada gravação do prêmio vira versão (com o autor obrigatório), sob a trava das regras do Clube: a mesma que o "Pagar"
-- pega compartilhada antes de reler os preços. Uma troca de preço no meio de um "Pagar" espera o pedido terminar.
CREATE FUNCTION clube_premio_versionar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.nome, NEW.descricao, NEW.pontos, NEW.produto_id, NEW.ativo) IS NOT DISTINCT FROM (OLD.nome, OLD.descricao, OLD.pontos, OLD.produto_id, OLD.ativo) THEN
    RETURN NULL;
  END IF;
  IF NEW.atualizado_por IS NULL THEN
    RAISE EXCEPTION 'Prêmio do Clube sem quem gravou: não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_regras'));
  INSERT INTO clube_premio_versao (premio_id, numero, nome, descricao, pontos, produto_id, ativo, por)
  VALUES (NEW.id, coalesce((SELECT max(v.numero) FROM clube_premio_versao v WHERE v.premio_id = NEW.id), 0) + 1,
    NEW.nome, NEW.descricao, NEW.pontos, NEW.produto_id, NEW.ativo, NEW.atualizado_por);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_premio_versionar() FROM PUBLIC;
CREATE TRIGGER clube_premio_versionar AFTER INSERT OR UPDATE ON clube_premio FOR EACH ROW EXECUTE FUNCTION clube_premio_versionar();
CREATE TRIGGER clube_premio_sem_apagar BEFORE DELETE ON clube_premio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();

-- 3. Presentes: nesta parte só em pontos (os outros benefícios do cadastro de 2018 não ligam). Os que já existiam ficam
--    como estão (desligados); toda gravação nova é conferida.
ALTER TABLE clube_presente ADD CONSTRAINT clube_presente_so_pontos CHECK (NOT ligado OR beneficio = 'pontos') NOT VALID;

-- 4. O extrato ganha a troca, a troca desfeita e o presente.
--    - resgate: os pontos de um pedido online com prêmio, no "Pagar" (negativo; não é de um lote: os lotes que vencem
--      primeiro cobrem, em ordem);
--    - resgate_desfeito: o pedido com prêmio que não foi feito (positivo; o mesmo número);
--    - presente: um lote de pontos de presente (positivo), com a validade em dias do presente.
ALTER TABLE clube_ponto_movimento ADD COLUMN presente text CHECK (presente IN ('boas_vindas', 'aniversario', 'sentimos_falta'));
ALTER TABLE clube_ponto_movimento ADD COLUMN presente_ref text CHECK (presente_ref ~ '^(conta|[0-9]{4}|pedido:[0-9]{1,10}|membro:[0-9]{1,10})$');
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_tipo_check;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_tipo_check
  CHECK (tipo IN ('ganho', 'estorno', 'vencimento', 'conta_apagada', 'resgate', 'resgate_desfeito', 'presente'));
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_forma;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_forma CHECK (CASE tipo
  WHEN 'ganho' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NOT NULL AND expira_em IS NOT NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'estorno' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'vencimento' THEN pontos < 0 AND loja_pedido_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'conta_apagada' THEN loja_pedido_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate_desfeito' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  ELSE pontos > 0 AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NOT NULL AND presente IS NOT NULL AND presente_ref IS NOT NULL END);
-- Idempotência: uma troca e uma troca desfeita por pedido; um presente de cada tipo por referência (boas-vindas: uma vez
-- por conta; aniversário: uma vez por ano; sentimos sua falta: uma vez por "último pedido").
CREATE UNIQUE INDEX clube_ponto_um_resgate ON clube_ponto_movimento (loja_pedido_id) WHERE tipo = 'resgate';
CREATE UNIQUE INDEX clube_ponto_um_resgate_desfeito ON clube_ponto_movimento (loja_pedido_id) WHERE tipo = 'resgate_desfeito';
CREATE UNIQUE INDEX clube_ponto_um_presente ON clube_ponto_movimento (conta_id, presente, presente_ref) WHERE tipo = 'presente';
CREATE UNIQUE INDEX clube_ponto_uma_boas_vindas ON clube_ponto_movimento (conta_id) WHERE tipo = 'presente' AND presente = 'boas_vindas';
-- Um lote pode vencer mais de uma vez: a troca desfeita depois do vencimento devolve pontos a um lote que já venceu, e eles
-- vencem em seguida. Cada vencimento continua conferido pelo banco (exatamente o que sobra, com a conta travada).
DROP INDEX clube_ponto_um_vencimento;
CREATE INDEX clube_ponto_vencimento_do_lote ON clube_ponto_movimento (lote_id) WHERE tipo = 'vencimento';
DROP INDEX clube_ponto_a_vencer;
CREATE INDEX clube_ponto_a_vencer ON clube_ponto_movimento (expira_em) WHERE tipo IN ('ganho', 'presente');

-- 5. Os lotes da conta: os ganhos e os presentes, na ordem de uso (os que vencem primeiro vão primeiro). A troca (e a troca
--    desfeita) não é de um lote: os usos saem dos lotes em ordem. O resto é o da 0094.
CREATE OR REPLACE FUNCTION clube_pontos_lotes(p_conta integer) RETURNS TABLE (lote_id bigint, pontos integer, em timestamptz, expira_em timestamptz, restante integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  usos bigint;
  l record;
  cabe bigint;
  usa bigint;
BEGIN
  SELECT coalesce(-sum(m.pontos), 0) INTO usos FROM clube_ponto_movimento m
  WHERE m.conta_id = p_conta AND m.tipo IN ('resgate', 'resgate_desfeito');
  FOR l IN
    SELECT g.id, g.pontos, g.em, g.expira_em,
      g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id), 0) AS sobra
    FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo IN ('ganho', 'presente') ORDER BY g.expira_em, g.em, g.id
  LOOP
    cabe := greatest(l.sobra, 0);
    usa := least(cabe, greatest(usos, 0));
    usos := usos - usa;
    lote_id := l.id;
    pontos := l.pontos;
    em := l.em;
    expira_em := l.expira_em;
    restante := (cabe - usa)::int;
    RETURN NEXT;
  END LOOP;
END $$;

-- 6. O vencimento da conta: cada lote vencido com o que sobra dele (agora também os presentes, e de novo se uma troca
--    desfeita devolveu pontos a um lote que já venceu). Idempotente pela trava da conta e pelo valor exato conferido.
CREATE OR REPLACE FUNCTION clube_pontos_vencer(p_conta integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l record;
  total integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN 0;
  END IF;
  FOR l IN SELECT x.lote_id, x.restante FROM clube_pontos_lotes(p_conta) x WHERE x.expira_em <= clock_timestamp() AND x.restante > 0 ORDER BY x.expira_em, x.em, x.lote_id LOOP
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, lote_id, por)
    VALUES (p_conta, 'vencimento', -l.restante, l.lote_id, (SELECT t.id FROM loja_autor_tecnico() t));
    total := total + l.restante;
  END LOOP;
  RETURN total;
END $$;

-- 7. A conferência de cada movimento (a da 0094, mais a troca, a troca desfeita e o presente).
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
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.tipo = 'ganho' AND x.conta_id = NEW.conta_id;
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
       OR EXISTS (SELECT 1 FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0)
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
      -- No primeiro pedido online pago da conta desde que entrou no Clube.
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      IF NEW.presente_ref <> 'conta' OR o.id IS NULL OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em
         OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                        WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                    WHERE x.conta_id = NEW.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em) THEN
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

-- 8. Os itens de prêmio do pedido online: cada um é um item comum do pedido (o produto do prêmio, 1 unidade, sem escolha,
--    no preço do cardápio do delivery), gravado no "Pagar" antes do pedido online, com a versão do prêmio que vale agora
--    e os pontos dela. Só de inserção.
CREATE TABLE clube_resgate_item (
  pedido_item_id   integer PRIMARY KEY REFERENCES pedido_item (id),
  pedido_id        integer NOT NULL REFERENCES pedido (id),
  premio_id        integer NOT NULL REFERENCES clube_premio (id),
  premio_versao_id integer NOT NULL REFERENCES clube_premio_versao (id),
  pontos           integer NOT NULL CHECK (pontos BETWEEN 1 AND 100000),
  -- O preço do item no cardápio do delivery (o que os pontos cobrem), em centavos.
  valor_centavos   integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  em               timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clube_resgate_item_pedido ON clube_resgate_item (pedido_id);
CREATE TRIGGER clube_resgate_item_so_insercao BEFORE UPDATE OR DELETE ON clube_resgate_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_resgate_item_sem_truncate BEFORE TRUNCATE ON clube_resgate_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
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
REVOKE ALL ON FUNCTION clube_resgate_item_confere() FROM PUBLIC;
CREATE TRIGGER clube_resgate_item_confere BEFORE INSERT ON clube_resgate_item FOR EACH ROW EXECUTE FUNCTION clube_resgate_item_confere();

-- 9. O pedido online grava a troca: os pontos e o valor (no cardápio) dos itens de prêmio. O subtotal é só dos itens pagos
--    (o "vale o maior", o mínimo, o frete grátis e os pontos ganhos contam só eles); total = subtotal + taxa - desconto,
--    como sempre. A soma dos itens do pedido é o subtotal mais o valor da troca.
ALTER TABLE loja_pedido ADD COLUMN resgate_pontos integer NOT NULL DEFAULT 0 CHECK (resgate_pontos >= 0);
ALTER TABLE loja_pedido ADD COLUMN resgate_centavos integer NOT NULL DEFAULT 0 CHECK (resgate_centavos >= 0);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_resgate CHECK ((resgate_pontos > 0) = (resgate_centavos > 0));

CREATE FUNCTION loja_pedido_confere_resgate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
REVOKE ALL ON FUNCTION loja_pedido_confere_resgate() FROM PUBLIC;
CREATE TRIGGER loja_pedido_confere_resgate BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_confere_resgate();

-- Os pontos saem na mesma transação do pedido online (antes, o vencimento devido da conta). O banco confere o saldo.
CREATE FUNCTION loja_pedido_resgata_pontos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.resgate_pontos = 0 THEN
    RETURN NULL;
  END IF;
  PERFORM clube_pontos_vencer(NEW.conta_id);
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por)
  VALUES (NEW.conta_id, 'resgate', -NEW.resgate_pontos, NEW.id, (SELECT t.id FROM loja_autor_tecnico() t));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_resgata_pontos() FROM PUBLIC;
CREATE TRIGGER loja_pedido_resgata_pontos AFTER INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_resgata_pontos();

-- 10. O pedido com prêmio que não foi feito devolve os pontos: a cobrança sai de "criando" ou "aguardando" para vencida,
--     falhou, incerta ou a devolver (nada foi para a cozinha). A cobrança paga que depois é devolvida ("pago" -> a devolver)
--     não devolve (H17). Conta apagada no meio: nada (os pontos já foram zerados).
CREATE FUNCTION loja_pagamento_desfaz_resgate() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  SELECT x.conta_id, x.pontos INTO r FROM clube_ponto_movimento x WHERE x.loja_pedido_id = NEW.loja_pedido_id AND x.tipo = 'resgate';
  IF r.conta_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id WHERE x.id = NEW.loja_pedido_id AND y.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || r.conta_id));
  IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = r.conta_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por)
  VALUES (r.conta_id, 'resgate_desfeito', -r.pontos, NEW.loja_pedido_id, (SELECT t.id FROM loja_autor_tecnico() t))
  ON CONFLICT (loja_pedido_id) WHERE tipo = 'resgate_desfeito' DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_desfaz_resgate() FROM PUBLIC;
CREATE TRIGGER loja_pagamento_desfaz_resgate AFTER UPDATE OF estado ON loja_pagamento FOR EACH ROW
  WHEN (OLD.estado IN ('criando', 'aguardando') AND NEW.estado IN ('expirado', 'falhou', 'incerto', 'estorno_pendente'))
  EXECUTE FUNCTION loja_pagamento_desfaz_resgate();

-- 11. O presente de boas-vindas: no fim da transação da confirmação do pagamento (como o ganho, 0094), no primeiro pedido
--     online pago da conta desde que ela entrou no Clube, com o presente ligado. Uma vez por conta. Um presente que não
--     confere nunca derruba a confirmação do pagamento (só não entra, com um aviso no registro do banco).
CREATE FUNCTION loja_pagamento_presente_boas_vindas() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
  IF o.conta_id IS NULL THEN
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
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.conta_id = o.conta_id AND x.tipo = 'presente' AND x.presente = 'boas_vindas')
     OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                WHERE x.conta_id = o.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em) THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
    VALUES (o.conta_id, 'presente', cfg.valor, o.id, 'infinity', 'boas_vindas', 'conta', (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de boas-vindas do Clube não entrou (pedido online %).', o.id;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_presente_boas_vindas() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER loja_pagamento_presente_boas_vindas AFTER UPDATE OF estado ON loja_pagamento DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.estado = 'pago' AND OLD.estado <> 'pago') EXECUTE FUNCTION loja_pagamento_presente_boas_vindas();

-- 12. Os presentes de aniversário (no mês, uma vez por ano) e "sentimos sua falta" (os dias sem pedido, uma vez por último
--     pedido): o worker, de hora em hora. Devolve quantos presentes entraram. No máximo p_limite contas por volta (a conta
--     que recebe sai da lista; as outras ficam para a próxima volta). Cada uma com a trava da conta.
CREATE FUNCTION clube_presentes_dar(p_limite integer) RETURNS integer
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

-- 13. O desconto do Clube (0091) sobre os itens que participam, agora SEM os itens de prêmio (o prêmio não entra no "vale o
--     maior"; os pontos já cobrem o item inteiro). O resto é o da 0091.
CREATE OR REPLACE FUNCTION loja_pedido_confere_desconto_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_base bigint;
  v_momento timestamp;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'clube' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL THEN
    RAISE EXCEPTION 'Desconto do Clube sem membro ativo: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v FROM clube_regras_versao x WHERE x.id = NEW.clube_versao_id;
  IF v.id IS DISTINCT FROM clube_versao_vigente() OR NOT v.ligado OR v.desconto_pb <= 0 THEN
    RAISE EXCEPTION 'Desconto do Clube com regra que não vale agora: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT now() AT TIME ZONE u.fuso_horario INTO v_momento
  FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = NEW.pedido_id;
  IF v_momento IS NULL OR clube_horario_vale(v.horarios, v_momento) IS NOT TRUE THEN
    RAISE EXCEPTION 'Desconto do Clube fora do horário do desconto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(i.total_centavos), 0) INTO v_base
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id JOIN categoria c ON c.id = p.categoria_id
  WHERE r.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND c.ativo AND (v.todas_as_categorias OR c.id = ANY(v.categorias))
    AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id);
  v_base := least(v_base, NEW.subtotal_centavos::bigint);
  IF NEW.desconto_centavos > (v_base * v.desconto_pb) / 10000
     OR (v.teto_desconto_centavos IS NOT NULL AND NEW.desconto_centavos > v.teto_desconto_centavos) THEN
    RAISE EXCEPTION 'Desconto do Clube acima do percentual ou do teto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 14. A ida do pedido online para a cozinha (0078), com a troca: a soma dos itens vivos é o subtotal mais o valor da troca;
--     a troca é exatamente os itens de prêmio vivos (no preço gravado); os pontos saíram e não foram devolvidos; e nenhum
--     item de prêmio está no desconto do convênio. O resto é o da 0078.
CREATE OR REPLACE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.subtotal_centavos, x.taxa_entrega_centavos, x.desconto_centavos, x.total_centavos, x.fatura_centavos, x.resgate_pontos, x.resgate_centavos INTO o
    FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT y.id, y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) THEN
    -- A cobrança online paga E o Pago online gravado (o do provedor, sem estorno), do valor pago.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id
                     WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago' AND lp.id_pagamento IS NOT NULL AND p.valor_centavos = lp.valor_pago_centavos
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
      RAISE EXCEPTION 'Pedido online só vai para a cozinha com o pagamento online confirmado pelo provedor.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060 (revisão, achado 3): a cobrança paga é exatamente o total do pedido menos a parte da empresa.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago'
                     AND lp.valor_centavos = o.total_centavos - o.fatura_centavos AND lp.valor_pago_centavos = lp.valor_centavos) THEN
      RAISE EXCEPTION 'A cobrança online não é o total do pedido menos a fatura da empresa: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
            AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                          AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
      RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060: o resto zero (confirmado sem provedor) só com cada item no preço do cardápio do delivery.
    IF EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                 WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND NOT loja_item_no_preco_do_cardapio(i.id)) THEN
      RAISE EXCEPTION 'O preço de um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Nos dois caminhos: o pedido online soma os itens (nada vai para a cozinha fora da conta). Com prêmio do Clube (0095):
  -- os itens vivos somam o subtotal mais a troca, a troca é exatamente os itens de prêmio vivos.
  IF o.subtotal_centavos::bigint + o.resgate_centavos IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                                             WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL)
     OR o.total_centavos IS DISTINCT FROM o.subtotal_centavos + o.taxa_entrega_centavos - o.desconto_centavos
     OR o.resgate_centavos::bigint IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id
                                                    WHERE ri.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND i.total_centavos = ri.valor_centavos)
     OR o.resgate_pontos::bigint IS DISTINCT FROM (SELECT coalesce(sum(ri.pontos), 0) FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'O total do pedido online não é a soma dos itens: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- A troca (0095): os pontos saíram no "Pagar" e não foram devolvidos; nenhum item de prêmio no desconto do convênio.
  IF o.resgate_pontos > 0 AND (NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate' AND m.pontos = -o.resgate_pontos)
                               OR EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate_desfeito')
                               OR EXISTS (SELECT 1 FROM pedido_desconto d CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.itens) = 'array' THEN d.itens ELSE '[]' END) e
                                          JOIN clube_resgate_item ri ON ri.pedido_item_id::text = e ->> 'itemId'
                                          WHERE d.pedido_id = NEW.pedido_id)) THEN
    RAISE EXCEPTION 'A troca por prêmio do Clube não confere: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- Com a fatura da empresa: ela continua conferindo com os itens do pedido.
  IF o.fatura_centavos > 0 AND NOT loja_fatura_confere_no_envio(NEW.pedido_id) THEN
    RAISE EXCEPTION 'A fatura da empresa não confere mais com os itens do pedido: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- E a baixa da rodada (RC-01): todo item com o consumo gravado, e o movimento de estoque quando a ficha baixa algo.
  IF EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.removido_em IS NULL
               AND NOT EXISTS (SELECT 1 FROM pedido_item_consumo c WHERE c.pedido_item_id = i.id))
     OR (r.movimento_id IS NULL AND EXISTS (SELECT 1 FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
                                             WHERE i.rodada_id = r.id AND c.sem_baixa IS NULL AND c.quantidade > 0)) THEN
    RAISE EXCEPTION 'Pedido online só vai para a cozinha com a baixa do estoque da rodada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- 15. Permissões das tabelas novas para a gestão e o worker estão em packages/banco/src/papeis-regras.ts (aplicadas a cada
--     implantação); as da loja, em TABELAS_DA_LOJA do mesmo arquivo.
