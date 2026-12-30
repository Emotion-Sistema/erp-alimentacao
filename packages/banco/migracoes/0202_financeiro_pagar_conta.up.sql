-- 0202: contas a pagar, pagar (baixa) (E30 PR 4; RC-15; decisão 0079, adendo do PR 4). Só adiciona.
--
-- O pagamento continua no aplicativo do banco; aqui só é REGISTRADO (a baixa): a parcela paga, a conta de onde saiu o dinheiro
-- (banco, cofre ou cartão de crédito da empresa), o dia, o valor da parcela coberto e, em campos próprios, juros, multa e
-- desconto (H20). O comprovante (foto ou PDF) vai junto, se houver. Só conta aprovada é paga: o banco confere a aprovação da
-- versão que vale, com a conta travada (nunca pela lista; revisão do PR 736, L1). Pagamento parcial: a parcela fica em aberto
-- no que falta. Estornar a baixa é um registro contrário, com motivo; a parcela volta a ficar em aberto. Conta com pagamento
-- em vigor não muda nem é cancelada (estorne antes, D20). Nada se apaga nem muda (RC-17).

-- Mexe em tabelas da conta a pagar que a gestão usa: desiste em 5 segundos em vez de esperar para sempre.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- a frase da aprovação (leve do PR 736)
-- Aprovam os sócios e o programador (resposta P1, 29/12/2026: "Programador aprova"): a frase da recusa passa a dizer isso.
CREATE OR REPLACE FUNCTION fin_conta_pagar_aprovacao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual fin_conta_pagar_versao;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se aprova.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id ORDER BY versao DESC LIMIT 1;
  IF atual.versao IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: aprove a versão que vale agora.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fin_pode_aprovar_conta(NEW.por, conta.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios e o programador aprovam contas a pagar.' USING ERRCODE = 'check_violation';
  END IF;
  -- Quem criou a conta ou gravou QUALQUER versão dela não aprova (revisão do PR 736, L2).
  IF NEW.por = conta.criado_por OR EXISTS (SELECT 1 FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id AND por = NEW.por) THEN
    RAISE EXCEPTION 'Quem lançou ou mudou a conta não a aprova: peça a outro sócio.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- a baixa

CREATE TABLE fin_conta_pagar_baixa (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id            integer NOT NULL REFERENCES fin_conta_pagar (id),
  -- A versão paga (a aprovada que valia na hora) e o número da parcela dela.
  versao              integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  parcela             smallint NOT NULL CHECK (parcela BETWEEN 1 AND 60),
  -- De onde saiu o dinheiro: uma conta do financeiro (0185) da loja, ativa.
  conta_financeira_id integer NOT NULL REFERENCES fin_conta (id),
  -- O dia do pagamento (hoje ou um dia que já passou, no dia da loja).
  dia                 date NOT NULL CHECK (dia >= date '2020-01-01'),
  -- Quanto da parcela este pagamento cobre (o que falta fica em aberto) e, à parte, juros, multa e desconto (H20).
  principal_centavos  bigint NOT NULL CHECK (principal_centavos BETWEEN 1 AND 100000000000),
  juros_centavos      bigint NOT NULL DEFAULT 0 CHECK (juros_centavos BETWEEN 0 AND 100000000000),
  multa_centavos      bigint NOT NULL DEFAULT 0 CHECK (multa_centavos BETWEEN 0 AND 100000000000),
  desconto_centavos   bigint NOT NULL DEFAULT 0 CHECK (desconto_centavos BETWEEN 0 AND 100000000000),
  -- A chave do envio (a tela sorteia uma por envio): o mesmo envio de novo não grava outra baixa.
  chave               text NOT NULL UNIQUE CHECK (chave ~ '^[0-9A-Za-z_-]{16,80}$'),
  por                 integer NOT NULL REFERENCES usuario (id),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_baixa_desconto CHECK (desconto_centavos <= principal_centavos)
);
CREATE INDEX fin_conta_pagar_baixa_conta ON fin_conta_pagar_baixa (conta_id, versao, parcela);
CREATE TRIGGER fin_conta_pagar_baixa_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_baixa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_baixa_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_baixa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O comprovante da baixa (opcional): como os anexos (foto refeita em WebP ou PDF como veio), um por baixa, junto dela.
CREATE TABLE fin_conta_pagar_baixa_comprovante (
  baixa_id  bigint PRIMARY KEY REFERENCES fin_conta_pagar_baixa (id),
  tipo      text NOT NULL CHECK (tipo IN ('image/webp', 'application/pdf')),
  conteudo  bytea NOT NULL CHECK (octet_length(conteudo) BETWEEN 5 AND 5242880),
  largura   smallint CHECK (largura BETWEEN 1 AND 2000),
  altura    smallint CHECK (altura BETWEEN 1 AND 2000),
  sha256    text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  nome      text CHECK (length(btrim(nome)) BETWEEN 1 AND 120 AND nome !~ '[[:cntrl:]]' AND strpos(nome, '/') = 0 AND strpos(nome, chr(92)) = 0),
  CONSTRAINT fin_conta_pagar_baixa_comprovante_medidas CHECK ((tipo = 'image/webp') = (largura IS NOT NULL AND altura IS NOT NULL)),
  CONSTRAINT fin_conta_pagar_baixa_comprovante_pdf CHECK (tipo <> 'application/pdf' OR substring(conteudo FROM 1 FOR 5) = '\x255044462d'::bytea)
);
CREATE TRIGGER fin_conta_pagar_baixa_comprovante_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_baixa_comprovante FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_baixa_comprovante_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_baixa_comprovante FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Estornar a baixa: uma vez só (a chave primária), com motivo. A baixa continua; a parcela volta a ficar em aberto.
CREATE TABLE fin_conta_pagar_baixa_estorno (
  baixa_id  bigint PRIMARY KEY REFERENCES fin_conta_pagar_baixa (id),
  motivo    text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_conta_pagar_baixa_estorno_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_baixa_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_baixa_estorno_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_baixa_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- regras no banco

-- De onde o dinheiro pode sair (D25, decidido pelo responsável em 30/12/2026, "Paga no dia"; R9): banco, cofre e cartão de crédito da empresa. Pago no cartão, a conta fica
-- paga no dia e a fatura do cartão vira uma conta a pagar própria. Tirar o cartão é tirá-lo desta lista (e da do aplicativo).
CREATE FUNCTION fin_conta_pagar_pode_sair_de(p_tipo text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_tipo IN ('banco', 'cofre', 'cartao_credito')
$$;

-- A baixa: a conta travada, só READ COMMITTED; a conta não está cancelada; a versão é a que vale e está APROVADA; a parcela
-- existe; somado ao que já está pago (sem os estornados), não passa do valor da parcela; a conta de onde saiu é da loja, ativa
-- e de um tipo que paga; o dia não é futuro (no dia da loja).
CREATE FUNCTION fin_conta_pagar_baixa_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual integer;
  valor_parcela bigint;
  pago bigint;
  origem fin_conta;
  hoje date;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT max(versao) INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id;
  IF atual IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: abra de novo antes de pagar.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao WHERE conta_id = NEW.conta_id AND versao = NEW.versao) THEN
    RAISE EXCEPTION 'A conta ainda não foi aprovada: só conta aprovada é paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.valor_centavos INTO valor_parcela
  FROM fin_conta_pagar_parcela p JOIN fin_conta_pagar_versao v ON v.id = p.versao_id
  WHERE v.conta_id = NEW.conta_id AND v.versao = NEW.versao AND p.numero = NEW.parcela;
  IF valor_parcela IS NULL THEN
    RAISE EXCEPTION 'Parcela não encontrada nesta conta.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(b.principal_centavos), 0) INTO pago FROM fin_conta_pagar_baixa b
  WHERE b.conta_id = NEW.conta_id AND b.versao = NEW.versao AND b.parcela = NEW.parcela
    AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id);
  IF pago + NEW.principal_centavos > valor_parcela THEN
    RAISE EXCEPTION 'O pagamento passa do que falta pagar desta parcela.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO origem FROM fin_conta WHERE id = NEW.conta_financeira_id;
  IF origem.id IS NULL OR origem.unidade_id <> conta.unidade_id OR NOT origem.ativa OR NOT fin_conta_pagar_pode_sair_de(origem.tipo) THEN
    RAISE EXCEPTION 'Escolha uma conta ativa da loja de onde saiu o dinheiro (banco, cofre ou cartão da empresa).' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = conta.unidade_id;
  IF NEW.dia > hoje THEN
    RAISE EXCEPTION 'O pagamento é de hoje ou de um dia que já passou.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_regra BEFORE INSERT ON fin_conta_pagar_baixa FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_baixa_regra();

-- O comprovante só entra junto da sua baixa (na mesma transação): ninguém troca nem acrescenta comprovante depois (D24).
CREATE FUNCTION fin_conta_pagar_baixa_comprovante_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa WHERE id = NEW.baixa_id AND xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'O comprovante entra junto do pagamento.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_comprovante_regra BEFORE INSERT ON fin_conta_pagar_baixa_comprovante FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_baixa_comprovante_regra();

-- O estorno: a conta travada, só READ COMMITTED (pagar e estornar ao mesmo tempo entram um depois do outro). Estorna quem
-- registrou aquele pagamento OU os sócios e o programador (os mesmos da aprovação, fin_pode_aprovar_conta): D23, decidido
-- pelo responsável em 30/12/2026 ("Quem registrou"), com a leitura do coordenador (se quem registrou sair, um sócio resolve).
CREATE FUNCTION fin_conta_pagar_baixa_estorno_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  registrou integer;
  loja integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT b.por, c.unidade_id INTO registrou, loja
  FROM fin_conta_pagar c JOIN fin_conta_pagar_baixa b ON b.conta_id = c.id WHERE b.id = NEW.baixa_id FOR UPDATE OF c;
  IF NEW.por IS DISTINCT FROM registrou AND NOT fin_pode_aprovar_conta(NEW.por, loja) THEN
    RAISE EXCEPTION 'Só quem registrou o pagamento, os sócios ou o programador estornam.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_estorno_regra BEFORE INSERT ON fin_conta_pagar_baixa_estorno FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_baixa_estorno_regra();

-- Conta com pagamento em vigor (não estornado) não muda nem é cancelada (D20): estorne o pagamento antes. Gatilhos à parte;
-- cada um trava a conta (não depende da ordem dos gatilhos).
CREATE FUNCTION fin_conta_pagar_sem_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A conta travada aqui também (revisão do PR 740, L6): a regra não depende da ordem dos nomes dos gatilhos.
  PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = NEW.conta_id
             AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) THEN
    RAISE EXCEPTION 'A conta tem pagamento registrado: estorne o pagamento antes de mudar ou cancelar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_versao_sem_pagamento BEFORE INSERT ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_sem_pagamento();
CREATE TRIGGER fin_conta_pagar_cancelamento_sem_pagamento BEFORE INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_sem_pagamento();
