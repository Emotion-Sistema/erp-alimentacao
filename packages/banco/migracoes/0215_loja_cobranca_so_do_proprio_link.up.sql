-- Segurança S7a do papel da loja pública (erp_loja), 30/12/2026 (decisão 0059, adendo S7a; limite L3 da S4).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja encerrava a cobrança online de OUTRO cliente
-- (`UPDATE loja_pagamento SET estado = 'falhou'` no Pix dele ainda esperando o pagamento). O gatilho da 0175 só recusava
-- "pago", "a devolver" e "devolvido". Com a cobrança encerrada, a S4 deixa soltar a reserva, e o fim 'cancelado' do pedido
-- também passava: o cliente pagava o Pix e o pedido não ia para a cozinha (o worker cria a devolução, mas o cliente fica sem
-- o pedido). O mesmo valia para gravar o txid, o copia e cola ou a validade da cobrança de outro antes da loja verdadeira.
-- A correção: a loja só muda o estado, o motivo, o fim, o txid, o copia e cola e a validade da cobrança de um pedido cujo
-- link ela tem NESTA transação. Todo encerramento que a loja faz acontece dentro do "Pagar" (o Pix que não foi gerado, o
-- cartão recusado ou incerto), e ali o código tem o segredo do link que acabou de criar. Ele o põe na transação
-- (`set_config('erp.loja_link', segredo, true)`, que vale só até o fim dela), e o gatilho confere que o resumo dele (o mesmo
-- sha256 de loja-acompanhar.ts, `resumoDoSegredo`) é um link daquele pedido. O banco só guarda o resumo: a loja invadida não
-- tem o segredo dos outros clientes. O worker (vencido, sem confirmação, a conferência) e o totem gravam em outro papel e não
-- mudam. O pedido da conferência (`conferir_pedido_em`) continua livre: só pede ao worker que consulte o provedor.
-- O link também só nasce do próprio pedido: a loja inseria um link (o resumo de um segredo dela) em QUALQUER pedido online e, com
-- ele, mudava a cobrança daquele pedido (achado ao montar os testes). Agora a loja só insere o link de um pedido que ela grava
-- nesta transação (o "Pagar"), o do pedido da chave do carrinho que ela tem nesta transação (o "Pagar" repetido, com a mesma
-- chave e o mesmo corpo) ou o de um pedido da conta da sessão que ela tem nesta transação (o "Acompanhar" da lista da conta).
-- A chave e a sessão vêm como o segredo, e o banco confere pelo resumo (loja_chave_resumo e loja_sessao_da_conta).
-- A outra porta (revisão do PR 773, B1): o fim do pedido. A loja gravava direto `pedido_fim` 'cancelado' no pedido de OUTRO
-- cliente com a cobrança ainda esperando (um INSERT só cancelava vários pedidos). O cliente pagava e não recebia o pedido. Agora
-- a loja só grava o fim de um pedido sem cobrança em "criando" ou "aguardando": o encerramento de verdade muda a cobrança antes
-- (com o link) e continua passando.
-- Nada se apaga (RC-17); a volta tira exatamente as funções e os gatilhos.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_cobranca_so_do_proprio_link() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_link text;
BEGIN
  IF NEW.estado IS NOT DISTINCT FROM OLD.estado AND NEW.motivo IS NOT DISTINCT FROM OLD.motivo
     AND NEW.encerrado_em IS NOT DISTINCT FROM OLD.encerrado_em AND NEW.txid IS NOT DISTINCT FROM OLD.txid
     AND NEW.copia_e_cola IS NOT DISTINCT FROM OLD.copia_e_cola AND NEW.expira_em IS NOT DISTINCT FROM OLD.expira_em THEN
    RETURN NEW;
  END IF;
  v_link := current_setting('erp.loja_link', true);
  IF v_link IS NULL OR v_link = '' OR length(v_link) > 200
     OR NOT EXISTS (SELECT 1 FROM loja_pedido_link l
                    WHERE l.loja_pedido_id = NEW.loja_pedido_id AND l.resumo = sha256(convert_to('loja-acompanhar:' || v_link, 'UTF8'))) THEN
    RAISE EXCEPTION 'A loja pública só muda a cobrança do próprio cliente (com o link do pedido dele, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_cobranca_so_do_proprio_link() FROM PUBLIC;

-- O nome vem depois dos outros gatilhos da cobrança na ordem alfabética (loja_pagamento_a_loja_nao_confirma,
-- loja_pagamento_pelo_totem, loja_pagamento_so_avanca): a recusa deles (o "pago" pela loja, a transição que não existe)
-- continua aparecendo primeiro.
CREATE TRIGGER loja_pagamento_so_do_proprio_link BEFORE UPDATE ON loja_pagamento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_cobranca_so_do_proprio_link();

-- O link do pedido: só o do pedido gravado nesta transação, o da chave do carrinho ou o da conta da sessão desta transação.
CREATE FUNCTION loja_link_so_do_proprio() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text;
BEGIN
  -- O pedido online que o "Pagar" grava agora (a loja não muda loja_pedido: a linha desta transação é a inserida agora).
  IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.xmin = pg_current_xact_id()::xid) THEN
    RETURN NEW;
  END IF;
  -- O "Pagar" repetido: a chave do carrinho (o segredo do aparelho) cujo resumo é a chave do pedido.
  v := current_setting('erp.loja_chave', true);
  IF v IS NOT NULL AND v <> '' AND length(v) <= 200
     AND EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.chave = loja_chave_resumo(v)) THEN
    RETURN NEW;
  END IF;
  -- O "Acompanhar" da lista da conta: a sessão da conta dona do pedido.
  v := current_setting('erp.loja_sessao', true);
  IF v IS NOT NULL AND v <> '' AND length(v) <= 200
     AND EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_sessao_da_conta(v) c ON c.conta_id = o.conta_id WHERE o.id = NEW.loja_pedido_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A loja pública só cria o link do próprio pedido (o que ela grava agora, o da chave do carrinho ou o da conta logada).'
    USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION loja_link_so_do_proprio() FROM PUBLIC;
-- O nome vem depois de loja_pedido_link_so_online na ordem alfabética: a recusa do link de pedido que não é online continua
-- aparecendo primeiro.
CREATE TRIGGER loja_pedido_link_so_para_o_proprio BEFORE INSERT ON loja_pedido_link
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_link_so_do_proprio();

-- O fim do pedido (revisão do PR 773, B1): a loja não encerra o pedido com uma cobrança ainda aberta. Linha por linha (vale para
-- um INSERT de vários pedidos de uma vez).
CREATE FUNCTION loja_fim_sem_cobranca_aberta() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
             WHERE o.pedido_id = NEW.pedido_id AND lp.estado IN ('criando', 'aguardando')) THEN
    RAISE EXCEPTION 'A loja pública só encerra o pedido depois de encerrar a cobrança dele (com o link do cliente).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_fim_sem_cobranca_aberta() FROM PUBLIC;
CREATE TRIGGER loja_pedido_fim_sem_cobranca_aberta BEFORE INSERT ON pedido_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_fim_sem_cobranca_aberta();
