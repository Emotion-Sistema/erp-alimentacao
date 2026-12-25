-- Totem T5, primeira parte (decisão 0066, H80 a H87): o "banco" do provedor de cartão presencial de SIMULAÇÃO (testes,
-- homologação e treino; o código recusa ligá-lo em produção). Faz o papel da adquirente e da maquininha ao lado do totem:
-- guarda as cobranças que "foram ao terminal" e como cada uma terminou, para a consulta funcionar entre processos (como
-- pix_simulador_* e cartao_simulador_cobranca). Só inserção. Nenhum dado de pessoa nem de cartão (não existe cartão: o
-- teste diz ao simulador "aprovou", "recusou" ou "o tempo acabou"). As devoluções vão para a simulador_devolucao (0076),
-- com o nome deste provedor.
-- NENHUM papel além de erp_app e erp_worker (o GRANT geral de papeis-regras.ts) usa estas tabelas: a loja, o site e o
-- totem não recebem permissão nenhuma. A porta ainda não está ligada à cobrança do totem (H86).

-- 1. A cobrança mandada ao terminal. A referência é a NOSSA chave de idempotência: a mesma referência nunca cobra duas
--    vezes (a chave primária garante, mesmo com dois pedidos ao mesmo tempo).
CREATE TABLE cartao_presencial_simulador_cobranca (
  referencia     text PRIMARY KEY CHECK (referencia ~ '^[A-Za-z0-9]{1,35}$'),
  terminal       text NOT NULL CHECK (terminal ~ '^[A-Za-z0-9_-]{1,64}$'),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  expira_em      timestamptz NOT NULL,
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER cartao_presencial_simulador_cobranca_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_simulador_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_simulador_cobranca_sem_truncate BEFORE TRUNCATE ON cartao_presencial_simulador_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Como a cobrança terminou: UMA linha por cobrança, nunca muda (H82). Cancelar e aprovar ao mesmo tempo: a primeira
--    gravação vale e a outra encontra a linha pronta (chave primária). Sem linha e com o prazo vencido: "expirado".
CREATE TABLE cartao_presencial_simulador_fim (
  referencia   text PRIMARY KEY REFERENCES cartao_presencial_simulador_cobranca (referencia),
  situacao     text NOT NULL CHECK (situacao IN ('aprovado', 'recusado', 'cancelado', 'expirado')),
  id_pagamento text UNIQUE CHECK (id_pagamento ~ '^CPRPAG[A-Z0-9]{26}$'),
  em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cartao_presencial_simulador_fim_pago CHECK ((situacao = 'aprovado') = (id_pagamento IS NOT NULL))
);
CREATE TRIGGER cartao_presencial_simulador_fim_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_simulador_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_simulador_fim_sem_truncate BEFORE TRUNCATE ON cartao_presencial_simulador_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
