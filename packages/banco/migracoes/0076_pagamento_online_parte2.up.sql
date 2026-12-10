-- E27 parte 2 (decisão 0058): o cartão pela porta do provedor (com simulador) e a devolução automática pelo provedor
-- (Pix e cartão) de todo pagamento online "a devolver". Fim da H10 da 0057: a gerência cancela o pedido online pago, e
-- isso devolve o dinheiro pela porta.

-- 1. A cobrança online aceita cartão. No cartão, o identificador da cobrança (txid) é a NOSSA referência, gravada já no
--    "Pagar", antes de falar com o provedor: se a resposta se perder, a consulta pela referência acha a cobrança (e o
--    dinheiro nunca fica sem dono). O cartão não tem "copia e cola".
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_forma_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_forma_check CHECK (forma IN ('pix', 'cartao'));
-- "estornado": o provedor confirmou a devolução (ou a gerência resolveu à mão, com motivo; item 4).
-- "incerto" (só cartão; revisão da parte 2): o provedor não confirmou nem negou a cobrança (tempo esgotado, referência
-- ainda desconhecida). O pedido não é feito, mas o worker continua consultando: cobrado, vai para a devolução; o
-- provedor nega, ou o prazo acaba (com alerta para conferir no painel), vira "falhou". Nunca "nada cobrado" sem o provedor.
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_estado_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_estado_check CHECK (estado IN ('criando', 'aguardando', 'pago', 'expirado', 'falhou', 'incerto', 'estorno_pendente', 'estornado'));
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_incerto CHECK (estado <> 'incerto' OR forma = 'cartao');
-- cartao_recusado: a operadora recusou o cartão (nada cobrado). cancelado_pela_equipe: a gerência cancelou o pedido pago.
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_motivo_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_motivo_check CHECK (motivo IN ('pago', 'expirado', 'falhou', 'sem_estoque', 'loja_fechada',
  'valor_diferente', 'pago_depois_de_vencer', 'confirmado_apos_encerrar', 'conta_mudou', 'cobranca_ja_paga', 'cobranca_encerrada', 'cartao_recusado',
  'cancelado_pela_equipe', 'sem_confirmacao', 'cobrado_apos_conferencia'));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_cobranca;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_cobranca CHECK (CASE forma
  WHEN 'pix' THEN estado IN ('criando', 'falhou') OR (txid IS NOT NULL AND copia_e_cola IS NOT NULL AND expira_em IS NOT NULL)
  ELSE txid IS NOT NULL AND copia_e_cola IS NULL AND (estado <> 'aguardando' OR expira_em IS NOT NULL) END);
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_dinheiro;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_dinheiro CHECK (
  estado NOT IN ('estorno_pendente', 'estornado') OR (id_pagamento IS NOT NULL AND pago_em IS NOT NULL AND valor_pago_centavos IS NOT NULL));

-- 2. O cancelamento do pedido online pago pela gerência (fim da H10 da 0057): quem, quando, por quê, se o material
--    ainda servia e se a cozinha já tinha começado. Um por pedido; a chave é a idempotência do botão. Só inserção.
CREATE TABLE loja_pedido_cancelamento (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  chave          text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  material_serve boolean NOT NULL,
  producao       text NOT NULL CHECK (producao IN ('antes', 'depois')),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER loja_pedido_cancelamento_imutavel BEFORE UPDATE OR DELETE ON loja_pedido_cancelamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pedido_cancelamento_sem_truncate BEFORE TRUNCATE ON loja_pedido_cancelamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. A devolução pelo provedor: UMA por pagamento online a devolver (e uma por pagamento no provedor). O valor é sempre
--    o valor pago (conferido no banco). O worker pede ao provedor com a chave de idempotência DEV<id>R<rodada>: a
--    rodada só muda depois de uma recusa do provedor (nada foi devolvido); falha de rede repete a MESMA chave.
--    "ocupado_ate": quem está falando com o provedor agora (um de cada vez, mesmo com dois workers ou o botão).
CREATE TABLE loja_estorno (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loja_pagamento_id integer NOT NULL UNIQUE REFERENCES loja_pagamento (id),
  provedor          text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  forma             text NOT NULL CHECK (forma IN ('pix', 'cartao')),
  id_pagamento      text NOT NULL CHECK (id_pagamento ~ '^[A-Za-z0-9]{1,64}$'),
  valor_centavos    integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  -- a_conferir: veio de antes desta migração (pode já ter sido devolvido à mão): só a gerência decide (devolver pelo
  -- provedor ou "já devolvido à mão"). resolvido_a_mao: a gerência encerrou à mão, com motivo, sem o sistema mexer no
  -- dinheiro (devolvido no painel do provedor, valor diferente conferido).
  estado            text NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente', 'enviado', 'falhou', 'estornado', 'a_conferir', 'resolvido_a_mao')),
  rodada            smallint NOT NULL DEFAULT 1 CHECK (rodada BETWEEN 1 AND 999),
  tentativas        smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 999),
  proxima_em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  ocupado_ate       timestamptz,
  id_devolucao      text CHECK (id_devolucao ~ '^[A-Za-z0-9]{1,64}$'),
  erro              text CHECK (erro ~ '^[a-z_]{3,40}$'),
  criado_em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  estornado_em      timestamptz,
  CONSTRAINT loja_estorno_um_por_pagamento UNIQUE (provedor, id_pagamento),
  CONSTRAINT loja_estorno_feito CHECK ((estado IN ('estornado', 'resolvido_a_mao')) = (estornado_em IS NOT NULL)),
  CONSTRAINT loja_estorno_devolucao CHECK (estado <> 'estornado' OR id_devolucao IS NOT NULL)
);
CREATE INDEX loja_estorno_a_fazer ON loja_estorno (proxima_em) WHERE estado IN ('pendente', 'enviado');

