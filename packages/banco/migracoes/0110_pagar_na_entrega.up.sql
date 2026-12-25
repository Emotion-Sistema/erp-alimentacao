-- 0110: E29 parte 5, pagar na entrega (decisão 0073; RC-14, RC-13 e RC-08). Regra crítica de DINHEIRO e de PAGAMENTO.
-- Resposta do responsável (24/12/2026, H21): sim, com dinheiro, maquininha (cartão) e Pix na maquininha. Sem integração
-- com a maquininha (não há API nem modelo definidos): o motoboy registra o que recebeu e o caixa confere.
--
-- O caminho:
--   1. A casa liga a chave geral "Pagar na entrega" (Configurações, Loja online; desligada por padrão; só os sócios e o
--      programador mudam: o gatilho confere o cargo de quem grava).
--   2. O cliente (só com conta, com histórico de pedidos, até o valor máximo, um em aberto por vez) escolhe pagar na
--      entrega e a forma (dinheiro com "troco para quanto", cartão na maquininha, Pix na maquininha). O pedido vai para a
--      cozinha no "Pagar", SEM pagamento online: a reserva vira consumo (uma baixa, RC-01), como no convênio pago pela
--      empresa. NADA marca Pago aqui.
--   3. Na porta, junto do Entregue (com o código da parte 2), o motoboy registra o que recebeu (forma e, no dinheiro, quanto
--      o cliente deu; o troco é a diferença). Isso NÃO marca Pago (regra inegociável: só o caixa marca Pago).
--   4. Na volta, o CAIXA recebe do motoboy o dinheiro (e confere os comprovantes da maquininha) e marca Pago cada pedido, na
--      sessão de caixa dele (o dinheiro entra na gaveta e no fechamento cego). Com o Pago e o Entregue, o pedido fecha.
--      Quem entregou nunca marca Pago do pedido que entregou (a mesma pessoa com os cargos Motoboy e Caixa).
--   5. Dinheiro que não veio (ou não bate): o caixa registra a falta com justificativa; a gerência e o financeiro são
--      avisados e o pedido continua "Entregue, falta o Pago" até o caixa receber.
-- Tudo em centavos inteiros, só de inserção (RC-17). Os gatilhos conferem de novo o que o domínio confere.

-- ---------------------------------------------------------------- 1. a chave geral, desligada por padrão

-- A trava da 0068 (CHECK que só aceitava "desligado") sai: ligar passa a ser escolha dos sócios. O padrão continua false.
ALTER TABLE loja_online_config DROP CONSTRAINT loja_online_config_pagar_na_entrega_check;
-- Contra pedido falso (H62 da 0073): o valor máximo de um pedido para pagar na entrega (padrão R$ 150,00) e quantos pedidos
-- a conta já precisa ter concluído (pagos e entregues) antes (padrão 1; 0 = qualquer conta).
ALTER TABLE loja_online_config ADD COLUMN na_entrega_maximo_centavos integer NOT NULL DEFAULT 15000
  CONSTRAINT loja_online_config_na_entrega_maximo CHECK (na_entrega_maximo_centavos BETWEEN 1000 AND 100000);
ALTER TABLE loja_online_config ADD COLUMN na_entrega_pedidos_antes smallint NOT NULL DEFAULT 1
  CONSTRAINT loja_online_config_na_entrega_pedidos_antes CHECK (na_entrega_pedidos_antes BETWEEN 0 AND 20);

-- Só os sócios (dono e sócio gerente) e o programador mudam o pagar na entrega (H60): quem grava a linha nova com a chave
-- ou os limites diferentes da linha que valia precisa ter um desses cargos (o domínio confere o cargo ATIVO; aqui, a defesa a
-- mais).
CREATE FUNCTION loja_online_config_na_entrega_socio() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record;
BEGIN
  SELECT c.pagar_na_entrega, c.na_entrega_maximo_centavos, c.na_entrega_pedidos_antes INTO a
    FROM loja_online_config c WHERE c.unidade_id = NEW.unidade_id ORDER BY c.id DESC LIMIT 1;
  IF ROW(coalesce(a.pagar_na_entrega, false), coalesce(a.na_entrega_maximo_centavos, 15000), coalesce(a.na_entrega_pedidos_antes, 1)::smallint)
       IS DISTINCT FROM ROW(NEW.pagar_na_entrega, NEW.na_entrega_maximo_centavos, NEW.na_entrega_pedidos_antes)
     AND NOT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
                     WHERE u.id = NEW.por AND u.ativo AND p.removido_em IS NULL AND p.perfil_codigo IN ('dono', 'gerente_geral', 'programador')) THEN
    RAISE EXCEPTION 'loja_online_config_na_entrega_socio: só os sócios (ou o programador) mudam o pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_online_config_na_entrega_socio BEFORE INSERT ON loja_online_config FOR EACH ROW EXECUTE FUNCTION loja_online_config_na_entrega_socio();

