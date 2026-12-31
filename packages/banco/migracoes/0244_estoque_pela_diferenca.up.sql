-- Segurança S11d, 31/12/2026 (decisão 0011, adendo S11d; revisão do PR 812, 3ª rodada). Desempenho e dois furos das regras do
-- estoque do worker (0242) e da loja (0208).
--
-- M1, o desempenho: no fim da transação as regras somavam TODAS as linhas do pedaço do saldo e TODOS os saldos do item (e, na
-- hora, procuravam o item do movimento em todo o histórico do item). O custo crescia com o histórico de cada ingrediente: no
-- cenário do revisor (40 ingredientes com 30 mil movimentos cada), a baixa do worker levava segundos. Agora as duas regras
-- conferem só a DIFERENÇA desta transação: cada mudança de saldo, linha, item do movimento e total do item que o worker ou a
-- loja grava fica anotada (estoque_diferenca, pela chave da transação), e no fim:
--   - o saldo de cada pedaço mudou exatamente a soma das linhas desta transação nele;
--   - o total de cada item mudou exatamente a soma das mudanças dos saldos dele;
--   - cada item do movimento é a soma das linhas dele no movimento (L1: antes, o movimento e o item com -10, sem linha e sem
--     mudar o total, passavam).
-- As anotações são gravadas por gatilhos SECURITY DEFINER (nenhum papel grava na tabela direto) e apagadas no fim de cada
-- transação; o custo não depende do histórico.
-- L2: worker_desta_transacao montava o xid8 do xmin com a volta (epoch) atual; logo depois de uma volta do contador, um xmin
-- da volta anterior dava um número maior que o atual. Agora tira uma volta (2^32) quando passa do atual além do que um ponto de
-- volta da própria transação explica (worker_xid8_do_xmin, testável sozinho).
-- Nada se apaga (RC-17); a volta devolve exatamente as funções e os gatilhos de antes.

SET LOCAL lock_timeout = '5s';

-- L2. O xid8 de um xmin (xid de 32 bits) perto do xid8 atual: a diferença entre os dois, nos 32 bits, lida como um número com
-- sinal (de -2^31 a 2^31). Assim, logo depois de uma volta do contador, o xmin grande da volta anterior fica na volta anterior
-- (tira uma volta, 2^32, em vez de dar um número maior que o atual); e o xid de um ponto de volta (SAVEPOINT), que é um pouco
-- maior que o da transação, fica na mesma volta. Antes da primeira volta, um número negativo não é de transação nenhuma.
CREATE FUNCTION worker_xid8_do_xmin(p_xmin xid, p_atual xid8) RETURNS xid8
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN r >= 0 THEN r::text::xid8 END
  FROM (SELECT a + CASE WHEN d >= 2147483648 THEN d - 4294967296 WHEN d < -2147483648 THEN d + 4294967296 ELSE d END AS r
        FROM (SELECT p_atual::text::bigint AS a, p_xmin::text::bigint - (p_atual::text::bigint & 4294967295) AS d) x) y
