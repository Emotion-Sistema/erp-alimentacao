-- 0059: Pix integrado, parte 1 (E19; RC-13 §3; decisão 0043). Só adiciona e afrouxa o "quem" de três
-- tabelas para o Pago que vem do provedor (autor = o provedor, não uma pessoa). Dinheiro em centavos.
--
-- O provedor ainda não foi escolhido: o sistema fala com ele por uma porta (ProvedorPix, no domínio). Por
-- enquanto só existe o provedor de simulação, que nunca liga em produção.
--
-- O que se guarda de cada pagamento: o identificador do pagamento no provedor, o txid, o valor e a hora.
-- NADA do pagador (nome, CPF, banco, conta): para devolver um Pix o provedor usa o identificador do
-- pagamento, então o resto não é necessário (LGPD: só o necessário). O corpo do aviso não é guardado.

-- 1. Cobrança Pix (QR dinâmico) gerada pelo caixa para uma conta (ou a parte de uma conta dividida).
--    Muda só uma vez: de "aguardando" para paga, expirada ou cancelada (gatilho abaixo). Nada se apaga.
CREATE TABLE pix_cobranca (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id          integer NOT NULL REFERENCES unidade (id),
  pedido_id           integer NOT NULL REFERENCES pedido (id),
  -- Parte da conta dividida (o mesmo nome de pedido_pagamento.pagador). Nulo: a conta toda.
  pagador             text CHECK (length(btrim(pagador)) BETWEEN 1 AND 40 AND pagador !~ '[[:cntrl:]]'),
  -- O caixa aberto de quem gerou: o pagamento entra nele (o relatório do fechamento mostra o Pix ali).
  sessao_id           integer NOT NULL REFERENCES caixa_sessao (id),
  valor_centavos      integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  provedor            text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  txid                text NOT NULL UNIQUE CHECK (txid ~ '^[A-Za-z0-9]{1,35}$'),
  copia_e_cola        text NOT NULL CHECK (char_length(copia_e_cola) BETWEEN 10 AND 512 AND copia_e_cola !~ '[[:cntrl:]]'),
  estado              text NOT NULL DEFAULT 'aguardando' CHECK (estado IN ('aguardando', 'paga', 'expirada', 'cancelada')),
  expira_em           timestamptz NOT NULL,
  gerada_por          integer NOT NULL REFERENCES usuario (id),
  gerada_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Toque duplo e reenvio não geram outra cobrança.
  chave               text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  -- Última consulta ao provedor pela conferência de segurança do worker (aviso perdido).
  conferida_em        timestamptz,
  -- Quando paga: o pagamento no provedor (único), o valor e a hora.
  id_pagamento        text CHECK (id_pagamento ~ '^[A-Za-z0-9]{1,64}$'),
  valor_pago_centavos integer CHECK (valor_pago_centavos BETWEEN 1 AND 100000000),
  pago_em             timestamptz,
  -- Fim: quando, por quem (nulo = o sistema ou o provedor) e por quê.
  encerrada_em        timestamptz,
  encerrada_por       integer REFERENCES usuario (id),
  -- caixa_fechado: o caixa de quem gerou fechou sem o pagamento (o fechamento consulta o banco antes).
  motivo_fim          text CHECK (motivo_fim IN ('paga', 'expirada', 'substituida', 'receber_de_outro_jeito', 'pagamento_para_conferir', 'caixa_fechado')),
  CONSTRAINT pix_cobranca_validade CHECK (expira_em > gerada_em),
  CONSTRAINT pix_cobranca_paga CHECK ((estado = 'paga') = (id_pagamento IS NOT NULL AND valor_pago_centavos IS NOT NULL AND pago_em IS NOT NULL)),
  CONSTRAINT pix_cobranca_pago_igual CHECK (estado <> 'paga' OR valor_pago_centavos = valor_centavos),
  CONSTRAINT pix_cobranca_fim CHECK ((estado = 'aguardando') = (encerrada_em IS NULL AND motivo_fim IS NULL)),
  CONSTRAINT pix_cobranca_motivo CHECK (
    estado = 'aguardando'
    OR (estado = 'paga' AND motivo_fim = 'paga')
    OR (estado = 'expirada' AND motivo_fim = 'expirada')
    OR (estado = 'cancelada' AND motivo_fim IN ('substituida', 'receber_de_outro_jeito', 'pagamento_para_conferir', 'caixa_fechado')))
);
-- Um pagamento do provedor baixa uma cobrança só.
CREATE UNIQUE INDEX pix_cobranca_pagamento ON pix_cobranca (provedor, id_pagamento) WHERE id_pagamento IS NOT NULL;
-- Uma cobrança aguardando por conta (ou por parte) de cada vez.
CREATE UNIQUE INDEX pix_cobranca_uma_aguardando ON pix_cobranca (pedido_id, lower(coalesce(pagador, ''))) WHERE estado = 'aguardando';
CREATE INDEX pix_cobranca_conferir ON pix_cobranca (provedor, coalesce(conferida_em, gerada_em)) WHERE estado = 'aguardando';
CREATE INDEX pix_cobranca_pedido ON pix_cobranca (pedido_id, id DESC);
-- A conferência do worker também olha as encerradas sem pagamento até 30 min depois da validade.
CREATE INDEX pix_cobranca_encerradas ON pix_cobranca (provedor, expira_em) WHERE estado IN ('cancelada', 'expirada');

