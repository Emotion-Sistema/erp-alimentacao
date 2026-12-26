-- 0143: LGPD, o telefone de quem não recebeu um pedido "pagar na entrega" (decisão do responsável, opção B, 26/12/2026;
-- decisão 0053, risco "Pagar na entrega" da seção da 0137).
--
-- O problema: quem não recebe um pedido para pagar na entrega (o incidente da 0110/0113) fica suspenso pela conta E pelo
-- telefone. Com a anonimização da 0137, quem apaga a conta perde o telefone dos pedidos, e uma conta nova com o mesmo
-- telefone deixava de ficar suspensa.
--
-- A decisão: guardar só um RESUMO do telefone (HMAC-SHA256 com chave), e só enquanto o problema do pagar na entrega não
-- estiver resolvido. O resumo é um PSEUDÔNIMO, não um dado anônimo: os celulares do Brasil são poucos, e quem tiver a chave das
-- entregas e uma cópia da tabela (ou do backup) acha o número testando todos. Continua dado pessoal pela LGPD.
-- A regra da suspensão passa a comparar o resumo, e funciona igual com e sem conta apagada.
--   - Quem calcula: a loja, no "Pagar" (o único momento em que ela tem o telefone na mão), com uma chave tirada da chave das
--     entregas (ERP_CHAVE_ENTREGA, no cofre, fora do Git e fora do banco; rótulo próprio). O telefone é normalizado antes
--     (só os números, sem o +55 e sem o 0 da operadora, e o 9 do celular antigo de 8 números). Sem a chave, não há pagar na
--     entrega (a loja recusa; o banco exige o resumo).
--   - Enquanto o pedido está em andamento, o resumo fica (o telefone em claro também está no pedido, para o motoboy).
--   - Quando o pedido conclui (tem o fim) e o problema está resolvido, o resumo SAI, na mesma transação: pago (o pedido
--     fechou), perdoado (um sócio liberou), cancelado sem culpa do cliente, ou decidido pelos sócios que não suspende. Se o
--     problema continua (não recebeu, cancelou a pedido, os sócios decidiram suspender, ou o "outro motivo" ainda espera a
--     decisão), o resumo fica até um sócio liberar.
--   - O número em claro nunca fica guardado depois da anonimização (a 0137 tira o telefone; aqui só fica o resumo).
--   - Os pedidos de antes desta migração não têm resumo (não há a chave no banco para calcular). Os que ainda não estão
--     resolvidos ganham uma linha SEM resumo: enquanto o telefone em claro existir, a regra antiga (o telefone) vale para eles;
--     depois da anonimização, só a conta (o risco que já existia).
--   - PRAZO MÁXIMO (H32, escolhido pela sessão principal com autorização do responsável de 26/12/2026): o resumo de um problema
--     ainda não resolvido sai sozinho 2 anos depois de criado (o "Pagar" do pedido). A suspensão pelo telefone termina; a pela
--     conta não muda. Quem confere o prazo é o banco, pelo relógio dele; fica o registro de que saiu por prazo (sem o resumo).
-- Ninguém lê o resumo: a gestão e o worker não têm acesso à tabela; a loja só insere. Só as funções do banco (SECURITY
-- DEFINER) leem. O resumo não vai para tela, registro, aviso, outbox nem exportação.

-- ---------------------------------------------------------------- 1. a tabela do resumo

CREATE TABLE loja_na_entrega_telefone (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  -- 32 bytes (HMAC-SHA256). Nulo só nas linhas dos pedidos de antes da 0143 (sem a chave no banco, não há como calcular).
  resumo         bytea CONSTRAINT loja_na_entrega_telefone_resumo CHECK (resumo IS NULL OR octet_length(resumo) = 32),
  criado_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- A suspensão e o "um em aberto por telefone" procuram pelo resumo.
CREATE INDEX loja_na_entrega_telefone_por_resumo ON loja_na_entrega_telefone (resumo) WHERE resumo IS NOT NULL;

-- ---------------------------------------------------------------- 2. as regras

-- O problema do pagar na entrega deste pedido está resolvido (o resumo pode sair)? Só com o pedido concluído (o fim gravado),
-- e: um sócio liberou, ou não há incidente (0110/0113) nem "outro motivo" esperando a decisão dos sócios. Resolvido não volta
-- atrás: depois do fim não há passo de entrega (0099), o "quem pediu o cancelamento" é só junto do fim, e a decisão dos sócios
-- é só de quem ainda espera (o que espera não está resolvido).
CREATE FUNCTION loja_na_entrega_resolvido(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id WHERE o.id = p_loja_pedido)
    AND (EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = p_loja_pedido)
         OR (NOT loja_na_entrega_incidente(p_loja_pedido) AND NOT loja_na_entrega_para_decidir(p_loja_pedido)))
