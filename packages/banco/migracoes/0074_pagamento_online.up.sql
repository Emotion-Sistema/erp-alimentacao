-- E27 parte 1 (decisão 0057): pagamento online da loja (Pix). O pedido online é um pedido comum (canal delivery) que
-- espera o pagamento com a reserva de estoque; só a confirmação autenticada do provedor o libera para a cozinha.

-- 1. O autor técnico dos registros do pedido online (RC-17: tudo com autor). Desligado e sem senha: nunca entra.
INSERT INTO usuario (nome, login, senha_hash, ativo, desligado_em) VALUES ('Loja online (sistema)', 'sistema.loja_online', NULL, false, now());

-- 2. Ligar o pagamento online passa a ser escolha da casa (Configurações, Loja online). Pagar na entrega continua travado.
ALTER TABLE loja_online_config DROP CONSTRAINT loja_online_config_pagamento_online_check;
-- Tetos contra segurar o estoque sem pagar (hipótese da 0057; a casa ajusta na Loja online): pedidos aguardando o
-- pagamento por cliente (telefone, conta e IP), unidades por pedido e a parte do livre para venda de cada item que um
-- pedido online pode reservar.
ALTER TABLE loja_online_config ADD COLUMN abertos_por_cliente smallint NOT NULL DEFAULT 2 CHECK (abertos_por_cliente BETWEEN 1 AND 10);
ALTER TABLE loja_online_config ADD COLUMN unidades_por_pedido smallint NOT NULL DEFAULT 30 CHECK (unidades_por_pedido BETWEEN 1 AND 200);
ALTER TABLE loja_online_config ADD COLUMN porcento_do_livre smallint NOT NULL DEFAULT 50 CHECK (porcento_do_livre BETWEEN 1 AND 100);

