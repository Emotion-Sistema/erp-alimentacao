-- 0214: despesas fixas e rateio (E30 PR 7; H13 ajustada pela resposta R5 e a exceção da H3; decisão 0079, adendo do PR 7).
--
-- A despesa fixa (aluguel, energia, internet...) é um MODELO lançado à mão pelos sócios, pelo administrador e pelo programador
-- (resposta R5: "deixe de forma manual para os sócios e ADM colocarem"): descrição, categoria, fornecedor (opcional), valor, dia
-- do vencimento e o rateio por frente (cozinha, cafeteria e delivery, em centésimos de ponto percentual que somam 100%; sem
-- rateio, a despesa é "comum" no resultado). Cada mês vira UMA conta a pagar (origem "despesa_fixa"; a chave é o modelo e o mês):
-- lançada à mão ("lançar a conta do mês") ou, com "repetir todo mês" ligado pela pessoa, pelo worker, no dia 1 ou 10 dias antes
-- do vencimento (o que vier primeiro). A conta gerada pelo "repetir" de um modelo que um sócio aprovou já nasce aprovada (H3);
-- as outras seguem a aprovação de sempre. Nada muda nem se apaga (RC-17): mudar o modelo é gravar uma VERSÃO nova, com motivo.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- a origem "despesa_fixa"

ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra', 'despesa_fixa'));

-- Quem lança e muda a despesa fixa, pelo cargo vigente na loja: a mesma lista do aplicativo (`financeiro.despesas_fixas`); o
-- teste da migração confere que as duas batem.
CREATE FUNCTION fin_pode_lancar_despesa_fixa(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral', 'administrador', 'programador'))
$$;

-- ---------------------------------------------------------------- o modelo

CREATE TABLE fin_despesa_fixa (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin_despesa_fixa_unidade ON fin_despesa_fixa (unidade_id, id);
CREATE TRIGGER fin_despesa_fixa_imutavel BEFORE UPDATE OR DELETE ON fin_despesa_fixa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_despesa_fixa_sem_truncate BEFORE TRUNCATE ON fin_despesa_fixa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada versão é o modelo inteiro como ficou (a que vale é a maior). A 1 é o lançamento; as outras, mudanças com motivo.
CREATE TABLE fin_despesa_fixa_versao (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  despesa_id      integer NOT NULL REFERENCES fin_despesa_fixa (id),
  versao          integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  fornecedor_id   integer REFERENCES fornecedor (id),
  categoria_id    integer NOT NULL REFERENCES fin_categoria (id),
  descricao       text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 3 AND 200 AND descricao !~ '[[:cntrl:]]'),
  -- O valor de cada mês (o lançamento à mão pode pôr outro, o da conta daquele mês).
  valor_centavos  bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000000),
  -- O dia do vencimento em cada mês; no mês sem esse dia (31 em abril), o último dia do mês.
  dia_vencimento  smallint NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 31),
  -- "Repetir todo mês": ligado pela pessoa (H13), a partir do mês `desde` (sempre o dia 1). Desligado, sem `desde`.
  repetir         boolean NOT NULL,
  desde           date CHECK (desde >= date '2020-01-01' AND extract(day FROM desde) = 1),
  motivo          text CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  -- A chave do envio que gravou esta versão (a tela sorteia uma por envio): o mesmo envio de novo não grava outra.
  chave           text NOT NULL UNIQUE CHECK (chave ~ '^[0-9A-Za-z_-]{16,80}$'),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_despesa_fixa_versao_uma UNIQUE (despesa_id, versao),
  CONSTRAINT fin_despesa_fixa_versao_motivo CHECK (versao = 1 OR motivo IS NOT NULL),
  CONSTRAINT fin_despesa_fixa_versao_desde CHECK (repetir = (desde IS NOT NULL))
);
CREATE TRIGGER fin_despesa_fixa_versao_imutavel BEFORE UPDATE OR DELETE ON fin_despesa_fixa_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_despesa_fixa_versao_sem_truncate BEFORE TRUNCATE ON fin_despesa_fixa_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O rateio da versão (H13): o percentual de cada frente em centésimos de ponto (100% = 10000; 33,33% = 3333). Sem linha, a
-- despesa é "comum"; com linhas, a soma é 100% (conferido no fim da transação).
CREATE TABLE fin_despesa_fixa_rateio (
  versao_id   bigint NOT NULL REFERENCES fin_despesa_fixa_versao (id),
  frente      text NOT NULL CHECK (frente IN ('cozinha', 'cafeteria', 'delivery')),
  centesimos  integer NOT NULL CHECK (centesimos BETWEEN 1 AND 10000),
  PRIMARY KEY (versao_id, frente)
);
CREATE TRIGGER fin_despesa_fixa_rateio_imutavel BEFORE UPDATE OR DELETE ON fin_despesa_fixa_rateio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_despesa_fixa_rateio_sem_truncate BEFORE TRUNCATE ON fin_despesa_fixa_rateio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A aprovação de uma versão do modelo (H3): pelos sócios e pelo programador, nunca por quem criou o modelo ou gravou versão dele.
CREATE TABLE fin_despesa_fixa_aprovacao (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  despesa_id  integer NOT NULL REFERENCES fin_despesa_fixa (id),
  versao      integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_despesa_fixa_aprovacao_uma UNIQUE (despesa_id, versao)
);
CREATE TRIGGER fin_despesa_fixa_aprovacao_imutavel BEFORE UPDATE OR DELETE ON fin_despesa_fixa_aprovacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_despesa_fixa_aprovacao_sem_truncate BEFORE TRUNCATE ON fin_despesa_fixa_aprovacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- a conta de cada mês

