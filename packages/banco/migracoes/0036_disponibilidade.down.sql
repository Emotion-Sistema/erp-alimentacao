-- Desfaz a 0036 (DESTRUTIVA). Apaga o histórico do "acabou" e das margens do delivery (o estoque não
-- muda). NÃO rodar em produção depois que houver uso de verdade.
DROP TABLE IF EXISTS estoque_margem_online;
DROP TABLE IF EXISTS produto_acabou_fim;
DROP TABLE IF EXISTS produto_acabou;
DROP FUNCTION IF EXISTS produto_acabou_confere();
