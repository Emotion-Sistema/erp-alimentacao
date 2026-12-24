-- 0107: Clube E-MOTION, parte 6a: o PRESENTE DE DESCONTO EM PRODUTO (decisão 0072; H45 do responsável, 23/12/2026: "nunca
-- prêmio em dinheiro, sempre em pontos ou desconto em produtos"; "Desconto em R$ é proibido para sempre"; 24/12/2026: troca e
-- cortesia só para consumir ou retirar na loja, nunca na entrega). Hipóteses H120 a H128, aprovadas pela autorização de
-- 24/12/2026, noite. Reversível (0107 down, recusada se já houver presente de desconto criado).
--
-- 1. clube_presente_desconto: o presente que os sócios criam. Dá UM PERCENTUAL (de 0,01% a 100%) em UMA unidade de um
--    produto, ou de um produto de uma categoria (a de maior preço no pedido, H121). Não há campo de valor em R$: o banco não
--    tem como guardar um presente em dinheiro (H120). Vale para todos os membros ativos até a data (no máximo 90 dias,
--    H122), uma vez por conta (H123). O presente nunca muda (é a própria versão gravada no pedido, H124): para mudar, os
--    sócios encerram e criam outro. Encerrar antes da data é uma linha só de inserção (clube_presente_desconto_fim).
-- 2. loja_pedido.desconto_tipo aceita 'presente', com a coluna clube_presente_id (obrigatória só nele). O presente entra no
--    "vale o maior" como quarto candidato (H125): o pedido tem UM desconto só, então o banco não deixa somar com o do
--    Clube, o de funcionário ou o de convênio. O gatilho loja_pedido_confere_presente recusa: conta que não é membro ativo,
--    Clube desligado, pedido de ENTREGA (só retirada, H126), presente encerrado ou vencido, já usado por esta conta, e
--    qualquer valor diferente de floor(preço da unidade de maior preço que vale x percentual / 10000) (nunca acima do preço,
--    nunca negativo, centavos inteiros). Os itens de prêmio (pontos) ficam de fora.
-- 3. clube_presente_uso: o uso, gravado pelo banco na mesma transação do pedido (gatilho). Um uso de pé por conta e por
--    presente (índice único: dois "Pagar" ao mesmo tempo, um passa). A única mudança possível é "desfeito", uma vez: o
--    pedido que não chegou a ser feito (cobrança vencida, que falhou, incerta ou a devolver, sem nada enviado para a
--    cozinha) devolve o presente, como a troca desfeita dos pontos (H49). Pedido feito e depois cancelado ou devolvido: não
--    volta (H127, como os pontos usados, H17). Nada se apaga (RC-17).
-- 4. A ida para a cozinha (gatilho adiado novo em pedido_rodada): o pedido com desconto de presente só vai para a cozinha com
--    o uso de pé (nunca com o uso desfeito).
-- Papéis: a loja lê os presentes (sem quem criou), o fim (só qual presente) e, dos usos, só qual presente, de que conta e se
-- foi desfeito (nem o pedido, nem o item, nem o valor); a gestão cria e encerra (o código confere
-- clube.gerenciar) e lê os usos; ninguém grava nem muda o uso direto; o worker não precisa de nada.

-- 1. O presente de desconto e o encerramento.
CREATE TABLE clube_presente_desconto (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome         text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 60 AND nome !~ '[[:cntrl:]]'),
  -- Em que vale: um produto, ou qualquer produto de uma categoria.
  alvo         text NOT NULL CHECK (alvo IN ('produto', 'categoria')),
  produto_id   integer REFERENCES produto (id),
  categoria_id integer REFERENCES categoria (id),
  -- O percentual em pontos-base (1 = 0,01%; 10000 = 100%: a unidade sai sem custo). Nunca um valor em reais (H120).
  percentual_pb integer NOT NULL CHECK (percentual_pb BETWEEN 1 AND 10000),
  -- Até quando vale (o fim do dia escolhido, no relógio da loja).
  vale_ate     timestamptz NOT NULL,
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por   integer NOT NULL REFERENCES usuario (id),
  CONSTRAINT clube_presente_desconto_alvo CHECK (
    (alvo = 'produto' AND produto_id IS NOT NULL AND categoria_id IS NULL)
    OR (alvo = 'categoria' AND categoria_id IS NOT NULL AND produto_id IS NULL)),
  CONSTRAINT clube_presente_desconto_prazo CHECK (vale_ate > criado_em AND vale_ate <= criado_em + interval '92 days')
);
CREATE TRIGGER clube_presente_desconto_imutavel BEFORE UPDATE OR DELETE ON clube_presente_desconto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_presente_desconto_sem_truncate BEFORE TRUNCATE ON clube_presente_desconto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE clube_presente_desconto_fim (
  presente_id integer PRIMARY KEY REFERENCES clube_presente_desconto (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  por         integer NOT NULL REFERENCES usuario (id),
  motivo      text CHECK (length(btrim(motivo)) BETWEEN 2 AND 120 AND motivo !~ '[[:cntrl:]]')
);
CREATE TRIGGER clube_presente_desconto_fim_imutavel BEFORE UPDATE OR DELETE ON clube_presente_desconto_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_presente_desconto_fim_sem_truncate BEFORE TRUNCATE ON clube_presente_desconto_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O presente vale agora: não encerrado e dentro do prazo (criado e ainda não vencido).
CREATE FUNCTION clube_presente_desconto_vale(p_presente integer) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM clube_presente_desconto x WHERE x.id = p_presente AND x.criado_em <= now() AND x.vale_ate > now())
     AND NOT EXISTS (SELECT 1 FROM clube_presente_desconto_fim f WHERE f.presente_id = p_presente)
