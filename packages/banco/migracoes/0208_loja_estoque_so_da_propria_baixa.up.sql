-- Segurança S4 do papel da loja pública (erp_loja), 30/12/2026, RC-01 (decisão 0059, adendo S4).
-- Condição de todos os ataques: alguém executar SQL como erp_loja (processo da loja invadido ou injeção).
--
-- O furo (provado pelo revisor e reproduzido em PostgreSQL real com o papel da loja):
--   1. A loja lia uma rodada ABERTA do balcão e gravava um estoque_movimento com a chave da baixa daquela rodada
--      ('pedido_rodada:<id>:<criada_em em microssegundos>', pedidos.ts). Com a assinatura errada, o envio verdadeiro do atendente
--      recebia "Este lançamento já foi gravado com outros dados" para sempre (o movimento não se apaga): a rodada ficava presa.
--      Com a assinatura CERTA (a conta é a da ficha técnica; dá para calcular), o envio tratava a baixa como já feita: a rodada
--      ia para a cozinha, com ticket, e o estoque NÃO baixava (o movimento plantado não tem linha nenhuma). Fere o RC-01.
--   2. A loja gravava qualquer movimento (uma entrada inventada, com linha, item e saldo que batiam entre si) e mudava o saldo
--      e o total do item direto: estoque que não existe (A5 e A6 da sondagem).
--   3. A loja reservava a rodada aberta do balcão (o atendente não conseguia mais lançar nem tirar item: "A rodada está
--      reservada") e soltava a reserva do Pix de outro cliente.
-- O que a loja faz de verdade no estoque (e só isso continua valendo):
--   - o "Pagar" do pedido online (loja-pagamento.ts): reserva a rodada ABERTA do pedido que acabou de abrir (canal delivery,
--     autor técnico da loja), na mesma transação; o item do estoque que falta nasce vazio (garantirItens);
--   - o envio do próprio pedido online "na entrega" ou com a "fatura inteira" (enviarRodadaNaTrx): UMA baixa de consumo
--     (motivo venda) com a chave da rodada daquele pedido, as linhas (saída do em uso; do guardado, a passagem automática para
--     o em uso e a saída), os itens do movimento, o saldo, o total do item e a reserva convertida nessa baixa;
--   - encerrar a cobrança sem pagamento (encerrarSemPagamento, desistirDaConferencia): solta a reserva do próprio pedido.
-- Como (no molde da 0182 e da 0120):
--   - gatilhos só para current_user = 'erp_loja' (o WHEN é avaliado na hora da gravação; o que as funções do sistema gravam
--     roda como o dono e não entra), SECURITY DEFINER com o caminho de busca fixo (só leem; ninguém executa direto);
--   - na hora (BEFORE): o formato de cada linha (movimento de consumo da venda, com a chave da rodada aberta do pedido online
--     da loja; linha, item do movimento e linha da reserva só do movimento ou da reserva gravados NESTA transação; o total do
--     item só muda pelo item do movimento desta transação; a reserva só da rodada aberta criada nesta transação; o fim da
--     reserva só do pedido online da loja);
--   - no fim da transação (gatilho de restrição adiado): o movimento terminou ligado à rodada enviada (o envio aconteceu nesta
--     transação), o pedido é online da loja (o loja_pedido nasce depois dos itens e da reserva), cada passagem automática fecha
--     em zero no lote, o saldo que a loja mexeu (e o de cada linha que ela gravou, com o item do movimento e o total do item:
--     revisão do PR 760, L3) é igual à soma das linhas daquele pedaço, a reserva só é convertida no envio
--     desta transação (com a baixa dele, ou sem baixa quando nada tem ficha) e só é solta com a cobrança encerrada.
-- "Nesta transação": a linha foi gravada pela transação atual (xmin = pg_current_xact_id()). A loja não usa SAVEPOINT nesses
-- caminhos (uma linha gravada dentro de um SAVEPOINT teria outro xmin e seria recusada: falha alta, nunca silenciosa).
-- Nada se apaga (RC-17); só funções e gatilhos novos. A volta (.down.sql) tira exatamente eles, sem tocar em dado.

-- Os gatilhos pedem trava curta nas tabelas do estoque: com a venda andando, espera no máximo 5 s (e a migração falha inteira).
SET LOCAL lock_timeout = '5s';

-- A rodada da chave da baixa ('pedido_rodada:<id>:<criada_em em microssegundos>', a mesma conta de pedidos.ts), só quando a
-- chave é exatamente a daquela rodada; nula se não for.
CREATE FUNCTION loja_rodada_da_chave(chave text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT r.id FROM pedido_rodada r
  WHERE chave ~ '^pedido_rodada:[0-9]{1,10}:[0-9]{1,20}$'
    AND r.id::bigint = split_part(chave, ':', 2)::bigint
    AND chave = 'pedido_rodada:' || r.id || ':' || (extract(epoch FROM r.criada_em) * 1000000)::bigint::text
$$;
REVOKE ALL ON FUNCTION loja_rodada_da_chave(text) FROM PUBLIC;

-- O pedido é online da própria loja: canal delivery, aberto pelo autor técnico da loja e, com o loja_pedido já gravado, ponto
-- de venda online (como a 0182; um loja_pedido inserido num pedido de balcão ou num delivery da equipe não vale).
CREATE FUNCTION loja_pedido_e_da_loja(pid integer, com_loja_pedido boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pedido p
    WHERE p.id = pid AND p.canal = 'delivery' AND p.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
      AND (NOT com_loja_pedido OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda = 'online')))
$$;
REVOKE ALL ON FUNCTION loja_pedido_e_da_loja(integer, boolean) FROM PUBLIC;

-- O movimento é a baixa que a loja gravou NESTA transação para a rodada de um pedido online dela.
CREATE FUNCTION loja_baixa_desta_transacao(mid bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM estoque_movimento m JOIN pedido_rodada r ON r.id = loja_rodada_da_chave(m.chave)
    WHERE m.id = mid AND m.xmin = pg_current_xact_id()::xid AND m.tipo = 'consumo' AND m.motivo = 'venda'
      AND m.origem_tipo = 'pedido' AND m.origem_id = r.pedido_id::text
      AND m.autor_id IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
      AND loja_pedido_e_da_loja(r.pedido_id, false))
$$;
REVOKE ALL ON FUNCTION loja_baixa_desta_transacao(bigint) FROM PUBLIC;

-- 1. Na hora.
CREATE FUNCTION loja_estoque_na_hora() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
REVOKE ALL ON FUNCTION loja_estoque_na_hora() FROM PUBLIC;

-- 2. No fim da transação (só lê; nenhuma trava).
CREATE FUNCTION loja_estoque_no_fim() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
REVOKE ALL ON FUNCTION loja_estoque_no_fim() FROM PUBLIC;

-- Os gatilhos (um nome só, o mesmo em cada tabela).
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_movimento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_movimento_linha
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_movimento_item
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT OR UPDATE ON estoque_item
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_reserva
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_reserva_linha
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();
CREATE TRIGGER loja_estoque_na_hora BEFORE INSERT ON estoque_reserva_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_na_hora();

CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT ON estoque_movimento DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT ON estoque_movimento_linha DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT OR UPDATE ON estoque_saldo DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT ON estoque_reserva DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
CREATE CONSTRAINT TRIGGER loja_estoque_no_fim AFTER INSERT ON estoque_reserva_fim DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_estoque_no_fim();
