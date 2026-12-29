-- Segurança do papel da loja pública (erp_loja), sondagem de 29/12/2026, parte (a), RC-01 (decisão 0059, adendo S1).
-- Condição de todos os ataques: alguém executar SQL como erp_loja (processo da loja invadido ou injeção). É o "curto prazo" da
-- sondagem, no molde das migrações 0120 e 0132: o banco recusa, quando quem grava é a loja, o que ela nunca faz de verdade.
--
-- O que a loja faz de verdade com rodada, item, ticket e consumo (e só isso continua valendo):
--   - o "Pagar" do pedido online: abre o pedido (canal delivery, autor técnico da loja), a rodada ABERTA e os itens com o preço
--     do delivery, e grava o loja_pedido (online) DEPOIS dos itens, na mesma transação;
--   - manda para a cozinha (loja-pagamento.ts, "na entrega" e "fatura inteira"): só nesses dois casos, porque nos outros o
--     pedido online só vai para a cozinha com a confirmação do provedor (worker ou gestão, outro papel);
--   - o QR da mesa (mesa-qr.ts): o celular marca, muda a quantidade e a observação e tira só o item DELE (sessão da mesa), na
--     rodada aberta do pedido da mesa, sem preço (o preço é gravado no envio, pelo atendente, na gestão).
-- Ataques fechados aqui (os números são os da sondagem):
--   A1: a loja marcava "enviada" em rodada de balcão, mesa ou totem (sem baixa e sem ticket; o envio verdadeiro depois saía
--       como "repetido" e nada acontecia), e inseria rodada já enviada em pedido alheio;
--   A3: antes do envio, a loja mudava quantidade e preço (1 centavo) de item de balcão (o envio só grava o preço se vazio);
--   A4: a loja inseria ticket, item do ticket e consumo em balcão ou no pedido do totem com o Pix aguardando: o worker oferecia
--       às telas sem baixa e o envio verdadeiro depois falhava.
-- Como (sem SECURITY DEFINER de propósito, como a 0120 e a 0132: o usuário corrente é o de quem grava):
--   1. na hora (BEFORE): a loja só insere rodada ABERTA e só muda rodada para mandar para a cozinha;
--   2. no fim da transação (gatilho de restrição DEFERRABLE INITIALLY DEFERRED, com WHEN current_user = 'erp_loja'): o WHEN é
--      avaliado NA HORA da gravação (é assim no PostgreSQL), então só entra na fila o que a loja gravou diretamente. O que as
--      funções do sistema (SECURITY DEFINER) gravam roda como o dono e não entra. A conferência fica para o fim porque o
--      loja_pedido nasce depois dos itens no "Pagar". Ela confere:
--        - rodada e item: o pedido é online da própria loja, ou é o item do celular na mesa (regras do QR acima);
--        - rodada enviada, ticket, item do ticket e consumo: o pedido é online da própria loja, "na entrega" ou "fatura inteira",
--          a rodada terminou ENVIADA, com pelo menos um item, e com a baixa (todo item vivo com o consumo e, quando a ficha baixa algo, o movimento de
--          consumo deste pedido). O item do ticket é da rodada do ticket.
-- "Online da própria loja" = loja_pedido com ponto de venda 'online', pedido do canal delivery aberto pelo autor técnico da loja
-- (um loja_pedido inserido pela loja num pedido de balcão ou num delivery lançado pela equipe não vale).
-- Fora daqui (sondagem, próximos passos): A5 e A6 (saldo e movimento de estoque), a outbox e o aviso (S2), e o definitivo (o
-- envio desses dois casos por função estreita ou pelo worker, sem a loja gravar ticket, consumo e estoque direto).
-- Nada se apaga (RC-17); só gatilhos novos. A reversão (.down.sql) tira os gatilhos e as funções, sem tocar em dado.

-- Os gatilhos pedem trava curta nas tabelas da venda: com a venda andando, espera no máximo 5 s (e a migração falha inteira).
SET LOCAL lock_timeout = '5s';

