-- 0197: contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079, adendo do PR 2). Só adiciona.
--
-- A conta a pagar é lançada à mão: fornecedor (o cadastro da E07, opcional), categoria do plano de contas (segundo nível),
-- descrição, mês de competência e as parcelas (vencimento e valor em centavos; a linha digitável do boleto, quando houver).
-- Nada se apaga nem muda (RC-17): mudar é gravar uma VERSÃO nova, com motivo; cancelar é um registro próprio, com motivo;
-- os anexos (foto refeita em WebP ou PDF guardado como veio) só se acrescentam. Cada envio da tela leva uma chave: o mesmo
-- envio repetido (clique duplo, reenvio atrasado) nunca grava duas vezes. Aprovar (PR 3) e pagar (PR 4) vêm depois.

-- ---------------------------------------------------------------- a conta

CREATE TABLE fin_conta_pagar (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  -- De onde veio. Hoje só o lançamento à mão; a compra recebida, a despesa fixa e o motoboy entram nos PRs 6, 7 e 8.
  origem      text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual')),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin_conta_pagar_unidade ON fin_conta_pagar (unidade_id, id);
CREATE TRIGGER fin_conta_pagar_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada versão é a conta inteira como ficou (a que vale é a maior). A 1 é o lançamento; as outras, mudanças com motivo.
CREATE TABLE fin_conta_pagar_versao (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id       integer NOT NULL REFERENCES fin_conta_pagar (id),
  versao         integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  fornecedor_id  integer REFERENCES fornecedor (id),
  categoria_id   integer NOT NULL REFERENCES fin_categoria (id),
  descricao      text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 3 AND 200 AND descricao !~ '[[:cntrl:]]'),
  -- O mês a que a despesa se refere (H2): sempre o dia 1.
  competencia    date NOT NULL CHECK (competencia >= date '2020-01-01' AND extract(day FROM competencia) = 1),
  -- A soma das parcelas (conferida no fim da transação).
  valor_centavos bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000000),
  parcelas       smallint NOT NULL CHECK (parcelas BETWEEN 1 AND 60),
  motivo         text CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  -- A chave do envio que gravou esta versão (a tela sorteia uma por envio): o mesmo envio de novo não grava outra.
  chave          text NOT NULL UNIQUE CHECK (chave ~ '^[0-9A-Za-z_-]{16,80}$'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_versao_uma UNIQUE (conta_id, versao),
  CONSTRAINT fin_conta_pagar_versao_motivo CHECK (versao = 1 OR motivo IS NOT NULL)
);
CREATE TRIGGER fin_conta_pagar_versao_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_versao_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE fin_conta_pagar_parcela (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  versao_id       bigint NOT NULL REFERENCES fin_conta_pagar_versao (id),
  numero          smallint NOT NULL CHECK (numero BETWEEN 1 AND 60),
  vencimento      date NOT NULL CHECK (vencimento >= date '2020-01-01'),
  valor_centavos  bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000000),
  -- A linha digitável do boleto, só os números: 47 (boleto de banco) ou 48 (conta de consumo e guia, começa com 8).
  linha_digitavel text CHECK (linha_digitavel ~ '^([0-9]{47}|8[0-9]{47})$'),
  CONSTRAINT fin_conta_pagar_parcela_uma UNIQUE (versao_id, numero)
);
CREATE TRIGGER fin_conta_pagar_parcela_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_parcela FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_parcela_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_parcela FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cancelar: uma vez só por conta (a chave primária), com motivo. A conta e as versões continuam.
CREATE TABLE fin_conta_pagar_cancelamento (
  conta_id  integer PRIMARY KEY REFERENCES fin_conta_pagar (id),
  motivo    text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_conta_pagar_cancelamento_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_cancelamento_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_cancelamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Anexos (H5): a foto refeita em WebP pelo servidor, ou o PDF como veio (até 5 MB, conferido pelo começo do arquivo, só
-- para baixar). Até 5 por conta; o mesmo arquivo de novo não duplica. Nada se apaga.
CREATE TABLE fin_conta_pagar_anexo (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   integer NOT NULL REFERENCES fin_conta_pagar (id),
  tipo       text NOT NULL CHECK (tipo IN ('image/webp', 'application/pdf')),
  conteudo   bytea NOT NULL CHECK (octet_length(conteudo) BETWEEN 5 AND 5242880),
  largura    smallint CHECK (largura BETWEEN 1 AND 2000),
  altura     smallint CHECK (altura BETWEEN 1 AND 2000),
  sha256     text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- O nome do arquivo como a pessoa mandou, só para mostrar e baixar (sem barra nem caractere de controle).
  nome       text CHECK (length(btrim(nome)) BETWEEN 1 AND 120 AND nome !~ '[[:cntrl:]]' AND strpos(nome, '/') = 0 AND strpos(nome, chr(92)) = 0),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_anexo_repetido UNIQUE (conta_id, sha256),
  CONSTRAINT fin_conta_pagar_anexo_medidas CHECK ((tipo = 'image/webp') = (largura IS NOT NULL AND altura IS NOT NULL)),
  CONSTRAINT fin_conta_pagar_anexo_pdf CHECK (tipo <> 'application/pdf' OR substring(conteudo FROM 1 FOR 5) = '\x255044462d'::bytea)
);
CREATE INDEX fin_conta_pagar_anexo_conta ON fin_conta_pagar_anexo (conta_id);
CREATE TRIGGER fin_conta_pagar_anexo_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_anexo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_anexo_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_anexo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- regras no banco

-- Versão nova: a conta travada (uma mudança por vez), em ordem (a 2 só depois da 1), conta não cancelada, categoria de
-- segundo nível ativa e de custo, despesa ou investimento (receita não é conta a pagar; o movimento dos sócios tem lugar
-- próprio, PR 9, e só os sócios o veem), fornecedor ativo. Só READ COMMITTED: a consulta depois da trava vê o que a outra
-- gravou.
CREATE FUNCTION fin_conta_pagar_versao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cat fin_categoria;
  anterior fin_conta_pagar_versao;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não muda mais.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.versao <> coalesce((SELECT max(versao) FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id), 0) + 1 THEN
    RAISE EXCEPTION 'Versão da conta fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  -- A categoria e o fornecedor que já estavam na versão anterior continuam aceitos, mesmo desativados depois (mudar só o
  -- vencimento não obriga a reclassificar); uma escolha NOVA tem de ser de item ativo.
  SELECT * INTO anterior FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id AND versao = NEW.versao - 1;
  SELECT * INTO cat FROM fin_categoria WHERE id = NEW.categoria_id;
  IF cat.pai_id IS NULL OR cat.tipo NOT IN ('custo', 'despesa', 'investimento')
     OR (NOT cat.ativa AND NEW.categoria_id IS DISTINCT FROM anterior.categoria_id) THEN
    RAISE EXCEPTION 'Escolha uma categoria ativa de custo, despesa ou investimento (não um grupo).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.fornecedor_id IS NOT NULL AND NEW.fornecedor_id IS DISTINCT FROM anterior.fornecedor_id
     AND NOT EXISTS (SELECT 1 FROM fornecedor WHERE id = NEW.fornecedor_id AND ativo) THEN
    RAISE EXCEPTION 'Fornecedor desativado ou não encontrado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_versao_regra BEFORE INSERT ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_versao_regra();

