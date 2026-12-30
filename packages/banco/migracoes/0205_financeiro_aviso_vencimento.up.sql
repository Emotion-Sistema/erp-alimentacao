-- Aviso de vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079): a conta atrasada, a que vence hoje e a que vence
-- amanhã geram um aviso aos sócios, ao administrador, ao financeiro e ao programador, UM por conta por dia. Esta tabela é a marca do "já avisei hoje": a chave (conta, dia)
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
  aviso_id   bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (conta_id, dia)
);
CREATE TRIGGER fin_conta_pagar_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_aviso_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Quando o próprio sistema resolve o aviso (revisões do PR 765, L1, N1 e N3; lido por RESOLVIDO_PELO_SISTEMA_EM, avisos.ts):
-- - a conta foi cancelada;
-- - uma versão nova mudou a parcela avisada (o vencimento ou o valor; ou a parcela saiu). Mudar só o texto não resolve (N1);
-- - o que falta agora na parcela avisada (na versão avisada, sem os pagamentos estornados) é MENOR que o que faltava no aviso:
--   pagou, inteiro ou em parte. É uma comparação de valores, não de horários (N3): um pagamento gravado no mesmo instante do
--   aviso conta igual; e o pagamento estornado faz o aviso voltar (o que falta sobe de novo).
-- Nulo enquanto nada disso aconteceu.
CREATE FUNCTION fin_conta_pagar_aviso_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT x.em FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = m.conta_id),
    (SELECT min(v.em) FROM fin_conta_pagar_versao v
     WHERE v.conta_id = m.conta_id AND v.versao > m.versao
       AND NOT EXISTS (
         SELECT 1 FROM fin_conta_pagar_parcela p JOIN fin_conta_pagar_parcela antes ON antes.numero = p.numero
         JOIN fin_conta_pagar_versao va ON va.id = antes.versao_id AND va.conta_id = m.conta_id AND va.versao = m.versao
         WHERE p.versao_id = v.id AND p.numero = m.parcela AND p.vencimento = antes.vencimento AND p.valor_centavos = antes.valor_centavos)),
    (SELECT max(b.em) FROM fin_conta_pagar_baixa b
     WHERE b.conta_id = m.conta_id AND b.versao = m.versao AND b.parcela = m.parcela
       AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)
     HAVING (SELECT p.valor_centavos FROM fin_conta_pagar_parcela p JOIN fin_conta_pagar_versao va ON va.id = p.versao_id
             WHERE va.conta_id = m.conta_id AND va.versao = m.versao AND p.numero = m.parcela) - coalesce(sum(b.principal_centavos), 0) < m.falta_centavos))
  FROM fin_conta_pagar_aviso m WHERE m.aviso_id = aviso
$$;
