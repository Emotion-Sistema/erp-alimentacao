-- Volta da 0244 (Segurança S11d): devolve exatamente as regras do estoque do worker (0242) e da loja (0208), com as somas do
-- histórico, e o worker_desta_transacao da 0242; tira as anotações, sem tocar em dado (as anotações são só da transação).
SET LOCAL lock_timeout = '5s';

CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT OR UPDATE ON estoque_saldo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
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
      ok := coalesce((SELECT s.quantidade FROM estoque_saldo s
                      WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado), 0)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado)
        AND EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = NEW.movimento_id AND mi.item_id = NEW.item_id
                      AND mi.quantidade = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                           WHERE l.movimento_id = NEW.movimento_id AND l.item_id = NEW.item_id))
        AND (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.item_id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.item_id);
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só grava a linha da baixa junto com o saldo, o item do movimento e o total do item.'
          USING ERRCODE = 'insufficient_privilege';
      END IF;
    WHEN 'estoque_saldo' THEN
      -- O pedaço do saldo que a loja mexeu é a soma das linhas dele (o saldo só anda com as linhas da baixa).
      ok := (SELECT s.quantidade FROM estoque_saldo s
             WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado);
      IF NOT ok THEN
        RAISE EXCEPTION 'A loja pública só muda o saldo pelas linhas da baixa do próprio pedido online.' USING ERRCODE = 'insufficient_privilege';
      END IF;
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
          AND EXISTS (SELECT 1 FROM estoque_movimento_item mi
                      WHERE mi.item_id = NEW.id AND mi.xmin = pg_current_xact_id()::xid AND loja_baixa_desta_transacao(mi.movimento_id)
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

CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER INSERT OR UPDATE ON estoque_saldo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_no_fim();
CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER UPDATE ON estoque_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_estoque_no_fim();
CREATE OR REPLACE FUNCTION worker_estoque_no_fim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'estoque_saldo' THEN
      ok := (SELECT s.quantidade FROM estoque_saldo s
             WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado)
        AND (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.item_id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.item_id);
    WHEN 'estoque_movimento_linha' THEN
      ok := coalesce((SELECT s.quantidade FROM estoque_saldo s
                      WHERE s.lote_id = NEW.lote_id AND s.area = NEW.area AND s.local = NEW.local AND s.bloqueado = NEW.bloqueado), 0)
            = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
               WHERE l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.local = NEW.local AND l.bloqueado = NEW.bloqueado)
        AND EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = NEW.movimento_id AND mi.item_id = NEW.item_id
                      AND mi.quantidade = (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                           WHERE l.movimento_id = NEW.movimento_id AND l.item_id = NEW.item_id))
        AND (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.item_id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.item_id)
        AND (NOT NEW.automatica OR (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                                    WHERE l.movimento_id = NEW.movimento_id AND l.lote_id = NEW.lote_id AND l.area = NEW.area AND l.automatica) = 0);
    WHEN 'estoque_item' THEN
      ok := (SELECT e.quantidade FROM estoque_item e WHERE e.id = NEW.id)
            = (SELECT coalesce(sum(s.quantidade), 0) FROM estoque_saldo s WHERE s.item_id = NEW.id);
    ELSE
      RAISE EXCEPTION 'worker_estoque_no_fim: tabela inesperada %', TG_TABLE_NAME;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'O worker só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos (% recusado).', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NULL;
END $$;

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
        AND EXISTS (SELECT 1 FROM estoque_movimento_item mi
                    WHERE mi.item_id = NEW.id AND worker_desta_transacao(mi.xmin) AND worker_baixa_desta_transacao(mi.movimento_id)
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

DROP TRIGGER estoque_movimento_item_diferenca_da_loja ON estoque_movimento_item;
DROP TRIGGER estoque_item_diferenca_da_loja ON estoque_item;
DROP TRIGGER estoque_movimento_linha_diferenca_da_loja ON estoque_movimento_linha;
DROP TRIGGER estoque_saldo_diferenca_da_loja ON estoque_saldo;
DROP TRIGGER estoque_movimento_item_diferenca_do_worker ON estoque_movimento_item;
DROP TRIGGER estoque_item_diferenca_do_worker ON estoque_item;
DROP TRIGGER estoque_movimento_linha_diferenca_do_worker ON estoque_movimento_linha;
DROP TRIGGER estoque_saldo_diferenca_do_worker ON estoque_saldo;
DROP TRIGGER estoque_diferenca_fecha ON estoque_diferenca;
DROP FUNCTION estoque_diferenca_fecha();
DROP FUNCTION estoque_diferenca_anotar();
DROP FUNCTION estoque_diferenca_somar(text, text, integer, integer, text, text, boolean, bigint, numeric, numeric);
DROP TABLE estoque_diferenca;

CREATE OR REPLACE FUNCTION worker_desta_transacao(p_xmin xid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT pg_xact_status((((pg_current_xact_id()::text::bigint >> 32) << 32) | p_xmin::text::bigint)::text::xid8) = 'in progress'
$$;
DROP FUNCTION worker_xid8_do_xmin(xid, xid8);
