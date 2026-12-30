-- Segurança S3 (decisão 0059, adendo S3): os papéis públicos (a loja, erp_loja, e o totem, erp_totem) não escolhem o id nem a
-- hora em tabela nenhuma.
--
-- Condição: alguém executar SQL como a loja (o processo da loja invadido ou uma injeção). Com o INSERT na tabela inteira, a loja
-- gravava com OVERRIDING SYSTEM VALUE o PRÓXIMO id de uma tabela sem a sequência andar: o próximo INSERT verdadeiro caía na chave
-- primária (23505). Provado pelo revisor na auditoria e no estoque_movimento: a baixa do balcão e toda ação auditada paravam.
-- O mesmo valia para o pedido, a rodada, o item, o ticket, o pagamento: as 49 tabelas em que a loja inseria inteiras (a outbox
-- e os avisos já iam por coluna, 0198). E ela gravava a hora que quisesse (criado_em, em, lancado_em) no histórico (RC-17).
-- Além disso, a loja tinha USAGE em todas as sequências e o totem nas das tabelas dele: com nextval() em laço, uma sequência
-- integer (pedido, rodada, item, ticket) chegava ao fim (2.147.483.647) e nada mais nascia. UPDATE nas sequências (setval)
-- nenhum dos dois tinha.
--
-- Agora (as mesmas listas de TABELAS_DA_LOJA.inserirColunas e TABELAS_DO_TOTEM em papeis-regras.ts, que o papeis.ts aplica a cada
-- implantação):
--   1. a loja insere em cada uma dessas tabelas SÓ pelas colunas que o código grava: nunca o id (identidade) nem a hora que o
--      banco preenche. O RETURNING id continua (a leitura não muda). A outbox e os avisos já eram assim (0198);
--   2. o totem: a única tabela em que inseria inteira (estoque_reserva_linha, sem id nem hora) passa a ser por coluna também;
--   3. nenhuma permissão em sequência para os dois (a identidade GENERATED ALWAYS não pede permissão na sequência a quem insere
--      sem o id). O site (erp_site, erp_site_orcamento) já não insere em tabela nem usa sequência (só visões e funções).
-- Nada muda para a gestão e o worker. Sem trava longa: só permissões (o GRANT e o REVOKE pedem uma trava curta no catálogo).

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    -- O REVOKE na tabela tira também o INSERT das colunas; depois, só as colunas do código.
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
    GRANT INSERT (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes, ip) ON auditoria TO erp_loja;
    GRANT INSERT (referencia, valor_centavos, resultado, id_pagamento, pago_em) ON cartao_simulador_cobranca TO erp_loja;
    GRANT INSERT (conta_id, tipo, versao) ON cliente_aceite TO erp_loja;
    GRANT INSERT (email_resumo, codigo_resumo, aparelho_resumo, expira_em) ON cliente_codigo TO erp_loja;
    GRANT INSERT (conta_id) ON cliente_conta_fim TO erp_loja;
    GRANT INSERT (pedido_id, motivo) ON cliente_convenio_fim TO erp_loja;
    GRANT INSERT (conta_id, convenio_id, pessoa_id, codigo) ON cliente_convenio_pedido TO erp_loja;
    GRANT INSERT (conta_id, tipo) ON cliente_evento TO erp_loja;
    GRANT INSERT (vinculo_id, motivo) ON cliente_funcionario_fim TO erp_loja;
    GRANT INSERT (membro_id, motivo) ON clube_membro_fim TO erp_loja;
    GRANT INSERT (conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo) ON clube_ofertas_inscricao TO erp_loja;
    GRANT INSERT (inscricao_id, motivo) ON clube_ofertas_inscricao_fim TO erp_loja;
    GRANT INSERT (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) ON clube_resgate_item TO erp_loja;
    GRANT INSERT (ingrediente_id, preparo_id, area_preparo) ON estoque_item TO erp_loja;
    GRANT INSERT (tipo, motivo, observacao, autor_id, recebido_por, estorno_de, corrige_custo_de, chave, assinatura, origem_tipo, origem_id, fornecedor_id, nota_numero, nota_data, ficha_versao_id, previsto, contagem_id) ON estoque_movimento TO erp_loja;
    GRANT INSERT (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado, valor_informado) ON estoque_movimento_item TO erp_loja;
    GRANT INSERT (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica) ON estoque_movimento_linha TO erp_loja;
    GRANT INSERT (item_id, area, situacao, usando_guardado, abastecer, quantidade, em_uso, guardado, dia, movimento_id) ON estoque_reposicao_estado TO erp_loja;
    GRANT INSERT (item_id, area, tipo, de, para, quantidade, em_uso, movimento_id, aviso_id) ON estoque_reposicao_evento TO erp_loja;
    GRANT INSERT (rodada_id, expira_em, por) ON estoque_reserva TO erp_loja;
    GRANT INSERT (reserva_id, situacao, por, movimento_id) ON estoque_reserva_fim TO erp_loja;
    GRANT INSERT (reserva_id, item_id, area, quantidade) ON estoque_reserva_linha TO erp_loja;
    GRANT INSERT (lote_id, area, local, bloqueado, item_id, quantidade) ON estoque_saldo TO erp_loja;
    GRANT INSERT (chave, janela, contagem) ON limite_publico TO erp_loja;
    GRANT INSERT (chave, janela, contagem) ON limite_tentativa TO erp_loja;
    GRANT INSERT (loja_pedido_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial) ON loja_aviso_inscricao TO erp_loja;
    GRANT INSERT (inscricao_id, motivo) ON loja_aviso_inscricao_fim TO erp_loja;
    GRANT INSERT (loja_pedido_id, resumo) ON loja_na_entrega_telefone TO erp_loja;
    GRANT INSERT (loja_pedido_id, forma, provedor, valor_centavos, txid, expira_em) ON loja_pagamento TO erp_loja;
    GRANT INSERT (pedido_id, chave, ip_resumo, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos, convenio_id, convenio_pessoa_id, fatura_centavos, clube_versao_id, clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos, clube_presente_id, corpo_resumo) ON loja_pedido TO erp_loja;
    GRANT INSERT (loja_pedido_id, nome, telefone, endereco) ON loja_pedido_contato TO erp_loja;
    GRANT INSERT (resumo, loja_pedido_id) ON loja_pedido_link TO erp_loja;
    GRANT INSERT (loja_pedido_id, forma, valor_centavos, troco_para_centavos, config_id) ON loja_pedido_na_entrega TO erp_loja;
    GRANT INSERT (pedido_id, mesa_qr_id, resumo, numero, nome) ON mesa_sessao TO erp_loja;
    GRANT INSERT (sessao_id, tipo, motivo, por) ON mesa_sessao_evento TO erp_loja;
    GRANT INSERT (unidade_id, tipo, canal, aberto_por, nome, nome_na_tv) ON pedido TO erp_loja;
    GRANT INSERT (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia) ON pedido_desconto TO erp_loja;
    GRANT INSERT (pedido_id, situacao, por) ON pedido_fim TO erp_loja;
    GRANT INSERT (rodada_id, produto_id, quantidade, escolha, observacao, origem, cliente, lancado_por, chave, unitario_centavos, total_centavos, preco, sessao_id) ON pedido_item TO erp_loja;
    GRANT INSERT (pedido_item_id, produto_id, adicional_id, ficha_id, ficha_versao_id, ingrediente_id, preparo_id, area, quantidade, exata, sem_baixa, motivo) ON pedido_item_consumo TO erp_loja;
    GRANT INSERT (pedido_item_id, para) ON pedido_item_para_quem TO erp_loja;
    GRANT INSERT (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id, loja_pedido_id) ON pedido_pagamento TO erp_loja;
    GRANT INSERT (pagamento_id, sessao_id, motivo, autorizado_por, por) ON pedido_pagamento_estorno TO erp_loja;
    GRANT INSERT (pedido_id, numero, criada_por) ON pedido_rodada TO erp_loja;
    GRANT INSERT (rodada_id, de, para, por) ON pedido_rodada_evento TO erp_loja;
    GRANT INSERT (txid, valor_centavos, expira_em) ON pix_simulador_cobranca TO erp_loja;
    GRANT INSERT (id_pagamento, txid, valor_centavos) ON pix_simulador_pagamento TO erp_loja;
    GRANT INSERT (rodada_id, tipo_producao_id) ON producao_ticket TO erp_loja;
    GRANT INSERT (ticket_id, pedido_item_id, produto_id, quantidade, descricao) ON producao_ticket_item TO erp_loja;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT ON estoque_reserva_linha FROM erp_totem;
    GRANT INSERT (reserva_id, item_id, area, quantidade) ON estoque_reserva_linha TO erp_totem;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_totem;
  END IF;
END $$;
