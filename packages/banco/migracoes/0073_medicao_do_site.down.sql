-- Reverte a 0073. SÓ DESENVOLVIMENTO E TESTE: apaga as contagens de visitas e cliques do site e a versão da
-- Privacidade publicada por ela (em homologação e produção, voltar atrás é uma migração nova que desliga o uso, sem
-- apagar nada; skill migracao-segura). A Privacidade volta à versão que estava no ar antes.
DROP FUNCTION site_contar(jsonb);
DROP TABLE site_medicao_dia;

ALTER TABLE site_publicacao DISABLE TRIGGER site_publicacao_imutavel;
ALTER TABLE site_versao DISABLE TRIGGER site_versao_imutavel;
CREATE TEMP TABLE versoes_da_0073 ON COMMIT DROP AS
  SELECT v.id FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
  WHERE g.chave = 'privacidade' AND v.origem = 'arquivo' AND v.nota LIKE 'E25.7:%';
DELETE FROM site_publicacao WHERE versao_id IN (SELECT id FROM versoes_da_0073);
DELETE FROM site_versao WHERE id IN (SELECT id FROM versoes_da_0073);
ALTER TABLE site_versao ENABLE TRIGGER site_versao_imutavel;
ALTER TABLE site_publicacao ENABLE TRIGGER site_publicacao_imutavel;
