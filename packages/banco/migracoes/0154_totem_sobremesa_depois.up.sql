-- Totem de autoatendimento, PR T2c: a sobremesa no fim do pedido (decisão 0066, adendo de 22/12/2026, H17 a H23, aprovadas;
-- plano cerebro/frentes/totens-plano-t3b2-t2c.md, seção B; adendo "T2c, 26/12/2026", H140 a H153) e a "regra das 3" (ideia
-- aceita pelo responsável em 25/12/2026: a sobremesa some do app e do totem quando restam 3 ou menos; balcão e mesa vendem
-- até acabar).
--   - No "Pagar" do totem, com a conta do app conectada e confirmada e no "Comer aqui", o que a pessoa marcou "depois de comer"
--     (só de categoria marcada, H18) vai numa SEGUNDA rodada, a rodada "para depois" (pedido_rodada.para_depois). Ela é paga junto
--     (H19), com o preço gravado, e reserva o estoque como a principal. A principal vai para a cozinha na confirmação do Pix, como
--     sempre; a para depois fica guardada (não enviada) e o banco aceita, só para ela, uma segunda rodada não enviada no pedido.
--   - Ela vai para a cozinha UMA vez (a mesma passagem de sempre: baixa, tickets e outbox), por um de três motivos, gravado com
--     a hora (RC-17): o cliente tocou "Pode preparar a sobremesa" no app (H20), passaram 45 minutos do pagamento (H21) ou a
--     equipe tocou "Enviar agora". O banco confere cada motivo (o pedido do cliente existe; o prazo passou; quem foi da equipe).
--   - Faltou estoque na hora de ir (raro: a reserva segura o estoque): a tentativa fica registrada, a gerência recebe o alerta e
--     a sobremesa continua guardada.
--   - Na categoria, a gestão marca o que pode ficar para depois e, para a regra das 3, com quantas porções ou menos o produto
--     some do app e do totem.
-- Só adiciona (e refaz um índice, com o mesmo nome). Reversível (0154 down) enquanto não houver rodada para depois.

-- Espera no máximo 5 s pela vez (como a 0151): mexe no pedido_rodada e no pedido_item; com uma venda parada na frente, quem
-- vende ficaria esperando atrás da migração. Passou disso, ela falha e volta inteira, sem mudar nada.
SET LOCAL lock_timeout = '5s';

-- 1. A categoria: o que pode ficar para depois (H18) e a regra das 3 (nulo: não some). Começa com as categorias que se chamam
--    Sobremesa(s) (a gestão muda depois, em Cadastros, Categorias).
ALTER TABLE categoria ADD COLUMN pode_ficar_para_depois boolean NOT NULL DEFAULT false;
ALTER TABLE categoria ADD COLUMN esconder_online_com smallint CHECK (esconder_online_com BETWEEN 1 AND 99);
UPDATE categoria SET pode_ficar_para_depois = true, esconder_online_com = 3 WHERE nome_de_unidade(nome) ~ '^sobremesas?$';

-- 2. A rodada para depois: nasce assim e nunca muda (o gatilho recusa). No máximo uma por pedido; e a regra de sempre (no máximo
--    uma rodada não enviada por pedido) passa a valer para as outras rodadas.
ALTER TABLE pedido_rodada ADD COLUMN para_depois boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX pedido_rodada_uma_aberta_nova ON pedido_rodada (pedido_id) WHERE estado <> 'enviada' AND NOT para_depois;
DROP INDEX pedido_rodada_uma_aberta;
ALTER INDEX pedido_rodada_uma_aberta_nova RENAME TO pedido_rodada_uma_aberta;
CREATE UNIQUE INDEX pedido_rodada_uma_para_depois ON pedido_rodada (pedido_id) WHERE para_depois;
-- As guardadas (o worker procura a cada 2 segundos): poucas linhas.
CREATE INDEX pedido_rodada_guardadas ON pedido_rodada (id) WHERE para_depois AND estado <> 'enviada';

-- O minuto do prazo (H21): sem o toque, vai sozinha 45 minutos depois da CONFIRMAÇÃO do pagamento (a hora em que o sistema
-- gravou o Pago, `loja_pagamento.encerrado_em`; não a hora que o provedor diz que o cliente pagou), como a reserva de 55 minutos.
CREATE FUNCTION sobremesa_prazo_minutos() RETURNS integer LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT 45 $$;

