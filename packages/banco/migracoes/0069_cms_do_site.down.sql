-- Reverte a 0069 (só desenvolvimento e teste: em produção a reversão é manual, skill migracao-segura).
-- Perde as versões, as fotos enviadas e as publicações do painel do site; o site volta a ler conteudo.ts
-- (a versão do código anterior à E25.4).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    REVOKE ALL ON vitrine_site_pagina, vitrine_site_foto FROM erp_site;
  END IF;
END $$;
DROP FUNCTION site_foto_da_previa(text, text);
DROP FUNCTION site_fotos_da_previa(text);
DROP FUNCTION site_ler_previa(text);
DROP FUNCTION site_previa_valida(text);
DROP VIEW vitrine_site_foto;
DROP VIEW vitrine_site_pagina;
DROP VIEW site_versao_no_ar;
DROP VIEW site_publicacao_vigente;
DROP TABLE site_previa;
DROP TABLE site_pedido_devolvido;
DROP TABLE site_pedido_publicacao;
DROP TABLE site_publicacao_cancelada;
DROP TABLE site_publicacao;
DROP TABLE site_versao_foto;
DROP TABLE site_versao;
DROP TABLE site_foto;
DROP TABLE site_pagina;
DROP FUNCTION site_conferir_cancelamento();
DROP FUNCTION site_conferir_publicacao();
