-- Reverte a 0077 (só em desenvolvimento). Com algum pedido online de convênio ou fatura da empresa lançada pela loja
-- online, a reversão é RECUSADA (apagaria histórico de dinheiro; RC-17). O papel erp_loja é do servidor (vale para
-- todos os bancos): fica, sem nenhuma permissão neste banco.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE convenio_id IS NOT NULL OR fatura_centavos > 0) OR EXISTS (SELECT 1 FROM pedido_pagamento WHERE loja_pedido_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0077 não volta: há pedido online com convênio ou fatura da empresa gravado (o histórico do dinheiro não se apaga).';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_loja;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_loja;
    REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM erp_loja;
    REVOKE ALL ON SCHEMA public FROM erp_loja;
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM erp_loja', current_database());
  END IF;
END $$;

ALTER FUNCTION loja_pagamento_cria_estorno() SECURITY INVOKER RESET search_path;
DROP FUNCTION loja_convenio_pessoa_ativa(integer, integer);
DROP FUNCTION loja_convenio_pessoa_do_resumo(integer, text, text, text);
DROP FUNCTION loja_convenio_para_conferir(integer, text);
DROP FUNCTION loja_funcionario_para_ligar(text);
DROP TRIGGER pedido_fim_da_loja ON pedido_fim;
DROP FUNCTION pedido_fim_da_loja();

DROP TRIGGER loja_estorno_evento_confere ON loja_estorno_evento;
DROP FUNCTION loja_estorno_evento_confere();
CREATE OR REPLACE FUNCTION loja_estorno_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.loja_pagamento_id AND lp.estado = 'estorno_pendente'
                     AND lp.provedor = NEW.provedor AND lp.forma = NEW.forma AND lp.id_pagamento = NEW.id_pagamento
                     AND lp.valor_pago_centavos = NEW.valor_centavos) THEN
      RAISE EXCEPTION 'A devolução só nasce de um pagamento online a devolver, com o valor pago.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.loja_pagamento_id <> OLD.loja_pagamento_id OR NEW.provedor <> OLD.provedor OR NEW.forma <> OLD.forma
     OR NEW.id_pagamento <> OLD.id_pagamento OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'A devolução não muda de pagamento, provedor nem valor.';
  END IF;
  IF OLD.estado IN ('estornado', 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução já confirmada pelo provedor não muda.';
  END IF;
  IF NEW.estado = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução resolvida à mão só com o motivo e o autor gravados.';
  END IF;
  IF NEW.rodada < OLD.rodada THEN
    RAISE EXCEPTION 'A rodada da devolução só aumenta.';
  END IF;
  IF OLD.id_devolucao IS NOT NULL AND NEW.id_devolucao IS DISTINCT FROM OLD.id_devolucao AND NEW.rodada = OLD.rodada AND NEW.estado <> 'estornado' THEN
    RAISE EXCEPTION 'A devolução pedida ao provedor não muda na mesma rodada.';
  END IF;
  RETURN NEW;
END $$;
DROP FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer);

DROP TRIGGER loja_rodada_so_com_pagamento ON pedido_rodada;
DROP FUNCTION loja_rodada_so_com_pagamento();

CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int
                       AND (lp.forma = 'pix') = (NEW.forma = 'pix')) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento_estorno' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN loja_pagamento lp ON lp.id = p.loja_pagamento_id
                     JOIN loja_pedido_cancelamento c ON c.loja_pedido_id = lp.loja_pedido_id
                     WHERE p.id = (j ->> 'pagamento_id')::int AND lp.estado = 'estorno_pendente' AND lp.motivo = 'cancelado_pela_equipe'
                       AND c.por = NEW.por AND (j ->> 'autorizado_por')::int = NEW.por) THEN
      RAISE EXCEPTION 'Estorno sem caixa só do pagamento online cancelado pela gerência, por quem cancelou.';
    END IF;
    RETURN NEW;
  END IF;
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND j ->> 'pix_cobranca_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.id = (j ->> 'pix_cobranca_id')::int
                     AND c.sessao_id = NEW.sessao_id AND c.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Pix do provedor só entra no caixa e no pedido da cobrança.';
    END IF;
  ELSIF NEW.por IS DISTINCT FROM s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (j ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP FUNCTION loja_fatura_online_confere(integer, integer, integer, integer, integer);
DROP FUNCTION loja_autor_tecnico();
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix' AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma IN ('pix', 'credito')
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL));
DROP INDEX pedido_pagamento_fatura_online;
ALTER TABLE pedido_pagamento DROP COLUMN loja_pedido_id;

DROP INDEX loja_pedido_convenio_pessoa;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_convenio;
ALTER TABLE loja_pedido DROP COLUMN fatura_centavos;
ALTER TABLE loja_pedido DROP COLUMN convenio_pessoa_id;
ALTER TABLE loja_pedido DROP COLUMN convenio_id;

ALTER TABLE loja_online_config DROP COLUMN porcento_geral_do_livre;
ALTER TABLE convenio_versao DROP COLUMN unidades_online;