-- ---------------------------------------------------------------- 2. o pedido para pagar na entrega

-- Um por pedido online, gravado no "Pagar" pela loja: a forma que o cliente escolheu, o valor a receber (o total do pedido) e,
-- no dinheiro, o "troco para quanto" (o motoboy sai com o troco). A versão da configuração que permitiu fica gravada.
CREATE TABLE loja_pedido_na_entrega (
  loja_pedido_id      integer PRIMARY KEY REFERENCES loja_pedido (id),
  forma               text NOT NULL CONSTRAINT loja_pedido_na_entrega_forma CHECK (forma IN ('dinheiro', 'cartao', 'pix')),
  valor_centavos      integer NOT NULL CONSTRAINT loja_pedido_na_entrega_valor CHECK (valor_centavos BETWEEN 1 AND 100000),
  -- Só no dinheiro: a nota do cliente (maior que o valor), com no máximo R$ 200,00 de troco (H63). Nulo: sem troco.
  troco_para_centavos integer,
  config_id           bigint NOT NULL REFERENCES loja_online_config (id),
  criado_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT loja_pedido_na_entrega_troco CHECK (troco_para_centavos IS NULL
    OR (forma = 'dinheiro' AND troco_para_centavos > valor_centavos AND troco_para_centavos - valor_centavos <= 20000))
);

-- Revisão do PR 414, M2 (H74): o pedido para pagar na entrega que teve um Não entregue (em qualquer tentativa) ou foi cancelado
-- é um "incidente": a conta dele e o telefone dele ficam suspensos para pagar na entrega até um sócio liberar aquele pedido
-- (com o motivo; só de inserção). Sem isso, o mesmo cliente repetia pedido falso logo depois do cancelamento.
CREATE TABLE loja_na_entrega_liberacao (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  motivo         text NOT NULL CONSTRAINT loja_na_entrega_liberacao_motivo CHECK (
    char_length(motivo) <= 300 AND motivo !~ '[[:cntrl:]]' AND motivo = btrim(motivo)
    AND char_length(regexp_replace(motivo, '[[:space:][:punct:][:digit:]\u00a0\u00ad\u115f\u1160\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufeff\uffa0]', '', 'g')) >= 10),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Quem pediu o cancelamento de um pedido para pagar na entrega (2ª rodada da revisão do PR 414, H78): a gerência diz, no
-- cancelamento, se foi a pedido do cliente (conta como incidente) ou por motivo da loja (falta de item, loja fechou: não conta).
-- Uma por pedido, só de inserção; o banco exige a linha no cancelamento (gatilho adiado abaixo).
CREATE TABLE loja_na_entrega_cancelamento (
  loja_pedido_id      integer PRIMARY KEY REFERENCES loja_pedido (id),
  a_pedido_do_cliente boolean NOT NULL,
  por                 integer NOT NULL REFERENCES usuario (id),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- O incidente (H74 ajustada pela H78): sem culpa do cliente, não suspende. Conta: o Não entregue por motivo do cliente
-- (ausente, recusou, endereço errado) sem entrega depois (o pedido não fechou com o Pago e o Entregue), ou o cancelamento a
-- pedido do cliente. Não conta: o Não entregue com "outro motivo", o Não entregue seguido de entrega e Pago numa tentativa
-- seguinte, e o cancelamento por motivo da loja.
CREATE FUNCTION loja_na_entrega_incidente(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    WHERE o.id = p_loja_pedido
      AND ((EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
                    WHERE e.pedido_id = o.pedido_id AND x.motivo IN ('ausente', 'recusou', 'endereco_errado'))
            AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'fechado'))
           OR EXISTS (SELECT 1 FROM loja_na_entrega_cancelamento c WHERE c.loja_pedido_id = o.id AND c.a_pedido_do_cliente)))
