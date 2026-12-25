-- Totem de autoatendimento, PR T2a: pagar antes do preparo (decisão 0066, itens 2, 3 e 5; H7; H36; hipóteses H38 a H46).
-- O pedido do totem usa o MESMO motor do pedido online (loja_pedido + loja_pagamento: chave do carrinho, reserva, só vai para
-- a cozinha com a confirmação autenticada do provedor, uma baixa, devolução automática), generalizado por um campo
-- `ponto_de_venda` ('online' | 'totem') e o totem que fez o pedido. Nada é copiado. Diferenças do totem, conferidas aqui:
--   - canal `loja` (preço e horário da loja, H1/H2), comer aqui (`balcao`) ou levar (`retirada`) (H3), sem mesa e sem taxa de
--     serviço; sem conta, desconto, convênio, Clube, taxa de entrega, endereço ou telefone (H45; a conta do app entra na T3b);
--   - feito por um totem pareado e não revogado, da mesma unidade do pedido, com o autor técnico `sistema.totem` (H39);
--   - só produto marcado "vende no totem" (H7; coluna nova no produto, ligada por padrão), cada item no preço da loja (o preço
--     versionado no item diz canal "loja") e a soma dos itens igual ao total;
--   - SEM liberação sem saldo (decisão 0066, item 3): o banco recusa a liberação do supervisor e a ida para a cozinha com
--     falta no movimento de estoque;
--   - o caixa não marca Pago no pedido do totem (só o provedor; o caixa também não o vê como conta aberta, no código);
--   - o papel do totem (`erp_totem`) só grava pedido do totem, só com o autor técnico do totem, só cancela pedido do totem que
--     não foi para a cozinha, e nunca confirma pagamento (só leva a cobrança a "aguardando" ou a "falhou").
-- Nada se apaga (RC-17). A reversão (.down.sql) recusa se houver pedido do totem ou produto desmarcado.

-- 1. "Vende no totem" por produto (H7): ligado por padrão para todos (o totem só vende o que também está à venda na loja).
ALTER TABLE produto ADD COLUMN vende_no_totem boolean NOT NULL DEFAULT true;

-- 2. O ponto de venda do pedido do motor "pagar antes do preparo" e o totem que o fez.
ALTER TABLE loja_pedido ADD COLUMN ponto_de_venda text NOT NULL DEFAULT 'online' CHECK (ponto_de_venda IN ('online', 'totem'));
ALTER TABLE loja_pedido ADD COLUMN totem_id integer REFERENCES totem (id);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_totem CHECK ((ponto_de_venda = 'totem') = (totem_id IS NOT NULL));
-- O pedido do totem retira no balcão, sem nada do delivery nem da conta (H45).
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND conta_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND clube_pontos = 0 AND clube_pontos_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos));
-- Os limites por aparelho (H40) contam os pedidos de cada totem na última hora.
CREATE INDEX loja_pedido_do_totem ON loja_pedido (totem_id, criado_em) WHERE totem_id IS NOT NULL;

