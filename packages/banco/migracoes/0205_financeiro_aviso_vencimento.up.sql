-- Aviso de vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079): a conta atrasada, a que vence hoje e a que vence
-- amanhã geram
-- um aviso ao financeiro e aos sócios, UM por conta por dia. Esta tabela é a marca do "já avisei hoje": a chave (conta, dia)
-- garante um só, também com dois workers ao mesmo tempo. Só se acrescenta (nada muda, nada se apaga: RC-17). Quem grava é o
-- worker; a gestão só lê.
CREATE TABLE fin_conta_pagar_aviso (
  conta_id   integer NOT NULL REFERENCES fin_conta_pagar (id),
  -- O dia da loja (no fuso da unidade) em que o aviso saiu.
  dia        date NOT NULL,
  tipo       text NOT NULL CHECK (tipo IN ('atrasada', 'vence_hoje', 'vence_amanha')),
  -- A parcela que gerou o aviso e o que faltava pagar dela (para conferir depois).
  parcela    integer NOT NULL CHECK (parcela >= 1),
  vencimento date NOT NULL,
  falta_centavos bigint NOT NULL CHECK (falta_centavos > 0),
  aviso_id   bigint NOT NULL REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (conta_id, dia)
);
CREATE TRIGGER fin_conta_pagar_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_aviso_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
