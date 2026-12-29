-- Boas-vindas do Clube no Pago do caixa do pagar na entrega (decidido pelo responsável em 29/12/2026; decisão 0072, H54 e
-- H59; decisão 0073, seção 2j): o pedido para pagar na entrega de um membro, pago no caixa (o caixa recebe do motoboy), dá o
-- presente de boas-vindas como o pedido pago online, com a mesma regra:
--   - uma vez por conta (só um presente de boas-vindas de pé; o do pedido cancelado sai por estorno e volta a valer, H59);
--   - no "primeiro pedido": o primeiro enviado à cozinha desde a entrada no Clube, sem contar os cancelados e o do totem em
--     serviço (hipótese do coordenador, 29/12/2026, registrada na 0072). "Primeiro" passa a ser escrito como "nenhum outro
--     enviado ANTES deste" (`clube_boas_vindas_outro_antes`), nos dois caminhos: no online é o mesmo de antes (a cobrança paga
--     envia o pedido na hora); no pagar na entrega, o pedido foi enviado no "Pagar" e o Pago vem depois, e um pedido feito
--     no meio tempo não lhe tira o presente (é ele que não é o primeiro);
--   - sem retroativo: quem já teve o pedido para pagar na entrega pago antes desta migração não ganha depois (hipótese do
--     coordenador, 29/12/2026; a chave do pagar na entrega nasce desligada em produção);
--   - um presente que não confere nunca derruba o Pago (como no online: o aviso fica no registro do banco).
-- O presente sai junto no cancelamento gravado, pelo gatilho de sempre (`loja_pedido_cancelamento_tira_pontos`).
-- Reversível: a volta devolve as funções da 0141 e da 0190 e tira as duas novas (os presentes gravados ficam no extrato).

-- O gatilho novo é em pedido_conta_evento (tabela da venda): desiste em 5 s em vez de fazer fila.
SET LOCAL lock_timeout = '5s';

-- 1. Há outro pedido da conta enviado à cozinha antes deste (desde `p_desde`, a entrada no Clube; sem os cancelados e os do
--    totem em serviço)? "Antes" pela hora do primeiro envio de cada pedido; na mesma hora, pelo número do pedido.
CREATE FUNCTION clube_boas_vindas_outro_antes(p_conta integer, p_loja_pedido integer, p_desde timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM loja_pedido x
    CROSS JOIN LATERAL (SELECT min(y.enviada_em) AS em FROM pedido_rodada y WHERE y.pedido_id = x.pedido_id AND y.estado = 'enviada') xe
    CROSS JOIN LATERAL (SELECT min(y.enviada_em) AS em FROM loja_pedido o JOIN pedido_rodada y ON y.pedido_id = o.pedido_id AND y.estado = 'enviada'
                        WHERE o.id = p_loja_pedido) oe
    WHERE x.conta_id = p_conta AND x.id <> p_loja_pedido AND x.criado_em >= p_desde AND NOT x.totem_em_servico
      AND xe.em IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)
      AND (oe.em IS NULL OR xe.em < oe.em OR (xe.em = oe.em AND x.id < p_loja_pedido)))
$$;
REVOKE ALL ON FUNCTION clube_boas_vindas_outro_antes(integer, integer, timestamptz) FROM PUBLIC;

-- 2. As boas-vindas no Pago do caixa do pagar na entrega: a regra do online (loja_pagamento_presente_boas_vindas), com o Pago
--    do caixa de pé no lugar da cobrança paga; o autor é o caixa que marcou Pago (RC-17).
CREATE FUNCTION pedido_conta_evento_boas_vindas_na_entrega() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
  autor integer;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o
    FROM loja_pedido x JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = x.id WHERE x.pedido_id = NEW.pedido_id;
  IF o.id IS NULL OR o.conta_id IS NULL OR o.totem_em_servico THEN
    RETURN NULL;
  END IF;
  SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = 'boas_vindas';
  IF cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  autor := loja_na_entrega_pago_do_caixa(o.id);
  IF autor IS NULL OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || o.conta_id));
  SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(o.conta_id);
  IF mb.id IS NULL OR o.criado_em < mb.entrou_em
     OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = o.conta_id)
     OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.conta_id = o.conta_id AND x.tipo = 'presente' AND x.presente = 'boas_vindas'
                AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = x.id AND e.tipo = 'estorno'))
     OR clube_boas_vindas_outro_antes(o.conta_id, o.id, mb.entrou_em) THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
    VALUES (o.conta_id, 'presente', cfg.valor, o.id, 'infinity', 'boas_vindas', 'pedido:' || o.id, autor)
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de boas-vindas do Clube não entrou (pedido para pagar na entrega %).', o.id;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_conta_evento_boas_vindas_na_entrega() FROM PUBLIC;
CREATE TRIGGER pedido_conta_evento_boas_vindas_na_entrega AFTER INSERT ON pedido_conta_evento
  FOR EACH ROW WHEN (NEW.tipo = 'quitada') EXECUTE FUNCTION pedido_conta_evento_boas_vindas_na_entrega();

