-- Reverte a 0139 (só em desenvolvimento): a função volta a ser a da 0132 e saem os índices e as duas colunas (só dizem quando
-- o provedor respondeu e se a gerência já foi avisada; os alertas já enviados ficam).
CREATE OR REPLACE FUNCTION loja_pagamento_so_o_provedor_confirma() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('erp_loja', 'erp_totem') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'criando' OR NEW.id_pagamento IS NOT NULL OR NEW.valor_pago_centavos IS NOT NULL OR NEW.pago_em IS NOT NULL
       OR NEW.conferida_em IS NOT NULL THEN
      RAISE EXCEPTION 'A loja pública só cria a cobrança online em "criando": quem confirma é o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id_pagamento IS DISTINCT FROM OLD.id_pagamento OR NEW.valor_pago_centavos IS DISTINCT FROM OLD.valor_pago_centavos
     OR NEW.pago_em IS DISTINCT FROM OLD.pago_em OR NEW.conferida_em IS DISTINCT FROM OLD.conferida_em THEN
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
DROP INDEX loja_pagamento_sem_resposta;
DROP INDEX loja_pagamento_encerradas;
ALTER TABLE loja_pagamento DROP COLUMN sem_resposta_em, DROP COLUMN respondida_em;
