-- E18 parte 2 (decisão 0039): cofre e envelopes. Só adiciona; tudo só por inserção (RC-17).
-- Cada sangria e o dinheiro que sai da gaveta no fechamento vão num envelope numerado (o número vem
-- impresso no envelope). O gerente reconta às cegas depois, e o sistema compara.

CREATE TABLE caixa_envelope (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id      integer NOT NULL REFERENCES unidade (id),
  numero          text NOT NULL CHECK (numero ~ '^[0-9A-Za-z-]{1,20}$'),
  sessao_id       integer NOT NULL REFERENCES caixa_sessao (id),
  origem          text NOT NULL CHECK (origem IN ('sangria', 'fechamento')),
  movimento_id    integer UNIQUE REFERENCES caixa_movimento (id),
  -- O que o operador diz que pôs no envelope (sangria: o valor; fechamento: contado - troco que fica).
  valor_centavos  integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT caixa_envelope_origem CHECK ((origem = 'sangria') = (movimento_id IS NOT NULL))
);
-- O mesmo número não se repete na loja (envelope reaproveitado é sinal de troca).
CREATE UNIQUE INDEX caixa_envelope_numero ON caixa_envelope (unidade_id, upper(numero));
CREATE UNIQUE INDEX caixa_envelope_fechamento ON caixa_envelope (sessao_id) WHERE origem = 'fechamento';
CREATE TRIGGER caixa_envelope_imutavel BEFORE UPDATE OR DELETE ON caixa_envelope FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_envelope_sem_truncate BEFORE TRUNCATE ON caixa_envelope FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Recontagem do gerente, às cegas (não vê o valor do envelope antes de gravar). Uma por envelope.
CREATE TABLE caixa_envelope_recontagem (
  envelope_id     integer PRIMARY KEY REFERENCES caixa_envelope (id),
  encontrado      boolean NOT NULL,
  contado_centavos integer NOT NULL CHECK (contado_centavos BETWEEN 0 AND 100000000),
  contado_detalhe jsonb NOT NULL CHECK (jsonb_typeof(contado_detalhe) = 'object'),
  diferenca_centavos integer NOT NULL,
  observacao      text CHECK (length(btrim(observacao)) BETWEEN 3 AND 500 AND observacao !~ '[[:cntrl:]]'),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT caixa_envelope_recontagem_sumiu CHECK (encontrado OR contado_centavos = 0),
  CONSTRAINT caixa_envelope_recontagem_explica CHECK (diferenca_centavos = 0 OR observacao IS NOT NULL)
);

-- Quem fechou, fez ou autorizou a sangria não reconta o envelope; a diferença é sempre a conta certa.
CREATE FUNCTION caixa_envelope_recontagem_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
  SELECT en.valor_centavos, s.operador_id, en.por, m.autorizado_por INTO e
    FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id LEFT JOIN caixa_movimento m ON m.id = en.movimento_id
    WHERE en.id = NEW.envelope_id;
  IF NEW.por = e.operador_id OR NEW.por = e.por THEN
    RAISE EXCEPTION 'Quem fechou o caixa não reconta o próprio envelope.';
  END IF;
  IF NEW.por = e.autorizado_por THEN
    RAISE EXCEPTION 'Quem autorizou a sangria não reconta o envelope dela.';
  END IF;
  IF (NOT NEW.encontrado AND NEW.contado_detalhe <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Envelope não encontrado não tem contagem.';
  END IF;
  IF NEW.diferenca_centavos <> NEW.contado_centavos - e.valor_centavos THEN
    RAISE EXCEPTION 'Diferença da recontagem não confere.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_envelope_recontagem_regra BEFORE INSERT ON caixa_envelope_recontagem FOR EACH ROW EXECUTE FUNCTION caixa_envelope_recontagem_regra();
CREATE TRIGGER caixa_envelope_recontagem_imutavel BEFORE UPDATE OR DELETE ON caixa_envelope_recontagem FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_envelope_recontagem_sem_truncate BEFORE TRUNCATE ON caixa_envelope_recontagem FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Sangria além do esperado agora entra (com teto de 10 vezes o limite da gaveta): o esperado pode ficar
-- negativo. A apuração aceita a faixa inteira de um inteiro.
ALTER TABLE caixa_apuracao DROP CONSTRAINT caixa_apuracao_esperado_centavos_check;
ALTER TABLE caixa_apuracao ADD CONSTRAINT caixa_apuracao_esperado_centavos_check CHECK (esperado_centavos BETWEEN -2000000000 AND 2000000000);
ALTER TABLE caixa_apuracao DROP CONSTRAINT caixa_apuracao_diferenca_centavos_check;
ALTER TABLE caixa_apuracao ADD CONSTRAINT caixa_apuracao_diferenca_centavos_check CHECK (diferenca_centavos BETWEEN -2000000000 AND 2000000000);
