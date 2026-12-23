-- Reverte a 0096: tira a visão das fotos da loja e devolve a site_slug como era (sem caminho de busca próprio). Nada é
-- gravado na visão; nada se perde.
DROP VIEW loja_foto;
ALTER FUNCTION site_slug(text) RESET search_path;
