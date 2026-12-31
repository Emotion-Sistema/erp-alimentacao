-- 0239: a conciliação do extrato (E30 PR 14; RC-15; decisão 0079, adendo do PR 14; H8 e H21 do plano). Só adiciona.
--
-- Conciliar é dizer "esta linha do extrato é aquilo do sistema". Os pares possíveis:
--   - `baixa`: uma saída da conta (a linha) e um ou mais pagamentos de contas a pagar (PR 4) que saíram DESTA conta;
--   - `recebivel`: uma entrada e um ou mais valores a receber do cartão e do vale (PR 11; o repasse que junta várias vendas é N
--     para 1, hipótese D129);
--   - `deposito_cofre`: uma entrada que é o dinheiro do cofre da loja depositado no banco (H10; o sistema ainda não registra o
--     depósito antes do extrato, então a própria conciliação é o registro, hipótese D130);
--   - `transferencia`: a saída de uma conta e a entrada em outra conta da loja (o repasse do Mercado Pago para o banco, uma
--     transferência entre os bancos), as duas linhas de extrato, hipótese D131;
--   - `aporte_socio`: uma entrada e o aporte de um sócio (0220) que entrou NESTA conta (revisão do PR 802; só os sócios e o
--     programador conciliam e veem, como o movimento dos sócios, resposta R6).
-- O extrato e o sistema têm sempre o MESMO sinal (revisão do PR 802, B1): a saída com o pagamento, a entrada com o valor a
-- receber (a devolução, um valor a receber negativo, com a saída), o aporte e o depósito do cofre. O depósito do cofre pede
-- observação (D130 ajustada).
-- A pessoa confirma cada par (a sugestão é da gestão, H8; nada se concilia sozinho). Desfazer é um registro novo, com motivo:
-- nada se apaga (H21, RC-17).
--
-- O banco confere: a linha é uma que vale (`fin_extrato_linha_valida`: a importação dela não foi estornada), da loja; a
-- conciliação aponta para o ID da linha (não para a chave, que pode voltar noutra geração); uma linha, um pagamento ou um valor a
-- receber não está em duas conciliações em vigor (sob a trava do extrato da loja, e a "geração" na chave única, como na 0232);
-- o pagamento é desta conta e não está estornado; os valores e a diferença são os de verdade; a diferença pede uma observação;
-- tudo junto, na mesma transação; só READ COMMITTED. E muda duas regras de antes: o estorno de uma importação com linha conciliada
-- em vigor é recusado (desfaça a conciliação antes), sob a mesma trava; e o estorno de um pagamento conciliado também (com a conta
-- a pagar travada, como o próprio estorno).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- a conciliação

