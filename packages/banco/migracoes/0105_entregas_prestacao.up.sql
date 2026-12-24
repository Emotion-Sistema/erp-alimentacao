-- 0105: E29 Entregas, parte 3 (decisão 0073; RC-14, "Prestação de contas"). Regra crítica de DINHEIRO: tudo em centavos
-- inteiros, só de inserção (RC-17; ajuste é movimento novo, nunca UPDATE). Só adiciona: nenhuma tabela existente muda.
-- Reversível (0105 down).
--
-- 1. A regra de quanto o motoboy recebe (H19, respondida em 24/12/2026: os sócios decidem na gestão). Nasce VAZIA: sem nenhuma versão,
--    vale "a definir". Os sócios (e o programador) cadastram na gestão; cada salvar é uma versão nova que vale desde aquele
--    instante (como as regras do Clube). Formatos possíveis, só como opção de cadastro, sem valor nenhum preenchido aqui:
--      a_definir    nada definido: a prestação mostra as entregas, mas o valor devido fica "a definir" e nada é lançado;
--      por_entrega  um valor fixo por entrega (e se a tentativa não entregue também conta);
--      por_bairro   um valor por bairro da área de entrega (e se a não entregue também conta);
--      diaria       um valor por dia trabalhado (uma vez por motoboy por dia da loja, na primeira prestação do dia).
-- 2. A prestação de contas (por saída ou no fim do turno): a versão da regra que valeu fica GRAVADA nela, com o valor de cada
--    entrega, o total pela regra, a diferença (só com justificativa) e o valor devido; quem fechou e quando.
--    Uma entrega entra numa prestação só (chave primária). Fechar duas vezes com a mesma chave devolve a mesma.
--    O total é conferido pelo banco no fim da transação (gatilho adiado): soma das entregas + diárias = total pela regra.
-- 3. Horas: só as gravadas pelo servidor (o `em` dos passos da entrega e o `fechada_em` daqui), nunca a hora vinda do
--    aparelho do motoboy (a parte 2 grava a hora do toque sem sinal à parte; a prestação não a usa).
-- 4. Ninguém fecha a própria prestação (quem tem os cargos Motoboy e Caixa não confere as próprias entregas).
-- 5. Ordem única de travas do projeto (revisão do PR 399): pedido -> saída -> entrega; a prestação depois. O gatilho do item
--    trava o pedido e depois a entrega, na mesma ordem do domínio.
-- Não marca Pago de pedido nenhum (pagar na entrega está desligado; o dinheiro com o motoboy é a parte 5).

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
-- A vigente da unidade: a de maior id (cada salvar vale desde agora; não há troca agendada).
CREATE INDEX entrega_regra_versao_vigente ON entrega_regra_versao (unidade_id, id DESC);

-- O valor de cada bairro (só no formato por_bairro), gravado junto com a versão, na mesma transação.
CREATE TABLE entrega_regra_bairro (
  versao_id       integer NOT NULL REFERENCES entrega_regra_versao (id),
  bairro_id       integer NOT NULL REFERENCES loja_online_bairro (id),
  valor_centavos  integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000),
  PRIMARY KEY (versao_id, bairro_id)
);

-- A vigente agora (nula: nenhuma regra cadastrada, "a definir").
CREATE FUNCTION entrega_regra_vigente(p_unidade integer) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM entrega_regra_versao v WHERE v.unidade_id = p_unidade ORDER BY v.id DESC LIMIT 1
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

-- ---------------------------------------------------------------- 2. a prestação de contas

CREATE TABLE entrega_prestacao (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id           integer NOT NULL REFERENCES unidade (id),
  motoboy_id           integer NOT NULL REFERENCES usuario (id),
  -- Por saída (a saída inteira terminou) ou no fim do turno (tudo o que ele terminou e ainda não prestou).
  modo                 text NOT NULL CHECK (modo IN ('saida', 'turno')),
  saida_id             integer REFERENCES entrega_saida (id),
  -- A versão da regra que valeu (nula: nenhuma regra cadastrada ainda, "a definir").
  regra_versao_id      integer REFERENCES entrega_regra_versao (id),
  -- Pela regra: a soma das entregas e das diárias. Nulo: "a definir" (regra a definir, ou um bairro sem valor).
  pela_regra_centavos  integer CHECK (pela_regra_centavos BETWEEN 0 AND 10000000),
  -- A diferença combinada na conferência (positiva ou negativa), só com justificativa; só quando há valor pela regra.
  diferenca_centavos   integer NOT NULL DEFAULT 0 CHECK (diferenca_centavos BETWEEN -1000000 AND 1000000),
  -- O que a casa deve ao motoboy por esta prestação (pela regra + diferença). Nulo: "a definir" (não gera lançamento).
  devido_centavos      integer CHECK (devido_centavos BETWEEN 0 AND 10000000),
  justificativa        text CHECK (char_length(justificativa) BETWEEN 10 AND 300 AND justificativa !~ '[[:cntrl:]]' AND justificativa = btrim(justificativa)),
  -- Idempotência do toque "Fechar a prestação" (o mesmo toque repetido ou reenviado devolve a mesma prestação).
  chave                uuid NOT NULL,
  fechada_por          integer NOT NULL REFERENCES usuario (id),
  fechada_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_prestacao_chave UNIQUE (chave),
  CONSTRAINT entrega_prestacao_modo CHECK ((modo = 'saida') = (saida_id IS NOT NULL)),
  CONSTRAINT entrega_prestacao_a_definir CHECK ((pela_regra_centavos IS NULL) = (devido_centavos IS NULL)),
  CONSTRAINT entrega_prestacao_conta CHECK (devido_centavos IS NULL OR devido_centavos = pela_regra_centavos + diferenca_centavos),
  CONSTRAINT entrega_prestacao_sem_valor_sem_diferenca CHECK (pela_regra_centavos IS NOT NULL OR diferenca_centavos = 0),
  -- Diferença só com justificativa (RC-14: "Diferença exige justificativa e fica registrada").
  CONSTRAINT entrega_prestacao_justificativa CHECK (diferenca_centavos = 0 OR justificativa IS NOT NULL),
  -- Ninguém fecha a própria prestação (a mesma pessoa pode ter os cargos Motoboy e Caixa).
  CONSTRAINT entrega_prestacao_nao_a_propria CHECK (fechada_por <> motoboy_id)
);
CREATE INDEX entrega_prestacao_unidade ON entrega_prestacao (unidade_id, fechada_em DESC);
CREATE INDEX entrega_prestacao_motoboy ON entrega_prestacao (motoboy_id, fechada_em DESC);

