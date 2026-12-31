-- 0232: importar o extrato do banco (E30 PR 13; RC-15; decisão 0079, adendo do PR 13; H7 do plano, ajustada pela resposta
-- R2). Só adiciona.
--
-- O financeiro baixa o extrato no internet banking (OFX, o padrão aberto que o Itaú e a Unicred oferecem, resposta R2; ou CSV,
-- no "modelo de colunas" de cada banco, que só é cadastrado depois de ver um exemplo de verdade) e envia o arquivo de UMA conta
-- do financeiro (tipo banco). O sistema guarda o arquivo como veio (só para baixar, nunca executado) e as linhas: o dia, o valor
-- em centavos (negativo = saída), a descrição e o identificador que o banco manda (FITID no OFX). Reimportar o mesmo arquivo, ou
-- um que se sobrepõe a outro, não duplica linha: a chave é o identificador do banco; sem ele, o dia, o valor, a descrição e a
-- ordem entre as linhas iguais daquele dia (hipótese D90). Uma importação errada se desfaz com um ESTORNO (registro novo, com
-- motivo): as linhas dela deixam de valer e não ocupam mais a chave, para o arquivo certo entrar depois (a "geração" na chave,
-- D106). Este PR não concilia nada (a conciliação é o PR 14, que lê só as linhas que valem: `fin_extrato_linha_valida`).
-- Nada muda nem se apaga (RC-17).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- o modelo de colunas do CSV

-- Cada banco manda o CSV de um jeito; o modelo diz onde está cada coisa. Nenhum modelo de banco vem pronto (a pergunta R2
-- pede um exemplo de cada): o financeiro cadastra quando o exemplo chegar. O modelo não muda (quem errou cadastra outro).
CREATE TABLE fin_extrato_modelo (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id          integer NOT NULL REFERENCES unidade (id),
  nome                text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 60 AND nome !~ '[[:cntrl:]]'),
  separador           text NOT NULL CHECK (separador IN (';', ',', E'\t', '|')),
  codificacao         text NOT NULL CHECK (codificacao IN ('utf-8', 'windows-1252')),
  -- Linhas antes do cabeçalho (o nome do banco, a agência, o período...), puladas sem ler.
  linhas_antes        smallint NOT NULL CHECK (linhas_antes BETWEEN 0 AND 50),
  formato_data        text NOT NULL CHECK (formato_data IN ('dd/mm/aaaa', 'aaaa-mm-dd', 'dd-mm-aaaa')),
  -- A vírgula (1.234,56) ou o ponto (1,234.56) separa os centavos.
  decimal             text NOT NULL CHECK (decimal IN (',', '.')),
  -- O nome de cada coluna como está no cabeçalho do arquivo. O valor vem numa coluna só (negativo = saída) ou em duas
  -- (entrada e saída).
  coluna_data         text NOT NULL CHECK (length(btrim(coluna_data)) BETWEEN 1 AND 60 AND coluna_data !~ '[[:cntrl:]]'),
  coluna_descricao    text NOT NULL CHECK (length(btrim(coluna_descricao)) BETWEEN 1 AND 60 AND coluna_descricao !~ '[[:cntrl:]]'),
  coluna_valor        text CHECK (length(btrim(coluna_valor)) BETWEEN 1 AND 60 AND coluna_valor !~ '[[:cntrl:]]'),
  coluna_entrada      text CHECK (length(btrim(coluna_entrada)) BETWEEN 1 AND 60 AND coluna_entrada !~ '[[:cntrl:]]'),
  coluna_saida        text CHECK (length(btrim(coluna_saida)) BETWEEN 1 AND 60 AND coluna_saida !~ '[[:cntrl:]]'),
  coluna_identificador text CHECK (length(btrim(coluna_identificador)) BETWEEN 1 AND 60 AND coluna_identificador !~ '[[:cntrl:]]'),
  por                 integer NOT NULL REFERENCES usuario (id),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_extrato_modelo_valor CHECK (
    (coluna_valor IS NOT NULL AND coluna_entrada IS NULL AND coluna_saida IS NULL)
    OR (coluna_valor IS NULL AND coluna_entrada IS NOT NULL AND coluna_saida IS NOT NULL))
);
CREATE UNIQUE INDEX fin_extrato_modelo_nome ON fin_extrato_modelo (unidade_id, lower(btrim(nome)));
CREATE TRIGGER fin_extrato_modelo_imutavel BEFORE UPDATE OR DELETE ON fin_extrato_modelo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_extrato_modelo_sem_truncate BEFORE TRUNCATE ON fin_extrato_modelo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- a importação (o arquivo como veio)

