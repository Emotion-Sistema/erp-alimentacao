-- 0195: a conferência do worker conta os erros de cada pagamento online e, no limite, desiste com um alerta (revisão das
-- filas, PR 461, pendência 3). Antes, o pagamento em que o provedor dizia "paga" com dados que o sistema não aceita dava erro
-- a cada volta (30 s), ficava "aguardando" para sempre (segurando a reserva do estoque e o telefone do cliente) e ninguém
-- era avisado. Só adiciona: uma tabela nova, vazia; nenhuma tabela de antes muda.
--
-- Uma linha por pagamento que já deu erro na conferência: quantas vezes (só sobe), a primeira e a última, e quando o worker
-- desistiu (uma vez só; quem desiste é a mesma transação que encerra o pagamento e cria o alerta). Nada aqui se apaga
-- (RC-17). Sem dado do cliente nem a mensagem do erro (que vai só ao registro do worker).
-- A loja pública e o totem não têm nenhum acesso a ela (as listas deles em papeis-regras.ts não a incluem); a gestão e o
-- worker, o de sempre (ler, inserir e mudar).
CREATE TABLE loja_pagamento_erro (
  loja_pagamento_id integer PRIMARY KEY REFERENCES loja_pagamento (id),
  tentativas        integer NOT NULL DEFAULT 1 CHECK (tentativas >= 1),
  primeira_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  ultima_em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  desistiu_em       timestamptz,
  CONSTRAINT loja_pagamento_erro_ordem CHECK (ultima_em >= primeira_em AND (desistiu_em IS NULL OR desistiu_em >= primeira_em))
);

-- A contagem só sobe, a primeira hora não muda e a desistência, uma vez gravada, não muda nem some.
CREATE FUNCTION loja_pagamento_erro_so_avanca() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.loja_pagamento_id <> OLD.loja_pagamento_id OR NEW.primeira_em <> OLD.primeira_em OR NEW.tentativas < OLD.tentativas
     OR NEW.ultima_em < OLD.ultima_em OR (OLD.desistiu_em IS NOT NULL AND NEW.desistiu_em IS DISTINCT FROM OLD.desistiu_em) THEN
    RAISE EXCEPTION 'Os erros da conferência de um pagamento online só sobem, e a desistência não muda.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_erro_so_avanca BEFORE UPDATE ON loja_pagamento_erro FOR EACH ROW EXECUTE FUNCTION loja_pagamento_erro_so_avanca();
CREATE TRIGGER loja_pagamento_erro_sem_apagar BEFORE DELETE ON loja_pagamento_erro FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pagamento_erro_sem_truncate BEFORE TRUNCATE ON loja_pagamento_erro FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