$$;

-- A conta ou o telefone tem incidente sem liberação? Agora pelo RESUMO do telefone (a loja calcula; o banco não tem a chave).
-- O telefone em claro só vale para os pedidos de antes da 0143 (linha sem resumo) e enquanto ele existir no pedido.
DROP FUNCTION loja_na_entrega_suspensa(integer, text);
CREATE FUNCTION loja_na_entrega_suspensa(p_conta integer, p_resumo bytea, p_telefone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    LEFT JOIN loja_na_entrega_telefone r ON r.loja_pedido_id = o.id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    WHERE ((p_conta IS NOT NULL AND o.conta_id = p_conta)
        OR (p_resumo IS NOT NULL AND r.resumo = p_resumo)
        OR (p_telefone IS NOT NULL AND r.loja_pedido_id IS NOT NULL AND r.resumo IS NULL AND k.telefone = p_telefone))
      AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = o.id)
      AND loja_na_entrega_incidente(o.id))
$$;

-- A loja, na revisão do carrinho (0133): o pedido para pagar na entrega em aberto e a suspensão, só como sim ou não. Agora com
-- o resumo do telefone da conta (a loja calcula pelo telefone da sessão; sem ele, só a conta), e separados: pela própria conta
-- (a loja diz o motivo à pessoa: é dela) ou só pelo telefone (pode ser de outra pessoa: a loja dá a resposta genérica, para não
-- contar que aquele número tem um problema ou um pedido de outra conta; revisão do PR 569, L1).
DROP FUNCTION loja_na_entrega_da_conta(integer);
CREATE FUNCTION loja_na_entrega_da_conta(p_conta integer, p_resumo bytea)
RETURNS TABLE (aberto boolean, suspensa boolean, aberto_telefone boolean, suspensa_telefone boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS (SELECT (SELECT d.telefone FROM cliente_dados d WHERE d.conta_id = p_conta) AS telefone)
  SELECT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id
                 WHERE o.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id)),
         loja_na_entrega_suspensa(p_conta, NULL, NULL),
         EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id
                 LEFT JOIN loja_na_entrega_telefone r ON r.loja_pedido_id = o.id
                 LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
                 WHERE ((p_resumo IS NOT NULL AND r.resumo = p_resumo)
                        OR (r.loja_pedido_id IS NOT NULL AND r.resumo IS NULL AND k.telefone = t.telefone))
                   AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id)),
         loja_na_entrega_suspensa(NULL, p_resumo, t.telefone)
  FROM t
$$;

-- ---------------------------------------------------------------- 3. os pedidos de antes (sem resumo)

-- Os pedidos para pagar na entrega ainda não resolvidos ganham a linha sem resumo (o telefone em claro, enquanto existir).
INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo)
SELECT n.loja_pedido_id, NULL FROM loja_pedido_na_entrega n WHERE NOT loja_na_entrega_resolvido(n.loja_pedido_id);

-- ---------------------------------------------------------------- 4. quem grava, quem tira

-- O resumo nasce no "Pagar", pela loja, antes do pedido para pagar na entrega: do pedido de entrega de uma conta, com o
-- contato inteiro, em andamento e ainda sem o pagar na entrega. Uma vez por pedido (a chave primária). Sempre com o resumo.
CREATE FUNCTION loja_na_entrega_telefone_nasce() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.resumo IS NULL THEN
    RAISE EXCEPTION 'loja_na_entrega_telefone_sem_resumo: o resumo do telefone é obrigatório' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
                 WHERE o.id = NEW.loja_pedido_id AND o.conta_id IS NOT NULL AND o.receber = 'entrega'
                   AND k.telefone IS NOT NULL AND k.anonimizado_em IS NULL
                   AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id))
     OR EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = NEW.loja_pedido_id) THEN
    RAISE EXCEPTION 'loja_na_entrega_telefone_pedido: o resumo nasce no "Pagar" do pedido de entrega de uma conta, antes do pagar na entrega'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.criado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER loja_na_entrega_telefone_nasce BEFORE INSERT ON loja_na_entrega_telefone FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_nasce();
