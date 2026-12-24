-- 0105: E29 Entregas, parte 3 (decisão 0073; RC-14, "Prestação de contas"). Regra crítica de DINHEIRO: tudo em centavos
-- inteiros, só de inserção (RC-17; ajuste é movimento novo, nunca UPDATE). Só adiciona: nenhuma tabela existente muda.
-- Reversível (0105 down), e a volta é recusada se houver qualquer linha (o histórico não se perde em silêncio).
--
-- 1. A regra de quanto o motoboy recebe (H19, respondida em 24/12/2026: os sócios decidem na gestão). Nasce VAZIA: sem nenhuma
--    versão, vale "a definir". Cada salvar é uma versão nova que vale desde aquele instante (hora do servidor). Formatos, só
--    como opção de cadastro, sem valor nenhum preenchido aqui:
--      a_definir    nada definido: a prestação confere as entregas, o valor fica "a definir";
--      por_entrega  um valor fixo por entrega (e se a tentativa não entregue também conta);
--      por_bairro   um valor por bairro da área de entrega (e se a não entregue também conta);
--      diaria       um valor por dia trabalhado (uma vez por motoboy por dia da loja).
-- 2. A prestação de contas (o caixa, por saída ou no fim do turno) confere e fecha as ENTREGAS, sem valores (RC-12: o caixa não
--    vê nem lança dinheiro; revisão do PR 409, M1). O valor de cada entrega é gravado pelo sistema com a versão da regra que
--    valia na hora do FIM daquela entrega (hora do servidor; M3); a diária, com a versão que valia no fim da primeira entrega
--    daquele dia. Uma entrega entra numa prestação só (chave primária). Fechar duas vezes com a mesma chave devolve a mesma.
-- 3. A diferença em dinheiro (a mais ou a menos) é um AJUSTE, gravado por quem cuida do financeiro (nunca o próprio motoboy),
--    com justificativa; só de inserção, um depois do outro; o devido nunca fica abaixo de zero.
-- 4. Horas: só as gravadas pelo servidor (o `em` dos passos, o `em` do fim do pedido e o `fechada_em` daqui), nunca a hora vinda
--    do aparelho do motoboy.
-- 5. Ninguém fecha a própria prestação nem ajusta a própria (a mesma pessoa pode ter os cargos Motoboy e Caixa).
-- 6. Ordem única de travas do projeto (revisão do PR 399): pedido -> saída -> entrega; depois a regra; depois a prestação.
-- Não marca Pago de pedido nenhum (o dinheiro com o motoboy é a parte 5).

-- ---------------------------------------------------------------- 1. a regra, em versões

CREATE TABLE entrega_regra_versao (
  id                    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id            integer NOT NULL REFERENCES unidade (id),
  formato               text NOT NULL CHECK (formato IN ('a_definir', 'por_entrega', 'por_bairro', 'diaria')),
  -- por_entrega: até R$ 1.000,00 por entrega.
  por_entrega_centavos  integer CHECK (por_entrega_centavos BETWEEN 1 AND 100000),
  -- diaria: até R$ 10.000,00 por dia.
  diaria_centavos       integer CHECK (diaria_centavos BETWEEN 1 AND 1000000),
  -- por_entrega e por_bairro: a tentativa que saiu e não foi entregue (ou o pedido cancelado com o motoboy na rua) também conta.
  conta_nao_entregue    boolean,
  criada_por            integer NOT NULL REFERENCES usuario (id),
  criada_em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_regra_versao_formato CHECK (
    (formato = 'a_definir' AND por_entrega_centavos IS NULL AND diaria_centavos IS NULL AND conta_nao_entregue IS NULL)
    OR (formato = 'por_entrega' AND por_entrega_centavos IS NOT NULL AND diaria_centavos IS NULL AND conta_nao_entregue IS NOT NULL)
    OR (formato = 'por_bairro' AND por_entrega_centavos IS NULL AND diaria_centavos IS NULL AND conta_nao_entregue IS NOT NULL)
    OR (formato = 'diaria' AND por_entrega_centavos IS NULL AND diaria_centavos IS NOT NULL AND conta_nao_entregue IS NULL))
);
CREATE INDEX entrega_regra_versao_vigente ON entrega_regra_versao (unidade_id, criada_em DESC, id DESC);

