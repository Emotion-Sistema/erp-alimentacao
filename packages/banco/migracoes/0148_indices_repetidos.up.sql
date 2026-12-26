-- 0148: saem quatro índices repetidos (faxina, item 66). É índice, não dado: nenhuma linha muda.
--
-- Cada um começa pelas mesmas colunas de outro índice da mesma tabela, que faz o mesmo trabalho. O repetido só custa: é
-- gravado a cada linha nova e ocupa espaço. Quem cobre cada um:
--   entrega_pedido (pedido_id)                                  -> entrega_tentativa_unica (pedido_id, tentativa)
--   pedido_clube_conta (conta_id)                               -> pedido_clube_conta_em (conta_id, em)
--   convenio_versao_atual (convenio_id, versao DESC)            -> convenio_versao_unica (convenio_id, versao), lido de trás para a frente
--   estoque_nota_foto_movimento (movimento_id)                  -> estoque_nota_foto_repetida (movimento_id, sha256)
-- Fica o sorveteria_fechamento_dia, o quinto parecido: ele entrega as versões do dia já na ordem da tela (dia crescente, versão
-- decrescente), o que o outro índice da tabela não faz; sem ele o banco passa a ordenar.
DROP INDEX entrega_pedido;
DROP INDEX pedido_clube_conta;
DROP INDEX convenio_versao_atual;
DROP INDEX estoque_nota_foto_movimento;