CREATE TRIGGER loja_na_entrega_telefone_imutavel BEFORE UPDATE ON loja_na_entrega_telefone FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_na_entrega_telefone_sem_truncate BEFORE TRUNCATE ON loja_na_entrega_telefone FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O prazo máximo de guarda do resumo (H32): 2 anos. Mudar o prazo é uma migração nova (troca esta função).
CREATE FUNCTION loja_na_entrega_telefone_prazo() RETURNS interval
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT interval '2 years' $$;

-- O resumo deste pedido já passou do prazo? Pela hora em que o banco gravou o resumo (o gatilho põe a hora; ninguém muda) e
-- pelo relógio do banco (nunca uma hora mandada por quem chama).
CREATE FUNCTION loja_na_entrega_telefone_venceu(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM loja_na_entrega_telefone r
                 WHERE r.loja_pedido_id = p_loja_pedido AND r.criado_em <= clock_timestamp() - loja_na_entrega_telefone_prazo())
$$;

-- O registro de que o resumo saiu por prazo (sem o resumo e sem o telefone): só o pedido e a hora. Só de inserção, e só no
-- momento em que o resumo vencido sai (o gatilho abaixo grava).
CREATE TABLE loja_na_entrega_telefone_vencido (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION loja_na_entrega_telefone_vencido_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT loja_na_entrega_telefone_venceu(NEW.loja_pedido_id) THEN
    RAISE EXCEPTION 'loja_na_entrega_telefone_vencido_antes: o registro de prazo só junto da saída de um resumo vencido' USING ERRCODE = 'check_violation';
  END IF;
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER loja_na_entrega_telefone_vencido_confere BEFORE INSERT ON loja_na_entrega_telefone_vencido FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_vencido_confere();
CREATE TRIGGER loja_na_entrega_telefone_vencido_imutavel BEFORE UPDATE OR DELETE ON loja_na_entrega_telefone_vencido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_na_entrega_telefone_vencido_sem_truncate BEFORE TRUNCATE ON loja_na_entrega_telefone_vencido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Apagar a linha: só com o problema resolvido, ou com o prazo vencido (H32; aí fica o registro de que saiu por prazo). Vale para
-- qualquer papel, até o dono. Quem apaga são as funções abaixo.
CREATE FUNCTION loja_na_entrega_telefone_so_resolvido() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF loja_na_entrega_resolvido(OLD.loja_pedido_id) THEN
    RETURN OLD;
  END IF;
  IF loja_na_entrega_telefone_venceu(OLD.loja_pedido_id) THEN
    INSERT INTO loja_na_entrega_telefone_vencido (loja_pedido_id) VALUES (OLD.loja_pedido_id) ON CONFLICT DO NOTHING;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'loja_na_entrega_telefone_nao_resolvido: o resumo do telefone só sai com o problema do pagar na entrega resolvido (ou com o prazo vencido)'
    USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER loja_na_entrega_telefone_so_resolvido BEFORE DELETE ON loja_na_entrega_telefone FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_so_resolvido();

-- A conferência de um pedido (no fim da transação): o resumo só existe em pedido para pagar na entrega; resolvido, sai; não
-- resolvido, tem de estar lá. Com a trava do pedido: duas transações que mexem no mesmo pedido conferem uma de cada vez, e a
-- segunda vê o que a primeira gravou (ex.: o caixa marca Pago e os sócios decidem "suspender" ao mesmo tempo: a decisão é
-- recusada, porque o resumo já saiu com o pedido pago).
CREATE FUNCTION loja_na_entrega_telefone_conferir(p_loja_pedido integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('loja_na_entrega_telefone:' || p_loja_pedido));
  IF NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = p_loja_pedido) THEN
    IF EXISTS (SELECT 1 FROM loja_na_entrega_telefone r WHERE r.loja_pedido_id = p_loja_pedido) THEN
      RAISE EXCEPTION 'loja_na_entrega_telefone_sem_pedido: o resumo do telefone só fica no pedido para pagar na entrega' USING ERRCODE = 'check_violation';
    END IF;
    RETURN;
  END IF;
  IF loja_na_entrega_resolvido(p_loja_pedido) THEN
    DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = p_loja_pedido;
  ELSIF NOT EXISTS (SELECT 1 FROM loja_na_entrega_telefone r WHERE r.loja_pedido_id = p_loja_pedido)
        AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_telefone_vencido v WHERE v.loja_pedido_id = p_loja_pedido) THEN
    RAISE EXCEPTION 'loja_na_entrega_telefone_falta: o pedido mudou agora (o problema já estava resolvido); atualize e confira de novo'
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

