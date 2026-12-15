-- E27 parte 3 (decisão 0059): o convênio da empresa no pedido online (desconto, limite e a parte da empresa na fatura do
-- mês), o teto geral do que os pedidos online juntos reservam, e os gatilhos que fecham no banco o que até aqui estava
-- só no código: a rodada do pedido online só vai para a cozinha com o pagamento confirmado, e a devolução só fica
-- confirmada pela função do sistema. O papel restrito da loja pública (erp_loja) nasce aqui sem login; as permissões
-- dele ficam em packages/banco/src/papeis-regras.ts (PERMISSOES_DA_LOJA), aplicadas pelo papeis.ts a cada implantação.

-- 1. Teto geral (hipótese H6 da 0059): somados, os pedidos online esperando o pagamento nunca reservam mais do que esta
--    parte do livre para venda de cada item (o livre contado como se nenhum pedido online estivesse reservando).
ALTER TABLE loja_online_config ADD COLUMN porcento_geral_do_livre smallint NOT NULL DEFAULT 80 CHECK (porcento_geral_do_livre BETWEEN 1 AND 100);

-- 2. O convênio no pedido online. O pedido guarda o convênio e a pessoa que valeram (a versão e o valor que conta no
--    limite ficam no pedido_desconto, como no caixa) e a parte que vai para a fatura da empresa. O cliente paga online só
--    o resto (total - fatura); com o resto zero não há cobrança online nenhuma (fluxo do item 4).
ALTER TABLE loja_pedido ADD COLUMN convenio_id integer REFERENCES convenio (id);
ALTER TABLE loja_pedido ADD COLUMN convenio_pessoa_id integer REFERENCES convenio_pessoa (id);
ALTER TABLE loja_pedido ADD COLUMN fatura_centavos integer NOT NULL DEFAULT 0 CHECK (fatura_centavos BETWEEN 0 AND 100000000);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_convenio CHECK (
  (convenio_id IS NULL) = (convenio_pessoa_id IS NULL)
  AND (desconto_tipo IS NOT DISTINCT FROM 'convenio') = (convenio_id IS NOT NULL)
  AND (fatura_centavos = 0 OR convenio_id IS NOT NULL)
  AND fatura_centavos <= total_centavos);
CREATE INDEX loja_pedido_convenio_pessoa ON loja_pedido (convenio_pessoa_id) WHERE convenio_pessoa_id IS NOT NULL;

-- 3. A parte da empresa entra como um Pago "fatura da empresa" sem caixa (a fatura mensal da 0047 soma os pagamentos na
--    fatura), lançado no "Pagar" e ligado ao pedido online. Desfeito só por estorno (movimento compensatório).
ALTER TABLE pedido_pagamento ADD COLUMN loja_pedido_id integer REFERENCES loja_pedido (id);
CREATE UNIQUE INDEX pedido_pagamento_fatura_online ON pedido_pagamento (loja_pedido_id) WHERE loja_pedido_id IS NOT NULL;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ADD CONSTRAINT pedido_pagamento_autor CHECK (
  (pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND loja_pedido_id IS NULL AND por IS NOT NULL AND sessao_id IS NOT NULL)
  OR (pix_cobranca_id IS NOT NULL AND loja_pagamento_id IS NULL AND loja_pedido_id IS NULL AND por IS NULL AND sessao_id IS NOT NULL AND forma = 'pix'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL)
  OR (loja_pagamento_id IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pedido_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma IN ('pix', 'credito')
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NULL)
  OR (loja_pedido_id IS NOT NULL AND pix_cobranca_id IS NULL AND loja_pagamento_id IS NULL AND por IS NULL AND sessao_id IS NULL AND forma = 'fatura_empresa'
      AND funcionario_id IS NULL AND recebido_centavos IS NULL AND convenio_id IS NOT NULL));

