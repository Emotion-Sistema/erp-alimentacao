-- Volta da 0112 (Clube, parte 5e: o Clube no QR da mesa). Recusada se já houver celular da mesa ligado a uma conta do Clube:
-- a volta apagaria o dono e o desconto dos itens (RC-17) e mudaria a conta e os pontos dessas comandas.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM mesa_sessao_clube) OR EXISTS (SELECT 1 FROM pedido_item_clube) THEN
    RAISE EXCEPTION 'Volta da 0112 recusada: há celular da mesa ligado ao Clube E-MOTION (o desconto e os pontos dessas comandas dependem dele).';
  END IF;
END $$;

-- As funções de antes, letra por letra (0111: identificar e os pontos; 0106: o resto).
CREATE OR REPLACE FUNCTION clube_comanda_identificar(p_pedido integer, p_resumo text, p_por integer) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  n integer;
  v_fuso text;
  v_pontos boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Identificar na comanda sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT clube_comanda_aberta(p_pedido) THEN
    RETURN 'fechada';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_comanda_ativa(p_pedido)) THEN
    RETURN 'ja_identificada';
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 'clube_desligado';
  END IF;
  SELECT count(*) INTO n FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id);
  IF n <> 1 THEN
    RETURN 'codigo_invalido';
  END IF;
  SELECT c.id, c.conta_id INTO k FROM clube_codigo_comanda c
  WHERE c.resumo = p_resumo AND c.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM pedido_clube x WHERE x.codigo_id = c.id)
  FOR UPDATE;
  IF clube_membro_ativo(k.conta_id) IS NULL THEN
    RETURN 'codigo_invalido';
  END IF;
  -- H109 (revisão do PR 408, M4): quem da equipe é ligado à conta (mesmo que o vínculo já tenha terminado) não identifica a
  -- conta dele.
  IF EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = k.conta_id AND f.usuario_id = p_por) THEN
    RETURN 'proprio_funcionario';
  END IF;
  -- H109 (responsável, 25/12/2026: "somente duas comandas ganha pontos"): no dia (no fuso da unidade, pela hora do banco),
  -- só 2 comandas da conta ganham pontos, uma conta de cada vez (a trava da conta). Contam as identificações com pontos que
  -- não foram tiradas da comanda (o engano do atendente não gasta a vez do cliente, H151).
  PERFORM pg_advisory_xact_lock(hashtext('clube_comanda_conta'), k.conta_id);
  SELECT coalesce(u.fuso_horario, 'America/Sao_Paulo') INTO v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = p_pedido;
  v_pontos := (SELECT count(*) FROM pedido_clube x
               WHERE x.conta_id = k.conta_id AND x.ganha_pontos
                 AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim f WHERE f.pedido_clube_id = x.id)
                 AND x.em >= date_trunc('day', clock_timestamp() AT TIME ZONE v_fuso) AT TIME ZONE v_fuso) < 2;
  INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, ganha_pontos) VALUES (p_pedido, k.conta_id, k.id, p_por, v_pontos);
  IF v_pontos THEN
    RETURN 'identificado';
  END IF;
  RETURN 'identificado_sem_pontos:' || k.conta_id;
EXCEPTION WHEN unique_violation THEN
  -- O mesmo código usado ao mesmo tempo em outra comanda: só uma fica com ele.
  RETURN 'codigo_invalido';
END $$;