$$;
CREATE TRIGGER loja_na_entrega_cancelamento_imutavel BEFORE UPDATE OR DELETE ON loja_na_entrega_cancelamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_na_entrega_cancelamento_sem_truncate BEFORE TRUNCATE ON loja_na_entrega_cancelamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- O cancelamento de um pedido para pagar na entrega diz quem pediu (no fim da transação: o domínio grava a linha antes do fim).
CREATE FUNCTION pedido_fim_na_entrega_quem_pediu() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.pedido_id = NEW.pedido_id)
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_na_entrega_cancelamento c ON c.loja_pedido_id = o.id WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'pedido_fim_na_entrega_quem_pediu: o cancelamento do pedido para pagar na entrega diz se foi a pedido do cliente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_fim_na_entrega_quem_pediu AFTER INSERT ON pedido_fim DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.situacao = 'cancelado') EXECUTE FUNCTION pedido_fim_na_entrega_quem_pediu();
-- A conta ou o telefone tem incidente sem liberação? Só um sim ou não (a loja pergunta por aqui, sem ler os pedidos dos outros).
CREATE FUNCTION loja_na_entrega_suspensa(p_conta integer, p_telefone text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    WHERE ((p_conta IS NOT NULL AND o.conta_id = p_conta) OR (p_telefone IS NOT NULL AND k.telefone = p_telefone))
      AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_liberacao l WHERE l.loja_pedido_id = o.id)
      AND loja_na_entrega_incidente(o.id))
$$;
-- A liberação: só de um incidente, só por um sócio (ou o programador).
CREATE FUNCTION loja_na_entrega_liberacao_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT loja_na_entrega_incidente(NEW.loja_pedido_id) THEN
    RAISE EXCEPTION 'loja_na_entrega_liberacao_incidente: só se libera um pedido para pagar na entrega não entregue ou cancelado' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
                 WHERE u.id = NEW.por AND u.ativo AND p.removido_em IS NULL AND p.perfil_codigo IN ('dono', 'gerente_geral', 'programador')) THEN
    RAISE EXCEPTION 'loja_na_entrega_liberacao_socio: só os sócios (ou o programador) liberam' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_na_entrega_liberacao_confere BEFORE INSERT ON loja_na_entrega_liberacao FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_liberacao_confere();
CREATE TRIGGER loja_na_entrega_liberacao_imutavel BEFORE UPDATE OR DELETE ON loja_na_entrega_liberacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_na_entrega_liberacao_sem_truncate BEFORE TRUNCATE ON loja_na_entrega_liberacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- No "Pagar": a chave ligada (a versão que vale agora), o pedido de entrega de uma conta, sem fatura de empresa, sem troca por
-- prêmio, sem cobrança online e sem Pago, ainda não enviado; o valor é o total e não passa do máximo; a conta já concluiu os
-- pedidos pedidos antes; e nenhum outro pedido para pagar na entrega em aberto da mesma conta ou do mesmo telefone (H62).
CREATE FUNCTION loja_pedido_na_entrega_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  c record;
  v_tel text;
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
  -- As travas do cliente do "Pagar" (as mesmas chaves, na mesma ordem: conta antes do telefone): dois pedidos juntos da mesma
  -- conta ou do mesmo telefone passam um de cada vez.
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:conta:' || o.conta_id));
  PERFORM pg_advisory_xact_lock(hashtext('loja_cliente:tel:' || v_tel));
  SELECT count(*) INTO v_feitos FROM loja_pedido x JOIN pedido_fim f ON f.pedido_id = x.pedido_id AND f.situacao = 'fechado'
    WHERE x.conta_id = o.conta_id AND x.id <> o.id;
  IF v_feitos < c.na_entrega_pedidos_antes THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_historico: a conta ainda não tem os pedidos concluídos que a loja pede' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido x ON x.id = n.loja_pedido_id
             LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = x.id
             WHERE (x.conta_id = o.conta_id OR k.telefone = v_tel) AND x.id <> o.id
               AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = x.pedido_id)) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_aberto: já há um pedido para pagar na entrega em aberto desta conta ou deste telefone' USING ERRCODE = 'check_violation';
  END IF;
  -- Revisão do PR 414, M2 (H74): um pedido para pagar na entrega não entregue ou cancelado suspende a conta e o telefone até um
  -- sócio liberar.
  IF loja_na_entrega_suspensa(o.conta_id, v_tel) THEN
    RAISE EXCEPTION 'loja_pedido_na_entrega_suspensa: a conta ou o telefone está suspenso para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_na_entrega_confere BEFORE INSERT ON loja_pedido_na_entrega FOR EACH ROW EXECUTE FUNCTION loja_pedido_na_entrega_confere();
CREATE TRIGGER loja_pedido_na_entrega_imutavel BEFORE UPDATE OR DELETE ON loja_pedido_na_entrega FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pedido_na_entrega_sem_truncate BEFORE TRUNCATE ON loja_pedido_na_entrega FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Pedido para pagar na entrega nunca ganha cobrança online (nem o contrário).
CREATE FUNCTION loja_pagamento_nao_na_entrega() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = NEW.loja_pedido_id) THEN
    RAISE EXCEPTION 'loja_pagamento_nao_na_entrega: pedido para pagar na entrega não tem cobrança online' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_nao_na_entrega BEFORE INSERT ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_nao_na_entrega();