-- 3. O pedido online: um por pedido. A chave do carrinho é a idempotência do "Pagar". O IP de quem pediu só como resumo
--    curto (o teto de pedidos aguardando por IP). Os valores aplicados ficam versionados aqui (como o preço no item). Só
--    inserção.
CREATE TABLE loja_pedido (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id             integer NOT NULL UNIQUE REFERENCES pedido (id),
  chave                 text NOT NULL UNIQUE CHECK (chave ~ '^[A-Za-z0-9_-]{8,100}$'),
  ip_resumo             text CHECK (ip_resumo ~ '^[0-9a-f]{32}$'),
  conta_id              integer REFERENCES cliente_conta (id),
  receber               text NOT NULL CHECK (receber IN ('entrega', 'retirada')),
  bairro_id             integer REFERENCES loja_online_bairro (id),
  subtotal_centavos     integer NOT NULL CHECK (subtotal_centavos BETWEEN 1 AND 100000000),
  taxa_entrega_centavos integer NOT NULL CHECK (taxa_entrega_centavos BETWEEN 0 AND 1000000),
  desconto_centavos     integer NOT NULL CHECK (desconto_centavos BETWEEN 0 AND 100000000),
  desconto_tipo         text CHECK (desconto_tipo IN ('funcionario', 'convenio')),
  total_centavos        integer NOT NULL CHECK (total_centavos BETWEEN 1 AND 100000000),
  criado_em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT loja_pedido_bairro CHECK ((receber = 'entrega') = (bairro_id IS NOT NULL)),
  CONSTRAINT loja_pedido_desconto CHECK ((desconto_centavos > 0) = (desconto_tipo IS NOT NULL)),
  CONSTRAINT loja_pedido_total CHECK (total_centavos = subtotal_centavos + taxa_entrega_centavos - desconto_centavos)
);
CREATE INDEX loja_pedido_conta ON loja_pedido (conta_id) WHERE conta_id IS NOT NULL;
CREATE INDEX loja_pedido_ip ON loja_pedido (ip_resumo) WHERE ip_resumo IS NOT NULL;
CREATE TRIGGER loja_pedido_imutavel BEFORE UPDATE OR DELETE ON loja_pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pedido_sem_truncate BEFORE TRUNCATE ON loja_pedido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3b. Os links de acompanhamento: cada "Pagar" do carrinho ganha um segredo SORTEADO; aqui só o resumo (a chave do
--     carrinho em texto não revela o link). Só inserção.
CREATE TABLE loja_pedido_link (
  resumo         bytea PRIMARY KEY CHECK (octet_length(resumo) = 32),
  loja_pedido_id integer NOT NULL REFERENCES loja_pedido (id),
  criado_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX loja_pedido_link_pedido ON loja_pedido_link (loja_pedido_id);
CREATE TRIGGER loja_pedido_link_imutavel BEFORE UPDATE OR DELETE ON loja_pedido_link FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pedido_link_sem_truncate BEFORE TRUNCATE ON loja_pedido_link FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. Quem pediu (os únicos dados pessoais do pedido online): nome para chamar, telefone e o endereço da entrega.
--    Só inserção; apagar só na exclusão a pedido (LGPD, a mesma marca da migração 0070).
CREATE TABLE loja_pedido_contato (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  nome           text NOT NULL CHECK (length(nome) BETWEEN 2 AND 80 AND nome !~ '[[:cntrl:]]' AND nome = btrim(nome)),
  telefone       text NOT NULL CHECK (telefone ~ '^[1-9][0-9]{9,10}$'),
  endereco       jsonb CHECK (endereco IS NULL OR (jsonb_typeof(endereco) = 'object' AND octet_length(endereco::text) <= 1000))
);
CREATE TRIGGER loja_pedido_contato_imutavel BEFORE UPDATE OR DELETE ON loja_pedido_contato FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER loja_pedido_contato_sem_truncate BEFORE TRUNCATE ON loja_pedido_contato FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 5. A cobrança online (uma por pedido online). "criando": o pedido e a reserva já estão gravados e falta a resposta do
--    provedor. "estorno_pendente": o dinheiro entrou, mas o pedido não pôde ser feito (a devolução é da parte 2).
CREATE TABLE loja_pagamento (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loja_pedido_id      integer NOT NULL UNIQUE REFERENCES loja_pedido (id),
  forma               text NOT NULL CHECK (forma IN ('pix')),
  provedor            text NOT NULL CHECK (provedor ~ '^[a-z][a-z0-9_]{1,29}$'),
  valor_centavos      integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  estado              text NOT NULL DEFAULT 'criando' CHECK (estado IN ('criando', 'aguardando', 'pago', 'expirado', 'falhou', 'estorno_pendente')),
  criado_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- A cobrança no provedor: o identificador, o "copia e cola" e a validade (preenchidos ao virar "aguardando").
  txid                text UNIQUE CHECK (txid ~ '^[A-Za-z0-9]{1,35}$'),
  copia_e_cola        text CHECK (char_length(copia_e_cola) BETWEEN 10 AND 512 AND copia_e_cola !~ '[[:cntrl:]]'),
  expira_em           timestamptz,
  -- Última consulta ao provedor pela conferência do worker (aviso perdido, vencimento).
  conferida_em        timestamptz,
  -- O pagamento no provedor (único), o valor e a hora: no "pago" e no "estorno_pendente".
  id_pagamento        text UNIQUE CHECK (id_pagamento ~ '^[A-Za-z0-9]{1,64}$'),
  valor_pago_centavos integer CHECK (valor_pago_centavos BETWEEN 1 AND 100000000),
  pago_em             timestamptz,
  encerrado_em        timestamptz,
  -- confirmado_apos_encerrar: pago no prazo, mas a confirmação chegou depois de o sistema encerrar por vencimento.
  -- conta_mudou: a conta do pedido não bateu com o valor pago na hora de liberar (nada vai para a cozinha).
  motivo              text CHECK (motivo IN ('pago', 'expirado', 'falhou', 'sem_estoque', 'loja_fechada', 'valor_diferente', 'pago_depois_de_vencer',
                        'confirmado_apos_encerrar', 'conta_mudou', 'cobranca_ja_paga', 'cobranca_encerrada')),
  CONSTRAINT loja_pagamento_cobranca CHECK (estado IN ('criando', 'falhou') OR (txid IS NOT NULL AND copia_e_cola IS NOT NULL AND expira_em IS NOT NULL)),
  CONSTRAINT loja_pagamento_pago CHECK (estado <> 'pago' OR (id_pagamento IS NOT NULL AND pago_em IS NOT NULL AND valor_pago_centavos = valor_centavos)),
  CONSTRAINT loja_pagamento_dinheiro CHECK (estado <> 'estorno_pendente' OR (id_pagamento IS NOT NULL AND pago_em IS NOT NULL AND valor_pago_centavos IS NOT NULL)),
  CONSTRAINT loja_pagamento_aberto CHECK ((estado IN ('criando', 'aguardando')) = (encerrado_em IS NULL AND motivo IS NULL))
);
CREATE INDEX loja_pagamento_abertos ON loja_pagamento (criado_em) WHERE estado IN ('criando', 'aguardando');
-- O estado só anda para a frente; o pedido, a forma, o provedor, o valor e a criação nunca mudam; a cobrança e o
-- pagamento do provedor, uma vez gravados, também não.
CREATE FUNCTION loja_pagamento_so_avanca() RETURNS trigger LANGUAGE plpgsql AS $$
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
       ('criando', 'aguardando'), ('criando', 'falhou'), ('aguardando', 'pago'), ('aguardando', 'expirado'), ('aguardando', 'falhou'),
       ('aguardando', 'estorno_pendente'), ('expirado', 'estorno_pendente'), ('falhou', 'estorno_pendente'))) THEN
    RAISE EXCEPTION 'A cobrança online não volta de "%" para "%".', OLD.estado, NEW.estado;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_so_avanca BEFORE UPDATE ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_so_avanca();
