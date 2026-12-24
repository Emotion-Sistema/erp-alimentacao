-- Volta da 0102 (Clube, parte 5a). Recusada se já houver escolha "para quem" gravada num item ou cópia dos dados baixada:
-- a volta apagaria o registro (RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pedido_item_para_quem) THEN
    RAISE EXCEPTION 'Volta da 0102 recusada: há itens com a escolha "para quem" gravada.';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_item_para_quem_limpeza) THEN
    RAISE EXCEPTION 'Volta da 0102 recusada: há limpeza de escolhas "para quem" registrada.';
  END IF;
  IF EXISTS (SELECT 1 FROM cliente_evento WHERE tipo = 'copia_baixada') THEN
    RAISE EXCEPTION 'Volta da 0102 recusada: há cópia dos dados baixada (evento da conta).';
  END IF;
END $$;

ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram',
  'endereco_mudou', 'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
  'apagada', 'clube_entrou', 'clube_saiu', 'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram',
  'alergias_retiradas', 'clube_recusado', 'clube_conferencia', 'clube_liberado', 'clube_entrada_recusada'));

-- A loja volta a só inserir os aceites (o papeis.ts reaplica as listas a cada implantação).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN REVOKE SELECT ON cliente_aceite FROM erp_loja; END IF;
END $$;

DROP FUNCTION clube_entrada_da_conta(integer);
DROP FUNCTION producao_alertas_de_alergia(bigint[]);
DROP TRIGGER clube_membro_alergia_limpa_para_quem ON clube_membro_alergia;
DROP FUNCTION clube_membro_alergia_limpa_para_quem();
DROP FUNCTION pedido_item_para_quem_limpar(integer);
DROP TABLE pedido_item_para_quem;
DROP FUNCTION pedido_item_para_quem_confere();
DROP FUNCTION pedido_item_para_quem_so_pela_limpeza();
DROP TABLE pedido_item_para_quem_limpeza;
