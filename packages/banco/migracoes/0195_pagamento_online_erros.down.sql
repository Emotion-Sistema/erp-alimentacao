-- Reverte a 0195 (só em desenvolvimento): a regra da anonimização volta letra por letra à da 0177, e sai a tabela dos erros
-- da conferência. Com algum erro registrado, a reversão é RECUSADA: apagaria o histórico (RC-17).
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pagamento_erro) THEN
    RAISE EXCEPTION 'A 0195 não volta: há erros de conferência de pagamento online registrados (o histórico não se apaga).';
  END IF;
END $$;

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
                                          AND a.dados ->> 'lojaPagamentoId' = g.id::text))))
$$;

DROP TABLE loja_pagamento_erro;
DROP FUNCTION loja_pagamento_erro_so_avanca();
