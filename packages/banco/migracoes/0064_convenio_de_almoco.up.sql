-- 0064: convênio de almoço para empresas (E21 parte 4; sugestão S9; decisão 0047). Só adiciona.
--
-- 1. Cadastro do convênio por empresa, com histórico: o convênio (a identidade) e as VERSÕES das regras (cada mudança é
--    uma versão nova; a que vale é a última). O pedido guarda a versão que valeu (pedido_desconto.convenio_versao_id):
--    mudar o convênio depois não muda pedido antigo.
-- 2. A lista de pessoas da empresa (nome; CPF e código só como resumo lento, scrypt com o sal do convênio e os
--    parâmetros gravados na linha, mais os 2 últimos caracteres para conferir na tela: ninguém lê o CPF inteiro depois
--    de gravado; LGPD). Cada mudança de uma pessoa (nome, documento, saída da lista) é uma versão nova.
-- 3. No caixa: o desconto do convênio (tipo 'convenio' em pedido_desconto, com os itens que valem, a versão, a pessoa e
--    o valor que conta no limite) e a forma de pagamento 'fatura_empresa' (o pedido fica pago para a loja e o valor vai
--    para a fatura do mês da empresa).
-- 4. Fatura mensal (conta a receber): o fechamento do mês (um por convênio e mês, chave única = idempotente), as
--    quitações e os estornos delas. Mês fechado não recebe mais nada (o banco recusa pagamento e estorno nele).
-- Tudo só por inserção (RC-17): nada se altera nem se apaga.

