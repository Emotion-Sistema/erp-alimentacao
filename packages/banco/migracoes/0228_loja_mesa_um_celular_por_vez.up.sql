-- Segurança S8f do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8f; L3 da revisão do PR 781).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava direto em `mesa_sessao` quantos celulares quisesse
-- numa comanda, de uma vez, sem passar pelos limites do código (30 ativos, 12 entradas por minuto). Os limites do código ficam
-- na tabela `limite_publico`, que a própria loja grava. Com a mesa cheia de celulares falsos, quem chega de verdade não entra ("Muitos
-- celulares nesta mesa") e os números "Cliente N" andam.
-- A correção, no banco: um celular novo por transação (o "Entrar" do código grava um só) e, por comanda, no máximo 12 entradas no
-- minuto do relógio e 30 celulares ativos (sem os tirados pela equipe), os mesmos números de mesa-qr.ts
-- (ENTRADAS_POR_MINUTO_NA_COMANDA e CELULARES_POR_COMANDA; o teste compara). O número é sempre o próximo da comanda (o
-- código usa o total + 1). A trava da mesa que o código já pega deixa as entradas ao mesmo tempo em fila.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilho só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e o gatilho.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_mesa_um_celular_por_vez() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c record;
BEGIN
  IF EXISTS (SELECT 1 FROM mesa_sessao s WHERE s.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'A loja pública grava um celular novo na mesa por vez.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida'))::int AS ativos,
         count(*) FILTER (WHERE s.criada_em >= date_trunc('minute', now()))::int AS no_minuto
    INTO c FROM mesa_sessao s WHERE s.pedido_id = NEW.pedido_id;
  IF c.ativos >= 30 OR c.no_minuto >= 12 OR NEW.numero IS DISTINCT FROM c.total + 1 THEN
    RAISE EXCEPTION 'A loja pública só grava o celular novo dentro dos limites da mesa (30 ativos, 12 por minuto, o próximo número).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_mesa_um_celular_por_vez() FROM PUBLIC;
-- O nome vem depois dos gatilhos da tabela (0039) na ordem alfabética.
CREATE TRIGGER mesa_sessao_um_celular_por_vez BEFORE INSERT ON mesa_sessao
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_mesa_um_celular_por_vez();
