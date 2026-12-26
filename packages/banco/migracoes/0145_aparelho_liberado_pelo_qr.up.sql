-- Aparelho liberado pelo QR do sócio (ideia aprovada em 26/12/2026, cerebro/ideias-do-cliente.md; decisão 0075).
-- Todo aparelho, para entrar na gestão, lê um QR (2 minutos, uma vez só) que aparece na conta de um sócio, do
-- administrador ou do programador. Depois disso o aparelho fica liberado até alguém revogar. Senha vazada sozinha não entra.
--   1. O aparelho liberado mora no aparelho conhecido da 0130 (o mesmo cookie assinado; o banco só guarda o resumo): ganha o
--      nome, a hora da liberação (do banco), por onde foi liberado e o navegador. Quem liberou já tinha coluna (liberado_por).
--      Tudo isso só é gravado ao nascer; revogar continua sendo marcar (revogado_em, revogado_por, motivo), uma vez.
--   2. O QR de liberação: só o resumo do código (HMAC com a chave dos segredos), o nome que o aparelho vai ter, quem gerou, o
--      prazo (do relógio do banco: 2 minutos; 10 pelo terminal do servidor), o uso (uma vez, antes do prazo, e o aparelho que
--      nasceu dele) ou o encerramento (vencido, trocado por outro ou cancelado). Um aberto por pessoa.
--   3. O portão: "só entra aparelho liberado" ligado ou não. Só inserção; a última linha vale. Nasce DESLIGADO (em
--      preparação): nada muda para ninguém até um sócio ligar, depois de liberar os aparelhos (decisão 0075, H4).
--   4. A sessão guarda de que aparelho veio: revogar o aparelho encerra na hora as sessões abertas nele.
-- Nada se apaga (RC-17). Só adiciona; reversível (0145 down) só sem QR, sem aparelho liberado e sem mudança do portão.

-- 1. O aparelho liberado.
ALTER TABLE aparelho_conhecido
  ADD COLUMN liberado_em timestamptz,
  ADD COLUMN nome text CHECK (nome IS NULL OR length(nome) BETWEEN 2 AND 40),
  ADD COLUMN via text CHECK (via IS NULL OR via IN ('qr', 'este_aparelho', 'servidor')),
  ADD COLUMN agente text CHECK (agente IS NULL OR length(agente) <= 300);
ALTER TABLE aparelho_conhecido ADD CONSTRAINT aparelho_conhecido_liberacao_inteira CHECK (
  (liberado_em IS NULL AND nome IS NULL AND via IS NULL AND agente IS NULL)
  OR (liberado_em IS NOT NULL AND nome IS NOT NULL AND via IS NOT NULL AND liberado_por IS NOT NULL));
CREATE INDEX aparelho_conhecido_liberados ON aparelho_conhecido (liberado_em) WHERE liberado_em IS NOT NULL;

-- A hora da liberação é a do banco (quem grava só diz que liberou).
CREATE FUNCTION aparelho_conhecido_hora_do_banco() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.criado_em := now();
  IF NEW.liberado_em IS NOT NULL THEN NEW.liberado_em := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aparelho_conhecido_hora_do_banco BEFORE INSERT ON aparelho_conhecido FOR EACH ROW EXECUTE FUNCTION aparelho_conhecido_hora_do_banco();

-- A regra da 0130 (só se marca a revogação e a última entrada), agora também com as colunas da liberação: nascem e não mudam.
CREATE OR REPLACE FUNCTION aparelho_conhecido_so_marca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Aparelho conhecido não se apaga: revogue (RC-17).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NOT NULL AND (NEW.revogado_em IS DISTINCT FROM OLD.revogado_em OR NEW.revogado_por IS DISTINCT FROM OLD.revogado_por
     OR NEW.motivo IS DISTINCT FROM OLD.motivo) THEN
    RAISE EXCEPTION 'Aparelho conhecido: só se marca a revogação, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NULL AND NEW.revogado_em IS NULL AND (NEW.revogado_por IS DISTINCT FROM OLD.revogado_por OR NEW.motivo IS DISTINCT FROM OLD.motivo) THEN
    RAISE EXCEPTION 'Aparelho conhecido: quem revogou e o motivo só mudam junto com a revogação.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'aparelho_conhecido' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.resumo IS DISTINCT FROM OLD.resumo OR NEW.criado_em IS DISTINCT FROM OLD.criado_em
       OR NEW.liberado_por IS DISTINCT FROM OLD.liberado_por OR NEW.liberado_em IS DISTINCT FROM OLD.liberado_em
       OR NEW.nome IS DISTINCT FROM OLD.nome OR NEW.via IS DISTINCT FROM OLD.via OR NEW.agente IS DISTINCT FROM OLD.agente THEN
      RAISE EXCEPTION 'Aparelho conhecido: só se marca a revogação, uma vez.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.aparelho_id IS DISTINCT FROM OLD.aparelho_id OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
       OR NEW.primeira_em IS DISTINCT FROM OLD.primeira_em OR NEW.liberado_por IS DISTINCT FROM OLD.liberado_por
       OR (OLD.revogado_em IS NOT NULL AND NEW.ultima_em IS DISTINCT FROM OLD.ultima_em) THEN
      RAISE EXCEPTION 'Aparelho conhecido da pessoa: só se marca a última entrada e a revogação, uma vez.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ultima_em > now() + interval '1 minute' THEN
      RAISE EXCEPTION 'Aparelho conhecido da pessoa: a última entrada não pode estar no futuro.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 2. O QR de liberação.