-- A parcela só entra junto da sua versão (na mesma transação): ninguém acrescenta parcela numa versão já gravada.
-- O mesmo boleto (a linha digitável) não entra duas vezes (hipótese do coordenador na revisão do PR 727, L6): nem em outra
-- parcela desta versão, nem na versão que vale de outra conta da loja que não esteja cancelada. Uma trava por loja e boleto
-- põe dois lançamentos do mesmo boleto em fila: o segundo vê o primeiro e é recusado.
CREATE FUNCTION fin_conta_pagar_parcela_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v fin_conta_pagar_versao;
  loja integer;
  outra integer;
BEGIN
  SELECT * INTO v FROM fin_conta_pagar_versao WHERE id = NEW.versao_id AND xmin = pg_current_xact_id()::xid;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'As parcelas entram junto da versão da conta.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.linha_digitavel IS NOT NULL THEN
    SELECT unidade_id INTO loja FROM fin_conta_pagar WHERE id = v.conta_id;
    PERFORM pg_advisory_xact_lock(hashtext('fin_conta_pagar_boleto:' || loja || ':' || NEW.linha_digitavel));
    IF EXISTS (SELECT 1 FROM fin_conta_pagar_parcela WHERE versao_id = NEW.versao_id AND linha_digitavel = NEW.linha_digitavel) THEN
      RAISE EXCEPTION 'Este boleto já está em outra parcela desta conta.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT c.id INTO outra
    FROM fin_conta_pagar c
    JOIN fin_conta_pagar_versao x ON x.conta_id = c.id AND x.versao = (SELECT max(y.versao) FROM fin_conta_pagar_versao y WHERE y.conta_id = c.id)
    JOIN fin_conta_pagar_parcela p ON p.versao_id = x.id
    WHERE c.unidade_id = loja AND c.id <> v.conta_id AND p.linha_digitavel = NEW.linha_digitavel
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento k WHERE k.conta_id = c.id)
    LIMIT 1;
    IF outra IS NOT NULL THEN
      RAISE EXCEPTION 'Este boleto já está lançado na conta %. Confira antes de lançar de novo.', outra USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_parcela_regra BEFORE INSERT ON fin_conta_pagar_parcela FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_parcela_regra();