-- Uma conta por modelo e mês (a chave): lançada à mão (`automatica` falso) ou pelo "repetir" (verdadeiro). `despesa_versao_id`
-- é a versão do modelo que valia (o rateio da conta é o dela). `despesa_aprovacao_id`: a aprovação do modelo que a conta
-- gerada herdou (H3); sem ela, a conta gerada segue a aprovação de sempre.
CREATE TABLE fin_conta_pagar_despesa_fixa (
  conta_id              integer PRIMARY KEY REFERENCES fin_conta_pagar (id),
  despesa_id            integer NOT NULL REFERENCES fin_despesa_fixa (id),
  mes                   date NOT NULL CHECK (mes >= date '2020-01-01' AND extract(day FROM mes) = 1),
  despesa_versao_id     bigint NOT NULL REFERENCES fin_despesa_fixa_versao (id),
  automatica            boolean NOT NULL,
  despesa_aprovacao_id  bigint REFERENCES fin_despesa_fixa_aprovacao (id),
  -- O que a pessoa mandou ao lançar à mão (null = o do modelo): o reenvio com a mesma chave é comparado com isto, nunca com o
  -- modelo de agora (revisão do PR 771, L4).
  valor_enviado         bigint CHECK (valor_enviado BETWEEN 1 AND 100000000000),
  vencimento_enviado    date,
  CONSTRAINT fin_conta_pagar_despesa_fixa_mes UNIQUE (despesa_id, mes),
  CONSTRAINT fin_conta_pagar_despesa_fixa_aprovacao CHECK (automatica OR despesa_aprovacao_id IS NULL),
  CONSTRAINT fin_conta_pagar_despesa_fixa_enviado CHECK (NOT automatica OR (valor_enviado IS NULL AND vencimento_enviado IS NULL))
);
CREATE TRIGGER fin_conta_pagar_despesa_fixa_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_despesa_fixa_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_despesa_fixa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O mês que o worker não conseguiu gerar: o aviso aos sócios, ao administrador, ao financeiro e ao programador, um por modelo
-- e mês (o erro técnico fica aqui; o aviso diz só o que fazer).
CREATE TABLE fin_despesa_fixa_falha (
  despesa_id  integer NOT NULL REFERENCES fin_despesa_fixa (id),
  mes         date NOT NULL CHECK (extract(day FROM mes) = 1),
  erro        text NOT NULL CHECK (length(erro) BETWEEN 1 AND 500),
  aviso_id    bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (despesa_id, mes)
);
CREATE TRIGGER fin_despesa_fixa_falha_imutavel BEFORE UPDATE OR DELETE ON fin_despesa_fixa_falha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_despesa_fixa_falha_sem_truncate BEFORE TRUNCATE ON fin_despesa_fixa_falha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- regras no banco

