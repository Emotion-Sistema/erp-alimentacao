-- 0107 down: tira o presente de desconto em produto. Recusada se já houver presente de desconto criado (ou pedido com ele):
-- a volta apagaria o histórico de quem criou, de quem usou e do desconto que ficou gravado no pedido (RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_presente_desconto) OR EXISTS (SELECT 1 FROM loja_pedido WHERE desconto_tipo = 'presente') THEN
    RAISE EXCEPTION 'A 0107 não volta: já há presente de desconto do Clube criado.';
  END IF;
END $$;

DROP TRIGGER loja_rodada_presente_confere ON pedido_rodada;
DROP FUNCTION loja_rodada_presente_confere();
DROP TRIGGER loja_pagamento_desfaz_presente ON loja_pagamento;
DROP FUNCTION loja_pagamento_desfaz_presente();
DROP TRIGGER loja_pedido_usa_presente ON loja_pedido;
DROP FUNCTION loja_pedido_usa_presente();
DROP TRIGGER loja_pedido_confere_presente ON loja_pedido;
DROP FUNCTION loja_pedido_confere_presente();
DROP FUNCTION clube_presente_no_pedido(integer, integer);
DROP TABLE clube_presente_uso;
DROP FUNCTION clube_presente_uso_so_desfaz();

ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_presente;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_desconto_tipo_check;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_desconto_tipo_check CHECK (desconto_tipo IN ('funcionario', 'convenio', 'clube'));
ALTER TABLE loja_pedido DROP COLUMN clube_presente_id;

DROP FUNCTION clube_presente_desconto_vale(integer);
DROP TABLE clube_presente_desconto_fim;
DROP TABLE clube_presente_desconto;