CREATE TABLE fin_conciliacao (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id              integer NOT NULL REFERENCES unidade (id),
  tipo                    text NOT NULL CHECK (tipo IN ('baixa', 'recebivel', 'deposito_cofre', 'transferencia', 'aporte_socio')),
  -- Quantos pagamentos ou valores a receber entram nela (o banco confere a cada comando e no fim).
  itens                   integer NOT NULL CHECK (itens BETWEEN 0 AND 500),
  -- O valor da linha do extrato (negativo = saída) e o que o sistema diz para ela, no mesmo sinal: o pagamento, com o sinal de
  -- saída (o total pago: principal + juros + multa - desconto); o valor a receber, o líquido previsto (sem taxa cadastrada, o
  -- bruto); o depósito do cofre, a própria linha; a transferência, a outra linha com o sinal trocado.
  valor_extrato_centavos  bigint NOT NULL CHECK (valor_extrato_centavos <> 0 AND abs(valor_extrato_centavos) <= 100000000000),
  valor_sistema_centavos  bigint NOT NULL CHECK (abs(valor_sistema_centavos) <= 100000000000000),
  diferenca_centavos      bigint GENERATED ALWAYS AS (valor_extrato_centavos - valor_sistema_centavos) STORED,
  -- Por que os valores são diferentes (a tarifa, a taxa que mudou...): obrigatória com diferença.
  observacao              text CHECK (length(btrim(observacao)) BETWEEN 3 AND 300 AND observacao !~ '[[:cntrl:]]'),
  -- 'uma': a pessoa confirmou este par; 'exatos': entrou no "confirmar os exatos" (valor e dia iguais).
  origem                  text NOT NULL CHECK (origem IN ('uma', 'exatos')),
  por                     integer NOT NULL REFERENCES usuario (id),
  em                      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conciliacao_itens CHECK ((tipo IN ('baixa', 'recebivel', 'aporte_socio')) = (itens >= 1)),
  -- O mesmo sinal: a saída da conta só casa com o que saiu; a entrada, com o que entrou (revisão do PR 802, B1).
  CONSTRAINT fin_conciliacao_mesmo_sinal CHECK (sign(valor_extrato_centavos) = sign(valor_sistema_centavos)),
  -- O depósito do cofre não tem nada do sistema para comparar: a pessoa diz o que foi (revisão do PR 802, D130).
  CONSTRAINT fin_conciliacao_deposito_explica CHECK (tipo <> 'deposito_cofre' OR observacao IS NOT NULL),
  CONSTRAINT fin_conciliacao_explica CHECK (diferenca_centavos = 0 OR observacao IS NOT NULL),
  CONSTRAINT fin_conciliacao_sem_diferenca CHECK (tipo IN ('baixa', 'recebivel') OR diferenca_centavos = 0),
  CONSTRAINT fin_conciliacao_exatos CHECK (origem <> 'exatos' OR diferenca_centavos = 0)
);
CREATE INDEX fin_conciliacao_unidade ON fin_conciliacao (unidade_id, id);
CREATE TRIGGER fin_conciliacao_imutavel BEFORE UPDATE OR DELETE ON fin_conciliacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conciliacao_sem_truncate BEFORE TRUNCATE ON fin_conciliacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- As linhas do extrato da conciliação, pelo ID (não pela chave): a do par ('extrato') e, na transferência, a da outra conta
-- ('par'). A geração (como na 0232): quantas vezes a linha já esteve numa conciliação, todas desfeitas; a chave única não depende
-- de outra tabela.
CREATE TABLE fin_conciliacao_linha (
  conciliacao_id  bigint NOT NULL REFERENCES fin_conciliacao (id),
  linha_id        bigint NOT NULL REFERENCES fin_extrato_linha (id),
  papel           text NOT NULL CHECK (papel IN ('extrato', 'par')),
  geracao         integer NOT NULL DEFAULT 0 CHECK (geracao >= 0),
  PRIMARY KEY (conciliacao_id, linha_id),
  CONSTRAINT fin_conciliacao_linha_uma UNIQUE (linha_id, geracao),
  CONSTRAINT fin_conciliacao_linha_papel UNIQUE (conciliacao_id, papel)
);
CREATE TRIGGER fin_conciliacao_linha_imutavel BEFORE UPDATE OR DELETE ON fin_conciliacao_linha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conciliacao_linha_sem_truncate BEFORE TRUNCATE ON fin_conciliacao_linha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Os pagamentos (baixas), os valores a receber ou os aportes dos sócios da conciliação. O valor (no sinal do extrato), a versão do previsto usada e a
-- geração são do banco.
CREATE TABLE fin_conciliacao_item (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conciliacao_id   bigint NOT NULL REFERENCES fin_conciliacao (id),
  baixa_id         bigint REFERENCES fin_conta_pagar_baixa (id),
  recebivel_id     bigint REFERENCES fin_recebivel (id),
  socio_movimento_id integer REFERENCES fin_socio_movimento (id),
  previsto_versao  integer,
  valor_centavos   bigint NOT NULL DEFAULT 0 CHECK (abs(valor_centavos) <= 100000000000),
  geracao          integer NOT NULL DEFAULT 0 CHECK (geracao >= 0),
  FOREIGN KEY (recebivel_id, previsto_versao) REFERENCES fin_recebivel_previsto (recebivel_id, versao),
  CONSTRAINT fin_conciliacao_item_um CHECK (num_nonnulls(baixa_id, recebivel_id, socio_movimento_id) = 1),
  CONSTRAINT fin_conciliacao_item_previsto CHECK ((recebivel_id IS NULL) = (previsto_versao IS NULL)),
  CONSTRAINT fin_conciliacao_item_baixa_uma UNIQUE (baixa_id, geracao),
  CONSTRAINT fin_conciliacao_item_recebivel_uma UNIQUE (recebivel_id, geracao),
  CONSTRAINT fin_conciliacao_item_aporte_uma UNIQUE (socio_movimento_id, geracao)
);
CREATE INDEX fin_conciliacao_item_conciliacao ON fin_conciliacao_item (conciliacao_id);
CREATE TRIGGER fin_conciliacao_item_imutavel BEFORE UPDATE OR DELETE ON fin_conciliacao_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conciliacao_item_sem_truncate BEFORE TRUNCATE ON fin_conciliacao_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Desfazer: um registro novo, uma vez por conciliação, com motivo, quem e quando. A conciliação continua gravada (RC-17), mas
-- deixa de valer: a linha e os itens ficam livres para outra (na geração seguinte).
CREATE TABLE fin_conciliacao_desfeita (
  conciliacao_id  bigint PRIMARY KEY REFERENCES fin_conciliacao (id),
  motivo          text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_conciliacao_desfeita_imutavel BEFORE UPDATE OR DELETE ON fin_conciliacao_desfeita FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conciliacao_desfeita_sem_truncate BEFORE TRUNCATE ON fin_conciliacao_desfeita FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- As conciliações que valem (não desfeitas). A tela, o fluxo de caixa (PR 17) e a conferência do totem (PR 16) leem daqui.
CREATE VIEW fin_conciliacao_vigente AS
  SELECT c.* FROM fin_conciliacao c WHERE NOT EXISTS (SELECT 1 FROM fin_conciliacao_desfeita d WHERE d.conciliacao_id = c.id);

-- ---------------------------------------------------------------- regras no banco

-- A conciliação: só READ COMMITTED (depois da trava, cada conferência vê o que já entrou); a MESMA trava da importação e do
-- estorno do extrato da loja (0232): conciliar, desfazer, importar e estornar entram um depois do outro. A hora é a de depois da
-- trava.
CREATE FUNCTION fin_conciliacao_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conciliação só se grava em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || NEW.unidade_id));
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conciliacao_regra BEFORE INSERT ON fin_conciliacao FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_regra();

