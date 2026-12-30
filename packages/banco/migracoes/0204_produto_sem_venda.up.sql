-- 0204: venda perdida (E33 PR 4; decisão 0081, seção 7; H3 do plano da E33). Só adiciona.
--
-- O "sem venda" de cada produto em cada canal: um trabalho do worker (a ronda, de 5 em 5 minutos) olha o que está esgotado
-- (pelo estoque, RC-09) ou marcado "acabou" pela produção, no horário de venda, e guarda só o INÍCIO e o FIM de cada período
-- (não uma linha a cada ronda). Fica fora da transação do pedido: não mexe no RC-01 nem na baixa. Os Painéis leem daqui o
-- tempo sem venda e a estimativa do que se deixou de vender. Nada se apaga nem muda (RC-17).

-- Criar as chaves estrangeiras pede as tabelas de produto e de unidade por um instante: desiste em 5 segundos em vez de
-- esperar (e segurar a loja) para sempre.
SET LOCAL lock_timeout = '5s';

-- Cada ronda feita, por unidade: o fim de um período cai numa ronda, e um buraco entre duas rondas (o worker parado) fecha
-- os períodos abertos na última ronda antes do buraco (o tempo sem conferir não conta como "sem venda").
CREATE TABLE produto_sem_venda_ronda (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX produto_sem_venda_ronda_unidade ON produto_sem_venda_ronda (unidade_id, em DESC);

CREATE TABLE produto_sem_venda (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  produto_id integer NOT NULL REFERENCES produto (id),
  -- Os canais da disponibilidade (RC-09): a loja (balcão, mesa, retirada, totem) e o delivery (loja online).
  canal      text NOT NULL CHECK (canal IN ('loja', 'delivery')),
  -- Esgotado pelo estoque (o cálculo das fichas) ou "acabou" (o toque da produção).
  motivo     text NOT NULL CHECK (motivo IN ('esgotado', 'acabou')),
  -- A ronda que viu o começo; o início é a hora dela.
  ronda_id   bigint NOT NULL REFERENCES produto_sem_venda_ronda (id),
  inicio     timestamptz NOT NULL
);
CREATE INDEX produto_sem_venda_unidade_inicio ON produto_sem_venda (unidade_id, inicio);
CREATE INDEX produto_sem_venda_da_ronda ON produto_sem_venda (ronda_id);

CREATE TABLE produto_sem_venda_fim (
  sem_venda_id bigint PRIMARY KEY REFERENCES produto_sem_venda (id),
  -- 'voltou': a ronda viu o produto à venda (ou fora do horário, ou com outro motivo); 'sem_ronda': o worker ficou sem
  -- conferir (mais de 15 minutos entre duas rondas), e o período fecha na última ronda antes do buraco.
  motivo       text NOT NULL CHECK (motivo IN ('voltou', 'sem_ronda')),
  ronda_id     bigint NOT NULL REFERENCES produto_sem_venda_ronda (id),
  em           timestamptz NOT NULL
);
CREATE INDEX produto_sem_venda_fim_ronda ON produto_sem_venda_fim (ronda_id);

-- O começo é a hora da ronda dele, na unidade dele; um período aberto por produto, canal e unidade. A trava na ronda põe em
-- fila duas gravações da mesma unidade (o trabalho também trava a unidade antes de ler).
CREATE FUNCTION produto_sem_venda_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r produto_sem_venda_ronda;
BEGIN
  SELECT * INTO r FROM produto_sem_venda_ronda WHERE id = NEW.ronda_id FOR KEY SHARE;
  IF r.unidade_id <> NEW.unidade_id OR r.em <> NEW.inicio THEN
    RAISE EXCEPTION 'O começo do "sem venda" é a hora da ronda, na mesma unidade.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('produto_sem_venda'), NEW.unidade_id);
  IF EXISTS (SELECT 1 FROM produto_sem_venda s WHERE s.unidade_id = NEW.unidade_id AND s.produto_id = NEW.produto_id AND s.canal = NEW.canal
             AND NOT EXISTS (SELECT 1 FROM produto_sem_venda_fim f WHERE f.sem_venda_id = s.id)) THEN
    RAISE EXCEPTION 'Este produto já está sem venda neste canal.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER produto_sem_venda_confere BEFORE INSERT ON produto_sem_venda FOR EACH ROW EXECUTE FUNCTION produto_sem_venda_confere();

-- O fim é a hora de uma ronda da mesma unidade, depois do começo.
CREATE FUNCTION produto_sem_venda_fim_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s produto_sem_venda;
DECLARE r produto_sem_venda_ronda;
BEGIN
  SELECT * INTO s FROM produto_sem_venda WHERE id = NEW.sem_venda_id;
  SELECT * INTO r FROM produto_sem_venda_ronda WHERE id = NEW.ronda_id FOR KEY SHARE;
  IF r.unidade_id <> s.unidade_id OR r.em <> NEW.em OR NEW.em < s.inicio THEN
    RAISE EXCEPTION 'O fim do "sem venda" é a hora de uma ronda da mesma unidade, depois do começo.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER produto_sem_venda_fim_confere BEFORE INSERT ON produto_sem_venda_fim FOR EACH ROW EXECUTE FUNCTION produto_sem_venda_fim_confere();

-- Nada se apaga nem muda (RC-17).
CREATE TRIGGER produto_sem_venda_ronda_imutavel BEFORE UPDATE OR DELETE ON produto_sem_venda_ronda FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_sem_venda_imutavel BEFORE UPDATE OR DELETE ON produto_sem_venda FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_sem_venda_fim_imutavel BEFORE UPDATE OR DELETE ON produto_sem_venda_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_sem_venda_ronda_sem_truncate BEFORE TRUNCATE ON produto_sem_venda_ronda FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_sem_venda_sem_truncate BEFORE TRUNCATE ON produto_sem_venda FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_sem_venda_fim_sem_truncate BEFORE TRUNCATE ON produto_sem_venda_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
