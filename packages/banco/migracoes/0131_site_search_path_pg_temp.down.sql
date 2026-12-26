-- Volta da 0131: o caminho de busca de antes (`pg_catalog, public`). Não apaga nem muda dado nenhum; o corpo, o dono e as
-- permissões das funções não mudaram na ida.
ALTER FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer)
  SET search_path = pg_catalog, public;
ALTER FUNCTION site_contar(jsonb) SET search_path = pg_catalog, public;
ALTER FUNCTION site_previa_valida(text) SET search_path = pg_catalog, public;
ALTER FUNCTION site_ler_previa(text) SET search_path = pg_catalog, public;
ALTER FUNCTION site_fotos_da_previa(text) SET search_path = pg_catalog, public;
ALTER FUNCTION site_foto_da_previa(text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION site_cardapio_da_previa(text) SET search_path = pg_catalog, public;
ALTER FUNCTION site_situacao_da_categoria(integer) SET search_path = pg_catalog, public;