-- 2a. A rodada para depois só nasce no pedido do totem de "Comer aqui", aberta e antes do pedido do totem (o loja_pedido); e
--     nunca deixa de ser (nem passa a ser) para depois.
CREATE FUNCTION pedido_rodada_para_depois_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.para_depois IS DISTINCT FROM OLD.para_depois THEN
      RAISE EXCEPTION 'A rodada para depois nasce assim e não muda.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT NEW.para_depois THEN
    RETURN NEW;
  END IF;
  IF NEW.estado <> 'aberta'
     OR NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja' AND p.tipo = 'balcao' AND p.mesa IS NULL
                      AND p.aberto_por IS NOT DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a))
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A sobremesa para depois só nasce no pedido do totem de comer aqui, antes de pagar.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_para_depois_confere BEFORE INSERT OR UPDATE ON pedido_rodada FOR EACH ROW EXECUTE FUNCTION pedido_rodada_para_depois_confere();

-- 2b. Depois do pedido do totem gravado, nada entra nem muda na rodada para depois (o que foi pago é o que vai).
CREATE FUNCTION pedido_item_para_depois_fechado() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id WHERE r.id = NEW.rodada_id AND r.para_depois) THEN
    RAISE EXCEPTION 'A sobremesa para depois já foi paga: os itens dela não mudam.' USING ERRCODE = 'check_violation', HINT = 'sobremesa_paga';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.rodada_id IS DISTINCT FROM NEW.rodada_id AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = OLD.rodada_id AND r.para_depois) THEN
      RAISE EXCEPTION 'A sobremesa para depois já foi paga: os itens dela não mudam.' USING ERRCODE = 'check_violation', HINT = 'sobremesa_paga';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_item_para_depois_fechado BEFORE INSERT OR UPDATE OF rodada_id, produto_id, quantidade, escolha, removido_em, unitario_centavos, total_centavos
  ON pedido_item FOR EACH ROW EXECUTE FUNCTION pedido_item_para_depois_fechado();

-- 2c. No pedido do totem: com a rodada para depois, o pedido é de comer aqui, com a conta do app (H17), a rodada principal tem
--     item, e a para depois tem só itens das categorias marcadas (H18), sem prêmio do Clube (ele vai na principal).
CREATE FUNCTION loja_pedido_para_depois_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d integer;
BEGIN
  SELECT r.id INTO d FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.para_depois;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW.ponto_de_venda <> 'totem' OR NEW.totem_conexao_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.tipo = 'balcao')
     OR NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                      WHERE r.pedido_id = NEW.pedido_id AND NOT r.para_depois AND i.removido_em IS NULL)
     OR NOT EXISTS (SELECT 1 FROM pedido_item i WHERE i.rodada_id = d AND i.removido_em IS NULL)
     OR EXISTS (SELECT 1 FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id JOIN categoria c ON c.id = pr.categoria_id
                  WHERE i.rodada_id = d AND i.removido_em IS NULL AND NOT c.pode_ficar_para_depois)
     OR EXISTS (SELECT 1 FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id WHERE i.rodada_id = d) THEN
    RAISE EXCEPTION 'A sobremesa para depois é só do pedido do totem de comer aqui, com a conta do app, junto de outro item e só do que pode ficar para depois.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_para_depois_confere BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_para_depois_confere();

