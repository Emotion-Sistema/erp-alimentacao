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
