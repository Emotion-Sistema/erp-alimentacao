-- 0065: núcleo fiscal com emissor simulado (E20 parte 1; RC-06; RC-13 §2 "Pago: emite o documento fiscal"; decisão
-- 0048). Só adiciona.
--
-- NADA de regra fiscal aqui: nenhum NCM, CFOP, CST, alíquota, série ou número foi preenchido. Os campos fiscais só têm
-- conferência de FORMATO (quantos dígitos); o que vale de verdade é o contador quem diz. O provedor fiscal ainda não foi
-- escolhido: o sistema fala com ele por uma porta (EmissorFiscal, no domínio) e hoje só existe o emissor de simulação,
-- que nunca liga em produção (a mesma trava do Pix, decisão 0043).
--
-- 1. Configuração fiscal da loja (histórico: vale a última linha).
-- 2. Cadastro fiscal do produto (histórico: vale a última linha; o caixa não altera tributação).
-- 3. O documento fiscal de um pedido, separado do pedido, do pagamento e da entrega, com a situação em eventos (só
--    inserção; correção por novo registro). Nunca duas notas vivas para o mesmo pedido.
-- 4. Cada conversa com o provedor (emitir, consultar, cancelar): o pedido e a resposta, em duas tabelas só de inserção.
-- 5. O gatilho: o Pago (conta quitada) pede a nota pela outbox, na mesma transação, uma vez por Pago.
-- 6. O "lado do provedor" do simulador (tabelas fiscal_simulador_*): de mentira, só para testes e homologação.
-- 7. O código desta instalação, que entra na referência de cada nota (não repete referência depois de reverter).

