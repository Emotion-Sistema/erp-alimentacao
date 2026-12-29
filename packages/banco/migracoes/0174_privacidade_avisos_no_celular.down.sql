-- Reverte a 0174. SÓ DESENVOLVIMENTO E TESTE (o padrão da 0075): tira a versão da Privacidade publicada por ela, e a
-- Privacidade volta à versão que estava no ar antes. Recusada se alguém já publicou outra versão da Privacidade depois (o
-- histórico não se reescreve em silêncio; RC-17). Em homologação e produção, voltar atrás é uma migração nova.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
    WHERE g.chave = 'privacidade' AND v.id > (SELECT max(v2.id) FROM site_versao v2 JOIN site_pagina g2 ON g2.id = v2.pagina_id
      WHERE g2.chave = 'privacidade' AND v2.origem = 'arquivo' AND v2.nota LIKE 'Plano da senha, PR 10:%')) THEN
    RAISE EXCEPTION 'Volta da 0174 recusada: a Privacidade tem versão mais nova que a da 0174 (RC-17). Trate à mão.';
  END IF;
END $$;
ALTER TABLE site_publicacao DISABLE TRIGGER site_publicacao_imutavel;
ALTER TABLE site_versao DISABLE TRIGGER site_versao_imutavel;
CREATE TEMP TABLE versoes_da_0174 ON COMMIT DROP AS
  SELECT v.id FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
  WHERE g.chave = 'privacidade' AND v.origem = 'arquivo' AND v.nota LIKE 'Plano da senha, PR 10:%';
DELETE FROM site_publicacao WHERE versao_id IN (SELECT id FROM versoes_da_0174);
DELETE FROM site_versao WHERE id IN (SELECT id FROM versoes_da_0174);
ALTER TABLE site_versao ENABLE TRIGGER site_versao_imutavel;
ALTER TABLE site_publicacao ENABLE TRIGGER site_publicacao_imutavel;