-- Cada entrega da prestação, com o valor dela pela regra gravada (nulo: "a definir"). Uma entrega, uma prestação só.
CREATE TABLE entrega_prestacao_item (
  entrega_id      integer PRIMARY KEY REFERENCES entrega (id),
  prestacao_id    integer NOT NULL REFERENCES entrega_prestacao (id),
  resultado       text NOT NULL CHECK (resultado IN ('entregue', 'nao_entregue', 'cancelada')),
  bairro_id       integer REFERENCES loja_online_bairro (id),
  valor_centavos  integer CHECK (valor_centavos BETWEEN 0 AND 100000)
);
CREATE INDEX entrega_prestacao_item_prestacao ON entrega_prestacao_item (prestacao_id);

-- A diária (formato diaria): uma por motoboy por dia da loja, na primeira prestação do dia que tem uma saída daquele dia.
CREATE TABLE entrega_prestacao_diaria (
  unidade_id      integer NOT NULL REFERENCES unidade (id),
  motoboy_id      integer NOT NULL REFERENCES usuario (id),
  dia             date NOT NULL,
  prestacao_id    integer NOT NULL REFERENCES entrega_prestacao (id),
  valor_centavos  integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 1000000),
  PRIMARY KEY (unidade_id, motoboy_id, dia)
);
CREATE INDEX entrega_prestacao_diaria_prestacao ON entrega_prestacao_diaria (prestacao_id);

-- A prestação: a regra gravada é a vigente agora (outra regra salva no meio: recusa; a tela confere de novo); a saída é da
-- unidade e do motoboy.
CREATE FUNCTION entrega_prestacao_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.regra_versao_id IS DISTINCT FROM entrega_regra_vigente(NEW.unidade_id) THEN
    RAISE EXCEPTION 'entrega_prestacao: a regra do motoboy mudou agora; confira de novo' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.saida_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM entrega_saida s WHERE s.id = NEW.saida_id AND s.unidade_id = NEW.unidade_id AND s.motoboy_id = NEW.motoboy_id
  ) THEN
    RAISE EXCEPTION 'entrega_prestacao: a saída não é deste motoboy' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_confere BEFORE INSERT ON entrega_prestacao FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_confere();

-- O valor de uma entrega pela versão da regra (nulo: "a definir"). A mesma conta do domínio.
CREATE FUNCTION entrega_valor_pela_regra(p_versao integer, p_resultado text, p_bairro integer) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v entrega_regra_versao%ROWTYPE;
  v_conta boolean;
BEGIN
  IF p_versao IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v FROM entrega_regra_versao WHERE id = p_versao;
  IF v.formato = 'a_definir' THEN RETURN NULL; END IF;
  IF v.formato = 'diaria' THEN RETURN 0; END IF;
  v_conta := p_resultado = 'entregue' OR v.conta_nao_entregue;
  IF NOT v_conta THEN RETURN 0; END IF;
  IF v.formato = 'por_entrega' THEN RETURN v.por_entrega_centavos; END IF;
  RETURN (SELECT b.valor_centavos FROM entrega_regra_bairro b WHERE b.versao_id = p_versao AND b.bairro_id = p_bairro);
END $$;

