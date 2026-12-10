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
    'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
    'apagada')),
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

-- Código de entrada (6 números, poucos minutos). Só o resumo do e-mail e do código. Um código novo NÃO derruba o anterior
-- que ainda vale (ninguém tira a entrada de outra pessoa pedindo códigos). As tentativas são contadas em limite_tentativa
-- (por e-mail e por e-mail com IP). Apagado na exclusão (pelo resumo do e-mail) e sempre que passa de um dia (limpeza
-- certa a cada pedido de código e a cada entrada, não por sorteio).
CREATE TABLE cliente_codigo (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_resumo  bytea NOT NULL CHECK (octet_length(email_resumo) = 32),
  codigo_resumo bytea NOT NULL CHECK (octet_length(codigo_resumo) = 32),
  -- O resumo do segredo do aparelho que pediu o código (cookie curto): quem digita o código nesse aparelho tem um limite
  -- só seu, que as tentativas de outros aparelhos e IPs não gastam.
  aparelho_resumo bytea NOT NULL CHECK (octet_length(aparelho_resumo) = 32),
  criado_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em     timestamptz NOT NULL,
  usado_em      timestamptz,
  CONSTRAINT cliente_codigo_prazo CHECK (expira_em > criado_em)
);
CREATE INDEX cliente_codigo_email ON cliente_codigo (email_resumo, id DESC);
CREATE INDEX cliente_codigo_criado ON cliente_codigo (criado_em);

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

-- Vínculos (funcionário e convênio): só inserção. Desligar é uma linha em *_fim (quem e quando); nada se apaga, a não ser
-- na exclusão a pedido do cliente (LGPD), que precisa ligar `erp.exclusao_lgpd` na própria transação.
CREATE FUNCTION recusar_alteracao_salvo_exclusao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('erp.exclusao_lgpd', true) = 'sim' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

-- Funcionário que ligou a conta ao cadastro dele (desconto de funcionário no delivery, RC-13 §3a). Um vínculo ativo por
-- conta e por funcionário (conferido sob trava no domínio).
CREATE TABLE cliente_funcionario (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id   integer NOT NULL REFERENCES cliente_conta (id),
  usuario_id integer NOT NULL REFERENCES usuario (id),
  ligado_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cliente_funcionario_conta ON cliente_funcionario (conta_id);
CREATE INDEX cliente_funcionario_usuario ON cliente_funcionario (usuario_id);
CREATE TABLE cliente_funcionario_fim (
  vinculo_id integer PRIMARY KEY REFERENCES cliente_funcionario (id),
  -- Quem desligou: o próprio cliente (por = nulo) ou alguém da gestão.
  motivo     text NOT NULL CHECK (motivo IN ('cliente', 'gestao')),
  por        integer REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cliente_funcionario_fim_por CHECK ((motivo = 'gestao') = (por IS NOT NULL))
);

-- Pedido de vínculo com um convênio de empresa (decisão 0047, canal delivery). Nasce PENDENTE: só vale depois de alguém
-- com convenios.gerenciar aprovar (cliente_convenio_decisao). Quando o documento não é achado em nenhum convênio, o pedido
-- também é gravado, sem a pessoa: o cliente vê sempre a mesma resposta ("pedido enviado") e ninguém descobre por ele onde
-- uma pessoa trabalha.
CREATE TABLE cliente_convenio_pedido (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id    integer NOT NULL REFERENCES cliente_conta (id),
  convenio_id integer REFERENCES convenio (id),
  pessoa_id   integer REFERENCES convenio_pessoa (id),
  -- Código curto sorteado a cada pedido (ex.: K7Q-4MP): aparece na conta do cliente, que o informa à empresa ou à loja; a
  -- gestão digita o código informado para aprovar. Distingue a pessoa de verdade de quem só sabe o CPF dela.
  codigo      text NOT NULL CHECK (codigo ~ '^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$'),
  pedido_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cliente_convenio_pedido_pessoa CHECK ((convenio_id IS NULL) = (pessoa_id IS NULL))
);
CREATE INDEX cliente_convenio_pedido_conta ON cliente_convenio_pedido (conta_id);
CREATE INDEX cliente_convenio_pedido_pessoa ON cliente_convenio_pedido (pessoa_id) WHERE pessoa_id IS NOT NULL;
CREATE TABLE cliente_convenio_decisao (
  pedido_id integer PRIMARY KEY REFERENCES cliente_convenio_pedido (id),
  aprovado  boolean NOT NULL,
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE cliente_convenio_fim (
  pedido_id integer PRIMARY KEY REFERENCES cliente_convenio_pedido (id),
  -- O cliente desistiu ou desligou (por = nulo), ou a gestão desfez um vínculo indevido.
  motivo    text NOT NULL CHECK (motivo IN ('cliente', 'gestao')),
  por       integer REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cliente_convenio_fim_por CHECK ((motivo = 'gestao') = (por IS NOT NULL))
);

CREATE TRIGGER cliente_funcionario_so_insercao BEFORE UPDATE OR DELETE ON cliente_funcionario FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER cliente_funcionario_fim_so_insercao BEFORE UPDATE OR DELETE ON cliente_funcionario_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER cliente_convenio_pedido_so_insercao BEFORE UPDATE OR DELETE ON cliente_convenio_pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER cliente_convenio_decisao_so_insercao BEFORE UPDATE OR DELETE ON cliente_convenio_decisao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER cliente_convenio_fim_so_insercao BEFORE UPDATE OR DELETE ON cliente_convenio_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER cliente_funcionario_sem_truncate BEFORE TRUNCATE ON cliente_funcionario FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_funcionario_fim_sem_truncate BEFORE TRUNCATE ON cliente_funcionario_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_convenio_pedido_sem_truncate BEFORE TRUNCATE ON cliente_convenio_pedido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_convenio_decisao_sem_truncate BEFORE TRUNCATE ON cliente_convenio_decisao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cliente_convenio_fim_sem_truncate BEFORE TRUNCATE ON cliente_convenio_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Contadores de tentativas por hora e por dia (código de entrada, vínculos): chave e janela. Limpeza certa: a cada
-- contagem, apaga o que passou de dois dias; na exclusão da conta, as chaves dela.
CREATE TABLE limite_tentativa (
  chave    text NOT NULL CHECK (length(chave) <= 160),
  janela   timestamptz NOT NULL,
  contagem integer NOT NULL CHECK (contagem >= 0),
  PRIMARY KEY (chave, janela)
);
CREATE INDEX limite_tentativa_janela ON limite_tentativa (janela);
