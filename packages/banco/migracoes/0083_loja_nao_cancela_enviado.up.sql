-- 0083: a loja online não cancela pedido que já foi para a cozinha, e só cancela junto com o estorno da fatura da empresa
-- (decisão 0059, seção "A loja não cancela pedido enviado"; achado do revisor de 16/12/2026, existe desde a 0077).
--
-- O furo: o papel da loja (erp_loja) gravava o fim "cancelado" num pedido do convênio já pago na fatura e já enviado para a
-- cozinha. Nenhum gatilho desfaz a fatura, então o lançamento continuava; mas o limite da pessoa (0078) não conta pedido
-- cancelado. Repetindo "Pagar" e "cancelar", a empresa era cobrada sem limite (prova: 3 voltas de R$ 20,00 com limite de
-- R$ 30,00 no mês = R$ 60,00 na fatura e o uso do mês em R$ 0,00). O código nunca faz isso (loja-pagamento.ts,
-- soltarEEncerrarPedido: com rodada enviada, não cancela); só o banco deixava.
--
-- "Quem grava é a loja" = o papel erp_loja, ou o autor técnico da loja ("sistema.loja_online") por qualquer papel (o
-- worker encerra o pedido que venceu com ele). A gerência (uma pessoa, pelo aplicativo) não passa por estas regras: ela
-- cancela o pedido enviado, com a devolução e a fatura desfeita (loja-estorno.ts).
--
-- 1. Fim "cancelado" pela loja: conferido no FIM da transação (gatilho adiado), porque o código grava o fim primeiro e o
--    estorno da fatura depois (o banco só aceita esse estorno com o pedido já cancelado, 0077). Recusa se:
--      - alguma rodada do pedido foi enviada para a cozinha; ou
--      - algum Pago do pedido ficou sem estorno (a fatura da empresa tem de sair na mesma transação; Pix ou cartão
--        online só existem com a rodada enviada, então também não pode sobrar nenhum).
--    Pedir a conferência na hora (SET CONSTRAINTS ... IMMEDIATE) só a deixa mais rígida (o estorno ainda não existe).
-- 2. Fim "fechado" pela loja: recusado sempre. O código da loja nunca fecha pedido (quem fecha é o Pago com o Entregue, na
--    gestão); um "fechado" falso não baixa o uso do mês, mas travaria o estorno da fatura do pedido que vence sem pagar.
--
-- Sem SECURITY DEFINER de propósito (como a 0077): o usuário corrente tem de ser o de quem grava. O gatilho não precisa
-- de EXECUTE para a loja; nenhuma função nova é chamada por ela (a lista de funções da loja não muda).
--
-- Reverter: o .down.sql volta a função da 0077 e apaga o gatilho novo (nenhum dado muda). Reabre o furo: a 0083 é
-- condição antes do "Publique tudo" da loja online.

-- 1. Cancelado pela loja: sem rodada enviada e sem Pago em pé, no fim da transação.
CREATE FUNCTION pedido_fim_cancelado_pela_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (current_user = 'erp_loja' OR NEW.por = (SELECT t.id FROM loja_autor_tecnico() t)) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada') THEN
    RAISE EXCEPTION 'A loja online não cancela pedido que já foi para a cozinha (só a gerência cancela, com a devolução).'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id
               AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RAISE EXCEPTION 'A loja online só cancela o pedido junto com o estorno da fatura da empresa (e sem nenhum outro Pago).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_fim_cancelado_pela_loja AFTER INSERT ON pedido_fim
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.situacao = 'cancelado')
  EXECUTE FUNCTION pedido_fim_cancelado_pela_loja();

-- 2. A loja só encerra pedido da loja online (0077) e nunca como "fechado".
CREATE OR REPLACE FUNCTION pedido_fim_da_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja')
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só encerra pedido da loja online.' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja') AND NEW.situacao = 'fechado' THEN
    RAISE EXCEPTION 'A loja online não fecha pedido: quem fecha é o Pago com o Entregue, na gestão.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Nenhuma função para PUBLIC (decisão 0053); o aplicativo e o worker executam pelos privilégios padrão do dono.
REVOKE ALL ON FUNCTION pedido_fim_cancelado_pela_loja() FROM PUBLIC;