CREATE TABLE fin_extrato_importacao (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id            integer NOT NULL REFERENCES unidade (id),
  conta_id              integer NOT NULL REFERENCES fin_conta (id),
  formato               text NOT NULL CHECK (formato IN ('ofx', 'csv')),
  modelo_id             integer REFERENCES fin_extrato_modelo (id),
  -- O arquivo como veio (até 5 MB), só para baixar; o resumo é calculado pelo banco (ninguém informa um resumo falso).
  arquivo               bytea NOT NULL CHECK (octet_length(arquivo) BETWEEN 1 AND 5242880),
  sha256                text GENERATED ALWAYS AS (encode(sha256(arquivo), 'hex')) STORED,
  -- O nome do arquivo como a pessoa mandou, só para mostrar e baixar (sem barra nem caractere de controle).
  nome                  text CHECK (length(btrim(nome)) BETWEEN 1 AND 120 AND nome !~ '[[:cntrl:]]' AND strpos(nome, '/') = 0 AND strpos(nome, chr(92)) = 0),
  -- A conta no banco que o OFX diz (banco/agência/conta): um extrato de outra conta não entra nesta (D93).
  conta_no_banco        text CHECK (length(conta_no_banco) BETWEEN 1 AND 120 AND conta_no_banco !~ '[[:cntrl:]]'),
  inicio                date NOT NULL,
  fim                   date NOT NULL,
  -- O saldo que o banco informa no arquivo (LEDGERBAL do OFX), quando informa: a comparação com o saldo calculado é da
  -- conciliação (PR 14).
  saldo_centavos        bigint CHECK (abs(saldo_centavos) <= 100000000000),
  saldo_dia             date,
  linhas_no_arquivo     integer NOT NULL CHECK (linhas_no_arquivo BETWEEN 1 AND 20000),
  linhas_novas          integer NOT NULL CHECK (linhas_novas >= 0),
  linhas_ja_importadas  integer NOT NULL CHECK (linhas_ja_importadas >= 0),
  -- Valor zero e linha do CSV sem data (o saldo do dia, um rodapé): não são lançamento.
  linhas_ignoradas      integer NOT NULL CHECK (linhas_ignoradas >= 0),
  -- O mesmo identificador do banco já gravado com outro dia ou outro valor: a linha não entra (nada se troca) e fica listada.
  linhas_divergentes    integer NOT NULL CHECK (linhas_divergentes >= 0),
  divergencias          jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(divergencias) = 'array' AND jsonb_array_length(divergencias) <= 50),
  por                   integer NOT NULL REFERENCES usuario (id),
  em                    timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Quantas vezes o mesmo arquivo já entrou nesta conta antes desta (todas estornadas): o banco põe (D106).
  geracao               integer NOT NULL DEFAULT 0 CHECK (geracao >= 0),
  CONSTRAINT fin_extrato_importacao_repetida UNIQUE (conta_id, sha256, geracao),
  CONSTRAINT fin_extrato_importacao_modelo CHECK ((formato = 'csv') = (modelo_id IS NOT NULL)),
  CONSTRAINT fin_extrato_importacao_periodo CHECK (inicio <= fim),
  CONSTRAINT fin_extrato_importacao_saldo CHECK ((saldo_centavos IS NULL) = (saldo_dia IS NULL)),
  CONSTRAINT fin_extrato_importacao_contagem CHECK (
    linhas_novas + linhas_ja_importadas + linhas_ignoradas + linhas_divergentes <= linhas_no_arquivo)
);
CREATE INDEX fin_extrato_importacao_conta ON fin_extrato_importacao (conta_id, id);
CREATE INDEX fin_extrato_importacao_unidade ON fin_extrato_importacao (unidade_id, id);
CREATE TRIGGER fin_extrato_importacao_imutavel BEFORE UPDATE OR DELETE ON fin_extrato_importacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_extrato_importacao_sem_truncate BEFORE TRUNCATE ON fin_extrato_importacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Desfazer uma importação errada (o arquivo da conta errada, o período errado): um registro novo, uma vez por importação, com
-- motivo, quem e quando. As linhas dela continuam gravadas (RC-17), mas deixam de valer para tudo (a conciliação do PR 14 inclusive)
-- e não ocupam mais a chave.
CREATE TABLE fin_extrato_estorno (
  importacao_id  integer PRIMARY KEY REFERENCES fin_extrato_importacao (id),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_extrato_estorno_imutavel BEFORE UPDATE OR DELETE ON fin_extrato_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_extrato_estorno_sem_truncate BEFORE TRUNCATE ON fin_extrato_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- as linhas

-- A chave que impede a mesma linha de entrar duas vezes na conta: o identificador do banco; sem ele, o dia, o valor, a ordem
-- entre as linhas iguais daquele dia no arquivo e a descrição (D90). Só operações imutáveis (a coluna é gerada pelo banco).
CREATE FUNCTION fin_extrato_chave(identificador text, dia date, valor_centavos bigint, descricao text, ordem integer) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN identificador IS NOT NULL THEN 'id|' || identificador
    ELSE 'sem|' || (dia - DATE '2000-01-01')::text || '|' || valor_centavos::text || '|' || ordem::text || '|' || descricao END
$$;

CREATE TABLE fin_extrato_linha (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- A importação que trouxe a linha pela primeira vez (reimportar não troca).
  importacao_id     integer NOT NULL REFERENCES fin_extrato_importacao (id),
  conta_id          integer NOT NULL REFERENCES fin_conta (id),
  -- O número da linha no arquivo (para a pessoa achar a linha no arquivo baixado).
  linha_no_arquivo  integer NOT NULL CHECK (linha_no_arquivo >= 1),
  dia               date NOT NULL CHECK (dia >= date '2020-01-01'),
  -- Negativo = saiu da conta; positivo = entrou.
  valor_centavos    bigint NOT NULL CHECK (valor_centavos <> 0 AND abs(valor_centavos) <= 100000000000),
  -- Sem caractere de controle, sem espaço sobrando (a chave usa o texto como está).
  descricao         text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 300 AND descricao !~ '[[:cntrl:]]' AND descricao = btrim(descricao) AND strpos(descricao, '  ') = 0),
  identificador     text CHECK (length(identificador) BETWEEN 1 AND 255 AND identificador !~ '[[:cntrl:]]' AND identificador = btrim(identificador)),
  ordem             integer CHECK (ordem BETWEEN 1 AND 20000),
  -- O tipo que o banco escreve no OFX (CREDIT, DEBIT, XFER, ...), só para mostrar.
  tipo_no_banco     text CHECK (tipo_no_banco ~ '^[A-Z]{1,20}$'),
  chave             text GENERATED ALWAYS AS (fin_extrato_chave(identificador, dia, valor_centavos, descricao, ordem)) STORED,
  -- A geração da chave (D106): quantas linhas com a mesma chave a conta já tinha, todas de importações estornadas. O banco põe.
  -- A chave única não depende de outra tabela: (conta, chave, geração). Quem confere que as de antes estão estornadas é o
  -- gatilho, sob a trava da loja.
  geracao           integer NOT NULL DEFAULT 0 CHECK (geracao >= 0),
  CONSTRAINT fin_extrato_linha_uma UNIQUE (conta_id, chave, geracao),
  CONSTRAINT fin_extrato_linha_ordem CHECK ((identificador IS NULL) = (ordem IS NOT NULL))
);
CREATE INDEX fin_extrato_linha_dia ON fin_extrato_linha (conta_id, dia, id);
CREATE INDEX fin_extrato_linha_importacao ON fin_extrato_linha (importacao_id);
CREATE TRIGGER fin_extrato_linha_imutavel BEFORE UPDATE OR DELETE ON fin_extrato_linha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_extrato_linha_sem_truncate BEFORE TRUNCATE ON fin_extrato_linha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- As linhas que valem: as de importação não estornada. A conciliação (PR 14) e as telas leem daqui.
CREATE VIEW fin_extrato_linha_valida AS
  SELECT l.* FROM fin_extrato_linha l WHERE NOT EXISTS (SELECT 1 FROM fin_extrato_estorno e WHERE e.importacao_id = l.importacao_id);

