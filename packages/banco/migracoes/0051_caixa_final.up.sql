-- E18 parte 4 (decisão 0039): conferência surpresa, contas abertas no fechamento e estorno de quitação da
-- conta do funcionário. Só adiciona; tudo só por inserção (RC-17).

-- Conferência surpresa: o gerente conta a gaveta de um caixa aberto, às cegas para o operador. O início é
-- gravado pelo servidor quando a contagem abre (o esperado é o daquele instante).
CREATE TABLE caixa_contagem_surpresa_inicio (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sessao_id integer NOT NULL REFERENCES caixa_sessao (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER caixa_contagem_surpresa_inicio_imutavel BEFORE UPDATE OR DELETE ON caixa_contagem_surpresa_inicio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_contagem_surpresa_inicio_sem_truncate BEFORE TRUNCATE ON caixa_contagem_surpresa_inicio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE caixa_contagem_surpresa (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sessao_id          integer NOT NULL REFERENCES caixa_sessao (id),
  contado_centavos   integer NOT NULL CHECK (contado_centavos BETWEEN 0 AND 100000000),
  contado_detalhe    jsonb NOT NULL CHECK (jsonb_typeof(contado_detalhe) = 'object'),
  esperado_centavos  integer NOT NULL CHECK (esperado_centavos BETWEEN -2000000000 AND 2000000000),
  diferenca_centavos integer NOT NULL CHECK (diferenca_centavos BETWEEN -2000000000 AND 2000000000),
  -- O esperado é o do instante em que a contagem começou (o caixa continua vendendo enquanto se conta).
  inicio_id          integer NOT NULL UNIQUE REFERENCES caixa_contagem_surpresa_inicio (id),
  inicio             timestamptz NOT NULL,
  por                integer NOT NULL REFERENCES usuario (id),
  em                 timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT caixa_contagem_surpresa_inicio CHECK (inicio <= em),
  CONSTRAINT caixa_contagem_surpresa_conta CHECK (diferenca_centavos = contado_centavos - esperado_centavos)
);
CREATE INDEX caixa_contagem_surpresa_sessao ON caixa_contagem_surpresa (sessao_id, id);
CREATE FUNCTION caixa_contagem_surpresa_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT operador_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF NEW.por = s.operador_id THEN
    RAISE EXCEPTION 'O operador não faz a contagem surpresa do próprio caixa.';
  END IF;
  -- O início é o gravado pelo servidor, da mesma pessoa e do mesmo caixa.
  IF NOT EXISTS (SELECT 1 FROM caixa_contagem_surpresa_inicio i WHERE i.id = NEW.inicio_id AND i.sessao_id = NEW.sessao_id
                 AND i.por = NEW.por AND i.em = NEW.inicio) THEN
    RAISE EXCEPTION 'Início da contagem inválido.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_contagem_surpresa_regra BEFORE INSERT ON caixa_contagem_surpresa FOR EACH ROW EXECUTE FUNCTION caixa_contagem_surpresa_regra();
CREATE TRIGGER caixa_contagem_surpresa_imutavel BEFORE UPDATE OR DELETE ON caixa_contagem_surpresa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_contagem_surpresa_sem_truncate BEFORE TRUNCATE ON caixa_contagem_surpresa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O último caixa da loja fechou com contas abertas: a pendência fica registrada (quais e por quê).
CREATE TABLE caixa_fechamento_pendencia (
  sessao_id integer PRIMARY KEY REFERENCES caixa_fechamento (sessao_id),
  pedidos   integer[] NOT NULL CHECK (cardinality(pedidos) BETWEEN 1 AND 500),
  motivo    text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER caixa_fechamento_pendencia_imutavel BEFORE UPDATE OR DELETE ON caixa_fechamento_pendencia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_fechamento_pendencia_sem_truncate BEFORE TRUNCATE ON caixa_fechamento_pendencia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Estorno de uma quitação da conta do funcionário (lançada errada): o saldo volta, o dinheiro sai da gaveta
-- de quem estorna; motivo e autorização, como o estorno de pagamento.
CREATE TABLE funcionario_quitacao_estorno (
  quitacao_id    integer PRIMARY KEY REFERENCES funcionario_conta_quitacao (id),
  sessao_id      integer NOT NULL REFERENCES caixa_sessao (id),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  autorizado_por integer NOT NULL REFERENCES usuario (id),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT funcionario_quitacao_estorno_outro CHECK (autorizado_por <> por)
);
CREATE TRIGGER funcionario_quitacao_estorno_na_sessao BEFORE INSERT ON funcionario_quitacao_estorno FOR EACH ROW EXECUTE FUNCTION caixa_recebimento_na_sessao();
CREATE TRIGGER funcionario_quitacao_estorno_imutavel BEFORE UPDATE OR DELETE ON funcionario_quitacao_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_quitacao_estorno_sem_truncate BEFORE TRUNCATE ON funcionario_quitacao_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
