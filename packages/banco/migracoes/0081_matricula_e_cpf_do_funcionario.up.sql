-- Matrícula e CPF do funcionário (decisão 0063; ideia 18 do responsável, aprovada em 15/12/2026).
--   - Matrícula: um número curto por pessoa, gerado pelo banco em sequência, que nunca muda e nunca é reaproveitado. É a
--     "cara" do id da pessoa (usuario.id): uma pessoa, uma linha, uma matrícula. Os que já existem ganham a matrícula na
--     ordem de cadastro (criado_em, depois id). O autor técnico da loja online (sistema.loja_online, migração 0074) não é
--     pessoa e fica sem matrícula. A tela mostra com 4 dígitos (0001); passa de 9999 sozinha (10000).
--   - CPF: só o resumo (HMAC-SHA256 com chave tirada de ERP_CHAVE_SEGREDOS, que fica fora do banco) para achar a pessoa e
--     recusar repetido, e o CPF cifrado (AES-256-GCM, a mesma chave) para quem cadastra funcionários conferir. O CPF em
--     claro nunca chega ao banco. Fica numa tabela própria, só de inserção: corrigir o CPF encerra a linha de antes (com
--     quem e quando) e grava outra. Um CPF vigente por pessoa e uma pessoa por CPF vigente (ativa ou desligada: a pessoa
--     desligada que volta com o mesmo CPF é a mesma linha e recupera a mesma matrícula).
--   - O papel da loja (erp_loja) e os do site não leem nada disto (não recebem a tabela nova nem as colunas novas; a loja
--     perde até o uso da sequência, no papeis-regras.ts). O worker também não lê o CPF (não precisa).
--   Revisão do PR 320 (16/12/2026):
--   - login só de números: no campo de entrada, só números é a matrícula. Um login antigo "N" igual à matrícula de outra
--     pessoa fazia as senhas erradas dele bloquearem a outra. Os que existirem são RENOMEADOS (antigo.N), com registro na
--     auditoria (antes e depois); a volta desta migração devolve o nome antigo. Depois, o banco recusa login só de números.
--   - o autor técnico da loja (sistema.loja_online) não vira pessoa: fica sempre desligado, sem senha, sem código, sem
--     segundo fator e sem matrícula; o login e o nome dele não mudam; não recebe cargo nem CPF.

-- 0. Login só de números vira "antigo.N" (ou "antigo.N.<id>", se esse já existir), registrado na auditoria. Quem tinha
--    esse login entra pela matrícula ou pelo usuário novo (a gestão vê os dois na lista de Funcionários).
DO $$
DECLARE u record; novo text;
BEGIN
  FOR u IN SELECT id, login FROM usuario WHERE login ~ '^[0-9]+$' ORDER BY id LOOP
    novo := 'antigo.' || u.login;
    IF EXISTS (SELECT 1 FROM usuario WHERE lower(login) = novo) THEN novo := novo || '.' || u.id; END IF;
    UPDATE usuario SET login = novo WHERE id = u.id;
    INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
    VALUES (NULL, 'usuarios.gerenciar', 'permitido', 'usuario', u.id::text,
            jsonb_build_object('operacao', 'renomear_login', 'motivo', 'so_numeros', 'migracao', '0081', 'loginAntes', u.login, 'loginDepois', novo));
  END LOOP;
END $$;
ALTER TABLE usuario ADD CONSTRAINT usuario_login_com_letra CHECK (login !~ '^[0-9]+$');

-- 1. Matrícula.
CREATE SEQUENCE usuario_matricula_seq AS integer MINVALUE 1 NO CYCLE;
ALTER TABLE usuario ADD COLUMN matricula integer;
WITH ordem AS (
  SELECT id, row_number() OVER (ORDER BY criado_em, id) AS n FROM usuario WHERE login <> 'sistema.loja_online'
)
UPDATE usuario u SET matricula = o.n FROM ordem o WHERE u.id = o.id;
SELECT setval('usuario_matricula_seq', coalesce((SELECT max(matricula) FROM usuario), 0) + 1, false);
ALTER TABLE usuario ADD CONSTRAINT usuario_matricula_unica UNIQUE (matricula);
ALTER TABLE usuario ADD CONSTRAINT usuario_matricula_positiva CHECK (matricula > 0);
-- Só o autor técnico fica sem matrícula.
ALTER TABLE usuario ADD CONSTRAINT usuario_matricula_obrigatoria CHECK (matricula IS NOT NULL OR login = 'sistema.loja_online');

-- O banco dá o número (o que vier no INSERT é ignorado) e recusa qualquer mudança depois. SECURITY DEFINER: quem insere
-- não precisa da sequência (a loja nem tem; a gestão e o worker têm pelas permissões de sempre).
CREATE FUNCTION usuario_matricula_guardar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
REVOKE ALL ON FUNCTION usuario_matricula_guardar() FROM PUBLIC;
CREATE TRIGGER usuario_matricula_guardada BEFORE INSERT OR UPDATE ON usuario FOR EACH ROW EXECUTE FUNCTION usuario_matricula_guardar();

