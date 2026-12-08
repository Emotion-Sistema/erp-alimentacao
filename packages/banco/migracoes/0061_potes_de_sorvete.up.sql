-- 0061: potes de sorvete da 60 Sabores (E21 parte 2; RC-11, aba "Potes de sorvete"; decisão 0045). Só adiciona.
-- Fica SEPARADO do estoque de ingredientes (estoque_*): o sorvete está fora do RC-01 (a venda é do sistema
-- da franquia) e não tem baixa por venda. Aqui o controle é por POTE.
-- SABOR: cadastro simples (nome, ativo) e as linhas de reposição em número de potes guardados. Cada mudança
--   vira linha em sorvete_sabor_mudanca (gatilho), com quem mudou e quando. Sabor não se apaga.
-- POTE: nasce num recebimento (ou sobra de contagem) e só muda de LUGAR, sempre para a frente:
--   guardado -> em uso -> consumido; guardado ou em uso -> perdido; guardado -> baixado (falta na contagem).
--   Um pote em uso por sabor (índice único parcial): duas trocas ao mesmo tempo não abrem dois potes.
-- MOVIMENTO: imutável, com autor, horário e chave contra repetição (obrigatória: toque duplo = um movimento).
--   Cada pote que mudou de lugar vira uma linha (de -> para) em sorvete_movimento_pote.
-- ESTADO: a situação de reposição de cada sabor (mesma lógica do RC-09, decisão 0029): é o que garante UM
--   aviso por cruzamento de linha. Cada mudança vira um evento imutável, com o movimento e o aviso.

CREATE TABLE sorvete_sabor (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome          text NOT NULL CHECK (length(btrim(nome)) BETWEEN 1 AND 60 AND nome !~ '[\x01-\x1f\x7f]'),
  ativo         boolean NOT NULL DEFAULT true,
  -- Linhas de reposição em potes GUARDADOS (fechados, dentro da validade). Opcionais.
  saudavel      integer CHECK (saudavel BETWEEN 0 AND 999),
  emergencia    integer CHECK (emergencia BETWEEN 0 AND 999),
  criado_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  alterado_por  integer NOT NULL REFERENCES usuario (id),
  alterado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT sorvete_sabor_emergencia_ate_saudavel CHECK (emergencia IS NULL OR saudavel IS NULL OR emergencia <= saudavel)
);
CREATE UNIQUE INDEX sorvete_sabor_nome ON sorvete_sabor (lower(btrim(nome)));

CREATE TABLE sorvete_sabor_mudanca (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sabor_id    integer NOT NULL REFERENCES sorvete_sabor (id),
  nome        text NOT NULL,
  ativo       boolean NOT NULL,
  saudavel    integer,
  emergencia  integer,
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL
);
CREATE INDEX sorvete_sabor_mudanca_sabor ON sorvete_sabor_mudanca (sabor_id, id);

CREATE FUNCTION sorvete_sabor_registrar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'O sabor não muda de número.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.nome, NEW.ativo, NEW.saudavel, NEW.emergencia) IS NOT DISTINCT FROM (OLD.nome, OLD.ativo, OLD.saudavel, OLD.emergencia) THEN
    RETURN NEW; -- nada mudou: o histórico não repete
  END IF;
  INSERT INTO sorvete_sabor_mudanca (sabor_id, nome, ativo, saudavel, emergencia, por, em)
  VALUES (NEW.id, NEW.nome, NEW.ativo, NEW.saudavel, NEW.emergencia, NEW.alterado_por, NEW.alterado_em);
  RETURN NEW;
END $$;
CREATE TRIGGER sorvete_sabor_historico AFTER INSERT OR UPDATE ON sorvete_sabor
  FOR EACH ROW EXECUTE FUNCTION sorvete_sabor_registrar();

