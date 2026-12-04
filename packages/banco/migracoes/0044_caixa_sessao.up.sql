-- E17 parte 1 (RC-13 §1, §4; decisão 0038): sessão de caixa. Só adiciona; tudo só por inserção (RC-17),
-- menos o fechamento da sessão, que é gravado uma vez só (de vazio para a hora) e nada mais muda.
-- Dinheiro sempre em centavos inteiros.

-- Terminal = o computador do caixa ("Caixa 1"). O primeiro de cada loja nasce sozinho.
CREATE TABLE caixa_terminal (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  nome       text NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 30 AND nome !~ '[[:cntrl:]]'),
  por        integer REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX caixa_terminal_nome ON caixa_terminal (unidade_id, lower(btrim(nome)));
CREATE TRIGGER caixa_terminal_imutavel BEFORE UPDATE OR DELETE ON caixa_terminal FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_terminal_sem_truncate BEFORE TRUNCATE ON caixa_terminal FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Terminal desativado e reativado (nome errado, computador que saiu): vale o último evento; desativado
-- some da abertura; o histórico fica.
CREATE TABLE caixa_terminal_estado (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  terminal_id integer NOT NULL REFERENCES caixa_terminal (id),
  ativo       boolean NOT NULL,
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX caixa_terminal_estado_ultimo ON caixa_terminal_estado (terminal_id, id DESC);
CREATE TRIGGER caixa_terminal_estado_imutavel BEFORE UPDATE OR DELETE ON caixa_terminal_estado FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_terminal_estado_sem_truncate BEFORE TRUNCATE ON caixa_terminal_estado FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Ajustes do caixa por loja (vale a última linha): limite de dinheiro na gaveta e a lista de conferência
-- do início do turno (RC-13 §1, ideia nº 2).
CREATE TABLE caixa_config (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id           integer NOT NULL REFERENCES unidade (id),
  limite_gaveta_centavos integer NOT NULL CHECK (limite_gaveta_centavos BETWEEN 1000 AND 100000000),
  checklist            jsonb NOT NULL CHECK (jsonb_typeof(checklist) = 'array' AND jsonb_array_length(checklist) <= 30),
  por                  integer NOT NULL REFERENCES usuario (id),
  em                   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX caixa_config_unidade ON caixa_config (unidade_id, id DESC);
CREATE TRIGGER caixa_config_imutavel BEFORE UPDATE OR DELETE ON caixa_config FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_config_sem_truncate BEFORE TRUNCATE ON caixa_config FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Uma sessão por operador e por terminal (índices únicos enquanto aberta). Fundo de troco contado por
-- cédula e moeda ({"20000": 1, "500": 4}); a diferença para o que ficou no último fechamento do terminal
-- é gravada e, se houver, exige justificativa.
CREATE TABLE caixa_sessao (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id          integer NOT NULL REFERENCES unidade (id),
  terminal_id         integer NOT NULL REFERENCES caixa_terminal (id),
  operador_id         integer NOT NULL REFERENCES usuario (id),
  aberta_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  fundo_centavos      integer NOT NULL CHECK (fundo_centavos BETWEEN 0 AND 100000000),
  fundo_detalhe       jsonb NOT NULL CHECK (jsonb_typeof(fundo_detalhe) = 'object'),
  -- O que o último fechamento deixou na gaveta deste terminal (nulo: primeira abertura do terminal).
  anterior_centavos   integer CHECK (anterior_centavos BETWEEN 0 AND 100000000),
  justificativa       text CHECK (length(btrim(justificativa)) BETWEEN 3 AND 300 AND justificativa !~ '[[:cntrl:]]'),
  -- Itens da lista de conferência como estavam na abertura, todos conferidos.
  checklist           jsonb NOT NULL CHECK (jsonb_typeof(checklist) = 'array'),
  chave               text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  fechada_em          timestamptz,
  CONSTRAINT caixa_sessao_fecha_depois CHECK (fechada_em IS NULL OR fechada_em >= aberta_em),
  CONSTRAINT caixa_sessao_justifica CHECK (
    anterior_centavos IS NULL OR anterior_centavos = fundo_centavos OR justificativa IS NOT NULL)
);
CREATE UNIQUE INDEX caixa_sessao_terminal_aberta ON caixa_sessao (terminal_id) WHERE fechada_em IS NULL;
CREATE UNIQUE INDEX caixa_sessao_operador_aberta ON caixa_sessao (operador_id) WHERE fechada_em IS NULL;
CREATE INDEX caixa_sessao_terminal ON caixa_sessao (terminal_id, id DESC);

-- Só o fechamento muda a sessão, uma vez (vazio -> hora); nada mais.
CREATE FUNCTION caixa_sessao_so_fecha() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Sessão de caixa não pode ser apagada (RC-17).';
  END IF;
  IF OLD.fechada_em IS NOT NULL OR NEW.fechada_em IS NULL
     OR (to_jsonb(NEW) - 'fechada_em') IS DISTINCT FROM (to_jsonb(OLD) - 'fechada_em') THEN
    RAISE EXCEPTION 'A sessão de caixa só muda uma vez, ao fechar (RC-17).';
  END IF;
  -- Só fecha com a contagem gravada (o "deixado" é a base da próxima abertura do terminal).
  IF NOT EXISTS (SELECT 1 FROM caixa_fechamento f WHERE f.sessao_id = OLD.id) THEN
    RAISE EXCEPTION 'A sessão de caixa só fecha com a contagem do fechamento.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_sessao_imutavel BEFORE UPDATE OR DELETE ON caixa_sessao FOR EACH ROW EXECUTE FUNCTION caixa_sessao_so_fecha();
CREATE TRIGGER caixa_sessao_sem_truncate BEFORE TRUNCATE ON caixa_sessao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Sangria (tirar dinheiro da gaveta) e suprimento (pôr troco), sempre com motivo e quem autorizou.
CREATE TABLE caixa_movimento (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sessao_id      integer NOT NULL REFERENCES caixa_sessao (id),
  tipo           text NOT NULL CHECK (tipo IN ('sangria', 'suprimento')),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  autorizado_por integer NOT NULL REFERENCES usuario (id),
  chave          text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX caixa_movimento_sessao ON caixa_movimento (sessao_id, id);

-- Sangria, suprimento e fechamento só em sessão aberta; o fechamento é do próprio operador.
CREATE FUNCTION caixa_sessao_aberta() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT operador_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF TG_TABLE_NAME = 'caixa_fechamento' AND NEW.por <> s.operador_id THEN
    RAISE EXCEPTION 'Só o operador fecha o próprio caixa.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_movimento_sessao_aberta BEFORE INSERT ON caixa_movimento FOR EACH ROW EXECUTE FUNCTION caixa_sessao_aberta();
CREATE TRIGGER caixa_movimento_imutavel BEFORE UPDATE OR DELETE ON caixa_movimento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_movimento_sem_truncate BEFORE TRUNCATE ON caixa_movimento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Fechamento da sessão (E17: contagem do dinheiro, às cegas, e o que fica de troco na gaveta; a
-- comparação, a maquininha, a justificativa e a aprovação são da E18).
CREATE TABLE caixa_fechamento (
  sessao_id         integer PRIMARY KEY REFERENCES caixa_sessao (id),
  contado_centavos  integer NOT NULL CHECK (contado_centavos BETWEEN 0 AND 100000000),
  contado_detalhe   jsonb NOT NULL CHECK (jsonb_typeof(contado_detalhe) = 'object'),
  deixado_centavos  integer NOT NULL CHECK (deixado_centavos BETWEEN 0 AND 100000000),
  deixado_detalhe   jsonb NOT NULL CHECK (jsonb_typeof(deixado_detalhe) = 'object'),
  chave             text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por               integer NOT NULL REFERENCES usuario (id),
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT caixa_fechamento_deixado CHECK (deixado_centavos <= contado_centavos)
);
CREATE TRIGGER caixa_fechamento_sessao_aberta BEFORE INSERT ON caixa_fechamento FOR EACH ROW EXECUTE FUNCTION caixa_sessao_aberta();
CREATE TRIGGER caixa_fechamento_imutavel BEFORE UPDATE OR DELETE ON caixa_fechamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_fechamento_sem_truncate BEFORE TRUNCATE ON caixa_fechamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
