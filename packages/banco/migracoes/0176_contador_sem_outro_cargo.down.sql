-- Reverte a 0176 (só em desenvolvimento): tira a trava do banco; a regra volta a ficar só no servidor
-- (`juntaCargoComContador`). Nenhuma linha muda.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER usuario_perfil_contador_sozinho ON usuario_perfil;
DROP FUNCTION usuario_perfil_contador_sozinho();
