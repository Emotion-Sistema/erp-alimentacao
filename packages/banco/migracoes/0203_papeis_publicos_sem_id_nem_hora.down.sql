-- Volta da 0203: a loja volta a inserir nas tabelas inteiras (e a ter USAGE em todas as sequências, menos a da matrícula da
-- equipe, decisão 0063) e o totem volta a inserir em estoque_reserva_linha inteira (e a ter USAGE nas sequências das tabelas em
-- que insere), exatamente como a implantação deixava antes (papeis-regras.ts antes da S3). Reabre o furo: só para voltar o
-- código junto.

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE s text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    -- O REVOKE na tabela tira o INSERT das colunas; depois, a tabela inteira.
    REVOKE INSERT ON
      auditoria, cartao_simulador_cobranca, cliente_aceite, cliente_codigo, cliente_conta_fim, cliente_convenio_fim,
      cliente_convenio_pedido, cliente_evento, cliente_funcionario_fim, clube_membro_fim, clube_ofertas_inscricao,
      clube_ofertas_inscricao_fim, clube_resgate_item, estoque_item, estoque_movimento, estoque_movimento_item,
      estoque_movimento_linha, estoque_reposicao_estado, estoque_reposicao_evento, estoque_reserva,
      estoque_reserva_fim, estoque_reserva_linha, estoque_saldo, limite_publico, limite_tentativa,
      loja_aviso_inscricao, loja_aviso_inscricao_fim, loja_na_entrega_telefone, loja_pagamento, loja_pedido,
      loja_pedido_contato, loja_pedido_link, loja_pedido_na_entrega, mesa_sessao, mesa_sessao_evento, pedido,
      pedido_desconto, pedido_fim, pedido_item, pedido_item_consumo, pedido_item_para_quem, pedido_pagamento,
      pedido_pagamento_estorno, pedido_rodada, pedido_rodada_evento, pix_simulador_cobranca, pix_simulador_pagamento,
      producao_ticket, producao_ticket_item
    FROM erp_loja;
    GRANT INSERT ON
      auditoria, cartao_simulador_cobranca, cliente_aceite, cliente_codigo, cliente_conta_fim, cliente_convenio_fim,
      cliente_convenio_pedido, cliente_evento, cliente_funcionario_fim, clube_membro_fim, clube_ofertas_inscricao,
      clube_ofertas_inscricao_fim, clube_resgate_item, estoque_item, estoque_movimento, estoque_movimento_item,
      estoque_movimento_linha, estoque_reposicao_estado, estoque_reposicao_evento, estoque_reserva,
      estoque_reserva_fim, estoque_reserva_linha, estoque_saldo, limite_publico, limite_tentativa,
      loja_aviso_inscricao, loja_aviso_inscricao_fim, loja_na_entrega_telefone, loja_pagamento, loja_pedido,
      loja_pedido_contato, loja_pedido_link, loja_pedido_na_entrega, mesa_sessao, mesa_sessao_evento, pedido,
      pedido_desconto, pedido_fim, pedido_item, pedido_item_consumo, pedido_item_para_quem, pedido_pagamento,
      pedido_pagamento_estorno, pedido_rodada, pedido_rodada_evento, pix_simulador_cobranca, pix_simulador_pagamento,
      producao_ticket, producao_ticket_item
    TO erp_loja;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO erp_loja;
    REVOKE ALL ON SEQUENCE usuario_matricula_seq FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT ON estoque_reserva_linha FROM erp_totem;
    GRANT INSERT ON estoque_reserva_linha TO erp_totem;
    -- As sequências das tabelas em que o totem insere (o que permissoesDoTotem dava antes da S3).
    FOR s IN SELECT pg_get_serial_sequence(format('%I', t), c.attname)
      FROM unnest(ARRAY['pedido', 'pedido_rodada', 'pedido_item', 'pedido_rodada_evento', 'pedido_fim', 'estoque_item', 'estoque_reserva', 'estoque_reserva_linha', 'estoque_reserva_fim', 'loja_pedido', 'clube_resgate_item', 'loja_pagamento', 'totem_cartao_cobranca', 'pix_simulador_cobranca']) t
      JOIN pg_attribute c ON c.attrelid = to_regclass(format('%I', t)) AND c.attnum > 0 AND NOT c.attisdropped
      WHERE pg_get_serial_sequence(format('%I', t), c.attname) IS NOT NULL LOOP
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO erp_totem', s);
    END LOOP;
  END IF;
END $$;