-- Nasce só de um pagamento a devolver, com o provedor, o pagamento e o VALOR PAGO dele (nunca outro valor).
CREATE FUNCTION loja_estorno_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.loja_pagamento_id AND lp.estado = 'estorno_pendente'
                     AND lp.provedor = NEW.provedor AND lp.forma = NEW.forma AND lp.id_pagamento = NEW.id_pagamento
                     AND lp.valor_pago_centavos = NEW.valor_centavos) THEN
      RAISE EXCEPTION 'A devolução só nasce de um pagamento online a devolver, com o valor pago.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.loja_pagamento_id <> OLD.loja_pagamento_id OR NEW.provedor <> OLD.provedor OR NEW.forma <> OLD.forma
     OR NEW.id_pagamento <> OLD.id_pagamento OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'A devolução não muda de pagamento, provedor nem valor.';
  END IF;
  IF OLD.estado IN ('estornado', 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução já confirmada pelo provedor não muda.';
  END IF;
  -- Resolvida à mão só com o passo da pessoa (motivo e autor) gravado antes.
  IF NEW.estado = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução resolvida à mão só com o motivo e o autor gravados.';
  END IF;
  IF NEW.rodada < OLD.rodada THEN
    RAISE EXCEPTION 'A rodada da devolução só aumenta.';
  END IF;
  -- O identificador da devolução no provedor só muda numa rodada nova (depois de uma recusa) ou na confirmação (vale o
  -- da devolução que o provedor confirmou).
  IF OLD.id_devolucao IS NOT NULL AND NEW.id_devolucao IS DISTINCT FROM OLD.id_devolucao AND NEW.rodada = OLD.rodada AND NEW.estado <> 'estornado' THEN
    RAISE EXCEPTION 'A devolução pedida ao provedor não muda na mesma rodada.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_estorno_confere BEFORE INSERT OR UPDATE ON loja_estorno FOR EACH ROW EXECUTE FUNCTION loja_estorno_confere();
CREATE TRIGGER loja_estorno_sem_apagar BEFORE DELETE ON loja_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_estorno_sem_truncate BEFORE TRUNCATE ON loja_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada passo da devolução, com autor e hora (RC-17): o autor técnico da loja nos passos automáticos, a pessoa no
-- "Tentar de novo". Só inserção.
CREATE TABLE loja_estorno_evento (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  estorno_id     integer NOT NULL REFERENCES loja_estorno (id),
  tipo           text NOT NULL CHECK (tipo IN ('criado', 'em_processamento', 'devolvido', 'recusado', 'sem_resposta', 'falhou', 'tentar_de_novo',
                   'repetido', 'valor_diferente', 'desconhecida', 'resolvido_a_mao')),
  origem         text NOT NULL CHECK (origem IN ('sistema', 'worker', 'aviso', 'pessoa')),
  rodada         smallint NOT NULL CHECK (rodada BETWEEN 1 AND 999),
  id_devolucao   text CHECK (id_devolucao ~ '^[A-Za-z0-9]{1,64}$'),
  valor_centavos integer CHECK (valor_centavos BETWEEN 1 AND 100000000),
  detalhe        text CHECK (detalhe ~ '^[a-z_]{3,40}$'),
  -- O motivo escrito pela pessoa (no "resolvido à mão").
  motivo         text CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT loja_estorno_evento_motivo CHECK ((tipo = 'resolvido_a_mao') = (motivo IS NOT NULL) AND (tipo <> 'resolvido_a_mao' OR origem = 'pessoa'))
);
CREATE INDEX loja_estorno_evento_estorno ON loja_estorno_evento (estorno_id, id);
CREATE TRIGGER loja_estorno_evento_imutavel BEFORE UPDATE OR DELETE ON loja_estorno_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_estorno_evento_sem_truncate BEFORE TRUNCATE ON loja_estorno_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. O estado da cobrança: o que é novo nesta parte.
--    criando ou aguardando -> incerto (só cartão): o provedor não confirmou nem negou; incerto -> a devolver (cobrado
--    depois) ou falhou (o provedor negou, ou o prazo acabou);
--    pago -> a devolver: SÓ com o cancelamento da gerência gravado (item 2);
--    a devolver -> estornado: SÓ com a devolução confirmada pelo provedor (item 3).
CREATE OR REPLACE FUNCTION loja_pagamento_so_avanca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.loja_pedido_id <> OLD.loja_pedido_id OR NEW.forma <> OLD.forma OR NEW.provedor <> OLD.provedor
     OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'A cobrança online não muda de pedido, forma, provedor, valor nem criação.';
  END IF;
  IF (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid) OR (OLD.copia_e_cola IS NOT NULL AND NEW.copia_e_cola IS DISTINCT FROM OLD.copia_e_cola)
     OR (OLD.expira_em IS NOT NULL AND NEW.expira_em IS DISTINCT FROM OLD.expira_em)
     OR (OLD.id_pagamento IS NOT NULL AND NEW.id_pagamento IS DISTINCT FROM OLD.id_pagamento)
     OR (OLD.valor_pago_centavos IS NOT NULL AND NEW.valor_pago_centavos IS DISTINCT FROM OLD.valor_pago_centavos)
     OR (OLD.pago_em IS NOT NULL AND NEW.pago_em IS DISTINCT FROM OLD.pago_em) THEN
    RAISE EXCEPTION 'A cobrança e o pagamento do provedor, uma vez gravados, não mudam.';
  END IF;
  IF NEW.estado <> OLD.estado AND NOT ((OLD.estado, NEW.estado) IN (
       ('criando', 'aguardando'), ('criando', 'falhou'), ('criando', 'incerto'), ('aguardando', 'pago'), ('aguardando', 'expirado'),
       ('aguardando', 'falhou'), ('aguardando', 'incerto'), ('aguardando', 'estorno_pendente'), ('expirado', 'estorno_pendente'),
       ('falhou', 'estorno_pendente'), ('incerto', 'falhou'), ('incerto', 'estorno_pendente'), ('pago', 'estorno_pendente'),
       ('estorno_pendente', 'estornado'))) THEN
    RAISE EXCEPTION 'A cobrança online não volta de "%" para "%".', OLD.estado, NEW.estado;
  END IF;
  IF OLD.estado = 'pago' AND NEW.estado = 'estorno_pendente' AND (NEW.motivo IS DISTINCT FROM 'cancelado_pela_equipe'
     OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = NEW.loja_pedido_id)) THEN
    RAISE EXCEPTION 'Pagamento online pago só vai para a devolução com o cancelamento da gerência gravado.';
  END IF;
  IF NEW.estado = 'estornado' AND OLD.estado <> 'estornado'
     AND NOT EXISTS (SELECT 1 FROM loja_estorno e WHERE e.loja_pagamento_id = NEW.id AND e.estado IN ('estornado', 'resolvido_a_mao')) THEN
    RAISE EXCEPTION 'Pagamento online só fica devolvido com a devolução confirmada pelo provedor (ou resolvida à mão pela gerência).';
  END IF;
  -- O motivo só muda ao ir para a devolução (o porquê de devolver) ou quando o cartão incerto se resolve como falha (a
  -- recusa da operadora fica gravada como recusa).
  IF NEW.motivo IS DISTINCT FROM OLD.motivo AND OLD.motivo IS NOT NULL AND NOT (NEW.estado = 'estorno_pendente' AND OLD.estado <> 'estorno_pendente')
     AND NOT (OLD.estado = 'incerto' AND NEW.estado = 'falhou') THEN
    RAISE EXCEPTION 'O motivo da cobrança online não muda.';
  END IF;
  RETURN NEW;
