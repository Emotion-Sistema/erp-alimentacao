-- Totem de autoatendimento, PR T2b: a senha do dia por unidade (decisão 0066, item 9; hipóteses H60 a H64). A senha é o
-- número curto para chamar o cliente ("senha 047"): aparece na tela final do totem, no cartão da cozinha, no histórico e,
-- depois, no painel de retirada (T4).
--   - QUEM ganha (H60, por enquanto): SÓ o pedido do TOTEM (loja_pedido.ponto_de_venda = 'totem', migração 0120). Mesa,
--     balcão, retirada e delivery continuam como hoje; levar a senha a outros canais pede o "ok" do responsável;
--   - QUANDO nasce: na confirmação do pagamento pelo provedor (loja_pagamento vira 'pago'), que no totem é a MESMA transação
--     da liberação para a cozinha (a baixa, os tickets e a outbox; gatilho loja_rodada_so_com_pagamento, 0077). Pago que
--     não pôde ir à cozinha (faltou insumo, a loja fechou, a conta mudou: devolução) não vira 'pago' e não gasta senha;
--   - UMA vez por pedido: a cobrança só vira 'pago' uma vez (loja_pagamento_so_avanca) e a chave da senha é o pedido. Aviso
--     repetido do provedor, reimpressão, reenvio, início do preparo e cancelamento depois não geram outra senha nem reusam
--     a que foi dada;
--   - recomeça a cada dia, no fuso da unidade (unidade.fuso_horario; a casa: America/Sao_Paulo), pelo instante do envio à
--     cozinha (pedido_rodada.enviada_em, o mesmo que o relatório de vendas usa). O fuso da sessão não conta;
--   - única e à prova de corrida: um contador por unidade e dia (pedido_senha_dia), avançado com a trava da linha dele
--     (INSERT ... ON CONFLICT DO UPDATE), e UNIQUE (unidade, dia, número) na senha;
--   - não pula número (H61): o contador avança na própria transação; desfeita ela, o avanço também é. Por isso a trava do
--     contador dura até o COMMIT;
--   - ORDEM DAS TRAVAS (revisão do PR T2b): como a trava do contador dura até o COMMIT, ela tem de ser a ÚLTIMA da transação,
--     senão entra em ciclo com outra (40P01). Na confirmação, depois do UPDATE da cobrança para 'pago' ainda rodam, no
--     COMMIT, os gatilhos adiados do Clube (loja_pagamento_ganha_pontos e loja_pagamento_presente_boas_vindas, que pegam a
--     trava clube_pontos:<conta>). Por isso a senha também é um gatilho ADIADO no MESMO evento (AFTER UPDATE OF estado em
--     loja_pagamento), cujo nome vem depois dos dois na ordem alfabética, que é a ordem em que o PostgreSQL dispara gatilhos
--     do mesmo evento: loja_pagamento_ganha_pontos, loja_pagamento_presente_boas_vindas, loja_pagamento_senha_do_dia. As
--     instruções depois do UPDATE (pedido_pagamento, pedido_conta_evento, outbox_evento) não têm gatilho adiado. Assim, no
--     COMMIT, a senha é a última coisa que trava: quem segura o contador não espera mais nada. Pegar o contador logo depois
--     da trava do pedido (não adiado) NÃO serve: os gatilhos do Clube viriam depois, com o contador preso. Um teste
--     (senha-do-dia.teste.ts) recusa gatilho adiado novo que venha depois deste;
--   - só o banco grava (funções SECURITY DEFINER, caminho de busca fixo, sem PUBLIC): a gestão e o worker só leem a tabela;
--     a loja não lê nada; o totem só lê a senha do PRÓPRIO pedido, pela função totem_senha_do_pedido (pelo token do aparelho e
--     pela cobrança, como totem_cobranca da 0120; papeis-regras.ts).
--     Nada se apaga nem muda (RC-17): a senha é só de inserção; o contador só avança de um em um.

-- 1. O contador do dia (um por unidade e dia). Não é histórico: é a última senha dada naquele dia.
CREATE TABLE pedido_senha_dia (
  unidade_id integer NOT NULL REFERENCES unidade (id),
  dia        date NOT NULL,
  ultima     integer NOT NULL CHECK (ultima BETWEEN 1 AND 99999),
  PRIMARY KEY (unidade_id, dia)
);

