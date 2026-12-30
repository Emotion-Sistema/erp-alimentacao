-- A marca de convênio das boas-vindas (0201) com a mesma regra do online (revisão 3 do PR 737, L1): o gatilho do pedido pago
-- inteiro pela empresa do convênio passa a conferir também o Clube ligado e o presente em pontos com o valor, como as
-- boas-vindas do online (`loja_pagamento_presente_boas_vindas`) e do pagar na entrega. Com o Clube desligado, a marca não
-- nasce: o pedido do convênio segura o presente como um pedido pago qualquer (sem retroativo, H54 e H209).
-- Só troca a função (sem tabela, sem dado). Reversível: a volta devolve a função da 0201 letra por letra.

CREATE OR REPLACE FUNCTION pedido_conta_evento_boas_vindas_convenio() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  cfg record;
  mb record;
BEGIN
  SELECT x.id, x.pedido_id, x.conta_id, x.criado_em, x.totem_em_servico INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF o.id IS NULL OR o.conta_id IS NULL OR o.totem_em_servico OR NOT clube_pedido_pago_pelo_convenio(o.id) THEN
    RETURN NULL;
  END IF;
  SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = 'boas_vindas';
  -- 0206: o presente como o online confere (ligado, em pontos, com o valor).
  IF cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || o.conta_id));
  SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(o.conta_id);
  -- 0206: o Clube ligado, como no online (sem o Clube, nada do Clube é gravado; a marca também não).
  IF mb.id IS NULL OR o.criado_em < mb.entrou_em OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = o.conta_id)
     OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
    RETURN NULL;
  END IF;
  BEGIN
    INSERT INTO clube_boas_vindas_adiada (loja_pedido_id, conta_id, motivo) VALUES (o.id, o.conta_id, 'convenio') ON CONFLICT (loja_pedido_id) DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Boas-vindas adiadas do Clube (convênio) não entraram (pedido %).', o.id;
  END;
  RETURN NULL;
END $$;

