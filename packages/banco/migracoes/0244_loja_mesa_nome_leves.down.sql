-- Volta da 0244: as duas funções do nome da mesa como a 0228 as criou.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION loja_mesa_nome_para_comparar(p_nome text) RETURNS text LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT btrim(regexp_replace(lower(regexp_replace(normalize(p_nome, NFKD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')),
                              '\s+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION loja_mesa_tem_invisivel(p_nome text) RETURNS boolean LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_nome ~ '[\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]'
      OR p_nome ~ '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{5,}'
      OR regexp_replace(regexp_replace(p_nome, '\U0001F3F4[\U000E0020-\U000E007E]+\U000E007F', '', 'g'),
                        '(?<=[^\x01-\u024F\u0370-\u04FF])[\u200C\u200D](?=[^\x01-\u024F\u0370-\u04FF])', '', 'g')
         ~ '[\x01-\x1f\x7f-\x9f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
$$;
