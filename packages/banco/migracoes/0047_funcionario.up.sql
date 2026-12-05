-- E17 parte 4 (RC-13 §3a; decisão 0038): desconto de funcionário e conta do funcionário. Só por inserção
-- (RC-17); as regras antigas de forma e de tipo ganham as novas opções.

-- Percentual do desconto de funcionário (vale a última linha; sem linha: 15%, a regra da casa). Só dono e
-- administrador mudam; mudar não altera pedidos antigos (o desconto grava o percentual aplicado).
CREATE TABLE funcionario_desconto_config (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  porcento smallint NOT NULL CHECK (porcento BETWEEN 1 AND 100),
  por      integer NOT NULL REFERENCES usuario (id),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER funcionario_desconto_config_imutavel BEFORE UPDATE OR DELETE ON funcionario_desconto_config FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_desconto_config_sem_truncate BEFORE TRUNCATE ON funcionario_desconto_config FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Desconto de funcionário: o percentual e o funcionário que se identificou (ele mesmo "autoriza").
ALTER TABLE pedido_desconto ADD COLUMN funcionario_id integer REFERENCES usuario (id);
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_tipo_check;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_tipo_check CHECK (tipo IN ('nenhum', 'porcento', 'valor', 'cortesia', 'funcionario'));
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_forma;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_forma CHECK (
  (tipo = 'nenhum' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'porcento' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'valor' AND porcento IS NULL AND valor_centavos IS NOT NULL AND itens IS NULL AND funcionario_id IS NULL)
  OR (tipo = 'cortesia' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NOT NULL AND funcionario_id IS NULL)
  OR (tipo = 'funcionario' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL AND funcionario_id IS NOT NULL
      AND autorizado_por = funcionario_id AND por <> funcionario_id));

-- Conta do funcionário: o pedido fica pago para a loja e o valor vai para o saldo devedor dele.
ALTER TABLE pedido_pagamento ADD COLUMN funcionario_id integer REFERENCES usuario (id);
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_forma_check;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario'));
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_conta_funcionario
  CHECK ((forma = 'conta_funcionario') = (funcionario_id IS NOT NULL) AND (funcionario_id IS NULL OR funcionario_id <> por));
CREATE INDEX pedido_pagamento_funcionario ON pedido_pagamento (funcionario_id, id) WHERE funcionario_id IS NOT NULL;

-- Quitação da conta do funcionário no caixa (por inteiro ou em partes), na sessão aberta do operador.
CREATE TABLE funcionario_conta_quitacao (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  funcionario_id    integer NOT NULL REFERENCES usuario (id),
  sessao_id         integer NOT NULL REFERENCES caixa_sessao (id),
  forma             text NOT NULL CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito')),
  bandeira          text CHECK (length(btrim(bandeira)) BETWEEN 2 AND 30 AND bandeira !~ '[[:cntrl:]]'),
  comprovante       text CHECK (comprovante ~ '^[0-9A-Za-z-]{4,40}$'),
  valor_centavos    integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  recebido_centavos integer CHECK (recebido_centavos BETWEEN 1 AND 100000000),
  chave             text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por               integer NOT NULL REFERENCES usuario (id),
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT funcionario_conta_quitacao_dinheiro CHECK ((forma = 'dinheiro') = (recebido_centavos IS NOT NULL) AND (recebido_centavos IS NULL OR recebido_centavos >= valor_centavos)),
  CONSTRAINT funcionario_conta_quitacao_cartao CHECK ((forma IN ('debito', 'credito')) = (bandeira IS NOT NULL AND comprovante IS NOT NULL)),
  CONSTRAINT funcionario_conta_quitacao_propria CHECK (funcionario_id <> por)
);
CREATE INDEX funcionario_conta_quitacao_funcionario ON funcionario_conta_quitacao (funcionario_id, id);
CREATE INDEX funcionario_conta_quitacao_sessao ON funcionario_conta_quitacao (sessao_id);
CREATE TRIGGER funcionario_conta_quitacao_na_sessao BEFORE INSERT ON funcionario_conta_quitacao FOR EACH ROW EXECUTE FUNCTION caixa_recebimento_na_sessao();
CREATE TRIGGER funcionario_conta_quitacao_imutavel BEFORE UPDATE OR DELETE ON funcionario_conta_quitacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_conta_quitacao_sem_truncate BEFORE TRUNCATE ON funcionario_conta_quitacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
