-- Reverte a 0073. SÓ DESENVOLVIMENTO E TESTE: apaga as contagens de visitas e cliques do site (em homologação e
-- produção, voltar atrás é uma migração nova que desliga o uso, sem apagar nada; skill migracao-segura).
DROP FUNCTION site_contar(jsonb);
DROP FUNCTION site_caminho_medido(text);
DROP TABLE site_medicao_dia;
