-- Reverte a 0195 (só em desenvolvimento): tira a tabela dos erros da conferência dos pagamentos online. Nenhuma tabela de
-- antes muda. Com algum erro registrado, a reversão é RECUSADA: apagaria o histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pagamento_erro) THEN
    RAISE EXCEPTION 'A 0195 não volta: há erros de conferência de pagamento online registrados (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE loja_pagamento_erro;
DROP FUNCTION loja_pagamento_erro_so_avanca();
