-- Reverte a 0130 (só em desenvolvimento). Com algum aparelho conhecido registrado, a reversão é RECUSADA: apagaria o
-- histórico de onde cada pessoa entrou (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM aparelho_conhecido) OR EXISTS (SELECT 1 FROM aparelho_conhecido_pessoa) THEN
    RAISE EXCEPTION 'A 0130 não volta: há aparelho conhecido registrado (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE aparelho_conhecido_pessoa;
DROP TABLE aparelho_conhecido;
DROP FUNCTION aparelho_conhecido_so_marca();
