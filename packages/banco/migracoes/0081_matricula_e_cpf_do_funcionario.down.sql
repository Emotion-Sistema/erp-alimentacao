-- Reverte a 0081 (só em desenvolvimento). Com algum CPF gravado (mesmo já corrigido), a reversão é RECUSADA: apagaria
-- dado pessoal e histórico (RC-17). Sem CPF, a matrícula some junto. Se a 0081 subir de novo, a matrícula é dada outra vez
-- na ordem de cadastro (criado_em, depois id), de 1 em diante e sem buracos: NÃO é garantido que cada pessoa receba o
-- mesmo número de antes (um cadastro desfeito no meio gasta um número da sequência e deixa um buraco, que a nova
-- numeração fecha). Por isso esta volta só serve em desenvolvimento, antes de alguém usar a matrícula.
-- Os logins só de números que a 0081 renomeou (registrados na auditoria) voltam ao nome antigo, se ninguém os mudou
-- depois. A auditoria fica (nada se apaga).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario_cpf) THEN
    RAISE EXCEPTION 'A 0081 não volta: há CPF de funcionário gravado (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER usuario_perfil_sem_tecnico ON usuario_perfil;
DROP TRIGGER usuario_cpf_sem_tecnico ON usuario_cpf;
DROP FUNCTION usuario_tecnico_sem_pessoa();
DROP TRIGGER usuario_tecnico_guardado ON usuario;
DROP FUNCTION usuario_tecnico_guardar();
ALTER TABLE usuario DROP CONSTRAINT usuario_tecnico_nao_entra;
DROP TABLE usuario_cpf;
DROP FUNCTION usuario_cpf_so_encerra();
DROP TRIGGER usuario_matricula_guardada ON usuario;
DROP FUNCTION usuario_matricula_guardar();
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_obrigatoria;
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_positiva;
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_unica;
ALTER TABLE usuario DROP COLUMN matricula;
DROP SEQUENCE usuario_matricula_seq;

-- Login só de números: volta o nome antigo (o registro mais recente de cada pessoa) e o registro da volta.
ALTER TABLE usuario DROP CONSTRAINT usuario_login_com_letra;
WITH renomeados AS (
  SELECT DISTINCT ON (alvo_id) alvo_id::int AS id, detalhes->>'loginAntes' AS antes, detalhes->>'loginDepois' AS depois
  FROM auditoria
  WHERE acao = 'usuarios.gerenciar' AND alvo_tipo = 'usuario' AND detalhes->>'operacao' = 'renomear_login' AND detalhes->>'migracao' = '0081'
    AND detalhes->>'motivo' = 'so_numeros'
  ORDER BY alvo_id, id DESC
), voltaram AS (
  UPDATE usuario u SET login = r.antes FROM renomeados r WHERE u.id = r.id AND u.login = r.depois
    AND NOT EXISTS (SELECT 1 FROM usuario o WHERE lower(o.login) = lower(r.antes))
  RETURNING u.id, r.antes, r.depois
)
INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
SELECT NULL, 'usuarios.gerenciar', 'permitido', 'usuario', v.id::text,
       jsonb_build_object('operacao', 'renomear_login', 'motivo', 'volta_da_0081', 'migracao', '0081', 'loginAntes', v.depois, 'loginDepois', v.antes)
FROM voltaram v
ORDER BY v.id;