-- 2. CPF. Linha vigente = sem `ate`. Corrigir: encerra a vigente (ate, ate_por) e grava outra, na mesma transação.
CREATE TABLE usuario_cpf (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id  integer NOT NULL REFERENCES usuario (id),
  -- HMAC-SHA256 do CPF (11 números) com a chave derivada de ERP_CHAVE_SEGREDOS, em hexadecimal.
  cpf_resumo  text NOT NULL CHECK (cpf_resumo ~ '^[0-9a-f]{64}$'),
  -- AES-256-GCM (formato v1.iv.tag.dados de segredos.ts).
  cpf_cifrado text NOT NULL CHECK (cpf_cifrado ~ '^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$'),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT now(),
  ate         timestamptz,
  ate_por     integer REFERENCES usuario (id),
  CONSTRAINT usuario_cpf_encerrado CHECK ((ate IS NULL) = (ate_por IS NULL)),
  CONSTRAINT usuario_cpf_ordem CHECK (ate IS NULL OR ate >= em)
);
CREATE UNIQUE INDEX usuario_cpf_vigente_da_pessoa ON usuario_cpf (usuario_id) WHERE ate IS NULL;
CREATE UNIQUE INDEX usuario_cpf_vigente_unico ON usuario_cpf (cpf_resumo) WHERE ate IS NULL;
CREATE INDEX usuario_cpf_pessoa ON usuario_cpf (usuario_id);

-- Só inserção; a única mudança é encerrar uma linha vigente, uma vez. Nada se apaga (RC-17).
CREATE FUNCTION usuario_cpf_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.ate IS NULL AND NEW.ate IS NOT NULL AND NEW.ate_por IS NOT NULL
     AND NEW.id = OLD.id AND NEW.usuario_id = OLD.usuario_id AND NEW.cpf_resumo = OLD.cpf_resumo
     AND NEW.cpf_cifrado = OLD.cpf_cifrado AND NEW.por = OLD.por AND NEW.em = OLD.em THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'usuario_cpf é só de inserção: % recusado', TG_OP USING ERRCODE = 'check_violation';
END $$;
REVOKE ALL ON FUNCTION usuario_cpf_so_encerra() FROM PUBLIC;
CREATE TRIGGER usuario_cpf_so_encerra BEFORE UPDATE OR DELETE ON usuario_cpf FOR EACH ROW EXECUTE FUNCTION usuario_cpf_so_encerra();
CREATE TRIGGER usuario_cpf_sem_truncate BEFORE TRUNCATE ON usuario_cpf FOR EACH STATEMENT EXECUTE FUNCTION usuario_cpf_so_encerra();

-- 3. O autor técnico da loja online não vira pessoa (revisão do PR 320). Antes, um gerente informava um CPF nele (sem
--    cargo, ele passava na regra "dá todos os cargos da pessoa") e o "trazia de volta" com senha e cargo: a loja passava
--    a gravar em nome do intruso. O domínio recusa (usuarios.ts, semAlcance) e o banco também:
--    a) sempre desligado, sem senha, sem código da cozinha, sem segundo fator e sem matrícula;
ALTER TABLE usuario ADD CONSTRAINT usuario_tecnico_nao_entra CHECK (
  lower(login) <> 'sistema.loja_online'
  OR (NOT ativo AND senha_hash IS NULL AND codigo_hash IS NULL AND totp_segredo IS NULL AND totp_pendente IS NULL AND matricula IS NULL)
);
--    b) o login e o nome dele não mudam, ninguém passa a se chamar assim, e a linha não se apaga;
CREATE FUNCTION usuario_tecnico_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
REVOKE ALL ON FUNCTION usuario_tecnico_guardar() FROM PUBLIC;
CREATE TRIGGER usuario_tecnico_guardado BEFORE UPDATE OR DELETE ON usuario FOR EACH ROW EXECUTE FUNCTION usuario_tecnico_guardar();
--    c) não recebe cargo nem CPF (as duas tabelas têm usuario_id).
CREATE FUNCTION usuario_tecnico_sem_pessoa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.usuario_id AND lower(u.login) = 'sistema.loja_online') THEN
    RAISE EXCEPTION 'o autor técnico da loja não é pessoa: sem cargo e sem CPF (%)', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION usuario_tecnico_sem_pessoa() FROM PUBLIC;
CREATE TRIGGER usuario_perfil_sem_tecnico BEFORE INSERT OR UPDATE OF usuario_id ON usuario_perfil FOR EACH ROW EXECUTE FUNCTION usuario_tecnico_sem_pessoa();
CREATE TRIGGER usuario_cpf_sem_tecnico BEFORE INSERT ON usuario_cpf FOR EACH ROW EXECUTE FUNCTION usuario_tecnico_sem_pessoa();

-- 4. Papéis: a gestão recebe a tabela e a sequência pelas permissões de cada implantação (papeis-regras.ts); o worker, a
--    sequência, mas não o CPF (papeis-regras.ts revoga). A loja e o site nada. Se os papéis já existem (homologação),
--    aplica agora.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT, INSERT, UPDATE ON usuario_cpf TO erp_app;
    GRANT USAGE, SELECT ON SEQUENCE usuario_matricula_seq TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON usuario_cpf FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON usuario_cpf FROM erp_loja;
    REVOKE ALL ON SEQUENCE usuario_matricula_seq FROM erp_loja;
  END IF;
END $$;
