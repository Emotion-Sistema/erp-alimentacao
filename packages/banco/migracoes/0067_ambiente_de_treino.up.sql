-- 0067: ambiente de treino (E24, decisão 0050). Só adiciona.
-- O treino roda numa instância e num BANCO SEPARADOS (nome com "treino", ex.: erp_treino). Estas duas tabelas
-- também nascem no banco de verdade, mas lá ficam vazias para sempre: os gatilhos abaixo recusam gravar nelas fora
-- de um banco de treino, mesmo para quem tem permissão de gravar.
--
-- treino_ambiente: a marca de que ESTE banco é de treino (uma linha só, gravada por `pnpm treino` / `erp treino
-- zerar`). A gestão com ERP_AMBIENTE=treino confere a marca ao ligar e recusa um banco sem ela.
CREATE TABLE treino_ambiente (
  id        smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  banco     text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION treino_so_em_banco_de_treino() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Nome do banco: termina em "treino" (ex.: erp_treino) ou, nos testes automáticos, em "treino_teste".
  IF current_database() !~ '^[a-z0-9_]*treino(_teste)?$' THEN
    RAISE EXCEPTION 'treino: o banco % não é de treino (decisão 0050)', current_database() USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'treino_ambiente' THEN
    NEW.banco := current_database();
  ELSIF NOT EXISTS (SELECT 1 FROM treino_ambiente) THEN
    RAISE EXCEPTION 'treino: este banco não tem a marca de treino (decisão 0050)' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER treino_ambiente_so_no_treino BEFORE INSERT ON treino_ambiente
  FOR EACH ROW EXECUTE FUNCTION treino_so_em_banco_de_treino();
CREATE TRIGGER treino_ambiente_so_insercao BEFORE UPDATE OR DELETE ON treino_ambiente
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER treino_ambiente_sem_truncate BEFORE TRUNCATE ON treino_ambiente
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- treino_registro: cada tarefa do roteiro que a pessoa marcou (feita = true) ou desmarcou (feita = false), com
-- quem, em qual cargo e quando. Nada se apaga nem muda (RC-17): desmarcar é uma linha nova. A tarefa é o código
-- do roteiro (packages/dominio/src/treino-roteiros.ts), ex.: "caixa-abrir".
CREATE TABLE treino_registro (
  id         bigserial PRIMARY KEY,
  usuario_id integer NOT NULL REFERENCES usuario (id),
  cargo      text NOT NULL CHECK (cargo ~ '^[a-z_]{1,40}$'),
  tarefa     text NOT NULL CHECK (tarefa ~ '^[a-z0-9-]{1,60}$'),
  feita      boolean NOT NULL,
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX treino_registro_pessoa ON treino_registro (usuario_id, cargo, tarefa, id DESC);

CREATE TRIGGER treino_registro_so_no_treino BEFORE INSERT ON treino_registro
  FOR EACH ROW EXECUTE FUNCTION treino_so_em_banco_de_treino();
CREATE TRIGGER treino_registro_so_insercao BEFORE UPDATE OR DELETE ON treino_registro
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER treino_registro_sem_truncate BEFORE TRUNCATE ON treino_registro
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