CREATE TABLE convenio (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  -- Sal do resumo (scrypt) do CPF e do código das pessoas (32 letras hexadecimais, sorteado pelo sistema).
  sal        text NOT NULL CHECK (sal ~ '^[0-9a-f]{32}$'),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER convenio_imutavel BEFORE UPDATE OR DELETE ON convenio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_sem_truncate BEFORE TRUNCATE ON convenio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE convenio_versao (
  id                      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  convenio_id             integer NOT NULL REFERENCES convenio (id),
  versao                  integer NOT NULL CHECK (versao BETWEEN 1 AND 100000),
  empresa                 text NOT NULL CHECK (length(btrim(empresa)) BETWEEN 2 AND 80 AND empresa !~ '[[:cntrl:]]'),
  cnpj                    text CHECK (cnpj ~ '^[0-9]{14}$'),
  contato                 text CHECK (length(btrim(contato)) BETWEEN 3 AND 120 AND contato !~ '[[:cntrl:]]'),
  ativo                   boolean NOT NULL,
  -- Vigência do acordo (dias da loja; o fim entra).
  vigencia_inicio         date NOT NULL CHECK (vigencia_inicio >= date '2020-01-01'),
  vigencia_fim            date CHECK (vigencia_fim >= vigencia_inicio),
  -- 1. Desconto: percentual ou valor fixo por compra.
  desconto_tipo           text NOT NULL CHECK (desconto_tipo IN ('porcento', 'valor')),
  desconto_porcento       smallint CHECK (desconto_porcento BETWEEN 1 AND 100),
  desconto_valor_centavos integer CHECK (desconto_valor_centavos BETWEEN 1 AND 100000000),
  -- 2. O que vale: NULL = todos os produtos; senão, as categorias. Dias (0 = domingo ... 6 = sábado) e horário (sem
  --    horário = o dia todo; o fim não entra).
  categorias              integer[] CHECK (categorias IS NULL OR cardinality(categorias) BETWEEN 1 AND 200),
  dias                    smallint[] NOT NULL CHECK (cardinality(dias) BETWEEN 1 AND 7 AND dias <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
  hora_inicio             time,
  hora_fim                time,
  -- 3. Identificação no caixa.
  identificacao           text NOT NULL CHECK (identificacao IN ('cpf', 'codigo', 'lista')),
  -- 4. Quem paga: a pessoa na hora (com o desconto) ou a empresa no fim do mês (fatura).
  quem_paga               text NOT NULL CHECK (quem_paga IN ('pessoa', 'empresa')),
  -- 5. Limite por pessoa: por dia ou por mês, em valor (centavos) ou quantidade de compras; tudo nulo = sem limite.
  limite_periodo          text CHECK (limite_periodo IN ('dia', 'mes')),
  limite_tipo             text CHECK (limite_tipo IN ('valor', 'quantidade')),
  limite_valor            integer CHECK (limite_valor BETWEEN 1 AND 100000000),
  -- 6. Canais (o delivery só funciona com a loja online, E26; a opção fica gravada).
  canais                  text[] NOT NULL CHECK (cardinality(canais) BETWEEN 1 AND 4 AND canais <@ ARRAY['salao', 'balcao', 'retirada', 'delivery']::text[]),
  motivo                  text CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  por                     integer NOT NULL REFERENCES usuario (id),
  em                      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT convenio_versao_unica UNIQUE (convenio_id, versao),
  CONSTRAINT convenio_versao_desconto CHECK (
    (desconto_tipo = 'porcento' AND desconto_porcento IS NOT NULL AND desconto_valor_centavos IS NULL)
    OR (desconto_tipo = 'valor' AND desconto_porcento IS NULL AND desconto_valor_centavos IS NOT NULL)),
  CONSTRAINT convenio_versao_horario CHECK ((hora_inicio IS NULL) = (hora_fim IS NULL) AND (hora_inicio IS NULL OR hora_inicio < hora_fim)),
  CONSTRAINT convenio_versao_limite CHECK (
    (limite_periodo IS NULL AND limite_tipo IS NULL AND limite_valor IS NULL)
    OR (limite_periodo IS NOT NULL AND limite_tipo IS NOT NULL AND limite_valor IS NOT NULL)),
  CONSTRAINT convenio_versao_motivo CHECK (versao = 1 OR motivo IS NOT NULL)
);
CREATE INDEX convenio_versao_atual ON convenio_versao (convenio_id, versao DESC);

-- Versões em ordem, sem pular (a 2 só depois da 1).
CREATE FUNCTION convenio_versao_em_ordem() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.versao > 1 AND NOT EXISTS (SELECT 1 FROM convenio_versao WHERE convenio_id = NEW.convenio_id AND versao = NEW.versao - 1) THEN
    RAISE EXCEPTION 'Versão do convênio fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER convenio_versao_em_ordem BEFORE INSERT ON convenio_versao FOR EACH ROW EXECUTE FUNCTION convenio_versao_em_ordem();
CREATE TRIGGER convenio_versao_imutavel BEFORE UPDATE OR DELETE ON convenio_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_versao_sem_truncate BEFORE TRUNCATE ON convenio_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A pessoa da lista (identidade) e as versões dos dados dela (vale a última; "ativa = false" = saiu da lista).
CREATE TABLE convenio_pessoa (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  convenio_id integer NOT NULL REFERENCES convenio (id),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX convenio_pessoa_convenio ON convenio_pessoa (convenio_id, id);
CREATE TRIGGER convenio_pessoa_imutavel BEFORE UPDATE OR DELETE ON convenio_pessoa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_pessoa_sem_truncate BEFORE TRUNCATE ON convenio_pessoa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE convenio_pessoa_versao (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pessoa_id     integer NOT NULL REFERENCES convenio_pessoa (id),
  nome          text NOT NULL CHECK (length(btrim(nome)) BETWEEN 3 AND 80 AND nome !~ '[[:cntrl:]]'),
  -- O nome para a busca exata no caixa (minúsculas, sem acento, um espaço entre as palavras).
  nome_busca    text NOT NULL CHECK (nome_busca ~ '^[a-z0-9]+( [a-z0-9]+)*$' AND length(nome_busca) BETWEEN 3 AND 80),
  -- CPF e código: só o resumo (scrypt do valor com o sal do convênio, 32 bytes em hexadecimal) e o fim (2 últimos
  -- números do CPF; últimos 2 do código). Os parâmetros do scrypt ficam na linha: dá para subir o custo depois.
  resumo_parametros text CHECK (resumo_parametros ~ '^scrypt:N=[0-9]{1,7},r=[0-9]{1,2},p=[0-9]{1,2}$'),
  cpf_resumo    text CHECK (cpf_resumo ~ '^[0-9a-f]{64}$'),
  cpf_final     text CHECK (cpf_final ~ '^[0-9]{2}$'),
  codigo_resumo text CHECK (codigo_resumo ~ '^[0-9a-f]{64}$'),
  codigo_final  text CHECK (codigo_final ~ '^[0-9A-Z]{1,2}$'),
  ativa         boolean NOT NULL,
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT convenio_pessoa_versao_cpf CHECK ((cpf_resumo IS NULL) = (cpf_final IS NULL)),
  CONSTRAINT convenio_pessoa_versao_codigo CHECK ((codigo_resumo IS NULL) = (codigo_final IS NULL)),
  CONSTRAINT convenio_pessoa_versao_parametros CHECK ((cpf_resumo IS NULL AND codigo_resumo IS NULL) = (resumo_parametros IS NULL))
);
CREATE INDEX convenio_pessoa_versao_atual ON convenio_pessoa_versao (pessoa_id, id DESC);
CREATE TRIGGER convenio_pessoa_versao_imutavel BEFORE UPDATE OR DELETE ON convenio_pessoa_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_pessoa_versao_sem_truncate BEFORE TRUNCATE ON convenio_pessoa_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Desconto do convênio no pedido: os itens que valem (como a cortesia), percentual ou valor, a versão, a pessoa e o valor
-- da compra no convênio (o que conta no limite), com o dia da loja.
ALTER TABLE pedido_desconto ADD COLUMN convenio_versao_id integer REFERENCES convenio_versao (id);
ALTER TABLE pedido_desconto ADD COLUMN convenio_pessoa_id integer REFERENCES convenio_pessoa (id);
ALTER TABLE pedido_desconto ADD COLUMN convenio_valor_centavos integer CHECK (convenio_valor_centavos BETWEEN 0 AND 100000000);
ALTER TABLE pedido_desconto ADD COLUMN convenio_dia date;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_tipo_check;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_tipo_check CHECK (tipo IN ('nenhum', 'porcento', 'valor', 'cortesia', 'funcionario', 'convenio'));
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_forma;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_forma CHECK (
  (tipo = 'nenhum' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'porcento' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'valor' AND porcento IS NULL AND valor_centavos IS NOT NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'cortesia' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NOT NULL AND funcionario_id IS NULL)
  OR (tipo = 'funcionario' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NOT NULL
      AND autorizado_por = funcionario_id AND por <> funcionario_id)
  OR (tipo = 'convenio' AND (porcento IS NULL) <> (valor_centavos IS NULL) AND itens IS NOT NULL AND funcionario_id IS NULL));
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_convenio CHECK (
  (tipo = 'convenio') = (convenio_versao_id IS NOT NULL AND convenio_pessoa_id IS NOT NULL AND convenio_valor_centavos IS NOT NULL AND convenio_dia IS NOT NULL)
  AND (tipo = 'convenio' OR (convenio_versao_id IS NULL AND convenio_pessoa_id IS NULL AND convenio_valor_centavos IS NULL AND convenio_dia IS NULL)));
CREATE INDEX pedido_desconto_convenio_pessoa ON pedido_desconto (convenio_pessoa_id, convenio_dia) WHERE convenio_pessoa_id IS NOT NULL;

-- Fatura da empresa: forma de pagamento nova (o pedido fica pago para a loja; o valor vai para a fatura do mês).
ALTER TABLE pedido_pagamento ADD COLUMN convenio_id integer REFERENCES convenio (id);
ALTER TABLE pedido_pagamento ADD COLUMN convenio_pessoa_id integer REFERENCES convenio_pessoa (id);
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_forma_check;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario', 'fatura_empresa'));
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_fatura_empresa
  CHECK ((forma = 'fatura_empresa') = (convenio_id IS NOT NULL) AND (convenio_id IS NULL) = (convenio_pessoa_id IS NULL));
CREATE INDEX pedido_pagamento_convenio ON pedido_pagamento (convenio_id, em) WHERE convenio_id IS NOT NULL;

-- O financeiro aceita a forma nova nas linhas do fechamento do caixa.
ALTER TABLE fin_lancamento_linha DROP CONSTRAINT fin_lancamento_linha_forma_check;
ALTER TABLE fin_lancamento_linha ADD CONSTRAINT fin_lancamento_linha_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario', 'fatura_empresa'));

-- Fechamento do mês da fatura: um por convênio e mês (idempotente). Só mês que já terminou (no fuso da loja).
CREATE TABLE convenio_fatura (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  convenio_id    integer NOT NULL REFERENCES convenio (id),
  mes            text NOT NULL CHECK (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  total_centavos bigint NOT NULL CHECK (total_centavos BETWEEN -100000000000 AND 100000000000),
  pedidos        integer NOT NULL CHECK (pedidos >= 0),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT convenio_fatura_uma_por_mes UNIQUE (convenio_id, mes)
);
CREATE FUNCTION convenio_fatura_mes_terminado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mes >= (SELECT to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM') FROM convenio c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = NEW.convenio_id) THEN
    RAISE EXCEPTION 'O mês ainda não terminou: a fatura fecha depois do último dia.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER convenio_fatura_mes_terminado BEFORE INSERT ON convenio_fatura FOR EACH ROW EXECUTE FUNCTION convenio_fatura_mes_terminado();
CREATE TRIGGER convenio_fatura_imutavel BEFORE UPDATE OR DELETE ON convenio_fatura FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_fatura_sem_truncate BEFORE TRUNCATE ON convenio_fatura FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Mês com fatura fechada não recebe mais pagamento na fatura nem estorno dele (a correção vai para o mês seguinte).
CREATE FUNCTION convenio_mes_aberto() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE conv integer;
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    conv := (to_jsonb(NEW) ->> 'convenio_id')::int;
  ELSE
    SELECT p.convenio_id INTO conv FROM pedido_pagamento p WHERE p.id = (to_jsonb(NEW) ->> 'pagamento_id')::int;
  END IF;
  IF conv IS NOT NULL AND EXISTS (
    SELECT 1 FROM convenio_fatura f JOIN convenio c ON c.id = f.convenio_id JOIN unidade u ON u.id = c.unidade_id
    WHERE f.convenio_id = conv AND f.mes = to_char(NEW.em AT TIME ZONE u.fuso_horario, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'A fatura deste mês da empresa já foi fechada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_pagamento_convenio_mes_aberto BEFORE INSERT ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION convenio_mes_aberto();
CREATE TRIGGER pedido_pagamento_estorno_convenio_mes_aberto BEFORE INSERT ON pedido_pagamento_estorno FOR EACH ROW EXECUTE FUNCTION convenio_mes_aberto();

-- Quitação da fatura (a empresa pagou; por inteiro ou em partes) e o estorno dela (lançada errada). Nunca mais do que
-- a fatura: o banco confere com a fatura travada.
CREATE TABLE convenio_fatura_quitacao (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fatura_id      integer NOT NULL REFERENCES convenio_fatura (id),
  forma          text NOT NULL CHECK (forma IN ('pix', 'transferencia', 'boleto', 'dinheiro', 'cartao', 'outro')),
  valor_centavos bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000000),
  recebido_em    date NOT NULL CHECK (recebido_em >= date '2020-01-01'),
  observacao     text CHECK (length(btrim(observacao)) BETWEEN 1 AND 200 AND observacao !~ '[[:cntrl:]]'),
  chave          text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX convenio_fatura_quitacao_fatura ON convenio_fatura_quitacao (fatura_id, id);
CREATE TABLE convenio_fatura_quitacao_estorno (
  quitacao_id integer PRIMARY KEY REFERENCES convenio_fatura_quitacao (id),
  motivo      text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION convenio_quitacao_cabe() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE total bigint;
DECLARE pago bigint;
BEGIN
  SELECT total_centavos INTO total FROM convenio_fatura WHERE id = NEW.fatura_id FOR UPDATE;
  SELECT coalesce(sum(q.valor_centavos), 0) INTO pago FROM convenio_fatura_quitacao q
    WHERE q.fatura_id = NEW.fatura_id AND NOT EXISTS (SELECT 1 FROM convenio_fatura_quitacao_estorno e WHERE e.quitacao_id = q.id);
  IF pago + NEW.valor_centavos > total THEN
    RAISE EXCEPTION 'A quitação passa do valor da fatura.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER convenio_fatura_quitacao_cabe BEFORE INSERT ON convenio_fatura_quitacao FOR EACH ROW EXECUTE FUNCTION convenio_quitacao_cabe();
CREATE TRIGGER convenio_fatura_quitacao_imutavel BEFORE UPDATE OR DELETE ON convenio_fatura_quitacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_fatura_quitacao_sem_truncate BEFORE TRUNCATE ON convenio_fatura_quitacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_fatura_quitacao_estorno_imutavel BEFORE UPDATE OR DELETE ON convenio_fatura_quitacao_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER convenio_fatura_quitacao_estorno_sem_truncate BEFORE TRUNCATE ON convenio_fatura_quitacao_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
