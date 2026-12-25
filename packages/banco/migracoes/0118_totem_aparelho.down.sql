-- Reverte a 0118 (só em desenvolvimento). Com algum totem cadastrado, código gerado, tentativa registrada ou registro do
-- autor técnico do totem na auditoria, a reversão é RECUSADA: apagaria histórico (RC-17). As travas do autor técnico
-- voltam às da 0081 (só o da loja online), letra por letra.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem) OR EXISTS (SELECT 1 FROM totem_codigo) OR EXISTS (SELECT 1 FROM totem_tentativa)
     OR EXISTS (SELECT 1 FROM auditoria a JOIN usuario u ON u.id = a.usuario_id WHERE u.login = 'sistema.totem') THEN
    RAISE EXCEPTION 'A 0118 não volta: há totem, código, tentativa de pareamento ou registro do totem (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION totem_acesso_recusado(text, integer, text);
DROP FUNCTION totem_do_token(text);
DROP FUNCTION totem_pareamento_usar(bigint, text);
DROP FUNCTION totem_pareamento_tentar(text, text, text);
ALTER TABLE totem DROP CONSTRAINT totem_codigo_usado_fk;
ALTER TABLE totem_codigo DROP CONSTRAINT totem_codigo_tentativa;
DROP TABLE totem_tentativa;
DROP TABLE totem_codigo;
DROP TABLE totem;
DROP FUNCTION totem_tentativa_so_avalia();
DROP FUNCTION totem_codigo_so_encerra();
DROP FUNCTION totem_codigo_hora_do_banco();
DROP FUNCTION totem_so_avanca();

-- As travas da 0081 de volta (primeiro a que guarda a linha, para o autor técnico do totem poder sair).
CREATE OR REPLACE FUNCTION usuario_tecnico_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF lower(OLD.login) = 'sistema.loja_online' THEN
      RAISE EXCEPTION 'o autor técnico da loja não se apaga' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF lower(OLD.login) = 'sistema.loja_online' AND (NEW.login, NEW.nome) IS DISTINCT FROM (OLD.login, OLD.nome) THEN
    RAISE EXCEPTION 'o autor técnico da loja não muda de login nem de nome' USING ERRCODE = 'check_violation';
  END IF;
  IF lower(NEW.login) = 'sistema.loja_online' AND lower(OLD.login) <> 'sistema.loja_online' THEN
    RAISE EXCEPTION 'o login sistema.loja_online é do autor técnico da loja' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION usuario_tecnico_sem_pessoa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.usuario_id AND lower(u.login) = 'sistema.loja_online') THEN
    RAISE EXCEPTION 'o autor técnico da loja não é pessoa: sem cargo e sem CPF (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DELETE FROM usuario WHERE login = 'sistema.totem';

CREATE OR REPLACE FUNCTION usuario_matricula_guardar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.matricula := CASE WHEN NEW.login = 'sistema.loja_online' THEN NULL ELSE nextval('public.usuario_matricula_seq') END;
    RETURN NEW;
  END IF;
  IF NEW.matricula IS DISTINCT FROM OLD.matricula THEN
    RAISE EXCEPTION 'a matrícula não muda (pessoa %)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE usuario DROP CONSTRAINT usuario_tecnico_nao_entra;
ALTER TABLE usuario ADD CONSTRAINT usuario_tecnico_nao_entra CHECK (
  lower(login) <> 'sistema.loja_online'
  OR (NOT ativo AND senha_hash IS NULL AND codigo_hash IS NULL AND totp_segredo IS NULL AND totp_pendente IS NULL AND matricula IS NULL)
);
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_obrigatoria;
ALTER TABLE usuario ADD CONSTRAINT usuario_matricula_obrigatoria CHECK (matricula IS NOT NULL OR login = 'sistema.loja_online');