-- 3. O autor técnico do totem (criado na 0118), sem o papel do totem ler o cadastro da equipe (como loja_autor_tecnico).
CREATE FUNCTION totem_autor_tecnico() RETURNS TABLE (id integer, nome text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.nome FROM usuario u WHERE u.login = 'sistema.totem'
$$;

-- 4. O pedido do totem confere com o totem, o pedido e os itens (SECURITY DEFINER: o papel do totem não lê o cadastro dos
--    totens). Chamada pelo gatilho do loja_pedido; levanta erro com a frase do que não confere.
CREATE FUNCTION totem_pedido_confere(p_pedido integer, p_totem integer, p_subtotal integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record;
DECLARE p record;
DECLARE n record;
BEGIN
  SELECT x.unidade_id, x.pareado_em, x.revogado_em INTO t FROM totem x WHERE x.id = p_totem FOR SHARE;
  IF NOT FOUND OR t.pareado_em IS NULL OR t.revogado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Totem não pareado ou revogado: o pedido do totem não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.unidade_id, x.canal, x.tipo, x.mesa, x.servico_porcento, x.aberto_por INTO p FROM pedido x WHERE x.id = p_pedido;
  IF NOT FOUND OR p.canal <> 'loja' OR p.tipo NOT IN ('balcao', 'retirada') OR p.mesa IS NOT NULL OR p.servico_porcento <> 0
     OR p.unidade_id <> t.unidade_id OR p.aberto_por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
    RAISE EXCEPTION 'O pedido do totem é do canal da loja (comer aqui ou levar), da unidade do totem e aberto pelo totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p_pedido AND r.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p_pedido)
     OR EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'O pedido do totem nasce antes de ir para a cozinha e antes de qualquer pagamento.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) AS itens, count(*) FILTER (WHERE NOT pr.vende_no_totem) AS fora,
         count(*) FILTER (WHERE i.unitario_centavos IS NULL OR i.total_centavos IS DISTINCT FROM i.unitario_centavos * i.quantidade
                            OR jsonb_typeof(i.preco) IS DISTINCT FROM 'object' OR i.preco ->> 'canal' IS DISTINCT FROM 'loja'
                            OR i.preco ->> 'unitarioCentavos' IS DISTINCT FROM i.unitario_centavos::text) AS ruins,
         coalesce(sum(i.total_centavos), 0) AS soma
    INTO n
    FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
    WHERE r.pedido_id = p_pedido AND i.removido_em IS NULL;
  IF n.itens = 0 THEN
    RAISE EXCEPTION 'O pedido do totem precisa de pelo menos um item.' USING ERRCODE = 'check_violation';
  END IF;
  IF n.fora > 0 THEN
    RAISE EXCEPTION 'Produto que não vende no totem não entra no pedido do totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF n.ruins > 0 OR n.soma <> p_subtotal THEN
    RAISE EXCEPTION 'O preço de um item do totem não é o da loja (ou o total não é a soma dos itens).' USING ERRCODE = 'check_violation';
  END IF;
END $$;

-- 4b. Quem grava qual ponto de venda: o papel do totem só o totem, o papel da loja pública só o online. Sem SECURITY DEFINER
--     de propósito (o usuário corrente é o de quem grava); a conferência do totem vai pela função acima.
CREATE FUNCTION loja_pedido_ponto_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' AND NEW.ponto_de_venda <> 'totem' THEN
    RAISE EXCEPTION 'O totem só grava pedido do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'erp_loja' AND NEW.ponto_de_venda <> 'online' THEN
    RAISE EXCEPTION 'A loja online só grava pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.ponto_de_venda = 'totem' THEN
    PERFORM totem_pedido_confere(NEW.pedido_id, NEW.totem_id, NEW.subtotal_centavos);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_ponto_confere BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_ponto_confere();

-- 5. O papel do totem só abre pedido do canal da loja (comer aqui ou levar), sem mesa, com o autor técnico do totem.
CREATE FUNCTION pedido_aberto_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NEW.canal <> 'loja' OR NEW.tipo NOT IN ('balcao', 'retirada') OR NEW.mesa IS NOT NULL OR NEW.servico_porcento <> 0
       OR NEW.aberto_por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
      RAISE EXCEPTION 'O totem só abre pedido para comer aqui ou levar, com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_aberto_pelo_totem BEFORE INSERT ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_aberto_pelo_totem();

-- 6. Sem liberação sem saldo no totem (decisão 0066, item 3: não há pessoa ao lado). A liberação do supervisor é recusada...
CREATE FUNCTION pedido_rodada_liberacao_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id WHERE r.id = NEW.rodada_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'Pedido do totem não é liberado sem saldo (não há pessoa ao lado): sem estoque, o pagamento volta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_liberacao_do_totem BEFORE INSERT ON pedido_rodada_liberacao FOR EACH ROW EXECUTE FUNCTION pedido_rodada_liberacao_do_totem();

-- 6b. ... e a ida para a cozinha com falta no movimento de estoque também (no fim da transação, como a 0077).
CREATE FUNCTION totem_rodada_sem_falta() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RETURN NULL;
  END IF;
  SELECT y.estado, y.movimento_id INTO r FROM pedido_rodada y WHERE y.id = NEW.id;
  IF r.estado <> 'enviada' THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada_liberacao l WHERE l.rodada_id = NEW.id)
     OR EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = r.movimento_id AND mi.faltou > 0) THEN
    RAISE EXCEPTION 'Pedido do totem só vai para a cozinha com todo o estoque (sem venda sem saldo).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER totem_rodada_sem_falta AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION totem_rodada_sem_falta();

