-- 0070: conta do cliente da loja online e descontos no delivery (E26 parte 2, decisão 0053; RC-21, RC-08, RC-13 §3a).
-- Só adiciona. Nenhuma tabela daqui cria pedido, ticket, reserva ou baixa (o pedido online é da E27).
--
-- Dados pessoais mínimos (LGPD): TODO dado pessoal da conta fica em cliente_dados (nome, e-mail, telefone, último
-- endereço e último carrinho) e nos vínculos (funcionário e convênio). Na exclusão a pedido, essas linhas são APAGADAS
-- de verdade (é a exceção ao "nada se apaga" do RC-17, prevista no RC-21 §5a: ficam só registros sem identificar a
-- pessoa). O histórico do que aconteceu fica em cliente_evento, sem nenhum dado pessoal.

-- A identidade da conta: sem dado pessoal. Só inserção.
CREATE TABLE cliente_conta (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criada_em timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- A conta apagada a pedido do cliente (uma vez só). Só inserção.
CREATE TABLE cliente_conta_fim (
  conta_id integer PRIMARY KEY REFERENCES cliente_conta (id),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Os dados pessoais (os únicos). Muda quando o cliente muda; some na exclusão.
CREATE TABLE cliente_dados (
  conta_id      integer PRIMARY KEY REFERENCES cliente_conta (id),
  nome          text NOT NULL CHECK (length(nome) BETWEEN 2 AND 80 AND nome !~ '[[:cntrl:]]' AND nome = btrim(nome)),
  -- Em minúsculas: é por ele que chega o código de entrada (RC-21 §6). Um e-mail por conta.
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 6 AND 120 AND email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$'),
  -- DDD + número, só dígitos (10 ou 11).
  telefone      text NOT NULL CHECK (telefone ~ '^[1-9][0-9]{9,10}$'),
  endereco      jsonb CHECK (endereco IS NULL OR (jsonb_typeof(endereco) = 'object' AND octet_length(endereco::text) <= 1000)),
  carrinho      jsonb CHECK (carrinho IS NULL OR (jsonb_typeof(carrinho) = 'array' AND octet_length(carrinho::text) <= 16000)),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Aceites (texto e versão), sem dado pessoal. Só inserção.
CREATE TABLE cliente_aceite (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id integer NOT NULL REFERENCES cliente_conta (id),
  tipo     text NOT NULL CHECK (tipo IN ('conta')),
  versao   text NOT NULL CHECK (versao ~ '^[0-9a-z.-]{1,20}$'),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cliente_aceite_conta ON cliente_aceite (conta_id, id);

-- O que aconteceu na conta, sem o dado (RC-21 §5a: "toda mudança fica registrada, sem gravar o dado em claro").
CREATE TABLE cliente_evento (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id integer NOT NULL REFERENCES cliente_conta (id),
  tipo     text NOT NULL CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram', 'endereco_mudou',
    'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_ligado', 'convenio_desligado',
    'convenio_errou', 'apagada')),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cliente_evento_conta ON cliente_evento (conta_id, tipo, em);

CREATE TRIGGER cliente_conta_so_insercao BEFORE UPDATE OR DELETE ON cliente_conta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_conta_sem_truncate BEFORE TRUNCATE ON cliente_conta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_conta_fim_so_insercao BEFORE UPDATE OR DELETE ON cliente_conta_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_conta_fim_sem_truncate BEFORE TRUNCATE ON cliente_conta_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_aceite_so_insercao BEFORE UPDATE OR DELETE ON cliente_aceite FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_aceite_sem_truncate BEFORE TRUNCATE ON cliente_aceite FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_evento_so_insercao BEFORE UPDATE OR DELETE ON cliente_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_evento_sem_truncate BEFORE TRUNCATE ON cliente_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Código de entrada (6 números, poucos minutos, limite de tentativas). Só o resumo do e-mail e do código. Apagado na
-- exclusão (pelo resumo do e-mail) e quando fica velho.
CREATE TABLE cliente_codigo (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_resumo  bytea NOT NULL CHECK (octet_length(email_resumo) = 32),
  codigo_resumo bytea NOT NULL CHECK (octet_length(codigo_resumo) = 32),
  criado_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em     timestamptz NOT NULL,
  tentativas    smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 5),
  usado_em      timestamptz,
  CONSTRAINT cliente_codigo_prazo CHECK (expira_em > criado_em)
);
CREATE INDEX cliente_codigo_email ON cliente_codigo (email_resumo, id DESC);

-- Aparelhos logados (o segredo fica no cookie; aqui, só o resumo). Encerrar = marcar a hora.
CREATE TABLE cliente_sessao (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id     integer NOT NULL REFERENCES cliente_conta (id),
  resumo       bytea NOT NULL UNIQUE CHECK (octet_length(resumo) = 32),
  criada_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em    timestamptz NOT NULL,
  encerrada_em timestamptz,
  CONSTRAINT cliente_sessao_prazo CHECK (expira_em > criada_em)
);
CREATE INDEX cliente_sessao_conta ON cliente_sessao (conta_id) WHERE encerrada_em IS NULL;

-- Funcionário que ligou a conta ao cadastro dele (desconto de funcionário no delivery, RC-13 §3a). Uma conta por
-- funcionário. Apagado ao desligar e na exclusão (o evento fica).
CREATE TABLE cliente_funcionario (
  conta_id   integer PRIMARY KEY REFERENCES cliente_conta (id),
  usuario_id integer NOT NULL UNIQUE REFERENCES usuario (id),
  ligado_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Pessoa de um convênio de empresa que ligou a conta (decisão 0047, canal delivery). Uma conta por pessoa da lista.
CREATE TABLE cliente_convenio (
  conta_id    integer PRIMARY KEY REFERENCES cliente_conta (id),
  convenio_id integer NOT NULL REFERENCES convenio (id),
  pessoa_id   integer NOT NULL UNIQUE REFERENCES convenio_pessoa (id),
  ligado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
