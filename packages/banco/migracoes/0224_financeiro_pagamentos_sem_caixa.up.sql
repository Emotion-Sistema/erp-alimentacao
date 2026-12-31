-- 0224: os pagamentos sem caixa entram no financeiro (E30 PR 10, a T6a da decisão 0066; decisão 0079, adendo do PR 10;
-- H17 do plano da E30).
--
-- O que a loja online e o totem recebem pelo provedor, sem passar por nenhum caixa (o Pix, o cartão online, o cartão
-- presencial do totem e o convênio online na fatura da empresa), e as devoluções desses pagamentos, entram no Faturamento
-- como uma origem PRÓPRIA do `fin_lancamento` (0062): o "dia sem caixa", um por loja, dia da loja (no fuso dela) e canal
-- (online ou totem). A chave fica no próprio fato: cada pagamento e cada devolução entra UMA vez só
-- (`fin_lancamento_sem_caixa`, chave primária no fato), ligado ao lançamento que o levou. O worker lança o dia depois que ele
-- termina (a versão 1, com tudo o que havia); o pagamento ou a devolução que aparecer depois entra numa versão nova só com ele
-- (compensação), nunca relançando o dia inteiro. A devolução entra no dia em que o provedor confirma (ou em que a gerência
-- a resolveu à mão); a da fatura do convênio, no dia do estorno (H17). Nada muda nem se apaga (RC-17).
--
-- O banco confere: o fato é mesmo sem caixa, da loja, do dia e do canal do lançamento; o lançamento nasce com os fatos dele,
-- e as linhas batem com eles (a soma do lançado = a soma dos pagamentos e devoluções, no fim da transação); linhas e fatos só
-- na transação que criou o lançamento; o dia sem caixa só pelo worker (a gestão é recusada), e o worker só no fechamento do
-- caixa e no dia sem caixa.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- a origem nova e o canal do totem

ALTER TABLE fin_lancamento DROP CONSTRAINT fin_lancamento_origem_tipo_check;
ALTER TABLE fin_lancamento ADD CONSTRAINT fin_lancamento_origem_tipo_check CHECK (origem_tipo IN ('caixa_fechamento', 'sorveteria_dia', 'sem_caixa_dia'));
-- O totem como canal próprio da linha (o mesmo do Histórico e do Relatório de vendas, decisão 0066, PR T2b).
ALTER TABLE fin_lancamento_linha DROP CONSTRAINT fin_lancamento_linha_canal_check;
ALTER TABLE fin_lancamento_linha ADD CONSTRAINT fin_lancamento_linha_canal_check CHECK (canal IN ('mesa', 'balcao', 'retirada', 'delivery', 'sorveteria', 'totem'));

-- Desde quando as 24 horas do aviso "ainda não entrou" contam (os dias de antes da 0224 entram na primeira volta, sem aviso
-- na hora). Uma linha só.
CREATE TABLE fin_sem_caixa_inicio (
  unica  boolean PRIMARY KEY DEFAULT true CHECK (unica),
  desde  timestamptz NOT NULL
);
INSERT INTO fin_sem_caixa_inicio (desde) VALUES (clock_timestamp());
CREATE TRIGGER fin_sem_caixa_inicio_imutavel BEFORE UPDATE OR DELETE ON fin_sem_caixa_inicio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_sem_caixa_inicio_sem_truncate BEFORE TRUNCATE ON fin_sem_caixa_inicio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Para achar depressa o que é sem caixa (o worker procura de 5 em 5 minutos o que ainda não entrou).
CREATE INDEX pedido_pagamento_sem_caixa ON pedido_pagamento (id) WHERE sessao_id IS NULL;
CREATE INDEX pedido_pagamento_estorno_sem_caixa ON pedido_pagamento_estorno (pagamento_id) WHERE sessao_id IS NULL;

-- ---------------------------------------------------------------- os fatos (uma definição só, para o banco e o worker)

