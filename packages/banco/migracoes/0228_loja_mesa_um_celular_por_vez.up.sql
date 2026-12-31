-- Segurança S8f do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8f; L3 da revisão do PR 781).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava direto em `mesa_sessao` quantos celulares quisesse
-- numa comanda, de uma vez, sem passar pelos limites do código (30 ativos, 12 entradas por minuto). Os limites do código ficam
-- na tabela `limite_publico`, que a própria loja grava. Com a mesa cheia de celulares falsos, quem chega de verdade não entra ("Muitos
-- celulares nesta mesa") e os números "Cliente N" andam.
-- Na revisão do PR 810 (B1): um celular falso com o nome de outro cliente da mesa punha pratos na conta dele (o caixa junta
-- pelo nome de quem paga cada item).
-- A correção, no banco (só para a loja; a equipe grava por outros caminhos):
--   - por comanda, no máximo 12 entradas no minuto do relógio (pela hora da linha, a mesma conta do código) e 30 celulares
--     ativos (sem os tirados pela equipe), os mesmos números de mesa-qr.ts (ENTRADAS_POR_MINUTO_NA_COMANDA e
--     CELULARES_POR_COMANDA; o teste compara). Na virada do minuto, a mesa pode encher em cerca de 1 minuto (12 + 12 + 6); o
--     atendente libera vaga com "Tirar da mesa";
--   - o número é sempre o próximo da comanda (o código usa o total + 1);
--   - o nome não pode ser "Mesa", nem "Cliente N", nem um que já está na comanda (outro celular, um item, a divisão ou um
--     pagamento), com a mesma comparação de nomeLivreNaComanda: sem maiúsculas, sem acentos, um espaço só entre as palavras;
--   - o nome não pode ter caractere invisível (o mesmo que o código recusa; 2ª revisão do PR 810). A comparação depende do banco
--     em UTF-8 (o padrão da imagem postgres:16; o ensaio confere, com o lower de "Ø"). Limite: letras de outro alfabeto
--     parecidas com as latinas (o "а" cirílico) passam, como no código;
--   - a comanda tem de estar aberta (sem fim e sem a conta quitada), e o QR tem de ser da mesma mesa e da mesma loja.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilho só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente as funções e o gatilho.

SET LOCAL lock_timeout = '5s';

-- O nome para comparar, como o nomeParaComparar de mesa-qr.ts: NFKD, sem as marcas de acento, minúsculas, um espaço só.
CREATE FUNCTION loja_mesa_nome_para_comparar(p_nome text) RETURNS text LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT btrim(regexp_replace(lower(regexp_replace(normalize(p_nome, NFKD), '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]', '', 'g')),
                              '\s+', ' ', 'g'))
$$;
REVOKE ALL ON FUNCTION loja_mesa_nome_para_comparar(text) FROM PUBLIC;

-- O nome com caractere que não aparece na tela (B1 da 2ª revisão do PR 810), como o semInvisiveis de texto-invisivel.ts:
-- controle (Cc), formato (Cf: direção, largura zero, U+FEFF, hífen invisível e os demais), U+2028, U+2029, os preenchimentos
-- do coreano, o braile vazio e mais de 4 marcas de acento seguidas. Como no código, passam o "junta" e o "não junta"
-- (U+200D, U+200C) fora do alfabeto latino, do grego e do cirílico (entre emojis e nas escritas que os usam) e as
-- letras-etiqueta dentro da bandeira de região. Sem isto, "Ana" com U+FEFF na ponta passava pela comparação (o btrim do
-- PostgreSQL não tira o U+FEFF; o trim do JavaScript tira).
CREATE FUNCTION loja_mesa_tem_invisivel(p_nome text) RETURNS boolean LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_nome ~ '[\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]'
      OR p_nome ~ '[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{5,}'
      OR regexp_replace(regexp_replace(p_nome, '\U0001F3F4[\U000E0020-\U000E007E]+\U000E007F', '', 'g'),
                        '(?<=[^\x01-\u024F\u0370-\u04FF])[\u200C\u200D](?=[^\x01-\u024F\u0370-\u04FF])', '', 'g')
         ~ '[\x01-\x1f\x7f-\x9f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
$$;
REVOKE ALL ON FUNCTION loja_mesa_tem_invisivel(text) FROM PUBLIC;

CREATE FUNCTION loja_mesa_um_celular_por_vez() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c record;
  v_nome text;
BEGIN
  -- A comanda aberta da mesa do QR (B1 e L3 da revisão do PR 810).
  IF NOT EXISTS (SELECT 1 FROM pedido p JOIN mesa_qr q ON q.id = NEW.mesa_qr_id
                 WHERE p.id = NEW.pedido_id AND p.unidade_id = q.unidade_id AND p.mesa = q.mesa)
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id)
     OR (SELECT e.tipo FROM pedido_conta_evento e WHERE e.pedido_id = NEW.pedido_id ORDER BY e.id DESC LIMIT 1) = 'quitada' THEN
    RAISE EXCEPTION 'A loja pública só grava o celular novo na comanda aberta da mesa do QR.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida'))::int AS ativos,
         count(*) FILTER (WHERE s.criada_em >= date_trunc('minute', now()))::int AS no_minuto
    INTO c FROM mesa_sessao s WHERE s.pedido_id = NEW.pedido_id;
  IF c.ativos >= 30 OR c.no_minuto >= 12 OR NEW.numero IS DISTINCT FROM c.total + 1 THEN
    RAISE EXCEPTION 'A loja pública só grava o celular novo dentro dos limites da mesa (30 ativos, 12 por minuto, o próximo número).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O nome (B1): nem o da conta da mesa, nem "Cliente N", nem um que já está na comanda.
  IF NEW.nome IS NOT NULL THEN
    IF loja_mesa_tem_invisivel(NEW.nome) THEN
      RAISE EXCEPTION 'A loja pública só grava o celular novo com um nome sem caracteres invisíveis.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    v_nome := loja_mesa_nome_para_comparar(NEW.nome);
    IF v_nome = 'mesa' OR v_nome ~ '^cliente [0-9]+$' OR EXISTS (
         SELECT 1 FROM (
           SELECT coalesce(s.nome, 'Cliente ' || s.numero) AS nome FROM mesa_sessao s WHERE s.pedido_id = NEW.pedido_id
           UNION SELECT i.cliente FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = NEW.pedido_id AND i.cliente IS NOT NULL
           UNION SELECT unnest(g.pagadores) FROM pedido_divisao_regra g JOIN pedido_divisao d ON d.id = g.divisao_id WHERE d.pedido_id = NEW.pedido_id
           UNION SELECT p.pagador FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id AND p.pagador IS NOT NULL) u
         WHERE loja_mesa_nome_para_comparar(u.nome) = v_nome) THEN
      RAISE EXCEPTION 'A loja pública só grava o celular novo com um nome que não é de outro cliente da mesa.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_mesa_um_celular_por_vez() FROM PUBLIC;
-- O nome vem depois dos gatilhos da tabela (0039) na ordem alfabética.
CREATE TRIGGER mesa_sessao_um_celular_por_vez BEFORE INSERT ON mesa_sessao
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_mesa_um_celular_por_vez();
