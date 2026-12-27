-- Reverte a 0161 (só em desenvolvimento). Com qualquer maquininha ligada a um totem, cobrança do cartão presencial ou marca do
-- simulador gravada, a reversão é RECUSADA (apagaria histórico; RC-17).
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_terminal) OR EXISTS (SELECT 1 FROM totem_cartao_cobranca) OR EXISTS (SELECT 1 FROM loja_pagamento WHERE forma = 'cartao_presencial')
     OR EXISTS (SELECT 1 FROM loja_estorno WHERE forma = 'cartao_presencial') OR EXISTS (SELECT 1 FROM cartao_presencial_simulador_marca) THEN
    RAISE EXCEPTION 'A 0161 não volta: há maquininha ligada, cobrança do cartão presencial ou marca do simulador gravada (o histórico não se apaga).';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT (txid) ON loja_pagamento FROM erp_totem;
  END IF;
END $$;

DROP FUNCTION cartao_presencial_simulador_cancelar(text);
DROP FUNCTION cartao_presencial_simulador_consultar(text);
DROP FUNCTION cartao_presencial_simulador_iniciar(text, text, integer, integer);
DROP FUNCTION cartao_presencial_simulador_terminar(text, text, text);
DROP FUNCTION cartao_presencial_simulador_linha(text);
DROP INDEX cartao_presencial_simulador_cobranca_terminal;
DROP TABLE cartao_presencial_simulador_marca;
DROP FUNCTION totem_cartao_terminal(text);

DROP INDEX aviso_do_cartao_do_totem;
DROP TRIGGER totem_cobranca_encerrada_solta_reserva ON loja_pagamento;
CREATE TRIGGER totem_cobranca_encerrada_solta_reserva AFTER UPDATE OF estado ON loja_pagamento
  FOR EACH ROW WHEN (NEW.estado IN ('falhou', 'expirado') AND OLD.estado IS DISTINCT FROM NEW.estado)
  EXECUTE FUNCTION totem_cobranca_encerrada_solta_reserva();
-- A regra da 0120, de volta.
CREATE OR REPLACE FUNCTION loja_pagamento_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'O totem só mexe na cobrança do pedido do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (TG_OP = 'INSERT' AND NEW.estado <> 'criando')
       OR (TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou')) THEN
      RAISE EXCEPTION 'O totem não confirma pagamento: só o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- O prazo do Pix do totem (H36: 15 minutos), com 1 minuto de folga para o provedor responder, contado da hora em que o
    -- banco gravou a cobrança (4ª revisão do PR T2a, MÉDIO): o worker só encerra depois deste prazo, então um prazo longo
    -- seguraria a vaga dos 2 esperando o Pix.
    IF TG_OP = 'UPDATE' AND NEW.expira_em IS NOT NULL AND NEW.expira_em > OLD.criado_em + interval '16 minutes' THEN
      RAISE EXCEPTION 'O Pix do totem vale no máximo 15 minutos.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- A hora do encerramento é a do banco (4ª revisão, BAIXO 1): o totem não grava outro horário.
    IF TG_OP = 'UPDATE' AND NEW.encerrado_em IS DISTINCT FROM OLD.encerrado_em
       AND (NEW.encerrado_em IS NULL OR abs(extract(epoch FROM NEW.encerrado_em - clock_timestamp())) > 60) THEN
      RAISE EXCEPTION 'O totem grava só a hora do banco.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER loja_pagamento_cartao_com_terminal ON loja_pagamento;
DROP FUNCTION loja_pagamento_cartao_com_terminal();
DROP TRIGGER loja_pagamento_cartao_presencial ON loja_pagamento;
DROP FUNCTION loja_pagamento_cartao_presencial();
ALTER TABLE loja_estorno DROP CONSTRAINT loja_estorno_forma_check;
ALTER TABLE loja_estorno ADD CONSTRAINT loja_estorno_forma_check CHECK (forma IN ('pix', 'cartao'));
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_incerto;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_incerto CHECK (estado <> 'incerto' OR forma = 'cartao');
ALTER TABLE loja_pagamento DROP CONSTRAINT loja_pagamento_forma_check;
ALTER TABLE loja_pagamento ADD CONSTRAINT loja_pagamento_forma_check CHECK (forma IN ('pix', 'cartao'));

DROP TABLE totem_cartao_cobranca;
DROP FUNCTION totem_cartao_cobranca_confere();
DROP TABLE totem_terminal;
DROP FUNCTION totem_terminal_confere();
