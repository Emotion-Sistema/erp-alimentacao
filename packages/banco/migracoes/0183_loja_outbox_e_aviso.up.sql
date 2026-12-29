-- Sondagem de segurança do papel da loja pública (29/12/2026), parte (b): a fila interna (outbox) e os avisos.
--
-- Condição de todos os ataques: alguém executar SQL como erp_loja (processo da loja invadido ou injeção). A loja tinha
-- INSERT livre em outbox_evento e em aviso. Com isso ela:
--   B1 plantava o evento ANTES do fato verdadeiro (um evento por fato: outbox_evento_um_por_fato). A transação verdadeira
--      caía depois com 23505: a rodada não ia para a cozinha, o ticket seguinte falhava, o caixa não marcava Pago (com a
--      emissão da nota ligada, o gatilho da 0065 grava o evento fiscal) e o Pix pago ficava "aguardando";
--   B2 plantava "caixa.fechamento_conferido" com o caixa aberto: o worker errava 5 vezes e desistia; o fechamento
--      verdadeiro, depois, nunca entrava no financeiro (o consumidor muda no código, financeiro-fila.ts);
--   B3 forjava "fiscal.emissao_pedida" de um pedido pago antes de ligar a emissão: a nota era criada;
--   B5 repetia "producao.ticket_criado" de um ticket com outro agregado: o ticket voltava às telas sem fim;
--   B6 gravava qualquer aviso (por exemplo "entrega.saida_nova"), que o aviso no celular da equipe entrega ao motoboy.
--
-- Agora, quando quem grava é o erp_loja (o current_user; as funções do sistema, SECURITY DEFINER, rodam como o dono e não
-- passam por aqui):
--   1. o gatilho do Pago que pede a nota (fiscal_pedir_nota_no_pago, 0065) vira SECURITY DEFINER, com o caminho de busca
--      fixo: o evento fiscal do "quitada" da fatura inteira do convênio continua nascendo (como o dono), e a loja deixa de
--      poder gravar fiscal.* direto;
--   2. outbox_evento: só os 4 tipos que a loja grava (o envio da rodada do pedido online pagar na entrega e da fatura
--      inteira do convênio, loja-pagamento.ts), cada um com o agregado fixo, o fato já existente e os dados iguais aos do
--      fato, de um pedido online que a PRÓPRIA LOJA manda à cozinha: pagar na entrega (o registro dele existe) ou a fatura do
--      valor inteiro, sem cobrança online. Nunca do totem, do balcão, da mesa, nem do pedido online que espera o Pix ou o
--      cartão (esse vai à cozinha pelo worker, com a confirmação do provedor).
--        producao.ticket_criado  (producao_ticket) o ticket da rodada ainda não enviada;
--        pedido.rodada_enviada   (pedido_rodada)   a rodada ainda não enviada (e o movimento, se houver, do pedido);
--        loja_online.na_entrega  (loja_pedido)     o pagar na entrega gravado e a rodada enviada;
--        loja_online.na_fatura   (loja_pedido)     a fatura do valor inteiro e a rodada enviada.
--      Plantar antes do fato não dá: esses pedidos só ficam visíveis com o "Pagar" já gravado, que grava os eventos
--      verdadeiros na mesma transação (o plantado bate na chave única e é recusado). Sem gatilho adiado: nada entra na fila
--      do COMMIT depois da senha do dia (0123, 0147, 0155);
--   3. aviso: só os tipos que a loja grava (lista abaixo, conferida no código e nos testes que rodam no papel da loja).
-- Sem trava longa: só funções e gatilhos novos (o CREATE TRIGGER pede uma trava curta em outbox_evento e aviso).

SET LOCAL lock_timeout = '5s';

-- 1. O evento fiscal do Pago nasce como o dono (o mesmo corpo da 0065; o caminho de busca fixo já vinha da 0083).
ALTER FUNCTION fiscal_pedir_nota_no_pago() SECURITY DEFINER;
ALTER FUNCTION fiscal_pedir_nota_no_pago() SET search_path = pg_catalog, public, pg_temp;

