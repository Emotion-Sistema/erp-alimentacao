-- Trava no banco: o cargo de contador não fica junto com outro cargo (decisão 0041, item 9; pendência anotada no diário
-- de 26/12/2026, funcionario-financeiro-contador). O contador é de uma empresa terceirizada, não é funcionário: até aqui a
-- regra estava só no servidor (`juntaCargoComContador`, packages/dominio/src/permissoes.ts). Esta é a segunda trava.
--
--   - Vale para os dois lados, como no servidor: o contador não ganha outro cargo, e quem tem outro cargo não ganha o de
--     contador. Conta os cargos vigentes (removido_em nulo) em QUALQUER unidade (a mesma regra de `ehContadorExterno`).
--   - Confere a linha que fica vigente: INSERT e UPDATE que mude a pessoa, o cargo ou traga um cargo de volta
--     (removido_em voltando a nulo). Tirar cargo (removido_em preenchido) nunca é recusado.
--   - Corrida: a linha da pessoa (usuario) é travada antes de contar. Dois cargos dados ao mesmo tempo à mesma pessoa
--     (o de contador e outro) esperam um pelo outro, e o segundo vê o primeiro. O `darCargo` já trava essa mesma linha
--     antes (travarEConferir), então a ordem das travas não muda.
--   - Dado antigo (de antes de 26/12/2026): quem já tem o cargo de contador junto com outro continua como está (nada é
--     apagado, RC-17); só não ganha mais cargo nenhum, como no servidor. Esta migração não muda nenhuma linha.
--   - Sem permissão nova: a função do gatilho não é chamada por ninguém (REVOKE de PUBLIC), só pelo gatilho.

-- usuario_perfil é lida em todo login: desiste em 5 s em vez de fazer fila atrás de uma leitura longa.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION usuario_perfil_contador_sozinho() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- A pessoa travada: dois cargos dados juntos à mesma pessoa passam um de cada vez.
  PERFORM 1 FROM public.usuario u WHERE u.id = NEW.usuario_id FOR NO KEY UPDATE;
  IF NEW.perfil_codigo = 'contador' THEN
    IF EXISTS (SELECT 1 FROM public.usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL
               AND p.id IS DISTINCT FROM NEW.id AND p.perfil_codigo <> 'contador') THEN
      RAISE EXCEPTION 'O cargo de contador não fica junto com outro cargo: o contador é de empresa terceirizada, não é funcionário.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL
                AND p.id IS DISTINCT FROM NEW.id AND p.perfil_codigo = 'contador') THEN
    RAISE EXCEPTION 'Quem tem o cargo de contador não ganha outro cargo: o contador é de empresa terceirizada, não é funcionário.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION usuario_perfil_contador_sozinho() FROM PUBLIC;

CREATE TRIGGER usuario_perfil_contador_sozinho BEFORE INSERT OR UPDATE OF usuario_id, perfil_codigo, removido_em ON usuario_perfil
  FOR EACH ROW WHEN (NEW.removido_em IS NULL) EXECUTE FUNCTION usuario_perfil_contador_sozinho();