-- No fim da transação: a versão tem as parcelas 1 a N, e a soma delas é o valor da versão. Gatilho adiado: com o caminho de
-- busca fixo, as temporárias por último (2ª rodada da 0083: ninguém troca a tabela por uma temporária com o mesmo nome).
CREATE FUNCTION fin_conta_pagar_versao_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n integer;
  soma bigint;
  maior integer;
BEGIN
  SELECT count(*), coalesce(sum(valor_centavos), 0), coalesce(max(numero), 0) INTO n, soma, maior
  FROM fin_conta_pagar_parcela WHERE versao_id = NEW.id;
  IF n <> NEW.parcelas OR maior <> NEW.parcelas OR soma <> NEW.valor_centavos THEN
    RAISE EXCEPTION 'As parcelas não batem com a conta (quantidade ou soma).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_versao_soma AFTER INSERT ON fin_conta_pagar_versao
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_versao_soma();
-- A mesma conferência pela parcela (revisão do PR 727, L1): quem antecipa as conferências (SET CONSTRAINTS ALL IMMEDIATE)
-- depois da primeira parcela não consegue acrescentar outra fora da soma.
CREATE FUNCTION fin_conta_pagar_parcela_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v public.fin_conta_pagar_versao;
  n integer;
  soma bigint;
  maior integer;
BEGIN
  SELECT * INTO v FROM public.fin_conta_pagar_versao WHERE id = NEW.versao_id;
  SELECT count(*), coalesce(sum(valor_centavos), 0), coalesce(max(numero), 0) INTO n, soma, maior
  FROM public.fin_conta_pagar_parcela WHERE versao_id = NEW.versao_id;
  IF n <> v.parcelas OR maior <> v.parcelas OR soma <> v.valor_centavos THEN
    RAISE EXCEPTION 'As parcelas não batem com a conta (quantidade ou soma).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_parcela_soma AFTER INSERT ON fin_conta_pagar_parcela
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_parcela_soma();
-- A conta nunca fica sem versão (revisão do PR 727, L7): conferido no fim da transação que a criou.
CREATE FUNCTION fin_conta_pagar_tem_versao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_conta_pagar_versao WHERE conta_id = NEW.id) THEN
    RAISE EXCEPTION 'A conta a pagar nasce com a primeira versão.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_tem_versao AFTER INSERT ON fin_conta_pagar
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_tem_versao();
-- Cancelar: a conta travada e com versão (a mudança e o cancelamento ao mesmo tempo entram um depois do outro).
CREATE FUNCTION fin_conta_pagar_cancelamento_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Conta sem lançamento.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_cancelamento_regra BEFORE INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_cancelamento_regra();

-- Anexo: a conta travada; não cancelada; no máximo 5.
CREATE FUNCTION fin_conta_pagar_anexo_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não recebe anexo.' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM fin_conta_pagar_anexo WHERE conta_id = NEW.conta_id) >= 5 THEN
    RAISE EXCEPTION 'Esta conta já tem 5 anexos.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_anexo_regra BEFORE INSERT ON fin_conta_pagar_anexo FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_anexo_regra();
