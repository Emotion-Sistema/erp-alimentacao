-- 0195: a conferência do worker conta os erros SEGUIDOS do provedor em cada pagamento online e, no limite, desiste (revisão
-- das filas, PR 461, pendência 3; revisão do PR 719). Antes, o pagamento em que o provedor dizia "paga" com dados que o sistema
-- não aceita dava erro a cada volta (30 s), ficava "aguardando" para sempre (segurando a reserva do estoque e o telefone do
-- cliente) e ninguém era avisado.
--
-- 1. Uma linha por pagamento que já teve erro do provedor: os erros seguidos (`seguidos`; uma resposta válida zera), o total
--    (só sobe, como histórico), a primeira e a última vez, e quando o worker desistiu (uma vez só; quem desiste é a mesma
--    transação que encerra o pagamento). Nada aqui se apaga (RC-17). Sem dado do cliente nem a mensagem do erro. As permissões
--    por coluna (só o worker; a gestão, a loja e o totem nada) estão em papeis-regras.ts.
-- 2. A anonimização (0177) também segura o contato do pedido cujo Pix online foi desistido, por 30 dias depois do alerta
--    "Pagamento online não conferido" (como o cartão sem confirmação). O resto da função é igual ao da 0177.
--
-- A chave estrangeira para loja_pagamento e a troca da função pedem uma trava rápida: com uma venda parada na frente, desiste em
-- 5 segundos (e a implantação tenta de novo) em vez de segurar a loja.
SET LOCAL lock_timeout = '5s';

CREATE TABLE loja_pagamento_erro (
  loja_pagamento_id integer PRIMARY KEY REFERENCES loja_pagamento (id),
  seguidos          integer NOT NULL DEFAULT 1 CHECK (seguidos >= 0),
  total             integer NOT NULL DEFAULT 1 CHECK (total >= 1),
  primeira_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  ultima_em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  desistiu_em       timestamptz,
  CONSTRAINT loja_pagamento_erro_ordem CHECK (seguidos <= total AND ultima_em >= primeira_em AND (desistiu_em IS NULL OR desistiu_em >= primeira_em))
);

-- O total só sobe, a primeira hora não muda, a última não volta, e a desistência, uma vez gravada, não muda nem some. Os
-- seguidos podem voltar a zero (a resposta válida do provedor).
CREATE FUNCTION loja_pagamento_erro_so_avanca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.loja_pagamento_id <> OLD.loja_pagamento_id OR NEW.primeira_em <> OLD.primeira_em OR NEW.total < OLD.total
     OR NEW.ultima_em < OLD.ultima_em OR (OLD.desistiu_em IS NOT NULL AND NEW.desistiu_em IS DISTINCT FROM OLD.desistiu_em) THEN
    RAISE EXCEPTION 'Os erros da conferência de um pagamento online só sobem, e a desistência não muda.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_erro_so_avanca BEFORE UPDATE ON loja_pagamento_erro FOR EACH ROW EXECUTE FUNCTION loja_pagamento_erro_so_avanca();
CREATE TRIGGER loja_pagamento_erro_sem_apagar BEFORE DELETE ON loja_pagamento_erro FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pagamento_erro_sem_truncate BEFORE TRUNCATE ON loja_pagamento_erro FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. A regra da anonimização (a da 0177 mais o Pix online desistido, no fim).
CREATE OR REPLACE FUNCTION loja_pedido_anonimizavel(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
    WHERE o.id = p_loja_pedido
      AND (o.conta_id IS NULL OR (EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                  AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id)))
      AND CASE WHEN f.pedido_id IS NOT NULL THEN o.conta_id IS NOT NULL OR f.em <= now() - interval '90 days'
               ELSE greatest(p.aberto_em, o.criado_em) <= now() - loja_pedido_parado_prazo()
                    AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.estado = 'pago')
                    AND NOT EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = o.pedido_id
                                      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
                                      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado = 'estornado'))
                    AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id) END
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id
                        AND (g.estado IN ('criando', 'aguardando', 'incerto', 'estorno_pendente') OR g.conferir_pedido_em IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g JOIN loja_estorno e ON e.loja_pagamento_id = g.id
                      WHERE g.loja_pedido_id = o.id AND e.estado NOT IN ('estornado', 'resolvido_a_mao'))
      AND NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.pedido_id = o.pedido_id AND c.estado = 'aguardando')
      -- O Pix online encerrado que o provedor ainda não confirmou como não pago (0139): enquanto o worker pergunta e por 30
      -- dias depois do alerta "Pix não conferido" (o cabeçalho).
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.forma = 'pix' AND g.estado IN ('expirado', 'falhou')
                        AND g.txid IS NOT NULL AND (g.respondida_em IS NULL OR g.respondida_em < g.expira_em)
                        AND (g.sem_resposta_em IS NULL OR g.sem_resposta_em > now() - interval '30 days'))
      -- O cartão online sem confirmação da operadora: enquanto o sistema confere, já segura ('incerto', acima); depois que o
      -- prazo da conferência acaba ('falhou' com 'sem_confirmacao' e o alerta para a gerência), por 30 dias depois do alerta
      -- (o cabeçalho). O alerta é gravado junto com o 'falhou' e sempre depois do encerramento: com o encerramento de menos
      -- de 30 dias, segura sem procurar o alerta.
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.forma = 'cartao' AND g.estado = 'falhou'
                        AND g.motivo = 'sem_confirmacao'
                        AND (g.encerrado_em > now() - interval '30 days'
                             OR EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = p.unidade_id AND a.criado_em > now() - interval '30 days'
                                          AND a.criado_em >= g.encerrado_em AND a.tipo = 'loja_online.cartao_sem_confirmacao'
                                          AND a.dados ->> 'lojaPagamentoId' = g.id::text)))
      -- O Pix ONLINE de que a conferência desistiu (0195: 'falhou' com 'sem_confirmacao', gravado junto com o alerta "Pagamento
      -- online não conferido" para a gerência conferir no banco e, se foi pago, devolver): por 30 dias depois do alerta, como o
      -- cartão sem confirmação acima (revisão do PR 719, L5). A desistência também grava o sem_resposta_em, mas a regra do Pix
      -- encerrado acima não segura quando o banco já tinha respondido "não pago" depois da validade.
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.forma = 'pix' AND g.estado = 'falhou'
                        AND g.motivo = 'sem_confirmacao'
                        AND (g.encerrado_em > now() - interval '30 days'
                             OR EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = p.unidade_id AND a.criado_em > now() - interval '30 days'
                                          AND a.criado_em >= g.encerrado_em AND a.tipo = 'loja_online.pagamento_sem_conferir'
                                          AND a.dados ->> 'lojaPagamentoId' = g.id::text))))
$$;
