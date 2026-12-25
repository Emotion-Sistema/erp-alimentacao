-- Totem de autoatendimento, PR T2b: a senha do dia por unidade (decisão 0066, item 9; hipóteses H60 a H64). A senha é o
-- número curto para chamar o cliente ("senha 047"): aparece no ticket da cozinha, no histórico e, nos próximos PRs, na
-- tela final do totem e no painel de retirada (T4).
--   - QUANDO nasce (H60): na liberação para a produção, isto é, no PRIMEIRO envio de rodada do pedido (pedido_rodada vira
--     'enviada'), de qualquer canal e tipo. É o ponto único por onde todo pedido passa (RC-01), na mesma transação da
--     baixa, dos tickets e da outbox. No pedido pago antes (online e totem) a confirmação do provedor e a liberação são a
--     mesma transação; pago que não pôde ir à cozinha (faltou insumo, conta mudou: devolução) não gasta senha;
--   - UMA vez por pedido: a chave é o próprio pedido. Envio repetido, reimpressão, reenvio, aviso repetido do provedor,
--     outra rodada do mesmo pedido, início do preparo e pagamento não geram outra senha;
--   - recomeça a cada dia, no fuso da unidade (unidade.fuso_horario; a casa: America/Sao_Paulo). O dia é o do instante do
--     envio (pedido_rodada.enviada_em), o mesmo que o relatório de vendas usa para a hora da venda;
--   - única e à prova de corrida: um contador por unidade e dia (pedido_senha_dia), avançado com a trava da linha do
--     contador (INSERT ... ON CONFLICT DO UPDATE), e UNIQUE (unidade, dia, número) na senha. Dois pagamentos no mesmo
--     instante esperam um pelo outro só nesse passo;
--   - não pula número (H61): o contador avança na própria transação do envio; se ela for desfeita (ROLLBACK, ou o ponto de
--     retorno do envio online), o avanço também é. Quem espera a trava lê o valor já gravado (READ COMMITTED, como todo o
--     sistema);
--   - o gatilho é ADIADO para o fim da transação (DEFERRABLE INITIALLY DEFERRED, como o loja_rodada_so_com_pagamento da
--     0077): a trava do contador é sempre a ÚLTIMA que a transação pega e dura só até o COMMIT. Nenhuma outra trava vem
--     depois dela, então ela não entra em ciclo de espera (deadlock) com as do estoque, do caixa ou da cobrança;
--   - só o banco grava (função SECURITY DEFINER, caminho de busca fixo, sem PUBLIC): o aplicativo, o worker, a loja e o
--     totem só leem (papeis-regras.ts). Nada se apaga nem muda (RC-17): a senha é só de inserção; o contador só avança de
--     um em um.

-- 1. O contador do dia (um por unidade e dia). Não é histórico: é a última senha dada naquele dia.
CREATE TABLE pedido_senha_dia (
  unidade_id integer NOT NULL REFERENCES unidade (id),
  dia        date NOT NULL,
  ultima     integer NOT NULL CHECK (ultima BETWEEN 1 AND 99999),
  PRIMARY KEY (unidade_id, dia)
);

-- 2. A senha do pedido (uma por pedido, para sempre).
CREATE TABLE pedido_senha (
  pedido_id  integer PRIMARY KEY REFERENCES pedido (id),
  unidade_id integer NOT NULL REFERENCES unidade (id),
  dia        date NOT NULL,
  numero     integer NOT NULL CHECK (numero BETWEEN 1 AND 99999),
  -- A rodada cujo envio deu a senha (o primeiro envio do pedido).
  rodada_id  integer NOT NULL UNIQUE REFERENCES pedido_rodada (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_senha_unica UNIQUE (unidade_id, dia, numero),
  CONSTRAINT pedido_senha_do_contador FOREIGN KEY (unidade_id, dia) REFERENCES pedido_senha_dia (unidade_id, dia)
);
CREATE TRIGGER pedido_senha_imutavel BEFORE UPDATE OR DELETE ON pedido_senha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_senha_sem_truncate BEFORE TRUNCATE ON pedido_senha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O contador só avança, de um em um, e nunca muda de unidade nem de dia; não se apaga.
CREATE FUNCTION pedido_senha_dia_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'o contador das senhas não se apaga' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.unidade_id, NEW.dia) IS DISTINCT FROM (OLD.unidade_id, OLD.dia) OR NEW.ultima <> OLD.ultima + 1 THEN
    RAISE EXCEPTION 'o contador das senhas só avança de um em um' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_senha_dia_so_avanca BEFORE UPDATE OR DELETE ON pedido_senha_dia FOR EACH ROW EXECUTE FUNCTION pedido_senha_dia_so_avanca();
CREATE TRIGGER pedido_senha_dia_sem_truncate BEFORE TRUNCATE ON pedido_senha_dia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. A senha nasce no primeiro envio do pedido, no fim da transação (gatilho adiado).
CREATE FUNCTION pedido_senha_dar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_rodada  record;
  v_unidade integer;
  v_fuso    text;
  v_dia     date;
  v_numero  integer;
BEGIN
  -- A linha como está agora (o gatilho é adiado): só conta se a rodada continua enviada.
  SELECT r.id, r.pedido_id, r.estado, r.enviada_em INTO v_rodada FROM pedido_rodada r WHERE r.id = NEW.id;
  IF NOT FOUND OR v_rodada.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  -- O pedido travado (quem envia já o travou: aqui não espera nada): duas rodadas do mesmo pedido não disputam a senha.
  SELECT p.unidade_id, u.fuso_horario INTO v_unidade, v_fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = v_rodada.pedido_id FOR NO KEY UPDATE OF p;
  -- Uma vez por pedido: o pedido que já tem senha fica com ela.
  IF EXISTS (SELECT 1 FROM pedido_senha s WHERE s.pedido_id = v_rodada.pedido_id) THEN
    RETURN NULL;
  END IF;
  v_dia := (v_rodada.enviada_em AT TIME ZONE v_fuso)::date;
  -- O contador do dia, travado e avançado numa instrução só; desfeita a transação, o avanço também é.
  INSERT INTO pedido_senha_dia AS c (unidade_id, dia, ultima) VALUES (v_unidade, v_dia, 1)
    ON CONFLICT (unidade_id, dia) DO UPDATE SET ultima = c.ultima + 1
    RETURNING c.ultima INTO v_numero;
  INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (v_rodada.pedido_id, v_unidade, v_dia, v_numero, v_rodada.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedido_senha_dar() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER pedido_senha_no_envio AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION pedido_senha_dar();
