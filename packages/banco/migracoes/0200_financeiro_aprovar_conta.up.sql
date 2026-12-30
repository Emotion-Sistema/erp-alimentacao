-- 0200: contas a pagar, aprovar (E30 PR 3; RC-15; decisão 0079, adendo do PR 3). Só adiciona.
--
-- A conta a pagar é aprovada antes de ser paga (H3, resposta R3): a aprovação vale para UMA versão da conta. Mudou a conta
-- depois (valor, data, categoria), volta a "a aprovar". Quem criou a conta ou gravou qualquer versão dela não a aprova.
-- Aprovam os sócios e o programador (resposta R3, "Só Sócios", e a pergunta P1 do plano, respondida pelo responsável em
-- 29/12/2026: "Programador aprova"). Nada se apaga nem muda (RC-17).

-- Criar o índice abaixo pede a tabela das parcelas só para leitura: desiste em 5 segundos em vez de esperar (e segurar quem
-- lança uma conta) para sempre.
SET LOCAL lock_timeout = '5s';

-- A busca do boleto repetido (gatilho da parcela, 0197; revisão do PR 727, N3) pela linha digitável, só nas parcelas que têm
-- boleto.
CREATE INDEX fin_conta_pagar_parcela_boleto ON fin_conta_pagar_parcela (linha_digitavel) WHERE linha_digitavel IS NOT NULL;

-- Quem aprova, pelo cargo vigente na loja: a mesma lista do aplicativo (`financeiro.contas_pagar_aprovar`); o teste da
-- migração confere que as duas batem.
CREATE FUNCTION fin_pode_aprovar_conta(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral', 'programador'))
$$;

CREATE TABLE fin_conta_pagar_aprovacao (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  integer NOT NULL REFERENCES fin_conta_pagar (id),
  -- A versão aprovada (a que valia na hora). A conta está aprovada só enquanto esta for a versão que vale.
  versao    integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_aprovacao_uma UNIQUE (conta_id, versao)
);
CREATE TRIGGER fin_conta_pagar_aprovacao_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_aprovacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_aprovacao_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_aprovacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A aprovação: a conta travada (a mudança e a aprovação ao mesmo tempo entram uma depois da outra), só READ COMMITTED; a
-- versão é a que vale; a conta não está cancelada; quem aprova tem o cargo e não criou a conta nem gravou versão dela.
CREATE FUNCTION fin_conta_pagar_aprovacao_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual fin_conta_pagar_versao;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se aprova.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id ORDER BY versao DESC LIMIT 1;
  IF atual.versao IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: aprove a versão que vale agora.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT fin_pode_aprovar_conta(NEW.por, conta.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios aprovam contas a pagar.' USING ERRCODE = 'check_violation';
  END IF;
  -- Quem criou a conta ou gravou QUALQUER versão dela não aprova (revisão do PR 736, L2).
  IF NEW.por = conta.criado_por OR EXISTS (SELECT 1 FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id AND por = NEW.por) THEN
    RAISE EXCEPTION 'Quem lançou ou mudou a conta não a aprova: peça a outro sócio.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_aprovacao_regra BEFORE INSERT ON fin_conta_pagar_aprovacao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_aprovacao_regra();