CREATE OR REPLACE FUNCTION pix_cobranca_muda_uma_vez() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Encerrada: só a hora da última consulta ao banco muda (o worker continua conferindo a cancelada ou vencida
  -- enquanto o QR ainda pode ser pago no banco: o pagamento achado vira alerta). O resto, nunca.
  IF OLD.estado <> 'aguardando' THEN
    IF (to_jsonb(NEW) - 'conferida_em') IS DISTINCT FROM (to_jsonb(OLD) - 'conferida_em') THEN
      RAISE EXCEPTION 'Cobrança Pix encerrada não muda (RC-17).' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.unidade_id, NEW.pedido_id, NEW.pagador, NEW.sessao_id, NEW.valor_centavos, NEW.provedor, NEW.txid, NEW.copia_e_cola,
      NEW.expira_em, NEW.gerada_por, NEW.gerada_em, NEW.chave)
     IS DISTINCT FROM (OLD.unidade_id, OLD.pedido_id, OLD.pagador, OLD.sessao_id, OLD.valor_centavos, OLD.provedor, OLD.txid, OLD.copia_e_cola,
      OLD.expira_em, OLD.gerada_por, OLD.gerada_em, OLD.chave) THEN
    RAISE EXCEPTION 'Da cobrança Pix só muda a situação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pix_cobranca_transicao BEFORE UPDATE ON pix_cobranca FOR EACH ROW EXECUTE FUNCTION pix_cobranca_muda_uma_vez();
CREATE TRIGGER pix_cobranca_nao_apaga BEFORE DELETE ON pix_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pix_cobranca_sem_truncate BEFORE TRUNCATE ON pix_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Cada aviso de pagamento recebido (e cada pagamento achado pela conferência do worker). Só inserção.
--    Aviso sem autenticidade fica registrado como "recusado", sem efeito.
CREATE TABLE pix_aviso (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provedor       text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  origem         text NOT NULL CHECK (origem IN ('aviso', 'conferencia')),
  recebido_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  autentico      boolean NOT NULL,
  -- Por que foi recusado (código curto, nunca o corpo).
  motivo         text CHECK (motivo ~ '^[a-z_]{3,40}$'),
  id_pagamento   text CHECK (id_pagamento ~ '^[A-Za-z0-9]{1,64}$'),
  txid           text CHECK (txid ~ '^[A-Za-z0-9]{1,35}$'),
  valor_centavos integer CHECK (valor_centavos BETWEEN 1 AND 100000000),
  pago_em        timestamptz,
  cobranca_id    integer REFERENCES pix_cobranca (id),
  resultado      text NOT NULL CHECK (resultado IN (
    'pago',               -- virou pagamento na conta (o Pago de hoje, autor = o provedor)
    'repetido',           -- o mesmo pagamento já tinha sido tratado: nada muda
    'valor_diferente',    -- não marca pago: alerta
    'cobranca_expirada',  -- dinheiro entrou numa cobrança vencida: alerta
    'cobranca_cancelada', -- dinheiro entrou numa cobrança cancelada: alerta
    'conta_ja_paga',      -- a conta (ou a cobrança) já estava paga: alerta, nunca paga duas vezes
    'conta_mudou',        -- a conta mudou e o valor não cabe mais (ou foi dividida): alerta
    'caixa_fechado',      -- o caixa de quem gerou já fechou: alerta
    'txid_desconhecido',  -- não é de nenhuma cobrança nossa: alerta
    'recusado')),         -- sem autenticidade: sem efeito
  alerta_id      bigint REFERENCES aviso (id),
  CONSTRAINT pix_aviso_autentico CHECK (autentico = (resultado <> 'recusado') AND (autentico OR motivo IS NOT NULL)),
  CONSTRAINT pix_aviso_dados CHECK (resultado = 'recusado' OR (id_pagamento IS NOT NULL AND valor_centavos IS NOT NULL AND pago_em IS NOT NULL)),
  CONSTRAINT pix_aviso_alerta CHECK ((alerta_id IS NOT NULL) = (resultado NOT IN ('pago', 'repetido', 'recusado')))
);
-- Cada pagamento do provedor tem UM tratamento com efeito (pagou ou alertou); os outros são "repetido".
CREATE UNIQUE INDEX pix_aviso_um_efeito ON pix_aviso (provedor, id_pagamento) WHERE resultado NOT IN ('repetido', 'recusado');
CREATE INDEX pix_aviso_quando ON pix_aviso (recebido_em);
CREATE INDEX pix_aviso_cobranca ON pix_aviso (cobranca_id) WHERE cobranca_id IS NOT NULL;
CREATE TRIGGER pix_aviso_imutavel BEFORE UPDATE OR DELETE ON pix_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pix_aviso_sem_truncate BEFORE TRUNCATE ON pix_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. O Pago que vem do provedor usa o MESMO caminho do Pago de hoje (pedido_pagamento, "quitada" e
--    pedido_fim), com o autor nulo e a cobrança no lugar da pessoa.
ALTER TABLE pedido_pagamento ADD COLUMN pix_cobranca_id integer UNIQUE REFERENCES pix_cobranca (id);
ALTER TABLE pedido_pagamento ALTER COLUMN por DROP NOT NULL;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND por IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND por IS NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL));