$$;
REVOKE ALL ON FUNCTION worker_xid8_do_xmin(xid, xid8) FROM PUBLIC;
CREATE OR REPLACE FUNCTION worker_desta_transacao(p_xmin xid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(pg_xact_status(worker_xid8_do_xmin(p_xmin, pg_current_xact_id())) = 'in progress', false)
$$;

-- M1. As anotações da transação: quanto cada pedaço de saldo e cada item mudaram, menos o que as linhas explicam; e os itens
-- do movimento desta transação (para achar sem procurar no histórico). Só os gatilhos gravam; cada transação apaga as suas.
CREATE TABLE estoque_diferenca (
  xid          xid8 NOT NULL DEFAULT pg_current_xact_id(),
  papel        text NOT NULL CHECK (papel IN ('erp_worker', 'erp_loja')),
  tipo         text NOT NULL CHECK (tipo IN ('saldo', 'item', 'item_do_movimento')),
  item_id      integer NOT NULL,
  lote_id      integer,
  area         text,
  local        text,
  bloqueado    boolean,
  movimento_id bigint,
  diferenca    numeric NOT NULL DEFAULT 0,
  -- A soma das linhas desta transação no pedaço do saldo, ou no item (para dizer, na recusa da loja, se foi a linha ou o saldo).
  das_linhas   numeric NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX estoque_diferenca_chave ON estoque_diferenca (xid, papel, tipo, item_id, lote_id, area, local, bloqueado, movimento_id) NULLS NOT DISTINCT;
REVOKE ALL ON estoque_diferenca FROM PUBLIC;

CREATE FUNCTION estoque_diferenca_somar(p_papel text, p_tipo text, p_item integer, p_lote integer, p_area text, p_local text,
  p_bloqueado boolean, p_movimento bigint, p_diferenca numeric, p_das_linhas numeric) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO estoque_diferenca (papel, tipo, item_id, lote_id, area, local, bloqueado, movimento_id, diferenca, das_linhas)
  VALUES (p_papel, p_tipo, p_item, p_lote, p_area, p_local, p_bloqueado, p_movimento, p_diferenca, p_das_linhas)
  ON CONFLICT (xid, papel, tipo, item_id, lote_id, area, local, bloqueado, movimento_id)
  DO UPDATE SET diferenca = estoque_diferenca.diferenca + EXCLUDED.diferenca, das_linhas = estoque_diferenca.das_linhas + EXCLUDED.das_linhas
$$;
REVOKE ALL ON FUNCTION estoque_diferenca_somar(text, text, integer, integer, text, text, boolean, bigint, numeric, numeric) FROM PUBLIC;

-- Anota cada mudança (o papel vem do gatilho: um para o worker, um para a loja).
CREATE FUNCTION estoque_diferenca_anotar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  papel text := TG_ARGV[0];
  dq numeric;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_saldo' THEN
      IF TG_OP = 'UPDATE' AND (NEW.lote_id, NEW.area, NEW.local, NEW.bloqueado, NEW.item_id) IS DISTINCT FROM
                              (OLD.lote_id, OLD.area, OLD.local, OLD.bloqueado, OLD.item_id) THEN
        RAISE EXCEPTION 'O pedaço do saldo não muda de lote, área, local, bloqueio nem item.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      dq := NEW.quantidade - CASE WHEN TG_OP = 'UPDATE' THEN OLD.quantidade ELSE 0 END;
      PERFORM estoque_diferenca_somar(papel, 'saldo', NEW.item_id, NEW.lote_id, NEW.area, NEW.local, NEW.bloqueado, NULL, dq, 0);
      PERFORM estoque_diferenca_somar(papel, 'item', NEW.item_id, NULL, NULL, NULL, NULL, NULL, -dq, 0);
    WHEN 'estoque_movimento_linha' THEN
      PERFORM estoque_diferenca_somar(papel, 'saldo', NEW.item_id, NEW.lote_id, NEW.area, NEW.local, NEW.bloqueado, NULL, -NEW.quantidade, NEW.quantidade);
      PERFORM estoque_diferenca_somar(papel, 'item', NEW.item_id, NULL, NULL, NULL, NULL, NULL, 0, NEW.quantidade);
    WHEN 'estoque_item' THEN
      dq := NEW.quantidade - CASE WHEN TG_OP = 'UPDATE' THEN OLD.quantidade ELSE 0 END;
      PERFORM estoque_diferenca_somar(papel, 'item', NEW.id, NULL, NULL, NULL, NULL, NULL, dq, 0);
    WHEN 'estoque_movimento_item' THEN
      PERFORM estoque_diferenca_somar(papel, 'item_do_movimento', NEW.item_id, NULL, NULL, NULL, NULL, NEW.movimento_id, 0, 0);
    ELSE
      RAISE EXCEPTION 'estoque_diferenca_anotar: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION estoque_diferenca_anotar() FROM PUBLIC;

-- No fim da transação: cada anotação fecha em zero (e o item do movimento é a soma das linhas dele); depois sai.
CREATE FUNCTION estoque_diferenca_fecha() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d estoque_diferenca;
  ok boolean;
BEGIN
  SELECT * INTO d FROM estoque_diferenca x
  WHERE x.xid = NEW.xid AND x.papel = NEW.papel AND x.tipo = NEW.tipo AND x.item_id = NEW.item_id
    AND x.lote_id IS NOT DISTINCT FROM NEW.lote_id AND x.area IS NOT DISTINCT FROM NEW.area AND x.local IS NOT DISTINCT FROM NEW.local
    AND x.bloqueado IS NOT DISTINCT FROM NEW.bloqueado AND x.movimento_id IS NOT DISTINCT FROM NEW.movimento_id;
  IF NOT FOUND THEN
    RETURN NULL; -- já conferida (outro evento da mesma linha).
  END IF;
  IF d.tipo = 'item_do_movimento' AND d.papel = 'erp_loja' THEN
    -- Na loja, o item do movimento sem linha já é recusado pela conferência da ficha (0213, "baixa"); a anotação serve só para
    -- achar o item do movimento desta transação.
    ok := true;
  ELSIF d.tipo = 'item_do_movimento' THEN
    ok := (SELECT mi.quantidade FROM estoque_movimento_item mi WHERE mi.movimento_id = d.movimento_id AND mi.item_id = d.item_id)
          = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l WHERE l.movimento_id = d.movimento_id AND l.item_id = d.item_id);
  ELSIF d.tipo = 'item' AND d.papel = 'erp_loja' AND d.das_linhas = 0
        AND NOT EXISTS (SELECT 1 FROM estoque_diferenca x WHERE x.xid = d.xid AND x.papel = d.papel AND x.tipo = 'saldo' AND x.item_id = d.item_id) THEN
    -- Na loja, o total do item sem linha nem saldo mexido nesta transação é recusado pela conferência da ficha (0213); como na
    -- 0208, a conta do total com os saldos vale quando a loja mexe nas linhas ou no saldo do item.
    ok := true;
  ELSE
    ok := d.diferenca = 0;
  END IF;
  IF NOT ok THEN
    IF d.papel = 'erp_loja' THEN
      -- O saldo mexido sem linha nesta transação; com linha, a linha é que não anda junto com o saldo.
      IF d.tipo = 'saldo' AND d.das_linhas = 0 THEN
        RAISE EXCEPTION 'A loja pública só muda o saldo pelas linhas da baixa do próprio pedido online.' USING ERRCODE = 'insufficient_privilege';
      END IF;
      RAISE EXCEPTION 'A loja pública só grava a linha da baixa junto com o saldo, o item do movimento e o total do item.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RAISE EXCEPTION 'O worker só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos (% recusado).',
      CASE d.tipo WHEN 'saldo' THEN 'estoque_saldo' WHEN 'item' THEN 'estoque_item' ELSE 'estoque_movimento_item' END
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM estoque_diferenca x
  WHERE x.xid = d.xid AND x.papel = d.papel AND x.tipo = d.tipo AND x.item_id = d.item_id
    AND x.lote_id IS NOT DISTINCT FROM d.lote_id AND x.area IS NOT DISTINCT FROM d.area AND x.local IS NOT DISTINCT FROM d.local
    AND x.bloqueado IS NOT DISTINCT FROM d.bloqueado AND x.movimento_id IS NOT DISTINCT FROM d.movimento_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION estoque_diferenca_fecha() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER estoque_diferenca_fecha AFTER INSERT OR UPDATE ON estoque_diferenca DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION estoque_diferenca_fecha();

-- Os gatilhos das anotações, um para cada papel.
CREATE TRIGGER estoque_saldo_diferenca_do_worker AFTER INSERT OR UPDATE ON estoque_saldo
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION estoque_diferenca_anotar('erp_worker');
CREATE TRIGGER estoque_movimento_linha_diferenca_do_worker AFTER INSERT ON estoque_movimento_linha
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION estoque_diferenca_anotar('erp_worker');
CREATE TRIGGER estoque_item_diferenca_do_worker AFTER INSERT OR UPDATE ON estoque_item
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION estoque_diferenca_anotar('erp_worker');
CREATE TRIGGER estoque_movimento_item_diferenca_do_worker AFTER INSERT ON estoque_movimento_item
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION estoque_diferenca_anotar('erp_worker');
CREATE TRIGGER estoque_saldo_diferenca_da_loja AFTER INSERT OR UPDATE ON estoque_saldo
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION estoque_diferenca_anotar('erp_loja');
CREATE TRIGGER estoque_movimento_linha_diferenca_da_loja AFTER INSERT ON estoque_movimento_linha
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION estoque_diferenca_anotar('erp_loja');
CREATE TRIGGER estoque_item_diferenca_da_loja AFTER INSERT OR UPDATE ON estoque_item
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION estoque_diferenca_anotar('erp_loja');
CREATE TRIGGER estoque_movimento_item_diferenca_da_loja AFTER INSERT ON estoque_movimento_item
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION estoque_diferenca_anotar('erp_loja');

-- As regras de antes, sem as somas do histórico (o resto, igual): a do worker (0242) e a da loja (0208). O fim do saldo e do
-- item do worker saiu (a diferença confere); o da loja no saldo também.
CREATE OR REPLACE FUNCTION worker_estoque_na_hora() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_movimento_linha' THEN
      -- Só a saída do em uso e a passagem automática do guardado para o em uso (que fecha em zero, no fim); nunca lote bloqueado.
      ok := worker_baixa_desta_transacao(NEW.movimento_id) AND NOT NEW.bloqueado
        AND ((NOT NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'guardado' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade > 0))
        AND EXISTS (SELECT 1 FROM estoque_lote l WHERE l.id = NEW.lote_id AND l.item_id = NEW.item_id);
    WHEN 'estoque_movimento_item' THEN
      ok := worker_baixa_desta_transacao(NEW.movimento_id) AND NEW.quantidade <= 0 AND NEW.valor_centavos <= 0 AND NEW.valor_informado IS NULL;
    WHEN 'estoque_item' THEN
      -- O item que falta nasce vazio. Mudar: só o total, pelo item do movimento da baixa desta transação (o antes mais a diferença
      -- dá o depois gravado nele).
      IF TG_OP = 'INSERT' THEN
        ok := NEW.quantidade = 0 AND NEW.valor_centavos = 0 AND NEW.ultimo_custo_centavos IS NULL AND NEW.ultimo_custo_quantidade IS NULL;
        IF NOT ok THEN
          RAISE EXCEPTION 'O worker só mexe no estoque pela baixa do pedido desta transação (% recusado).', TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
      END IF;
      ok := NEW.ingrediente_id IS NOT DISTINCT FROM OLD.ingrediente_id AND NEW.preparo_id IS NOT DISTINCT FROM OLD.preparo_id
        AND NEW.area_preparo IS NOT DISTINCT FROM OLD.area_preparo AND NEW.criado_em = OLD.criado_em
        AND NEW.ultimo_custo_centavos IS NOT DISTINCT FROM OLD.ultimo_custo_centavos
        AND NEW.ultimo_custo_quantidade IS NOT DISTINCT FROM OLD.ultimo_custo_quantidade
        -- O item do movimento desta transação pela anotação dele (0244): sem procurar no histórico do item.
        AND EXISTS (SELECT 1 FROM estoque_diferenca d JOIN estoque_movimento_item mi ON mi.movimento_id = d.movimento_id AND mi.item_id = NEW.id
                    WHERE d.xid = pg_current_xact_id() AND d.papel = 'erp_worker' AND d.tipo = 'item_do_movimento' AND d.item_id = NEW.id
                      AND worker_baixa_desta_transacao(mi.movimento_id)
                      AND OLD.quantidade + mi.quantidade = NEW.quantidade AND mi.quantidade_depois = NEW.quantidade
                      AND OLD.valor_centavos + mi.valor_centavos = NEW.valor_centavos AND mi.valor_depois = NEW.valor_centavos);
    ELSE
      RAISE EXCEPTION 'worker_estoque_na_hora: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O worker só mexe no estoque pela baixa do pedido desta transação (% recusado).', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION worker_estoque_no_fim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_movimento_linha' THEN
      -- O item do movimento é a soma das linhas do item no movimento, e a passagem automática fecha em zero no lote e na área (só
      -- as linhas deste movimento). O saldo e o total do item andam pela diferença desta transação (estoque_diferenca, 0244).
      ok := EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = NEW.movimento_id AND mi.item_id = NEW.item_id
                      AND mi.quantidade = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                           WHERE l.movimento_id = NEW.movimento_id AND l.item_id = NEW.item_id))
        AND (NOT NEW.automatica OR (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                    WHERE l.movimento_id = NEW.movimento_id AND l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.automatica) = 0);
    ELSE
      RAISE EXCEPTION 'worker_estoque_no_fim: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O worker só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos (% recusado).', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER worker_estoque_no_fim ON estoque_saldo;