-- 2. A outbox da loja. Sem SECURITY DEFINER de propósito (como os gatilhos da 0077 e da 0132): o current_user tem de ser
--    o de quem grava. A loja lê todas as tabelas consultadas aqui (TABELAS_DA_LOJA).
CREATE FUNCTION outbox_evento_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id integer;
  v_chaves text[];
  v_pedido integer;
  ok boolean := false;
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF NEW.agregado_id !~ '^[1-9][0-9]{0,8}$' THEN
    RAISE EXCEPTION 'A loja pública só grava na fila interna o evento de um fato que existe.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_id := NEW.agregado_id::integer;
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_chaves FROM jsonb_object_keys(NEW.dados) k;
  IF NEW.tipo = 'producao.ticket_criado' THEN
    SELECT r.pedido_id INTO v_pedido FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id
    WHERE t.id = v_id AND r.estado <> 'enviada' AND NEW.agregado = 'producao_ticket'
      AND v_chaves = ARRAY['pedidoId', 'rodadaId', 'ticketId', 'tipoProducaoId']
      AND NEW.dados ->> 'ticketId' = t.id::text AND NEW.dados ->> 'rodadaId' = r.id::text
      AND NEW.dados ->> 'pedidoId' = r.pedido_id::text AND NEW.dados ->> 'tipoProducaoId' = t.tipo_producao_id::text;
  ELSIF NEW.tipo = 'pedido.rodada_enviada' THEN
    SELECT r.pedido_id INTO v_pedido FROM pedido_rodada r
    WHERE r.id = v_id AND r.estado <> 'enviada' AND NEW.agregado = 'pedido_rodada'
      AND v_chaves = ARRAY['movimentoId', 'pedidoId', 'rodadaId']
      AND NEW.dados ->> 'rodadaId' = r.id::text AND NEW.dados ->> 'pedidoId' = r.pedido_id::text
      AND (NEW.dados ->> 'movimentoId' IS NULL OR EXISTS (
        SELECT 1 FROM estoque_movimento m
        WHERE m.id = (CASE WHEN NEW.dados ->> 'movimentoId' ~ '^[1-9][0-9]{0,17}$' THEN (NEW.dados ->> 'movimentoId')::bigint END)
          AND m.origem_tipo = 'pedido' AND m.origem_id = r.pedido_id::text));
  ELSIF NEW.tipo IN ('loja_online.na_entrega', 'loja_online.na_fatura') THEN
    SELECT o.pedido_id INTO v_pedido FROM loja_pedido o
    WHERE o.id = v_id AND NEW.agregado = 'loja_pedido' AND NEW.dados ->> 'pedidoId' = o.pedido_id::text
      AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
      AND CASE NEW.tipo
            WHEN 'loja_online.na_entrega' THEN v_chaves = ARRAY['forma', 'pedidoId', 'valorCentavos'] AND EXISTS (
              SELECT 1 FROM loja_pedido_na_entrega n
              WHERE n.loja_pedido_id = o.id AND NEW.dados ->> 'forma' = n.forma AND NEW.dados ->> 'valorCentavos' = n.valor_centavos::text)
            ELSE v_chaves = ARRAY['faturaCentavos', 'pedidoId'] AND NEW.dados ->> 'faturaCentavos' = o.fatura_centavos::text
              AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
          END;
  ELSE
    RAISE EXCEPTION 'A loja pública não grava este evento na fila interna: só o envio do próprio pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O pedido é um pedido online que a própria loja manda à cozinha no "Pagar": o pagar na entrega, ou a fatura do valor
  -- inteiro (sem cobrança online). O que espera o Pix ou o cartão vai pelo worker.
  IF v_pedido IS NOT NULL THEN
    ok := EXISTS (
      SELECT 1 FROM loja_pedido o
      WHERE o.pedido_id = v_pedido AND o.ponto_de_venda = 'online' AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
        AND (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
             OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                 AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.pedido_id = o.pedido_id AND p.forma = 'fatura_empresa'))));
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'A loja pública só grava na fila interna o evento do envio do próprio pedido online, com os dados do fato.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION outbox_evento_confere_loja() FROM PUBLIC;
-- "a_": os gatilhos BEFORE rodam em ordem alfabética; este é o primeiro (hoje o único BEFORE INSERT da tabela).
CREATE TRIGGER outbox_evento_a_loja_confere BEFORE INSERT ON outbox_evento FOR EACH ROW EXECUTE FUNCTION outbox_evento_confere_loja();

-- 3. Os avisos que a loja grava (conferidos no código que roda no processo da loja e nos testes que rodam no papel dela):
--    a mesa pelo QR Code (o cliente encerrou, chamar o garçom, o funcionário no Clube da mesa: mesa-qr.ts), o preço que o
--    banco recusou no "Pagar" (loja-pagamento.ts), o fusível do código de entrada (cliente-codigo-tetos.ts) e a reposição do
--    estoque que a baixa do pedido online cruza (RC-09, estoque-reposicao-estado.ts). Tipo novo que a loja precise gravar
--    entra aqui, numa migração nova.
CREATE FUNCTION aviso_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_loja' AND NEW.tipo NOT IN (
       'mesa.cliente_encerrou', 'mesa.chamado', 'clube_mesa_funcionario',
       'loja_online.preco_divergente', 'loja_online.codigo_fusivel',
       'estoque.repor', 'estoque.emergencia', 'estoque.esgotado', 'estoque.usando_guardado', 'estoque.abastecer') THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aviso_confere_loja() FROM PUBLIC;
CREATE TRIGGER aviso_a_loja_confere BEFORE INSERT ON aviso FOR EACH ROW EXECUTE FUNCTION aviso_confere_loja();