-- ---------------------------------------------------------------- regras no banco

-- A importação: uma por vez na loja (a trava; duas importações ao mesmo tempo entram uma depois da outra, e a segunda vê a
-- primeira). A conta é de banco, ativa e da loja; o modelo, da loja; o mesmo arquivo não entra em outra conta da loja; o extrato
-- de outra conta no banco não entra nesta, nem o da conta no banco de outra conta da loja nesta (D93).
CREATE FUNCTION fin_extrato_importacao_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  conta public.fin_conta;
  outra text;
  hoje date;
  cruza record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O extrato só é importado em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_extrato:' || NEW.unidade_id));
  SELECT (clock_timestamp() AT TIME ZONE fuso_horario)::date INTO hoje FROM public.unidade WHERE id = NEW.unidade_id;
  -- Até 20 importações por dia na loja (L7 da revisão do PR 787; as estornadas contam).
  IF (SELECT count(*) FROM public.fin_extrato_importacao i JOIN public.unidade u ON u.id = i.unidade_id
      WHERE i.unidade_id = NEW.unidade_id AND (i.em AT TIME ZONE u.fuso_horario)::date = hoje) >= 20 THEN
    RAISE EXCEPTION 'Limite de 20 importações de extrato por dia nesta loja. Tente de novo amanhã.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM public.fin_conta WHERE id = NEW.conta_id;
  IF conta.id IS NULL OR conta.unidade_id <> NEW.unidade_id THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  IF conta.tipo <> 'banco' THEN
    RAISE EXCEPTION 'O extrato é importado só em conta de banco (não no cofre nem no cartão de crédito).' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT conta.ativa THEN
    RAISE EXCEPTION 'A conta está desativada: reative a conta para importar o extrato.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.modelo_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_modelo WHERE id = NEW.modelo_id AND unidade_id = NEW.unidade_id) THEN
    RAISE EXCEPTION 'Modelo de colunas não encontrado.' USING ERRCODE = 'check_violation';
  END IF;
  -- Daqui em diante, só valem as importações não estornadas. O mesmo arquivo de novo na mesma conta só entra se trouxer linhas
  -- que faltam (as de uma importação estornada; conferido no fim da transação, D106); a geração é a seguinte.
  NEW.geracao := (SELECT count(*) FROM public.fin_extrato_importacao WHERE conta_id = NEW.conta_id AND sha256 = encode(sha256(NEW.arquivo), 'hex'));
  SELECT c.nome INTO outra FROM public.fin_extrato_importacao i JOIN public.fin_conta c ON c.id = i.conta_id
  WHERE i.unidade_id = NEW.unidade_id AND i.conta_id <> NEW.conta_id AND i.sha256 = encode(sha256(NEW.arquivo), 'hex')
    AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = i.id) LIMIT 1;
  IF outra IS NOT NULL THEN
    RAISE EXCEPTION 'Este arquivo já foi importado na conta "%". Confira a conta escolhida.', outra USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conta_no_banco IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.fin_extrato_importacao i WHERE i.conta_id = NEW.conta_id AND i.conta_no_banco IS NOT NULL AND i.conta_no_banco <> NEW.conta_no_banco
               AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = i.id)) THEN
      RAISE EXCEPTION 'Este extrato é de outra conta no banco (%), diferente dos extratos já importados nesta conta. Confira a conta escolhida.', NEW.conta_no_banco USING ERRCODE = 'check_violation';
    END IF;
    SELECT c.nome INTO outra FROM public.fin_extrato_importacao i JOIN public.fin_conta c ON c.id = i.conta_id
    WHERE i.unidade_id = NEW.unidade_id AND i.conta_id <> NEW.conta_id AND i.conta_no_banco = NEW.conta_no_banco
      AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = i.id) LIMIT 1;
    IF outra IS NOT NULL THEN
      RAISE EXCEPTION 'Este extrato é da conta no banco que já entra na conta "%". Confira a conta escolhida.', outra USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Datas absurdas (D92): de 2020 até amanhã, no dia da loja.
  IF NEW.inicio < date '2020-01-01' OR NEW.fim > hoje + 1 OR (NEW.saldo_dia IS NOT NULL AND (NEW.saldo_dia < date '2020-01-01' OR NEW.saldo_dia > hoje + 1)) THEN
    RAISE EXCEPTION 'Data do extrato fora do permitido (de 2020 até hoje).' USING ERRCODE = 'check_violation';
  END IF;
  -- OFX e CSV (ou dois modelos de CSV) do mesmo período entrariam em dobro: as chaves são diferentes (M1 da revisão do PR 787).
  SELECT i.inicio, i.fim, CASE WHEN i.formato = 'ofx' THEN 'OFX' ELSE 'CSV (modelo "' || m.nome || '")' END AS formato INTO cruza
  FROM public.fin_extrato_importacao i LEFT JOIN public.fin_extrato_modelo m ON m.id = i.modelo_id
  WHERE i.conta_id = NEW.conta_id AND (i.formato <> NEW.formato OR i.modelo_id IS DISTINCT FROM NEW.modelo_id)
    AND i.inicio <= NEW.fim AND i.fim >= NEW.inicio
    AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = i.id)
  ORDER BY i.id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Esta conta já tem extrato de % a % em %. Importe no mesmo formato.', to_char(cruza.inicio, 'DD/MM'), to_char(cruza.fim, 'DD/MM'), cruza.formato
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_extrato_importacao_regra BEFORE INSERT ON fin_extrato_importacao FOR EACH ROW EXECUTE FUNCTION fin_extrato_importacao_regra();