-- 2d. "A sobremesa acabou: encerrar" (a equipe, com "Lançar pedidos"): a sobremesa guardada que não vai mais (acabou e o cliente
--     já recebeu o resto) é encerrada sem ir para a cozinha, uma vez, com o motivo e quem; a reserva é solta na mesma transação
--     e o pedido pode fechar. A conta continua mostrando o que foi pago; a devolução da parte dela é feita à mão pelo financeiro
--     (a devolução parcial automática não existe: 0058, H4). Depois disso nada a envia.
CREATE TABLE pedido_rodada_depois_encerrada (
  rodada_id integer PRIMARY KEY REFERENCES pedido_rodada (id),
  motivo    text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION pedido_rodada_depois_encerrada_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.em := clock_timestamp();
  PERFORM 1 FROM pedido_rodada r WHERE r.id = NEW.rodada_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
                   WHERE r.id = NEW.rodada_id AND r.para_depois AND r.estado <> 'enviada' AND lp.estado = 'pago'
                     AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_envio e WHERE e.rodada_id = r.id)
                     AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)) THEN
    RAISE EXCEPTION 'Só a sobremesa guardada, ainda não enviada, de um pedido pago e aberto é encerrada.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_depois_encerrada_confere BEFORE INSERT ON pedido_rodada_depois_encerrada FOR EACH ROW EXECUTE FUNCTION pedido_rodada_depois_encerrada_confere();
CREATE TRIGGER pedido_rodada_depois_encerrada_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_depois_encerrada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_depois_encerrada_sem_truncate BEFORE TRUNCATE ON pedido_rodada_depois_encerrada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. "Pode preparar a sobremesa" (H20): o cliente, pelo app, na própria conta, uma vez. Só do pedido pago e ainda aberto, com a
--    sobremesa guardada. Quem manda para a cozinha é o worker (a loja não envia pedido do totem).
CREATE TABLE pedido_rodada_depois_pedido (
  rodada_id integer PRIMARY KEY REFERENCES pedido_rodada (id),
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION pedido_rodada_depois_pedido_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.em := clock_timestamp();
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
                   WHERE r.id = NEW.rodada_id AND r.para_depois AND r.estado <> 'enviada' AND o.conta_id = NEW.conta_id AND lp.estado = 'pago'
                     AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
                     AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id)) THEN
    RAISE EXCEPTION 'Só a conta do pedido pede a sobremesa guardada, com o pedido pago e aberto.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_depois_pedido_confere BEFORE INSERT ON pedido_rodada_depois_pedido FOR EACH ROW EXECUTE FUNCTION pedido_rodada_depois_pedido_confere();
CREATE TRIGGER pedido_rodada_depois_pedido_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_depois_pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_depois_pedido_sem_truncate BEFORE TRUNCATE ON pedido_rodada_depois_pedido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. Por que a sobremesa foi para a cozinha: uma linha só por rodada (a chave primária: o toque duplo, o prazo e a equipe juntos
--    nunca mandam duas vezes), na MESMA transação do envio.
CREATE TABLE pedido_rodada_depois_envio (
  rodada_id integer PRIMARY KEY REFERENCES pedido_rodada (id),
  motivo    text NOT NULL CHECK (motivo IN ('cliente', 'prazo', 'equipe')),
  -- Quem da equipe tocou "Enviar agora" (só nesse motivo).
  por       integer REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((motivo = 'equipe') = (por IS NOT NULL))
);
CREATE FUNCTION pedido_rodada_depois_envio_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pago timestamptz;
BEGIN
  NEW.em := clock_timestamp();
  -- A trava da rodada: o envio e o encerramento ("a sobremesa acabou") nunca passam os dois.
  PERFORM 1 FROM pedido_rodada r WHERE r.id = NEW.rodada_id FOR UPDATE;
  SELECT lp.encerrado_em INTO pago FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE r.id = NEW.rodada_id AND r.para_depois AND r.estado <> 'enviada' AND lp.estado = 'pago'
      AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_encerrada x WHERE x.rodada_id = r.id);
  IF NOT FOUND OR pago IS NULL THEN
    RAISE EXCEPTION 'Só a sobremesa guardada (e não encerrada) de um pedido pago vai para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.motivo = 'cliente' AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_pedido x WHERE x.rodada_id = NEW.rodada_id) THEN
    RAISE EXCEPTION 'A sobremesa vai a pedido do cliente só com o pedido dele.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.motivo = 'prazo' AND clock_timestamp() < pago + make_interval(mins => sobremesa_prazo_minutos()) THEN
    RAISE EXCEPTION 'O prazo da sobremesa ainda não passou.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_depois_envio_confere BEFORE INSERT ON pedido_rodada_depois_envio FOR EACH ROW EXECUTE FUNCTION pedido_rodada_depois_envio_confere();