-- 7. Só o provedor marca Pago no pedido do totem: nada de Pago do caixa (com sessão) nem sem a cobrança do totem.
CREATE FUNCTION pedido_pagamento_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.sessao_id IS NOT NULL OR NEW.loja_pagamento_id IS NULL)
     AND EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'Pedido do totem é pago só pelo provedor (o Pix da tela do totem): o caixa não marca Pago nele.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_pagamento_do_totem BEFORE INSERT ON pedido_pagamento FOR EACH ROW EXECUTE FUNCTION pedido_pagamento_do_totem();

-- 8. A cobrança pelo papel do totem: só a do pedido do totem, nascendo em "criando", e só leva a "aguardando" (o Pix gerado)
--    ou a "falhou" (o provedor não gerou, ou o cliente cancelou). Pago, vencido e a devolver são do provedor e do worker.
CREATE FUNCTION loja_pagamento_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'totem') THEN
      RAISE EXCEPTION 'O totem só mexe na cobrança do pedido do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF (TG_OP = 'INSERT' AND NEW.estado <> 'criando')
       OR (TG_OP = 'UPDATE' AND NEW.estado IS DISTINCT FROM OLD.estado AND NEW.estado NOT IN ('aguardando', 'falhou')) THEN
      RAISE EXCEPTION 'O totem não confirma pagamento: só o provedor.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pagamento_pelo_totem BEFORE INSERT OR UPDATE ON loja_pagamento FOR EACH ROW EXECUTE FUNCTION loja_pagamento_pelo_totem();

-- 9. O fim do pedido pelo totem: só "cancelado", só com o autor técnico do totem (o papel do totem)...
CREATE FUNCTION pedido_fim_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' THEN
    IF NEW.situacao <> 'cancelado' OR NEW.por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
      RAISE EXCEPTION 'O totem só cancela pedido, com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_fim_pelo_totem BEFORE INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION pedido_fim_pelo_totem();

-- 9b. ... e o autor técnico do totem (por qualquer papel: o worker encerra o Pix vencido) só encerra pedido do totem, nunca
--     "fechado" (quem fecha é o Pago com o Entregue), nunca o que já foi para a cozinha e nunca com Pago em pé. No fim da
--     transação, como a 0083.
CREATE FUNCTION pedido_fim_do_totem_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
    RETURN NULL;
  END IF;
  IF NEW.situacao <> 'cancelado' OR NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id AND o.ponto_de_venda = 'totem') THEN
    RAISE EXCEPTION 'O totem só cancela pedido do totem.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada') THEN
    RAISE EXCEPTION 'O totem não cancela pedido que já foi para a cozinha (só a gerência cancela, com a devolução).' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id
               AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RAISE EXCEPTION 'O totem não cancela pedido pago.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_fim_do_totem_confere AFTER INSERT ON pedido_fim
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pedido_fim_do_totem_confere();

-- 9c. O papel do totem só mexe no PRÓPRIO pedido (revisão do PR T2a, A1): nos itens, nas rodadas, no histórico da rodada e na
--     reserva de estoque, só do pedido aberto pelo autor técnico do totem (e que não é online); o saldo e o item do estoque, o
--     papel do totem só trava (FOR UPDATE), nunca muda. Os outros papéis passam direto (um teste do usuário corrente).
CREATE FUNCTION totem_alvo_proprio(p_tipo text, p_id bigint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pedido p
    WHERE p.id = CASE p_tipo
                   WHEN 'pedido' THEN p_id
                   WHEN 'rodada' THEN (SELECT r.pedido_id FROM pedido_rodada r WHERE r.id = p_id)
                   WHEN 'reserva' THEN (SELECT r.pedido_id FROM estoque_reserva e JOIN pedido_rodada r ON r.id = e.rodada_id WHERE e.id = p_id)
                 END
      AND p.aberto_por = (SELECT a.id FROM totem_autor_tecnico() a)
      AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda <> 'totem'))
$$;
CREATE FUNCTION totem_so_o_proprio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  IF current_user <> 'erp_totem' THEN
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'estoque_saldo', 'estoque_item' THEN
      RAISE EXCEPTION 'O totem não muda o estoque (só reserva o do próprio pedido).' USING ERRCODE = 'insufficient_privilege';
    WHEN 'pedido_item' THEN
      ok := totem_alvo_proprio('rodada', NEW.rodada_id) AND (TG_OP = 'INSERT' OR totem_alvo_proprio('rodada', OLD.rodada_id));
    WHEN 'pedido_rodada' THEN
      ok := totem_alvo_proprio('pedido', NEW.pedido_id) AND (TG_OP = 'INSERT' OR totem_alvo_proprio('pedido', OLD.pedido_id));
    WHEN 'pedido_rodada_evento', 'estoque_reserva' THEN
      ok := totem_alvo_proprio('rodada', NEW.rodada_id);
    WHEN 'estoque_reserva_linha', 'estoque_reserva_fim' THEN
      ok := totem_alvo_proprio('reserva', NEW.reserva_id);
    ELSE
      ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O totem só mexe no próprio pedido.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON pedido_item FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON pedido_rodada FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON pedido_rodada_evento FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON estoque_reserva FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON estoque_reserva_linha FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT ON estoque_reserva_fim FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE INSERT OR UPDATE ON estoque_saldo FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();