CREATE FUNCTION sorvete_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Histórico dos potes de sorvete não muda nem é apagado; lance um movimento contrário.'
    USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER sorvete_sabor_sem_apagar BEFORE DELETE ON sorvete_sabor
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_sabor_sem_truncate BEFORE TRUNCATE ON sorvete_sabor
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER sorvete_sabor_mudanca_imutavel BEFORE UPDATE OR DELETE ON sorvete_sabor_mudanca
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_sabor_mudanca_sem_truncate BEFORE TRUNCATE ON sorvete_sabor_mudanca
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Movimentos (nada muda nem some). sabor_id nulo só no recebimento e na contagem, que podem ter vários sabores.
CREATE TABLE sorvete_movimento (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo          text NOT NULL CHECK (tipo IN ('recebimento', 'abertura', 'troca', 'fim', 'perda', 'contagem')),
  sabor_id      integer REFERENCES sorvete_sabor (id),
  autor_id      integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Contra repetição (toque duplo, reenvio): a mesma chave devolve o mesmo movimento.
  chave         text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 200),
  assinatura    text NOT NULL,
  -- Recebimento: o dia em que chegou (informado).
  recebido_em   date,
  -- Perda: venceu, derreteu, contaminou, caiu ou outro (com observação).
  motivo        text CHECK (motivo IN ('venceu', 'derreteu', 'contaminou', 'caiu', 'outro')),
  observacao    text CHECK (length(btrim(observacao)) BETWEEN 1 AND 500 AND observacao !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'),
  CONSTRAINT sorvete_movimento_tem_sabor CHECK (tipo IN ('recebimento', 'contagem') OR sabor_id IS NOT NULL),
  CONSTRAINT sorvete_movimento_recebido CHECK ((tipo = 'recebimento') = (recebido_em IS NOT NULL)),
  CONSTRAINT sorvete_movimento_perda CHECK ((tipo = 'perda') = (motivo IS NOT NULL)),
  CONSTRAINT sorvete_movimento_outro CHECK (motivo IS DISTINCT FROM 'outro' OR observacao IS NOT NULL)
);
CREATE INDEX sorvete_movimento_sabor ON sorvete_movimento (sabor_id, id) WHERE sabor_id IS NOT NULL;
CREATE INDEX sorvete_movimento_em ON sorvete_movimento (em);

CREATE TABLE sorvete_pote (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sabor_id      integer NOT NULL REFERENCES sorvete_sabor (id),
  -- Lote do fabricante (opcional) e validade (obrigatória: no recebimento e no pote a mais achado na contagem).
  lote          text CHECK (length(btrim(lote)) BETWEEN 1 AND 40 AND lote !~ '[\x01-\x1f\x7f]'),
  validade      date NOT NULL,
  recebido_em   date NOT NULL,
  -- O movimento que trouxe o pote (recebimento ou sobra de contagem).
  movimento_id  bigint NOT NULL REFERENCES sorvete_movimento (id),
  local         text NOT NULL CHECK (local IN ('guardado', 'em_uso', 'consumido', 'perdido', 'baixado')),
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Um pote em uso por sabor em exposição.
CREATE UNIQUE INDEX sorvete_pote_um_em_uso ON sorvete_pote (sabor_id) WHERE local = 'em_uso';
CREATE INDEX sorvete_pote_guardado ON sorvete_pote (sabor_id, validade, id) WHERE local = 'guardado';

-- O pote só muda de lugar, e só para a frente. Nada mais muda; nada some.
CREATE FUNCTION sorvete_pote_so_lugar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.sabor_id, NEW.lote, NEW.validade, NEW.recebido_em, NEW.movimento_id)
     IS DISTINCT FROM (OLD.id, OLD.sabor_id, OLD.lote, OLD.validade, OLD.recebido_em, OLD.movimento_id) THEN
    RAISE EXCEPTION 'Do pote só muda o lugar.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.local IS DISTINCT FROM OLD.local AND NOT (
       (OLD.local = 'guardado' AND NEW.local IN ('em_uso', 'perdido', 'baixado'))
    OR (OLD.local = 'em_uso' AND NEW.local IN ('consumido', 'perdido'))) THEN
    RAISE EXCEPTION 'O pote não volta de % para %.', OLD.local, NEW.local USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sorvete_pote_lugar BEFORE UPDATE ON sorvete_pote
  FOR EACH ROW EXECUTE FUNCTION sorvete_pote_so_lugar();
CREATE TRIGGER sorvete_pote_sem_apagar BEFORE DELETE ON sorvete_pote
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_pote_sem_truncate BEFORE TRUNCATE ON sorvete_pote
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada pote que mudou de lugar num movimento.
CREATE TABLE sorvete_movimento_pote (
  movimento_id  bigint NOT NULL REFERENCES sorvete_movimento (id),
  pote_id       bigint NOT NULL REFERENCES sorvete_pote (id),
  de            text CHECK (de IN ('guardado', 'em_uso')),
  para          text NOT NULL CHECK (para IN ('guardado', 'em_uso', 'consumido', 'perdido', 'baixado')),
  -- Pote que saiu do buffet (troca ou "acabou"): quanto sobrou, em quartos de pote (0 = vazio). Só registro:
  -- o sistema não pesa (RC-11).
  sobra_quartos smallint CHECK (sobra_quartos BETWEEN 0 AND 3),
  PRIMARY KEY (movimento_id, pote_id),
  CONSTRAINT sorvete_movimento_pote_sobra CHECK ((para = 'consumido') = (sobra_quartos IS NOT NULL))
);
CREATE INDEX sorvete_movimento_pote_pote ON sorvete_movimento_pote (pote_id, movimento_id);

