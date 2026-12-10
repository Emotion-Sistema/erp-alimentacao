-- 0072: equipe no site (E25.6; RC-07 §3.4 e §7; decisão 0055). Só adiciona.
--
-- Cada funcionário só aparece no site com a autorização de imagem registrada: quem registrou, quando, a data em que a
-- pessoa assinou e QUAL texto ela assinou (versão do modelo). Só vai ao site o que ela autorizou: nome de exibição,
-- função e foto. Nada se apaga (RC-17): retirar a autorização ou trocar o cartão é uma linha nova. Desligar o
-- funcionário (ou tirar todos os cargos dele na unidade do site) tira a pessoa do site na hora.

-- 1. O texto da autorização, em versões. O modelo vem do jurídico ou do contador; até lá, PROVISÓRIO.
CREATE TABLE equipe_modelo_autorizacao (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  versao     integer NOT NULL UNIQUE CHECK (versao > 0),
  texto      text NOT NULL CHECK (length(btrim(texto)) BETWEEN 50 AND 8000),
  provisorio boolean NOT NULL,
  origem     text NOT NULL CHECK (origem IN ('arquivo', 'pessoa')),
  feita_por  integer REFERENCES usuario (id),
  feita_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT equipe_modelo_autor CHECK ((origem = 'pessoa') = (feita_por IS NOT NULL))
);

-- 2. As fotos da equipe: separadas da biblioteca do site (nenhuma página usa a foto de uma pessoa sem a autorização
--    dela). WebP refeito pelo servidor, sem EXIF nem GPS. `codigo`: o começo do sha256 (endereço da foto no site).
CREATE TABLE equipe_foto (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo      text NOT NULL UNIQUE CHECK (codigo ~ '^[0-9a-f]{20}$'),
  sha256      text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  conteudo    bytea NOT NULL CHECK (octet_length(conteudo) BETWEEN 1 AND 1048576),
  largura     integer NOT NULL CHECK (largura BETWEEN 1 AND 4000),
  altura      integer NOT NULL CHECK (altura BETWEEN 1 AND 4000),
  enviada_por integer NOT NULL REFERENCES usuario (id),
  enviada_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 3. A autorização: o cartão que a pessoa autorizou. Vale a mais nova de cada pessoa, se não foi retirada.
CREATE TABLE equipe_autorizacao (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id     integer NOT NULL REFERENCES usuario (id),
  modelo_id      integer NOT NULL REFERENCES equipe_modelo_autorizacao (id),
  nome_exibicao  text NOT NULL CHECK (length(btrim(nome_exibicao)) BETWEEN 2 AND 40 AND nome_exibicao !~ '[[:cntrl:]]'),
  funcao         text NOT NULL CHECK (length(btrim(funcao)) BETWEEN 2 AND 40 AND funcao !~ '[[:cntrl:]]'),
  foto_id        integer NOT NULL REFERENCES equipe_foto (id),
  assinada_em    date NOT NULL,
  registrada_por integer NOT NULL REFERENCES usuario (id),
  registrada_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX equipe_autorizacao_pessoa ON equipe_autorizacao (usuario_id, id DESC);

-- 4. Retirada: pela pessoa (pedido dela), pela gestão ou sozinha (sem autor: foi o sistema) no desligamento ou quando
--    a pessoa fica sem cargo na loja do site.
CREATE TABLE equipe_autorizacao_retirada (
  autorizacao_id integer PRIMARY KEY REFERENCES equipe_autorizacao (id),
  motivo         text NOT NULL CHECK (motivo IN ('pessoa', 'gestao', 'desligamento', 'sem_cargo')),
  por            integer REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT equipe_retirada_autor CHECK ((motivo IN ('desligamento', 'sem_cargo')) = (por IS NULL))
);

CREATE TRIGGER equipe_modelo_imutavel BEFORE UPDATE OR DELETE ON equipe_modelo_autorizacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_foto_imutavel BEFORE UPDATE OR DELETE ON equipe_foto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_autorizacao_imutavel BEFORE UPDATE OR DELETE ON equipe_autorizacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_retirada_imutavel BEFORE UPDATE OR DELETE ON equipe_autorizacao_retirada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_modelo_sem_truncate BEFORE TRUNCATE ON equipe_modelo_autorizacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_foto_sem_truncate BEFORE TRUNCATE ON equipe_foto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_autorizacao_sem_truncate BEFORE TRUNCATE ON equipe_autorizacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_retirada_sem_truncate BEFORE TRUNCATE ON equipe_autorizacao_retirada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4b. Antes de gravar uma autorização: trava a linha do funcionário (FOR SHARE: o desligamento e a retirada do cargo
--     esperam esta gravação terminar, e esta espera o desligamento que já começou) e confere de novo, dentro da mesma
--     transação, que a pessoa está ativa e tem cargo na loja do site. Também confere que ela assinou o texto depois de
--     ele existir (a data da assinatura não pode ser antes da criação da versão do modelo).
CREATE FUNCTION equipe_conferir_autorizacao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  v_ativo boolean;
  v_texto_de date;
BEGIN
  SELECT ativo INTO v_ativo FROM public.usuario WHERE id = NEW.usuario_id FOR SHARE;
  IF NOT coalesce(v_ativo, false) OR NOT EXISTS (
    SELECT 1 FROM public.usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM public.site_unidade)
  ) THEN
    RAISE EXCEPTION 'equipe: pessoa desligada ou sem cargo na loja do site não vai ao site' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (m.feita_em AT TIME ZONE coalesce((SELECT fuso_horario FROM public.site_unidade), 'America/Sao_Paulo'))::date INTO v_texto_de
  FROM public.equipe_modelo_autorizacao m WHERE m.id = NEW.modelo_id;
  IF NEW.assinada_em < v_texto_de THEN
    RAISE EXCEPTION 'equipe: assinatura com data anterior ao texto da autorização' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION equipe_conferir_autorizacao() FROM PUBLIC;
CREATE TRIGGER equipe_autorizacao_conferida BEFORE INSERT ON equipe_autorizacao FOR EACH ROW EXECUTE FUNCTION equipe_conferir_autorizacao();

-- 5. Desligou: a autorização que valia é retirada na mesma transação (motivo "desligamento"). Readmitido, só volta ao
--    site com autorização nova.
CREATE FUNCTION equipe_retirar_no_desligamento() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.equipe_autorizacao_retirada (autorizacao_id, motivo, por)
  SELECT a.id, 'desligamento', NULL
  FROM (SELECT id FROM public.equipe_autorizacao WHERE usuario_id = NEW.id ORDER BY id DESC LIMIT 1) a
  WHERE NOT EXISTS (SELECT 1 FROM public.equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION equipe_retirar_no_desligamento() FROM PUBLIC;
CREATE TRIGGER usuario_desligado_sai_do_site AFTER UPDATE OF ativo ON usuario
  FOR EACH ROW WHEN (OLD.ativo AND NOT NEW.ativo) EXECUTE FUNCTION equipe_retirar_no_desligamento();

-- 5b. Ficou sem cargo na loja do site (tirou o último cargo dela ou trocou de unidade): a autorização que valia é
--     retirada (motivo "sem_cargo"). Assim, devolver o cargo não traz o cartão antigo: só autorização nova. Trava antes
--     a linha do funcionário (espera uma gravação de autorização em andamento) e só então confere.
CREATE FUNCTION equipe_retirar_sem_cargo() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM 1 FROM public.usuario WHERE id = NEW.usuario_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM public.site_unidade)
  ) THEN
    INSERT INTO public.equipe_autorizacao_retirada (autorizacao_id, motivo, por)
    SELECT a.id, 'sem_cargo', NULL
    FROM (SELECT id FROM public.equipe_autorizacao WHERE usuario_id = NEW.usuario_id ORDER BY id DESC LIMIT 1) a
    WHERE NOT EXISTS (SELECT 1 FROM public.equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION equipe_retirar_sem_cargo() FROM PUBLIC;
CREATE TRIGGER usuario_sem_cargo_sai_do_site AFTER UPDATE OF removido_em, unidade_id ON usuario_perfil
  FOR EACH ROW WHEN ((OLD.removido_em IS NULL AND NEW.removido_em IS NOT NULL) OR OLD.unidade_id IS DISTINCT FROM NEW.unidade_id)
  EXECUTE FUNCTION equipe_retirar_sem_cargo();

-- 6. Quem está no site agora: a autorização mais nova de cada pessoa, não retirada, de quem está ativo e tem cargo
--    na unidade do site.
CREATE VIEW equipe_no_site AS
SELECT a.id AS autorizacao_id, a.usuario_id, a.nome_exibicao, a.funcao, a.foto_id
FROM (SELECT DISTINCT ON (usuario_id) * FROM equipe_autorizacao ORDER BY usuario_id, id DESC) a
JOIN usuario u ON u.id = a.usuario_id AND u.ativo
WHERE NOT EXISTS (SELECT 1 FROM equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id)
  AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM site_unidade));

