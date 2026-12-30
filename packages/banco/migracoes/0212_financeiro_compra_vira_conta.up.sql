-- 0212: a compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079, adendo do PR 6).
--
-- A entrada de mercadoria (E09) com fornecedor e custo informado gera, pelo worker, a conta a pagar dela: UMA vez só (a
-- entrada é a chave, também com dois workers). Quem dá a entrada (o gerente, que não vê o financeiro: H12) pode informar o
-- vencimento; sem ele, a conta nasce vencendo no dia da entrada, para o financeiro completar. A entrada desfeita cancela a conta
-- que não tem pagamento, e a correção do custo dá uma versão nova à conta que ainda está como nasceu; nos outros casos, um
-- aviso ao financeiro. Cada um desses acertos é registrado uma vez só (a chave é o movimento que desfez ou corrigiu).
-- Nada muda nem se apaga (RC-17). Só adiciona (e alarga a lista de origens da conta a pagar).

-- ---------------------------------------------------------------- a origem "compra"

ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra'));

-- Desde quando a compra vira conta: as entradas de antes (o estoque já em uso antes do financeiro) não viram conta (R7: o
-- financeiro começa quando o sistema oficial for lançado). Uma linha só.
CREATE TABLE fin_compra_inicio (
  unica  boolean PRIMARY KEY DEFAULT true CHECK (unica),
  desde  timestamptz NOT NULL
);
INSERT INTO fin_compra_inicio (desde) VALUES (clock_timestamp());
CREATE TRIGGER fin_compra_inicio_imutavel BEFORE UPDATE OR DELETE ON fin_compra_inicio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_inicio_sem_truncate BEFORE TRUNCATE ON fin_compra_inicio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- o vencimento informado na entrada (H11, H12)

CREATE TABLE estoque_entrada_vencimento (
  movimento_id bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  vence_em     date NOT NULL,
  por          integer NOT NULL REFERENCES usuario (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER estoque_entrada_vencimento_imutavel BEFORE UPDATE OR DELETE ON estoque_entrada_vencimento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_entrada_vencimento_sem_truncate BEFORE TRUNCATE ON estoque_entrada_vencimento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Só junto da entrada (na mesma transação) e só de uma compra (tipo 'entrada').
CREATE FUNCTION estoque_entrada_vencimento_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM estoque_movimento WHERE id = NEW.movimento_id AND tipo = 'entrada' AND xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'O vencimento entra junto da entrada de mercadoria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER estoque_entrada_vencimento_regra BEFORE INSERT ON estoque_entrada_vencimento FOR EACH ROW EXECUTE FUNCTION estoque_entrada_vencimento_regra();

-- ---------------------------------------------------------------- a conta da compra

-- A entrada que gerou a conta: uma conta por entrada (UNIQUE), gravada junto da conta.
CREATE TABLE fin_conta_pagar_compra (
  conta_id     integer PRIMARY KEY REFERENCES fin_conta_pagar (id),
  movimento_id bigint NOT NULL UNIQUE REFERENCES estoque_movimento (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_conta_pagar_compra_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_compra FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_compra_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_compra FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION fin_conta_pagar_compra_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_conta_pagar WHERE id = NEW.conta_id AND origem = 'compra' AND xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'A compra entra junto da conta a pagar dela (origem compra).' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM estoque_movimento WHERE id = NEW.movimento_id AND tipo = 'entrada') THEN
    RAISE EXCEPTION 'A conta da compra aponta para uma entrada de mercadoria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_compra_regra BEFORE INSERT ON fin_conta_pagar_compra FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_compra_regra();

-- A conta de origem "compra" só nasce com a entrada dela (adiado: a ligação vem depois da conta, na mesma transação).
CREATE FUNCTION fin_conta_pagar_compra_tem_entrada() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.origem = 'compra' AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra WHERE conta_id = NEW.id) THEN
    RAISE EXCEPTION 'A conta da compra nasce com a entrada dela.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_compra_tem_entrada AFTER INSERT ON fin_conta_pagar DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_compra_tem_entrada();

-- Os acertos da conta da compra: a entrada desfeita (o estorno) ou o custo corrigido (o movimento 'custo'). Um por movimento
-- (UNIQUE): o worker repetido, ou dois ao mesmo tempo, nunca cancelam, mudam nem avisam duas vezes.
CREATE TABLE fin_conta_pagar_compra_acerto (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id     integer NOT NULL REFERENCES fin_conta_pagar_compra (conta_id),
  movimento_id bigint NOT NULL UNIQUE REFERENCES estoque_movimento (id),
  -- cancelada: a conta sem pagamento foi cancelada; versao: a conta ganhou a versão com o valor novo; avisada: já paga (ou mudada
  -- à mão), o financeiro foi avisado; nada: o valor corrigido é o mesmo da conta.
  acao         text NOT NULL CHECK (acao IN ('cancelada', 'versao', 'avisada', 'nada')),
  aviso_id     bigint REFERENCES aviso (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_compra_acerto_aviso CHECK ((acao = 'avisada') = (aviso_id IS NOT NULL))
);
CREATE TRIGGER fin_conta_pagar_compra_acerto_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_compra_acerto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_compra_acerto_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_compra_acerto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O acerto é de um movimento que desfaz ou corrige AQUELA entrada.
CREATE FUNCTION fin_conta_pagar_compra_acerto_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entrada bigint;
BEGIN
  SELECT movimento_id INTO entrada FROM fin_conta_pagar_compra WHERE conta_id = NEW.conta_id;
  IF NOT EXISTS (SELECT 1 FROM estoque_movimento m WHERE m.id = NEW.movimento_id
                 AND ((m.tipo = 'estorno' AND m.estorno_de = entrada) OR (m.tipo = 'custo' AND m.corrige_custo_de = entrada))) THEN
    RAISE EXCEPTION 'O acerto é de um movimento que desfaz ou corrige a entrada desta conta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_compra_acerto_regra BEFORE INSERT ON fin_conta_pagar_compra_acerto FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_compra_acerto_regra();