-- 1. Na hora: a loja só insere rodada aberta e só muda rodada para mandar para a cozinha.
CREATE FUNCTION loja_rodada_so_aberta_ou_envio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'aberta' OR NEW.enviada_por IS NOT NULL OR NEW.enviada_em IS NOT NULL OR NEW.movimento_id IS NOT NULL THEN
      RAISE EXCEPTION 'A loja pública só abre rodada (nunca já enviada para a cozinha).' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.estado <> 'enviada' OR OLD.estado = 'enviada' THEN
    RAISE EXCEPTION 'A loja pública só muda a rodada para mandar o próprio pedido online para a cozinha.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_rodada_so_aberta_ou_envio() FROM PUBLIC;
CREATE TRIGGER loja_rodada_so_aberta_ou_envio BEFORE INSERT OR UPDATE ON pedido_rodada FOR EACH ROW EXECUTE FUNCTION loja_rodada_so_aberta_ou_envio();

-- 2. No fim da transação: o que a loja gravou diretamente em rodada, item, ticket, item do ticket e consumo.
CREATE FUNCTION loja_so_o_proprio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rid integer;
  r record;
  p record;
  o record;
  i record;
  online boolean;
BEGIN
  -- A rodada da linha gravada (a rodada do item e do ticket não muda: gatilhos da 0031).
  IF TG_TABLE_NAME = 'pedido_rodada' THEN
    rid := NEW.id;
  ELSIF TG_TABLE_NAME IN ('pedido_item', 'producao_ticket') THEN
    rid := NEW.rodada_id;
  ELSIF TG_TABLE_NAME = 'producao_ticket_item' THEN
    SELECT t.rodada_id INTO rid FROM producao_ticket t WHERE t.id = NEW.ticket_id;
    IF NOT EXISTS (SELECT 1 FROM pedido_item x WHERE x.id = NEW.pedido_item_id AND x.rodada_id = rid) THEN
      RAISE EXCEPTION 'Item do ticket de outra rodada: a loja pública não grava.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    SELECT x.rodada_id INTO rid FROM pedido_item x WHERE x.id = NEW.pedido_item_id;
  END IF;
  SELECT y.id, y.pedido_id, y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = rid;
  SELECT x.id, x.tipo, x.canal, x.mesa, x.unidade_id, x.aberto_por INTO p FROM pedido x WHERE x.id = r.pedido_id;
  SELECT x.id, x.ponto_de_venda, x.fatura_centavos, x.total_centavos INTO o FROM loja_pedido x WHERE x.pedido_id = p.id;
  online := o.id IS NOT NULL AND o.ponto_de_venda = 'online' AND p.canal = 'delivery'
            AND p.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t);

  -- Rodada que a loja abriu e item: o pedido online da própria loja, ou (rodada e item) o celular na mesa. A rodada que a loja
  -- abre e manda para a cozinha na mesma transação (o "na entrega" e a "fatura inteira") é conferida no evento da mudança,
  -- abaixo, que roda depois do gatilho do pagamento (a mensagem dele continua a primeira).
  IF TG_TABLE_NAME = 'pedido_item' OR (TG_TABLE_NAME = 'pedido_rodada' AND TG_OP = 'INSERT') THEN
    IF online THEN
      RETURN NULL;
    END IF;
    IF p.tipo <> 'mesa' OR p.canal <> 'loja' OR (TG_TABLE_NAME = 'pedido_item' AND r.estado = 'enviada') THEN
      RAISE EXCEPTION 'A loja pública só grava rodada e item no próprio pedido online ou na rodada aberta da mesa pelo QR.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_TABLE_NAME = 'pedido_item' THEN
      SELECT x.origem, x.sessao_id, x.lancado_por, x.unitario_centavos, x.removido_por INTO i FROM pedido_item x WHERE x.id = NEW.id;
      IF i.origem <> 'cliente' OR i.sessao_id IS NULL OR i.lancado_por IS NOT NULL OR i.unitario_centavos IS NOT NULL OR i.removido_por IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id
                         WHERE s.id = i.sessao_id AND s.pedido_id = p.id AND q.unidade_id = p.unidade_id AND q.mesa = p.mesa) THEN
        RAISE EXCEPTION 'Na mesa, a loja pública só grava o item do próprio celular, sem preço (o preço é do envio pelo atendente).'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    END IF;
    RETURN NULL;
  END IF;

  -- Rodada mandada para a cozinha, ticket, item do ticket e consumo: só o envio do próprio pedido online, na entrega ou na
  -- fatura inteira.
  IF NOT online
     OR NOT (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
             OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                 AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id))) THEN
    RAISE EXCEPTION 'A loja pública só manda para a cozinha o próprio pedido online para pagar na entrega ou com a fatura inteira da empresa.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- ... a rodada terminou enviada (ticket e consumo nascem só no envio)...
  IF r.estado <> 'enviada' THEN
    RAISE EXCEPTION 'Ticket, consumo ou envio sem a rodada enviada com a baixa do estoque: a loja pública não grava.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- ... com pelo menos um item vivo (revisão do PR 709, L2: a rodada vazia não vai para a cozinha, nem com ticket sem item)...
  IF NOT EXISTS (SELECT 1 FROM pedido_item x WHERE x.rodada_id = r.id AND x.removido_em IS NULL) THEN
    RAISE EXCEPTION 'Rodada sem item: a loja pública não manda para a cozinha.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- ... e com a baixa (RC-01): todo item vivo com o consumo e o movimento de consumo deste pedido quando a ficha baixa algo.
  IF EXISTS (SELECT 1 FROM pedido_item x WHERE x.rodada_id = r.id AND x.removido_em IS NULL
                  AND NOT EXISTS (SELECT 1 FROM pedido_item_consumo c WHERE c.pedido_item_id = x.id))
     OR (EXISTS (SELECT 1 FROM pedido_item_consumo c JOIN pedido_item x ON x.id = c.pedido_item_id
                   WHERE x.rodada_id = r.id AND c.sem_baixa IS NULL AND c.quantidade > 0)
         AND NOT EXISTS (SELECT 1 FROM estoque_movimento m WHERE m.id = r.movimento_id AND m.tipo = 'consumo'
                           AND m.origem_tipo = 'pedido' AND m.origem_id = p.id::text)) THEN
    RAISE EXCEPTION 'Ticket, consumo ou envio sem a rodada enviada com a baixa do estoque: a loja pública não grava.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_so_o_proprio() FROM PUBLIC;
