-- Reverte a 0150 (só em desenvolvimento). Com algum QR gerado, algum aparelho liberado ou alguma mudança do portão, a
-- reversão é RECUSADA: apagaria o histórico de quem liberou o quê (RC-17).
-- Com uma transação parada na frente (uma venda aberta segura a linha da pessoa, e tirar as chaves estrangeiras pede a tabela
-- usuario só para si), desiste em 5 segundos em vez de esperar para sempre, como a 0149.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM aparelho_qr) OR EXISTS (SELECT 1 FROM aparelho_conhecido WHERE liberado_em IS NOT NULL)
     OR (SELECT count(*) FROM aparelho_portao) > 1 THEN
    RAISE EXCEPTION 'A 0150 não volta: há QR de liberação, aparelho liberado ou mudança do portão registrados (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER sessao_aparelho_nao_muda ON sessao;
DROP FUNCTION sessao_aparelho_nao_muda();
DROP INDEX sessao_aparelho_liberado;
ALTER TABLE sessao DROP COLUMN aparelho_liberado_id;
ALTER TABLE sessao DROP COLUMN aparelho_id;

DROP TABLE aparelho_portao;
DROP FUNCTION aparelho_portao_nasce();
DROP TABLE aparelho_qr;
DROP FUNCTION aparelho_qr_passos();

DROP TRIGGER aparelho_conhecido_hora_do_banco ON aparelho_conhecido;
DROP FUNCTION aparelho_conhecido_hora_do_banco();
DROP INDEX aparelho_conhecido_liberados;
ALTER TABLE aparelho_conhecido DROP CONSTRAINT aparelho_conhecido_liberacao_inteira;
ALTER TABLE aparelho_conhecido DROP COLUMN liberado_em, DROP COLUMN nome, DROP COLUMN via, DROP COLUMN agente;

-- A regra da 0130, letra por letra.
CREATE OR REPLACE FUNCTION aparelho_conhecido_so_marca() RETURNS trigger LANGUAGE plpgsql AS $$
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