-- O valor de cada bairro (só no formato por_bairro), gravado junto com a versão, na mesma transação.
CREATE TABLE entrega_regra_bairro (
  versao_id       integer NOT NULL REFERENCES entrega_regra_versao (id),
  bairro_id       integer NOT NULL REFERENCES loja_online_bairro (id),
  valor_centavos  integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000),
  PRIMARY KEY (versao_id, bairro_id)
);

-- A versão que valia num instante (nula: nenhuma regra cadastrada até ali, "a definir").
CREATE FUNCTION entrega_regra_vigente_em(p_unidade integer, p_em timestamptz) RETURNS integer LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM entrega_regra_versao v WHERE v.unidade_id = p_unidade AND v.criada_em <= p_em ORDER BY v.criada_em DESC, v.id DESC LIMIT 1
$$;

-- O dia da loja (fuso da unidade) de um instante: o mesmo no domínio e no banco (a diária).
CREATE FUNCTION entrega_dia_da_loja(p_unidade integer, p_em timestamptz) RETURNS date LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (p_em AT TIME ZONE u.fuso_horario)::date FROM unidade u WHERE u.id = p_unidade
$$;

-- O bairro só na versão por_bairro, da mesma unidade, e só na transação que criou a versão (depois, nada muda o passado).
CREATE FUNCTION entrega_regra_bairro_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v entrega_regra_versao%ROWTYPE;
  v_xmin xid;
BEGIN
  SELECT * INTO v FROM entrega_regra_versao WHERE id = NEW.versao_id;
  SELECT x.xmin INTO v_xmin FROM entrega_regra_versao x WHERE x.id = NEW.versao_id;
  IF v.formato IS DISTINCT FROM 'por_bairro' THEN
    RAISE EXCEPTION 'entrega_regra: valor por bairro só na regra por bairro' USING ERRCODE = 'check_violation';
  END IF;
  IF v_xmin IS DISTINCT FROM pg_current_xact_id()::xid THEN
    RAISE EXCEPTION 'entrega_regra: a versão já foi gravada; salve uma versão nova' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_online_bairro b WHERE b.id = NEW.bairro_id AND b.unidade_id = v.unidade_id) THEN
    RAISE EXCEPTION 'entrega_regra: o bairro não é desta unidade' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_regra_bairro_confere BEFORE INSERT ON entrega_regra_bairro FOR EACH ROW EXECUTE FUNCTION entrega_regra_bairro_confere();

-- No fim da transação: a versão por bairro tem ao menos um bairro.
CREATE FUNCTION entrega_regra_versao_completa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.formato = 'por_bairro' AND NOT EXISTS (SELECT 1 FROM entrega_regra_bairro b WHERE b.versao_id = NEW.id) THEN
    RAISE EXCEPTION 'entrega_regra: a regra por bairro precisa do valor de ao menos um bairro' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER entrega_regra_versao_completa AFTER INSERT ON entrega_regra_versao DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_regra_versao_completa();

