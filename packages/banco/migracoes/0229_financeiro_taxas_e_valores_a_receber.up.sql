-- 0229: taxas do cartão e valores a receber (E30 PR 11; decisão 0079, adendo do PR 11; H16 do plano da E30, ajustada pela
-- resposta R4 do responsável: "Ainda não sei").
--
-- 1. **As taxas, só por cadastro manual, em versões (H16):** uma regra por loja, maquininha (a do caixa, a loja online ou o
--    totem), forma (débito, crédito, vale-refeição, vale-alimentação) e bandeira (ou "todas as bandeiras" da forma), com a
--    empresa, a taxa (em milésimos de ponto percentual: 1,99% = 1990), o prazo (dias corridos depois do dia da venda) e o dia
--    em que passa a valer. Mudar é uma versão nova, com motivo (nada se apaga, RC-17). NENHUM número de taxa vem nesta
--    migração: sem taxa cadastrada, o valor a receber fica "taxa não cadastrada" (nunca zero escondido).
-- 2. **O valor a receber de cada venda no cartão** (`fin_recebivel`), uma vez só, com a chave no próprio fato (o pagamento,
--    a devolução, a quitação da conta do funcionário ou o estorno dela, UNIQUE): o worker grava quando o fato entra no
--    financeiro (no fechamento do caixa conferido, ou no dia sem caixa da loja online e do totem). A devolução é um valor a
--    receber negativo, igual ao da venda (a venda deixa de cair).
-- 3. **O previsto** (`fin_recebivel_previsto`): a taxa que vale no dia da venda, a taxa em centavos (arredondada ao centavo
--    mais próximo, o meio centavo para longe do zero), o líquido (bruto − taxa) e a data em que cai. Quando o cadastro muda
--    (a taxa chega depois, ou é corrigida), o worker grava a versão seguinte, inteira, com motivo: o histórico fica.
--
-- O banco confere: o valor a receber é o do fato (a vista `fin_recebivel_fato`, uma definição só para o banco e o worker); ele
-- nasce com o previsto; o previsto é o que vale AGORA pelo cadastro (com a regra travada: o cadastro e o cálculo da mesma regra
-- entram um depois do outro), na ordem das versões e sem repetir o anterior; só em READ COMMITTED. Quem grava: as taxas só a
-- gestão; o valor a receber e o previsto só o worker (por coluna; papeis-regras.ts).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- as taxas (cadastro manual em versões)

-- Uma regra por loja, maquininha, forma e bandeira (sem bandeira = todas as bandeiras da forma). Na loja online e no totem, o
-- cartão é sempre "crédito" e sem bandeira (D65 da 0079, até a T6b separar crédito, débito e vale pelo relatório da maquininha).
CREATE TABLE fin_taxa (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  maquininha  text NOT NULL CHECK (maquininha IN ('caixa', 'online', 'totem')),
  forma       text NOT NULL CHECK (forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')),
  bandeira    text CHECK (length(btrim(bandeira)) BETWEEN 2 AND 30 AND bandeira !~ '[[:cntrl:]]'),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_taxa_uma_por_chave UNIQUE NULLS NOT DISTINCT (unidade_id, maquininha, forma, bandeira),
  CONSTRAINT fin_taxa_sem_caixa CHECK (maquininha = 'caixa' OR (forma = 'credito' AND bandeira IS NULL))
);
CREATE TRIGGER fin_taxa_imutavel BEFORE UPDATE OR DELETE ON fin_taxa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_taxa_sem_truncate BEFORE TRUNCATE ON fin_taxa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada versão, inteira. A taxa em milésimos de ponto percentual (0 a 100%: 1,99% = 1990); o prazo em dias corridos depois do
-- dia da venda (0 = no mesmo dia); a versão vale a partir de `vigente_desde` (no dia da loja). Da 2 em diante, com motivo.
CREATE TABLE fin_taxa_versao (
  taxa_id         integer NOT NULL REFERENCES fin_taxa (id),
  versao          integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  empresa         text NOT NULL CHECK (length(btrim(empresa)) BETWEEN 2 AND 60 AND empresa !~ '[[:cntrl:]]'),
  taxa_milesimos  integer NOT NULL CHECK (taxa_milesimos BETWEEN 0 AND 100000),
  prazo_dias      integer NOT NULL CHECK (prazo_dias BETWEEN 0 AND 365),
  vigente_desde   date NOT NULL CHECK (vigente_desde >= date '2020-01-01'),
  motivo          text CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  chave           text NOT NULL UNIQUE CHECK (chave ~ '^[0-9A-Za-z_-]{16,80}$'),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (taxa_id, versao),
  CONSTRAINT fin_taxa_versao_motivo CHECK ((versao = 1) = (motivo IS NULL))
);
CREATE TRIGGER fin_taxa_versao_imutavel BEFORE UPDATE OR DELETE ON fin_taxa_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_taxa_versao_sem_truncate BEFORE TRUNCATE ON fin_taxa_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A trava de uma regra (loja, maquininha e forma; as bandeiras da forma juntas): o cadastro de uma versão e o cálculo de um
-- valor a receber daquela regra entram um depois do outro. Quem calcula depois da trava vê a versão nova; quem calculou antes
-- tem a hora do cálculo antes da hora da versão, e o worker calcula de novo.
CREATE FUNCTION fin_taxa_travar(unidade integer, maquininha text, forma text) RETURNS void LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtext('fin_taxa:' || unidade::text || ':' || maquininha || ':' || forma))
$$;

