-- Reverte a 0142 (só em desenvolvimento): a visão equipe_no_site e o gatilho da autorização voltam a ser os da 0072.
-- Nada é apagado: a autorização de um contador registrada antes volta a aparecer no site.

CREATE OR REPLACE VIEW equipe_no_site AS
SELECT a.id AS autorizacao_id, a.usuario_id, a.nome_exibicao, a.funcao, a.foto_id
FROM (SELECT DISTINCT ON (usuario_id) * FROM equipe_autorizacao ORDER BY usuario_id, id DESC) a
JOIN usuario u ON u.id = a.usuario_id AND u.ativo
WHERE NOT EXISTS (SELECT 1 FROM equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id)
  AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM site_unidade));

CREATE OR REPLACE FUNCTION equipe_conferir_autorizacao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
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
