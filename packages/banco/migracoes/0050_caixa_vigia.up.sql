-- E18 parte 3 (decisão 0039): autorização pelo celular do gerente e alertas de padrão do caixa.
-- Só adiciona; tudo só por inserção (RC-17).

-- O caixa pede autorização (sangria, suprimento, estorno, desconto) sem a pessoa ao lado: o pedido chega
-- ao celular do gerente e do supervisor do turno. Vale por pouco tempo e para aquela operação exata.
CREATE TABLE caixa_autorizacao_pedido (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  sessao_id   integer NOT NULL REFERENCES caixa_sessao (id),
  pedido_por  integer NOT NULL REFERENCES usuario (id),
  operacao    text NOT NULL CHECK (operacao ~ '^[a-z_]{3,40}$'),
  -- A operação exata (valor, pagamento, pedido...): o uso só vale se for igual.
  contexto    jsonb NOT NULL CHECK (jsonb_typeof(contexto) = 'object' AND length(contexto::text) <= 4000),
  resumo      text NOT NULL CHECK (length(btrim(resumo)) BETWEEN 3 AND 300 AND resumo !~ '[[:cntrl:]]'),
  chave       text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em   timestamptz NOT NULL,
  CONSTRAINT caixa_autorizacao_pedido_prazo CHECK (expira_em > criado_em AND expira_em <= criado_em + interval '1 hour')
);
CREATE INDEX caixa_autorizacao_pedido_unidade ON caixa_autorizacao_pedido (unidade_id, expira_em);
CREATE TRIGGER caixa_autorizacao_pedido_imutavel BEFORE UPDATE OR DELETE ON caixa_autorizacao_pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_autorizacao_pedido_sem_truncate BEFORE TRUNCATE ON caixa_autorizacao_pedido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A resposta: uma por pedido, de outra pessoa, antes de vencer.
CREATE TABLE caixa_autorizacao_resposta (
  pedido_id integer PRIMARY KEY REFERENCES caixa_autorizacao_pedido (id),
  aprovado  boolean NOT NULL,
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION caixa_autorizacao_resposta_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  SELECT pedido_por, expira_em INTO p FROM caixa_autorizacao_pedido WHERE id = NEW.pedido_id;
  IF NEW.por = p.pedido_por THEN
    RAISE EXCEPTION 'Quem pede não autoriza o próprio pedido.';
  END IF;
  IF NEW.em > p.expira_em THEN
    RAISE EXCEPTION 'O pedido de autorização venceu.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_autorizacao_resposta_regra BEFORE INSERT ON caixa_autorizacao_resposta FOR EACH ROW EXECUTE FUNCTION caixa_autorizacao_resposta_regra();
CREATE TRIGGER caixa_autorizacao_resposta_imutavel BEFORE UPDATE OR DELETE ON caixa_autorizacao_resposta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_autorizacao_resposta_sem_truncate BEFORE TRUNCATE ON caixa_autorizacao_resposta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Uma autorização aprovada vale uma vez só, gravada na mesma transação da operação que a usou (o alvo diz
-- qual: o movimento da sangria, o desconto, o pagamento estornado).
CREATE TABLE caixa_autorizacao_uso (
  pedido_id integer PRIMARY KEY REFERENCES caixa_autorizacao_resposta (pedido_id),
  alvo_tipo text NOT NULL CHECK (alvo_tipo ~ '^[a-z_]{3,40}$'),
  alvo_id   text NOT NULL CHECK (length(alvo_id) BETWEEN 1 AND 40),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION caixa_autorizacao_uso_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM caixa_autorizacao_resposta WHERE pedido_id = NEW.pedido_id AND aprovado) THEN
    RAISE EXCEPTION 'Autorização não aprovada.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_autorizacao_uso_regra BEFORE INSERT ON caixa_autorizacao_uso FOR EACH ROW EXECUTE FUNCTION caixa_autorizacao_uso_regra();
CREATE TRIGGER caixa_autorizacao_uso_imutavel BEFORE UPDATE OR DELETE ON caixa_autorizacao_uso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_autorizacao_uso_sem_truncate BEFORE TRUNCATE ON caixa_autorizacao_uso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Alertas de padrão (diferença repetida, muitos descontos, caixa aberto demais...): cada fato alerta uma vez
-- (a chave diz o quê: o operador e o dia, a sessão, o pedido).
CREATE TABLE caixa_vigia_alerta (
  tipo     text NOT NULL CHECK (tipo ~ '^[a-z_]{3,40}$'),
  chave    text NOT NULL CHECK (length(chave) BETWEEN 1 AND 100),
  em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tipo, chave)
);
CREATE TRIGGER caixa_vigia_alerta_imutavel BEFORE UPDATE OR DELETE ON caixa_vigia_alerta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_vigia_alerta_sem_truncate BEFORE TRUNCATE ON caixa_vigia_alerta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
