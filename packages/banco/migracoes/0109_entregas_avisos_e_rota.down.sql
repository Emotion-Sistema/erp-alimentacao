-- Volta da 0109 (E29 parte 4, decisão 0073). RECUSADA se houver qualquer problema na entrega, retirada do iFood (ou anulação),
-- inscrição do aviso no celular da equipe, ou aviso "saiu de novo para entrega" (2ª saída em diante) que já saiu, desistiu ou
-- ficou sem inscrição (RC-17: o histórico não se perde nem se reescreve em silêncio; revisão do PR 415, M1; o padrão das voltas
-- 0105 a 0108). Sem essas linhas, tira tudo o que a ida criou; o aviso da 2ª saída ainda PENDENTE (nunca saiu) vira "superado"
-- para a chave única de antes (um por etapa e por inscrição) voltar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM entrega_problema) OR EXISTS (SELECT 1 FROM entrega_ifood_retirada) OR EXISTS (SELECT 1 FROM entrega_ifood_retirada_anulada)
     OR EXISTS (SELECT 1 FROM equipe_aviso_inscricao) OR EXISTS (SELECT 1 FROM loja_aviso_envio WHERE saida > 1 AND situacao <> 'pendente') THEN
    RAISE EXCEPTION 'Volta da 0109 recusada: há problema na entrega, retirada do iFood, aviso no celular da equipe ou aviso da 2ª saída gravados (RC-17). Faça o backup e trate à mão.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE SELECT (saida_id, ordem) ON entrega FROM erp_loja;
  END IF;
END $$;

UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = clock_timestamp() WHERE saida > 1 AND situacao = 'pendente';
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