-- A ida do pedido online para a cozinha (0095), com o pagar na entrega: sem cobrança online, sem fatura, com o valor do
-- pedido e cada item no preço do cardápio do delivery de agora (é a mesma transação do "Pagar"). O resto é o da 0095.
CREATE OR REPLACE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
DECLARE r record;
BEGIN
  SELECT x.id, x.subtotal_centavos, x.taxa_entrega_centavos, x.desconto_centavos, x.total_centavos, x.fatura_centavos, x.resgate_pontos, x.resgate_centavos INTO o
    FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT y.id, y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id) THEN
    -- Pagar na entrega (0110): nenhum dinheiro entrou; o Pago é do caixa, depois da entrega.
    IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) OR o.fatura_centavos <> 0
       OR EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id)
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id AND n.valor_centavos = o.total_centavos) THEN
      RAISE EXCEPTION 'Pedido para pagar na entrega só vai para a cozinha sem cobrança online, sem Pago e com o valor do pedido.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                 WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND NOT loja_item_no_preco_do_cardapio(i.id)) THEN
      RAISE EXCEPTION 'O preço de um item não é o do cardápio do delivery: o pedido para pagar na entrega não vai para a cozinha.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) THEN
    -- A cobrança online paga E o Pago online gravado (o do provedor, sem estorno), do valor pago.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id
                     WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago' AND lp.id_pagamento IS NOT NULL AND p.valor_centavos = lp.valor_pago_centavos
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
      RAISE EXCEPTION 'Pedido online só vai para a cozinha com o pagamento online confirmado pelo provedor.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060 (revisão, achado 3): a cobrança paga é exatamente o total do pedido menos a parte da empresa.
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago'
                     AND lp.valor_centavos = o.total_centavos - o.fatura_centavos AND lp.valor_pago_centavos = lp.valor_centavos) THEN
      RAISE EXCEPTION 'A cobrança online não é o total do pedido menos a fatura da empresa: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
            AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                          AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
      RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
    END IF;
    -- Decisão 0060: o resto zero (confirmado sem provedor) só com cada item no preço do cardápio do delivery.
    IF EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                 WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND NOT loja_item_no_preco_do_cardapio(i.id)) THEN
      RAISE EXCEPTION 'O preço de um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Nos dois caminhos: o pedido online soma os itens (nada vai para a cozinha fora da conta). Com prêmio do Clube (0095):
  -- os itens vivos somam o subtotal mais a troca, a troca é exatamente os itens de prêmio vivos.
  IF o.subtotal_centavos::bigint + o.resgate_centavos IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
                                             WHERE y.pedido_id = NEW.pedido_id AND i.removido_em IS NULL)
     OR o.total_centavos IS DISTINCT FROM o.subtotal_centavos + o.taxa_entrega_centavos - o.desconto_centavos
     OR o.resgate_centavos::bigint IS DISTINCT FROM (SELECT coalesce(sum(i.total_centavos), 0) FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id
                                                    WHERE ri.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND i.total_centavos = ri.valor_centavos)
     OR o.resgate_pontos::bigint IS DISTINCT FROM (SELECT coalesce(sum(ri.pontos), 0) FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'O total do pedido online não é a soma dos itens: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- A troca (0095): os pontos saíram no "Pagar" e não foram devolvidos; nenhum item de prêmio no desconto do convênio.
  IF o.resgate_pontos > 0 AND (NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate' AND m.pontos = -o.resgate_pontos)
                               OR EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate_desfeito')
                               OR EXISTS (SELECT 1 FROM pedido_desconto d CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d.itens) = 'array' THEN d.itens ELSE '[]' END) e
                                          JOIN clube_resgate_item ri ON ri.pedido_item_id::text = e ->> 'itemId'
                                          WHERE d.pedido_id = NEW.pedido_id)) THEN
    RAISE EXCEPTION 'A troca por prêmio do Clube não confere: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- Com a fatura da empresa: ela continua conferindo com os itens do pedido.
  IF o.fatura_centavos > 0 AND NOT loja_fatura_confere_no_envio(NEW.pedido_id) THEN
    RAISE EXCEPTION 'A fatura da empresa não confere mais com os itens do pedido: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- E a baixa da rodada (RC-01): todo item com o consumo gravado, e o movimento de estoque quando a ficha baixa algo.
  IF EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = r.id AND i.removido_em IS NULL
               AND NOT EXISTS (SELECT 1 FROM pedido_item_consumo c WHERE c.pedido_item_id = i.id))
     OR (r.movimento_id IS NULL AND EXISTS (SELECT 1 FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
                                             WHERE i.rodada_id = r.id AND c.sem_baixa IS NULL AND c.quantidade > 0)) THEN
    RAISE EXCEPTION 'Pedido online só vai para a cozinha com a baixa do estoque da rodada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------- 3. o que o motoboy recebeu (não é Pago)