-- Cada pagamento sem caixa e cada devolução dele, com a loja, o dia da loja, o canal do dia (online ou totem) e a linha em
-- que entra: o tipo, a forma (pix; crédito no cartão online e no presencial, H3 da 0058 e H246 da 0066; fatura_empresa no
-- convênio), o canal do pedido (delivery, totem, ou o tipo do pedido: a mesma conta do Histórico) e o valor (a devolução,
-- negativa). A devolução do pagamento pelo provedor só depois de confirmada (ou resolvida à mão), no dia da confirmação.
CREATE VIEW fin_sem_caixa_fato AS
  SELECT 'pagamento'::text AS tipo, p.id AS pagamento_id, x.unidade_id, o.ponto_de_venda AS canal_do_dia, p.em,
    (p.em AT TIME ZONE u.fuso_horario)::date AS dia, 'venda'::text AS tipo_da_linha, p.forma,
    CASE WHEN x.canal = 'delivery' THEN 'delivery' WHEN o.ponto_de_venda = 'totem' THEN 'totem' ELSE x.tipo END AS canal,
    p.valor_centavos::bigint AS valor_centavos, p.pedido_id
  FROM pedido_pagamento p
  JOIN pedido x ON x.id = p.pedido_id
  JOIN unidade u ON u.id = x.unidade_id
  LEFT JOIN loja_pagamento lp ON lp.id = p.loja_pagamento_id
  JOIN loja_pedido o ON o.id = coalesce(p.loja_pedido_id, lp.loja_pedido_id)
  WHERE p.sessao_id IS NULL
  UNION ALL
  SELECT 'devolucao'::text, p.id, x.unidade_id, o.ponto_de_venda, coalesce(le.estornado_em, e.em),
    (coalesce(le.estornado_em, e.em) AT TIME ZONE u.fuso_horario)::date, 'estorno_venda'::text, p.forma,
    CASE WHEN x.canal = 'delivery' THEN 'delivery' WHEN o.ponto_de_venda = 'totem' THEN 'totem' ELSE x.tipo END,
    -p.valor_centavos::bigint, p.pedido_id
  FROM pedido_pagamento_estorno e
  JOIN pedido_pagamento p ON p.id = e.pagamento_id
  JOIN pedido x ON x.id = p.pedido_id
  JOIN unidade u ON u.id = x.unidade_id
  LEFT JOIN loja_pagamento lp ON lp.id = p.loja_pagamento_id
  LEFT JOIN loja_estorno le ON le.loja_pagamento_id = lp.id
  JOIN loja_pedido o ON o.id = coalesce(p.loja_pedido_id, lp.loja_pedido_id)
  WHERE e.sessao_id IS NULL AND p.sessao_id IS NULL
    AND (p.loja_pagamento_id IS NULL OR le.estado IN ('estornado', 'resolvido_a_mao'));

-- A chave do dia sem caixa: "loja-AAAA-MM-DD-canal" (a origem do lançamento) e o número dela nas tentativas e nos avisos
-- (loja × 10^9 + dias desde 2020 × 10 + 1 no online ou 2 no totem).
CREATE FUNCTION fin_sem_caixa_origem(unidade integer, dia date, canal text) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT unidade::text || '-' || to_char(dia, 'YYYY-MM-DD') || '-' || canal
$$;
CREATE FUNCTION fin_sem_caixa_alvo(unidade integer, dia date, canal text) RETURNS bigint LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT unidade::bigint * 1000000000 + (dia - date '2020-01-01')::bigint * 10 + CASE canal WHEN 'online' THEN 1 WHEN 'totem' THEN 2 END
$$;
CREATE FUNCTION fin_sem_caixa_origem_do_alvo(alvo bigint) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.fin_sem_caixa_origem((alvo / 1000000000)::integer, date '2020-01-01' + ((alvo % 1000000000) / 10)::integer,
    CASE alvo % 10 WHEN 1 THEN 'online' WHEN 2 THEN 'totem' END)
$$;

-- ---------------------------------------------------------------- cada fato, uma vez só

CREATE TABLE fin_lancamento_sem_caixa (
  tipo            text NOT NULL CHECK (tipo IN ('pagamento', 'devolucao')),
  pagamento_id    integer NOT NULL REFERENCES pedido_pagamento (id),
  lancamento_id   bigint NOT NULL REFERENCES fin_lancamento (id),
  -- O que o fato levou ao lançamento (conferido com a definição acima ao entrar): a linha e o valor.
  forma           text NOT NULL,
  canal           text NOT NULL,
  valor_centavos  bigint NOT NULL CHECK (valor_centavos <> 0),
  PRIMARY KEY (tipo, pagamento_id)
);
CREATE INDEX fin_lancamento_sem_caixa_lancamento ON fin_lancamento_sem_caixa (lancamento_id);
CREATE TRIGGER fin_lancamento_sem_caixa_imutavel BEFORE UPDATE OR DELETE ON fin_lancamento_sem_caixa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_lancamento_sem_caixa_sem_truncate BEFORE TRUNCATE ON fin_lancamento_sem_caixa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O fato entra junto do lançamento (na transação que o criou), é do dia, do canal e da loja dele, e leva a forma, o canal e o
-- valor que ele tem.
CREATE FUNCTION fin_lancamento_sem_caixa_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l public.fin_lancamento;
  f record;
