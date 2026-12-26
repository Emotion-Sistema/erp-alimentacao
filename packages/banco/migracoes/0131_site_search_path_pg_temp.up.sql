-- 0131: as oito funções SECURITY DEFINER do site com `pg_temp` no fim do caminho de busca (revisão de segurança do
-- Portão 3, parte B, achado B1). Elas tinham `search_path = pg_catalog, public`: sem `pg_temp` na lista, o PostgreSQL
-- procura as tabelas temporárias de quem chama ANTES de tudo. Hoje é inofensivo (os papéis do site não têm TEMP e os nomes
-- vêm com `public.`), mas o padrão do projeto é `pg_catalog, public, pg_temp` (como as do totem e as outras 140). Só o
-- caminho de busca muda: o corpo, o dono, as permissões (GRANT/REVOKE) e a assinatura ficam como estão.
ALTER FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer)
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_contar(jsonb) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_previa_valida(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_ler_previa(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_fotos_da_previa(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_foto_da_previa(text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_cardapio_da_previa(text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION site_situacao_da_categoria(integer) SET search_path = pg_catalog, public, pg_temp;