-- Uma por entrega, junto do Entregue: a forma que o cliente usou de fato, o valor (o do pedido) e, no dinheiro, quanto o
-- cliente deu (o troco que o motoboy devolveu é a diferença, até R$ 200,00). Quem registra é o motoboy da saída.
CREATE TABLE entrega_recebimento (
  entrega_id        integer PRIMARY KEY REFERENCES entrega (id),
  pedido_id         integer NOT NULL REFERENCES pedido (id),
  forma             text NOT NULL CONSTRAINT entrega_recebimento_forma CHECK (forma IN ('dinheiro', 'cartao', 'pix')),
  valor_centavos    integer NOT NULL CONSTRAINT entrega_recebimento_valor CHECK (valor_centavos BETWEEN 1 AND 100000),
  recebido_centavos integer,
  por               integer NOT NULL REFERENCES usuario (id),
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_recebimento_dinheiro CHECK ((forma = 'dinheiro') = (recebido_centavos IS NOT NULL)
    AND (recebido_centavos IS NULL OR recebido_centavos BETWEEN valor_centavos AND valor_centavos + 20000))
);
CREATE INDEX entrega_recebimento_pedido ON entrega_recebimento (pedido_id);
CREATE INDEX entrega_recebimento_por ON entrega_recebimento (por, em);

-- O recebimento: da entrega e do pedido para pagar na entrega, com o valor do pedido, pelo motoboy da saída, com o pedido
-- aberto. Travas na ordem de sempre: o pedido, depois a entrega.
CREATE FUNCTION entrega_recebimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_saida integer;
  v_motoboy integer;
BEGIN
  SELECT e.pedido_id, e.saida_id INTO v_pedido, v_saida FROM entrega e WHERE e.id = NEW.entrega_id;
  PERFORM 1 FROM pedido WHERE id = v_pedido FOR UPDATE;
  -- A entrega depois do pedido (a ordem do entrega_evento_confere); a saída só é lida (o motoboy dela nunca muda).
  PERFORM 1 FROM entrega WHERE id = NEW.entrega_id FOR UPDATE;
  SELECT s.motoboy_id INTO v_motoboy FROM entrega_saida s WHERE s.id = v_saida;
  IF v_pedido IS DISTINCT FROM NEW.pedido_id THEN
    RAISE EXCEPTION 'entrega_recebimento_pedido: o recebimento não é do pedido desta entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
                 WHERE o.pedido_id = NEW.pedido_id AND n.valor_centavos = NEW.valor_centavos) THEN
    RAISE EXCEPTION 'entrega_recebimento_valor: só pedido para pagar na entrega, com o valor do pedido' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.por IS DISTINCT FROM v_motoboy THEN
    RAISE EXCEPTION 'entrega_recebimento_motoboy: só o motoboy da saída registra o que recebeu' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'entrega_recebimento_fim: o pedido já terminou' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_recebimento_confere BEFORE INSERT ON entrega_recebimento FOR EACH ROW EXECUTE FUNCTION entrega_recebimento_confere();
CREATE TRIGGER entrega_recebimento_imutavel BEFORE UPDATE OR DELETE ON entrega_recebimento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_recebimento_sem_truncate BEFORE TRUNCATE ON entrega_recebimento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- No fim da transação, os dois juntos: o Entregue de um pedido para pagar na entrega tem o recebimento daquela entrega, e o
-- recebimento tem o Entregue (nem um sem o outro).
CREATE FUNCTION entrega_entregue_com_recebimento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_entrega integer := (to_jsonb(NEW) ->> 'entrega_id')::int;
BEGIN
  IF TG_TABLE_NAME = 'entrega_evento' THEN
    IF EXISTS (SELECT 1 FROM entrega e JOIN loja_pedido o ON o.pedido_id = e.pedido_id JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE e.id = v_entrega)
       AND NOT EXISTS (SELECT 1 FROM entrega_recebimento r WHERE r.entrega_id = v_entrega) THEN
      RAISE EXCEPTION 'entrega_recebimento_falta: o Entregue de pedido para pagar na entrega vem com o que o motoboy recebeu' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = v_entrega AND x.tipo = 'entregue') THEN
    RAISE EXCEPTION 'entrega_recebimento_sem_entregue: o recebimento vem junto do Entregue' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER entrega_entregue_com_recebimento AFTER INSERT ON entrega_evento DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.tipo = 'entregue') EXECUTE FUNCTION entrega_entregue_com_recebimento();
