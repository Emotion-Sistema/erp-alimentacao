-- Reverte a 0074 (só em desenvolvimento: com pedido online pago gravado, a reversão perde a ligação do Pago com a
-- cobrança online e falha nas restrições antigas de propósito).
DROP INDEX pix_aviso_loja_pagamento;
ALTER TABLE pix_aviso DROP CONSTRAINT pix_aviso_resultado_check;
ALTER TABLE pix_aviso ADD CONSTRAINT pix_aviso_resultado_check CHECK (resultado IN (
  'pago', 'repetido', 'valor_diferente', 'cobranca_expirada', 'cobranca_cancelada', 'conta_ja_paga', 'conta_mudou', 'caixa_fechado',
  'txid_desconhecido', 'recusado'));
ALTER TABLE pix_aviso DROP CONSTRAINT pix_aviso_uma_cobranca;
ALTER TABLE pix_aviso DROP COLUMN loja_pagamento_id;

CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND j ->> 'pix_cobranca_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.id = (j ->> 'pix_cobranca_id')::int
                     AND c.sessao_id = NEW.sessao_id AND c.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Pix do provedor só entra no caixa e no pedido da cobrança.';
    END IF;
  ELSIF NEW.por IS DISTINCT FROM s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (j ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE pedido_conta_evento DROP CONSTRAINT pedido_conta_evento_autor;
ALTER TABLE pedido_conta_evento ADD CONSTRAINT pedido_conta_evento_autor CHECK (
  (por IS NOT NULL AND pix_cobranca_id IS NULL) OR (por IS NULL AND pix_cobranca_id IS NOT NULL AND tipo = 'quitada'));
ALTER TABLE pedido_conta_evento DROP COLUMN loja_pagamento_id;

ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND por IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND por IS NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL));
ALTER TABLE pedido_pagamento DROP COLUMN loja_pagamento_id;
ALTER TABLE pedido_pagamento ALTER COLUMN sessao_id SET NOT NULL;

DROP TABLE loja_pagamento;
DROP FUNCTION loja_pagamento_so_avanca();
DROP TABLE loja_pedido_contato;
DROP TABLE loja_pedido_link;
DROP TABLE loja_pedido;
ALTER TABLE loja_online_config DROP COLUMN porcento_do_livre;
ALTER TABLE loja_online_config DROP COLUMN unidades_por_pedido;
ALTER TABLE loja_online_config DROP COLUMN abertos_por_cliente;

ALTER TABLE loja_online_config ADD CONSTRAINT loja_online_config_pagamento_online_check CHECK (NOT pagamento_online);
DELETE FROM usuario WHERE login = 'sistema.loja_online';