-- A linha: só junto da conciliação (na mesma transação, com a trava já pega); uma linha que vale (a importação não foi estornada),
-- de uma conta da loja; o 'par' só na transferência; nenhuma outra conciliação em vigor com ela. A geração é a seguinte.
CREATE FUNCTION fin_conciliacao_linha_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.fin_conciliacao;
  loja integer;
BEGIN
  SELECT * INTO c FROM public.fin_conciliacao WHERE id = NEW.conciliacao_id AND xmin = pg_current_xact_id()::xid;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'As linhas da conciliação entram junto dela.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.papel = 'par' AND c.tipo <> 'transferencia' THEN
    RAISE EXCEPTION 'Só a transferência tem a linha de outra conta.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT k.unidade_id INTO loja FROM public.fin_extrato_linha_valida l JOIN public.fin_conta k ON k.id = l.conta_id WHERE l.id = NEW.linha_id;
  IF loja IS NULL OR loja <> c.unidade_id THEN
    RAISE EXCEPTION 'Linha do extrato não encontrada (ou a importação dela foi estornada).' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fin_conciliacao_linha x WHERE x.linha_id = NEW.linha_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = x.conciliacao_id)) THEN
    RAISE EXCEPTION 'A linha do extrato já está conciliada: desfaça a conciliação dela antes.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.geracao := (SELECT count(*) FROM public.fin_conciliacao_linha x WHERE x.linha_id = NEW.linha_id);
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conciliacao_linha_regra BEFORE INSERT ON fin_conciliacao_linha FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_linha_regra();

-- O item: só junto da conciliação, do tipo dela, da loja; o pagamento não estornado (com a conta a pagar travada: o estorno do
-- pagamento ao mesmo tempo entra antes ou depois, nunca no meio) e o valor dele (o total pago, com o sinal de saída); o valor a
-- receber com o previsto que vale agora (o líquido; sem taxa cadastrada, o bruto). Nenhuma outra conciliação em vigor com ele.
CREATE FUNCTION fin_conciliacao_item_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.fin_conciliacao;
  b record;
  r public.fin_recebivel;
  p public.fin_recebivel_previsto;
  m public.fin_socio_movimento;
