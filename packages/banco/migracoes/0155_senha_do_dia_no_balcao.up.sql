-- Senha do dia também no pedido do BALCÃO (ideia 28, PR 1; decisão 0066, H154 a H160; D1 a D3 aprovadas pelo responsável em
-- 26/12/2026). O pedido que a equipe lança no balcão (o atendente ou o caixa: canal 'loja', tipo 'balcao' ou 'retirada', sem
-- loja_pedido) ganha a senha do dia, na MESMA sequência do totem e do app (o mesmo contador por unidade e dia, 0123 e 0147).
--   - QUANDO nasce (D1, H154): no PRIMEIRO envio à cozinha, quando a rodada vira 'enviada' (o envio de verdade, enviarRodadaNaTrx:
--     a baixa pela ficha, os tickets e a outbox na mesma transação, RC-01). No balcão não há confirmação de pagamento antes da
--     cozinha: o envio é a liberação. Envio recusado (falta de saldo, trava ocupada, transação desfeita) não gasta número: o
--     contador avança na própria transação (H61);
--   - QUEM ganha (D2, H155): 'balcao' (comer aqui no balcão) e 'retirada' (para levar) da equipe. A mesa, o delivery (canal
--     'delivery') e o iFood (que não vira pedido aqui: só o registro da retirada pelo motoboy, 0109) não ganham. O totem e o
--     app (que têm loja_pedido) continuam com os gatilhos de hoje (loja_pagamento_senha_do_dia e
--     pedido_conta_evento_senha_do_dia): este não mexe neles;
--   - UMA vez por pedido (D3, H156): a 2ª rodada (mais um item, envio por partes) fica com a senha da 1ª; pedido_senha_dar já
--     devolve a que o pedido tem, e o gatilho nem chama o miolo quando ela existe. Reenvio, reimpressão, início do preparo e
--     cancelamento depois não geram outra senha nem devolvem a dada;
--   - só o pedido ABERTO depois desta migração (H157; como a L3 da 0147): o pedido do balcão aberto antes e enviado depois não
--     ganha senha atrasada (a hora vem de migracao_aplicada; sem a linha, só as outras regras). Cancelado antes do envio nunca
--     chega aqui; cancelado na mesma transação do envio também não ganha;
--   - ORDEM DAS TRAVAS (H158; o cabeçalho da 0123): a trava do contador dura até o COMMIT, então tem de ser a ÚLTIMA da
--     transação. O gatilho é ADIADO, no mesmo evento dos outros adiados da rodada (AFTER INSERT OR UPDATE OF estado em pedido_rodada), com
--     o nome depois deles na ordem alfabética (a ordem em que o PostgreSQL dispara os gatilhos do mesmo evento):
--     loja_rodada_presente_confere, loja_rodada_so_com_pagamento, totem_rodada_sem_falta, ultima_trava_senha_do_balcao. Os três
--     de antes só leem. Depois do UPDATE da rodada, o envio só grava pedido_rodada_evento, o alerta do Clube da mesa (aviso), a
--     rodada seguinte ainda aberta (os adiados dela não entram na fila: WHEN estado = 'enviada'), os itens dela e
--     mesa_sessao_evento: nenhum gatilho adiado. Assim quem segura o contador não espera mais nada. Um teste
--     (senha-do-dia.teste.ts) recusa gatilho adiado novo que venha depois deste.
--     ATENÇÃO (revisão do PR 624, B1): a ordem pelo nome só vale DENTRO do mesmo evento. Entre eventos, os adiados disparam na
--     ordem em que os eventos aconteceram. Na confirmação do totem e do app, a rodada vira 'enviada' ANTES de a cobrança virar
--     'pago' (loja-pagamento.ts): os adiados da rodada (este incluído) rodam antes dos da cobrança, onde o Clube pega
--     clube_pontos:<conta> e só depois a senha do totem e do app é dada. Quem mantém o contador por último no totem e no app é
--     a GUARDA "sem loja_pedido" abaixo, junto com essa ordem dos eventos: este gatilho não toca no contador para eles. Sem a
--     guarda, o totem com Clube pegaria o contador antes do Clube e o app da mesma conta, o Clube antes do contador: 40P01.
--     Testes: senha-do-balcao.teste.ts (rodada enviada com a cobrança não paga, o contador não anda) e
--     totem-conta-pontos.teste.ts (o totem da mesma conta com pontos, sem impasse);
--   - com o contador preso por outra transação, o envio do balcão da mesma unidade espera o COMMIT dela no seu próprio COMMIT
--     (como o totem e o app já esperavam). A espera é a de um COMMIT, medida no PR;
--   - o alerta do teto (H159): o texto passa a falar da senha do dia em geral (totem, app e balcão), não só do totem. O tipo do
--     aviso continua 'totem.senha_no_teto' (a chave de um alerta por unidade e dia; nenhuma tela filtra por ele);
--   - nada muda nas tabelas nem nos dados: uma função de gatilho nova, o gatilho, e o texto do alerta no miolo (CREATE OR
--     REPLACE, mesma assinatura e mesmo comportamento).