-- 7. Visões públicas (papel erp_site): só o que a pessoa autorizou. Sem id, login, nome do cadastro, cargo ou datas.
CREATE VIEW vitrine_equipe AS
SELECT e.nome_exibicao AS nome, e.funcao, f.codigo AS foto, f.largura, f.altura
FROM equipe_no_site e JOIN equipe_foto f ON f.id = e.foto_id;

CREATE VIEW vitrine_equipe_foto AS
SELECT f.codigo, f.conteudo
FROM equipe_foto f
WHERE EXISTS (SELECT 1 FROM equipe_no_site e WHERE e.foto_id = f.id);

-- 8. O modelo da autorização, versão 1: PROVISÓRIO até o jurídico ou o contador entregar o texto (não é texto jurídico).
INSERT INTO equipe_modelo_autorizacao (versao, texto, provisorio, origem) VALUES (1,
'TEXTO PROVISÓRIO: será trocado pelo modelo do jurídico ou do contador da empresa.

Eu, funcionário(a) da casa, autorizo a empresa a mostrar no site dela, na parte "Nossa equipe", somente:
- o nome que eu escolhi para aparecer (nome de exibição);
- a minha função na casa;
- a foto que eu aprovei.

Nenhum outro dado meu vai ao site. Posso retirar esta autorização quando quiser, falando com a gestão; quando eu sair da
empresa, meu cartão sai do site sozinho.', true, 'arquivo');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    GRANT SELECT ON vitrine_equipe, vitrine_equipe_foto TO erp_site;
  END IF;
END $$;