CREATE CONSTRAINT TRIGGER entrega_recebimento_com_entregue AFTER INSERT ON entrega_recebimento DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_entregue_com_recebimento();

-- ---------------------------------------------------------------- 4. o Pago, só pelo caixa

-- O Pago do pedido para pagar na entrega aponta o recebimento que ele quita (um Pago por recebimento).
ALTER TABLE pedido_pagamento ADD COLUMN entrega_id integer REFERENCES entrega_recebimento (entrega_id);
CREATE UNIQUE INDEX pedido_pagamento_um_por_recebimento ON pedido_pagamento (entrega_id) WHERE entrega_id IS NOT NULL;
-- Só o caminho do caixa (uma pessoa na sessão de caixa dela), nas formas da maquininha avulsa, do Pix e do dinheiro.
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_na_entrega CHECK (entrega_id IS NULL
  OR (por IS NOT NULL AND sessao_id IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND loja_pedido_id IS NULL
      AND funcionario_id IS NULL AND convenio_id IS NULL AND forma IN ('dinheiro', 'pix', 'debito', 'credito')));

-- Pedido para pagar na entrega: todo Pago vem de um recebimento do motoboy daquele pedido, com o valor dele, com o pedido
-- aberto, e nunca por quem entregou. Pago com recebimento só em pedido para pagar na entrega. O dinheiro entra na gaveta pelo
-- valor (o troco o motoboy já devolveu).
CREATE FUNCTION pedido_pagamento_na_entrega() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  v_na_entrega boolean;
BEGIN
  v_na_entrega := EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.pedido_id = NEW.pedido_id);
  IF NOT v_na_entrega AND NEW.entrega_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT v_na_entrega THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega: Pago com recebimento do motoboy só em pedido para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.entrega_id IS NULL THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega: pedido para pagar na entrega só recebe o Pago do caixa, pelo que o motoboy recebeu' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.pedido_id, x.valor_centavos, x.por, x.forma, s.motoboy_id INTO r
    FROM entrega_recebimento x JOIN entrega e ON e.id = x.entrega_id JOIN entrega_saida s ON s.id = e.saida_id WHERE x.entrega_id = NEW.entrega_id;
  IF r.pedido_id IS DISTINCT FROM NEW.pedido_id OR r.valor_centavos <> NEW.valor_centavos
     OR (NEW.forma = 'dinheiro' AND NEW.recebido_centavos IS DISTINCT FROM NEW.valor_centavos) THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega: o Pago não confere com o que o motoboy recebeu' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.por = r.por OR NEW.por = r.motoboy_id THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega_nao_o_proprio: quem entregou não marca Pago do pedido que entregou' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega: o pedido já terminou' USING ERRCODE = 'check_violation';
  END IF;
  -- Revisão do PR 414, M1 (H73): na maquininha (cartão ou Pix), o número do comprovante; o caixa marcando outra forma que não a
  -- que o motoboy registrou, só com a justificativa gravada antes, pela mesma pessoa e para esta forma.
  IF NEW.forma <> 'dinheiro' AND NEW.comprovante IS NULL THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega_comprovante: na maquininha, o número do comprovante' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT ((r.forma = 'dinheiro' AND NEW.forma = 'dinheiro') OR (r.forma = 'cartao' AND NEW.forma IN ('debito', 'credito')) OR (r.forma = 'pix' AND NEW.forma = 'pix'))
     AND NOT EXISTS (SELECT 1 FROM entrega_recebimento_forma_diferente d WHERE d.entrega_id = NEW.entrega_id AND d.forma_caixa = NEW.forma AND d.por = NEW.por) THEN
    RAISE EXCEPTION 'pedido_pagamento_na_entrega_forma: forma diferente da que o motoboy registrou, sem justificativa' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_pagamento_na_entrega BEFORE INSERT ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION pedido_pagamento_na_entrega();

-- A conta do pedido para pagar na entrega só fica quitada pelo Pago do caixa do valor inteiro, pela mesma pessoa.
CREATE FUNCTION pedido_conta_quitada_na_entrega() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.tipo = 'quitada'
     AND EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.pedido_id = NEW.pedido_id)
     AND NOT EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id AND p.entrega_id IS NOT NULL AND p.por = NEW.por
                       AND p.valor_centavos = NEW.total_centavos AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RAISE EXCEPTION 'pedido_conta_quitada_na_entrega: o Pago do pedido para pagar na entrega é do caixa, pelo valor que o motoboy trouxe' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_conta_quitada_na_entrega BEFORE INSERT ON pedido_conta_evento FOR EACH ROW EXECUTE FUNCTION pedido_conta_quitada_na_entrega();

