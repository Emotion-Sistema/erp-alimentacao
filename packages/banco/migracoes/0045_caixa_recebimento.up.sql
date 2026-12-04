-- E17 parte 2 (RC-13 §2 e §3; decisão 0038): conta e recebimento. Só adiciona; tudo só por inserção
-- (RC-17). Dinheiro em centavos inteiros. Só o caixa recebe e marca Pago (com o caixa aberto).

-- "Pedir a conta" (aplicativo do atendente): a mesa aparece destacada no caixa. Vale a última linha.
CREATE TABLE pedido_conta_pedida (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id integer NOT NULL REFERENCES pedido (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_conta_pedida_pedido ON pedido_conta_pedida (pedido_id, id DESC);
CREATE TRIGGER pedido_conta_pedida_imutavel BEFORE UPDATE OR DELETE ON pedido_conta_pedida FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_conta_pedida_sem_truncate BEFORE TRUNCATE ON pedido_conta_pedida FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Desconto da conta (vale a última linha; "nenhum" tira). Sempre com motivo e autorização de supervisor
-- ou gerente da loja. Porcentagem inteira ou valor; cortesia = itens que a casa não cobra.
CREATE TABLE pedido_desconto (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id      integer NOT NULL REFERENCES pedido (id),
  tipo           text NOT NULL CHECK (tipo IN ('nenhum', 'porcento', 'valor', 'cortesia')),
  porcento       smallint CHECK (porcento BETWEEN 1 AND 100),
  valor_centavos integer CHECK (valor_centavos BETWEEN 1 AND 100000000),
  -- Cortesia: [{"itemId": 12, "quantidade": 1}].
  itens          jsonb CHECK (itens IS NULL OR (jsonb_typeof(itens) = 'array' AND jsonb_array_length(itens) BETWEEN 1 AND 200)),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  autorizado_por integer NOT NULL REFERENCES usuario (id),
  chave          text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_desconto_forma CHECK (
    (tipo = 'nenhum' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NULL)
    OR (tipo = 'porcento' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL)
    OR (tipo = 'valor' AND porcento IS NULL AND valor_centavos IS NOT NULL AND itens IS NULL)
    OR (tipo = 'cortesia' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NOT NULL))
);
CREATE INDEX pedido_desconto_pedido ON pedido_desconto (pedido_id, id DESC);
CREATE TRIGGER pedido_desconto_imutavel BEFORE UPDATE OR DELETE ON pedido_desconto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_desconto_sem_truncate BEFORE TRUNCATE ON pedido_desconto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada pagamento recebido pelo caixa, na sessão aberta dele. Cartão e vale (maquininha avulsa): bandeira
-- e número do comprovante digitados. Dinheiro: quanto o cliente deu (o troco é a diferença).
CREATE TABLE pedido_pagamento (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id         integer NOT NULL REFERENCES pedido (id),
  sessao_id         integer NOT NULL REFERENCES caixa_sessao (id),
  forma             text NOT NULL CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao')),
  bandeira          text CHECK (length(btrim(bandeira)) BETWEEN 2 AND 30 AND bandeira !~ '[[:cntrl:]]'),
  comprovante       text CHECK (comprovante ~ '^[0-9A-Za-z-]{4,40}$'),
  valor_centavos    integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  recebido_centavos integer CHECK (recebido_centavos BETWEEN 1 AND 100000000),
  chave             text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por               integer NOT NULL REFERENCES usuario (id),
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_pagamento_dinheiro CHECK ((forma = 'dinheiro') = (recebido_centavos IS NOT NULL) AND (recebido_centavos IS NULL OR recebido_centavos >= valor_centavos)),
  CONSTRAINT pedido_pagamento_cartao CHECK ((forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')) = (bandeira IS NOT NULL AND comprovante IS NOT NULL))
);
CREATE INDEX pedido_pagamento_pedido ON pedido_pagamento (pedido_id, id);
CREATE INDEX pedido_pagamento_sessao ON pedido_pagamento (sessao_id, id);
CREATE TRIGGER pedido_pagamento_imutavel BEFORE UPDATE OR DELETE ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_pagamento_sem_truncate BEFORE TRUNCATE ON pedido_pagamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Estorno de um pagamento (o registro do pagamento fica): motivo e autorização. Dinheiro estornado sai
-- da gaveta de quem estorna. Um estorno por pagamento.
CREATE TABLE pedido_pagamento_estorno (
  pagamento_id   integer PRIMARY KEY REFERENCES pedido_pagamento (id),
  sessao_id      integer NOT NULL REFERENCES caixa_sessao (id),
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  autorizado_por integer NOT NULL REFERENCES usuario (id),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_pagamento_estorno_sessao ON pedido_pagamento_estorno (sessao_id);
CREATE TRIGGER pedido_pagamento_estorno_imutavel BEFORE UPDATE OR DELETE ON pedido_pagamento_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_pagamento_estorno_sem_truncate BEFORE TRUNCATE ON pedido_pagamento_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Pago: a conta quitada ("quitada") e desfeita por estorno ("reaberta"). Vale o último evento. Só o
-- caixa grava. O pedido só fecha (pedido_fim) com Pago e Entregue.
CREATE TABLE pedido_conta_evento (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id integer NOT NULL REFERENCES pedido (id),
  tipo      text NOT NULL CHECK (tipo IN ('quitada', 'reaberta')),
  total_centavos integer NOT NULL CHECK (total_centavos BETWEEN 0 AND 100000000),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_conta_evento_pedido ON pedido_conta_evento (pedido_id, id DESC);
CREATE TRIGGER pedido_conta_evento_imutavel BEFORE UPDATE OR DELETE ON pedido_conta_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_conta_evento_sem_truncate BEFORE TRUNCATE ON pedido_conta_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Pagamento e estorno só na sessão aberta do próprio operador (a trava do banco repete a do código).
CREATE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF NEW.por <> s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (to_jsonb(NEW) ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_pagamento_na_sessao BEFORE INSERT ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION caixa_recebimento_na_sessao();
CREATE TRIGGER pedido_pagamento_estorno_na_sessao BEFORE INSERT ON pedido_pagamento_estorno FOR EACH ROW EXECUTE FUNCTION caixa_recebimento_na_sessao();