-- A versão entra em ordem, com a regra travada, só em READ COMMITTED (depois da trava, a conferência vê o que já entrou), e não
-- vale para depois de um ano à frente (no dia da loja). A hora é a de depois da trava.
CREATE FUNCTION fin_taxa_versao_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t public.fin_taxa;
  ultima integer;
  hoje date;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A taxa só se cadastra em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM public.fin_taxa WHERE id = NEW.taxa_id;
  PERFORM public.fin_taxa_travar(t.unidade_id, t.maquininha, t.forma);
  NEW.em := clock_timestamp();
  SELECT max(versao) INTO ultima FROM public.fin_taxa_versao WHERE taxa_id = NEW.taxa_id;
  IF NEW.versao <> coalesce(ultima, 0) + 1 THEN
    RAISE EXCEPTION 'Versão da taxa fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM public.unidade u WHERE u.id = t.unidade_id;
  IF NEW.vigente_desde > hoje + 366 THEN
    RAISE EXCEPTION 'A taxa vale a partir de um dia até um ano à frente.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_taxa_versao_regra BEFORE INSERT ON fin_taxa_versao FOR EACH ROW EXECUTE FUNCTION fin_taxa_versao_regra();

-- A regra nasce com a versão 1 (no fim da transação).
CREATE FUNCTION fin_taxa_com_versao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_taxa_versao WHERE taxa_id = NEW.id AND versao = 1) THEN
    RAISE EXCEPTION 'A taxa nasce com a primeira versão.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_taxa_com_versao AFTER INSERT ON fin_taxa DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_taxa_com_versao();

-- A taxa que vale para uma venda: a da regra da bandeira dela, se houver uma versão que já valia no dia da venda; senão, a da
-- regra de todas as bandeiras da forma. Dentro da regra, a versão com o "vale a partir de" mais recente que não passa do dia
-- da venda; no mesmo dia, a versão mais nova (a correção vale no lugar da anterior). Sem nenhuma: nada (taxa não cadastrada).
CREATE FUNCTION fin_taxa_do_dia(unidade integer, maquininha text, forma text, bandeira text, dia date) RETURNS TABLE (taxa_id integer, versao integer)
LANGUAGE sql STABLE ROWS 1 SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, v.versao FROM public.fin_taxa t JOIN public.fin_taxa_versao v ON v.taxa_id = t.id
  WHERE t.unidade_id = unidade AND t.maquininha = fin_taxa_do_dia.maquininha AND t.forma = fin_taxa_do_dia.forma
    AND (t.bandeira = fin_taxa_do_dia.bandeira OR t.bandeira IS NULL) AND v.vigente_desde <= dia
  ORDER BY (t.bandeira IS NULL), v.vigente_desde DESC, v.versao DESC
  LIMIT 1