-- Com uma venda parada na frente (uma transação aberta que mexeu numa rodada), desiste em 5 segundos em vez de esperar para
-- sempre: criar o gatilho pede a pedido_rodada, e quem espera na fila dela segura até as leituras da rodada (como a 0149).
SET LOCAL lock_timeout = '5s';

-- 1. O miolo: só o texto do alerta do teto muda (H159). O resto é o da 0123, igual.
CREATE OR REPLACE FUNCTION pedido_senha_dar(p_pedido integer, p_em timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_unidade integer;
  v_fuso    text;
  v_rodada  integer;
  v_dia     date;
  v_numero  integer;
BEGIN
  -- O pedido travado (quem envia ou confirma já o travou: aqui não espera nada).
  SELECT p.unidade_id, u.fuso_horario INTO v_unidade, v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido FOR NO KEY UPDATE OF p;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'pedido % não existe', p_pedido USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- Uma vez por pedido: o pedido que já tem senha fica com ela.
  SELECT s.numero INTO v_numero FROM pedido_senha s WHERE s.pedido_id = p_pedido;
  IF FOUND THEN
    RETURN v_numero;
  END IF;
  SELECT r.id INTO v_rodada FROM pedido_rodada r WHERE r.pedido_id = p_pedido AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'o pedido % ainda não foi para a cozinha: sem senha do dia', p_pedido USING ERRCODE = 'check_violation';
  END IF;
  -- O dia pelo fuso da unidade (o da sessão não conta: AT TIME ZONE com o nome do fuso).
  v_dia := (p_em AT TIME ZONE v_fuso)::date;
  -- O contador do dia, travado e avançado numa instrução só; desfeita a transação, o avanço também é.
  INSERT INTO pedido_senha_dia AS c (unidade_id, dia, ultima) VALUES (v_unidade, v_dia, 1)
    ON CONFLICT (unidade_id, dia) DO UPDATE SET ultima = c.ultima + 1 WHERE c.ultima < 99999
    RETURNING c.ultima INTO v_numero;
  -- Teto técnico (H62): 99.999 senhas num dia numa unidade não acontece. Se acontecer, o pedido fica SEM senha (as telas
  -- mostram o número do pedido) e o envio ou a confirmação segue. A gerência recebe um alerta urgente (um por unidade e dia).
  IF v_numero IS NULL THEN
    RAISE WARNING 'a senha do dia da unidade % passou de 99999 em %: o pedido % fica com o número do pedido', v_unidade, v_dia, p_pedido;
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
    SELECT v_unidade, ARRAY['dono', 'administrador', 'gerente_geral', 'gerente'], 'totem.senha_no_teto',
           'A senha do dia passou de 99.999 hoje. Os pedidos do totem, do app e do balcão seguem para a cozinha sem senha: as telas mostram o número do pedido. Confira se há algo errado no totem, no app ou no envio do balcão.',
           'urgente', 'alerta', now() + interval '2 days'
    WHERE NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'totem.senha_no_teto' AND a.unidade_id = v_unidade AND a.criado_em > now() - interval '1 day');
    RETURN NULL;
  END IF;
  INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (p_pedido, v_unidade, v_dia, v_numero, v_rodada);
  RETURN v_numero;
END $$;
REVOKE ALL ON FUNCTION pedido_senha_dar(integer, timestamptz) FROM PUBLIC;

-- 2. O gatilho do balcão: a rodada do pedido da equipe vira 'enviada' (H154 a H158).
CREATE FUNCTION ultima_trava_senha_do_balcao() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_em timestamptz;
BEGIN
  -- Quem ganha (H155, H157): canal da loja, balcão ou retirada, sem loja_pedido (não é do totem nem do app), aberto depois
  -- desta migração. A guarda "sem loja_pedido" é também a que mantém o contador por último na confirmação do totem (H158, B1):
  -- não tirar. Já com senha (2ª rodada, H156) ou cancelado na mesma transação: nada, sem travar nada.
  IF NOT EXISTS (
       SELECT 1 FROM pedido p
       WHERE p.id = NEW.pedido_id AND p.canal = 'loja' AND p.tipo IN ('balcao', 'retirada')
         AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
         AND p.aberto_em >= coalesce((SELECT m.aplicada_em FROM migracao_aplicada m WHERE m.versao = '0155'), '-infinity'::timestamptz))
     OR EXISTS (SELECT 1 FROM pedido_senha s WHERE s.pedido_id = NEW.pedido_id)
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id AND f.situacao = 'cancelado') THEN
    RETURN NULL;
  END IF;
  -- A rodada como está agora (o gatilho é adiado): o dia da senha é o do PRIMEIRO envio à cozinha, no fuso da unidade.
  SELECT r.enviada_em INTO v_em FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM pedido_senha_dar(NEW.pedido_id, v_em);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ultima_trava_senha_do_balcao() FROM PUBLIC;
-- O mesmo evento e a mesma condição dos outros adiados da rodada (0077, 0107, 0120): a rodada só vira 'enviada' uma vez.
CREATE CONSTRAINT TRIGGER ultima_trava_senha_do_balcao AFTER INSERT OR UPDATE OF estado ON pedido_rodada DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION ultima_trava_senha_do_balcao();