END $$;

-- Todo pagamento que vai para "a devolver" ganha a sua devolução, na mesma transação (o worker devolve pela porta).
CREATE FUNCTION loja_pagamento_cria_estorno() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
  INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos)
  VALUES (NEW.id, NEW.provedor, NEW.forma, NEW.id_pagamento, NEW.valor_pago_centavos)
  ON CONFLICT (loja_pagamento_id) DO NOTHING RETURNING id INTO e;
  IF e IS NOT NULL THEN
    INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, valor_centavos, detalhe, por)
    VALUES (e, 'criado', 'sistema', 1, NEW.valor_pago_centavos, NEW.motivo, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER loja_pagamento_cria_estorno AFTER UPDATE OF estado ON loja_pagamento FOR EACH ROW
  WHEN (NEW.estado = 'estorno_pendente' AND OLD.estado <> 'estorno_pendente') EXECUTE FUNCTION loja_pagamento_cria_estorno();

-- O que já estava a devolver antes desta migração (a parte 1 deixava para a equipe devolver pelo banco: pode já ter sido
-- devolvido à mão) NÃO entra sozinho na fila: fica "a conferir", e a gerência escolhe "Devolver pelo provedor" ou "Já
-- devolvido à mão" (com motivo). Assim ninguém recebe duas vezes.
WITH novos AS (
  INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado)
  SELECT id, provedor, forma, id_pagamento, valor_pago_centavos, 'a_conferir' FROM loja_pagamento WHERE estado = 'estorno_pendente'
  RETURNING id, valor_centavos
)
INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, valor_centavos, detalhe, por)
SELECT n.id, 'criado', 'sistema', 1, n.valor_centavos, 'a_conferir', (SELECT id FROM usuario WHERE login = 'sistema.loja_online') FROM novos n;