BEGIN
  SELECT * INTO c FROM public.fin_conciliacao WHERE id = NEW.conciliacao_id AND xmin = pg_current_xact_id()::xid;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'Os itens da conciliação entram junto dela.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.baixa_id IS NOT NULL THEN
    IF c.tipo <> 'baixa' THEN
      RAISE EXCEPTION 'O pagamento só entra numa conciliação de pagamento.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.id, x.conta_id, x.principal_centavos + x.juros_centavos + x.multa_centavos - x.desconto_centavos AS total, k.unidade_id INTO b
    FROM public.fin_conta_pagar_baixa x JOIN public.fin_conta_pagar k ON k.id = x.conta_id WHERE x.id = NEW.baixa_id;
    IF b.id IS NULL OR b.unidade_id <> c.unidade_id THEN
      RAISE EXCEPTION 'Pagamento não encontrado.' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM 1 FROM public.fin_conta_pagar WHERE id = b.conta_id FOR SHARE;
    IF EXISTS (SELECT 1 FROM public.fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = NEW.baixa_id) THEN
      RAISE EXCEPTION 'O pagamento foi estornado: não se concilia.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fin_conciliacao_item x WHERE x.baixa_id = NEW.baixa_id
               AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = x.conciliacao_id)) THEN
      RAISE EXCEPTION 'O pagamento já está conciliado: desfaça a conciliação dele antes.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.previsto_versao := NULL;
    NEW.valor_centavos := -b.total;
    NEW.geracao := (SELECT count(*) FROM public.fin_conciliacao_item x WHERE x.baixa_id = NEW.baixa_id);
  ELSIF NEW.recebivel_id IS NOT NULL THEN
    IF c.tipo <> 'recebivel' THEN
      RAISE EXCEPTION 'O valor a receber só entra numa conciliação de valores a receber.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO r FROM public.fin_recebivel WHERE id = NEW.recebivel_id;
    IF r.id IS NULL OR r.unidade_id <> c.unidade_id THEN
      RAISE EXCEPTION 'Valor a receber não encontrado.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fin_conciliacao_item x WHERE x.recebivel_id = NEW.recebivel_id
               AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = x.conciliacao_id)) THEN
      RAISE EXCEPTION 'O valor a receber já está conciliado: desfaça a conciliação dele antes.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO p FROM public.fin_recebivel_previsto WHERE recebivel_id = NEW.recebivel_id ORDER BY versao DESC LIMIT 1;
    NEW.previsto_versao := p.versao;
    NEW.valor_centavos := coalesce(p.liquido_centavos, r.bruto_centavos);
    NEW.geracao := (SELECT count(*) FROM public.fin_conciliacao_item x WHERE x.recebivel_id = NEW.recebivel_id);
  ELSE
    -- O aporte do sócio: só os sócios e o programador (a mesma lista de quem vê o movimento dos sócios, 0220); o aporte da loja,
    -- que entrou numa conta do financeiro, não estornado (o estorno dele pega a mesma trava do extrato da loja).
    IF c.tipo <> 'aporte_socio' THEN
      RAISE EXCEPTION 'O aporte do sócio só entra numa conciliação de aporte.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT public.fin_pode_ver_socios(c.por, c.unidade_id) THEN
      RAISE EXCEPTION 'Só os sócios conciliam o aporte do sócio.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO m FROM public.fin_socio_movimento WHERE id = NEW.socio_movimento_id;
    IF m.id IS NULL OR m.unidade_id <> c.unidade_id OR m.tipo <> 'aporte' OR m.conta_financeira_id IS NULL THEN
      RAISE EXCEPTION 'Aporte do sócio não encontrado (só o aporte que entrou numa conta do financeiro).' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fin_socio_movimento_estorno e WHERE e.movimento_id = NEW.socio_movimento_id) THEN
      RAISE EXCEPTION 'O aporte foi estornado: não se concilia.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fin_conciliacao_item x WHERE x.socio_movimento_id = NEW.socio_movimento_id
               AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = x.conciliacao_id)) THEN
      RAISE EXCEPTION 'O aporte já está conciliado: desfaça a conciliação dele antes.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.previsto_versao := NULL;
    NEW.valor_centavos := m.valor_centavos;
    NEW.geracao := (SELECT count(*) FROM public.fin_conciliacao_item x WHERE x.socio_movimento_id = NEW.socio_movimento_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conciliacao_item_regra BEFORE INSERT ON fin_conciliacao_item FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_item_regra();

-- A cada comando que grava itens: nunca mais itens do que a conciliação diz (quem antecipa a conferência do fim com SET
-- CONSTRAINTS ALL IMMEDIATE não acrescenta item depois).
CREATE FUNCTION fin_conciliacao_item_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (SELECT DISTINCT conciliacao_id FROM novos) x JOIN public.fin_conciliacao c ON c.id = x.conciliacao_id
    WHERE (SELECT count(*) FROM public.fin_conciliacao_item i WHERE i.conciliacao_id = c.id) > c.itens) THEN
    RAISE EXCEPTION 'Os itens não batem com a conciliação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER fin_conciliacao_item_soma AFTER INSERT ON fin_conciliacao_item REFERENCING NEW TABLE AS novos
  FOR EACH STATEMENT EXECUTE FUNCTION fin_conciliacao_item_soma();

