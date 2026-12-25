-- Reverte a 0123 (só em desenvolvimento). Com alguma senha dada (ou contador começado), a reversão é RECUSADA: apagaria
-- histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_senha) OR EXISTS (SELECT 1 FROM pedido_senha_dia) THEN
    RAISE EXCEPTION 'A 0123 não volta: já há senha do dia dada a pedido (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION totem_senha_do_pedido(integer, integer);
DROP TRIGGER loja_pagamento_senha_do_dia ON loja_pagamento;
DROP FUNCTION loja_pagamento_senha_do_dia();
DROP FUNCTION pedido_senha_dar(integer, timestamptz);
DROP TABLE pedido_senha;
DROP TABLE pedido_senha_dia;
DROP FUNCTION pedido_senha_dia_so_avanca();