-- ---------------------------------------------------------------- 5. o dinheiro que não veio

-- O caixa registra que o que o motoboy trouxe não bate (faltou dinheiro, comprovante que não aparece), com justificativa de ao
-- menos 10 letras de verdade (a mesma conta da 0105). Uma por recebimento; nunca por quem entregou. Não marca Pago nem apaga
-- nada: o pedido continua esperando o Pago, e o caixa ainda pode receber depois.
CREATE TABLE entrega_recebimento_falta (
  entrega_id    integer PRIMARY KEY REFERENCES entrega_recebimento (entrega_id),
  justificativa text NOT NULL CONSTRAINT entrega_recebimento_falta_justificativa CHECK (
    char_length(justificativa) <= 300 AND justificativa !~ '[[:cntrl:]]' AND justificativa = btrim(justificativa)
    AND char_length(regexp_replace(justificativa, '[[:space:][:punct:][:digit:]\u00a0\u00ad\u115f\u1160\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufeff\uffa0]', '', 'g')) >= 10),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION entrega_recebimento_falta_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM entrega_recebimento r JOIN entrega e ON e.id = r.entrega_id JOIN entrega_saida s ON s.id = e.saida_id
             WHERE r.entrega_id = NEW.entrega_id AND (r.por = NEW.por OR s.motoboy_id = NEW.por)) THEN
    RAISE EXCEPTION 'entrega_recebimento_falta_nao_a_propria: quem entregou não registra a falta do próprio dinheiro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_recebimento_falta_confere BEFORE INSERT ON entrega_recebimento_falta FOR EACH ROW EXECUTE FUNCTION entrega_recebimento_falta_confere();
CREATE TRIGGER entrega_recebimento_falta_imutavel BEFORE UPDATE OR DELETE ON entrega_recebimento_falta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_recebimento_falta_sem_truncate BEFORE TRUNCATE ON entrega_recebimento_falta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- 5b. revisão do PR 414

-- M1 (H73): o caixa marca Pago numa forma diferente da que o motoboy registrou (o cliente mudou na porta, o motoboy errou): só com
-- a justificativa (as mesmas 10 letras da falta), gravada antes do Pago, por quem marca, para aquela forma; a gerência e o
-- financeiro são avisados (o domínio). Uma por recebimento; nunca por quem entregou.
CREATE TABLE entrega_recebimento_forma_diferente (
  entrega_id    integer PRIMARY KEY REFERENCES entrega_recebimento (entrega_id),
  forma_caixa   text NOT NULL CONSTRAINT entrega_recebimento_forma_diferente_forma CHECK (forma_caixa IN ('dinheiro', 'pix', 'debito', 'credito')),
  justificativa text NOT NULL CONSTRAINT entrega_recebimento_forma_diferente_justificativa CHECK (
    char_length(justificativa) <= 300 AND justificativa !~ '[[:cntrl:]]' AND justificativa = btrim(justificativa)
    AND char_length(regexp_replace(justificativa, '[[:space:][:punct:][:digit:]\u00a0\u00ad\u115f\u1160\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufeff\uffa0]', '', 'g')) >= 10),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION entrega_recebimento_forma_diferente_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  SELECT x.forma, x.por, s.motoboy_id INTO r FROM entrega_recebimento x JOIN entrega e ON e.id = x.entrega_id JOIN entrega_saida s ON s.id = e.saida_id
    WHERE x.entrega_id = NEW.entrega_id;
  IF NEW.por = r.por OR NEW.por = r.motoboy_id THEN
    RAISE EXCEPTION 'entrega_recebimento_forma_diferente_nao_a_propria: quem entregou não justifica o próprio dinheiro' USING ERRCODE = 'check_violation';
  END IF;
  IF (r.forma = 'dinheiro' AND NEW.forma_caixa = 'dinheiro') OR (r.forma = 'cartao' AND NEW.forma_caixa IN ('debito', 'credito')) OR (r.forma = 'pix' AND NEW.forma_caixa = 'pix') THEN
    RAISE EXCEPTION 'entrega_recebimento_forma_diferente_igual: a forma é a que o motoboy registrou' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_recebimento_forma_diferente_confere BEFORE INSERT ON entrega_recebimento_forma_diferente FOR EACH ROW EXECUTE FUNCTION entrega_recebimento_forma_diferente_confere();
CREATE TRIGGER entrega_recebimento_forma_diferente_imutavel BEFORE UPDATE OR DELETE ON entrega_recebimento_forma_diferente FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_recebimento_forma_diferente_sem_truncate BEFORE TRUNCATE ON entrega_recebimento_forma_diferente FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- BAIXO 2 (H76): a prestação não fecha com dinheiro de cliente sem Pago nem falta, também no banco: a entrega entregue de um
-- pedido para pagar na entrega só entra numa prestação com o Pago do caixa (sem estorno) ou a falta registrada.
CREATE FUNCTION entrega_prestacao_item_com_dinheiro() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.resultado = 'entregue' AND EXISTS (SELECT 1 FROM entrega_recebimento r WHERE r.entrega_id = NEW.entrega_id)
     AND NOT EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.entrega_id = NEW.entrega_id
                       AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno x WHERE x.pagamento_id = g.id))
     AND NOT EXISTS (SELECT 1 FROM entrega_recebimento_falta f WHERE f.entrega_id = NEW.entrega_id) THEN
    RAISE EXCEPTION 'entrega_prestacao_item_sem_receber: o dinheiro do cliente desta entrega não foi recebido nem teve a falta registrada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_item_com_dinheiro BEFORE INSERT ON entrega_prestacao_item FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_item_com_dinheiro();