$$;

-- A taxa em centavos de um valor (com sinal): o valor × a taxa ÷ 100.000, arredondado ao centavo mais próximo, com o meio
-- centavo para longe do zero; a devolução (negativa) dá exatamente a taxa da venda com o sinal trocado.
CREATE FUNCTION fin_taxa_centavos(bruto bigint, milesimos integer) RETURNS bigint LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT sign(bruto)::bigint * ((abs(bruto) * milesimos::bigint + 50000) / 100000)
$$;

-- ---------------------------------------------------------------- os fatos (uma definição só, para o banco e o worker)

-- Cada venda no cartão que entrou no financeiro, com a devolução dela (e o funcionário pagando a conta no cartão, com o
-- estorno), e o lançamento em que entrou: no caixa, o fechamento conferido (a versão 1, como o faturamento); sem caixa, o dia
-- da loja online ou do totem (0224). O dia da venda é o dia da loja (no fuso dela) em que o Pago foi gravado (D70); na
-- devolução, o dia da venda devolvida (a devolução tira exatamente o que a venda ia dar) e, à parte, o dia da devolução.
-- O Pix, o dinheiro, a conta do funcionário e a fatura das empresas não são cartão: não entram.
CREATE VIEW fin_recebivel_fato AS
  SELECT 'pagamento'::text AS fato, p.id AS fato_id, s.unidade_id, l.id AS lancamento_id, 'caixa'::text AS maquininha, p.forma, p.bandeira,
    (p.em AT TIME ZONE u.fuso_horario)::date AS dia_da_venda, (p.em AT TIME ZONE u.fuso_horario)::date AS dia_do_fato,
    p.valor_centavos::bigint AS bruto_centavos, p.pedido_id
  FROM pedido_pagamento p
  JOIN caixa_sessao s ON s.id = p.sessao_id
  JOIN unidade u ON u.id = s.unidade_id
  JOIN fin_lancamento l ON l.origem_tipo = 'caixa_fechamento' AND l.versao = 1 AND l.origem_id = p.sessao_id::text
    AND p.sessao_id = (CASE WHEN l.origem_id ~ '^[0-9]{1,9}$' THEN l.origem_id::integer END)
  WHERE p.forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')
  UNION ALL
  SELECT 'pagamento', p.id, l.unidade_id, l.id, CASE WHEN l.origem_id LIKE '%-totem' THEN 'totem' ELSE 'online' END, p.forma, p.bandeira,
    (p.em AT TIME ZONE u.fuso_horario)::date, (p.em AT TIME ZONE u.fuso_horario)::date, k.valor_centavos, p.pedido_id
  FROM fin_lancamento_sem_caixa k
  JOIN pedido_pagamento p ON p.id = k.pagamento_id
  JOIN fin_lancamento l ON l.id = k.lancamento_id
  JOIN unidade u ON u.id = l.unidade_id
  WHERE k.tipo = 'pagamento' AND p.forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')
  UNION ALL
  SELECT 'devolucao', p.id, s.unidade_id, l.id,
    CASE WHEN p.sessao_id IS NOT NULL THEN 'caixa'
      ELSE (SELECT o.ponto_de_venda FROM loja_pedido o WHERE o.id = coalesce(p.loja_pedido_id, (SELECT lp.loja_pedido_id FROM loja_pagamento lp WHERE lp.id = p.loja_pagamento_id))) END,
    p.forma, p.bandeira, (p.em AT TIME ZONE u.fuso_horario)::date, (e.em AT TIME ZONE u.fuso_horario)::date, -p.valor_centavos::bigint, p.pedido_id
  FROM pedido_pagamento_estorno e
  JOIN pedido_pagamento p ON p.id = e.pagamento_id
  JOIN caixa_sessao s ON s.id = e.sessao_id
  JOIN unidade u ON u.id = s.unidade_id
  JOIN fin_lancamento l ON l.origem_tipo = 'caixa_fechamento' AND l.versao = 1 AND l.origem_id = e.sessao_id::text
    AND e.sessao_id = (CASE WHEN l.origem_id ~ '^[0-9]{1,9}$' THEN l.origem_id::integer END)
  WHERE p.forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')
  UNION ALL
  SELECT 'devolucao', p.id, l.unidade_id, l.id, CASE WHEN l.origem_id LIKE '%-totem' THEN 'totem' ELSE 'online' END, p.forma, p.bandeira,
    (p.em AT TIME ZONE u.fuso_horario)::date, to_date(substr(l.origem_id, length(split_part(l.origem_id, '-', 1)) + 2, 10), 'YYYY-MM-DD'),
    k.valor_centavos, p.pedido_id
  FROM fin_lancamento_sem_caixa k
  JOIN pedido_pagamento p ON p.id = k.pagamento_id
  JOIN fin_lancamento l ON l.id = k.lancamento_id
  JOIN unidade u ON u.id = l.unidade_id
  WHERE k.tipo = 'devolucao' AND p.forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')
  UNION ALL
  SELECT 'quitacao', q.id, s.unidade_id, l.id, 'caixa', q.forma, q.bandeira,
    (q.em AT TIME ZONE u.fuso_horario)::date, (q.em AT TIME ZONE u.fuso_horario)::date, q.valor_centavos::bigint, NULL::integer
  FROM funcionario_conta_quitacao q
  JOIN caixa_sessao s ON s.id = q.sessao_id
  JOIN unidade u ON u.id = s.unidade_id
  JOIN fin_lancamento l ON l.origem_tipo = 'caixa_fechamento' AND l.versao = 1 AND l.origem_id = q.sessao_id::text
    AND q.sessao_id = (CASE WHEN l.origem_id ~ '^[0-9]{1,9}$' THEN l.origem_id::integer END)
  WHERE q.forma IN ('debito', 'credito')
  UNION ALL
  SELECT 'estorno_quitacao', q.id, s.unidade_id, l.id, 'caixa', q.forma, q.bandeira,
    (q.em AT TIME ZONE u.fuso_horario)::date, (e.em AT TIME ZONE u.fuso_horario)::date, -q.valor_centavos::bigint, NULL::integer
  FROM funcionario_quitacao_estorno e
  JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id
  JOIN caixa_sessao s ON s.id = e.sessao_id
  JOIN unidade u ON u.id = s.unidade_id
  JOIN fin_lancamento l ON l.origem_tipo = 'caixa_fechamento' AND l.versao = 1 AND l.origem_id = e.sessao_id::text
    AND e.sessao_id = (CASE WHEN l.origem_id ~ '^[0-9]{1,9}$' THEN l.origem_id::integer END)
  WHERE q.forma IN ('debito', 'credito');