-- A linha só entra junto da sua importação (na mesma transação): ninguém acrescenta linha numa importação já gravada. A conta é
-- a da importação; o dia está dentro do período dela. A mesma chave não entra se a conta já tem uma linha que vale com ela; se
-- todas as de antes são de importações estornadas, entra com a geração seguinte (D106). A trava da loja já foi pega pela
-- importação (mesma transação): o estorno espera a mesma trava.
CREATE FUNCTION fin_extrato_linha_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i public.fin_extrato_importacao;
  ch text;
BEGIN
  SELECT * INTO i FROM public.fin_extrato_importacao WHERE id = NEW.importacao_id AND xmin = pg_current_xact_id()::xid;
  IF i.id IS NULL THEN
    RAISE EXCEPTION 'As linhas do extrato entram junto da importação.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conta_id <> i.conta_id THEN
    RAISE EXCEPTION 'A linha é da conta da importação.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.dia < i.inicio OR NEW.dia > i.fim THEN
    RAISE EXCEPTION 'O dia da linha está fora do período da importação.' USING ERRCODE = 'check_violation';
  END IF;
  ch := public.fin_extrato_chave(NEW.identificador, NEW.dia, NEW.valor_centavos, NEW.descricao, NEW.ordem);
  IF EXISTS (SELECT 1 FROM public.fin_extrato_linha l WHERE l.conta_id = NEW.conta_id AND l.chave = ch
             AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = l.importacao_id)) THEN
    RAISE EXCEPTION 'A linha % do arquivo já está nesta conta.', NEW.linha_no_arquivo USING ERRCODE = 'check_violation';
  END IF;
  NEW.geracao := (SELECT count(*) FROM public.fin_extrato_linha l WHERE l.conta_id = NEW.conta_id AND l.chave = ch);
  RETURN NEW;