-- 3. As boas-vindas do online: a da 0141, com o "primeiro enviado" pela função comum.
CREATE OR REPLACE FUNCTION loja_pagamento_presente_boas_vindas() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
  -- 0141 (revisão do PR 538, M1): o pedido do totem feito em serviço não dá o presente de boas-vindas.
  IF o.conta_id IS NULL OR o.totem_em_servico THEN
    RETURN NULL;
  END IF;
  SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = 'boas_vindas';
  IF cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                 WHERE lp.id = NEW.id AND lp.estado = 'pago')
     OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || o.conta_id));
  SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(o.conta_id);
  IF mb.id IS NULL OR o.criado_em < mb.entrou_em
     OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = o.conta_id)
     OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
     OR EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.conta_id = o.conta_id AND x.tipo = 'presente' AND x.presente = 'boas_vindas'
                AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = x.id AND e.tipo = 'estorno'))
     -- 0201: outro pedido enviado à cozinha ANTES deste (o "primeiro enviado"; a mesma regra do Pago do caixa).
     OR clube_boas_vindas_outro_antes(o.conta_id, o.id, mb.entrou_em) THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
    VALUES (o.conta_id, 'presente', cfg.valor, o.id, 'infinity', 'boas_vindas', 'pedido:' || o.id, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de boas-vindas do Clube não entrou (pedido online %).', o.id;
  END;
  RETURN NULL;
END $$;


-- 4. A conferência do extrato: a da 0190, com as boas-vindas também pelo Pago do caixa e o "primeiro enviado" pela função comum.
CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  g record;
  v integer;
  esperado integer;
  cfg record;
  mb record;
  rs record;
  ini date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || NEW.conta_id));
  IF NEW.tipo <> 'conta_apagada' AND EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Pontos do Clube em conta apagada: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  -- 0106 (parte 5b): os movimentos da comanda (mesa e balcão) têm a conferência própria.
  IF NEW.conta_evento_id IS NOT NULL OR NEW.pedido_item_id IS NOT NULL THEN
    RETURN clube_ponto_movimento_confere_comanda(NEW);
  END IF;
  IF NEW.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.clube_pontos <> NEW.pontos OR o.clube_pontos_versao_id IS DISTINCT FROM NEW.versao_id
       -- 0190: pago online (a cobrança "pago" com o Pago dela) OU, no pagar na entrega, o Pago do caixa de pé, por quem o marcou.
       OR NOT (EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                       WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
               OR (NEW.por IS NOT NULL AND loja_na_entrega_pago_do_caixa(o.id) IS NOT DISTINCT FROM NEW.por))
       OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
       OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id) THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com o pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = NEW.versao_id;
    IF v IS NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube sem validade nas regras: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.expira_em := NEW.em + make_interval(months => v);
  ELSIF NEW.tipo = 'estorno' THEN
    -- O lote de um pedido: o ganho dele ou o presente de boas-vindas que ele deu (H59: sai junto com o pedido).
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.conta_id = NEW.conta_id
      AND (x.tipo = 'ganho' OR (x.tipo = 'presente' AND x.presente = 'boas_vindas'));
    IF g.id IS NULL OR g.loja_pedido_id IS DISTINCT FROM NEW.loja_pedido_id
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = g.loja_pedido_id AND c.por = NEW.por) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem o pedido cancelado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF NEW.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'vencimento' THEN
    SELECT l.restante, l.expira_em INTO g FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.lote_id = NEW.lote_id;
    IF g.expira_em IS NULL OR g.expira_em > clock_timestamp() OR NEW.pontos <> -g.restante THEN
      RAISE EXCEPTION 'Vencimento de pontos do Clube que não confere com o lote: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'conta_apagada' THEN
    IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id)
       OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = NEW.conta_id)
       OR NEW.pontos <> -clube_pontos_saldo(NEW.conta_id) THEN
      RAISE EXCEPTION 'Zerar os pontos do Clube só com a conta apagada e pelo saldo: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'resgate' THEN
    -- A troca: o pedido online desta conta com o prêmio, o membro ativo, o Clube ligado, nada vencido por gravar e o saldo
    -- (positivo) que cobre a troca inteira. Duas trocas da mesma conta passam uma de cada vez (a trava da conta).
    SELECT x.id, x.conta_id, x.resgate_pontos INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.resgate_pontos <= 0 OR NEW.pontos <> -o.resgate_pontos
       OR clube_membro_ativo(NEW.conta_id) IS NULL
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
       OR (clube_pontos_algum_vencido(NEW.conta_id)
           AND EXISTS (SELECT 1 FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0))
       OR clube_pontos_saldo(NEW.conta_id) < o.resgate_pontos THEN
      RAISE EXCEPTION 'Troca de pontos do Clube que não confere com o saldo ou o pedido: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'resgate_desfeito' THEN
    -- A troca desfeita: a troca deste pedido, o mesmo número, e o pedido que não foi feito (a cobrança vencida, que falhou,
    -- incerta ou a devolver, sem nada enviado para a cozinha). Pedido feito e depois devolvido: nunca (H17).
    SELECT x.id, x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.loja_pedido_id = NEW.loja_pedido_id AND x.tipo = 'resgate';
    IF rs.id IS NULL OR rs.conta_id <> NEW.conta_id OR NEW.pontos <> -rs.pontos
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = NEW.loja_pedido_id AND lp.estado IN ('expirado', 'falhou', 'incerto', 'estorno_pendente'))
       OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id WHERE x.id = NEW.loja_pedido_id AND y.estado = 'enviada') THEN
      RAISE EXCEPTION 'Troca desfeita de pontos do Clube sem o pedido que não foi feito: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    -- O presente: o membro ativo, o Clube ligado, o presente ligado em pontos com este número, a validade dele em dias e a
    -- referência certa de cada tipo.
    SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = NEW.presente;
    SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(NEW.conta_id);
    IF mb.id IS NULL OR cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS DISTINCT FROM NEW.pontos
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
      RAISE EXCEPTION 'Presente de pontos do Clube que não confere com o presente ligado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.presente = 'boas_vindas' THEN
      -- No primeiro pedido online pago da conta desde que entrou no Clube (0201: também o pagar na entrega, no Pago do caixa) (sem contar os cancelados ou devolvidos), e sem
      -- outro presente de boas-vindas de pé na conta (H59: o do pedido cancelado saiu por estorno e volta a valer).
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      -- 0141 (revisão do PR 538, M1): o pedido do totem feito em serviço não dá o presente nem conta como o primeiro pedido.
      IF o.id IS NULL OR NEW.presente_ref <> 'pedido:' || o.id OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em OR o.totem_em_servico
         -- 0201: pago online (a cobrança "pago" com o Pago dela) OU, no pagar na entrega, o Pago do caixa de pé.
         OR NOT (EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                         WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
                 OR loja_na_entrega_pago_do_caixa(o.id) IS NOT NULL)
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id)
         OR EXISTS (SELECT 1 FROM clube_ponto_movimento b WHERE b.conta_id = NEW.conta_id AND b.tipo = 'presente' AND b.presente = 'boas_vindas'
                    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = b.id AND e.tipo = 'estorno'))
         -- 0201: outro pedido enviado à cozinha ANTES deste (o "primeiro enviado").
         OR clube_boas_vindas_outro_antes(NEW.conta_id, o.id, mb.entrou_em) THEN
        RAISE EXCEPTION 'Presente de boas-vindas do Clube fora do primeiro pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.presente = 'aniversario' THEN
      -- H55 (responsável, 23/12/2026): na semana do aniversário, do dia do aniversário até 6 dias depois, pelo relógio da
      -- loja; uma vez por ano, e o ano é o do dia do aniversário (a semana que vira o ano conta no ano em que começou).
      SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = NEW.conta_id;
      IF NEW.loja_pedido_id IS NOT NULL OR ini IS NULL OR NEW.presente_ref IS DISTINCT FROM to_char(ini, 'YYYY') THEN
        RAISE EXCEPTION 'Presente de aniversário do Clube fora da semana do aniversário: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
      -- 0098 (responsável, 24/12/2026): a cortesia de aniversário só entra quando a pessoa pede (clube_cortesia_pedir).
      IF current_setting('erp.clube_cortesia_pedida', true) IS DISTINCT FROM NEW.conta_id::text THEN
        RAISE EXCEPTION 'Cortesia de aniversário do Clube que não foi pedida: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      -- Sentimos sua falta: o último pedido online feito da conta desde que entrou (ou a entrada, sem pedido) há pelo menos
      -- os dias do presente.
      SELECT x.id, x.criado_em INTO o FROM loja_pedido x
      WHERE x.conta_id = NEW.conta_id AND x.criado_em >= mb.entrou_em
        AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = x.pedido_id AND y.estado = 'enviada')
      ORDER BY x.criado_em DESC, x.id DESC LIMIT 1;
      IF NEW.loja_pedido_id IS NOT NULL OR cfg.dias_sem_pedir IS NULL
         OR NEW.presente_ref <> (CASE WHEN o.id IS NULL THEN 'membro:' || mb.id ELSE 'pedido:' || o.id END)
         OR coalesce(o.criado_em, mb.entrou_em) + make_interval(days => cfg.dias_sem_pedir) > clock_timestamp() THEN
        RAISE EXCEPTION 'Presente "sentimos sua falta" do Clube antes do prazo: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- O de aniversário vence no fim do 6º dia depois do aniversário, no relógio da loja (H55); os outros, pela validade em
    -- dias do presente.
    NEW.expira_em := CASE WHEN NEW.presente = 'aniversario' THEN clube_fim_do_dia_na_loja(ini + 6)
                          ELSE NEW.em + make_interval(days => cfg.validade_dias) END;
  END IF;
  RETURN NEW;
END $$;