BEGIN
  SELECT * INTO l FROM public.fin_lancamento WHERE id = NEW.lancamento_id AND xmin = pg_current_xact_id()::xid;
  IF l.id IS NULL OR l.origem_tipo <> 'sem_caixa_dia' THEN
    RAISE EXCEPTION 'O pagamento sem caixa entra junto do lançamento do dia dele, na mesma transação.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.unidade_id, x.dia, x.canal_do_dia, x.forma, x.canal, x.valor_centavos INTO f
  FROM public.fin_sem_caixa_fato x WHERE x.tipo = NEW.tipo AND x.pagamento_id = NEW.pagamento_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não é um pagamento sem caixa (nem uma devolução já confirmada).' USING ERRCODE = 'check_violation';
  END IF;
  IF f.unidade_id <> l.unidade_id OR public.fin_sem_caixa_origem(f.unidade_id, f.dia, f.canal_do_dia) <> l.origem_id THEN
    RAISE EXCEPTION 'O pagamento sem caixa é de outro dia, canal ou loja.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.forma <> f.forma OR NEW.canal <> f.canal OR NEW.valor_centavos <> f.valor_centavos THEN
    RAISE EXCEPTION 'O pagamento sem caixa entra com a forma, o canal e o valor dele.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_lancamento_sem_caixa_regra BEFORE INSERT ON fin_lancamento_sem_caixa FOR EACH ROW EXECUTE FUNCTION fin_lancamento_sem_caixa_regra();

-- ---------------------------------------------------------------- o lançamento do dia sem caixa

-- Quem lança o quê: o dia sem caixa só o worker (a gestão é recusada); o worker só o fechamento do caixa (E21) e o dia sem
-- caixa (a sorveteria é da gestão). A chave do dia sem caixa é a loja, um dia que não está no futuro e o canal.
CREATE FUNCTION fin_lancamento_sem_caixa_origem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  dia date;
BEGIN
  IF current_user = 'erp_worker' AND NEW.origem_tipo NOT IN ('caixa_fechamento', 'sem_caixa_dia') THEN
    RAISE EXCEPTION 'O worker só lança o fechamento do caixa e o dia sem caixa (online e totem).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.origem_tipo <> 'sem_caixa_dia' THEN
    RETURN NEW;
  END IF;
  IF current_user = 'erp_app' THEN
    RAISE EXCEPTION 'O dia sem caixa (online e totem) só o worker lança.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.origem_id !~ '^[0-9]{1,10}-[0-9]{4}-[0-9]{2}-[0-9]{2}-(online|totem)$' OR split_part(NEW.origem_id, '-', 1)::bigint <> NEW.unidade_id THEN
    RAISE EXCEPTION 'A chave do dia sem caixa é a loja, o dia e o canal (online ou totem).' USING ERRCODE = 'check_violation';
  END IF;
  BEGIN
    dia := to_date(substr(NEW.origem_id, length(split_part(NEW.origem_id, '-', 1)) + 2, 10), 'YYYY-MM-DD');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'A chave do dia sem caixa tem um dia inválido.' USING ERRCODE = 'check_violation';
  END;
  IF to_char(dia, 'YYYY-MM-DD') <> substr(NEW.origem_id, length(split_part(NEW.origem_id, '-', 1)) + 2, 10)
     OR dia > (SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date FROM public.unidade u WHERE u.id = NEW.unidade_id) THEN
    RAISE EXCEPTION 'A chave do dia sem caixa tem um dia inválido ou no futuro.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_lancamento_sem_caixa_origem BEFORE INSERT ON fin_lancamento FOR EACH ROW EXECUTE FUNCTION fin_lancamento_sem_caixa_origem();

-- A linha do dia sem caixa só na transação que criou o lançamento (depois, ninguém acrescenta linha fora da soma); o worker,
-- só nas linhas do fechamento do caixa e do dia sem caixa.
CREATE FUNCTION fin_lancamento_linha_sem_caixa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  l record;
BEGIN
  SELECT f.origem_tipo, f.xmin = pg_current_xact_id()::xid AS agora INTO l FROM public.fin_lancamento f WHERE f.id = NEW.lancamento_id;
  IF current_user = 'erp_worker' AND l.origem_tipo NOT IN ('caixa_fechamento', 'sem_caixa_dia') THEN
    RAISE EXCEPTION 'O worker só lança o fechamento do caixa e o dia sem caixa (online e totem).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF l.origem_tipo = 'sem_caixa_dia' AND NOT l.agora THEN
    RAISE EXCEPTION 'A linha do dia sem caixa entra só junto do lançamento dela.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_lancamento_linha_sem_caixa BEFORE INSERT ON fin_lancamento_linha FOR EACH ROW EXECUTE FUNCTION fin_lancamento_linha_sem_caixa();

