-- Faxina, defeito 8: a conferência do worker passa a perguntar ao provedor também pelo Pix online ENCERRADO sem pagamento
-- (vencido, ou cancelado no totem), até 30 minutos depois da validade, a cada volta de 30 segundos. Só um índice, igual ao
-- que o Pix do caixa já tem (pix_cobranca_encerradas, 0059): a volta lê só as encerradas de agora, não a história toda.
-- Medido com 200 mil cobranças: 20 ms sem o índice, menos de 0,1 ms com ele. Nenhum dado muda.
CREATE INDEX loja_pagamento_encerradas ON loja_pagamento (provedor, expira_em) WHERE estado IN ('expirado', 'falhou');
