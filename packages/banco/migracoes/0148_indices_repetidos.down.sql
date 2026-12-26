-- Volta da 0148: os quatro índices como eram (nenhum dado muda). A volta da 0064 conta com o dela.
CREATE INDEX estoque_nota_foto_movimento ON estoque_nota_foto (movimento_id);
CREATE INDEX convenio_versao_atual ON convenio_versao (convenio_id, versao DESC);
CREATE INDEX pedido_clube_conta ON pedido_clube (conta_id);
CREATE INDEX entrega_pedido ON entrega (pedido_id);