CREATE TRIGGER pedido_rodada_depois_envio_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_depois_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_depois_envio_sem_truncate BEFORE TRUNCATE ON pedido_rodada_depois_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4a. E o contrário: a rodada para depois só vira enviada com o motivo gravado (no fim da transação do envio).
CREATE FUNCTION pedido_rodada_para_depois_com_motivo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = NEW.id AND r.estado = 'enviada' AND r.para_depois)
     AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_envio e WHERE e.rodada_id = NEW.id) THEN
    RAISE EXCEPTION 'A sobremesa guardada só vai para a cozinha com o motivo (cliente, prazo ou equipe).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_rodada_para_depois_com_motivo AFTER UPDATE OF estado ON pedido_rodada
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.estado = 'enviada' AND NEW.para_depois) EXECUTE FUNCTION pedido_rodada_para_depois_com_motivo();

-- 5. A sobremesa que não deu para mandar (faltou estoque, o produto acabou): no máximo duas linhas por rodada (só inserção): a
--    primeira falta (o worker tenta de novo por 10 minutos, uma vez por minuto) e a desistência (passados os 10 minutos, o worker
--    para e a sobremesa fica esperando a equipe). Cada uma gera um alerta.
CREATE TABLE pedido_rodada_depois_falta (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id integer NOT NULL REFERENCES pedido_rodada (id),
  tipo      text NOT NULL CHECK (tipo IN ('falta', 'desistiu')),
  motivo    text NOT NULL CHECK (length(motivo) BETWEEN 1 AND 500),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_rodada_depois_falta_uma UNIQUE (rodada_id, tipo)
);
CREATE FUNCTION pedido_rodada_depois_falta_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.em := clock_timestamp();
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = NEW.rodada_id AND r.para_depois AND r.estado <> 'enviada') THEN
    RAISE EXCEPTION 'Falta registrada só da sobremesa guardada.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'desistiu' AND NOT EXISTS (SELECT 1 FROM pedido_rodada_depois_falta f WHERE f.rodada_id = NEW.rodada_id AND f.tipo = 'falta') THEN
    RAISE EXCEPTION 'A desistência vem depois da primeira falta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_depois_falta_confere BEFORE INSERT ON pedido_rodada_depois_falta FOR EACH ROW EXECUTE FUNCTION pedido_rodada_depois_falta_confere();
CREATE TRIGGER pedido_rodada_depois_falta_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_depois_falta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_depois_falta_sem_truncate BEFORE TRUNCATE ON pedido_rodada_depois_falta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 6. Permissões. Nenhuma função nova para PUBLIC. A gestão e o worker têm as tabelas novas pelo papeis.ts (ler e inserir; nunca
--    mudar: os gatilhos recusam). A loja só pede a sobremesa (inserir o pedido do cliente e ler o que pediu); o totem grava a
--    coluna nova da rodada. Se os papéis já existem, aplica agora (a cada implantação o papeis.ts aplica de novo).
REVOKE ALL ON FUNCTION sobremesa_prazo_minutos(), pedido_rodada_para_depois_confere(), pedido_item_para_depois_fechado(), loja_pedido_para_depois_confere(),
  pedido_rodada_depois_pedido_confere(), pedido_rodada_depois_envio_confere(), pedido_rodada_para_depois_com_motivo(), pedido_rodada_depois_falta_confere(),
  pedido_rodada_depois_encerrada_confere() FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, INSERT ON pedido_rodada_depois_pedido, pedido_rodada_depois_envio, pedido_rodada_depois_falta, pedido_rodada_depois_encerrada TO %I', r);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE pedido_rodada_depois_falta_id_seq TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION sobremesa_prazo_minutos() TO %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT SELECT, INSERT ON pedido_rodada_depois_pedido TO erp_loja;
    -- Para o app dizer "a sobremesa acabou" (revisão do PR 611, B1): só ler a falta e o encerramento (sem dado de pessoa).
    GRANT SELECT ON pedido_rodada_depois_falta, pedido_rodada_depois_encerrada TO erp_loja;
    GRANT EXECUTE ON FUNCTION sobremesa_prazo_minutos() TO erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT INSERT (para_depois) ON pedido_rodada TO erp_totem;
  END IF;
END $$;
