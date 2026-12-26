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