-- No fim da transação: a conciliação está inteira e os valores são os de verdade. Uma linha 'extrato' (e, na transferência, a
-- 'par', de outra conta da loja); os itens que ela diz; o pagamento saiu da conta da linha; o depósito do cofre é uma entrada; o
-- valor do extrato é o da linha e o do sistema, o dos itens (ou o da linha 'par' com o sinal trocado).
CREATE FUNCTION fin_conciliacao_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l public.fin_extrato_linha;
  p public.fin_extrato_linha;
  n_itens integer;
  soma bigint;
  sistema bigint;
BEGIN
  SELECT x.* INTO l FROM public.fin_conciliacao_linha cl JOIN public.fin_extrato_linha x ON x.id = cl.linha_id
  WHERE cl.conciliacao_id = NEW.id AND cl.papel = 'extrato';
  SELECT x.* INTO p FROM public.fin_conciliacao_linha cl JOIN public.fin_extrato_linha x ON x.id = cl.linha_id
  WHERE cl.conciliacao_id = NEW.id AND cl.papel = 'par';
  IF l.id IS NULL OR (NEW.tipo = 'transferencia') <> (p.id IS NOT NULL) THEN
    RAISE EXCEPTION 'A conciliação não tem as linhas do extrato que o tipo pede.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*), coalesce(sum(valor_centavos), 0) INTO n_itens, soma FROM public.fin_conciliacao_item WHERE conciliacao_id = NEW.id;
  IF n_itens <> NEW.itens THEN
    RAISE EXCEPTION 'Os itens não batem com a conciliação.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'baixa' AND EXISTS (SELECT 1 FROM public.fin_conciliacao_item i JOIN public.fin_conta_pagar_baixa b ON b.id = i.baixa_id
                                    WHERE i.conciliacao_id = NEW.id AND b.conta_financeira_id <> l.conta_id) THEN
    RAISE EXCEPTION 'O pagamento saiu de outra conta: concilie com o extrato da conta de onde ele saiu.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'aporte_socio' AND EXISTS (SELECT 1 FROM public.fin_conciliacao_item i JOIN public.fin_socio_movimento m ON m.id = i.socio_movimento_id
                                           WHERE i.conciliacao_id = NEW.id AND m.conta_financeira_id <> l.conta_id) THEN
    RAISE EXCEPTION 'O aporte entrou em outra conta: concilie com o extrato da conta onde ele entrou.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'deposito_cofre' AND l.valor_centavos < 0 THEN
    RAISE EXCEPTION 'O depósito do cofre é uma entrada na conta.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'transferencia' AND p.conta_id = l.conta_id THEN
    RAISE EXCEPTION 'A transferência é entre duas contas diferentes.' USING ERRCODE = 'check_violation';
  END IF;
  sistema := CASE NEW.tipo WHEN 'deposito_cofre' THEN l.valor_centavos WHEN 'transferencia' THEN -p.valor_centavos ELSE soma END;
  IF NEW.valor_extrato_centavos <> l.valor_centavos OR NEW.valor_sistema_centavos <> sistema THEN
    RAISE EXCEPTION 'Os valores não batem com a linha e os itens da conciliação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conciliacao_confere AFTER INSERT ON fin_conciliacao
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_confere();