DROP TRIGGER worker_estoque_no_fim ON estoque_item;

CREATE OR REPLACE FUNCTION loja_estoque_na_hora() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  autor integer := (SELECT t.id FROM loja_autor_tecnico() t);
  rid integer;
  ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_movimento' THEN
      -- Só a baixa de consumo da venda, com a chave da rodada AINDA ABERTA de um pedido online da loja, e nada mais preenchido.
      rid := loja_rodada_da_chave(NEW.chave);
      ok := NEW.tipo = 'consumo' AND NEW.motivo IS NOT DISTINCT FROM 'venda' AND NEW.origem_tipo IS NOT DISTINCT FROM 'pedido'
        AND NEW.assinatura IS NOT NULL AND NEW.autor_id IS NOT DISTINCT FROM autor
        AND NEW.observacao IS NULL AND NEW.recebido_por IS NULL AND NEW.estorno_de IS NULL AND NEW.corrige_custo_de IS NULL
        AND NEW.fornecedor_id IS NULL AND NEW.nota_numero IS NULL AND NEW.nota_data IS NULL AND NEW.ficha_versao_id IS NULL
        AND NEW.previsto IS NULL AND NEW.contagem_id IS NULL
        AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = rid AND r.estado = 'aberta' AND NEW.origem_id = r.pedido_id::text
                      AND loja_pedido_e_da_loja(r.pedido_id, false));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava no estoque a baixa do envio do próprio pedido online, com a chave da rodada dele.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_movimento_linha' THEN
      -- Da baixa desta transação; nunca de lote bloqueado nem de outro item; só a saída do em uso e a passagem automática do
      -- guardado para o em uso (que fecha em zero no lote, no fim da transação).
      ok := loja_baixa_desta_transacao(NEW.movimento_id) AND NOT NEW.bloqueado
        AND ((NOT NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'guardado' AND NEW.quantidade < 0)
             OR (NEW.automatica AND NEW.local = 'em_uso' AND NEW.quantidade > 0))
        AND EXISTS (SELECT 1 FROM estoque_lote l WHERE l.id = NEW.lote_id AND l.item_id = NEW.item_id);
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava a linha de saída da baixa do próprio pedido online, na mesma transação.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_movimento_item' THEN
      -- Da baixa desta transação: só sai (quantidade e valor nunca sobem), sem valor informado nem custo estimado.
      ok := loja_baixa_desta_transacao(NEW.movimento_id) AND NEW.quantidade <= 0 AND NEW.valor_centavos <= 0
        AND NEW.valor_informado IS NULL AND NOT NEW.custo_estimado;
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava o item da baixa do próprio pedido online, na mesma transação.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_item' THEN
      -- O item que falta nasce vazio (o INSERT por coluna já não deixa escolher a quantidade nem o valor). Mudar: só o total,
      -- pelo item do movimento da baixa desta transação (o antes mais a diferença dá o depois gravado nele).
      IF TG_OP = 'UPDATE' THEN
        ok := NEW.ingrediente_id IS NOT DISTINCT FROM OLD.ingrediente_id AND NEW.preparo_id IS NOT DISTINCT FROM OLD.preparo_id
          AND NEW.area_preparo IS NOT DISTINCT FROM OLD.area_preparo AND NEW.criado_em = OLD.criado_em
          AND NEW.ultimo_custo_centavos IS NOT DISTINCT FROM OLD.ultimo_custo_centavos
          AND NEW.ultimo_custo_quantidade IS NOT DISTINCT FROM OLD.ultimo_custo_quantidade
          -- O item do movimento desta transação pela anotação dele (0244): sem procurar no histórico do item.
          AND EXISTS (SELECT 1 FROM estoque_diferenca d JOIN estoque_movimento_item mi ON mi.movimento_id = d.movimento_id AND mi.item_id = NEW.id
                      WHERE d.xid = pg_current_xact_id() AND d.papel = 'erp_loja' AND d.tipo = 'item_do_movimento' AND d.item_id = NEW.id
                        AND loja_baixa_desta_transacao(mi.movimento_id)
                        AND OLD.quantidade + mi.quantidade = NEW.quantidade AND mi.quantidade_depois = NEW.quantidade
                        AND OLD.valor_centavos + mi.valor_centavos = NEW.valor_centavos AND mi.valor_depois = NEW.valor_centavos);
      ELSE
        ok := NEW.quantidade = 0 AND NEW.valor_centavos = 0 AND NEW.ultimo_custo_centavos IS NULL AND NEW.ultimo_custo_quantidade IS NULL;
      END IF;
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só muda o total do item pela baixa do próprio pedido online, na mesma transação.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_reserva' THEN
      -- Só a rodada ABERTA criada nesta transação (o "Pagar"), de um pedido online da loja, pelo autor técnico.
      ok := NEW.por IS NOT DISTINCT FROM autor
        AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = NEW.rodada_id AND r.estado = 'aberta' AND r.xmin = pg_current_xact_id()::xid
                      AND loja_pedido_e_da_loja(r.pedido_id, false));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só reserva a rodada do pedido online que ela abre agora.' USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_reserva_linha' THEN
      ok := EXISTS (SELECT 1 FROM estoque_reserva x WHERE x.id = NEW.reserva_id AND x.xmin = pg_current_xact_id()::xid AND x.por IS NOT DISTINCT FROM autor);
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava a linha da reserva que ela faz agora.' USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_reserva_fim' THEN
      -- Só a reserva de um pedido online da loja, pelo autor técnico: solta (a cobrança encerrada, conferida no fim) ou
      -- convertida na baixa desta transação da MESMA rodada.
      ok := NEW.por IS NOT DISTINCT FROM autor
        AND EXISTS (SELECT 1 FROM estoque_reserva x JOIN pedido_rodada r ON r.id = x.rodada_id
                    WHERE x.id = NEW.reserva_id AND loja_pedido_e_da_loja(r.pedido_id, true)
                      AND (NEW.situacao = 'solta' AND NEW.movimento_id IS NULL
                           OR NEW.situacao = 'convertida'
                              AND (NEW.movimento_id IS NULL
                                   OR loja_baixa_desta_transacao(NEW.movimento_id)
                                      AND loja_rodada_da_chave((SELECT m.chave FROM estoque_movimento m WHERE m.id = NEW.movimento_id)) = r.id)));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só solta ou converte a reserva do próprio pedido online.' USING ERRCODE = 'insufficient_privilege';
      END IF;
    ELSE
      RAISE EXCEPTION 'loja_estoque_na_hora: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION loja_estoque_no_fim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_movimento' THEN
      -- A baixa terminou ligada à rodada da chave, enviada (nesta transação: ela estava aberta na gravação do movimento), e o
      -- pedido é online da loja com o loja_pedido.
      ok := EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = loja_rodada_da_chave(NEW.chave) AND r.estado = 'enviada'
                      AND r.movimento_id = NEW.id AND loja_pedido_e_da_loja(r.pedido_id, true));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava a baixa junto com o envio do próprio pedido online, na mesma transação.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_movimento_linha' THEN
      -- A passagem automática do guardado para o em uso fecha em zero no lote e na área (nada aparece do nada).
      IF NEW.automatica THEN
        ok := (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.movimento_id = NEW.movimento_id AND l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.automatica) = 0;
        IF NOT ok THEN
          RAISE EXCEPTION 'A loja pública só passa do guardado para o em uso o que sai na mesma baixa.' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
      -- Revisão do PR 760 (L3): toda linha anda junto com o resto. Uma linha a mais (ex.: -7 g de carne) sem mexer no saldo
      -- passava, porque o saldo só era conferido quando a loja o mudava. Agora, para CADA linha gravada pela loja: o pedaço do
      -- saldo dela é a soma das linhas dele; o item do movimento existe e é a soma das linhas do item no movimento; e o total do
      -- item é a soma dos saldos dele.
      -- O item do movimento existe e é a soma das linhas do item no movimento (só as linhas deste movimento). O pedaço do saldo e o
      -- total do item andam pela diferença desta transação (estoque_diferenca, 0244), sem somar o histórico.
      ok := EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = NEW.movimento_id AND mi.item_id = NEW.item_id
                      AND mi.quantidade = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                           WHERE l.movimento_id = NEW.movimento_id AND l.item_id = NEW.item_id));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava a linha da baixa junto com o saldo, o item do movimento e o total do item.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_saldo' THEN
      -- Desde a 0244 o saldo é conferido pela diferença desta transação (estoque_diferenca); este gatilho saiu do saldo.
      NULL;
    WHEN 'estoque_reserva' THEN
      ok := EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.id = NEW.rodada_id AND loja_pedido_e_da_loja(r.pedido_id, true));
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só reserva a rodada do pedido online que ela abre agora.' USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_reserva_fim' THEN
      -- Convertida: no envio desta transação (a rodada da reserva mudou agora para enviada, com a baixa do fim ou sem baixa
      -- nenhuma, quando nada da rodada tem ficha que baixe).
      IF NEW.situacao = 'convertida' THEN
        ok := EXISTS (SELECT 1 FROM estoque_reserva x JOIN pedido_rodada r ON r.id = x.rodada_id
                      WHERE x.id = NEW.reserva_id AND r.estado = 'enviada' AND r.xmin = pg_current_xact_id()::xid
                        AND r.movimento_id IS NOT DISTINCT FROM NEW.movimento_id);
        IF NOT ok THEN
          RAISE EXCEPTION 'A loja pública só converte a reserva no envio do próprio pedido online, na mesma transação.'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
      -- Solta só com a cobrança do pedido encerrada (nenhuma "criando" nem "aguardando"): a reserva do Pix que ainda espera o
      -- pagamento de outro cliente não é solta.
      IF NEW.situacao = 'solta' THEN
        ok := NOT EXISTS (SELECT 1 FROM estoque_reserva x JOIN pedido_rodada r ON r.id = x.rodada_id
                            JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
                          WHERE x.id = NEW.reserva_id AND lp.estado IN ('criando', 'aguardando'));
        IF NOT ok THEN
          RAISE EXCEPTION 'A loja pública só solta a reserva com a cobrança do pedido encerrada.' USING ERRCODE = 'insufficient_privilege';
        END IF;
      END IF;
    ELSE
      RAISE EXCEPTION 'loja_estoque_no_fim: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  RETURN NULL;
END $$;
DROP TRIGGER loja_estoque_no_fim ON estoque_saldo;