-- 2. A senha do pedido (uma por pedido, para sempre).
CREATE TABLE pedido_senha (
  pedido_id  integer PRIMARY KEY REFERENCES pedido (id),
  unidade_id integer NOT NULL REFERENCES unidade (id),
  dia        date NOT NULL,
  numero     integer NOT NULL CHECK (numero BETWEEN 1 AND 99999),
  -- A rodada cujo envio à cozinha deu a senha (o primeiro envio do pedido).
  rodada_id  integer NOT NULL UNIQUE REFERENCES pedido_rodada (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_senha_unica UNIQUE (unidade_id, dia, numero),
  CONSTRAINT pedido_senha_do_contador FOREIGN KEY (unidade_id, dia) REFERENCES pedido_senha_dia (unidade_id, dia)
);
CREATE TRIGGER pedido_senha_imutavel BEFORE UPDATE OR DELETE ON pedido_senha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_senha_sem_truncate BEFORE TRUNCATE ON pedido_senha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O contador só avança, de um em um, e nunca muda de unidade nem de dia; não se apaga.
CREATE FUNCTION pedido_senha_dia_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'o contador das senhas não se apaga' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.unidade_id, NEW.dia) IS DISTINCT FROM (OLD.unidade_id, OLD.dia) OR NEW.ultima <> OLD.ultima + 1 THEN
    RAISE EXCEPTION 'o contador das senhas só avança de um em um' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_senha_dia_so_avanca BEFORE UPDATE OR DELETE ON pedido_senha_dia FOR EACH ROW EXECUTE FUNCTION pedido_senha_dia_so_avanca();
CREATE TRIGGER pedido_senha_dia_sem_truncate BEFORE TRUNCATE ON pedido_senha_dia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. Dar a senha a um pedido (o miolo; só o gatilho chama: nenhum papel do sistema executa). Devolve o número: o que o pedido
--    já tinha, ou o próximo do dia da unidade no instante `p_em` (o envio à cozinha), no fuso da unidade. Nulo passado o teto
--    do dia (H62): o pedido fica sem senha e as telas mostram o número do pedido; o pagamento NÃO falha.
CREATE FUNCTION pedido_senha_dar(p_pedido integer, p_em timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_unidade integer;
  v_fuso    text;
  v_rodada  integer;
  v_dia     date;
  v_numero  integer;
BEGIN
  -- O pedido travado (quem confirma já o travou no envio: aqui não espera nada).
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
  -- Teto técnico (H62): 99.999 senhas num dia numa unidade (mais de uma por segundo, 24 horas) não acontece num totem. Se
  -- acontecer, o pedido fica SEM senha (a tela do totem, a cozinha e o histórico mostram o número do pedido, como nos pagos
  -- antes da 0123) e a confirmação segue: falhar aqui faria o aviso do provedor falhar inteiro e se repetir para sempre. A
  -- gerência recebe um alerta urgente (um por unidade e dia), além do aviso no log do banco.
  IF v_numero IS NULL THEN
    RAISE WARNING 'a senha do dia da unidade % passou de 99999 em %: o pedido % fica com o número do pedido', v_unidade, v_dia, p_pedido;
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
    SELECT v_unidade, ARRAY['dono', 'administrador', 'gerente_geral', 'gerente'], 'totem.senha_no_teto',
           'A senha do dia do totem passou de 99.999 hoje. Os pedidos seguem para a cozinha sem senha: o totem, a cozinha e o histórico mostram o número do pedido. Confira se há algo errado com o totem.',
           'urgente', 'alerta', now() + interval '2 days'
    WHERE NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'totem.senha_no_teto' AND a.unidade_id = v_unidade AND a.criado_em > now() - interval '1 day');
    RETURN NULL;
  END IF;
  INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (p_pedido, v_unidade, v_dia, v_numero, v_rodada);
  RETURN v_numero;
END $$;
REVOKE ALL ON FUNCTION pedido_senha_dar(integer, timestamptz) FROM PUBLIC;

-- 4. O gatilho: a cobrança do TOTEM vira 'pago' (a confirmação do provedor, na transação da liberação). Adiado e com o nome
--    depois dos gatilhos do Clube no mesmo evento (a ordem das travas, no cabeçalho).
CREATE FUNCTION loja_pagamento_senha_do_dia() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_em     timestamptz;
BEGIN
  -- A linha como está agora (o gatilho é adiado): só conta se a cobrança continua paga.
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.id AND lp.estado = 'pago') THEN
    RETURN NULL;
  END IF;
  SELECT o.pedido_id INTO v_pedido FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT r.enviada_em INTO v_em FROM pedido_rodada r WHERE r.pedido_id = v_pedido AND r.estado = 'enviada' ORDER BY r.numero LIMIT 1;
  PERFORM pedido_senha_dar(v_pedido, v_em);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_senha_do_dia() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER loja_pagamento_senha_do_dia AFTER UPDATE OF estado ON loja_pagamento DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.estado = 'pago' AND OLD.estado <> 'pago') EXECUTE FUNCTION loja_pagamento_senha_do_dia();

-- 5. O totem lê só a senha do PRÓPRIO pedido, como a cobrança (totem_cobranca, 0120): achado pelo resumo do token do
--    aparelho (pareado e não revogado) e pela cobrança dele; nem a tabela, nem o volume do dia.
CREATE FUNCTION totem_senha_do_pedido(p_token_resumo text, p_cobranca integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.numero FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido_senha s ON s.pedido_id = o.pedido_id
  JOIN totem t ON t.id = o.totem_id AND t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
  WHERE lp.id = p_cobranca AND o.ponto_de_venda = 'totem'
$$;
REVOKE ALL ON FUNCTION totem_senha_do_pedido(text, integer) FROM PUBLIC;