-- 7. Código desta instalação (banco): parte da referência de toda nota (ERP<código>U<loja>P<pedido>N<sequência>). Sorteado
--    na migração; uma reversão seguida de nova subida sorteia outro, então as referências novas não batem com as que o
--    emissor já conhece. Depois de RESTAURAR um backup, troque o código (uma linha nova; vale a última) antes de religar a
--    emissão: os pedidos refeitos depois da restauração repetiriam referências que o emissor já tem (ensaio-restauracao).
CREATE TABLE fiscal_instalacao (
  id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[A-Z0-9]{4,12}$'),
  em     timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO fiscal_instalacao (codigo) VALUES (upper(substr(md5(random()::text || clock_timestamp()::text || pg_backend_pid()::text), 1, 6)));
CREATE TRIGGER fiscal_instalacao_imutavel BEFORE UPDATE OR DELETE ON fiscal_instalacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_instalacao_sem_truncate BEFORE TRUNCATE ON fiscal_instalacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 1. Configuração fiscal da loja. Sem linha: emissão desligada, regime e prazo "a definir com o contador".
CREATE TABLE fiscal_config (
  id                         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id                 integer NOT NULL REFERENCES unidade (id),
  -- Ligada: cada Pago pede a nota. Desligada: o Pago não pede nada (e nada fica para trás para ser emitido depois).
  emissao_ligada             boolean NOT NULL,
  -- Travado em homologação (ambiente de testes do provedor) até o "Publique tudo" e o contador: só uma migração nova muda.
  ambiente                   text NOT NULL DEFAULT 'homologacao' CHECK (ambiente = 'homologacao'),
  -- Regime tributário da empresa: a definir com o contador (os nomes são os regimes que existem; nenhum é presumido).
  regime                     text NOT NULL CHECK (regime IN ('a_definir', 'simples_nacional', 'lucro_presumido', 'lucro_real')),
  -- Quem numera a nota: o provedor (devolve número e série) ou o próprio sistema (série e último número vêm do dono).
  numeracao                  text NOT NULL CHECK (numeracao IN ('provedor', 'sistema')),
  -- Limites só de sanidade (o válido vem do contador e do provedor).
  serie                      integer CHECK (serie BETWEEN 0 AND 999999),
  -- O último número já usado HOJE, fora do sistema (o próximo é este mais 1). Só vale até o sistema numerar a série.
  ultimo_numero              integer CHECK (ultimo_numero BETWEEN 0 AND 999999999),
  -- Prazo para cancelar uma nota autorizada, em minutos: a definir com o contador. Nulo: o sistema não cancela.
  prazo_cancelamento_minutos integer CHECK (prazo_cancelamento_minutos BETWEEN 1 AND 525600),
  por                        integer NOT NULL REFERENCES usuario (id),
  em                         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fiscal_config_numeracao_do_sistema CHECK (numeracao = 'provedor' OR (serie IS NOT NULL AND ultimo_numero IS NOT NULL))
);
CREATE INDEX fiscal_config_unidade ON fiscal_config (unidade_id, id DESC);
CREATE TRIGGER fiscal_config_imutavel BEFORE UPDATE OR DELETE ON fiscal_config FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_config_sem_truncate BEFORE TRUNCATE ON fiscal_config FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Cadastro fiscal do produto: NCM (8 dígitos), CFOP (4), CST (2) ou CSOSN (3) e origem (1). Todos opcionais, só o
--    formato é conferido. Histórico com autor e horário (vigência: a última linha vale a partir do "em").
CREATE TABLE produto_fiscal (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  produto_id integer NOT NULL REFERENCES produto (id),
  ncm        text CHECK (ncm ~ '^[0-9]{8}$'),
  cfop       text CHECK (cfop ~ '^[0-9]{4}$'),
  cst        text CHECK (cst ~ '^[0-9]{2,3}$'),
  origem     text CHECK (origem ~ '^[0-9]$'),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX produto_fiscal_produto ON produto_fiscal (produto_id, id DESC);
CREATE TRIGGER produto_fiscal_imutavel BEFORE UPDATE OR DELETE ON produto_fiscal FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_fiscal_sem_truncate BEFORE TRUNCATE ON produto_fiscal FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. O documento fiscal de um pedido. A 2ª nota de um pedido só nasce depois de a 1ª ser cancelada (gatilho abaixo).
CREATE TABLE fiscal_documento (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id     integer NOT NULL REFERENCES unidade (id),
  pedido_id      integer NOT NULL REFERENCES pedido (id),
  sequencia      smallint NOT NULL CHECK (sequencia BETWEEN 1 AND 100),
  -- O Pago que pediu a nota e o evento da outbox.
  quitada_id     integer NOT NULL REFERENCES pedido_conta_evento (id),
  evento_id      bigint REFERENCES outbox_evento (id),
  -- Chave de idempotência no provedor: a mesma em toda tentativa deste documento (reenvio nunca vira outra nota).
  referencia     text NOT NULL UNIQUE CHECK (referencia ~ '^[A-Za-z0-9]{6,40}$'),
  numeracao      text NOT NULL CHECK (numeracao IN ('provedor', 'sistema')),
  -- Só com a numeração do sistema: série e número dados na criação (sem buraco nem repetição; índice abaixo).
  serie          integer CHECK (serie BETWEEN 0 AND 999999),
  numero         integer CHECK (numero BETWEEN 1 AND 999999999),
  total_centavos integer NOT NULL CHECK (total_centavos BETWEEN 1 AND 100000000),
  -- O que foi vendido como estava no Pago (itens com o preço gravado no pedido, desconto, serviço e formas de pagamento).
  venda          jsonb NOT NULL CHECK (jsonb_typeof(venda) = 'object'),
  criado_em      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fiscal_documento_uma_por_sequencia UNIQUE (pedido_id, sequencia),
  CONSTRAINT fiscal_documento_numero CHECK ((numeracao = 'sistema') = (serie IS NOT NULL AND numero IS NOT NULL))
);
-- Numeração do sistema: nunca o mesmo número duas vezes na mesma série da loja.
CREATE UNIQUE INDEX fiscal_documento_numero_unico ON fiscal_documento (unidade_id, serie, numero) WHERE numero IS NOT NULL;
CREATE INDEX fiscal_documento_unidade ON fiscal_documento (unidade_id, id DESC);
CREATE TRIGGER fiscal_documento_imutavel BEFORE UPDATE OR DELETE ON fiscal_documento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_documento_sem_truncate BEFORE TRUNCATE ON fiscal_documento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A situação do documento: cada mudança é uma linha (vale a última). Autor: a pessoa (reenviar, pedir o cancelamento)
-- ou ninguém (o sistema, o provedor, a conferência local do cadastro fiscal).
CREATE TABLE fiscal_documento_evento (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  documento_id   integer NOT NULL REFERENCES fiscal_documento (id),
  -- descartada: nota que nunca foi autorizada (pendente ou rejeitada) e não vale mais, porque a conta mudou (estorno, novo
  -- Pago) ou porque quem cuida do fiscal a descartou, com motivo. Libera a próxima nota do pedido.
  situacao       text NOT NULL CHECK (situacao IN ('pendente', 'enviando', 'autorizada', 'rejeitada', 'contingencia',
                                                    'cancelamento_pedido', 'cancelada', 'cancelamento_recusado', 'descartada')),
  origem         text NOT NULL CHECK (origem IN ('sistema', 'pessoa', 'provedor', 'local')),
  por            integer REFERENCES usuario (id),
  -- Rejeição ou recusa: o código e o motivo como o provedor deu (ou a conferência local: "Falta o NCM de X").
  codigo         text CHECK (length(btrim(codigo)) BETWEEN 1 AND 40 AND codigo !~ '[[:cntrl:]]'),
  motivo         text CHECK (length(btrim(motivo)) BETWEEN 1 AND 1000 AND motivo !~ '[[:cntrl:]]'),
  -- Autorização (ou cancelamento): o que o provedor devolveu.
  serie          integer CHECK (serie BETWEEN 0 AND 999999),
  numero         integer CHECK (numero BETWEEN 1 AND 999999999),
  chave          text CHECK (chave ~ '^[A-Za-z0-9-]{1,100}$'),
  protocolo      text CHECK (protocolo ~ '^[A-Za-z0-9-]{1,100}$'),
  xml            text CHECK (length(xml) <= 1000000),
  -- A hora da autorização que o emissor informou (o prazo de cancelamento conta dela; sem ela, do "em").
  autorizada_em  timestamptz,
  -- Descarte depois de conferir no portal do emissor (sócios e administrador): a pessoa marcou que consultou o portal e
  -- a nota não está autorizada lá (o sistema não substitui os portais oficiais, RC-06). Autor e horário: por e em.
  conferido_no_portal boolean NOT NULL DEFAULT false,
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fiscal_evento_autor CHECK ((origem = 'pessoa') = (por IS NOT NULL)),
  CONSTRAINT fiscal_evento_autorizada CHECK (situacao <> 'autorizada' OR (numero IS NOT NULL AND serie IS NOT NULL AND chave IS NOT NULL AND protocolo IS NOT NULL)),
  CONSTRAINT fiscal_evento_rejeitada CHECK (situacao NOT IN ('rejeitada', 'cancelamento_recusado') OR (codigo IS NOT NULL AND motivo IS NOT NULL)),
  CONSTRAINT fiscal_evento_cancelamento_pedido CHECK (situacao <> 'cancelamento_pedido' OR (por IS NOT NULL AND motivo IS NOT NULL)),
  CONSTRAINT fiscal_evento_descartada CHECK (situacao <> 'descartada' OR motivo IS NOT NULL),
  CONSTRAINT fiscal_evento_conferido_no_portal CHECK (NOT conferido_no_portal OR (situacao = 'descartada' AND origem = 'pessoa'))
);
CREATE INDEX fiscal_documento_evento_documento ON fiscal_documento_evento (documento_id, id DESC);
-- Resposta duplicada do provedor: um documento é autorizado uma vez só, e cancelado uma vez só.
CREATE UNIQUE INDEX fiscal_evento_uma_autorizacao ON fiscal_documento_evento (documento_id) WHERE situacao = 'autorizada';
CREATE UNIQUE INDEX fiscal_evento_um_cancelamento ON fiscal_documento_evento (documento_id) WHERE situacao = 'cancelada';
CREATE TRIGGER fiscal_documento_evento_imutavel BEFORE UPDATE OR DELETE ON fiscal_documento_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_documento_evento_sem_truncate BEFORE TRUNCATE ON fiscal_documento_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Só as mudanças que existem (o código confere antes; o banco repete, sob a trava do documento).
CREATE OR REPLACE FUNCTION fiscal_documento_evento_transicao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE antes text;
BEGIN
  PERFORM 1 FROM fiscal_documento WHERE id = NEW.documento_id FOR UPDATE;
  SELECT situacao INTO antes FROM fiscal_documento_evento WHERE documento_id = NEW.documento_id ORDER BY id DESC LIMIT 1;
  IF NOT (
    (NEW.situacao = 'pendente' AND (antes IS NULL OR antes IN ('rejeitada', 'enviando')))
    OR (NEW.situacao = 'enviando' AND antes = 'pendente')
    -- A consulta (de uma nota já enviada) pode achar a nota autorizada ou em contingência no emissor quando aqui ela está
    -- pendente ou rejeitada: a tentativa antiga chegou atrasada. Vale o que o emissor diz.
    OR (NEW.situacao = 'autorizada' AND antes IN ('enviando', 'contingencia', 'pendente', 'rejeitada'))
    OR (NEW.situacao = 'rejeitada' AND antes IN ('pendente', 'enviando', 'contingencia'))
    OR (NEW.situacao = 'contingencia' AND antes IN ('enviando', 'pendente', 'rejeitada'))
    OR (NEW.situacao = 'cancelamento_pedido' AND antes IN ('autorizada', 'cancelamento_recusado'))
    OR (NEW.situacao IN ('cancelada', 'cancelamento_recusado') AND antes = 'cancelamento_pedido')
    OR (NEW.situacao = 'descartada' AND antes IN ('pendente', 'rejeitada'))
    -- Enviando: só pelo descarte conferido no portal do emissor (sócios e administrador).
    OR (NEW.situacao = 'descartada' AND antes = 'enviando' AND NEW.conferido_no_portal)
  ) THEN
    RAISE EXCEPTION 'Mudança de situação da nota que não existe: % para %.', coalesce(antes, 'nada'), NEW.situacao USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_documento_evento_transicao BEFORE INSERT ON fiscal_documento_evento FOR EACH ROW EXECUTE FUNCTION fiscal_documento_evento_transicao();

-- A situação de agora de cada documento (a última linha de fiscal_documento_evento), para a lista e o worker acharem
-- as notas em aberto sem ler o histórico inteiro. É só um espelho: quem escreve é o gatilho dos eventos (ninguém mais),
-- e o histórico continua inteiro nos eventos. Não se apaga.
CREATE TABLE fiscal_documento_situacao (
  documento_id integer PRIMARY KEY REFERENCES fiscal_documento (id),
  situacao     text NOT NULL,
  evento_id    bigint NOT NULL REFERENCES fiscal_documento_evento (id),
  desde        timestamptz NOT NULL
);
CREATE INDEX fiscal_documento_situacao_aberta ON fiscal_documento_situacao (situacao, documento_id)
  WHERE situacao IN ('pendente', 'enviando', 'contingencia', 'cancelamento_pedido');
CREATE OR REPLACE FUNCTION fiscal_documento_situacao_so_pelo_evento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'A situação da nota só muda por um evento novo.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_documento_situacao_so_pelo_evento BEFORE INSERT OR UPDATE ON fiscal_documento_situacao FOR EACH ROW EXECUTE FUNCTION fiscal_documento_situacao_so_pelo_evento();
CREATE TRIGGER fiscal_documento_situacao_sem_apagar BEFORE DELETE ON fiscal_documento_situacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_documento_situacao_sem_truncate BEFORE TRUNCATE ON fiscal_documento_situacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE OR REPLACE FUNCTION fiscal_documento_evento_espelho() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO fiscal_documento_situacao (documento_id, situacao, evento_id, desde) VALUES (NEW.documento_id, NEW.situacao, NEW.id, NEW.em)
  ON CONFLICT (documento_id) DO UPDATE SET situacao = EXCLUDED.situacao, evento_id = EXCLUDED.evento_id, desde = EXCLUDED.desde;
  RETURN NULL;
END $$;
CREATE TRIGGER fiscal_documento_evento_espelho AFTER INSERT ON fiscal_documento_evento FOR EACH ROW EXECUTE FUNCTION fiscal_documento_evento_espelho();

-- A nota nasce pendente; a 2ª do mesmo pedido só depois de a anterior ser cancelada ou descartada (nunca duas vivas).
CREATE OR REPLACE FUNCTION fiscal_documento_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.unidade_id = NEW.unidade_id) THEN
    RAISE EXCEPTION 'Pedido de outra loja.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido_conta_evento c WHERE c.id = NEW.quitada_id AND c.pedido_id = NEW.pedido_id AND c.tipo = 'quitada') THEN
    RAISE EXCEPTION 'A nota nasce de um Pago deste pedido.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sequencia > 1 AND coalesce((
    SELECT e.situacao FROM fiscal_documento d JOIN fiscal_documento_evento e ON e.documento_id = d.id
    WHERE d.pedido_id = NEW.pedido_id AND d.sequencia = NEW.sequencia - 1 ORDER BY e.id DESC LIMIT 1), '') NOT IN ('cancelada', 'descartada') THEN
    RAISE EXCEPTION 'Este pedido já tem uma nota que não foi cancelada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_documento_regra BEFORE INSERT ON fiscal_documento FOR EACH ROW EXECUTE FUNCTION fiscal_documento_regra();

