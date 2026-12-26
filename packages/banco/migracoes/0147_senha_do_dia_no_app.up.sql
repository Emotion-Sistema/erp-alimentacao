-- Senha do dia também no pedido do APP (decisão 0066, H130 a H137; pedido do responsável de 26/12/2026). A loja online (site
-- ou aplicativo) para RETIRAR na loja ganha a senha do dia, na MESMA sequência do totem; o delivery (entregar no endereço)
-- não ganha. Até aqui (H60, migração 0123) só o pedido do totem ganhava.
--   - QUANDO nasce: no mesmo momento do totem. O gatilho é o mesmo (loja_pagamento_senha_do_dia, adiado, no UPDATE da
--     cobrança para 'pago'): a confirmação autenticada do provedor (o aviso assinado ou a conferência do worker), que no
--     pedido online também é a MESMA transação da liberação para a cozinha (tratarPagamentoOnlineNaTrx: a baixa, os tickets e
--     a outbox; gatilho loja_rodada_so_com_pagamento, 0077). Nunca pelo retorno da tela do cliente (a loja não grava 'pago',
--     0132). Pago que não foi à cozinha (faltou insumo, a loja fechou, a conta mudou: devolução) não vira 'pago' e não gasta
--     senha;
--   - UMA vez por pedido: a cobrança só vira 'pago' uma vez (loja_pagamento_so_avanca) e a chave da senha é o pedido
--     (pedido_senha_dar, 0123, sem mudança). Aviso repetido, a conferência do worker junto com o aviso, reenvio e
--     reimpressão não geram outra senha;
--   - a MESMA sequência do totem: o mesmo contador por unidade e dia (pedido_senha_dia), a mesma trava e a mesma regra do
--     dia (o fuso da unidade, pelo envio à cozinha). Totem e app ao mesmo tempo nunca recebem a mesma senha nem pulam número;
--   - a ORDEM DAS TRAVAS não muda: é o mesmo gatilho, no mesmo evento, depois dos do Clube (o cabeçalho da 0123). Com o
--     contador preso, agora também espera o COMMIT o pedido do app para retirar da mesma unidade (como o do totem); o
--     balcão, a mesa e o delivery continuam sem esperar;
--   - o pedido para retirar pago inteiro pela empresa do convênio (vai à cozinha no "Pagar", sem cobrança online) também
--     ganha, na liberação, pelo gatilho do "quitada" (item 1b; H133, decisão da sessão principal em 26/12/2026);
--   - quem NÃO ganha: o delivery (receber = 'entrega') e os pedidos da equipe (mesa, balcão e retirada no caixa);
--   - o "Acompanhe" do celular (a página do link do pedido, apps/loja) mostra a senha: a loja lê SÓ a senha do pedido do
--     link que ela já achou, pela função estreita loja_senha_do_pedido (pelo resumo do link; nem a tabela, nem o volume do
--     dia). A loja continua sem ler pedido_senha;
--   - nada muda nas tabelas nem nos dados: só a função do gatilho (CREATE OR REPLACE) e uma função nova de leitura.

-- 1. O gatilho: a cobrança do TOTEM, ou a do APP para retirar, vira 'pago'. Mesma assinatura, mesmo gatilho (adiado, com o
--    nome depois dos do Clube); muda a condição de quem ganha. Sem o pedido liberado para a cozinha: no app, o gatilho só não
--    dá senha; no totem, recusa como antes (revisão do PR 575, L2: "totem pago" implica "pedido na cozinha").
CREATE OR REPLACE FUNCTION loja_pagamento_senha_do_dia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_em     timestamptz;
BEGIN
  -- A linha como está agora (o gatilho é adiado): só conta se a cobrança continua paga.
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.id AND lp.estado = 'pago') THEN
    RETURN NULL;
  END IF;
  -- Quem ganha: o totem (H60) e o app para retirar (H130). O delivery (entrega) não.
  SELECT o.pedido_id INTO v_pedido FROM loja_pedido o
   WHERE o.id = NEW.loja_pedido_id AND (o.ponto_de_venda = 'totem' OR (o.ponto_de_venda = 'online' AND o.receber = 'retirada'));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- A senha nasce na liberação para a cozinha (H132). Cobrança 'pago' sem o pedido liberado (nunca pelo caminho de verdade:
  -- a confirmação libera na mesma transação; só um 'pago' gravado à mão):
  --   - do TOTEM: recusada, como desde a 0123 (a proteção "totem pago implica pedido na cozinha"; revisão do PR 575, L2);
  --   - do APP: não ganha senha nem gasta número, e não derruba quem gravou (os pontos do Clube também não premiam esse
  --     'pago'; o caminho do app tem testes que dependem disso).
  SELECT r.enviada_em INTO v_em FROM pedido_rodada r WHERE r.pedido_id = v_pedido AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'o pedido % ainda não foi para a cozinha: sem senha do dia', v_pedido USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  PERFORM pedido_senha_dar(v_pedido, v_em);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_senha_do_dia() FROM PUBLIC;