-- O valor de uma entrega por uma versão da regra (nulo: "a definir", ou bairro sem valor). A mesma conta do domínio.
CREATE FUNCTION entrega_valor_pela_regra(p_versao integer, p_resultado text, p_bairro integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v entrega_regra_versao%ROWTYPE;
BEGIN
  IF p_versao IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v FROM entrega_regra_versao WHERE id = p_versao;
  IF v.formato = 'a_definir' THEN RETURN NULL; END IF;
  IF v.formato = 'diaria' THEN RETURN 0; END IF;
  IF NOT (p_resultado = 'entregue' OR v.conta_nao_entregue) THEN RETURN 0; END IF;
  IF v.formato = 'por_entrega' THEN RETURN v.por_entrega_centavos; END IF;
  RETURN (SELECT b.valor_centavos FROM entrega_regra_bairro b WHERE b.versao_id = p_versao AND b.bairro_id = p_bairro);
END $$;

-- A versão que vale para uma entrega: a que valia no fim dela (M3). Se era por bairro e não tinha o valor do bairro da entrega
-- (M5), vale a primeira versão POR BAIRRO salva depois que traz o valor daquele bairro: é assim que os sócios destravam a
-- prestação (cadastram o bairro que faltava). Nunca uma versão de outro formato salva no meio (por entrega, diária): ela não
-- destrava (2ª rodada da revisão do PR 409). Sem nenhuma, fica a do fim (e o fechamento continua recusado).
CREATE FUNCTION entrega_regra_da_entrega(p_unidade integer, p_fim timestamptz, p_resultado text, p_bairro integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_versao integer := entrega_regra_vigente_em(p_unidade, p_fim);
  v_depois integer;
BEGIN
  IF v_versao IS NOT NULL AND entrega_valor_pela_regra(v_versao, p_resultado, p_bairro) IS NULL
     AND (SELECT formato FROM entrega_regra_versao WHERE id = v_versao) = 'por_bairro' THEN
    SELECT v.id INTO v_depois FROM entrega_regra_versao v
    WHERE v.unidade_id = p_unidade AND v.criada_em > p_fim AND v.formato = 'por_bairro'
      AND EXISTS (SELECT 1 FROM entrega_regra_bairro b WHERE b.versao_id = v.id AND b.bairro_id = p_bairro)
    ORDER BY v.criada_em, v.id LIMIT 1;
    RETURN coalesce(v_depois, v_versao);
  END IF;
  RETURN v_versao;
END $$;

-- A versão da diária de um motoboy num dia da loja: a da PRIMEIRA entrega daquele dia (pelo fim, hora do servidor) que caiu
-- numa versão diária, entre todas as entregas dele que terminaram na rua naquele dia, prestadas ou não (2ª rodada da revisão,
-- Q8: a saída da tarde prestada antes não muda o valor do dia).
CREATE FUNCTION entrega_versao_da_diaria(p_unidade integer, p_motoboy integer, p_dia date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.versao FROM (
    SELECT x.id, x.fim, entrega_regra_da_entrega(p_unidade, x.fim, x.resultado, x.bairro) AS versao FROM (
      SELECT e.id, o.bairro_id AS bairro,
        CASE WHEN f.tipo IN ('entregue', 'nao_entregue') THEN f.tipo WHEN f.tipo IS NULL AND pf.situacao = 'cancelado' THEN 'cancelada' END AS resultado,
        CASE WHEN f.tipo IN ('entregue', 'nao_entregue') THEN f.em WHEN f.tipo IS NULL AND pf.situacao = 'cancelado' THEN pf.em END AS fim
      FROM entrega e
      JOIN entrega_saida s ON s.id = e.saida_id AND s.unidade_id = p_unidade AND s.motoboy_id = p_motoboy
      JOIN entrega_evento sa ON sa.entrega_id = e.id AND sa.tipo = 'saiu'
      LEFT JOIN loja_pedido o ON o.pedido_id = e.pedido_id
      LEFT JOIN pedido_fim pf ON pf.pedido_id = e.pedido_id
      LEFT JOIN LATERAL (SELECT x.tipo, x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true
      WHERE entrega_dia_da_loja(p_unidade, sa.em) = p_dia
    ) x WHERE x.resultado IS NOT NULL
  ) r JOIN entrega_regra_versao v ON v.id = r.versao AND v.formato = 'diaria'
  ORDER BY r.fim, r.id LIMIT 1
$$;

-- ---------------------------------------------------------------- 2. a prestação de contas (as entregas, sem valores)

CREATE TABLE entrega_prestacao (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id   integer NOT NULL REFERENCES unidade (id),
  motoboy_id   integer NOT NULL REFERENCES usuario (id),
  -- Por saída (a saída inteira terminou) ou no fim do turno (tudo o que ele terminou e ainda não prestou, de qualquer data).
  modo         text NOT NULL CHECK (modo IN ('saida', 'turno')),
  saida_id     integer REFERENCES entrega_saida (id),
  -- Idempotência do toque "Fechar a prestação" (o mesmo toque repetido ou reenviado devolve a mesma prestação).
  chave        uuid NOT NULL,
  fechada_por  integer NOT NULL REFERENCES usuario (id),
  fechada_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_prestacao_chave UNIQUE (chave),
  CONSTRAINT entrega_prestacao_modo CHECK ((modo = 'saida') = (saida_id IS NOT NULL)),
  -- Ninguém fecha a própria prestação (a mesma pessoa pode ter os cargos Motoboy e Caixa).
  CONSTRAINT entrega_prestacao_nao_a_propria CHECK (fechada_por <> motoboy_id)
);
CREATE INDEX entrega_prestacao_unidade ON entrega_prestacao (unidade_id, fechada_em DESC);
CREATE INDEX entrega_prestacao_motoboy ON entrega_prestacao (motoboy_id, fechada_em DESC);

-- Cada entrega da prestação, com o resultado, as horas do servidor (Saí e fim), a versão da regra que valia no fim e o valor
-- por ela (nulo só com a regra "a definir"; bairro sem valor numa regra por bairro é recusado). Uma entrega, uma prestação só.
CREATE TABLE entrega_prestacao_item (
  entrega_id       integer PRIMARY KEY REFERENCES entrega (id),
  prestacao_id     integer NOT NULL REFERENCES entrega_prestacao (id),
  resultado        text NOT NULL CHECK (resultado IN ('entregue', 'nao_entregue', 'cancelada')),
  bairro_id        integer REFERENCES loja_online_bairro (id),
  saiu_em          timestamptz NOT NULL,
  fim_em           timestamptz NOT NULL,
  regra_versao_id  integer REFERENCES entrega_regra_versao (id),
  valor_centavos   integer CHECK (valor_centavos BETWEEN 0 AND 100000)
);
CREATE INDEX entrega_prestacao_item_prestacao ON entrega_prestacao_item (prestacao_id);

-- A diária (formato diaria): uma por motoboy por dia da loja (o dia do Saí), com a versão que valia no fim da primeira entrega
-- daquele dia, na primeira prestação que tem uma entrega daquele dia.
CREATE TABLE entrega_prestacao_diaria (
  unidade_id       integer NOT NULL REFERENCES unidade (id),
  motoboy_id       integer NOT NULL REFERENCES usuario (id),
  dia              date NOT NULL,
  prestacao_id     integer NOT NULL REFERENCES entrega_prestacao (id),
  regra_versao_id  integer NOT NULL REFERENCES entrega_regra_versao (id),
  valor_centavos   integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 1000000),
  PRIMARY KEY (unidade_id, motoboy_id, dia)
);
CREATE INDEX entrega_prestacao_diaria_prestacao ON entrega_prestacao_diaria (prestacao_id);

-- ---------------------------------------------------------------- 3. o ajuste (a diferença em dinheiro, do financeiro)

CREATE TABLE entrega_prestacao_ajuste (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prestacao_id        integer NOT NULL REFERENCES entrega_prestacao (id),
  -- A mais (positivo) ou a menos (negativo), até R$ 10.000,00.
  diferenca_centavos  integer NOT NULL CONSTRAINT entrega_prestacao_ajuste_valor CHECK (diferenca_centavos <> 0 AND diferenca_centavos BETWEEN -1000000 AND 1000000),
  -- Ao menos 10 letras de verdade: sem contar espaços, invisíveis (também os preenchimentos coreanos U+115F, U+1160, U+3164,
  -- U+FFA0 e o braille vazio U+2800), números nem pontuação (o domínio conta as letras do mesmo jeito).
  justificativa       text NOT NULL CONSTRAINT entrega_prestacao_ajuste_justificativa CHECK (
    char_length(justificativa) <= 300 AND justificativa !~ '[[:cntrl:]]' AND justificativa = btrim(justificativa)
    AND char_length(regexp_replace(justificativa, '[[:space:][:punct:][:digit:]\u00a0\u00ad\u115f\u1160\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufeff\uffa0]', '', 'g')) >= 10),
  -- Idempotência do toque "Registrar a diferença" (repetir não grava outra).
  chave               uuid NOT NULL CONSTRAINT entrega_prestacao_ajuste_chave UNIQUE,
  por                 integer NOT NULL REFERENCES usuario (id),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX entrega_prestacao_ajuste_prestacao ON entrega_prestacao_ajuste (prestacao_id, id);

-- A prestação: a saída é da unidade e do motoboy.
CREATE FUNCTION entrega_prestacao_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.saida_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM entrega_saida s WHERE s.id = NEW.saida_id AND s.unidade_id = NEW.unidade_id AND s.motoboy_id = NEW.motoboy_id
  ) THEN
    RAISE EXCEPTION 'entrega_prestacao: a saída não é deste motoboy' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_confere BEFORE INSERT ON entrega_prestacao FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_confere();

-- Cada entrega da prestação: gravada na mesma transação da prestação; do motoboy e da unidade dela (e da saída, no modo
-- saída); terminada na rua; o resultado, o bairro, as horas, a versão da regra (a que valia no fim) e o valor conferem. Bairro
-- sem valor numa regra por bairro: recusado (revisão do PR 409, M5). Trava o pedido e depois a entrega (a ordem única).
CREATE FUNCTION entrega_prestacao_item_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p entrega_prestacao%ROWTYPE;
  v_xmin xid;
  v_pedido integer;
  v_saida integer;
  v_unidade integer;
  v_motoboy integer;
  v_fim text;
  v_fim_em timestamptz;
  v_saiu timestamptz;
  v_cancelado_em timestamptz;
  v_resultado text;
  v_bairro integer;
  v_versao integer;
  v_formato text;
  v_valor integer;
BEGIN
  SELECT * INTO p FROM entrega_prestacao WHERE id = NEW.prestacao_id;
  SELECT x.xmin INTO v_xmin FROM entrega_prestacao x WHERE x.id = NEW.prestacao_id;
  IF v_xmin IS DISTINCT FROM pg_current_xact_id()::xid THEN
    RAISE EXCEPTION 'entrega_prestacao: a prestação já foi fechada; nada entra nela depois' USING ERRCODE = 'check_violation';
  END IF;
  SELECT e.pedido_id, e.saida_id INTO v_pedido, v_saida FROM entrega e WHERE e.id = NEW.entrega_id;
  PERFORM 1 FROM pedido WHERE id = v_pedido FOR UPDATE;
  SELECT s.unidade_id, s.motoboy_id INTO v_unidade, v_motoboy
  FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = NEW.entrega_id FOR UPDATE OF e;
  IF v_unidade IS DISTINCT FROM p.unidade_id OR v_motoboy IS DISTINCT FROM p.motoboy_id THEN
    RAISE EXCEPTION 'entrega_prestacao: a entrega não é deste motoboy' USING ERRCODE = 'check_violation';
  END IF;
  IF p.modo = 'saida' AND v_saida IS DISTINCT FROM p.saida_id THEN
    RAISE EXCEPTION 'entrega_prestacao: a entrega não é desta saída' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.tipo, x.em INTO v_fim, v_fim_em FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada');
  SELECT x.em INTO v_saiu FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo = 'saiu';
  SELECT f.em INTO v_cancelado_em FROM pedido_fim f WHERE f.pedido_id = v_pedido AND f.situacao = 'cancelado';
  IF v_fim IN ('entregue', 'nao_entregue') THEN
    v_resultado := v_fim;
  ELSIF v_fim IS NULL AND v_saiu IS NOT NULL AND v_cancelado_em IS NOT NULL THEN
    v_resultado := 'cancelada';
    v_fim_em := v_cancelado_em;
  END IF;
  IF v_resultado IS NULL THEN
    RAISE EXCEPTION 'entrega_prestacao: a entrega não terminou na rua' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.resultado IS DISTINCT FROM v_resultado OR NEW.saiu_em IS DISTINCT FROM v_saiu OR NEW.fim_em IS DISTINCT FROM v_fim_em THEN
    RAISE EXCEPTION 'entrega_prestacao: o resultado ou as horas da entrega não conferem' USING ERRCODE = 'check_violation';
  END IF;
  SELECT o.bairro_id INTO v_bairro FROM loja_pedido o WHERE o.pedido_id = v_pedido;
  IF NEW.bairro_id IS DISTINCT FROM v_bairro THEN
    RAISE EXCEPTION 'entrega_prestacao: o bairro da entrega não confere' USING ERRCODE = 'check_violation';
  END IF;
  v_versao := entrega_regra_da_entrega(p.unidade_id, v_fim_em, v_resultado, v_bairro);
  IF NEW.regra_versao_id IS DISTINCT FROM v_versao THEN
    RAISE EXCEPTION 'entrega_prestacao: a versão da regra não é a que valia no fim da entrega' USING ERRCODE = 'check_violation';
  END IF;
  SELECT formato INTO v_formato FROM entrega_regra_versao WHERE id = v_versao;
  v_valor := entrega_valor_pela_regra(v_versao, v_resultado, v_bairro);
  IF v_formato = 'por_bairro' AND v_valor IS NULL THEN
    RAISE EXCEPTION 'entrega_prestacao_falta_bairro: o bairro da entrega não tem valor na regra' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.valor_centavos IS DISTINCT FROM v_valor THEN
    RAISE EXCEPTION 'entrega_prestacao: o valor da entrega não confere com a regra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_item_confere BEFORE INSERT ON entrega_prestacao_item FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_item_confere();

-- A diária: na mesma transação da prestação, deste motoboy, com uma versão diária e o valor dela.
CREATE FUNCTION entrega_prestacao_diaria_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p entrega_prestacao%ROWTYPE;
  v_xmin xid;
BEGIN
  SELECT * INTO p FROM entrega_prestacao WHERE id = NEW.prestacao_id;
  SELECT x.xmin INTO v_xmin FROM entrega_prestacao x WHERE x.id = NEW.prestacao_id;
  IF v_xmin IS DISTINCT FROM pg_current_xact_id()::xid THEN
    RAISE EXCEPTION 'entrega_prestacao: a prestação já foi fechada; nada entra nela depois' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.unidade_id IS DISTINCT FROM p.unidade_id OR NEW.motoboy_id IS DISTINCT FROM p.motoboy_id THEN
    RAISE EXCEPTION 'entrega_prestacao: a diária não é deste motoboy' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM entrega_regra_versao v WHERE v.id = NEW.regra_versao_id AND v.formato = 'diaria' AND v.diaria_centavos = NEW.valor_centavos) THEN
    RAISE EXCEPTION 'entrega_prestacao: a diária não confere com a regra' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_diaria_confere BEFORE INSERT ON entrega_prestacao_diaria FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_diaria_confere();

-- No fim da transação: a prestação tem ao menos uma entrega; no modo saída, nenhuma entrega da saída ficou na rua ou de fora;
-- cada diária é de um dia (do Saí) de uma entrega da prestação numa versão diária (revisão do PR 409, B1), com a versão da
-- primeira entrega daquele dia (todas as prestações; `entrega_versao_da_diaria`); e todo dia com
-- entrega numa versão diária tem a diária (nesta prestação ou numa anterior).
CREATE FUNCTION entrega_prestacao_soma_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id integer := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'entrega_prestacao' THEN 'id' ELSE 'prestacao_id' END)::integer;
  p entrega_prestacao%ROWTYPE;
BEGIN
  SELECT * INTO p FROM entrega_prestacao WHERE id = v_id;
  IF NOT EXISTS (SELECT 1 FROM entrega_prestacao_item WHERE prestacao_id = v_id) THEN
    RAISE EXCEPTION 'entrega_prestacao: prestação sem nenhuma entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF p.modo = 'saida' AND EXISTS (
    SELECT 1 FROM entrega e WHERE e.saida_id = p.saida_id
      AND NOT EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.entrega_id = e.id)
      AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'tirada')
      AND (EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu')
           OR NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = e.pedido_id))
  ) THEN
    RAISE EXCEPTION 'entrega_prestacao: a saída ainda tem entrega na rua ou fora da prestação' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM entrega_prestacao_diaria d WHERE d.prestacao_id = v_id
      AND (NOT EXISTS (SELECT 1 FROM entrega_prestacao_item i JOIN entrega_regra_versao v ON v.id = i.regra_versao_id AND v.formato = 'diaria'
                       WHERE i.prestacao_id = v_id AND entrega_dia_da_loja(p.unidade_id, i.saiu_em) = d.dia)
           OR d.regra_versao_id IS DISTINCT FROM entrega_versao_da_diaria(p.unidade_id, p.motoboy_id, d.dia))
  ) THEN
    RAISE EXCEPTION 'entrega_prestacao: diária de um dia sem entrega nesta prestação' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM entrega_prestacao_item i JOIN entrega_regra_versao v ON v.id = i.regra_versao_id AND v.formato = 'diaria'
    WHERE i.prestacao_id = v_id
      AND NOT EXISTS (SELECT 1 FROM entrega_prestacao_diaria d WHERE d.unidade_id = p.unidade_id AND d.motoboy_id = p.motoboy_id
                        AND d.dia = entrega_dia_da_loja(p.unidade_id, i.saiu_em))
  ) THEN
    RAISE EXCEPTION 'entrega_prestacao: dia com entrega na regra diária sem a diária' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER entrega_prestacao_soma AFTER INSERT ON entrega_prestacao DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();
