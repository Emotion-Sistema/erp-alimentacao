-- Aviso de vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079): a conta atrasada, a que vence hoje e a que vence
-- amanhã geram
-- um aviso ao financeiro e aos sócios, UM por conta por dia. Esta tabela é a marca do "já avisei hoje": a chave (conta, dia)
-- garante um só, também com dois workers ao mesmo tempo. Só se acrescenta (nada muda, nada se apaga: RC-17). Quem grava é o
-- worker; a gestão só lê.
SET LOCAL lock_timeout = '5s';

CREATE TABLE fin_conta_pagar_aviso (
  conta_id   integer NOT NULL REFERENCES fin_conta_pagar (id),
  -- O dia da loja (no fuso da unidade) em que o aviso saiu.
  dia        date NOT NULL,
  tipo       text NOT NULL CHECK (tipo IN ('atrasada', 'vence_hoje', 'vence_amanha')),
  -- A versão da conta, a parcela que gerou o aviso e o que faltava pagar dela (para conferir depois e para o sistema resolver o
  -- aviso quando a conta muda ou a parcela recebe pagamento).
  versao     integer NOT NULL CHECK (versao >= 1),
  parcela    integer NOT NULL CHECK (parcela >= 1),
  vencimento date NOT NULL,
  falta_centavos bigint NOT NULL CHECK (falta_centavos > 0),
  aviso_id   bigint NOT NULL REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (conta_id, dia)
);
CREATE TRIGGER fin_conta_pagar_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_aviso_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Quando o próprio sistema resolve o aviso (revisão do PR 765, L1; lido por RESOLVIDO_PELO_SISTEMA_EM, avisos.ts): a conta foi
-- cancelada, ganhou uma versão nova (mudou data ou valor) ou a parcela avisada recebeu pagamento depois do aviso (inteiro ou em
-- parte; o estornado não conta). Nulo enquanto nada disso aconteceu.
CREATE FUNCTION fin_conta_pagar_aviso_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT x.em FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = m.conta_id),
    (SELECT min(v.em) FROM fin_conta_pagar_versao v WHERE v.conta_id = m.conta_id AND v.versao > m.versao),
    (SELECT min(b.em) FROM fin_conta_pagar_baixa b
     WHERE b.conta_id = m.conta_id AND b.versao = m.versao AND b.parcela = m.parcela AND b.em >= m.em
       AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)))
  FROM fin_conta_pagar_aviso m WHERE m.aviso_id = aviso
$$;