-- Contagem rápida dos guardados: uma linha por sabor contado; a diferença exige justificativa.
CREATE TABLE sorvete_contagem_linha (
  movimento_id  bigint NOT NULL REFERENCES sorvete_movimento (id),
  sabor_id      integer NOT NULL REFERENCES sorvete_sabor (id),
  esperado      integer NOT NULL CHECK (esperado >= 0),
  contado       integer NOT NULL CHECK (contado BETWEEN 0 AND 999),
  justificativa text CHECK (length(btrim(justificativa)) BETWEEN 1 AND 500 AND justificativa !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'),
  PRIMARY KEY (movimento_id, sabor_id),
  CONSTRAINT sorvete_contagem_justificada CHECK (esperado = contado OR justificativa IS NOT NULL)
);

CREATE INDEX sorvete_contagem_linha_sabor ON sorvete_contagem_linha (sabor_id, movimento_id);

CREATE TRIGGER sorvete_movimento_imutavel BEFORE UPDATE OR DELETE ON sorvete_movimento
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_movimento_sem_truncate BEFORE TRUNCATE ON sorvete_movimento
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER sorvete_movimento_pote_imutavel BEFORE UPDATE OR DELETE ON sorvete_movimento_pote
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_movimento_pote_sem_truncate BEFORE TRUNCATE ON sorvete_movimento_pote
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER sorvete_contagem_linha_imutavel BEFORE UPDATE OR DELETE ON sorvete_contagem_linha
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_contagem_linha_sem_truncate BEFORE TRUNCATE ON sorvete_contagem_linha
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Estado de reposição do sabor (muda; o histórico fica nos eventos). Mesma lógica do RC-09 (decisão 0029):
-- a situação pelas linhas sobre os potes GUARDADOS livres (sem vencido); "sem reposição" = há pote em uso e
-- nenhum guardado (o sabor sai do buffet quando o pote acabar).
CREATE TABLE sorvete_estado (
  sabor_id       integer PRIMARY KEY REFERENCES sorvete_sabor (id),
  situacao       text NOT NULL CHECK (situacao IN ('saudavel', 'repor', 'emergencia', 'esgotado')),
  sem_reposicao  boolean NOT NULL DEFAULT false,
  guardado       integer NOT NULL CHECK (guardado >= 0),
  em_uso         integer NOT NULL CHECK (em_uso BETWEEN 0 AND 1),
  dia            date NOT NULL,
  movimento_id   bigint REFERENCES sorvete_movimento (id),
  atualizado_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER sorvete_estado_sem_apagar BEFORE DELETE ON sorvete_estado
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_estado_sem_truncate BEFORE TRUNCATE ON sorvete_estado
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE sorvete_estado_evento (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sabor_id      integer NOT NULL REFERENCES sorvete_sabor (id),
  tipo          text NOT NULL CHECK (tipo IN ('situacao', 'sem_reposicao')),
  de            text NOT NULL,
  para          text NOT NULL,
  guardado      integer NOT NULL,
  em_uso        integer NOT NULL,
  movimento_id  bigint REFERENCES sorvete_movimento (id),
  aviso_id      bigint REFERENCES aviso (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT sorvete_estado_evento_mudou CHECK (de <> para)
);
CREATE INDEX sorvete_estado_evento_sabor ON sorvete_estado_evento (sabor_id, id);
CREATE TRIGGER sorvete_estado_evento_imutavel BEFORE UPDATE OR DELETE ON sorvete_estado_evento
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_estado_evento_sem_truncate BEFORE TRUNCATE ON sorvete_estado_evento
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Aviso de validade já mandado para o pote: um "perto do vencimento" e um "vencido" por pote (como os lotes do
-- estoque de ingredientes), sob uma trava no worker.
CREATE TABLE sorvete_pote_aviso (
  pote_id   bigint NOT NULL REFERENCES sorvete_pote (id),
  tipo      text NOT NULL CHECK (tipo IN ('perto', 'vencido')),
  aviso_id  bigint NOT NULL REFERENCES aviso (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (pote_id, tipo)
);
CREATE TRIGGER sorvete_pote_aviso_imutavel BEFORE UPDATE OR DELETE ON sorvete_pote_aviso
  FOR EACH ROW EXECUTE FUNCTION sorvete_imutavel();
CREATE TRIGGER sorvete_pote_aviso_sem_truncate BEFORE TRUNCATE ON sorvete_pote_aviso
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
