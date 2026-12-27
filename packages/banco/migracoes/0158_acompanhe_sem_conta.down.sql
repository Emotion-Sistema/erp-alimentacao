-- Reverte a 0158 (só em desenvolvimento). Com algum link dado, a reversão é RECUSADA: apagaria o registro de que o link foi
-- dado (RC-17). Para tirar o "Acompanhe" do ar com links dados, basta voltar o código: a tabela e as funções ficam, sem uso.
-- Tirar a tabela solta a chave estrangeira para pedido, que pede a vez na tabela pedido: com uma venda parada na frente,
-- desiste em 5 segundos em vez de esperar para sempre (e de segurar quem vende atrás dela), como a 0149.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_acompanhe) THEN
    RAISE EXCEPTION 'A 0158 não volta: já há link do Acompanhe dado a pedido (o histórico não se apaga). Volte só o código.';
  END IF;
END $$;

DROP FUNCTION acompanhe_do_link(bytea);
DROP FUNCTION acompanhe_do_link_em(bytea, timestamptz);
DROP FUNCTION pedido_acompanhe_vale(integer, timestamptz);
DROP TABLE pedido_acompanhe;