-- O primeiro dia do mês de hoje na loja.
CREATE FUNCTION fin_mes_da_loja(p_unidade integer) RETURNS date LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT date_trunc('month', (clock_timestamp() AT TIME ZONE u.fuso_horario))::date FROM public.unidade u WHERE u.id = p_unidade
$$;

-- O vencimento da despesa no mês: o dia do modelo ou, no mês sem esse dia, o último dia do mês.
CREATE FUNCTION fin_vencimento_no_mes(p_mes date, p_dia smallint) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (p_mes + make_interval(days => least(p_dia::int, extract(day FROM (p_mes + interval '1 month' - interval '1 day'))::int) - 1))::date
$$;

-- Versão nova do modelo: travado (uma mudança por vez), em ordem, só READ COMMITTED; categoria de segundo nível ativa e de
-- custo, despesa ou investimento (a que já estava continua aceita, como na conta); fornecedor ativo; quem grava tem o cargo; e
-- o "repetir" ligado agora (ou com outro "desde") começa no mês de hoje ou depois, até 24 meses à frente: ligar de novo nunca
-- gera os meses que passaram desligados.
CREATE FUNCTION fin_despesa_fixa_versao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  modelo fin_despesa_fixa;
  cat fin_categoria;
  anterior fin_despesa_fixa_versao;
  mes_atual date;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A despesa fixa só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO modelo FROM fin_despesa_fixa WHERE id = NEW.despesa_id FOR UPDATE;
  IF NEW.versao <> coalesce((SELECT max(versao) FROM fin_despesa_fixa_versao WHERE despesa_id = NEW.despesa_id), 0) + 1 THEN
    RAISE EXCEPTION 'Versão da despesa fixa fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fin_pode_lancar_despesa_fixa(NEW.por, modelo.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios e o administrador lançam e mudam as despesas fixas.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO anterior FROM fin_despesa_fixa_versao WHERE despesa_id = NEW.despesa_id AND versao = NEW.versao - 1;
  SELECT * INTO cat FROM fin_categoria WHERE id = NEW.categoria_id;
  IF cat.pai_id IS NULL OR cat.tipo NOT IN ('custo', 'despesa', 'investimento')
     OR (NOT cat.ativa AND NEW.categoria_id IS DISTINCT FROM anterior.categoria_id) THEN
    RAISE EXCEPTION 'Escolha uma categoria ativa de custo, despesa ou investimento (não um grupo).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.fornecedor_id IS NOT NULL AND NEW.fornecedor_id IS DISTINCT FROM anterior.fornecedor_id
     AND NOT EXISTS (SELECT 1 FROM fornecedor WHERE id = NEW.fornecedor_id AND ativo) THEN
    RAISE EXCEPTION 'Fornecedor desativado ou não encontrado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.repetir AND (anterior.id IS NULL OR NOT anterior.repetir OR anterior.desde IS DISTINCT FROM NEW.desde) THEN
    mes_atual := fin_mes_da_loja(modelo.unidade_id);
    IF NEW.desde < mes_atual OR NEW.desde > (mes_atual + interval '24 months')::date THEN
      RAISE EXCEPTION 'O "repetir todo mês" começa neste mês ou depois (até 2 anos à frente).' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_despesa_fixa_versao_regra BEFORE INSERT ON fin_despesa_fixa_versao FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_versao_regra();