$$;
REVOKE ALL ON FUNCTION clube_presente_desconto_vale(integer) FROM PUBLIC;

-- 2. O pedido online com o desconto do presente.
ALTER TABLE loja_pedido ADD COLUMN clube_presente_id integer REFERENCES clube_presente_desconto (id);
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_desconto_tipo_check;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_desconto_tipo_check CHECK (desconto_tipo IN ('funcionario', 'convenio', 'clube', 'presente'));
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_presente CHECK ((desconto_tipo IS NOT DISTINCT FROM 'presente') = (clube_presente_id IS NOT NULL));

-- 3. O uso do presente.
CREATE TABLE clube_presente_uso (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  presente_id    integer NOT NULL REFERENCES clube_presente_desconto (id),
  conta_id       integer NOT NULL REFERENCES cliente_conta (id),
  loja_pedido_id integer NOT NULL UNIQUE REFERENCES loja_pedido (id),
  -- A unidade em que o desconto entrou e o desconto (centavos inteiros, nunca acima do preço da unidade).
  pedido_item_id integer NOT NULL REFERENCES pedido_item (id),
  unitario_centavos integer NOT NULL CHECK (unitario_centavos > 0),
  desconto_centavos integer NOT NULL CHECK (desconto_centavos > 0 AND desconto_centavos <= unitario_centavos),
  percentual_pb  integer NOT NULL CHECK (percentual_pb BETWEEN 1 AND 10000),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- O pedido que não foi feito devolve o presente (uma vez; nunca volta a ficar de pé).
  desfeito_em    timestamptz,
  CONSTRAINT clube_presente_uso_desfeito CHECK (desfeito_em IS NULL OR desfeito_em >= em)
);
CREATE UNIQUE INDEX clube_presente_um_uso ON clube_presente_uso (presente_id, conta_id) WHERE desfeito_em IS NULL;

-- O uso nunca se apaga, e a única mudança é o "desfeito", uma vez, com o resto igual.
CREATE FUNCTION clube_presente_uso_so_desfaz() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.desfeito_em IS NOT NULL OR NEW.desfeito_em IS NULL
     OR (NEW.id, NEW.presente_id, NEW.conta_id, NEW.loja_pedido_id, NEW.pedido_item_id, NEW.unitario_centavos, NEW.desconto_centavos, NEW.percentual_pb, NEW.em)
        IS DISTINCT FROM (OLD.id, OLD.presente_id, OLD.conta_id, OLD.loja_pedido_id, OLD.pedido_item_id, OLD.unitario_centavos, OLD.desconto_centavos, OLD.percentual_pb, OLD.em) THEN
    RAISE EXCEPTION 'Registro de clube_presente_uso não pode ser alterado nem apagado (RC-17): só desfeito, uma vez.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_presente_uso_so_desfaz() FROM PUBLIC;
