-- Faxina, defeito 8: a conferência do worker passa a perguntar ao provedor também pelo Pix online ENCERRADO sem pagamento
-- (vencido, ou cancelado no totem), até 30 minutos depois da validade ou do encerramento (o que vier por último). Se a janela
-- acabar sem o provedor dizer que não foi pago, a gerência recebe um alerta, uma vez por cobrança. Só colunas novas (vazias) e
-- índices: nenhum dado muda.

-- respondida_em: a hora da última pergunta que o provedor respondeu sem pagamento. Só vale como "não foi pago" se for depois da
--   validade: antes dela, o QR ainda podia ser pago.
-- sem_resposta_em: a janela acabou sem essa resposta e a gerência foi avisada (o alerta sai uma vez).
ALTER TABLE loja_pagamento ADD COLUMN respondida_em timestamptz, ADD COLUMN sem_resposta_em timestamptz;

-- A volta (a cada 30 segundos) lê só as encerradas de agora e as que ainda não têm resposta, não a história toda.
CREATE INDEX loja_pagamento_encerradas ON loja_pagamento (provedor, greatest(expira_em, encerrado_em)) WHERE estado IN ('expirado', 'falhou') AND forma = 'pix';
CREATE INDEX loja_pagamento_sem_resposta ON loja_pagamento (provedor) WHERE estado IN ('expirado', 'falhou') AND forma = 'pix' AND txid IS NOT NULL
  AND sem_resposta_em IS NULL AND (respondida_em IS NULL OR respondida_em < expira_em);

-- A loja pública e o totem também não gravam as colunas novas (senão apagariam o alerta): o resto é igual à 0132.
CREATE OR REPLACE FUNCTION loja_pagamento_so_o_provedor_confirma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('erp_loja', 'erp_totem') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'criando' OR NEW.id_pagamento IS NOT NULL OR NEW.valor_pago_centavos IS NOT NULL OR NEW.pago_em IS NOT NULL
       OR NEW.conferida_em IS NOT NULL OR NEW.respondida_em IS NOT NULL OR NEW.sem_resposta_em IS NOT NULL THEN
      RAISE EXCEPTION 'A loja pública só cria a cobrança online em "criando": quem confirma é o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id_pagamento IS DISTINCT FROM OLD.id_pagamento OR NEW.valor_pago_centavos IS DISTINCT FROM OLD.valor_pago_centavos
     OR NEW.pago_em IS DISTINCT FROM OLD.pago_em OR NEW.conferida_em IS DISTINCT FROM OLD.conferida_em
     OR NEW.respondida_em IS DISTINCT FROM OLD.respondida_em OR NEW.sem_resposta_em IS DISTINCT FROM OLD.sem_resposta_em THEN
    RAISE EXCEPTION 'A loja pública não grava o pagamento do provedor nem a consulta a ele.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A loja só leva a cobrança ao "aguardando" (o provedor gerou ou recebeu) e às saídas sem dinheiro: "falhou" (o provedor
  -- não gerou, ou a operadora recusou na hora), "expirado" (venceu sem pagar) e "incerto" (o provedor não respondeu: o
  -- worker continua consultando). Nunca "pago", "a devolver" nem "devolvido": esses só com o pagamento do provedor.
  IF NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou', 'expirado', 'incerto') THEN
    RAISE EXCEPTION 'A loja pública não confirma pagamento online: só o aviso assinado do provedor ou a consulta do worker.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