-- 1b. O pedido do app para RETIRAR pago inteiro pela empresa do convênio (H133, decisão da sessão principal em 26/12/2026):
--     ele vai para a cozinha no próprio "Pagar", sem cobrança online (loja-pagamento.ts, passo 7c: o envio da rodada, o
--     "quitada" e a outbox, na mesma transação). A senha nasce nessa liberação, que faz as vezes da confirmação: um gatilho
--     ADIADO no "quitada" desse pedido, que é a penúltima instrução da transação (depois só vem a outbox, sem gatilho adiado),
--     então a trava do contador continua a última. Uma vez só: pedido_senha_dar devolve a senha que o pedido já tem, e o
--     "Pagar" repetido não grava outro "quitada". Só o pedido online para retirar, SEM cobrança online e com a parte da
--     empresa; no pago pelo provedor (que também grava "quitada") ele sai na hora, sem travar nada: quem dá a senha é o
--     gatilho da cobrança. O delivery (entrega) não ganha. Sem rodada enviada, nada.
--     Só a PRIMEIRA quitação do pedido, e só do pedido criado depois desta migração (revisão do PR 575, L3): o pedido reaberto
--     e quitado de novo, ou o pedido de antes da 0147, não ganha senha atrasada (a hora vem de migracao_aplicada; sem a linha,
--     só a regra da primeira quitação).
CREATE FUNCTION pedido_conta_evento_senha_do_dia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_em timestamptz;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM loja_pedido o
    WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'online' AND o.receber = 'retirada' AND o.fatura_centavos > 0
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
      AND o.criado_em >= coalesce((SELECT m.aplicada_em FROM migracao_aplicada m WHERE m.versao = '0147'), '-infinity'::timestamptz))
     OR EXISTS (SELECT 1 FROM pedido_conta_evento e WHERE e.pedido_id = NEW.pedido_id AND e.tipo = 'quitada' AND e.id < NEW.id) THEN
    RETURN NULL;
  END IF;
  SELECT r.enviada_em INTO v_em FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM pedido_senha_dar(NEW.pedido_id, v_em);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_conta_evento_senha_do_dia() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pedido_conta_evento_senha_do_dia AFTER INSERT ON pedido_conta_evento DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.tipo = 'quitada') EXECUTE FUNCTION pedido_conta_evento_senha_do_dia();

-- 2. A loja lê só a senha do pedido do LINK (o "Acompanhe" do celular): achado pelo resumo do segredo do link (o mesmo que a
--    página já usa para achar o pedido; a validade do link a loja confere antes, em verPedidoOnline). Só o número; só o
--    pedido do app (ponto de venda 'online'); nulo sem senha (delivery, ainda não pago, pago antes desta migração, ou
--    passado o teto do dia, H62).
CREATE FUNCTION loja_senha_do_pedido(p_link_resumo bytea) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.numero FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id JOIN pedido_senha s ON s.pedido_id = o.pedido_id
  WHERE l.resumo = p_link_resumo AND o.ponto_de_venda = 'online'
$$;
REVOKE ALL ON FUNCTION loja_senha_do_pedido(bytea) FROM PUBLIC;

-- 3. Permissões: a função nova só para a loja (FUNCOES_DA_LOJA em papeis-regras.ts); a gestão e o worker leem a tabela e
--    não precisam dela.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_senha_do_pedido(bytea) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_senha_do_pedido(bytea) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_senha_do_pedido(bytea) TO erp_loja;
  END IF;
END $$;