-- ---------------------------------------------------------------- o valor a receber de cada fato, uma vez só

CREATE TABLE fin_recebivel (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id      integer NOT NULL REFERENCES unidade (id),
  fato            text NOT NULL CHECK (fato IN ('pagamento', 'devolucao', 'quitacao', 'estorno_quitacao')),
  fato_id         integer NOT NULL,
  lancamento_id   bigint NOT NULL REFERENCES fin_lancamento (id),
  maquininha      text NOT NULL CHECK (maquininha IN ('caixa', 'online', 'totem')),
  forma           text NOT NULL CHECK (forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')),
  bandeira        text,
  dia_da_venda    date NOT NULL,
  dia_do_fato     date NOT NULL,
  bruto_centavos  bigint NOT NULL CHECK (bruto_centavos BETWEEN -100000000000 AND 100000000000),
  em              timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- A chave no próprio fato: cada venda, devolução, quitação e estorno de quitação vira valor a receber uma vez só.
  CONSTRAINT fin_recebivel_um_por_fato UNIQUE (fato, fato_id),
  CONSTRAINT fin_recebivel_sinal CHECK ((fato IN ('pagamento', 'quitacao')) = (bruto_centavos > 0) AND bruto_centavos <> 0)
);
CREATE INDEX fin_recebivel_lancamento ON fin_recebivel (lancamento_id);
CREATE INDEX fin_recebivel_regra ON fin_recebivel (unidade_id, maquininha, forma, dia_da_venda);
CREATE TRIGGER fin_recebivel_imutavel BEFORE UPDATE OR DELETE ON fin_recebivel FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_recebivel_sem_truncate BEFORE TRUNCATE ON fin_recebivel FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O valor a receber é o do fato, como a vista diz (a loja, o lançamento, a maquininha, a forma, a bandeira, os dias e o valor).
CREATE FUNCTION fin_recebivel_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f record;
BEGIN
  SELECT * INTO f FROM public.fin_recebivel_fato x WHERE x.fato = NEW.fato AND x.fato_id = NEW.fato_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não é uma venda no cartão que já entrou no financeiro (nem a devolução dela).' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.unidade_id, NEW.lancamento_id, NEW.maquininha, NEW.forma, NEW.dia_da_venda, NEW.dia_do_fato, NEW.bruto_centavos)
       IS DISTINCT FROM (f.unidade_id, f.lancamento_id, f.maquininha, f.forma, f.dia_da_venda, f.dia_do_fato, f.bruto_centavos)
     OR NEW.bandeira IS DISTINCT FROM f.bandeira THEN
    RAISE EXCEPTION 'O valor a receber entra com a loja, o lançamento, a forma, os dias e o valor da venda.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER fin_recebivel_regra BEFORE INSERT ON fin_recebivel FOR EACH ROW EXECUTE FUNCTION fin_recebivel_regra();

-- ---------------------------------------------------------------- o previsto (bruto, taxa, líquido e data), em versões

CREATE TABLE fin_recebivel_previsto (
  recebivel_id      bigint NOT NULL REFERENCES fin_recebivel (id),
  versao            integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  -- A versão da taxa usada (nula: taxa não cadastrada; aí a taxa, o líquido e a data também ficam nulos, nunca zero).
  taxa_id           integer,
  taxa_versao       integer,
  taxa_centavos     bigint,
  liquido_centavos  bigint,
  data_prevista     date,
  motivo            text CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (recebivel_id, versao),
  FOREIGN KEY (taxa_id, taxa_versao) REFERENCES fin_taxa_versao (taxa_id, versao),
  CONSTRAINT fin_recebivel_previsto_taxa CHECK (
    (taxa_id IS NULL) = (taxa_versao IS NULL) AND (taxa_id IS NULL) = (taxa_centavos IS NULL)
    AND (taxa_id IS NULL) = (liquido_centavos IS NULL) AND (taxa_id IS NULL) = (data_prevista IS NULL)),
  CONSTRAINT fin_recebivel_previsto_motivo CHECK ((versao = 1) = (motivo IS NULL))
);
CREATE INDEX fin_recebivel_previsto_data ON fin_recebivel_previsto (data_prevista) WHERE data_prevista IS NOT NULL;
-- Para achar depressa o que está sem taxa cadastrada (a tela mostra à parte).
CREATE INDEX fin_recebivel_previsto_sem_taxa ON fin_recebivel_previsto (recebivel_id) WHERE taxa_id IS NULL;
CREATE TRIGGER fin_recebivel_previsto_imutavel BEFORE UPDATE OR DELETE ON fin_recebivel_previsto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_recebivel_previsto_sem_truncate BEFORE TRUNCATE ON fin_recebivel_previsto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O previsto que vale AGORA para um valor a receber, pelo cadastro: a versão da taxa do dia da venda, a taxa em centavos, o
-- líquido e a data em que cai (o dia da venda + o prazo, em dias corridos). Sem taxa: tudo nulo. Uma linha sempre.
CREATE FUNCTION fin_recebivel_calculo(recebivel bigint) RETURNS TABLE (taxa_id integer, taxa_versao integer, taxa_centavos bigint, liquido_centavos bigint, data_prevista date)
LANGUAGE sql STABLE ROWS 1 SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.taxa_id, t.versao, public.fin_taxa_centavos(r.bruto_centavos, v.taxa_milesimos),
    r.bruto_centavos - public.fin_taxa_centavos(r.bruto_centavos, v.taxa_milesimos), r.dia_da_venda + v.prazo_dias
  FROM public.fin_recebivel r
  LEFT JOIN LATERAL public.fin_taxa_do_dia(r.unidade_id, r.maquininha, r.forma, r.bandeira, r.dia_da_venda) t ON true
  LEFT JOIN public.fin_taxa_versao v ON v.taxa_id = t.taxa_id AND v.versao = t.versao
  WHERE r.id = recebivel
$$;

-- O previsto entra com a regra travada (só em READ COMMITTED: depois da trava, o cálculo vê a versão que acabou de entrar), é o
-- que vale agora pelo cadastro, em ordem: a 1 junto do valor a receber (na transação que o criou); as outras só quando o
-- cadastro mudou o que vale (nunca a mesma taxa de novo). A hora é a de depois da trava.
CREATE FUNCTION fin_recebivel_previsto_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.fin_recebivel;
  agora_cria boolean;
  ultimo public.fin_recebivel_previsto;
  c record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O previsto só se grava em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO r FROM public.fin_recebivel WHERE id = NEW.recebivel_id;
  SELECT x.xmin = pg_current_xact_id()::xid INTO agora_cria FROM public.fin_recebivel x WHERE x.id = NEW.recebivel_id;
  PERFORM public.fin_taxa_travar(r.unidade_id, r.maquininha, r.forma);
  NEW.em := clock_timestamp();
  SELECT * INTO ultimo FROM public.fin_recebivel_previsto WHERE recebivel_id = NEW.recebivel_id ORDER BY versao DESC LIMIT 1;
  IF NEW.versao <> coalesce(ultimo.versao, 0) + 1 THEN
    RAISE EXCEPTION 'Versão do previsto fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.versao = 1 AND NOT agora_cria THEN
    RAISE EXCEPTION 'O primeiro previsto entra junto do valor a receber, na mesma transação.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO c FROM public.fin_recebivel_calculo(NEW.recebivel_id);
  IF (NEW.taxa_id, NEW.taxa_versao, NEW.taxa_centavos, NEW.liquido_centavos, NEW.data_prevista)
       IS DISTINCT FROM (c.taxa_id, c.taxa_versao, c.taxa_centavos, c.liquido_centavos, c.data_prevista) THEN
    RAISE EXCEPTION 'O previsto é o que vale agora pela taxa cadastrada (a taxa, o líquido e a data).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.versao > 1 AND (NEW.taxa_id, NEW.taxa_versao) IS NOT DISTINCT FROM (ultimo.taxa_id, ultimo.taxa_versao) THEN
    RAISE EXCEPTION 'O previsto só muda quando a taxa cadastrada muda.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_recebivel_previsto_regra BEFORE INSERT ON fin_recebivel_previsto FOR EACH ROW EXECUTE FUNCTION fin_recebivel_previsto_regra();

-- O valor a receber nasce com o previsto (no fim da transação; antecipar com SET CONSTRAINTS ALL IMMEDIATE só antecipa a
-- recusa, e o previsto 1 depois, noutra transação, é recusado acima).
CREATE FUNCTION fin_recebivel_com_previsto() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_recebivel_previsto WHERE recebivel_id = NEW.id AND versao = 1) THEN
    RAISE EXCEPTION 'O valor a receber nasce com o previsto.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_recebivel_com_previsto AFTER INSERT ON fin_recebivel DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_recebivel_com_previsto();

