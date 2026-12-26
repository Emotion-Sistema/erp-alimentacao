-- Reverte a 0141 (só em desenvolvimento). Com algum pedido do totem com conta, a reversão é RECUSADA: a regra da 0120 não
-- aceitaria o pedido e apagar a coluna perderia de qual conexão a conta veio (RC-17). Os alertas já dados ficam.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE totem_conexao_id IS NOT NULL OR (ponto_de_venda = 'totem' AND conta_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'A 0141 não volta: há pedido do totem com a conta do app (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER clube_ponto_totem_alerta ON clube_ponto_movimento;
DROP FUNCTION clube_ponto_totem_alerta();
DROP FUNCTION totem_conta_entradas(text, boolean);
DROP TRIGGER loja_pedido_conexao_do_totem ON loja_pedido;
DROP FUNCTION loja_pedido_conexao_do_totem();
DROP FUNCTION totem_conta_conexao_vale(totem_conta_conexao, timestamptz);

-- A regra do pedido do totem da 0120, letra por letra.
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND conta_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND clube_pontos = 0 AND clube_pontos_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;

DROP INDEX loja_pedido_conexao_do_totem;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_conexao_so_no_totem;
ALTER TABLE loja_pedido DROP COLUMN totem_conexao_id;

-- A conferência dos pontos da 0110, letra por letra.
CREATE OR REPLACE FUNCTION loja_pedido_confere_pontos_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  esperado integer := 0;
  versao integer := NULL;
BEGIN
  IF NEW.conta_id IS NOT NULL AND clube_membro_ativo(NEW.conta_id) IS NOT NULL THEN
    SELECT x.* INTO v FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
    IF v.id IS NOT NULL AND v.ligado AND v.pontos_por_real > 0 AND v.pontos_validade_meses IS NOT NULL THEN
      esperado := (greatest(NEW.total_centavos - NEW.fatura_centavos - NEW.taxa_entrega_centavos, 0) / 100) * v.pontos_por_real;
      IF esperado > 0 THEN
        versao := v.id;
      END IF;
    END IF;
  END IF;
  IF TG_WHEN = 'AFTER' THEN
    IF NEW.clube_pontos = 0 AND esperado > 0 AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = NEW.id) THEN
      RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF (NEW.clube_pontos IS DISTINCT FROM esperado OR NEW.clube_pontos_versao_id IS DISTINCT FROM versao)
     AND NOT (NEW.clube_pontos = 0 AND NEW.clube_pontos_versao_id IS NULL) THEN
    RAISE EXCEPTION 'Pontos do Clube que não conferem com a conta e as regras: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