CREATE CONSTRAINT TRIGGER entrega_prestacao_item_soma AFTER INSERT ON entrega_prestacao_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();
CREATE CONSTRAINT TRIGGER entrega_prestacao_diaria_soma AFTER INSERT ON entrega_prestacao_diaria DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();

-- O ajuste: a prestação travada (um ajuste depois do outro); quem ajusta não é o motoboy da prestação; só com o valor pela
-- regra definido (nenhuma entrega "a definir"); a soma das diferenças vai até R$ 10.000,00 para mais ou para menos; o devido
-- (entregas + diárias + ajustes) nunca fica abaixo de zero.
CREATE FUNCTION entrega_prestacao_ajuste_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p entrega_prestacao%ROWTYPE;
  v_devido bigint;
BEGIN
  SELECT * INTO p FROM entrega_prestacao WHERE id = NEW.prestacao_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'entrega_prestacao_ajuste: prestação não encontrada' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.por = p.motoboy_id THEN
    RAISE EXCEPTION 'entrega_prestacao_ajuste_nao_a_propria: ninguém ajusta a própria prestação' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id AND i.valor_centavos IS NULL) THEN
    RAISE EXCEPTION 'entrega_prestacao_ajuste_a_definir: o valor pela regra está a definir' USING ERRCODE = 'check_violation';
  END IF;
  v_devido := (SELECT coalesce(sum(i.valor_centavos), 0) FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id)
            + (SELECT coalesce(sum(d.valor_centavos), 0) FROM entrega_prestacao_diaria d WHERE d.prestacao_id = p.id)
            + (SELECT coalesce(sum(a.diferenca_centavos), 0) FROM entrega_prestacao_ajuste a WHERE a.prestacao_id = p.id)
            + NEW.diferenca_centavos;
  IF abs((SELECT coalesce(sum(a.diferenca_centavos), 0) FROM entrega_prestacao_ajuste a WHERE a.prestacao_id = p.id) + NEW.diferenca_centavos) > 1000000 THEN
    RAISE EXCEPTION 'entrega_prestacao_ajuste_teto: a soma das diferenças passaria de R$ 10.000,00' USING ERRCODE = 'check_violation';
  END IF;
  IF v_devido < 0 THEN
    RAISE EXCEPTION 'entrega_prestacao_ajuste_negativo: o devido ficaria abaixo de zero' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_ajuste_confere BEFORE INSERT ON entrega_prestacao_ajuste FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_ajuste_confere();