-- O worker (de hora em hora): tira até p_limite resumos vencidos (H32). O que está em uso por outra transação (o mesmo pedido
-- sendo resolvido agora) fica para a próxima volta. Devolve quantos saíram.
CREATE FUNCTION loja_na_entrega_telefones_vencer(p_limite integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Limite do prazo do resumo fora de 1 a 10000.' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN
    SELECT x.loja_pedido_id FROM loja_na_entrega_telefone x WHERE x.criado_em <= clock_timestamp() - loja_na_entrega_telefone_prazo()
    ORDER BY x.criado_em, x.loja_pedido_id LIMIT p_limite
  LOOP
    CONTINUE WHEN NOT pg_try_advisory_xact_lock(hashtext('loja_na_entrega_telefone:' || r.loja_pedido_id));
    DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = r.loja_pedido_id AND loja_na_entrega_telefone_venceu(r.loja_pedido_id);
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- Os gatilhos da conferência (no fim da transação): o resumo gravado, o fim do pedido, a liberação e a decisão dos sócios.
CREATE FUNCTION loja_na_entrega_telefone_gatilho() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v integer;
BEGIN
  IF TG_TABLE_NAME = 'pedido_fim' THEN
    SELECT o.id INTO v FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.pedido_id = NEW.pedido_id;
    IF v IS NULL THEN RETURN NULL; END IF;
  ELSE
    v := NEW.loja_pedido_id;
  END IF;
  PERFORM loja_na_entrega_telefone_conferir(v);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER loja_na_entrega_telefone_conferir AFTER INSERT ON loja_na_entrega_telefone DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_gatilho();
CREATE CONSTRAINT TRIGGER pedido_fim_na_entrega_telefone AFTER INSERT ON pedido_fim DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_gatilho();
CREATE CONSTRAINT TRIGGER loja_na_entrega_liberacao_telefone AFTER INSERT ON loja_na_entrega_liberacao DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_gatilho();
CREATE CONSTRAINT TRIGGER loja_na_entrega_decisao_telefone AFTER INSERT ON loja_na_entrega_decisao DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_telefone_gatilho();

-- ---------------------------------------------------------------- 5. o "Pagar" com o resumo

-- O pedido para pagar na entrega (0110) com o resumo: ele vem antes (a loja calcula); o "um em aberto por telefone" e a
-- suspensão comparam o resumo; mais a trava do resumo (dois telefones escritos de jeitos diferentes, o mesmo número, passam
-- um de cada vez). O resto é o da 0110.
CREATE OR REPLACE FUNCTION loja_pedido_na_entrega_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  c record;
  v_tel text;
  v_resumo bytea;
  v_feitos integer;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.receber, x.total_centavos, x.fatura_centavos, x.resgate_pontos, p.unidade_id INTO o
    FROM loja_pedido x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = NEW.loja_pedido_id;
  PERFORM 1 FROM pedido WHERE id = o.pedido_id FOR UPDATE;
  SELECT x.id, x.pagar_na_entrega, x.na_entrega_maximo_centavos, x.na_entrega_pedidos_antes INTO c
    FROM loja_online_config x WHERE x.unidade_id = o.unidade_id ORDER BY x.id DESC LIMIT 1;
  IF c.id IS NULL OR NOT c.pagar_na_entrega OR NEW.config_id IS DISTINCT FROM c.id THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_desligado: pagar na entrega está desligado na loja online' USING ERRCODE = 'check_violation';
  END IF;
  IF o.receber <> 'entrega' OR o.conta_id IS NULL OR o.fatura_centavos <> 0 OR o.resgate_pontos <> 0 THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_pedido: só pedido de entrega de uma conta, sem fatura de empresa nem troca por prêmio' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.valor_centavos <> o.total_centavos OR NEW.valor_centavos > c.na_entrega_maximo_centavos THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_valor: o valor não é o total do pedido ou passa do máximo' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
     OR EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = o.pedido_id)
     OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_pago: pagar na entrega só no "Pagar", sem cobrança nem Pago' USING ERRCODE = 'check_violation';
  END IF;
  SELECT k.telefone INTO v_tel FROM loja_pedido_contato k WHERE k.loja_pedido_id = o.id;
  IF v_tel IS NULL THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_contato: o contato do pedido vem antes' USING ERRCODE = 'check_violation';
  END IF;
  -- 0143: o resumo do telefone (a loja calcula com a chave das entregas) vem antes.
  SELECT r.resumo INTO v_resumo FROM loja_na_entrega_telefone r WHERE r.loja_pedido_id = o.id;
  IF v_resumo IS NULL THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_resumo: o resumo do telefone do pedido vem antes' USING ERRCODE = 'check_violation';
  END IF;
  -- As travas do cliente do "Pagar" (as mesmas chaves, na mesma ordem: conta antes do telefone): dois pedidos juntos da mesma
  -- conta ou do mesmo telefone passam um de cada vez. Por último, a do resumo (0143).
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:conta:' || o.conta_id));
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:tel:' || v_tel));
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:resumo:' || encode(v_resumo, 'hex')));
  SELECT count(*) INTO v_feitos FROM loja_pedido x JOIN pedido_fim f ON f.pedido_id = x.pedido_id AND f.situacao = 'fechado'
    WHERE x.conta_id = o.conta_id AND x.id <> o.id;
  IF v_feitos < c.na_entrega_pedidos_antes THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_historico: a conta ainda não tem os pedidos concluídos que a loja pede' USING ERRCODE = 'check_violation';
  END IF;
  -- Pela própria conta e só pelo telefone, com códigos diferentes: a loja conta o motivo à pessoa só quando é da conta dela
  -- (revisão do PR 569, L1).
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido x ON x.id = n.loja_pedido_id
             WHERE x.conta_id = o.conta_id AND x.id <> o.id
               AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = x.pedido_id)) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_aberto: já há um pedido para pagar na entrega em aberto desta conta' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido x ON x.id = n.loja_pedido_id
             LEFT JOIN loja_na_entrega_telefone r ON r.loja_pedido_id = x.id
             LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = x.id
             WHERE (r.resumo = v_resumo OR (r.loja_pedido_id IS NOT NULL AND r.resumo IS NULL AND k.telefone = v_tel))
               AND x.id <> o.id
               AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = x.pedido_id)) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_aberto_telefone: já há um pedido para pagar na entrega em aberto deste telefone' USING ERRCODE = 'check_violation';
  END IF;
  -- Revisão do PR 414, M2 (H74): um pedido para pagar na entrega não entregue ou cancelado suspende a conta e o telefone até um
  -- sócio liberar. Desde a 0143, o telefone pelo resumo (vale também depois que a conta foi apagada).
  IF loja_na_entrega_suspensa(o.conta_id, NULL, NULL) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_suspensa: a conta está suspensa para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF loja_na_entrega_suspensa(NULL, v_resumo, v_tel) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_suspensa_telefone: o telefone está suspenso para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- 6. permissões

