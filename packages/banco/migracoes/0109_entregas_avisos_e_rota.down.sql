-- DESTRUTIVA: apaga os problemas na entrega, as retiradas do iFood e as inscrições e os envios do aviso no celular da equipe
-- (E29 parte 4, decisão 0073). Os avisos "saiu para entrega" da 2ª saída em diante (loja_aviso_envio.saida > 1) ficam
-- marcados como "superados" para a chave única de antes (um por etapa e por inscrição) voltar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE SELECT (saida_id, ordem) ON entrega FROM erp_loja;
  END IF;
END $$;

ALTER TABLE loja_aviso_envio DISABLE TRIGGER loja_aviso_envio_so_avanca;
UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = coalesce(terminado_em, clock_timestamp())
WHERE saida > 1 AND situacao <> 'superado';
ALTER TABLE loja_aviso_envio ENABLE TRIGGER loja_aviso_envio_so_avanca;
DROP INDEX loja_aviso_envio_uma_vez;
ALTER TABLE loja_aviso_envio DROP CONSTRAINT loja_aviso_envio_saida;
ALTER TABLE loja_aviso_envio DROP COLUMN saida;
CREATE UNIQUE INDEX loja_aviso_envio_uma_vez ON loja_aviso_envio (inscricao_id, etapa) WHERE situacao <> 'superado';
CREATE OR REPLACE FUNCTION loja_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.inscricao_id <> OLD.inscricao_id OR NEW.etapa <> OLD.etapa OR NEW.criado_em <> OLD.criado_em
     OR OLD.situacao <> 'pendente' OR NEW.tentativas < OLD.tentativas THEN
    RAISE EXCEPTION 'O aviso só anda para a frente (de pendente para enviado, superado, sem inscrição ou desistiu).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TABLE equipe_aviso_envio;
DROP TABLE equipe_aviso_inscricao;
DROP FUNCTION equipe_aviso_envio_so_avanca();
DROP FUNCTION equipe_aviso_inscricao_so_termina();
DROP TABLE entrega_ifood_retirada_anulada;
DROP TABLE entrega_ifood_retirada;
DROP TABLE entrega_problema;
DROP FUNCTION entrega_problema_confere();