-- O rateio só entra junto da sua versão (na mesma transação).
CREATE FUNCTION fin_despesa_fixa_rateio_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_despesa_fixa_versao WHERE id = NEW.versao_id AND xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'O rateio entra junto da versão da despesa fixa.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_despesa_fixa_rateio_regra BEFORE INSERT ON fin_despesa_fixa_rateio FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_rateio_regra();

-- No fim da transação: o rateio da versão soma 100% (ou não tem linha nenhuma). Pela versão e pela linha do rateio (quem
-- antecipa as conferências depois da primeira linha não acrescenta outra fora da soma).
CREATE FUNCTION fin_despesa_fixa_rateio_soma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v bigint;
  n integer;
  soma bigint;
BEGIN
  IF TG_TABLE_NAME = 'fin_despesa_fixa_versao' THEN
    v := NEW.id;
  ELSE
    v := NEW.versao_id;
  END IF;
  SELECT count(*), coalesce(sum(centesimos), 0) INTO n, soma FROM public.fin_despesa_fixa_rateio WHERE versao_id = v;
  IF n > 0 AND soma <> 10000 THEN
    RAISE EXCEPTION 'O rateio entre as frentes soma 100%%.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_despesa_fixa_versao_rateio_soma AFTER INSERT ON fin_despesa_fixa_versao
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_rateio_soma();
CREATE CONSTRAINT TRIGGER fin_despesa_fixa_rateio_soma AFTER INSERT ON fin_despesa_fixa_rateio
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_rateio_soma();

-- O modelo nunca fica sem versão: conferido no fim da transação que o criou.
CREATE FUNCTION fin_despesa_fixa_tem_versao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_despesa_fixa_versao WHERE despesa_id = NEW.id) THEN
    RAISE EXCEPTION 'A despesa fixa nasce com a primeira versão.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_despesa_fixa_tem_versao AFTER INSERT ON fin_despesa_fixa
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_tem_versao();

-- A aprovação do modelo: travado, só READ COMMITTED; a versão é a que vale; quem aprova tem o cargo (a mesma lista da conta,
-- 0200) e não criou o modelo nem gravou versão dele.
CREATE FUNCTION fin_despesa_fixa_aprovacao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  modelo fin_despesa_fixa;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A despesa fixa só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO modelo FROM fin_despesa_fixa WHERE id = NEW.despesa_id FOR UPDATE;
  IF NEW.versao IS DISTINCT FROM (SELECT max(versao) FROM fin_despesa_fixa_versao WHERE despesa_id = NEW.despesa_id) THEN
    RAISE EXCEPTION 'A despesa fixa mudou: aprove a versão que vale agora.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fin_pode_aprovar_conta(NEW.por, modelo.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios aprovam a despesa fixa.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.por = modelo.criado_por OR EXISTS (SELECT 1 FROM fin_despesa_fixa_versao WHERE despesa_id = NEW.despesa_id AND por = NEW.por) THEN
    RAISE EXCEPTION 'Quem lançou ou mudou a despesa fixa não a aprova: peça a outro sócio.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_despesa_fixa_aprovacao_regra BEFORE INSERT ON fin_despesa_fixa_aprovacao FOR EACH ROW EXECUTE FUNCTION fin_despesa_fixa_aprovacao_regra();

-- A ligação da conta com o modelo e o mês: a conta nasce nesta transação, com a origem "despesa_fixa" e a primeira versão já
-- gravada, na loja do modelo; a versão do modelo é a que vale (o modelo travado); a competência da conta é o mês; a
-- categoria, o fornecedor e a descrição são os do modelo. A gerada pelo "repetir" tem também o valor do modelo, uma parcela no
-- vencimento do mês, o "repetir" ligado desde aquele mês ou antes, e a aprovação herdada é a da versão que vale.
CREATE FUNCTION fin_conta_pagar_despesa_fixa_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  modelo fin_despesa_fixa;
  dv fin_despesa_fixa_versao;
  cv fin_conta_pagar_versao;
  parcela fin_conta_pagar_parcela;