-- A trava do recebimento (0045, 0059, 0074, 0076) com a fatura do pedido online:
--   - o Pago na fatura sem caixa só no "Pagar" (antes de ir para a cozinha), no pedido online, com o convênio, a pessoa e
--     o valor gravados nele;
--   - o estorno sem caixa desse Pago só com o pedido online cancelado (venceu, falhou, ficou para devolver ou a gerência
--     cancelou), pelo autor técnico da loja ou por quem cancelou.
CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
DECLARE j jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL AND j ->> 'loja_pedido_id' IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = (j ->> 'loja_pedido_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                     AND o.fatura_centavos > 0 AND o.fatura_centavos = (j ->> 'valor_centavos')::int
                     AND o.convenio_id = (j ->> 'convenio_id')::int AND o.convenio_pessoa_id = (j ->> 'convenio_pessoa_id')::int)
       OR EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = (j ->> 'pedido_id')::int AND r.estado = 'enviada')
       OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = (j ->> 'pedido_id')::int) THEN
      RAISE EXCEPTION 'Fatura da empresa sem caixa só no "Pagar" do pedido online, com o convênio e o valor gravados nele.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento' AND NEW.sessao_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                     WHERE lp.id = (j ->> 'loja_pagamento_id')::int AND o.pedido_id = (j ->> 'pedido_id')::int
                       AND lp.estado = 'pago' AND lp.valor_pago_centavos = (j ->> 'valor_centavos')::int
                       AND (lp.forma = 'pix') = (NEW.forma = 'pix')) THEN
      RAISE EXCEPTION 'Pago sem caixa só com a cobrança online paga deste pedido.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_pagamento_estorno' AND NEW.sessao_id IS NULL
     AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.id = (j ->> 'pagamento_id')::int AND p.loja_pedido_id IS NOT NULL) THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id
                     JOIN pedido_fim f ON f.pedido_id = o.pedido_id AND f.situacao = 'cancelado'
                     WHERE p.id = (j ->> 'pagamento_id')::int AND (j ->> 'autorizado_por')::int = NEW.por
                       AND (NEW.por = (SELECT u.id FROM usuario u WHERE u.login = 'sistema.loja_online')
                            OR NEW.por = (SELECT c.por FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id))) THEN
      RAISE EXCEPTION 'Estorno sem caixa da fatura do pedido online só com o pedido cancelado, pelo sistema da loja ou por quem cancelou.';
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

-- 4. Gatilho (a) (pendência da 0057): a rodada de um pedido online só vira "enviada" (vai para a cozinha) com a cobrança
--    online PAGA, ou, sem cobrança online (o convênio cobre tudo: resto zero), com a fatura da empresa do valor inteiro
--    lançada e não estornada. Conferido no FIM da transação (adiado): a confirmação envia e depois marca o pago; se o
--    envio for desfeito pelo ponto de retorno, o pedido de conferência some junto.
CREATE FUNCTION loja_rodada_so_com_pagamento() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o record;
BEGIN
  SELECT x.id, x.total_centavos, x.fatura_centavos INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = NEW.id AND r.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago') THEN
      RAISE EXCEPTION 'Pedido online só vai para a cozinha com o pagamento online confirmado pelo provedor.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
             AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.valor_centavos = o.total_centavos
                           AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))) THEN
    RAISE EXCEPTION 'Pedido online sem cobrança só vai para a cozinha com a fatura da empresa do valor inteiro.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER loja_rodada_so_com_pagamento AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION loja_rodada_so_com_pagamento();

-- 5. Gatilho (b) (pendência da 0058): a devolução só fica confirmada ("estornado") pela função do sistema, que o worker e a
--    rota do aviso chamam com a resposta do provedor. Um UPDATE direto (mesmo do papel do aplicativo) é recusado: só a
--    função (dona do esquema, SECURITY DEFINER) passa. O passo "devolvido" do histórico também só nasce por ela.
CREATE FUNCTION loja_estorno_confirmar(p_estorno integer, p_id_devolucao text, p_valor integer, p_rodada integer, p_origem text, p_por integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e record;
BEGIN
  IF p_origem NOT IN ('worker', 'aviso', 'pessoa') THEN
    RAISE EXCEPTION 'A devolução só é confirmada pela resposta do provedor (worker, aviso ou o "Tentar de novo").';
  END IF;
  SELECT x.id, x.estado, x.valor_centavos, x.rodada, x.loja_pagamento_id INTO e FROM loja_estorno x WHERE x.id = p_estorno FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.';
  END IF;
  IF e.estado IN ('estornado', 'resolvido_a_mao') THEN
    RETURN false;
  END IF;
  IF p_valor IS DISTINCT FROM e.valor_centavos THEN
    RAISE EXCEPTION 'A devolução confirmada tem de ser do valor pago.';
  END IF;
  IF p_rodada IS NULL OR p_rodada < 1 OR p_rodada > e.rodada THEN
    RAISE EXCEPTION 'A confirmação não é de uma rodada pedida desta devolução.';
  END IF;
  IF p_id_devolucao IS NULL OR p_id_devolucao !~ '^[A-Za-z0-9]{1,64}$' THEN
    RAISE EXCEPTION 'Identificador da devolução do provedor inválido.';
  END IF;
  INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por)
  VALUES (e.id, 'devolvido', p_origem, p_rodada, p_id_devolucao, p_valor, p_por);
  UPDATE loja_estorno SET estado = 'estornado', id_devolucao = p_id_devolucao, estornado_em = clock_timestamp(), ocupado_ate = NULL, erro = NULL WHERE id = e.id;
  UPDATE loja_pagamento SET estado = 'estornado' WHERE id = e.loja_pagamento_id AND estado = 'estorno_pendente';
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION loja_estorno_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = NEW.loja_pagamento_id AND lp.estado = 'estorno_pendente'
                     AND lp.provedor = NEW.provedor AND lp.forma = NEW.forma AND lp.id_pagamento = NEW.id_pagamento
                     AND lp.valor_pago_centavos = NEW.valor_centavos) THEN
      RAISE EXCEPTION 'A devolução só nasce de um pagamento online a devolver, com o valor pago.';
    END IF;
    IF NEW.estado IN ('estornado', 'resolvido_a_mao') THEN
      RAISE EXCEPTION 'A devolução nasce na fila, nunca já confirmada.';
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
  -- Confirmada pelo provedor só pela função do sistema, com o passo "devolvido" (o identificador vindo do provedor).
  IF NEW.estado = 'estornado' AND ((current_user::text IS DISTINCT FROM (SELECT pg_get_userbyid(p.proowner)::text FROM pg_proc p
                                WHERE p.oid = 'loja_estorno_confirmar(integer, text, integer, integer, text, integer)'::regprocedure))
     OR NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'devolvido'
                      AND v.id_devolucao = NEW.id_devolucao AND v.valor_centavos = NEW.valor_centavos)) THEN
    RAISE EXCEPTION 'Devolução só fica confirmada pela função do sistema, com a resposta do provedor.' USING ERRCODE = 'check_violation';
  END IF;
  -- Resolvida à mão só com o passo da pessoa (motivo e autor) gravado antes.
  IF NEW.estado = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM loja_estorno_evento v WHERE v.estorno_id = NEW.id AND v.tipo = 'resolvido_a_mao') THEN
    RAISE EXCEPTION 'Devolução resolvida à mão só com o motivo e o autor gravados.';
  END IF;
  IF NEW.rodada < OLD.rodada THEN
    RAISE EXCEPTION 'A rodada da devolução só aumenta.';
  END IF;
  -- O identificador da devolução no provedor só muda numa rodada nova (depois de uma recusa) ou na confirmação (vale o
  -- da devolução que o provedor confirmou).
  IF OLD.id_devolucao IS NOT NULL AND NEW.id_devolucao IS DISTINCT FROM OLD.id_devolucao AND NEW.rodada = OLD.rodada AND NEW.estado <> 'estornado' THEN
    RAISE EXCEPTION 'A devolução pedida ao provedor não muda na mesma rodada.';
  END IF;
  RETURN NEW;
