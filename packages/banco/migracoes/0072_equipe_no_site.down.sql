-- Reverte a 0072. SÓ DESENVOLVIMENTO E TESTE: apaga as autorizações de imagem, as fotos da equipe e o histórico
-- (em homologação e produção, voltar atrás é uma migração nova que desliga o uso, sem apagar nada; skill
-- migracao-segura).
DROP VIEW vitrine_equipe_foto;
DROP VIEW vitrine_equipe;
DROP VIEW equipe_no_site;
DROP TRIGGER usuario_desligado_sai_do_site ON usuario;
DROP FUNCTION equipe_retirar_no_desligamento();
DROP TRIGGER usuario_sem_cargo_sai_do_site ON usuario_perfil;
DROP FUNCTION equipe_retirar_sem_cargo();
DROP TABLE equipe_autorizacao_retirada;
DROP TABLE equipe_autorizacao;
DROP FUNCTION equipe_conferir_autorizacao();
DROP TABLE equipe_foto;
DROP TABLE equipe_modelo_autorizacao;