BEGIN
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id AND xmin = pg_current_xact_id()::xid;
  IF conta.id IS NULL OR conta.origem <> 'despesa_fixa' THEN
    RAISE EXCEPTION 'A ligação com a despesa fixa nasce junto da conta, com a origem "despesa_fixa".' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO modelo FROM fin_despesa_fixa WHERE id = NEW.despesa_id FOR UPDATE;
  IF modelo.unidade_id IS DISTINCT FROM conta.unidade_id THEN
    RAISE EXCEPTION 'A despesa fixa é de outra loja.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO dv FROM fin_despesa_fixa_versao WHERE despesa_id = NEW.despesa_id ORDER BY versao DESC LIMIT 1;
  IF dv.id IS DISTINCT FROM NEW.despesa_versao_id THEN
    RAISE EXCEPTION 'A despesa fixa mudou: a conta do mês é da versão que vale agora.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO cv FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id AND versao = 1;
  IF cv.id IS NULL OR cv.competencia <> NEW.mes OR cv.categoria_id <> dv.categoria_id OR cv.fornecedor_id IS DISTINCT FROM dv.fornecedor_id OR cv.descricao <> dv.descricao THEN
    RAISE EXCEPTION 'A conta do mês tem a categoria, o fornecedor e a descrição da despesa fixa, e o mês como competência.' USING ERRCODE = 'check_violation';
  END IF;
  -- O worker só grava a conta do "repetir" (revisão do PR 771, L2).
  IF current_user = 'erp_worker' AND NOT NEW.automatica THEN
    RAISE EXCEPTION 'O worker só grava a conta da despesa fixa gerada pelo "repetir".' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.automatica THEN
    -- Só do mês anterior ao seguinte (revisão do PR 771, L1): o "repetir" nunca lança meses distantes.
    IF NEW.mes < (fin_mes_da_loja(conta.unidade_id) - interval '1 month')::date OR NEW.mes > (fin_mes_da_loja(conta.unidade_id) + interval '1 month')::date THEN
      RAISE EXCEPTION 'A conta do "repetir" é só do mês anterior até o mês seguinte.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO parcela FROM fin_conta_pagar_parcela WHERE versao_id = cv.id AND numero = 1;
    IF NOT dv.repetir OR dv.desde > NEW.mes OR cv.valor_centavos <> dv.valor_centavos OR cv.parcelas <> 1
       OR parcela.vencimento IS DISTINCT FROM fin_vencimento_no_mes(NEW.mes, dv.dia_vencimento) OR parcela.linha_digitavel IS NOT NULL THEN
      RAISE EXCEPTION 'A conta gerada pelo "repetir" é igual à despesa fixa daquele mês.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.despesa_aprovacao_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM fin_despesa_fixa_aprovacao a WHERE a.id = NEW.despesa_aprovacao_id AND a.despesa_id = NEW.despesa_id AND a.versao = dv.versao) THEN
      RAISE EXCEPTION 'A aprovação herdada é a da versão da despesa fixa que vale.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_despesa_fixa_regra BEFORE INSERT ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_despesa_fixa_regra();

-- A conta com a origem "despesa_fixa" nasce com a ligação (no fim da transação).
CREATE FUNCTION fin_conta_pagar_despesa_fixa_tem_ligacao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.origem = 'despesa_fixa' AND NOT EXISTS (SELECT 1 FROM public.fin_conta_pagar_despesa_fixa WHERE conta_id = NEW.id) THEN
    RAISE EXCEPTION 'A conta da despesa fixa nasce ligada ao modelo e ao mês.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_despesa_fixa_tem_ligacao AFTER INSERT ON fin_conta_pagar
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_despesa_fixa_tem_ligacao();

-- ---------------------------------------------------------------- o worker

-- O worker passa a gravar também a conta da despesa fixa (a do "repetir"); continua recusado em qualquer outra (revisão do PR
-- 768, L2).
CREATE OR REPLACE FUNCTION fin_conta_pagar_worker_so_compra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  origem text;
  conta integer;