-- Cada entrega da prestação: gravada na mesma transação da prestação; do motoboy e da unidade dela (e da saída, no modo
-- saída); terminada (entregue, não entregue, ou o pedido cancelado com ele na rua); o resultado, o bairro e o valor batem
-- com a regra gravada. Trava o pedido e depois a entrega (a ordem única de travas).
CREATE FUNCTION entrega_prestacao_item_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  p entrega_prestacao%ROWTYPE;
  v_xmin xid;
  v_pedido integer;
  v_saida integer;
  v_unidade integer;
  v_motoboy integer;
  v_fim text;
  v_saiu boolean;
  v_cancelado boolean;
  v_resultado text;
  v_bairro integer;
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
  SELECT x.tipo INTO v_fim FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada');
  v_saiu := EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo = 'saiu');
  v_cancelado := EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = v_pedido AND f.situacao = 'cancelado');
  v_resultado := CASE WHEN v_fim IN ('entregue', 'nao_entregue') THEN v_fim WHEN v_fim IS NULL AND v_saiu AND v_cancelado THEN 'cancelada' END;
  IF v_resultado IS NULL THEN
    RAISE EXCEPTION 'entrega_prestacao: a entrega não terminou na rua' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.resultado IS DISTINCT FROM v_resultado THEN
    RAISE EXCEPTION 'entrega_prestacao: o resultado da entrega não confere' USING ERRCODE = 'check_violation';
  END IF;
  SELECT o.bairro_id INTO v_bairro FROM loja_pedido o WHERE o.pedido_id = v_pedido;
  IF NEW.bairro_id IS DISTINCT FROM v_bairro THEN
    RAISE EXCEPTION 'entrega_prestacao: o bairro da entrega não confere' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.valor_centavos IS DISTINCT FROM entrega_valor_pela_regra(p.regra_versao_id, v_resultado, v_bairro) THEN
    RAISE EXCEPTION 'entrega_prestacao: o valor da entrega não confere com a regra gravada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_item_confere BEFORE INSERT ON entrega_prestacao_item FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_item_confere();

-- A diária: na mesma transação da prestação, com a regra diária gravada nela e o valor dela.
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
  IF NOT EXISTS (SELECT 1 FROM entrega_regra_versao v WHERE v.id = p.regra_versao_id AND v.formato = 'diaria' AND v.diaria_centavos = NEW.valor_centavos) THEN
    RAISE EXCEPTION 'entrega_prestacao: a diária não confere com a regra gravada' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_prestacao_diaria_confere BEFORE INSERT ON entrega_prestacao_diaria FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_diaria_confere();

-- No fim da transação: a prestação tem ao menos uma entrega; o total pela regra é a soma das entregas e das diárias (nulo se
-- alguma entrega está "a definir"); no modo saída, nenhuma entrega da saída ficou na rua ou de fora.
CREATE FUNCTION entrega_prestacao_soma_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  -- A mesma função nas três tabelas: o número da prestação vem do campo de cada uma.
  v_id integer := (to_jsonb(NEW) ->> CASE TG_TABLE_NAME WHEN 'entrega_prestacao' THEN 'id' ELSE 'prestacao_id' END)::integer;
  p entrega_prestacao%ROWTYPE;
  v_itens integer;
  v_nulos integer;
  v_soma bigint;
  v_diarias bigint;
  v_formato text;
  v_esperado bigint;
BEGIN
  SELECT * INTO p FROM entrega_prestacao WHERE id = v_id;
  SELECT count(*), count(*) FILTER (WHERE valor_centavos IS NULL), coalesce(sum(valor_centavos), 0)
    INTO v_itens, v_nulos, v_soma FROM entrega_prestacao_item WHERE prestacao_id = v_id;
  SELECT coalesce(sum(valor_centavos), 0) INTO v_diarias FROM entrega_prestacao_diaria WHERE prestacao_id = v_id;
  SELECT formato INTO v_formato FROM entrega_regra_versao WHERE id = p.regra_versao_id;
  IF v_itens = 0 THEN
    RAISE EXCEPTION 'entrega_prestacao: prestação sem nenhuma entrega' USING ERRCODE = 'check_violation';
  END IF;
  v_esperado := CASE WHEN v_formato IS NULL OR v_formato = 'a_definir' OR v_nulos > 0 THEN NULL ELSE v_soma + v_diarias END;
  IF p.pela_regra_centavos IS DISTINCT FROM v_esperado THEN
    RAISE EXCEPTION 'entrega_prestacao: o total pela regra não é a soma das entregas' USING ERRCODE = 'check_violation';
  END IF;
  IF v_formato IS DISTINCT FROM 'diaria' AND v_diarias > 0 THEN
    RAISE EXCEPTION 'entrega_prestacao: diária sem a regra diária' USING ERRCODE = 'check_violation';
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
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER entrega_prestacao_soma AFTER INSERT ON entrega_prestacao DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();
CREATE CONSTRAINT TRIGGER entrega_prestacao_item_soma AFTER INSERT ON entrega_prestacao_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();
CREATE CONSTRAINT TRIGGER entrega_prestacao_diaria_soma AFTER INSERT ON entrega_prestacao_diaria DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION entrega_prestacao_soma_confere();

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

-- O worker não grava nada disto (a mesma regra fica em papeis-regras.ts, aplicada a cada implantação); só a gestão grava.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON entrega_regra_versao, entrega_regra_bairro, entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria FROM erp_worker;
  END IF;
END $$;
