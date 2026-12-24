-- E29 Entregas, parte 1 (decisão 0073; RC-14): a expedição no caixa e o aplicativo do motoboy. Sem dinheiro e sem código.
-- Três tabelas, só de inserção (RC-17: quem e quando de cada passo; nada muda nem se apaga):
--   entrega_saida   a saída: um motoboy, montada por alguém do caixa;
--   entrega         cada pedido de entrega da saída (ordem e tentativa: 1ª, 2ª... se voltou);
--   entrega_evento  aceita, saiu, cheguei, entregue, nao_entregue (com motivo) e tirada pelo caixa; uma vez cada.
-- Os gatilhos do banco conferem o que o domínio já confere (defesa em profundidade): o pedido é de entrega, da mesma
-- unidade, não terminou e não está com outro motoboy; a ordem dos passos; quem toca é o motoboy da saída.

CREATE TABLE entrega_saida (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  motoboy_id  integer NOT NULL REFERENCES usuario (id),
  criada_por  integer NOT NULL REFERENCES usuario (id),
  criada_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX entrega_saida_motoboy ON entrega_saida (motoboy_id, criada_em DESC);
CREATE INDEX entrega_saida_unidade ON entrega_saida (unidade_id, criada_em DESC);

CREATE TABLE entrega (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  saida_id   integer NOT NULL REFERENCES entrega_saida (id),
  pedido_id  integer NOT NULL REFERENCES pedido (id),
  ordem      smallint NOT NULL CHECK (ordem BETWEEN 1 AND 6),
  tentativa  smallint NOT NULL CHECK (tentativa BETWEEN 1 AND 50),
  criada_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_ordem_unica UNIQUE (saida_id, ordem),
  CONSTRAINT entrega_pedido_na_saida UNIQUE (saida_id, pedido_id),
  -- Duas saídas montadas ao mesmo tempo para o mesmo pedido: a tentativa é a mesma e a segunda é recusada aqui.
  CONSTRAINT entrega_tentativa_unica UNIQUE (pedido_id, tentativa)
);

CREATE TABLE entrega_evento (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entrega_id  integer NOT NULL REFERENCES entrega (id),
  tipo        text NOT NULL CHECK (tipo IN ('aceita', 'saiu', 'cheguei', 'entregue', 'nao_entregue', 'tirada')),
  motivo      text CHECK (motivo IN ('ausente', 'endereco_errado', 'recusou', 'outro')),
  observacao  text CHECK (char_length(observacao) BETWEEN 1 AND 200 AND observacao !~ '[[:cntrl:]]' AND observacao = btrim(observacao)),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Cada passo uma vez só por entrega: o toque repetido, dois aparelhos e o reenvio não duplicam.
  CONSTRAINT entrega_evento_uma_vez UNIQUE (entrega_id, tipo),
  CONSTRAINT entrega_evento_motivo CHECK ((tipo = 'nao_entregue') = (motivo IS NOT NULL)),
  CONSTRAINT entrega_evento_observacao CHECK (observacao IS NULL OR tipo = 'nao_entregue'),
  CONSTRAINT entrega_evento_outro CHECK (motivo IS DISTINCT FROM 'outro' OR observacao IS NOT NULL)
);
CREATE INDEX entrega_pedido ON entrega (pedido_id);
CREATE INDEX entrega_evento_tipo ON entrega_evento (tipo, em);

-- A saída: o motoboy tem o cargo Motoboy vigente nesta unidade e está ativo.
CREATE FUNCTION entrega_saida_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
    WHERE u.id = NEW.motoboy_id AND u.ativo AND p.perfil_codigo = 'motoboy' AND p.unidade_id = NEW.unidade_id AND p.removido_em IS NULL
  ) THEN
    RAISE EXCEPTION 'entrega: quem recebe a saída não é motoboy desta unidade' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Cada pedido da saída: de entrega (loja online), da unidade da saída, sem fim, sem outra entrega em andamento, e a
-- tentativa é a seguinte. A linha do pedido fica travada até o fim da transação (a mesma trava do domínio).
CREATE FUNCTION entrega_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_unidade integer;
  v_saida_unidade integer;
  v_anteriores integer;
BEGIN
  SELECT unidade_id INTO v_unidade FROM pedido WHERE id = NEW.pedido_id FOR UPDATE;
  SELECT unidade_id INTO v_saida_unidade FROM entrega_saida WHERE id = NEW.saida_id;
  IF v_unidade IS NULL OR v_unidade IS DISTINCT FROM v_saida_unidade THEN
    RAISE EXCEPTION 'entrega: o pedido não é desta unidade' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.receber = 'entrega') THEN
    RAISE EXCEPTION 'entrega: o pedido não é de entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'entrega: o pedido já terminou' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM entrega e WHERE e.pedido_id = NEW.pedido_id
      AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
  ) THEN
    RAISE EXCEPTION 'entrega: o pedido já está com um motoboy' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT count(*) INTO v_anteriores FROM entrega e WHERE e.pedido_id = NEW.pedido_id;
  IF NEW.tentativa <> v_anteriores + 1 THEN
    RAISE EXCEPTION 'entrega: tentativa fora da ordem' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'entregue' WHERE e.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'entrega: o pedido já foi entregue' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- A ordem dos passos (RC-14): aceita -> saiu -> cheguei -> entregue | nao_entregue; "tirada" (pelo caixa) só antes de sair.