CREATE TABLE aparelho_qr (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- HMAC (chave dos segredos) do código, em hexadecimal; o código em si nunca vai para o banco.
  resumo        text NOT NULL UNIQUE CHECK (resumo ~ '^[0-9a-f]{64}$'),
  nome          text NOT NULL CHECK (length(nome) BETWEEN 2 AND 40),
  via           text NOT NULL DEFAULT 'conta' CHECK (via IN ('conta', 'servidor')),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  criado_por    integer NOT NULL REFERENCES usuario(id),
  expira_em     timestamptz NOT NULL,
  usado_em      timestamptz,
  aparelho_id   bigint UNIQUE REFERENCES aparelho_conhecido(id),
  encerrado_em  timestamptz,
  encerramento  text CHECK (encerramento IN ('vencido', 'substituido', 'cancelado')),
  encerrado_por integer REFERENCES usuario(id),
  CONSTRAINT aparelho_qr_uso_inteiro CHECK ((usado_em IS NULL) = (aparelho_id IS NULL)),
  CONSTRAINT aparelho_qr_encerramento_inteiro CHECK ((encerrado_em IS NULL) = (encerramento IS NULL) AND (encerrado_por IS NULL OR encerrado_em IS NOT NULL)),
  CONSTRAINT aparelho_qr_usado_ou_encerrado CHECK (usado_em IS NULL OR encerrado_em IS NULL)
);
-- Um QR aberto por pessoa (gerar outro encerra o de antes, na mesma transação).
CREATE UNIQUE INDEX aparelho_qr_um_aberto ON aparelho_qr (criado_por) WHERE usado_em IS NULL AND encerrado_em IS NULL;

-- Os passos do QR (RC-17): nasce aberto, com a hora e o prazo do banco; usa uma vez, antes do prazo, sem estar encerrado; ou
-- encerra uma vez (vencido só depois do prazo, na hora em que venceu). Nada mais muda; nada se apaga.
CREATE FUNCTION aparelho_qr_passos() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'QR de liberação não se apaga (RC-17).' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.usado_em IS NOT NULL OR NEW.aparelho_id IS NOT NULL OR NEW.encerrado_em IS NOT NULL OR NEW.encerramento IS NOT NULL OR NEW.encerrado_por IS NOT NULL THEN
      RAISE EXCEPTION 'QR de liberação nasce aberto.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.criado_em := clock_timestamp();
    NEW.expira_em := NEW.criado_em + CASE WHEN NEW.via = 'servidor' THEN interval '10 minutes' ELSE interval '2 minutes' END;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.resumo IS DISTINCT FROM OLD.resumo OR NEW.nome IS DISTINCT FROM OLD.nome OR NEW.via IS DISTINCT FROM OLD.via
     OR NEW.criado_em IS DISTINCT FROM OLD.criado_em OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.expira_em IS DISTINCT FROM OLD.expira_em THEN
    RAISE EXCEPTION 'QR de liberação: só se marca o uso ou o encerramento.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.usado_em IS NOT NULL OR OLD.encerrado_em IS NOT NULL THEN
    IF NEW.usado_em IS DISTINCT FROM OLD.usado_em OR NEW.aparelho_id IS DISTINCT FROM OLD.aparelho_id OR NEW.encerrado_em IS DISTINCT FROM OLD.encerrado_em
       OR NEW.encerramento IS DISTINCT FROM OLD.encerramento OR NEW.encerrado_por IS DISTINCT FROM OLD.encerrado_por THEN
      RAISE EXCEPTION 'QR de liberação já usado ou encerrado: não muda mais.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.usado_em IS NOT NULL THEN
    IF clock_timestamp() >= OLD.expira_em THEN
      RAISE EXCEPTION 'QR de liberação vencido: não serve mais.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.usado_em := clock_timestamp();
  ELSIF NEW.encerrado_em IS NOT NULL THEN
    IF NEW.encerramento = 'vencido' THEN
      IF clock_timestamp() < OLD.expira_em THEN
        RAISE EXCEPTION 'QR de liberação: só vence depois do prazo.' USING ERRCODE = 'check_violation';
      END IF;
      NEW.encerrado_em := OLD.expira_em;
    ELSE
      NEW.encerrado_em := clock_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aparelho_qr_passos BEFORE INSERT OR UPDATE OR DELETE ON aparelho_qr FOR EACH ROW EXECUTE FUNCTION aparelho_qr_passos();
