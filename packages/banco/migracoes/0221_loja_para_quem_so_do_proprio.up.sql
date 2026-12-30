-- Segurança S8a do papel da loja pública (erp_loja), 30/12/2026 (decisão 0059, adendo S8a; achado da sondagem da revisão do
-- PR 773). Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava `pedido_item_para_quem` 'outra' no item do
-- pedido online de OUTRO cliente, enquanto a rodada dele ainda esperava (o Pix sem pagar). A 0102 só recusava depois do envio,
-- e a 0112 só conferia que o item é de um pedido da loja online, de qualquer cliente. 'outra' diz à cozinha que o item é para
-- outra pessoa: o alerta de alergia do membro do Clube não vai com ele. Mexe com a segurança de quem come.
-- A correção: direto, a loja só grava a escolha "para quem" do item de um pedido online que ela grava NESTA transação (o
-- "Pagar", que insere o loja_pedido e logo depois as escolhas; a loja não muda loja_pedido, então a linha desta transação é a
-- inserida agora). A escolha pela mesa continua pelas funções do banco (clube_mesa_para_outra, com o segredo da mesa e o da
-- conta), que gravam no papel do dono e não passam por este gatilho.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilho só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e o gatilho.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_para_quem_so_do_proprio() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN loja_pedido o ON o.pedido_id = r.pedido_id
                 WHERE i.id = NEW.pedido_item_id AND o.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'A loja pública só grava "para quem" nos itens do pedido que ela grava agora (o do próprio cliente).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_para_quem_so_do_proprio() FROM PUBLIC;
-- O nome vem depois de pedido_item_para_quem_confere (0102) e pedido_item_para_quem_da_mesa (0112) na ordem alfabética: as
-- recusas de antes (depois do envio, fora da loja online) continuam aparecendo primeiro.
CREATE TRIGGER pedido_item_para_quem_so_do_proprio BEFORE INSERT ON pedido_item_para_quem
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_para_quem_so_do_proprio();
