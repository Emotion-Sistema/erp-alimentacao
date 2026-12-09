-- 0066: batimento dos processos de fundo (E22, decisão 0049). Só adiciona.
-- O worker grava aqui, a cada 15 s, que o laço da entrega à produção está girando. A saúde (/api/saude) e o vigia do
-- servidor (infra/backup/vigia.sh) leem: batida velha = worker parado ou travado, mesmo com o processo de pé.
-- Uma linha por processo, atualizada no lugar: é estado técnico do momento, não histórico (RC-17 não se aplica; o
-- histórico do que o worker fez continua na outbox_tratado, na fila e na auditoria). Sem dado pessoal.
CREATE TABLE processo_batimento (
  processo     text PRIMARY KEY CHECK (processo ~ '^[a-z][a-z0-9_-]{0,39}$'),
  iniciado_em  timestamptz NOT NULL,
  batida_em    timestamptz NOT NULL,
  versao       text CHECK (versao IS NULL OR versao ~ '^[0-9a-f]{40}$')
);