-- 5. O Pago online do cartão: forma "credito" (a maquininha é o provedor: sem bandeira nem comprovante digitados).
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma IN ('pix', 'credito')
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL));
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_cartao;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_cartao CHECK (CASE WHEN loja_pagamento_id IS NOT NULL THEN bandeira IS NULL AND comprovante IS NULL
  ELSE (forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')) = (bandeira IS NOT NULL AND comprovante IS NOT NULL) END);

-- 6. O estorno do Pago online (o pedido cancelado pela gerência) não é de caixa nenhum: sem sessão, só para o pagamento
--    online que já está a devolver pelo cancelamento gravado, por quem cancelou.
ALTER TABLE pedido_pagamento_estorno ALTER COLUMN sessao_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int
                       AND (lp.forma = 'pix') = (NEW.forma = 'pix')) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento_estorno' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN loja_pagamento lp ON lp.id = p.loja_pagamento_id
                     JOIN loja_pedido_cancelamento c ON c.loja_pedido_id = lp.loja_pedido_id
                     WHERE p.id = (j ->> 'pagamento_id')::int AND lp.estado = 'estorno_pendente' AND lp.motivo = 'cancelado_pela_equipe'
                       AND c.por = NEW.por AND (j ->> 'autorizado_por')::int = NEW.por) THEN
      RAISE EXCEPTION 'Estorno sem caixa só do pagamento online cancelado pela gerência, por quem cancelou.';
    END IF;
    RETURN NEW;
  END IF;
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND j ->> 'pix_cobranca_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.id = (j ->> 'pix_cobranca_id')::int
                     AND c.sessao_id = NEW.sessao_id AND c.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Pix do provedor só entra no caixa e no pedido da cobrança.';
    END IF;
  ELSIF NEW.por IS DISTINCT FROM s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (j ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 7. O "banco" de SIMULAÇÃO (homologação, treino e testes; nunca em produção): as cobranças de cartão de mentira (a
--    referência é a nossa; o cartão é um token falso que o formulário fictício sorteia no navegador: nenhum número de
--    cartão existe nem passa por aqui) e as devoluções simuladas do Pix e do cartão. A chave da devolução é a
--    idempotência: a mesma chave devolve a mesma devolução.
CREATE TABLE cartao_simulador_cobranca (
  referencia     text PRIMARY KEY CHECK (referencia ~ '^[A-Za-z0-9]{1,35}$'),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  resultado      text NOT NULL CHECK (resultado IN ('aprovada', 'recusada')),
  id_pagamento   text UNIQUE CHECK (id_pagamento ~ '^CARPAG[A-Z0-9]{26}$'),
  pago_em        timestamptz,
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cartao_simulador_cobranca_paga CHECK ((resultado = 'aprovada') = (id_pagamento IS NOT NULL AND pago_em IS NOT NULL))
);
CREATE TRIGGER cartao_simulador_cobranca_imutavel BEFORE UPDATE OR DELETE ON cartao_simulador_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TABLE simulador_devolucao (
  chave          text PRIMARY KEY CHECK (chave ~ '^[A-Za-z0-9]{1,35}$'),
  provedor       text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  id_pagamento   text NOT NULL CHECK (id_pagamento ~ '^[A-Za-z0-9]{1,64}$'),
  id_devolucao   text NOT NULL UNIQUE CHECK (id_devolucao ~ '^SIMDEV[A-Z0-9]{26}$'),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  situacao       text NOT NULL CHECK (situacao IN ('devolvida', 'recusada')),
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX simulador_devolucao_pagamento ON simulador_devolucao (provedor, id_pagamento);
CREATE TRIGGER simulador_devolucao_imutavel BEFORE UPDATE OR DELETE ON simulador_devolucao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
