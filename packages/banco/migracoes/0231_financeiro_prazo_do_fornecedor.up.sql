-- O prazo de pagamento do fornecedor e a compra sem valor (E30, decisão 0079, D37 e D41 atualizadas; respostas do responsável de
-- 31/12/2026: "É possível isso ser manual? Daí combina direto com cada fornecedor." e "Pode gerar aviso."):
-- - no cadastro de cada fornecedor, o prazo de pagamento combinado com ele, em dias (manual, opcional). A entrada de mercadoria
--   sem "Vence em" vira conta vencendo esse prazo depois da entrada; o "Vence em" digitado continua valendo acima de tudo;
-- - o fornecedor sem prazo continua com 30 dias, e a conta nasce com um aviso ao financeiro para conferir o vencimento (a marca
--   é `fin_compra_sem_prazo_aviso`, uma por conta);
-- - a compra com fornecedor e sem nenhum custo informado continua sem virar conta, e passa a gerar um aviso ao financeiro, um por
--   entrada (a marca é `fin_compra_sem_valor_aviso`), que sai sozinho quando a conta nasce.
-- As marcas só se acrescentam (RC-17); quem grava é o worker; a gestão só lê.
SET LOCAL lock_timeout = '5s';

-- De 0 (paga no dia da entrada) a 180 dias. Nulo: sem prazo cadastrado.
ALTER TABLE fornecedor ADD COLUMN prazo_pagamento_dias integer CHECK (prazo_pagamento_dias BETWEEN 0 AND 180);

CREATE TABLE fin_compra_sem_prazo_aviso (
  conta_id integer PRIMARY KEY REFERENCES fin_conta_pagar (id),
  aviso_id bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_compra_sem_prazo_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_compra_sem_prazo_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_sem_prazo_aviso_sem_truncate BEFORE TRUNCATE ON fin_compra_sem_prazo_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE fin_compra_sem_valor_aviso (
  movimento_id bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  aviso_id     bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_compra_sem_valor_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_compra_sem_valor_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_sem_valor_aviso_sem_truncate BEFORE TRUNCATE ON fin_compra_sem_valor_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O aviso "confira o vencimento" sai sozinho quando o financeiro mexe na conta (uma versão nova lançada à mão, que não é a da
-- correção de custo da compra), quando a conta é cancelada, quando é paga inteira (a versão que vale, sem os pagamentos estornados:
-- na hora do último pagamento) ou quando é paga pelo sócio (aporte em vigor, D58; revisão do PR 789, L2). O pagamento ou o aporte
-- estornado faz o aviso voltar. Lido por RESOLVIDO_PELO_SISTEMA_EM (avisos.ts).
CREATE FUNCTION fin_compra_sem_prazo_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT x.em FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = s.conta_id),
    (SELECT min(v.em) FROM fin_conta_pagar_versao v WHERE v.conta_id = s.conta_id AND v.chave NOT LIKE 'compra-%'),
    (SELECT min(m.em) FROM fin_socio_movimento m WHERE m.conta_pagar_id = s.conta_id
       AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)),
    (SELECT max(b.em) FROM fin_conta_pagar_baixa b
       JOIN LATERAL (SELECT v.id, v.versao FROM fin_conta_pagar_versao v WHERE v.conta_id = s.conta_id ORDER BY v.versao DESC LIMIT 1) atual ON b.versao = atual.versao
     WHERE b.conta_id = s.conta_id AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)
     HAVING NOT EXISTS (
       SELECT 1 FROM fin_conta_pagar_parcela p
       WHERE p.versao_id = (SELECT v.id FROM fin_conta_pagar_versao v WHERE v.conta_id = s.conta_id ORDER BY v.versao DESC LIMIT 1)
         AND p.valor_centavos > coalesce((SELECT sum(b2.principal_centavos) FROM fin_conta_pagar_baixa b2
           WHERE b2.conta_id = s.conta_id AND b2.parcela = p.numero AND b2.versao = (SELECT max(v.versao) FROM fin_conta_pagar_versao v WHERE v.conta_id = s.conta_id)
             AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b2.id)), 0))))
  FROM fin_compra_sem_prazo_aviso s WHERE s.aviso_id = aviso
$$;

-- O aviso da compra sem valor sai sozinho quando a conta dela nasce (o custo foi informado), quando a entrada é desfeita, ou
-- quando vem o aviso das 3 falhas daquela entrada (que pede outra coisa).
CREATE FUNCTION fin_compra_sem_valor_resolvido_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    (SELECT k.em FROM fin_conta_pagar_compra k WHERE k.movimento_id = s.movimento_id),
    (SELECT min(x.criado_em) FROM estoque_movimento x WHERE x.estorno_de = s.movimento_id),
    (SELECT f.em FROM fin_compra_falha_aviso f WHERE f.movimento_id = s.movimento_id))
  FROM fin_compra_sem_valor_aviso s WHERE s.aviso_id = aviso
$$;
