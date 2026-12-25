-- Reverte a 0120 (só em desenvolvimento). Com algum pedido do totem gravado ou algum produto desmarcado do totem, a reversão
-- é RECUSADA: apagaria histórico (RC-17) ou a escolha de alguém.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE ponto_de_venda <> 'online') OR EXISTS (SELECT 1 FROM produto WHERE NOT vende_no_totem) THEN
    RAISE EXCEPTION 'A 0120 não volta: há pedido do totem ou produto desmarcado de "vende no totem" (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER pedido_fim_do_totem_confere ON pedido_fim;
DROP TRIGGER pedido_fim_pelo_totem ON pedido_fim;
DROP TRIGGER loja_pagamento_pelo_totem ON loja_pagamento;
DROP TRIGGER pedido_pagamento_do_totem ON pedido_pagamento;
DROP TRIGGER totem_rodada_sem_falta ON pedido_rodada;
DROP TRIGGER pedido_rodada_liberacao_do_totem ON pedido_rodada_liberacao;
DROP TRIGGER pedido_aberto_pelo_totem ON pedido;
DROP TRIGGER loja_pedido_ponto_confere ON loja_pedido;
DROP FUNCTION pedido_fim_do_totem_confere();
DROP FUNCTION pedido_fim_pelo_totem();
DROP FUNCTION loja_pagamento_pelo_totem();
DROP FUNCTION pedido_pagamento_do_totem();
DROP FUNCTION totem_rodada_sem_falta();
DROP FUNCTION pedido_rodada_liberacao_do_totem();
DROP FUNCTION pedido_aberto_pelo_totem();
DROP FUNCTION loja_pedido_ponto_confere();
DROP FUNCTION totem_pedido_confere(integer, integer, integer);
DROP FUNCTION totem_autor_tecnico();

DROP INDEX loja_pedido_do_totem;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_totem;
ALTER TABLE loja_pedido DROP COLUMN totem_id;
ALTER TABLE loja_pedido DROP COLUMN ponto_de_venda;
ALTER TABLE produto DROP COLUMN vende_no_totem;