-- No fim da transação: o lançamento do dia sem caixa tem fatos, e as linhas batem com eles (por dia, tipo, forma, bandeira e
-- canal, a quantidade e o valor): a soma do lançado = a soma dos pagamentos e devoluções que ele levou (o critério da T6).
-- Conferido ao nascer o lançamento, a cada linha e a cada fato (adiados): antecipar a conferência com SET CONSTRAINTS ALL
-- IMMEDIATE não deixa acrescentar linha nem fato fora da soma depois (a lição do PR 727, L1).
CREATE FUNCTION fin_sem_caixa_confere_lancamento(lancamento bigint) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_lancamento_sem_caixa WHERE lancamento_id = lancamento) THEN
    RAISE EXCEPTION 'O lançamento do dia sem caixa nasce com os pagamentos e as devoluções dele.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (SELECT li.competencia, li.tipo, li.forma, li.bandeira, li.canal, sum(li.quantidade) AS quantidade, sum(li.valor_centavos) AS valor
          FROM public.fin_lancamento_linha li WHERE li.lancamento_id = lancamento GROUP BY 1, 2, 3, 4, 5) a
    FULL JOIN (SELECT to_date(substr(l.origem_id, length(split_part(l.origem_id, '-', 1)) + 2, 10), 'YYYY-MM-DD') AS competencia,
                 CASE k.tipo WHEN 'pagamento' THEN 'venda' ELSE 'estorno_venda' END AS tipo, k.forma, NULL::text AS bandeira, k.canal,
                 count(*) AS quantidade, sum(k.valor_centavos) AS valor
               FROM public.fin_lancamento_sem_caixa k JOIN public.fin_lancamento l ON l.id = k.lancamento_id
               WHERE k.lancamento_id = lancamento GROUP BY 1, 2, 3, 4, 5) b
      ON a.competencia = b.competencia AND a.tipo = b.tipo AND a.forma = b.forma AND a.bandeira IS NOT DISTINCT FROM b.bandeira AND a.canal = b.canal
    WHERE a.quantidade IS DISTINCT FROM b.quantidade OR a.valor IS DISTINCT FROM b.valor
  ) THEN
    RAISE EXCEPTION 'As linhas do dia sem caixa não batem com os pagamentos e as devoluções dele.' USING ERRCODE = 'check_violation';
  END IF;
END $$;
CREATE FUNCTION fin_lancamento_sem_caixa_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  lancamento bigint;
BEGIN
  IF TG_TABLE_NAME = 'fin_lancamento' THEN
    IF NEW.origem_tipo <> 'sem_caixa_dia' THEN
      RETURN NULL;
    END IF;
    lancamento := NEW.id;
  ELSE
    lancamento := NEW.lancamento_id;
    IF NOT EXISTS (SELECT 1 FROM public.fin_lancamento f WHERE f.id = lancamento AND f.origem_tipo = 'sem_caixa_dia') THEN
      RETURN NULL;
    END IF;
  END IF;
  PERFORM public.fin_sem_caixa_confere_lancamento(lancamento);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_lancamento_sem_caixa_confere AFTER INSERT ON fin_lancamento
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_lancamento_sem_caixa_confere();
CREATE CONSTRAINT TRIGGER fin_lancamento_linha_sem_caixa_confere AFTER INSERT ON fin_lancamento_linha
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_lancamento_sem_caixa_confere();
CREATE CONSTRAINT TRIGGER fin_lancamento_sem_caixa_fato_confere AFTER INSERT ON fin_lancamento_sem_caixa
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_lancamento_sem_caixa_confere();

-- ---------------------------------------------------------------- tentativas e avisos (as tabelas gerais da 0219)

ALTER TABLE fin_automatico_tentativa DROP CONSTRAINT fin_automatico_tentativa_origem_check;
ALTER TABLE fin_automatico_tentativa ADD CONSTRAINT fin_automatico_tentativa_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia'));
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_origem_check;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia'));
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_demora;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_demora CHECK (tipo <> 'demora' OR origem IN ('motoboy_conta', 'sem_caixa_dia'));

-- Os avisos do dia sem caixa ('falha': 3 tentativas com erro; 'demora': 24 horas sem entrar) saem sozinhos quando o
-- lançamento daquele dia e canal nasce depois deles (o worker continua tentando: não há lançamento à mão). O de demora sai
-- também quando vem o das 3 falhas.
CREATE FUNCTION fin_sem_caixa_aviso_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT min(l.criado_em) FROM public.fin_lancamento l
     WHERE l.origem_tipo = 'sem_caixa_dia' AND l.origem_id = public.fin_sem_caixa_origem_do_alvo(d.alvo) AND l.criado_em >= d.em),
    (SELECT f.em FROM public.fin_automatico_aviso f WHERE d.tipo = 'demora' AND f.origem = d.origem AND f.alvo = d.alvo AND f.tipo = 'falha' AND f.em >= d.em))
  FROM public.fin_automatico_aviso d WHERE d.aviso_id = aviso AND d.origem = 'sem_caixa_dia'
$$;