ALTER TABLE pedido_conta_evento ADD COLUMN pix_cobranca_id integer REFERENCES pix_cobranca (id);
ALTER TABLE pedido_conta_evento ALTER COLUMN por DROP NOT NULL;
ALTER TABLE pedido_conta_evento ADD CONSTRAINT pedido_conta_evento_autor CHECK (
  (por IS NOT NULL AND pix_cobranca_id IS NULL) OR (por IS NULL AND pix_cobranca_id IS NOT NULL AND tipo = 'quitada'));

ALTER TABLE pedido_fim ADD COLUMN pix_cobranca_id integer REFERENCES pix_cobranca (id);
ALTER TABLE pedido_fim ALTER COLUMN por DROP NOT NULL;
ALTER TABLE pedido_fim ADD CONSTRAINT pedido_fim_autor CHECK (
  (por IS NOT NULL AND pix_cobranca_id IS NULL) OR (por IS NULL AND pix_cobranca_id IS NOT NULL AND situacao = 'fechado'));

-- A trava do recebimento (migração 0045) passa a aceitar o Pago do provedor: sem pessoa, só Pix, só com a
-- cobrança gerada NESTE caixa (ainda aberto) e para o pedido dela. O resto continua igual.
CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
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

-- 4. Provedor de SIMULAÇÃO (testes e homologação; o código recusa ligá-lo em produção). Faz o papel do
--    "banco": guarda as cobranças que ele criou e os pagamentos simulados, para a consulta do worker
--    funcionar entre processos. Só inserção. Nenhum dado de pessoa.
CREATE TABLE pix_simulador_cobranca (
  txid           text PRIMARY KEY CHECK (txid ~ '^SIMULADO[A-Z0-9]{24}$'),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  expira_em      timestamptz NOT NULL,
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE pix_simulador_pagamento (
  id_pagamento   text PRIMARY KEY CHECK (id_pagamento ~ '^SIMPAG[A-Z0-9]{26}$'),
  txid           text NOT NULL UNIQUE REFERENCES pix_simulador_cobranca (txid),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  pago_em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER pix_simulador_cobranca_imutavel BEFORE UPDATE OR DELETE ON pix_simulador_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pix_simulador_cobranca_sem_truncate BEFORE TRUNCATE ON pix_simulador_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pix_simulador_pagamento_imutavel BEFORE UPDATE OR DELETE ON pix_simulador_pagamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pix_simulador_pagamento_sem_truncate BEFORE TRUNCATE ON pix_simulador_pagamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
