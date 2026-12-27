-- Reverte a 0156 (só em desenvolvimento). Com algum pedido que já escolheu mostrar o nome na TV, a reversão é RECUSADA:
-- apagaria a escolha registrada da pessoa (RC-17).
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido WHERE nome_na_tv) THEN
    RAISE EXCEPTION 'A 0156 não volta: há pedido com o nome na TV escolhido (a escolha registrada não se apaga).';
  END IF;
END $$;

DROP TRIGGER a_pedido_nome_na_tv_so_ao_nascer ON pedido;
DROP FUNCTION pedido_nome_na_tv_so_ao_nascer();
ALTER TABLE pedido DROP CONSTRAINT pedido_nome_na_tv_com_nome;
ALTER TABLE pedido DROP COLUMN nome_na_tv;
