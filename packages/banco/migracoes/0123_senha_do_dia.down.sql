-- Reverte a 0123 (só em desenvolvimento). Com alguma senha dada (ou contador começado), a reversão é RECUSADA: apagaria
-- histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_senha) OR EXISTS (SELECT 1 FROM pedido_senha_dia) THEN
    RAISE EXCEPTION 'A 0123 não volta: já há senha do dia dada a pedido (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER pedido_senha_no_envio ON pedido_rodada;
DROP FUNCTION pedido_senha_dar();
DROP TABLE pedido_senha;
DROP TABLE pedido_senha_dia;
DROP FUNCTION pedido_senha_dia_so_avanca();
