-- Aparelho conhecido da gestão (Portão 3, revisão do PR 467, MÉDIO 2; decisão 0014, "Limites da gestão na internet").
-- O cookie do aparelho (assinado pelo servidor) só vale como "conhecido" para as PESSOAS que já entraram com sucesso nele
-- (com o segundo fator concluído, quando o cargo pede). Desligar a pessoa revoga. Pensada para a ideia aprovada do
-- "aparelho liberado pelo QR do sócio" (cerebro/ideias-do-cliente.md), sem construí-la agora: o aparelho e cada ligação
-- guardam quem liberou, quando e a revogação (quem, quando, por quê). Nada se apaga (RC-17): revogar é marcar.

CREATE TABLE aparelho_conhecido (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Resumo (SHA-256 em hexadecimal) do cookie; o cookie em si nunca vai para o banco.
  resumo        text NOT NULL UNIQUE CHECK (resumo ~ '^[0-9a-f]{64}$'),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  -- Quem liberou o aparelho (o futuro QR do sócio). Vazio: nasceu de uma entrada certa.
  liberado_por  integer REFERENCES usuario(id),
  revogado_em   timestamptz,
  revogado_por  integer REFERENCES usuario(id),
  motivo        text CHECK (motivo IS NULL OR length(motivo) BETWEEN 1 AND 200)
);

CREATE TABLE aparelho_conhecido_pessoa (
  aparelho_id   bigint NOT NULL REFERENCES aparelho_conhecido(id),
  usuario_id    integer NOT NULL REFERENCES usuario(id),
  primeira_em   timestamptz NOT NULL DEFAULT now(),
  ultima_em     timestamptz NOT NULL DEFAULT now(),
  liberado_por  integer REFERENCES usuario(id),
  revogado_em   timestamptz,
  revogado_por  integer REFERENCES usuario(id),
  motivo        text CHECK (motivo IS NULL OR length(motivo) BETWEEN 1 AND 200),
  PRIMARY KEY (aparelho_id, usuario_id)
);
CREATE INDEX aparelho_conhecido_pessoa_usuario ON aparelho_conhecido_pessoa (usuario_id) WHERE revogado_em IS NULL;

-- Só se marca a revogação e a última entrada: o resto não muda, e nada se apaga. A revogação (quem, quando, por quê) é
-- marcada de uma vez e não volta; quem revogou e o motivo só mudam junto com ela. A última entrada não vai para o futuro.
CREATE FUNCTION aparelho_conhecido_so_marca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Aparelho conhecido não se apaga: revogue (RC-17).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NOT NULL AND (NEW.revogado_em IS DISTINCT FROM OLD.revogado_em OR NEW.revogado_por IS DISTINCT FROM OLD.revogado_por
     OR NEW.motivo IS DISTINCT FROM OLD.motivo) THEN
    RAISE EXCEPTION 'Aparelho conhecido: só se marca a revogação, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NULL AND NEW.revogado_em IS NULL AND (NEW.revogado_por IS DISTINCT FROM OLD.revogado_por OR NEW.motivo IS DISTINCT FROM OLD.motivo) THEN
    RAISE EXCEPTION 'Aparelho conhecido: quem revogou e o motivo só mudam junto com a revogação.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'aparelho_conhecido' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.resumo IS DISTINCT FROM OLD.resumo OR NEW.criado_em IS DISTINCT FROM OLD.criado_em
       OR NEW.liberado_por IS DISTINCT FROM OLD.liberado_por THEN
      RAISE EXCEPTION 'Aparelho conhecido: só se marca a revogação, uma vez.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.aparelho_id IS DISTINCT FROM OLD.aparelho_id OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
       OR NEW.primeira_em IS DISTINCT FROM OLD.primeira_em OR NEW.liberado_por IS DISTINCT FROM OLD.liberado_por
       OR (OLD.revogado_em IS NOT NULL AND NEW.ultima_em IS DISTINCT FROM OLD.ultima_em) THEN
      RAISE EXCEPTION 'Aparelho conhecido da pessoa: só se marca a última entrada e a revogação, uma vez.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ultima_em > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'Aparelho conhecido da pessoa: a última entrada não pode estar no futuro.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aparelho_conhecido_so_marca BEFORE UPDATE OR DELETE ON aparelho_conhecido FOR EACH ROW EXECUTE FUNCTION aparelho_conhecido_so_marca();
CREATE TRIGGER aparelho_conhecido_pessoa_so_marca BEFORE UPDATE OR DELETE ON aparelho_conhecido_pessoa FOR EACH ROW EXECUTE FUNCTION aparelho_conhecido_so_marca();
CREATE TRIGGER aparelho_conhecido_sem_truncate BEFORE TRUNCATE ON aparelho_conhecido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aparelho_conhecido_pessoa_sem_truncate BEFORE TRUNCATE ON aparelho_conhecido_pessoa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O worker não precisa destas tabelas (revisão do PR 467, 2ª rodada, BAIXO). A implantação reaplica as permissões
-- (packages/banco/src/papeis-regras.ts), que repetem este REVOKE.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON aparelho_conhecido, aparelho_conhecido_pessoa FROM erp_worker;
  END IF;
END $$;