CREATE TRIGGER totem_so_o_proprio BEFORE UPDATE ON estoque_item FOR EACH ROW EXECUTE FUNCTION totem_so_o_proprio();

-- 9d. O que o totem lê do próprio pedido, pelas funções do banco (o papel do totem não lê a chave, o contato, o nome, as
--     observações nem a cobrança dos outros; revisão do PR T2a, A1): a cobrança do totem, a chave do carrinho já usada (só se
--     é de um pedido do totem e de qual totem; a do online responde vazia) e os pedidos do totem na última hora (H40).
CREATE FUNCTION totem_cobranca(p_totem integer, p_cobranca integer)
RETURNS TABLE (id integer, pedido_id integer, estado text, motivo text, valor_centavos integer, copia_e_cola text, expira_em timestamptz,
               pago_em timestamptz, txid text, fim text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT lp.id, o.pedido_id, lp.estado, lp.motivo, lp.valor_centavos, lp.copia_e_cola, lp.expira_em, lp.pago_em, lp.txid, f.situacao
  FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
  WHERE lp.id = p_cobranca AND o.ponto_de_venda = 'totem' AND o.totem_id = p_totem
$$;
CREATE FUNCTION totem_chave_usada(p_chave text) RETURNS TABLE (totem_id integer, pagamento integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN o.ponto_de_venda = 'totem' THEN o.totem_id END,
         CASE WHEN o.ponto_de_venda = 'totem' THEN (SELECT lp.id FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id) END
  FROM loja_pedido o WHERE o.chave = p_chave
$$;
CREATE FUNCTION totem_pedidos_na_hora(p_totem integer) RETURNS TABLE (abertos integer, na_hora integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*) FILTER (WHERE lp.estado IN ('criando', 'aguardando'))::int,
         count(*) FILTER (WHERE lp.estado NOT IN ('falhou', 'expirado'))::int
  FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
  WHERE o.totem_id = p_totem AND o.ponto_de_venda = 'totem' AND o.criado_em > now() - interval '1 hour'
$$;

-- 9e. O link de acompanhamento é só do pedido online (revisão do PR T2a, M1): o "Pagar" da loja com a chave de um pedido do
--     totem não abre um link para ele.
CREATE FUNCTION loja_pedido_link_so_online() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.ponto_de_venda = 'online') THEN
    RAISE EXCEPTION 'Link de acompanhamento só de pedido online.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_link_so_online BEFORE INSERT ON loja_pedido_link FOR EACH ROW EXECUTE FUNCTION loja_pedido_link_so_online();

-- 10. Permissões. Nenhuma função nova para PUBLIC. O aplicativo e o worker executam todas (papeis-regras.ts); o papel do
--     totem, só as que ele chama (FUNCOES_DO_TOTEM: o autor técnico, a conferência do pedido e as leituras do próprio pedido). Se o papel do totem já existe,
--     aplica agora (a cada implantação o papeis.ts aplica de novo).
REVOKE ALL ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer), loja_pedido_ponto_confere(), pedido_aberto_pelo_totem(),
  pedido_rodada_liberacao_do_totem(), totem_rodada_sem_falta(), pedido_pagamento_do_totem(), loja_pagamento_pelo_totem(), pedido_fim_pelo_totem(),
  pedido_fim_do_totem_confere(), totem_alvo_proprio(text, bigint), totem_so_o_proprio(), totem_cobranca(integer, integer), totem_chave_usada(text),
  totem_pedidos_na_hora(integer), loja_pedido_link_so_online() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_autor_tecnico(), totem_pedido_confere(integer, integer, integer), totem_alvo_proprio(text, bigint),
      totem_cobranca(integer, integer), totem_chave_usada(text), totem_pedidos_na_hora(integer) TO erp_totem;
  END IF;
END $$;
