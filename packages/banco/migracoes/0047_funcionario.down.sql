-- DESTRUTIVA: apaga a conta e o desconto de funcionário (pagamentos na conta do funcionário e descontos de
-- funcionário precisam ser apagados antes, ou a volta falha nas regras antigas).
DROP TABLE funcionario_conta_quitacao;
DROP INDEX pedido_pagamento_funcionario;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_conta_funcionario;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_forma_check;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_forma_check
  CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao'));
ALTER TABLE pedido_pagamento DROP COLUMN funcionario_id;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_forma;
ALTER TABLE pedido_desconto DROP CONSTRAINT pedido_desconto_tipo_check;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_tipo_check CHECK (tipo IN ('nenhum', 'porcento', 'valor', 'cortesia'));
ALTER TABLE pedido_desconto DROP COLUMN funcionario_id;
ALTER TABLE pedido_desconto ADD CONSTRAINT pedido_desconto_forma CHECK (
  (tipo = 'nenhum' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NULL)
  OR (tipo = 'porcento' AND porcento IS NOT NULL AND valor_centavos IS NULL AND itens IS NULL)
  OR (tipo = 'valor' AND porcento IS NULL AND valor_centavos IS NOT NULL AND itens IS NULL)
  OR (tipo = 'cortesia' AND porcento IS NULL AND valor_centavos IS NULL AND itens IS NOT NULL));
DROP TABLE funcionario_desconto_config;
