-- Cartão presencial pela Mercado Pago Point (decisão 0066, H250 a H259; decisão do responsável de 26/12/2026): o que o
-- adaptador precisa guardar, porque a Mercado Pago só consulta uma ordem pelo número DELA (order_id, "ORD" + 26 letras e
-- números) e não pela nossa referência (consulta pelo external_reference: NÃO ENCONTRADA na documentação; H254).
-- Só inserção (RC-17). Nenhum dado de pessoa nem de cartão: a referência, o terminal, o valor e os números da Mercado Pago.
-- NENHUM papel além de erp_app e erp_worker (o GRANT geral de papeis-regras.ts) usa estas tabelas: a loja, o site e o
-- totem não recebem permissão nenhuma (quem chama o provedor pelo totem é decisão do PR do motor, B4 da H86).

-- 1. A cobrança como foi pedida, gravada ANTES de falar com a Mercado Pago: a mesma referência sempre manda o MESMO pedido
--    (a mesma chave de idempotência com outro corpo seria recusada por ela), e outro valor ou terminal é recusado aqui.
CREATE TABLE cartao_presencial_mp_cobranca (
  referencia        text PRIMARY KEY CHECK (referencia ~ '^[A-Za-z0-9]{1,35}$'),
  terminal          text NOT NULL CHECK (terminal ~ '^[A-Za-z0-9_-]{1,64}$'),
  valor_centavos    integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  validade_segundos integer NOT NULL CHECK (validade_segundos BETWEEN 30 AND 10800),
  descricao         text NOT NULL CHECK (char_length(descricao) <= 140),
  criada_em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER cartao_presencial_mp_cobranca_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_cobranca_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. O número da ordem que a Mercado Pago deu: UM por cobrança e uma cobrança por ordem (a primeira gravação vale).
CREATE TABLE cartao_presencial_mp_ordem (
  referencia text PRIMARY KEY REFERENCES cartao_presencial_mp_cobranca (referencia),
  order_id   text NOT NULL UNIQUE CHECK (order_id ~ '^ORD[A-Za-z0-9]{26}$'),
  criada_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER cartao_presencial_mp_ordem_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_ordem FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_ordem_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_ordem FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. Cada envio da criação à Mercado Pago e cada recusa certa dela (a ordem NÃO foi criada: terminal ocupado, pedido
--    inválido, credencial recusada). Sem o número da ordem, a consulta só diz "ela não conhece" quando TODO envio foi
--    recusado com certeza; senão (resposta perdida), não adivinha.
CREATE TABLE cartao_presencial_mp_envio (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  referencia text NOT NULL REFERENCES cartao_presencial_mp_cobranca (referencia),
  resultado  text NOT NULL CHECK (resultado IN ('enviado', 'recusado')),
  codigo     text CHECK (codigo ~ '^[A-Za-z0-9_]{1,64}$'),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cartao_presencial_mp_envio_codigo CHECK ((resultado = 'recusado') = (codigo IS NOT NULL))
);
CREATE INDEX cartao_presencial_mp_envio_referencia ON cartao_presencial_mp_envio (referencia);
CREATE TRIGGER cartao_presencial_mp_envio_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_envio_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. A devolução que a Mercado Pago aceitou (resposta 201 do /refund), pela NOSSA chave: a mesma chave é sempre a mesma
--    devolução. A situação (processando, feita) vem sempre da consulta da ordem.
CREATE TABLE cartao_presencial_mp_devolucao (
  chave          text PRIMARY KEY CHECK (chave ~ '^[A-Za-z0-9]{1,35}$'),
  order_id       text NOT NULL REFERENCES cartao_presencial_mp_ordem (order_id),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  id_devolucao   text NOT NULL UNIQUE CHECK (id_devolucao ~ '^[A-Za-z0-9]{1,64}$'),
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cartao_presencial_mp_devolucao_ordem ON cartao_presencial_mp_devolucao (order_id);
CREATE TRIGGER cartao_presencial_mp_devolucao_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_devolucao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_devolucao_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_devolucao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
