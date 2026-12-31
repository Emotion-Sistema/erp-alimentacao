-- Resumo das contas a pagar (E30, decisão 0079, resposta do responsável de 31/12/2026: "Um aviso para cada e um aviso com
-- resumo."): além do aviso de cada conta (0205), UM aviso por dia, por loja, aos mesmos cargos (D33), com quantas contas estão
-- atrasadas, quantas vencem hoje e o total que falta pagar nelas. Sem nenhuma atrasada nem vencendo hoje, ele não sai.
-- Esta tabela é a marca do "já mandei o resumo hoje": a chave (loja, dia) garante um só, também com dois workers ao mesmo tempo.
-- Só se acrescenta (nada muda, nada se apaga: RC-17). Quem grava é o worker; a gestão só lê.
SET LOCAL lock_timeout = '5s';

-- O que está pendente na loja no dia `p_dia` (o dia da loja, no fuso dela): as contas com parcela atrasada (vencida antes do dia)
-- e as que vencem no dia, e o total que falta pagar nessas parcelas. As mesmas regras do aviso de cada conta (0205 e 0220):
-- a versão que vale, sem os pagamentos estornados; a conta cancelada e a paga pelo sócio (aporte em vigor, D58) não contam.
-- Uma conta com uma parcela atrasada e outra vencendo hoje conta uma vez, como atrasada (a ordem da D35); o total leva as duas
-- parcelas. As parcelas que ainda vão vencer não entram no total. Usada pelo worker (o resumo) e pelo resolvido do resumo.
CREATE FUNCTION fin_conta_pagar_pendencias(p_unidade integer, p_dia date)
RETURNS TABLE (atrasadas integer, vencem_hoje integer, falta_centavos bigint) LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  WITH atual AS (
    SELECT DISTINCT ON (v.conta_id) v.conta_id, v.id AS versao_id, v.versao
    FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id
    WHERE c.unidade_id = p_unidade
    ORDER BY v.conta_id, v.versao DESC
  ), falta AS (
    SELECT a.conta_id, p.vencimento,
      p.valor_centavos - coalesce((SELECT sum(b.principal_centavos) FROM fin_conta_pagar_baixa b
        WHERE b.conta_id = a.conta_id AND b.versao = a.versao AND b.parcela = p.numero
          AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)), 0) AS falta
    FROM atual a JOIN fin_conta_pagar_parcela p ON p.versao_id = a.versao_id
    WHERE p.vencimento <= p_dia
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = a.conta_id)
      AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento m WHERE m.conta_pagar_id = a.conta_id
        AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id))
  ), por_conta AS (
    SELECT conta_id, min(vencimento) AS primeira, sum(falta) AS falta FROM falta WHERE falta > 0 GROUP BY conta_id
  )
  SELECT (count(*) FILTER (WHERE primeira < p_dia))::integer, (count(*) FILTER (WHERE primeira = p_dia))::integer, coalesce(sum(falta), 0)::bigint
  FROM por_conta
$$;

CREATE TABLE fin_conta_pagar_resumo (
  unidade_id     integer NOT NULL REFERENCES unidade (id),
  -- O dia da loja (no fuso da unidade) do resumo.
  dia            date NOT NULL,
  -- O que o resumo contou quando saiu (o texto do aviso diz o mesmo).
  atrasadas      integer NOT NULL CHECK (atrasadas >= 0),
  vencem_hoje    integer NOT NULL CHECK (vencem_hoje >= 0),
  falta_centavos bigint NOT NULL CHECK (falta_centavos > 0),
  aviso_id       bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (unidade_id, dia),
  -- Sem nenhuma atrasada nem vencendo hoje, o resumo não sai.
  CHECK (atrasadas + vencem_hoje > 0)
);
CREATE TRIGGER fin_conta_pagar_resumo_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_resumo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_resumo_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_resumo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Quando o próprio sistema resolve o resumo (lido por RESOLVIDO_PELO_SISTEMA_EM, avisos.ts):
-- - no fim do dia da loja (a meia-noite seguinte, no fuso dela): amanhã sai outro, se ainda houver o que pagar. O dia que já
--   terminou devolve o fim do dia SEM recalcular as pendências (revisão do PR 786, L2: com 1.500 contas e 61 resumos na central,
--   recalcular levava 371 ms), mesmo que as contas tenham acabado antes;
-- - quando não resta, naquele dia, nenhuma conta atrasada nem vencendo hoje (todas pagas, canceladas, mudadas para depois ou
--   pagas pelo sócio): na hora do último pagamento, cancelamento, versão nova ou aporte da loja (ou na hora do resumo, se for
--   depois). É uma comparação do que falta agora, não de horários: o pagamento estornado faz o resumo voltar a ficar em aberto.
-- Nulo enquanto nada disso aconteceu.
CREATE FUNCTION fin_conta_pagar_resumo_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  -- O CASE só calcula o ramo que vale: o dia que terminou não chega às pendências.
  SELECT CASE
    WHEN now() >= r.fim THEN r.fim
    WHEN (SELECT p.atrasadas + p.vencem_hoje FROM fin_conta_pagar_pendencias(r.unidade_id, r.dia) p) = 0 THEN greatest(r.em,
      (SELECT max(b.em) FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id WHERE c.unidade_id = r.unidade_id),
      (SELECT max(x.em) FROM fin_conta_pagar_cancelamento x JOIN fin_conta_pagar c ON c.id = x.conta_id WHERE c.unidade_id = r.unidade_id),
      (SELECT max(v.em) FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE c.unidade_id = r.unidade_id),
      (SELECT max(m.em) FROM fin_socio_movimento m JOIN fin_conta_pagar c ON c.id = m.conta_pagar_id WHERE c.unidade_id = r.unidade_id)) END
  FROM (SELECT r.unidade_id, r.dia, r.em, (r.dia + 1)::timestamp AT TIME ZONE u.fuso_horario AS fim
        FROM fin_conta_pagar_resumo r JOIN unidade u ON u.id = r.unidade_id WHERE r.aviso_id = aviso) r
$$;