CREATE TRIGGER loja_pagamento_sem_apagar BEFORE DELETE ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pagamento_sem_truncate BEFORE TRUNCATE ON loja_pagamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 6. O Pago online usa o caminho do Pago de hoje, sem caixa: sessão vazia e a cobrança online no lugar da pessoa.
ALTER TABLE pedido_pagamento ALTER COLUMN sessao_id DROP NOT NULL;
ALTER TABLE pedido_pagamento ADD COLUMN loja_pagamento_id integer UNIQUE REFERENCES loja_pagamento (id);
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma = 'pix'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL));

ALTER TABLE pedido_conta_evento ADD COLUMN loja_pagamento_id integer REFERENCES loja_pagamento (id);
ALTER TABLE pedido_conta_evento DROP CONSTRAINT pedido_conta_evento_autor;
ALTER TABLE pedido_conta_evento ADD CONSTRAINT pedido_conta_evento_autor CHECK (
  (por IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL)
  OR (por IS NULL AND tipo = 'quitada' AND num_nonnulls(pix_cobranca_id, loja_pagamento_id) = 1));

-- A trava do recebimento (0045, 0059) aceita o Pago online sem sessão: só com a cobrança online daquele pedido, já paga
-- e com o mesmo valor. O resto continua igual.
CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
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

-- 7. Os avisos do provedor registram também a cobrança online. Desfechos novos (com alerta): faltou estoque e a loja
--    fechou entre o pagamento e a confirmação (o dinheiro precisa voltar).
ALTER TABLE pix_aviso ADD COLUMN loja_pagamento_id integer REFERENCES loja_pagamento (id);
ALTER TABLE pix_aviso ADD CONSTRAINT pix_aviso_uma_cobranca CHECK (NOT (cobranca_id IS NOT NULL AND loja_pagamento_id IS NOT NULL));
ALTER TABLE pix_aviso DROP CONSTRAINT pix_aviso_resultado_check;
ALTER TABLE pix_aviso ADD CONSTRAINT pix_aviso_resultado_check CHECK (resultado IN (
  'pago', 'repetido', 'valor_diferente', 'cobranca_expirada', 'cobranca_cancelada', 'conta_ja_paga', 'conta_mudou', 'caixa_fechado',
  'txid_desconhecido', 'recusado', 'sem_estoque', 'loja_fechada'));
CREATE INDEX pix_aviso_loja_pagamento ON pix_aviso (loja_pagamento_id) WHERE loja_pagamento_id IS NOT NULL;