-- Desfazer: só READ COMMITTED, sob a mesma trava (desfazer e conciliar a mesma linha ao mesmo tempo entram um depois do outro).
CREATE FUNCTION fin_conciliacao_desfeita_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  loja integer;
  tipo_dela text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conciliação só se desfaz em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT unidade_id, tipo INTO loja, tipo_dela FROM public.fin_conciliacao WHERE id = NEW.conciliacao_id;
  IF loja IS NULL THEN
    RAISE EXCEPTION 'Conciliação não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  IF tipo_dela = 'aporte_socio' AND NOT public.fin_pode_ver_socios(NEW.por, loja) THEN
    RAISE EXCEPTION 'Só os sócios desfazem a conciliação do aporte do sócio.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || loja));
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conciliacao_desfeita_regra BEFORE INSERT ON fin_conciliacao_desfeita FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_desfeita_regra();

-- ---------------------------------------------------------------- as regras de antes que mudam

-- O estorno da importação (0232): recusado enquanto alguma linha dela estiver numa conciliação em vigor (desfaça antes). A
-- conferência vem DEPOIS da trava (a mesma da conciliação): uma conciliação gravada ao mesmo tempo entra antes, e o estorno vê.
CREATE OR REPLACE FUNCTION fin_extrato_estorno_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  loja integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O extrato só é estornado em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT unidade_id INTO loja FROM public.fin_extrato_importacao WHERE id = NEW.importacao_id;
  IF loja IS NULL THEN
    RAISE EXCEPTION 'Importação não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || loja));
  IF EXISTS (SELECT 1 FROM public.fin_extrato_linha l JOIN public.fin_conciliacao_linha cl ON cl.linha_id = l.id
             WHERE l.importacao_id = NEW.importacao_id
               AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = cl.conciliacao_id)) THEN
    RAISE EXCEPTION 'A importação tem linhas conciliadas: desfaça as conciliações delas antes de estornar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- O estorno de um pagamento (0202) conciliado com o extrato: recusado (desfaça a conciliação antes). Com a conta a pagar travada
-- (como o estorno já faz): a conciliação do mesmo pagamento ao mesmo tempo entra antes ou depois, nunca no meio. Só READ
-- COMMITTED (depois da trava, a conferência vê a conciliação que acabou de entrar).
CREATE FUNCTION fin_conta_pagar_baixa_estorno_conciliada() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM public.fin_conta_pagar c JOIN public.fin_conta_pagar_baixa b ON b.conta_id = c.id WHERE b.id = NEW.baixa_id FOR UPDATE OF c;
  IF EXISTS (SELECT 1 FROM public.fin_conciliacao_item i WHERE i.baixa_id = NEW.baixa_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = i.conciliacao_id)) THEN
    RAISE EXCEPTION 'O pagamento está conciliado com o extrato: desfaça a conciliação antes de estornar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_estorno_conciliada BEFORE INSERT ON fin_conta_pagar_baixa_estorno FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_baixa_estorno_conciliada();

-- O estorno do aporte do sócio (0220) conciliado com o extrato: recusado (desfaça a conciliação antes). Sob a MESMA trava do
-- extrato da loja que a conciliação pega: um entra depois do outro e o segundo vê o primeiro (revisão do PR 802). Só READ
-- COMMITTED.
CREATE FUNCTION fin_socio_movimento_estorno_conciliado() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  loja integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O movimento dos sócios só se estorna em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT unidade_id INTO loja FROM public.fin_socio_movimento WHERE id = NEW.movimento_id;
  IF loja IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || loja));
  END IF;
  IF EXISTS (SELECT 1 FROM public.fin_conciliacao_item i WHERE i.socio_movimento_id = NEW.movimento_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_conciliacao_desfeita d WHERE d.conciliacao_id = i.conciliacao_id)) THEN
    RAISE EXCEPTION 'O aporte está conciliado com o extrato: desfaça a conciliação antes de estornar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_socio_movimento_estorno_conciliado BEFORE INSERT ON fin_socio_movimento_estorno FOR EACH ROW EXECUTE FUNCTION fin_socio_movimento_estorno_conciliado();