-- ---------------------------------------------------------------- o que falta, tentativas e avisos (as tabelas gerais da 0219)

-- Desde quando as 24 horas do aviso "ainda não entrou" contam (os lançamentos de antes da 0229 entram na primeira volta, sem
-- aviso na hora). Uma linha só.
CREATE TABLE fin_recebivel_inicio (
  unica  boolean PRIMARY KEY DEFAULT true CHECK (unica),
  desde  timestamptz NOT NULL
);
INSERT INTO fin_recebivel_inicio (desde) VALUES (clock_timestamp());
CREATE TRIGGER fin_recebivel_inicio_imutavel BEFORE UPDATE OR DELETE ON fin_recebivel_inicio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_recebivel_inicio_sem_truncate BEFORE TRUNCATE ON fin_recebivel_inicio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O que falta de um lançamento: as vendas no cartão dele sem valor a receber, e os valores a receber dele com o previsto que
-- não é mais o que vale pelo cadastro. A conta cara (o cálculo de novo) só roda para o valor a receber em que uma versão do
-- cadastro GANHA da taxa usada (a mesma escolha de fin_taxa_do_dia: vale no dia da venda e o previsto está sem taxa, ou é de uma
-- regra da bandeira e a usada é a de todas, ou é da mesma regra com o "vale a partir de" mais recente ou, no mesmo dia, mais
-- nova); o CASE obriga a ordem (revisão do PR 785, B1). A mesma conta do worker (`desatualizado`, financeiro-valores-a-receber.ts).
CREATE FUNCTION fin_recebivel_pendentes(lancamento bigint) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (SELECT count(*) FROM public.fin_recebivel_fato f WHERE f.lancamento_id = lancamento
            AND NOT EXISTS (SELECT 1 FROM public.fin_recebivel r WHERE r.fato = f.fato AND r.fato_id = f.fato_id))::integer
    + (SELECT count(*) FROM public.fin_recebivel r
         CROSS JOIN LATERAL (SELECT x.taxa_id, x.taxa_versao FROM public.fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
       WHERE r.lancamento_id = lancamento
         AND CASE WHEN EXISTS (SELECT 1 FROM public.fin_taxa t JOIN public.fin_taxa_versao v ON v.taxa_id = t.id
                WHERE t.unidade_id = r.unidade_id AND t.maquininha = r.maquininha AND t.forma = r.forma
                  AND (t.bandeira IS NULL OR t.bandeira = r.bandeira) AND v.vigente_desde <= r.dia_da_venda
                  AND (a.taxa_id IS NULL
                    OR (t.bandeira IS NOT NULL AND (SELECT u.bandeira FROM public.fin_taxa u WHERE u.id = a.taxa_id) IS NULL)
                    OR (t.id = a.taxa_id AND (v.vigente_desde, v.versao) > (SELECT w.vigente_desde, w.versao FROM public.fin_taxa_versao w WHERE w.taxa_id = a.taxa_id AND w.versao = a.taxa_versao))))
           THEN NOT EXISTS (SELECT 1 FROM public.fin_recebivel_calculo(r.id) c WHERE (c.taxa_id, c.taxa_versao) IS NOT DISTINCT FROM (a.taxa_id, a.taxa_versao))
           ELSE false END)::integer
$$;

ALTER TABLE fin_automatico_tentativa DROP CONSTRAINT fin_automatico_tentativa_origem_check;
ALTER TABLE fin_automatico_tentativa ADD CONSTRAINT fin_automatico_tentativa_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia', 'recebivel'));
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_origem_check;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste', 'sem_caixa_dia', 'recebivel'));
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_demora;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_demora CHECK (tipo <> 'demora' OR origem IN ('motoboy_conta', 'sem_caixa_dia', 'recebivel'));

-- Os avisos dos valores a receber de um lançamento ('falha': 3 tentativas com erro; 'demora': 24 horas sem entrar) saem
-- sozinhos quando nada mais falta daquele lançamento (o worker continua tentando: não há valor a receber lançado à mão). O de
-- demora sai também quando vem o das 3 falhas.
CREATE FUNCTION fin_recebivel_aviso_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    CASE WHEN public.fin_recebivel_pendentes(d.alvo) = 0 THEN
      greatest(d.em, (SELECT max(x.em) FROM public.fin_recebivel r JOIN public.fin_recebivel_previsto x ON x.recebivel_id = r.id WHERE r.lancamento_id = d.alvo)) END,
    (SELECT f.em FROM public.fin_automatico_aviso f WHERE d.tipo = 'demora' AND f.origem = d.origem AND f.alvo = d.alvo AND f.tipo = 'falha' AND f.em >= d.em))
  FROM public.fin_automatico_aviso d WHERE d.aviso_id = aviso AND d.origem = 'recebivel'
$$;