CREATE OR REPLACE FUNCTION clube_pontos_da_comanda(p_evento integer) RETURNS TABLE (conta_id integer, pontos integer, versao_id integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  pc record;
  v record;
  base integer;
  fatura integer;
  n integer;
BEGIN
  SELECT x.id, x.pedido_id, x.tipo, x.total_centavos, p.servico_porcento, p.canal INTO e
    FROM pedido_conta_evento x JOIN pedido p ON p.id = x.pedido_id WHERE x.id = p_evento;
  IF e.id IS NULL OR e.tipo <> 'quitada' OR e.canal <> 'loja' THEN
    RETURN;
  END IF;
  SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(e.pedido_id) a;
  IF pc.id IS NULL OR clube_membro_ativo(pc.conta_id) IS NULL THEN
    RETURN;
  END IF;
  IF NOT (SELECT c.ganha_pontos FROM pedido_clube c WHERE c.id = pc.id) THEN
    RETURN;
  END IF;
  SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF v.id IS NULL OR NOT v.ligado OR v.pontos_por_real <= 0 OR v.pontos_validade_meses IS NULL THEN
    RETURN;
  END IF;
  base := caixa_base_sem_servico(e.total_centavos, e.servico_porcento);
  SELECT coalesce(sum(g.valor_centavos), 0) INTO fatura FROM pedido_pagamento g
  WHERE g.pedido_id = e.pedido_id AND g.forma = 'fatura_empresa' AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno s WHERE s.pagamento_id = g.id);
  n := (greatest(coalesce(base, 0) - fatura, 0) / 100) * v.pontos_por_real;
  IF n > 0 THEN
    conta_id := pc.conta_id;
    pontos := n;
    versao_id := v.id;
    RETURN NEXT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pedido_conta_evento_pontos_do_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  g record;
  tira integer;
  autor integer := coalesce(NEW.por, (SELECT t.id FROM loja_autor_tecnico() t));
BEGIN
  IF NEW.tipo = 'quitada' THEN
    SELECT x.* INTO r FROM clube_pontos_da_comanda(NEW.id) x;
    IF r.conta_id IS NULL THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || r.conta_id));
    IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = r.conta_id) THEN
      RETURN NULL;
    END IF;
    BEGIN
      INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
      VALUES (r.conta_id, 'ganho', r.pontos, NEW.id, r.versao_id, 'infinity', autor)
      ON CONFLICT (conta_evento_id) WHERE tipo = 'ganho' DO NOTHING;
    EXCEPTION WHEN check_violation THEN
      RAISE WARNING 'Pontos do Clube da comanda não entraram (pedido %).', NEW.pedido_id;
    END;
  ELSIF NEW.tipo = 'reaberta' THEN
    SELECT x.id, x.conta_id, x.pontos INTO g FROM clube_ponto_movimento x WHERE x.id = clube_ganho_da_comanda(NEW.pedido_id);
    IF g.id IS NULL THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || g.conta_id));
    IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = g.conta_id) THEN
      RETURN NULL;
    END IF;
    tira := g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0);
    IF tira > 0 THEN
      INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, lote_id, por)
      VALUES (g.conta_id, 'estorno', -tira, NEW.id, g.id, autor)
      ON CONFLICT (lote_id) WHERE tipo = 'estorno' DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere_comanda(m clube_ponto_movimento) RETURNS clube_ponto_movimento
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  e record;
  r record;
  g record;
  ri record;
  rs record;
  pc record;
  v integer;
  esperado integer;