END $$;

-- Os passos: "devolvido" só pela função do sistema; "resolvido à mão" só por uma pessoa de verdade (ativa, nunca o autor
-- técnico da loja), com o motivo.
CREATE FUNCTION loja_estorno_evento_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Só o dono da função (erp_dono na homologação; quem roda as migrações no desenvolvimento) passa: dentro da função
  -- SECURITY DEFINER, o usuário corrente é ele.
  IF NEW.tipo = 'devolvido' AND (current_user::text IS DISTINCT FROM (SELECT pg_get_userbyid(p.proowner)::text FROM pg_proc p
                                WHERE p.oid = 'loja_estorno_confirmar(integer, text, integer, integer, text, integer)'::regprocedure)) THEN
    RAISE EXCEPTION 'O passo "devolvido" só nasce pela função do sistema, com a resposta do provedor.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'resolvido_a_mao' AND NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.por AND u.ativo AND u.login <> 'sistema.loja_online') THEN
    RAISE EXCEPTION '"Resolvido à mão" só por uma pessoa da equipe, ativa.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_estorno_evento_confere BEFORE INSERT ON loja_estorno_evento FOR EACH ROW EXECUTE FUNCTION loja_estorno_evento_confere();

-- A devolução que nasce junto com o "a devolver" (0076) roda com as permissões do dono: a loja pública (cartão
-- confirmado logo depois de cobrar) não precisa gravar direto nas tabelas da devolução.
ALTER FUNCTION loja_pagamento_cria_estorno() SECURITY DEFINER SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION loja_pagamento_cria_estorno() FROM PUBLIC;

-- 6. Funções novas: nenhuma para PUBLIC; o aplicativo e o worker executam (como todas, decisão 0053).
REVOKE ALL ON FUNCTION loja_rodada_so_com_pagamento(), loja_estorno_evento_confere() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION loja_estorno_confirmar(integer, text, integer, integer, text, integer) TO erp_worker;
  END IF;
END $$;

-- 7. O papel da loja pública (pendência da 0051): sem login aqui. Onde a migração pode criar papéis (desenvolvimento,
--    CI), cria; na homologação o papeis.ts cria com a senha da variável ERP_SENHA_LOJA (nunca no código) e aplica as
--    permissões (PERMISSOES_DA_LOJA).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      CREATE ROLE erp_loja NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSE
      RAISE NOTICE 'Papel erp_loja não existe e este usuário não cria papéis: rode o papeis.ts (homologação) ou crie o papel antes.';
    END IF;
  END IF;
END $$;
