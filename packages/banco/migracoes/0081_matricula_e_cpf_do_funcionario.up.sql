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
--     perde até o uso da sequência, no papeis-regras.ts).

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

-- 3. Papéis: a gestão e o worker já recebem tudo pelas permissões de cada implantação (papeis-regras.ts). A loja e o site
--    nada. Se os papéis já existem (homologação), aplica agora.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT, INSERT, UPDATE ON usuario_cpf TO erp_app;
    GRANT USAGE, SELECT ON SEQUENCE usuario_matricula_seq TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON usuario_cpf FROM erp_loja;
    REVOKE ALL ON SEQUENCE usuario_matricula_seq FROM erp_loja;
  END IF;
END $$;
