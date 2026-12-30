-- 0212: a compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079, adendo do PR 6).
--
-- A entrada de mercadoria (E09) com fornecedor e custo informado gera, pelo worker, a conta a pagar dela: UMA vez só (a
-- entrada é a chave, também com dois workers). Quem dá a entrada (o gerente, que não vê o financeiro: H12) pode informar o
-- vencimento; sem ele, a conta nasce vencendo 30 dias depois da entrada (D37), para o financeiro conferir. A entrada desfeita cancela a conta
-- que não tem pagamento, e a correção do custo dá uma versão nova à conta que ainda está como nasceu; nos outros casos, um
-- aviso ao financeiro. Cada um desses acertos é registrado uma vez só (a chave é o movimento que desfez ou corrigiu).
-- Nada muda nem se apaga (RC-17). Só adiciona (e alarga a lista de origens da conta a pagar).

SET LOCAL lock_timeout = '5s';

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
    RAISE EXCEPTION 'O vencimento e o custo informado entram junto da entrada de mercadoria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER estoque_entrada_vencimento_regra BEFORE INSERT ON estoque_entrada_vencimento FOR EACH ROW EXECUTE FUNCTION estoque_entrada_vencimento_regra();

-- O que foi informado de custo em cada item da entrada (revisão do PR 768, L1): o valor das linhas com custo e quantas linhas
-- vieram sem. O estoque guarda o valor do item já com o custo estimado das linhas sem valor; a conta só leva o dinheiro
-- informado (o mesmo item em duas linhas, com valor numa só, leva o valor dessa linha). Gravado junto da entrada.
CREATE TABLE estoque_entrada_item_informado (
  movimento_id     bigint NOT NULL REFERENCES estoque_movimento (id),
  item_id          integer NOT NULL REFERENCES estoque_item (id),
  valor_centavos   bigint NOT NULL CHECK (valor_centavos >= 0),
  linhas           smallint NOT NULL CHECK (linhas >= 1),
  linhas_sem_custo smallint NOT NULL CHECK (linhas_sem_custo BETWEEN 0 AND linhas),
  PRIMARY KEY (movimento_id, item_id)
);
CREATE TRIGGER estoque_entrada_item_informado_imutavel BEFORE UPDATE OR DELETE ON estoque_entrada_item_informado FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_entrada_item_informado_sem_truncate BEFORE TRUNCATE ON estoque_entrada_item_informado FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_entrada_item_informado_regra BEFORE INSERT ON estoque_entrada_item_informado FOR EACH ROW EXECUTE FUNCTION estoque_entrada_vencimento_regra();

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

-- ---------------------------------------------------------------- a compra que não virou conta (revisão do PR 768, B1)

-- Cada tentativa que falhou (o erro, para quem for ver). Depois de 3, a entrada sai da fila e o financeiro é avisado uma vez
-- (lança a conta à mão); as outras entradas seguem (a que falhou vai para o fim da fila).
CREATE TABLE fin_compra_tentativa (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movimento_id bigint NOT NULL REFERENCES estoque_movimento (id),
  erro         text NOT NULL CHECK (length(erro) BETWEEN 1 AND 500),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin_compra_tentativa_movimento ON fin_compra_tentativa (movimento_id);
CREATE TRIGGER fin_compra_tentativa_imutavel BEFORE UPDATE OR DELETE ON fin_compra_tentativa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_tentativa_sem_truncate BEFORE TRUNCATE ON fin_compra_tentativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE fin_compra_falha_aviso (
  movimento_id bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  aviso_id     bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_compra_falha_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_compra_falha_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_falha_aviso_sem_truncate BEFORE TRUNCATE ON fin_compra_falha_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- o aviso de valor incompleto se resolve sozinho (2ª rodada, L6)

-- O aviso "valor incompleto" sai sozinho da lista quando o custo fica completo (cada item que tinha linha sem custo recebeu a
-- correção de custo: a hora é a da última delas) ou quando a conta é cancelada (o que vier primeiro). A mesma regra do valor da
-- compra (a correção de custo de um item dá o valor certo daquele item). Nada se apaga: o aviso continua, só resolvido.
CREATE FUNCTION fin_compra_incompleta_resolvida_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT x.em FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = (a.dados->>'contaId')::int),
    (SELECT CASE WHEN count(*) > 0 AND bool_and(cor.em IS NOT NULL) THEN max(cor.em) END
     FROM estoque_entrada_item_informado ii
     CROSS JOIN LATERAL (
       SELECT min(cm.criado_em) AS em FROM estoque_movimento cm JOIN estoque_movimento_item ci ON ci.movimento_id = cm.id
       WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = ii.movimento_id AND ci.item_id = ii.item_id) cor
     WHERE ii.movimento_id = (a.dados->>'entradaId')::bigint AND ii.linhas_sem_custo > 0))
  FROM aviso a WHERE a.id = aviso AND a.tipo = 'fin.conta_pagar.compra_incompleta'
$$;

-- ---------------------------------------------------------------- o worker só mexe na conta da compra (revisão do PR 768, L2)

-- O worker grava a conta da compra; nunca uma conta de outra origem (a lançada à mão é da gestão): nem a conta, nem versão,
-- parcela ou cancelamento dela. A conferência é pelo papel de quem grava (`current_user`).
CREATE FUNCTION fin_conta_pagar_worker_so_compra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  origem text;
BEGIN
  IF current_user <> 'erp_worker' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar' THEN
    origem := NEW.origem;
  ELSIF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
    SELECT c.origem INTO origem FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE v.id = NEW.versao_id;
  ELSE
    SELECT c.origem INTO origem FROM fin_conta_pagar c WHERE c.id = NEW.conta_id;
  END IF;
  IF origem IS DISTINCT FROM 'compra' THEN
    RAISE EXCEPTION 'O worker só grava a conta da compra recebida.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_worker_so_compra BEFORE INSERT ON fin_conta_pagar FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_worker_so_compra();
CREATE TRIGGER fin_conta_pagar_versao_worker_so_compra BEFORE INSERT ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_worker_so_compra();
CREATE TRIGGER fin_conta_pagar_parcela_worker_so_compra BEFORE INSERT ON fin_conta_pagar_parcela FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_worker_so_compra();
CREATE TRIGGER fin_conta_pagar_cancelamento_worker_so_compra BEFORE INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_worker_so_compra();