REVOKE ALL ON FUNCTION loja_na_entrega_resolvido(integer), loja_na_entrega_suspensa(integer, bytea, text), loja_na_entrega_da_conta(integer, bytea),
  loja_na_entrega_telefone_nasce(), loja_na_entrega_telefone_so_resolvido(), loja_na_entrega_telefone_conferir(integer),
  loja_na_entrega_telefone_gatilho(), loja_na_entrega_telefone_prazo(), loja_na_entrega_telefone_venceu(integer),
  loja_na_entrega_telefone_vencido_confere(), loja_na_entrega_telefones_vencer(integer) FROM PUBLIC;
-- As mesmas regras ficam em papeis-regras.ts (a implantação reaplica): a loja só INSERE o resumo (nunca lê, muda ou apaga) e
-- executa só a função da revisão do carrinho; a gestão e o worker não têm nada da tabela nem das funções novas, salvo o worker,
-- que executa a volta do prazo (H32). O registro de prazo ninguém lê nem grava direto.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON loja_na_entrega_telefone, loja_na_entrega_telefone_vencido FROM erp_app;
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_resolvido(integer), loja_na_entrega_suspensa(integer, bytea, text), loja_na_entrega_da_conta(integer, bytea),
      loja_na_entrega_telefone_conferir(integer), loja_na_entrega_telefone_prazo(), loja_na_entrega_telefone_venceu(integer),
      loja_na_entrega_telefones_vencer(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON loja_na_entrega_telefone, loja_na_entrega_telefone_vencido FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_resolvido(integer), loja_na_entrega_suspensa(integer, bytea, text), loja_na_entrega_da_conta(integer, bytea),
      loja_na_entrega_telefone_conferir(integer), loja_na_entrega_telefone_prazo(), loja_na_entrega_telefone_venceu(integer) FROM erp_worker;
    GRANT EXECUTE ON FUNCTION loja_na_entrega_telefones_vencer(integer) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON loja_na_entrega_telefone, loja_na_entrega_telefone_vencido FROM erp_loja;
    GRANT INSERT ON loja_na_entrega_telefone TO erp_loja;
    GRANT EXECUTE ON FUNCTION loja_na_entrega_da_conta(integer, bytea) TO erp_loja;
  END IF;
END $$;