END $$;
CREATE TRIGGER fin_extrato_linha_regra BEFORE INSERT ON fin_extrato_linha FOR EACH ROW EXECUTE FUNCTION fin_extrato_linha_regra();

-- No fim da transação: as linhas gravadas são exatamente as "novas" da importação. E a cada comando que grava linhas: nunca
-- mais linhas do que as novas (quem antecipa as conferências com SET CONSTRAINTS ALL IMMEDIATE não acrescenta linha depois).
-- Uma conferência por comando, não por linha (um extrato tem até 20 mil linhas).
CREATE FUNCTION fin_extrato_importacao_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM public.fin_extrato_linha WHERE importacao_id = NEW.id) <> NEW.linhas_novas THEN
    RAISE EXCEPTION 'As linhas gravadas não batem com a importação.' USING ERRCODE = 'check_violation';
  END IF;
  -- O mesmo arquivo de novo, sem nenhuma linha que falte: é o que já está (a gestão devolve a importação de antes).
  IF NEW.linhas_novas = 0 AND EXISTS (
    SELECT 1 FROM public.fin_extrato_importacao i WHERE i.conta_id = NEW.conta_id AND i.id <> NEW.id AND i.sha256 = NEW.sha256
      AND NOT EXISTS (SELECT 1 FROM public.fin_extrato_estorno e WHERE e.importacao_id = i.id)) THEN
    RAISE EXCEPTION 'Este arquivo já foi importado nesta conta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_extrato_importacao_soma AFTER INSERT ON fin_extrato_importacao
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_extrato_importacao_soma();
CREATE FUNCTION fin_extrato_linha_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (SELECT DISTINCT importacao_id FROM novas) x JOIN public.fin_extrato_importacao i ON i.id = x.importacao_id
    WHERE (SELECT count(*) FROM public.fin_extrato_linha l WHERE l.importacao_id = i.id) > i.linhas_novas) THEN
    RAISE EXCEPTION 'As linhas gravadas não batem com a importação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER fin_extrato_linha_soma AFTER INSERT ON fin_extrato_linha REFERENCING NEW TABLE AS novas
  FOR EACH STATEMENT EXECUTE FUNCTION fin_extrato_linha_soma();

-- O estorno: a importação da loja, uma vez (a chave primária), sob a mesma trava da importação (um estorno e uma importação ao
-- mesmo tempo entram um depois do outro). Só READ COMMITTED.
CREATE FUNCTION fin_extrato_estorno_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
  RETURN NEW;
END $$;
CREATE TRIGGER fin_extrato_estorno_regra BEFORE INSERT ON fin_extrato_estorno FOR EACH ROW EXECUTE FUNCTION fin_extrato_estorno_regra();
