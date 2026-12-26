-- Reverte a 0154 (só em desenvolvimento). Com alguma rodada para depois (guardada ou já enviada), a reversão é RECUSADA: apagar
-- a coluna perderia que aquela parte do pedido ficou para depois, e os motivos do envio (RC-17).
SET LOCAL lock_timeout = '5s'; -- como na ida: não segura as vendas esperando a vez
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE para_depois) THEN
    RAISE EXCEPTION 'A 0154 não volta: há sobremesa para depois em pedido do totem (o histórico não se apaga).';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT (para_depois) ON pedido_rodada FROM erp_totem;
  END IF;
END $$;

DROP TABLE pedido_rodada_depois_falta;
DROP FUNCTION pedido_rodada_depois_falta_confere();
DROP TRIGGER pedido_rodada_para_depois_com_motivo ON pedido_rodada;
DROP FUNCTION pedido_rodada_para_depois_com_motivo();
DROP TABLE pedido_rodada_depois_envio;
DROP FUNCTION pedido_rodada_depois_envio_confere();
DROP TABLE pedido_rodada_depois_pedido;
DROP FUNCTION pedido_rodada_depois_pedido_confere();
DROP TABLE pedido_rodada_depois_encerrada;
DROP FUNCTION pedido_rodada_depois_encerrada_confere();
DROP TRIGGER loja_pedido_para_depois_confere ON loja_pedido;
DROP FUNCTION loja_pedido_para_depois_confere();
DROP TRIGGER pedido_item_para_depois_fechado ON pedido_item;
DROP FUNCTION pedido_item_para_depois_fechado();
DROP TRIGGER pedido_rodada_para_depois_confere ON pedido_rodada;
DROP FUNCTION pedido_rodada_para_depois_confere();
DROP FUNCTION sobremesa_prazo_minutos();

-- O índice volta a ser o da 0031 (uma rodada não enviada por pedido): sem rodada para depois, os dados já cabem nele.
DROP INDEX pedido_rodada_guardadas;
DROP INDEX pedido_rodada_uma_para_depois;
CREATE UNIQUE INDEX pedido_rodada_uma_aberta_velha ON pedido_rodada (pedido_id) WHERE estado <> 'enviada';
DROP INDEX pedido_rodada_uma_aberta;
ALTER INDEX pedido_rodada_uma_aberta_velha RENAME TO pedido_rodada_uma_aberta;
ALTER TABLE pedido_rodada DROP COLUMN para_depois;

ALTER TABLE categoria DROP COLUMN esconder_online_com;
ALTER TABLE categoria DROP COLUMN pode_ficar_para_depois;
