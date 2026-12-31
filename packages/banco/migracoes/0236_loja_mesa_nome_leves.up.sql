-- Os leves da revisão do PR 810 (Segurança S8f, migração 0228; decisão 0059, adendo S8f), 31/12/2026.
--   - L1: no nome do celular da mesa, o "junta" e o "não junta" (U+200D, U+200C) não valem ao lado de marca de acento (U+034F,
--     o junta-grafema, e as do bloco U+0300 a U+036F) nem de espaço largo (U+00A0 já estava; U+1680, U+2000 a U+200A, U+202F,
--     U+205F, U+3000): ali eles também são invisíveis. E a comparação tira os seletores de variação (U+FE00 a U+FE0F, U+180B a
--     U+180D, U+180F, U+E0100 a U+E01EF), como o código (são marcas, e o código tira as marcas): "Ana" com U+FE0F é "Ana".
--   - L2: a regra é QUASE igual ao semInvisiveis do código. Limite: o código aceita o "junta" só entre emojis e nas escritas
--     árabe e indianas; o banco, ao lado de qualquer letra fora do latino, do grego e do cirílico (o PostgreSQL não tem as
--     classes Unicode de emoji e de escrita). As letras parecidas de outro alfabeto (o "а" cirílico) passam nos dois.
-- Só troca as duas funções da 0228 (CREATE OR REPLACE); a volta devolve as da 0228. Nada se apaga.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION loja_mesa_nome_para_comparar(p_nome text) RETURNS text LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT btrim(regexp_replace(lower(regexp_replace(normalize(p_nome, NFKD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f\ufe00-\ufe0f\u180b-\u180d\u180f\U000E0100-\U000E01EF]', '', 'g')),
                              '\s+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION loja_mesa_tem_invisivel(p_nome text) RETURNS boolean LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_nome ~ '[\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]'
      OR p_nome ~ '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{5,}'
      OR regexp_replace(regexp_replace(p_nome, '\U0001F3F4[\U000E0020-\U000E007E]+\U000E007F', '', 'g'),
                        '(?<=[^\x01-\u024F\u0300-\u036F\u0370-\u04FF\u1680\u2000-\u200A\u202F\u205F\u3000])[\u200C\u200D](?=[^\x01-\u024F\u0300-\u036F\u0370-\u04FF\u1680\u2000-\u200A\u202F\u205F\u3000])', '', 'g')
         ~ '[\x01-\x1f\x7f-\x9f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
$$;