-- 4. Cada conversa com o provedor. O pedido é gravado ANTES de chamar (assim uma queda no meio deixa rastro e o sistema
--    consulta antes de reenviar); a resposta, depois, numa tabela própria (uma resposta por pedido, chave primária).
CREATE TABLE fiscal_envio (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  documento_id integer NOT NULL REFERENCES fiscal_documento (id),
  operacao     text NOT NULL CHECK (operacao IN ('emitir', 'consultar', 'cancelar')),
  provedor     text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  -- Emitir: a nota montada como foi enviada (a venda e o cadastro fiscal de cada produto naquele momento).
  conteudo     jsonb CHECK (conteudo IS NULL OR jsonb_typeof(conteudo) = 'object'),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fiscal_envio_documento ON fiscal_envio (documento_id, id DESC);
CREATE TRIGGER fiscal_envio_imutavel BEFORE UPDATE OR DELETE ON fiscal_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_envio_sem_truncate BEFORE TRUNCATE ON fiscal_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE fiscal_resposta (
  envio_id  bigint PRIMARY KEY REFERENCES fiscal_envio (id),
  -- sem_resposta: o provedor não respondeu dentro do limite (ou deu erro): a resposta é desconhecida, consulta depois.
  -- processando: recebeu e ainda não terminou. desconhecida: na consulta, o provedor não conhece a referência.
  -- repetida: o provedor já tinha autorizado esta referência (resposta duplicada; nada muda aqui).
  resultado text NOT NULL CHECK (resultado IN ('autorizada', 'rejeitada', 'contingencia', 'processando', 'sem_resposta', 'desconhecida',
                                               'repetida', 'cancelada', 'cancelamento_recusado')),
  detalhe   text CHECK (length(detalhe) <= 1000 AND detalhe !~ '[[:cntrl:]]'),
  duracao_ms integer NOT NULL CHECK (duracao_ms >= 0),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fiscal_resposta_imutavel BEFORE UPDATE OR DELETE ON fiscal_resposta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fiscal_resposta_sem_truncate BEFORE TRUNCATE ON fiscal_resposta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 5. O gatilho. O Pago da conta (quitada, com valor) pede a nota pela outbox, na MESMA transação do Pago, se a emissão
--    estiver ligada na loja. Um evento por Pago (outbox_evento_um_por_fato). A conta reaberta (estorno) depois de pedir
--    a nota também vira evento: o sistema avisa quem cuida do fiscal (a nota não se cancela sozinha). A baixa de estoque
--    (RC-01) não passa por aqui: ela é na liberação para a produção.
CREATE OR REPLACE FUNCTION fiscal_pedir_nota_no_pago() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE u integer;
BEGIN
  SELECT unidade_id INTO u FROM pedido WHERE id = NEW.pedido_id;
  IF NEW.tipo = 'quitada' AND NEW.total_centavos > 0 AND coalesce(
       (SELECT emissao_ligada FROM fiscal_config WHERE unidade_id = u ORDER BY id DESC LIMIT 1), false) THEN
    INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
    VALUES ('fiscal.emissao_pedida', 'pedido_conta_evento', NEW.id::text, jsonb_build_object('pedidoId', NEW.pedido_id, 'unidadeId', u));
  ELSIF NEW.tipo = 'reaberta' AND EXISTS (SELECT 1 FROM fiscal_documento WHERE pedido_id = NEW.pedido_id) THEN
    INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
    VALUES ('fiscal.conta_reaberta', 'pedido_conta_evento', NEW.id::text, jsonb_build_object('pedidoId', NEW.pedido_id, 'unidadeId', u));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fiscal_pedir_nota_no_pago AFTER INSERT ON pedido_conta_evento FOR EACH ROW EXECUTE FUNCTION fiscal_pedir_nota_no_pago();

-- 6. O lado do provedor no simulador (de mentira; nunca em produção: o código recusa). Não é registro do sistema: são
--    as "notas" que o provedor simulado diz ter, para a consulta funcionar entre processos (gestão, worker e testes).
CREATE TABLE fiscal_simulador_nota (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  referencia       text NOT NULL CHECK (referencia ~ '^[A-Za-z0-9]{6,40}$'),
  resultado        text NOT NULL CHECK (resultado IN ('autorizada', 'rejeitada')),
  -- Contingência: até esta hora a consulta responde "em contingência"; depois, autorizada.
  contingencia_ate timestamptz,
  serie            integer,
  numero           integer,
  chave            text,
  protocolo        text,
  codigo           text,
  motivo           text,
  total_centavos   integer,
  em               timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- O provedor simulado nunca autoriza a mesma referência duas vezes.
CREATE UNIQUE INDEX fiscal_simulador_uma_autorizada ON fiscal_simulador_nota (referencia) WHERE resultado = 'autorizada';
CREATE INDEX fiscal_simulador_nota_referencia ON fiscal_simulador_nota (referencia, id DESC);
CREATE TABLE fiscal_simulador_cancelamento (
  referencia text PRIMARY KEY,
  protocolo  text NOT NULL,
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- O que o provedor simulado deve fazer na próxima chamada (para uma referência, ou para a próxima qualquer): autorizar
-- (o padrão), rejeitar, não responder, demorar, responder em dobro, entrar em contingência ou recusar o cancelamento.
CREATE TABLE fiscal_simulador_cenario (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  referencia text CHECK (referencia ~ '^[A-Za-z0-9]{6,40}$'),
  cenario    text NOT NULL CHECK (cenario IN ('rejeitar', 'sem_resposta', 'sem_resposta_nao_recebida', 'demora', 'duplicada', 'contingencia', 'recusar_cancelamento',
                                                'numero_diferente')),
  -- Demora: milissegundos; contingência: segundos até autorizar.
  parametro  integer NOT NULL DEFAULT 0 CHECK (parametro BETWEEN 0 AND 600000),
  usado_em   timestamptz,
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fiscal_simulador_cenario_livre ON fiscal_simulador_cenario (referencia, id) WHERE usado_em IS NULL;
-- Cada chamada recebida (os testes contam: reenvio e dois workers nunca viram duas emissões).
CREATE TABLE fiscal_simulador_chamada (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operacao   text NOT NULL,
  referencia text NOT NULL,
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fiscal_simulador_chamada_referencia ON fiscal_simulador_chamada (referencia);

-- O worker procura os pedidos de nota pela outbox só nos últimos 30 dias (como a entrega à produção, que olha uma
-- janela): o índice outbox_evento_tipo_criado (tipo, criado_em) da 0032 serve à busca, sem ler a outbox inteira.
