-- Volta da 0106 (Clube, parte 5b). Recusada se já houver código do Clube para a comanda, comanda identificada ou movimento de
-- pontos da comanda: a volta apagaria o registro (RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_codigo_comanda) OR EXISTS (SELECT 1 FROM pedido_clube) THEN
    RAISE EXCEPTION 'Volta da 0106 recusada: há código do Clube ou comanda identificada.';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_ponto_movimento WHERE conta_evento_id IS NOT NULL OR pedido_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Volta da 0106 recusada: há pontos do Clube da comanda no extrato.';
  END IF;
END $$;

-- As funções de antes, letra por letra.
CREATE OR REPLACE FUNCTION clube_pontos_lotes(p_conta integer) RETURNS TABLE (lote_id bigint, pontos integer, em timestamptz, expira_em timestamptz, restante integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
-- Custo (revisão 2 do PR 385, item B): quase linear no tamanho do extrato. Os lotes vêm de uma consulta só, com a posição
-- de cada um na ordem de uso (os que vencem primeiro); os que podem pagar uma troca ficam num heap por essa posição (o de
-- cima é sempre o próximo a usar; os mortos, vazios ou vencidos saem quando chegam ao topo); a dívida é uma fila com o
-- total corrido (sem dívida, nada a percorrer); a troca desfeita só olha as partes nascidas depois da troca; o lote do
-- estorno e do vencimento é achado por busca binária. Listas com atribuição por posição (sem copiar a lista a cada parte).
DECLARE
  m record;
  -- os lotes, na ordem em que entraram no extrato: id, pontos, quando, vence, o que tem, se foi estornado, a posição na
  -- ordem de uso, e a primeira parte que pode ser dele
  lid bigint[];
  lpt integer[];
  lem timestamptz[];
  lvc timestamptz[];
  lrs bigint[];
  lmo boolean[];
  pos integer[];
  lp1 integer[];
  npos integer[];
  total integer;
  n integer := 0;
  -- o heap dos lotes que podem pagar (índices dos lotes), pela posição
  h integer[] := '{}';
  hs integer := 0;
  c integer;
  f integer;
  t integer;
  -- as partes das trocas: a troca (o pedido online), o lote que segura, quanto
  ptr bigint[] := '{}';
  plo integer[] := '{}';
  pqt bigint[] := '{}';
  np integer := 0;
  -- cada troca e a primeira parte dela
  tl bigint[] := '{}';
  ti integer[] := '{}';
  nt integer := 0;
  -- a dívida: fila (a troca, quanto), o começo e o total
  dtr bigint[] := '{}';
  dqt bigint[] := '{}';
  nd integer := 0;
  dini integer := 1;
  divida bigint := 0;
  -- os pedidos de lote a atender (a troca, quanto)
  rqt bigint[] := '{}';
  rqq bigint[] := '{}';
  rn integer := 0;
  ri integer;
  i integer;
  k integer;
  lo integer;
  hi integer;
  falta bigint;
  x bigint;
  tira boolean;
  -- o relógio do extrato: o maior "quando" visto até o movimento (o vencido num momento continua vencido depois)
  relogio timestamptz := '-infinity';
BEGIN
  SELECT array_agg(g.id ORDER BY g.id), array_agg(g.pontos ORDER BY g.id), array_agg(g.em ORDER BY g.id), array_agg(g.expira_em ORDER BY g.id),
         array_agg(g.p ORDER BY g.id), array_agg(g.c ORDER BY g.p)
    INTO lid, lpt, lem, lvc, pos, npos
  FROM (SELECT mv.id, mv.pontos, mv.em, mv.expira_em,
          row_number() OVER (ORDER BY mv.expira_em, mv.em, mv.id)::int AS p,
          row_number() OVER (ORDER BY mv.id)::int AS c
        FROM clube_ponto_movimento mv WHERE mv.conta_id = p_conta AND mv.tipo IN ('ganho', 'presente')) g;
  total := coalesce(array_length(lid, 1), 0);
  IF total = 0 THEN
    RETURN;
  END IF;
  lrs := array_fill(0::bigint, ARRAY[total]);
  lmo := array_fill(false, ARRAY[total]);
  lp1 := array_fill(1, ARRAY[total]);
  FOR m IN SELECT g.id, g.tipo, g.pontos, g.lote_id, g.loja_pedido_id, g.em FROM clube_ponto_movimento g
           WHERE g.conta_id = p_conta ORDER BY g.id LOOP
    relogio := greatest(relogio, m.em);
    IF m.tipo IN ('ganho', 'presente') THEN
      n := n + 1;
      lrs[n] := m.pontos;
      lp1[n] := np + 1;
      -- A dívida, na ordem em que nasceu, é coberta primeiro pelo lote novo (H17 "A").
      WHILE divida > 0 AND lrs[n] > 0 AND dini <= nd LOOP
        IF dqt[dini] > 0 THEN
          x := least(dqt[dini], lrs[n]);
          lrs[n] := lrs[n] - x;
          dqt[dini] := dqt[dini] - x;
          divida := divida - x;
          np := np + 1; ptr[np] := dtr[dini]; plo[np] := n; pqt[np] := x;
        END IF;
        IF dqt[dini] <= 0 THEN
          dini := dini + 1;
        END IF;
      END LOOP;
      IF lrs[n] > 0 THEN
        hs := hs + 1; h[hs] := n; c := hs;
        WHILE c > 1 LOOP
          f := c / 2;
          EXIT WHEN pos[h[f]] <= pos[h[c]];
          t := h[f]; h[f] := h[c]; h[c] := t; c := f;
        END LOOP;
      END IF;
    ELSIF m.tipo = 'resgate' THEN
      nt := nt + 1; tl[nt] := m.loja_pedido_id; ti[nt] := np + 1;
      rn := rn + 1; rqt[rn] := m.loja_pedido_id; rqq[rn] := -m.pontos;
    ELSIF m.tipo = 'resgate_desfeito' THEN
      k := array_position(tl, m.loja_pedido_id::bigint);
      IF k IS NOT NULL THEN
        FOR k IN ti[k] .. np LOOP
          IF ptr[k] = m.loja_pedido_id AND pqt[k] > 0 THEN
            i := plo[k];
            IF lrs[i] <= 0 THEN
              -- O lote volta a ter pontos: entra de novo no heap (se estiver vencido, sai na próxima vez que chegar ao topo).
              hs := hs + 1; h[hs] := i; c := hs;
              WHILE c > 1 LOOP
                f := c / 2;
                EXIT WHEN pos[h[f]] <= pos[h[c]];
                t := h[f]; h[f] := h[c]; h[c] := t; c := f;
              END LOOP;
            END IF;
            lrs[i] := lrs[i] + pqt[k];
            pqt[k] := 0;
          END IF;
        END LOOP;
        IF divida > 0 THEN
          FOR k IN dini .. nd LOOP
            IF dtr[k] = m.loja_pedido_id AND dqt[k] > 0 THEN
              divida := divida - dqt[k];
              dqt[k] := 0;
            END IF;
          END LOOP;
        END IF;
      END IF;
    ELSIF m.tipo IN ('vencimento', 'estorno') THEN
      lo := 1; hi := total; i := NULL;
      WHILE lo <= hi LOOP
        k := (lo + hi) / 2;
        IF lid[k] = m.lote_id THEN
          i := k;
          EXIT;
        ELSIF lid[k] < m.lote_id THEN
          lo := k + 1;
        ELSE
          hi := k - 1;
        END IF;
      END LOOP;
      IF i IS NOT NULL THEN
        IF m.tipo = 'vencimento' THEN
          lrs[i] := lrs[i] + m.pontos;
        ELSE
          lrs[i] := 0;
          lmo[i] := true;
          -- As partes que o lote estornado segurava pedem outro lote (ou viram dívida).
          FOR k IN lp1[i] .. np LOOP
            IF plo[k] = i AND pqt[k] > 0 THEN
              rn := rn + 1; rqt[rn] := ptr[k]; rqq[rn] := pqt[k];
              pqt[k] := 0;
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
    -- Os pedidos de lote (da troca ou do estorno): os lotes que existem e não venceram neste momento (pelo relógio do
    -- extrato; o vencido sai do heap de vez, e só volta se uma troca desfeita lhe devolver pontos), os que vencem primeiro
    -- (H51); o que faltar vira dívida.
    FOR ri IN 1 .. rn LOOP
      falta := rqq[ri];
      WHILE falta > 0 AND hs > 0 LOOP
        i := h[1];
        tira := lmo[i] OR lrs[i] <= 0 OR lvc[i] <= relogio;
        IF NOT tira THEN
          x := least(falta, lrs[i]);
          lrs[i] := lrs[i] - x;
          falta := falta - x;
          np := np + 1; ptr[np] := rqt[ri]; plo[np] := i; pqt[np] := x;
          tira := lrs[i] <= 0;
        END IF;
        IF tira THEN
          h[1] := h[hs]; hs := hs - 1; c := 1;
          LOOP
            f := 2 * c;
            EXIT WHEN f > hs;
            IF f < hs AND pos[h[f + 1]] < pos[h[f]] THEN
              f := f + 1;
            END IF;
            EXIT WHEN pos[h[c]] <= pos[h[f]];
            t := h[f]; h[f] := h[c]; h[c] := t; c := f;
          END LOOP;
        END IF;
      END LOOP;
      IF falta > 0 THEN
        nd := nd + 1; dtr[nd] := rqt[ri]; dqt[nd] := falta;
        divida := divida + falta;
      END IF;
    END LOOP;
    rn := 0;
  END LOOP;
  FOR k IN 1 .. total LOOP
    i := npos[k];
    lote_id := lid[i];
    pontos := lpt[i];
    em := lem[i];
    expira_em := lvc[i];
    restante := greatest(lrs[i], 0)::int;
    RETURN NEXT;
  END LOOP;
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

CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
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

CREATE OR REPLACE FUNCTION producao_alertas_de_alergia(p_itens bigint[]) RETURNS TABLE (ticket_item_id bigint, nomes text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ti.id,
    (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
       FROM unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo),
    a.outra
  FROM producao_ticket_item ti
  JOIN producao_ticket t ON t.id = ti.ticket_id
  JOIN pedido_rodada r ON r.id = t.rodada_id
  JOIN loja_pedido lp ON lp.pedido_id = r.pedido_id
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
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r, loja_pedido lp
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id AND lp.pedido_id = r.pedido_id AND lp.conta_id = OLD.conta_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('alergias_saiu', n);
  END IF;
  RETURN NULL;
END $$;

-- A entrada da cópia volta a ser pela conta (a da 0102), com as mesmas permissões.
DROP FUNCTION clube_entrada_da_sessao(text);
CREATE FUNCTION clube_entrada_da_conta(p_conta integer)
RETURNS TABLE (pedida_em timestamptz, cpf_cifrado text, nascimento date, cep text, endereco jsonb, ofertas boolean, alergenicos text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.pedida_em, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas, d.alergenicos, d.outra
  FROM clube_entrada_conferencia c JOIN clube_entrada_conferencia_dados d ON d.conferencia_id = c.id
  WHERE c.conta_id = p_conta
  ORDER BY c.id
$$;
REVOKE ALL ON FUNCTION clube_entrada_da_conta(integer) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN GRANT EXECUTE ON FUNCTION clube_entrada_da_conta(integer) TO erp_loja; END IF;
END $$;

DROP TRIGGER pedido_desconto_sem_premio_do_clube ON pedido_desconto;
DROP FUNCTION pedido_desconto_sem_premio_do_clube();
DROP TRIGGER pedido_fim_desfaz_trocas_do_clube ON pedido_fim;
DROP FUNCTION pedido_fim_desfaz_trocas_do_clube();
DROP TRIGGER pedido_item_premio_do_clube ON pedido_item;
DROP TRIGGER pedido_item_premio_do_clube_copia ON pedido_item;
DROP FUNCTION pedido_item_premio_do_clube();
DROP FUNCTION clube_comanda_desfaz_troca(integer);
DROP FUNCTION clube_ponto_movimento_confere_comanda(clube_ponto_movimento);
DROP TRIGGER pedido_conta_evento_pontos_do_clube ON pedido_conta_evento;
DROP FUNCTION pedido_conta_evento_pontos_do_clube();
DROP FUNCTION clube_ganho_da_comanda(integer);
DROP FUNCTION clube_pontos_da_comanda(integer);
DROP FUNCTION caixa_base_sem_servico(integer, integer);
DROP FUNCTION clube_comanda_trocar(integer, integer, integer);
DROP FUNCTION clube_comanda_cortesia_disponivel(integer);
DROP FUNCTION clube_comanda_cortesia(integer, integer);
DROP FUNCTION clube_comanda_alerta(integer);
DROP FUNCTION clube_comanda_para_outra(integer, integer, integer);
DROP FUNCTION clube_comanda_tirar(integer, integer);
DROP FUNCTION clube_comanda_identificar(integer, text, integer);
DROP FUNCTION clube_premios_da_comanda(integer);
DROP FUNCTION clube_comanda_aberta(integer);
DROP FUNCTION clube_comanda_ativa(integer);

DROP INDEX clube_ponto_um_resgate_desfeito_do_item;
DROP INDEX clube_ponto_um_resgate_do_item;
DROP INDEX clube_ponto_um_estorno_da_comanda;
DROP INDEX clube_ponto_um_ganho_da_comanda;
ALTER TABLE clube_ponto_movimento DROP CONSTRAINT clube_ponto_movimento_forma;
ALTER TABLE clube_ponto_movimento DROP COLUMN pedido_item_id;
ALTER TABLE clube_ponto_movimento DROP COLUMN conta_evento_id;
ALTER TABLE clube_ponto_movimento ADD CONSTRAINT clube_ponto_movimento_forma CHECK (CASE tipo
  WHEN 'ganho' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NOT NULL AND expira_em IS NOT NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'estorno' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'vencimento' THEN pontos < 0 AND loja_pedido_id IS NULL AND lote_id IS NOT NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'conta_apagada' THEN loja_pedido_id IS NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate' THEN pontos < 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  WHEN 'resgate_desfeito' THEN pontos > 0 AND loja_pedido_id IS NOT NULL AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NULL AND presente IS NULL AND presente_ref IS NULL
  ELSE pontos > 0 AND lote_id IS NULL AND versao_id IS NULL AND expira_em IS NOT NULL AND presente IS NOT NULL AND presente_ref IS NOT NULL
END);

DROP TRIGGER cliente_conta_fim_apaga_codigos_do_clube ON cliente_conta_fim;
DROP FUNCTION cliente_conta_fim_apaga_codigos_do_clube();
DROP FUNCTION clube_codigos_comanda_limpar();
DROP FUNCTION clube_codigo_comanda_novo(text);
DROP FUNCTION clube_codigo_comanda_livre(text[]);
DROP TABLE pedido_clube_cortesia;
DROP TABLE pedido_clube_fim;
DROP TABLE pedido_clube;
DROP TABLE clube_codigo_comanda;
DROP FUNCTION clube_codigo_comanda_confere();
DROP FUNCTION clube_codigo_comanda_so_pela_limpeza();
