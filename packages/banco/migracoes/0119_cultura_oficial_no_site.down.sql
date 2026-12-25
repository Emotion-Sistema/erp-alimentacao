-- Reverte a 0119. SÓ DESENVOLVIMENTO E TESTE (em homologação e produção, voltar atrás é pelo painel: "voltar para esta
-- versão" grava uma versão nova igual à antiga; skill migracao-segura). Como a volta da 0075: apaga a versão do Quem
-- somos que a 0119 gravou e a publicação dela, e a página volta à versão que estava no ar antes.
-- RECUSA se o Quem somos mudou depois da 0119 (versão nova, outra publicação, prévia ou pedido de publicação da versão
-- dela): aí nada se apaga. Se a 0119 não gravou versão (deixou só o aviso), não há o que desfazer. A auditoria fica.
DO $$
DECLARE
  v record;
  pub integer;
BEGIN
  SELECT x.id, x.pagina_id, x.numero INTO v
  FROM site_versao x JOIN site_pagina g ON g.id = x.pagina_id
  WHERE g.chave = 'quem-somos' AND x.origem = 'arquivo' AND x.nota LIKE 'Cultura oficial (migração 0119):%';
  IF v.id IS NULL THEN
    RETURN;
  END IF;
  SELECT id INTO pub FROM site_publicacao WHERE versao_id = v.id AND origem = 'arquivo' AND acao = 'publicar';
  IF EXISTS (SELECT 1 FROM site_versao WHERE pagina_id = v.pagina_id AND numero > v.numero)
     OR EXISTS (SELECT 1 FROM site_publicacao WHERE pagina_id = v.pagina_id AND id > pub)
     OR EXISTS (SELECT 1 FROM site_previa WHERE versao_id = v.id)
     OR EXISTS (SELECT 1 FROM site_pedido_publicacao WHERE versao_id = v.id) THEN
    RAISE EXCEPTION 'A 0119 não volta: o Quem somos mudou depois dela (o histórico não se apaga). Volte pelo painel.'
      USING ERRCODE = 'check_violation';
  END IF;

  ALTER TABLE site_publicacao DISABLE TRIGGER site_publicacao_imutavel;
  ALTER TABLE site_versao_foto DISABLE TRIGGER site_versao_foto_imutavel;
  ALTER TABLE site_versao DISABLE TRIGGER site_versao_imutavel;
  DELETE FROM site_publicacao WHERE id = pub;
  DELETE FROM site_versao_foto WHERE versao_id = v.id;
  DELETE FROM site_versao WHERE id = v.id;
  ALTER TABLE site_versao ENABLE TRIGGER site_versao_imutavel;
  ALTER TABLE site_versao_foto ENABLE TRIGGER site_versao_foto_imutavel;
  ALTER TABLE site_publicacao ENABLE TRIGGER site_publicacao_imutavel;
END $$;