CREATE TRIGGER clube_presente_uso_so_desfaz BEFORE UPDATE OR DELETE ON clube_presente_uso FOR EACH ROW EXECUTE FUNCTION clube_presente_uso_so_desfaz();
CREATE TRIGGER clube_presente_uso_sem_truncate BEFORE TRUNCATE ON clube_presente_uso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A unidade em que o presente entra no pedido e o desconto: entre os itens vivos que valem (o produto, ou um produto da
-- categoria), sem os itens de prêmio, a unidade de maior preço (no empate, o item gravado primeiro); o desconto é o
-- percentual do preço dessa unidade, arredondado para baixo (centavos inteiros, nunca acima do preço).
CREATE FUNCTION clube_presente_no_pedido(p_presente integer, p_pedido integer, OUT item_id integer, OUT unitario integer, OUT desconto integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.id, i.unitario_centavos, ((i.unitario_centavos::bigint * x.percentual_pb) / 10000)::integer
  FROM clube_presente_desconto x
  JOIN pedido_rodada r ON r.pedido_id = p_pedido
  JOIN pedido_item i ON i.rodada_id = r.id
  JOIN produto p ON p.id = i.produto_id
  WHERE x.id = p_presente AND i.removido_em IS NULL AND i.unitario_centavos > 0
    AND ((x.alvo = 'produto' AND i.produto_id = x.produto_id) OR (x.alvo = 'categoria' AND p.categoria_id = x.categoria_id))
    AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
  ORDER BY i.unitario_centavos DESC, i.id
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION clube_presente_no_pedido(integer, integer) FROM PUBLIC;

-- O banco confere o desconto do presente no pedido online (antes de gravar).
CREATE FUNCTION loja_pedido_confere_presente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u record;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'presente' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL
     OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'Presente do Clube sem membro ativo ou com o Clube desligado: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.receber IS DISTINCT FROM 'retirada' THEN
    RAISE EXCEPTION 'Presente do Clube em pedido de entrega: só para consumir ou retirar na loja.' USING ERRCODE = 'check_violation', HINT = 'presente_so_na_loja';
  END IF;
  IF NOT clube_presente_desconto_vale(NEW.clube_presente_id) THEN
    RAISE EXCEPTION 'Presente do Clube encerrado ou vencido: o pedido online não é gravado.' USING ERRCODE = 'check_violation', HINT = 'presente_mudou';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_presente_uso x WHERE x.presente_id = NEW.clube_presente_id AND x.conta_id = NEW.conta_id AND x.desfeito_em IS NULL) THEN
    RAISE EXCEPTION 'Presente do Clube já usado por esta conta: o pedido online não é gravado.' USING ERRCODE = 'check_violation', HINT = 'presente_mudou';
  END IF;
  SELECT * INTO u FROM clube_presente_no_pedido(NEW.clube_presente_id, NEW.pedido_id);
  IF u.item_id IS NULL OR u.desconto <= 0 OR NEW.desconto_centavos IS DISTINCT FROM u.desconto OR NEW.desconto_centavos > u.unitario THEN
    RAISE EXCEPTION 'Desconto do presente do Clube que não confere com o presente e os itens: o pedido online não é gravado.' USING ERRCODE = 'check_violation', HINT = 'presente_mudou';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_confere_presente() FROM PUBLIC;
CREATE TRIGGER loja_pedido_confere_presente BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_confere_presente();

-- O uso, na mesma transação do pedido (o índice único segura dois "Pagar" ao mesmo tempo com o mesmo presente).
CREATE FUNCTION loja_pedido_usa_presente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE u record;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'presente' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO u FROM clube_presente_no_pedido(NEW.clube_presente_id, NEW.pedido_id);
  INSERT INTO clube_presente_uso (presente_id, conta_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb)
  SELECT NEW.clube_presente_id, NEW.conta_id, NEW.id, u.item_id, u.unitario, NEW.desconto_centavos, x.percentual_pb
  FROM clube_presente_desconto x WHERE x.id = NEW.clube_presente_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_usa_presente() FROM PUBLIC;
CREATE TRIGGER loja_pedido_usa_presente AFTER INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_usa_presente();

-- O pedido que não foi feito devolve o presente: a cobrança sai de "criando" ou "aguardando" para vencida, falhou, incerta
-- ou a devolver, sem nada enviado para a cozinha (a mesma regra da troca desfeita dos pontos, 0095). A cobrança paga que
-- depois é devolvida ("pago" -> a devolver) não devolve (H127).
CREATE FUNCTION loja_pagamento_desfaz_presente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id WHERE x.id = NEW.loja_pedido_id AND y.estado = 'enviada') THEN
    RETURN NULL;
  END IF;
  UPDATE clube_presente_uso SET desfeito_em = clock_timestamp() WHERE loja_pedido_id = NEW.loja_pedido_id AND desfeito_em IS NULL;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pagamento_desfaz_presente() FROM PUBLIC;
CREATE TRIGGER loja_pagamento_desfaz_presente AFTER UPDATE OF estado ON loja_pagamento FOR EACH ROW
  WHEN (OLD.estado IN ('criando', 'aguardando') AND NEW.estado IN ('expirado', 'falhou', 'incerto', 'estorno_pendente'))
  EXECUTE FUNCTION loja_pagamento_desfaz_presente();

-- 4. A ida para a cozinha: o pedido com o desconto do presente só com o uso de pé.
CREATE FUNCTION loja_rodada_presente_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o record;
BEGIN
  SELECT x.id, x.desconto_tipo, x.desconto_centavos INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF o.id IS NULL OR o.desconto_tipo IS DISTINCT FROM 'presente' THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_presente_uso u WHERE u.loja_pedido_id = o.id AND u.desfeito_em IS NULL AND u.desconto_centavos = o.desconto_centavos) THEN
    RAISE EXCEPTION 'O presente do Clube deste pedido não está de pé: o pedido não vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_rodada_presente_confere() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER loja_rodada_presente_confere AFTER INSERT OR UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION loja_rodada_presente_confere();

-- Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE INSERT, UPDATE ON clube_presente_uso FROM erp_app;
    REVOKE UPDATE ON clube_presente_desconto, clube_presente_desconto_fim FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_presente_desconto, clube_presente_desconto_fim, clube_presente_uso FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT SELECT (id, nome, alvo, produto_id, categoria_id, percentual_pb, vale_ate, criado_em) ON clube_presente_desconto TO erp_loja;
    GRANT SELECT (presente_id) ON clube_presente_desconto_fim TO erp_loja;
    GRANT SELECT (presente_id, conta_id, desfeito_em) ON clube_presente_uso TO erp_loja;
  END IF;
END $$;
