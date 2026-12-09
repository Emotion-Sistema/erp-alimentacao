-- Reverte a 0071 (só desenvolvimento e teste: em produção a reversão é manual, skill migracao-segura).
-- Apaga as 4 páginas novas com tudo o que foi gravado nelas (as tabelas do painel são só de acréscimo: os gatilhos
-- ficam desligados só durante esta limpeza) e os pratos do almoço escolhidos.
DROP VIEW vitrine_almoco_dia;
DROP TABLE site_almoco_dia;

ALTER TABLE site_previa DISABLE TRIGGER site_previa_imutavel;
ALTER TABLE site_pedido_devolvido DISABLE TRIGGER site_pedido_devolvido_imutavel;
ALTER TABLE site_pedido_publicacao DISABLE TRIGGER site_pedido_publicacao_imutavel;
ALTER TABLE site_publicacao_cancelada DISABLE TRIGGER site_publicacao_cancelada_imutavel;
ALTER TABLE site_publicacao DISABLE TRIGGER site_publicacao_imutavel;
ALTER TABLE site_versao_foto DISABLE TRIGGER site_versao_foto_imutavel;
ALTER TABLE site_versao DISABLE TRIGGER site_versao_imutavel;
ALTER TABLE site_pagina DISABLE TRIGGER site_pagina_imutavel;

CREATE TEMP TABLE paginas_da_0071 ON COMMIT DROP AS
  SELECT id FROM site_pagina WHERE modelo IN ('quem-somos', 'cardapio', 'agenda', 'avisos');
CREATE TEMP TABLE versoes_da_0071 ON COMMIT DROP AS
  SELECT id FROM site_versao WHERE pagina_id IN (SELECT id FROM paginas_da_0071);
DELETE FROM site_previa WHERE versao_id IN (SELECT id FROM versoes_da_0071);
DELETE FROM site_pedido_devolvido WHERE pedido_id IN (SELECT id FROM site_pedido_publicacao WHERE versao_id IN (SELECT id FROM versoes_da_0071));
DELETE FROM site_pedido_publicacao WHERE versao_id IN (SELECT id FROM versoes_da_0071);
DELETE FROM site_publicacao_cancelada WHERE publicacao_id IN (SELECT id FROM site_publicacao WHERE pagina_id IN (SELECT id FROM paginas_da_0071));
DELETE FROM site_publicacao WHERE pagina_id IN (SELECT id FROM paginas_da_0071);
DELETE FROM site_versao_foto WHERE versao_id IN (SELECT id FROM versoes_da_0071);
DELETE FROM site_versao WHERE id IN (SELECT id FROM versoes_da_0071);
DELETE FROM site_pagina WHERE id IN (SELECT id FROM paginas_da_0071);

ALTER TABLE site_previa ENABLE TRIGGER site_previa_imutavel;
ALTER TABLE site_pedido_devolvido ENABLE TRIGGER site_pedido_devolvido_imutavel;
ALTER TABLE site_pedido_publicacao ENABLE TRIGGER site_pedido_publicacao_imutavel;
ALTER TABLE site_publicacao_cancelada ENABLE TRIGGER site_publicacao_cancelada_imutavel;
ALTER TABLE site_publicacao ENABLE TRIGGER site_publicacao_imutavel;
ALTER TABLE site_versao_foto ENABLE TRIGGER site_versao_foto_imutavel;
ALTER TABLE site_versao ENABLE TRIGGER site_versao_imutavel;
ALTER TABLE site_pagina ENABLE TRIGGER site_pagina_imutavel;

ALTER TABLE site_pagina DROP CONSTRAINT site_pagina_modelo_check;
ALTER TABLE site_pagina ADD CONSTRAINT site_pagina_modelo_check
  CHECK (modelo IN ('geral', 'inicio', 'visite', 'perguntas', 'privacidade', 'para-empresas', 'servico', 'livre'));