-- BAIXO 1 (H75): o pedido para pagar na entrega grava 0 pontos do Clube (o ganho de hoje é só no pagamento online; H71). A
-- conferência da 0094 passa a aceitar 0 pontos sem versão; no fim da transação (o adiado), o 0 com pontos esperados só vale se o
-- pedido for para pagar na entrega. O resto é o da 0094.
CREATE OR REPLACE FUNCTION loja_pedido_confere_pontos_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  esperado integer := 0;
  versao integer := NULL;
BEGIN
  IF NEW.conta_id IS NOT NULL AND clube_membro_ativo(NEW.conta_id) IS NOT NULL THEN
    SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
    IF v.id IS NOT NULL AND v.ligado AND v.pontos_por_real > 0 AND v.pontos_validade_meses IS NOT NULL THEN
      esperado := (greatest(NEW.total_centavos - NEW.fatura_centavos - NEW.taxa_entrega_centavos, 0) / 100) * v.pontos_por_real;
      IF esperado > 0 THEN
        versao := v.id;
      END IF;
    END IF;
  END IF;
  IF TG_WHEN = 'AFTER' THEN
    IF NEW.clube_pontos = 0 AND esperado > 0 AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = NEW.id) THEN
      RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF (NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao)
     AND NOT (NEW.clube_pontos = 0 AND NEW.clube_pontos_versao_id IS NULL) THEN
    RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER loja_pedido_pontos_zero_so_na_entrega AFTER INSERT ON loja_pedido DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.clube_pontos = 0) EXECUTE FUNCTION loja_pedido_confere_pontos_clube();

-- ---------------------------------------------------------------- 6. papéis

-- Nenhuma função nova para PUBLIC (decisão 0053); as que a loja alcança (gatilhos) têm o caminho de busca fixo.
REVOKE ALL ON FUNCTION loja_online_config_na_entrega_socio(), loja_pedido_na_entrega_confere(), loja_pagamento_nao_na_entrega(),
  entrega_recebimento_confere(), entrega_entregue_com_recebimento(), pedido_pagamento_na_entrega(), pedido_conta_quitada_na_entrega(),
  entrega_recebimento_falta_confere(), loja_na_entrega_incidente(integer), loja_na_entrega_suspensa(integer, text),
  loja_na_entrega_liberacao_confere(), entrega_recebimento_forma_diferente_confere(), entrega_prestacao_item_com_dinheiro(),
  pedido_fim_na_entrega_quem_pediu() FROM PUBLIC;
-- A mesma regra fica em papeis-regras.ts (aplicada a cada implantação): a loja grava o pedido para pagar na entrega (no
-- "Pagar"); a gestão só lê o pedido e grava (só inserção) o recebimento e a falta; o worker não tem nada das tabelas novas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON loja_pedido_na_entrega, entrega_recebimento, entrega_recebimento_falta, entrega_recebimento_forma_diferente,
      loja_na_entrega_liberacao, loja_na_entrega_cancelamento FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE INSERT, UPDATE ON loja_pedido_na_entrega FROM erp_app;
    REVOKE UPDATE ON entrega_recebimento, entrega_recebimento_falta, entrega_recebimento_forma_diferente, loja_na_entrega_liberacao,
      loja_na_entrega_cancelamento FROM erp_app;
  END IF;
END $$;
