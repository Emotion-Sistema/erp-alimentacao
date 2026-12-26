-- Reverte a 0141 (só em desenvolvimento). Com algum pedido do totem com conta, a reversão é RECUSADA: a regra da 0120 não
-- aceitaria o pedido e apagar a coluna perderia de qual conexão a conta veio (RC-17). Os alertas já dados ficam.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE totem_conexao_id IS NOT NULL OR (ponto_de_venda = 'totem' AND conta_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'A 0141 não volta: há pedido do totem com a conta do app (o histórico não se apaga).';
  END IF;
END $$;

-- O papel do totem deixa de gravar os pontos no pedido (revisão do PR 538, B3); a coluna da conexão sai com ela.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT (clube_pontos, clube_pontos_versao_id, totem_conexao_id) ON loja_pedido FROM erp_totem;
  END IF;
END $$;

-- O presente de boas-vindas: o gatilho do Pago da 0095 e a conferência do movimento da 0106, letra por letra.
CREATE OR REPLACE FUNCTION loja_pagamento_presente_boas_vindas() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
  IF o.conta_id IS NULL THEN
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
     OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                WHERE x.conta_id = o.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em
                  AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)) THEN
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
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                      WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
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
      -- No primeiro pedido online pago da conta desde que entrou no Clube (sem contar os cancelados ou devolvidos), e sem
      -- outro presente de boas-vindas de pé na conta (H59: o do pedido cancelado saiu por estorno e volta a valer).
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      IF o.id IS NULL OR NEW.presente_ref <> 'pedido:' || o.id OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em
         OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                        WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id)
         OR EXISTS (SELECT 1 FROM clube_ponto_movimento b WHERE b.conta_id = NEW.conta_id AND b.tipo = 'presente' AND b.presente = 'boas_vindas'
                    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = b.id AND e.tipo = 'estorno'))
         OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                    WHERE x.conta_id = NEW.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em
                      AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)) THEN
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


-- A condição do aniversário da 0137, letra por letra.
CREATE OR REPLACE FUNCTION clube_conta_tem_pedido_pago(p_conta integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM (
      SELECT o.pedido_id FROM loja_pedido o WHERE o.conta_id = p_conta
      UNION
      SELECT c.pedido_id FROM pedido_clube c WHERE c.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim x WHERE x.pedido_clube_id = c.id)
    ) q
    JOIN pedido_fim f ON f.pedido_id = q.pedido_id AND f.situacao = 'fechado'
    WHERE EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = q.pedido_id AND g.valor_centavos > 0
                    AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
                    AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado IN ('estorno_pendente', 'estornado'))))
$$;

DROP TRIGGER clube_ponto_totem_alerta ON clube_ponto_movimento;
DROP FUNCTION clube_ponto_totem_alerta();
DROP FUNCTION totem_conta_entradas(text, boolean);
DROP TRIGGER loja_pedido_conexao_do_totem ON loja_pedido;
DROP FUNCTION loja_pedido_conexao_do_totem();
DROP FUNCTION totem_conta_conexao_vale(totem_conta_conexao, timestamptz);

-- A regra do pedido do totem da 0120, letra por letra.
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND conta_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND clube_pontos = 0 AND clube_pontos_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;

ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_em_servico_so_no_totem;
ALTER TABLE loja_pedido DROP COLUMN totem_em_servico;
DROP INDEX loja_pedido_conexao_do_totem;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_conexao_so_no_totem;
ALTER TABLE loja_pedido DROP COLUMN totem_conexao_id;

-- A conferência dos pontos da 0110, letra por letra.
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