BEGIN
  IF m.loja_pedido_id IS NOT NULL THEN
    RAISE EXCEPTION 'Movimento do Clube da comanda com pedido online: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF m.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO r FROM clube_pontos_da_comanda(m.conta_evento_id) x;
    IF e.id IS NULL OR e.tipo <> 'quitada' OR e.id <> (SELECT max(x.id) FROM pedido_conta_evento x WHERE x.pedido_id = e.pedido_id)
       OR r.conta_id IS DISTINCT FROM m.conta_id OR r.pontos IS DISTINCT FROM m.pontos OR r.versao_id IS DISTINCT FROM m.versao_id
       OR clube_ganho_da_comanda(e.pedido_id) IS NOT NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com a conta paga da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = m.versao_id;
    m.expira_em := m.em + make_interval(months => v);
  ELSIF m.tipo = 'estorno' THEN
    SELECT x.id, x.pedido_id, x.tipo INTO e FROM pedido_conta_evento x WHERE x.id = m.conta_evento_id;
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = m.lote_id AND x.conta_id = m.conta_id AND x.tipo = 'ganho';
    IF e.id IS NULL OR e.tipo <> 'reaberta' OR g.id IS NULL OR g.id IS DISTINCT FROM clube_ganho_da_comanda(e.pedido_id) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem a conta reaberta da comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF m.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF m.tipo = 'resgate' THEN
    -- A troca na comanda: o item de prêmio desta comanda, do membro identificado (ativo), o Clube ligado, nada vencido por
    -- gravar e o saldo (positivo) que cobre a troca. Duas trocas da mesma conta passam uma de cada vez (a trava da conta).
    SELECT x.pedido_id, x.pontos INTO ri FROM clube_resgate_item x WHERE x.pedido_item_id = m.pedido_item_id;
    SELECT a.id, a.conta_id INTO pc FROM clube_comanda_ativa(ri.pedido_id) a;
    IF ri.pedido_id IS NULL OR pc.conta_id IS DISTINCT FROM m.conta_id OR m.pontos <> -ri.pontos
       OR clube_membro_ativo(m.conta_id) IS NULL
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
       OR (clube_pontos_algum_vencido(m.conta_id)
           AND EXISTS (SELECT 1 FROM clube_pontos_lotes(m.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0))
       OR clube_pontos_saldo(m.conta_id) < ri.pontos THEN
      RAISE EXCEPTION 'Troca de pontos do Clube que não confere com o saldo ou a comanda: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF m.tipo = 'resgate_desfeito' THEN
    -- A troca desfeita na comanda: o prêmio que nunca foi para a cozinha e foi tirado (ou a comanda desistida). Depois da
    -- cozinha, os pontos não voltam (H17).
    SELECT x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.pedido_item_id = m.pedido_item_id AND x.tipo = 'resgate';
    SELECT it.removido_em, ro.estado, ro.pedido_id INTO g FROM pedido_item it JOIN pedido_rodada ro ON ro.id = it.rodada_id WHERE it.id = m.pedido_item_id;
    IF rs.conta_id IS NULL OR rs.conta_id <> m.conta_id OR m.pontos <> -rs.pontos OR g.estado = 'enviada'
       OR (g.removido_em IS NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = g.pedido_id)) THEN
      RAISE EXCEPTION 'Troca desfeita de pontos do Clube sem o prêmio tirado antes da cozinha: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    RAISE EXCEPTION 'Movimento do Clube da comanda que não existe: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN m;
END $$;

CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
  -- 0106 (parte 5b): a troca na comanda (mesa ou balcão), lançada pelo atendente: a comanda aberta e identificada, o item na
  -- rodada que ainda não foi para a cozinha, no preço da loja, até 3 prêmios valendo, sem outro desconto na conta (H100).
  IF i.canal = 'loja' THEN
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR (SELECT r.estado FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = i.id) = 'enviada'
       OR NOT EXISTS (SELECT 1 FROM clube_comanda_ativa(NEW.pedido_id)) OR NOT clube_comanda_aberta(NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id)
       OR clube_premios_da_comanda(NEW.pedido_id) >= 3
       OR coalesce((SELECT d.tipo FROM pedido_desconto d WHERE d.pedido_id = NEW.pedido_id ORDER BY d.id DESC LIMIT 1), 'nenhum') <> 'nenhum' THEN
      RAISE EXCEPTION 'Prêmio do Clube na comanda que não confere com o prêmio, a comanda ou o cardápio: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.canal <> 'delivery' OR i.removido_em IS NOT NULL OR i.quantidade <> 1
     OR i.escolha IS DISTINCT FROM '{}'::jsonb
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id)
     OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
     OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
     OR NEW.valor_centavos IS DISTINCT FROM i.total_centavos OR NOT loja_item_no_preco_do_cardapio(i.id)
     OR (SELECT count(*) FROM clube_resgate_item x WHERE x.pedido_id = NEW.pedido_id) >= 3 THEN
    RAISE EXCEPTION 'Item de prêmio do Clube que não confere com o prêmio e o cardápio: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION clube_comanda_para_outra(p_pedido integer, p_item integer, p_por integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Marcar o item sem uma pessoa ativa da equipe.' USING ERRCODE = 'check_violation';
  END IF;
  -- A trava do pedido primeiro (a mesma ordem das outras funções da comanda: o pedido, depois a conta).
  PERFORM 1 FROM pedido p WHERE p.id = p_pedido FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM clube_comanda_ativa(p_pedido))
     OR NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = p_item AND r.pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'Item não encontrado nesta comanda do Clube.' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (p_item, 'outra') ON CONFLICT (pedido_item_id) DO NOTHING;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION producao_alertas_de_alergia(p_itens bigint[]) RETURNS TABLE (ticket_item_id bigint, nomes text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ti.id,
    (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
       FROM unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo),
    a.outra
  FROM producao_ticket_item ti
  JOIN producao_ticket t ON t.id = ti.ticket_id
  JOIN pedido_rodada r ON r.id = t.rodada_id
  JOIN LATERAL (SELECT coalesce((SELECT x.conta_id FROM loja_pedido x WHERE x.pedido_id = r.pedido_id),
                                 (SELECT c.conta_id FROM clube_comanda_ativa(r.pedido_id) c)) AS conta_id) lp ON true
  JOIN clube_membro_alergia a ON a.conta_id = lp.conta_id
  WHERE ti.id = ANY (p_itens[1:2000])
    AND t.criado_em > clock_timestamp() - interval '12 hours'
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
    AND clube_membro_ativo(lp.conta_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_item_para_quem q WHERE q.pedido_item_id = ti.pedido_item_id AND q.para = 'outra')
$$;

CREATE OR REPLACE FUNCTION clube_membro_alergia_limpa_para_quem() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  -- 0106: os pedidos online da conta e as comandas em que ela foi identificada.
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id
    AND (EXISTS (SELECT 1 FROM loja_pedido lp WHERE lp.pedido_id = r.pedido_id AND lp.conta_id = OLD.conta_id)
         OR EXISTS (SELECT 1 FROM pedido_clube pc WHERE pc.pedido_id = r.pedido_id AND pc.conta_id = OLD.conta_id));
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('alergias_saiu', n);
  END IF;
  RETURN NULL;
END $$;

-- As chaves de antes (uma por marca da conta).
DROP INDEX clube_ponto_um_ganho_da_comanda;
DROP INDEX clube_ponto_um_estorno_da_comanda;
CREATE UNIQUE INDEX clube_ponto_um_ganho_da_comanda ON clube_ponto_movimento (conta_evento_id) WHERE tipo = 'ganho';
CREATE UNIQUE INDEX clube_ponto_um_estorno_da_comanda ON clube_ponto_movimento (conta_evento_id) WHERE tipo = 'estorno';

DROP TRIGGER pedido_rodada_clube_da_mesa ON pedido_rodada;
DROP FUNCTION pedido_rodada_clube_da_mesa();
DROP FUNCTION clube_mesa_trocar(text, integer, integer);
DROP FUNCTION clube_mesa_membros(integer);
DROP FUNCTION clube_mesa_descontos(integer);
DROP FUNCTION clube_mesa_descontos_por_conta(integer);
DROP FUNCTION clube_mesa_da_sessao(text);
DROP FUNCTION clube_mesa_ligar(text, text);
DROP FUNCTION clube_comanda_ganha_pontos_hoje(integer, integer);
DROP FUNCTION clube_ganho_da_comanda_da_conta(integer, integer);
DROP FUNCTION clube_premios_do_dono(integer, integer);
DROP FUNCTION clube_dono_do_item(integer);
DROP FUNCTION clube_mesa_sessao(text);
DROP TABLE pedido_item_clube;
DROP FUNCTION pedido_item_clube_so_pelo_envio();
DROP TABLE mesa_sessao_clube;