CREATE TRIGGER aparelho_qr_sem_truncate BEFORE TRUNCATE ON aparelho_qr FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. O portão (só inserção; a última linha vale).
CREATE TABLE aparelho_portao (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  exigir             boolean NOT NULL,
  mudado_em          timestamptz NOT NULL DEFAULT now(),
  -- Vazio só na primeira linha, a da migração.
  mudado_por         integer REFERENCES usuario(id),
  motivo             text NOT NULL CHECK (length(motivo) BETWEEN 1 AND 200),
  sessoes_encerradas integer NOT NULL DEFAULT 0 CHECK (sessoes_encerradas >= 0)
);
CREATE FUNCTION aparelho_portao_nasce() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.mudado_por IS NULL AND EXISTS (SELECT 1 FROM aparelho_portao) THEN
    RAISE EXCEPTION 'Portão dos aparelhos: toda mudança tem autor.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.mudado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER aparelho_portao_nasce BEFORE INSERT ON aparelho_portao FOR EACH ROW EXECUTE FUNCTION aparelho_portao_nasce();
CREATE TRIGGER aparelho_portao_so_insercao BEFORE UPDATE OR DELETE ON aparelho_portao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aparelho_portao_sem_truncate BEFORE TRUNCATE ON aparelho_portao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
INSERT INTO aparelho_portao (exigir, motivo)
  VALUES (false, 'Início (migração 0145): em preparação. Libere os aparelhos e depois ligue "Exigir aparelho liberado" em Configurações.');

-- 4. A sessão guarda de que aparelho veio (`aparelho_id`, gravado ao nascer e nunca mudado) e em que aparelho LIBERADO ela
--    está (`aparelho_liberado_id`: ao nascer, o de origem, se ele é liberado; ou marcado uma vez, depois, por "Liberar este
--    aparelho" ou por ligar o portão, no aparelho que quem pediu provou ter). Revogar o aparelho liberado encerra as sessões
--    dele; ligar o portão encerra as que não estão em aparelho liberado (revisão do PR 574, L5: a origem não se reescreve).
ALTER TABLE sessao ADD COLUMN aparelho_id bigint REFERENCES aparelho_conhecido(id);
ALTER TABLE sessao ADD COLUMN aparelho_liberado_id bigint REFERENCES aparelho_conhecido(id);
-- Serve à revogação (as sessões abertas do aparelho) e à lista (a última entrada de cada aparelho).
CREATE INDEX sessao_aparelho_liberado ON sessao (aparelho_liberado_id, criada_em) WHERE aparelho_liberado_id IS NOT NULL;
CREATE FUNCTION sessao_aparelho_nao_muda() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.aparelho_id IS DISTINCT FROM OLD.aparelho_id THEN
    RAISE EXCEPTION 'Sessão: o aparelho de origem não muda (RC-17).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.aparelho_liberado_id IS NOT NULL AND NEW.aparelho_liberado_id IS DISTINCT FROM OLD.aparelho_liberado_id THEN
    RAISE EXCEPTION 'Sessão: o aparelho liberado é marcado uma vez só.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sessao_aparelho_nao_muda BEFORE UPDATE OF aparelho_id, aparelho_liberado_id ON sessao FOR EACH ROW EXECUTE FUNCTION sessao_aparelho_nao_muda();

-- 5. O worker não precisa de nada disto. A implantação reaplica as permissões (packages/banco/src/papeis-regras.ts), que
--    repetem estes REVOKE e estreitam o que a gestão muda.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON aparelho_qr, aparelho_portao FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE UPDATE ON aparelho_qr, aparelho_portao FROM erp_app;
    GRANT UPDATE (usado_em, aparelho_id, encerrado_em, encerramento, encerrado_por) ON aparelho_qr TO erp_app;
  END IF;
END $$;