-- O nome vem depois de loja_rodada_so_com_pagamento (0077/0110) na ordem alfabética: no mesmo evento da rodada, o PostgreSQL
-- roda os gatilhos nessa ordem, e a recusa do pagamento (a mensagem que a loja traduz) continua aparecendo primeiro.
-- Na rodada, o MESMO evento dos outros adiados dela (INSERT ou UPDATE da coluna estado; senha-do-dia.teste.ts confere): a mudança
-- de rodada pela loja sempre passa pelo estado (o gatilho da hora recusa a que não manda para a cozinha). Só lê, e roda antes da
-- senha do balcão (ultima_trava_senha_do_balcao, a última pelo nome).
CREATE CONSTRAINT TRIGGER loja_so_o_proprio AFTER INSERT OR UPDATE OF estado ON pedido_rodada DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio();
CREATE CONSTRAINT TRIGGER loja_so_o_proprio AFTER INSERT OR UPDATE ON pedido_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio();
CREATE CONSTRAINT TRIGGER loja_so_o_proprio AFTER INSERT ON producao_ticket DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio();
CREATE CONSTRAINT TRIGGER loja_so_o_proprio AFTER INSERT ON producao_ticket_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio();
CREATE CONSTRAINT TRIGGER loja_so_o_proprio AFTER INSERT ON pedido_item_consumo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_so_o_proprio();
