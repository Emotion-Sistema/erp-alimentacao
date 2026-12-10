-- Reverte a 0076 (só em desenvolvimento). Com qualquer devolução, passo de devolução, cancelamento da gerência, pagamento
-- de cartão ou estorno sem caixa gravados, a reversão é RECUSADA (apagaria histórico de dinheiro; RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_estorno) OR EXISTS (SELECT 1 FROM loja_estorno_evento) OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento)
     OR EXISTS (SELECT 1 FROM loja_pagamento WHERE forma = 'cartao') OR EXISTS (SELECT 1 FROM pedido_pagamento_estorno WHERE sessao_id IS NULL) THEN
    RAISE EXCEPTION 'A 0076 não volta: há devolução, cancelamento ou pagamento de cartão gravado (o histórico do dinheiro não se apaga).';
  END IF;
END $$;
DROP TABLE simulador_devolucao;
DROP TABLE cartao_simulador_cobranca;

CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
    END IF;
    RETURN NEW;
  END IF;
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
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (j ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE pedido_pagamento_estorno ALTER COLUMN sessao_id SET NOT NULL;

ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_cartao;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_cartao CHECK ((forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao')) = (bandeira IS NOT NULL AND comprovante IS NOT NULL));
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma = 'pix'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL));

DROP TRIGGER loja_pagamento_cria_estorno ON loja_pagamento;
DROP FUNCTION loja_pagamento_cria_estorno();
CREATE OR REPLACE FUNCTION loja_pagamento_so_avanca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.loja_pedido_id <> OLD.loja_pedido_id OR NEW.forma <> OLD.forma OR NEW.provedor <> OLD.provedor
     OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'A cobrança online não muda de pedido, forma, provedor, valor nem criação.';
  END IF;
  IF (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid) OR (OLD.copia_e_cola IS NOT NULL AND NEW.copia_e_cola IS DISTINCT FROM OLD.copia_e_cola)
     OR (OLD.expira_em IS NOT NULL AND NEW.expira_em IS DISTINCT FROM OLD.expira_em)
     OR (OLD.id_pagamento IS NOT NULL AND NEW.id_pagamento IS DISTINCT FROM OLD.id_pagamento)
     OR (OLD.valor_pago_centavos IS NOT NULL AND NEW.valor_pago_centavos IS DISTINCT FROM OLD.valor_pago_centavos)
     OR (OLD.pago_em IS NOT NULL AND NEW.pago_em IS DISTINCT FROM OLD.pago_em) THEN
    RAISE EXCEPTION 'A cobrança e o pagamento do provedor, uma vez gravados, não mudam.';
  END IF;
  IF NEW.estado <> OLD.estado AND NOT ((OLD.estado, NEW.estado) IN (
       ('criando', 'aguardando'), ('criando', 'falhou'), ('aguardando', 'pago'), ('aguardando', 'expirado'), ('aguardando', 'falhou'),
       ('aguardando', 'estorno_pendente'), ('expirado', 'estorno_pendente'), ('falhou', 'estorno_pendente'))) THEN
    RAISE EXCEPTION 'A cobrança online não volta de "%" para "%".', OLD.estado, NEW.estado;
  END IF;
  RETURN NEW;
END $$;

DROP TABLE loja_estorno_evento;
DROP TABLE loja_estorno;
DROP FUNCTION loja_estorno_confere();
DROP TABLE loja_pedido_cancelamento;

ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_dinheiro;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_dinheiro CHECK (estado <> 'estorno_pendente' OR (id_pagamento IS NOT NULL AND pago_em IS NOT NULL AND valor_pago_centavos IS NOT NULL));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_cobranca;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_cobranca CHECK (estado IN ('criando', 'falhou') OR (txid IS NOT NULL AND copia_e_cola IS NOT NULL AND expira_em IS NOT NULL));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_motivo_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_motivo_check CHECK (motivo IN ('pago', 'expirado', 'falhou', 'sem_estoque', 'loja_fechada',
  'valor_diferente', 'pago_depois_de_vencer', 'confirmado_apos_encerrar', 'conta_mudou', 'cobranca_ja_paga', 'cobranca_encerrada'));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_incerto;
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_estado_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_estado_check CHECK (estado IN ('criando', 'aguardando', 'pago', 'expirado', 'falhou', 'estorno_pendente'));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_forma_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_forma_check CHECK (forma IN ('pix'));