BEGIN
  IF current_user <> 'erp_worker' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar' THEN
    origem := NEW.origem;
  ELSIF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
    SELECT c.origem INTO origem FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE v.id = NEW.versao_id;
  ELSE
    SELECT c.origem INTO origem FROM fin_conta_pagar c WHERE c.id = NEW.conta_id;
  END IF;
  IF origem IS NULL OR origem NOT IN ('compra', 'despesa_fixa') THEN
    RAISE EXCEPTION 'O worker só grava a conta da compra recebida e a da despesa fixa.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Na conta da despesa fixa lançada à mão, o worker não grava versão, parcela nem cancelamento (revisão do PR 771, L2).
  IF origem = 'despesa_fixa' AND TG_TABLE_NAME <> 'fin_conta_pagar' THEN
    IF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
      SELECT v.conta_id INTO conta FROM fin_conta_pagar_versao v WHERE v.id = NEW.versao_id;
    ELSE
      conta := NEW.conta_id;
    END IF;
  END IF;
  IF origem = 'despesa_fixa' AND EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa l WHERE l.conta_id = conta AND NOT l.automatica) THEN
    RAISE EXCEPTION 'O worker não mexe na conta da despesa fixa lançada à mão.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- A aprovação que o worker grava é só a herdada do modelo (H3): a conta gerada pelo "repetir", na versão 1, por quem aprovou a
-- versão do modelo que ela herdou. Qualquer outra aprovação é da gestão (uma pessoa que aprova).
CREATE FUNCTION fin_conta_pagar_aprovacao_do_worker() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user <> 'erp_worker' THEN
    RETURN NEW;
  END IF;
  IF NEW.versao <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.fin_conta_pagar_despesa_fixa l JOIN public.fin_despesa_fixa_aprovacao a ON a.id = l.despesa_aprovacao_id
    WHERE l.conta_id = NEW.conta_id AND l.automatica AND a.por = NEW.por) THEN
    RAISE EXCEPTION 'O worker só grava a aprovação herdada da despesa fixa.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_aprovacao_do_worker BEFORE INSERT ON fin_conta_pagar_aprovacao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_aprovacao_do_worker();

-- ---------------------------------------------------------------- a compra que demora a virar conta (revisão do PR 771, B1)

-- A compra com valor que passa de 24 horas (desde que passou a ter valor) sem virar conta: um aviso por entrada. A compra
-- continua na fila (o aviso diz para não lançar à mão). Separado do aviso das 3 falhas (`fin_compra_falha_aviso`, 0212), que
-- tira a compra da fila.
CREATE TABLE fin_compra_demora_aviso (
  movimento_id bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  aviso_id     bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_compra_demora_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_compra_demora_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_demora_aviso_sem_truncate BEFORE TRUNCATE ON fin_compra_demora_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O aviso da compra que demora sai sozinho quando a conta dela nasce, quando a entrada é desfeita, ou quando vem o aviso das 3
-- falhas daquela entrada (que manda lançar à mão; revisão do PR 771, 2ª rodada, L1).
CREATE FUNCTION fin_compra_demora_resolvida_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT c.criado_em FROM fin_conta_pagar_compra k JOIN fin_conta_pagar c ON c.id = k.conta_id WHERE k.movimento_id = d.movimento_id),
    (SELECT min(x.criado_em) FROM estoque_movimento x WHERE x.estorno_de = d.movimento_id),
    (SELECT f.em FROM fin_compra_falha_aviso f WHERE f.movimento_id = d.movimento_id))
  FROM fin_compra_demora_aviso d WHERE d.aviso_id = aviso
$$;

-- O aviso de falha se resolve sozinho quando a conta daquele mês nasce (à mão ou pelo worker).
CREATE FUNCTION fin_despesa_fixa_falha_resolvida_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.criado_em FROM fin_despesa_fixa_falha f
  JOIN fin_conta_pagar_despesa_fixa l ON l.despesa_id = f.despesa_id AND l.mes = f.mes
  JOIN fin_conta_pagar c ON c.id = l.conta_id
  WHERE f.aviso_id = aviso
$$;