-- Nada depois do fim. Os passos do motoboy só pelo motoboy da saída. Pedido terminado (fechado ou cancelado): nada.
CREATE FUNCTION entrega_evento_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_pedido integer;
  v_motoboy integer;
  v_tipos text[];
BEGIN
  SELECT e.pedido_id INTO v_pedido FROM entrega e WHERE e.id = NEW.entrega_id;
  -- O pedido travado antes da entrega (revisão do PR 399, M1): a mesma ordem do domínio; o cancelamento do pedido não cruza
  -- com o passo.
  PERFORM 1 FROM pedido WHERE id = v_pedido FOR UPDATE;
  SELECT s.motoboy_id INTO v_motoboy
  FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = NEW.entrega_id FOR UPDATE OF e;
  SELECT coalesce(array_agg(tipo), '{}') INTO v_tipos FROM entrega_evento WHERE entrega_id = NEW.entrega_id;
  IF v_tipos && ARRAY['entregue', 'nao_entregue', 'tirada'] THEN
    RAISE EXCEPTION 'entrega: esta entrega já terminou' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = v_pedido) THEN
    RAISE EXCEPTION 'entrega: o pedido já terminou' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo <> 'tirada' AND NEW.por IS DISTINCT FROM v_motoboy THEN
    RAISE EXCEPTION 'entrega: só o motoboy da saída toca este passo' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tipo = 'saiu' AND NOT ('aceita' = ANY (v_tipos)))
     OR (NEW.tipo IN ('cheguei', 'entregue', 'nao_entregue') AND NOT ('saiu' = ANY (v_tipos)))
     OR (NEW.tipo = 'tirada' AND 'saiu' = ANY (v_tipos)) THEN
    RAISE EXCEPTION 'entrega: passo fora da ordem (%)', NEW.tipo USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER entrega_saida_confere BEFORE INSERT ON entrega_saida FOR EACH ROW EXECUTE FUNCTION entrega_saida_confere();
CREATE TRIGGER entrega_confere BEFORE INSERT ON entrega FOR EACH ROW EXECUTE FUNCTION entrega_confere();
CREATE TRIGGER entrega_evento_confere BEFORE INSERT ON entrega_evento FOR EACH ROW EXECUTE FUNCTION entrega_evento_confere();

CREATE TRIGGER entrega_saida_imutavel BEFORE UPDATE OR DELETE ON entrega_saida FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_saida_sem_truncate BEFORE TRUNCATE ON entrega_saida FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_imutavel BEFORE UPDATE OR DELETE ON entrega FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_sem_truncate BEFORE TRUNCATE ON entrega FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_evento_imutavel BEFORE UPDATE OR DELETE ON entrega_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_evento_sem_truncate BEFORE TRUNCATE ON entrega_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Os pedidos de entrega ainda abertos (revisão do PR 399, 2ª rodada, B2): a fila do caixa pergunta a cada 5 s e lê só esta
-- lista, sem percorrer o histórico, e sem perder o que ficou aberto há dias (voltou, nunca saiu). Não é histórico: é a lista
-- de trabalho, mantida só pelo banco. O pedido entra quando o pedido de entrega da loja online nasce e sai quando o pedido
-- termina (pedido_fim: fechado ou cancelado). Ninguém grava nela direto.
CREATE TABLE entrega_pedido_aberto (
  pedido_id  integer PRIMARY KEY REFERENCES pedido (id),
  unidade_id integer NOT NULL REFERENCES unidade (id)
);
CREATE INDEX entrega_pedido_aberto_unidade ON entrega_pedido_aberto (unidade_id, pedido_id);
INSERT INTO entrega_pedido_aberto (pedido_id, unidade_id)
  SELECT o.pedido_id, p.unidade_id FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id
  WHERE o.receber = 'entrega' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id);

CREATE FUNCTION entrega_pedido_abriu() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO entrega_pedido_aberto (pedido_id, unidade_id)
    SELECT NEW.pedido_id, p.unidade_id FROM pedido p
    WHERE p.id = NEW.pedido_id AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = NEW.pedido_id)
    ON CONFLICT (pedido_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE FUNCTION entrega_pedido_terminou() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM entrega_pedido_aberto WHERE pedido_id = NEW.pedido_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION entrega_pedido_abriu() FROM PUBLIC;
REVOKE ALL ON FUNCTION entrega_pedido_terminou() FROM PUBLIC;
CREATE TRIGGER entrega_pedido_abriu AFTER INSERT ON loja_pedido FOR EACH ROW WHEN (NEW.receber = 'entrega') EXECUTE FUNCTION entrega_pedido_abriu();
CREATE TRIGGER entrega_pedido_terminou AFTER INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION entrega_pedido_terminou();

-- O worker só lê as entregas (revisão do PR 399, B3; a mesma regra fica em papeis-regras.ts, aplicada a cada implantação).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE INSERT, UPDATE ON entrega_saida, entrega, entrega_evento FROM erp_worker;
    REVOKE ALL ON entrega_pedido_aberto FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE INSERT, UPDATE, DELETE ON entrega_pedido_aberto FROM erp_app;
  END IF;
END $$;
