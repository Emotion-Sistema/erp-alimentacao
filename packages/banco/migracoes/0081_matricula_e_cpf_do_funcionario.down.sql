-- Reverte a 0081 (só em desenvolvimento). Com algum CPF gravado (mesmo já corrigido), a reversão é RECUSADA: apagaria
-- dado pessoal e histórico (RC-17). Sem CPF, a matrícula some junto (ela volta igual se a 0081 subir de novo, porque é
-- dada na ordem de cadastro; quem nasceu depois da 0081 ganha o número na mesma ordem).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario_cpf) THEN
    RAISE EXCEPTION 'A 0081 não volta: há CPF de funcionário gravado (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE usuario_cpf;
DROP FUNCTION usuario_cpf_so_encerra();
DROP TRIGGER usuario_matricula_guardada ON usuario;
DROP FUNCTION usuario_matricula_guardar();
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_obrigatoria;
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_positiva;
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_unica;
ALTER TABLE usuario DROP COLUMN matricula;
DROP SEQUENCE usuario_matricula_seq;