-- ---------------------------------------------------------------- só de inserção (RC-17)

CREATE TRIGGER entrega_regra_versao_imutavel BEFORE UPDATE OR DELETE ON entrega_regra_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_regra_versao_sem_truncate BEFORE TRUNCATE ON entrega_regra_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_regra_bairro_imutavel BEFORE UPDATE OR DELETE ON entrega_regra_bairro FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_regra_bairro_sem_truncate BEFORE TRUNCATE ON entrega_regra_bairro FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_imutavel BEFORE UPDATE OR DELETE ON entrega_prestacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_sem_truncate BEFORE TRUNCATE ON entrega_prestacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_item_imutavel BEFORE UPDATE OR DELETE ON entrega_prestacao_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_item_sem_truncate BEFORE TRUNCATE ON entrega_prestacao_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_diaria_imutavel BEFORE UPDATE OR DELETE ON entrega_prestacao_diaria FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_diaria_sem_truncate BEFORE TRUNCATE ON entrega_prestacao_diaria FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_ajuste_imutavel BEFORE UPDATE OR DELETE ON entrega_prestacao_ajuste FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_prestacao_ajuste_sem_truncate BEFORE TRUNCATE ON entrega_prestacao_ajuste FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O worker não grava nada disto (a mesma regra fica em papeis-regras.ts, aplicada a cada implantação); só a gestão grava.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON entrega_regra_versao, entrega_regra_bairro, entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria,
      entrega_prestacao_ajuste FROM erp_worker;
  END IF;
END $$;
