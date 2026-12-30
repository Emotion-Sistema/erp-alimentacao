-- Segurança S7b do papel da loja pública (erp_loja), 30/12/2026, RC-09 (decisão 0059, adendo S7b; limite L4 da S4).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): entre os papéis públicos, só a loja grava a reposição
-- (`estoque_reposicao_estado` e `estoque_reposicao_evento`, na baixa do pedido online; o totem não tem a permissão; a gestão e o
-- worker gravam pelo código, em outro papel), e nada passava por gatilho, só pelo check da soma. A loja gravou um estado
-- 'esgotado' falso numa área e um evento falso; com os números coerentes, mudaria a situação de qualquer item. Assim ela apagava
-- um aviso de repor (o item acabava sem ninguém saber) ou inventava um de esgotado.
-- A correção: o banco refaz a conta que a avaliação do código faz (avaliarReposicao em estoque-reposicao-estado.ts, a mesma
-- conferência de conferirReposicao) e só aceita da loja:
--   - a reposição da baixa da loja DESTA transação (0208, loja_baixa_desta_transacao) e de um item e área que essa baixa tocou;
--   - o estado igual à conta: o saldo livre em uso e guardado (sem bloqueado e sem vencido no dia da loja), o total, a situação
--     pelas linhas do item, "usando o guardado" (liga quando a baixa trouxe do guardado, desliga quando há em uso livre) e
--     "abastecer"; o dia é o de hoje na loja;
--   - um evento para cada mudança (a situação, o "usando o guardado" e o "abastecer"), gravado antes do estado, do estado de
--     antes para o da conta, com o total e o em uso de agora, um só por tipo; com o aviso quando o código avisa (a situação que
--     piora, o "usando o guardado" ligado com o aviso ligado na linha, o "abastecer" ligado), do tipo certo, gravado agora, e sem
--     aviso nos outros casos;
--   - no fim da transação: todo item e área que a baixa da loja tocou foi avaliado (o estado gravado nesta transação), menos o
--     que o código pula (sem linha, fora da área do item e sem estado ainda).
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'.
-- ATENÇÃO: esta conta é a MESMA do código (avaliarReposicao); mudar uma pede mudar a outra numa migração nova.
-- Nada se apaga (RC-17); a volta tira exatamente as funções e os gatilhos.

SET LOCAL lock_timeout = '5s';

-- O que a avaliação do código acha agora para o item e a área: o saldo livre, a situação pelas linhas, o "usando o guardado"
-- (com o de antes) e o "abastecer".
CREATE FUNCTION loja_reposicao_da_conta(p_item integer, p_area text, p_mov bigint, p_usando_antes boolean)
RETURNS TABLE (em_uso numeric, guardado numeric, quantidade numeric, situacao text, usando boolean, abastecer boolean, dia date,
               aviso_guardado text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ln record;
  usou boolean;
BEGIN
  dia := hoje_na_loja();
  SELECT coalesce(sum(s.quantidade) FILTER (WHERE s.local = 'em_uso'), 0), coalesce(sum(s.quantidade) FILTER (WHERE s.local = 'guardado'), 0)
    INTO em_uso, guardado
  FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
  WHERE s.item_id = p_item AND s.area = p_area AND s.local IN ('em_uso', 'guardado') AND s.quantidade > 0 AND NOT s.bloqueado
    AND coalesce(l.validade >= dia, true);
  quantidade := em_uso + guardado;
  SELECT x.saudavel, x.emergencia, x.abastecimento, x.aviso_guardado INTO ln FROM estoque_linha x WHERE x.item_id = p_item AND x.area = p_area;
  situacao := CASE
    WHEN quantidade <= 0 THEN 'esgotado'
    WHEN ln.emergencia IS NOT NULL AND quantidade < ln.emergencia THEN 'emergencia'
    WHEN ln.saudavel IS NOT NULL AND quantidade < ln.saudavel THEN 'repor'
    ELSE 'saudavel' END;
  -- A baixa trouxe do guardado (a passagem automática que sai do guardado): liga; senão, há em uso livre: desliga; senão, fica.
  usou := EXISTS (SELECT 1 FROM estoque_movimento_linha m WHERE m.movimento_id = p_mov AND m.item_id = p_item AND m.area = p_area
                    AND m.automatica AND m.local = 'guardado' AND m.quantidade < 0);
  usando := CASE WHEN usou THEN true WHEN em_uso > 0 THEN false ELSE coalesce(p_usando_antes, false) END;
  abastecer := ((ln.abastecimento IS NOT NULL AND em_uso < ln.abastecimento) OR usando) AND guardado > 0;
  aviso_guardado := coalesce(ln.aviso_guardado, 'urgente');
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION loja_reposicao_da_conta(integer, text, bigint, boolean) FROM PUBLIC;

-- A gravidade da situação (gravidade() do código): a que piora avisa.
CREATE FUNCTION loja_reposicao_gravidade(p_situacao text) RETURNS integer LANGUAGE sql IMMUTABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_situacao WHEN 'saudavel' THEN 0 WHEN 'repor' THEN 1 WHEN 'emergencia' THEN 2 WHEN 'esgotado' THEN 3 END
$$;
REVOKE ALL ON FUNCTION loja_reposicao_gravidade(text) FROM PUBLIC;

-- O item e a área foram tocados pela baixa da loja desta transação (uma linha dela).
CREATE FUNCTION loja_reposicao_da_baixa(p_item integer, p_area text, p_mov bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_mov IS NOT NULL AND loja_baixa_desta_transacao(p_mov)
    AND EXISTS (SELECT 1 FROM estoque_movimento_linha m WHERE m.movimento_id = p_mov AND m.item_id = p_item AND m.area = p_area)
$$;
REVOKE ALL ON FUNCTION loja_reposicao_da_baixa(integer, text, bigint) FROM PUBLIC;

-- 1. O evento (na hora; gravado antes do estado): do estado de antes para o da conta, com o total e o em uso de agora, um por
--    tipo, com o aviso quando o código avisa.
CREATE FUNCTION loja_reposicao_evento_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  st record;
  c record;
  de text;
  para text;
  precisa boolean;
  tipo_do_aviso text;
  ok boolean;
BEGIN
  SELECT x.situacao, x.usando_guardado, x.abastecer INTO st FROM estoque_reposicao_estado x WHERE x.item_id = NEW.item_id AND x.area = NEW.area;
  SELECT * INTO c FROM loja_reposicao_da_conta(NEW.item_id, NEW.area, NEW.movimento_id, st.usando_guardado);
  IF NEW.tipo = 'situacao' THEN
    de := coalesce(st.situacao, 'saudavel');
    para := c.situacao;
    precisa := loja_reposicao_gravidade(para) > loja_reposicao_gravidade(de);
    tipo_do_aviso := 'estoque.' || para;
  ELSIF NEW.tipo = 'usando_guardado' THEN
    de := CASE WHEN coalesce(st.usando_guardado, false) THEN 'sim' ELSE 'nao' END;
    para := CASE WHEN c.usando THEN 'sim' ELSE 'nao' END;
    precisa := c.usando AND c.aviso_guardado <> 'desligado';
    tipo_do_aviso := 'estoque.usando_guardado';
  ELSE
    de := CASE WHEN coalesce(st.abastecer, false) THEN 'sim' ELSE 'nao' END;
    para := CASE WHEN c.abastecer THEN 'sim' ELSE 'nao' END;
    precisa := c.abastecer;
    tipo_do_aviso := 'estoque.abastecer';
  END IF;
  ok := loja_reposicao_da_baixa(NEW.item_id, NEW.area, NEW.movimento_id)
    AND NEW.de = de AND NEW.para = para AND de <> para
    AND NEW.quantidade = c.quantidade AND NEW.em_uso = c.em_uso
    AND NOT EXISTS (SELECT 1 FROM estoque_reposicao_evento e WHERE e.item_id = NEW.item_id AND e.area = NEW.area AND e.tipo = NEW.tipo
                      AND e.movimento_id = NEW.movimento_id)
    -- O aviso (o texto, os cargos e o formato dos dados a 0198 já confere na inserção dele): gravado agora, do tipo certo, deste
    -- item, área e baixa, com a situação e, nos dados da gestão de compras, as quantidades da conta; o do "usando o guardado"
    -- com a prioridade da linha. Sem a unidade o código não avisa.
    AND CASE WHEN precisa AND EXISTS (SELECT 1 FROM unidade)
             THEN NEW.aviso_id IS NOT NULL
                  AND EXISTS (SELECT 1 FROM aviso a WHERE a.id = NEW.aviso_id AND a.xmin = pg_current_xact_id()::xid AND a.tipo = tipo_do_aviso
                                AND a.dados ->> 'itemId' = NEW.item_id::text AND a.dados ->> 'area' = NEW.area
                                AND a.dados ->> 'movimentoId' = NEW.movimento_id::text AND a.dados ->> 'estado' = c.situacao
                                AND (NEW.tipo <> 'usando_guardado' OR a.prioridade = c.aviso_guardado)
                                AND (NOT a.dados ? 'quantidade'
                                     OR ((a.dados ->> 'quantidade')::numeric = c.quantidade AND (a.dados ->> 'emUso')::numeric = c.em_uso
                                         AND (a.dados ->> 'guardado')::numeric = c.guardado)))
             ELSE NEW.aviso_id IS NULL END;
  IF NOT ok THEN
    RAISE EXCEPTION 'A loja pública só grava o evento da reposição que a baixa do próprio pedido online pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_reposicao_evento_confere() FROM PUBLIC;

-- 2. O estado (na hora; a inserção e a mudança do ON CONFLICT): igual à conta, da baixa da loja desta transação, com o evento de
--    cada mudança já gravado.
CREATE FUNCTION loja_reposicao_estado_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c record;
  antes_situacao text := 'saudavel';
  antes_usando boolean := false;
  antes_abastecer boolean := false;
  ok boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    antes_situacao := OLD.situacao;
    antes_usando := OLD.usando_guardado;
    antes_abastecer := OLD.abastecer;
    IF NEW.item_id <> OLD.item_id OR NEW.area <> OLD.area THEN
      RAISE EXCEPTION 'A loja pública só grava a reposição que a baixa do próprio pedido online pede.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM estoque_reposicao_estado x WHERE x.item_id = NEW.item_id AND x.area = NEW.area) THEN
    -- O estado já existe: é o INSERT ... ON CONFLICT DO UPDATE do código (o PostgreSQL chama o gatilho da inserção antes, com a
    -- linha proposta). Quem confere é o gatilho da mudança, com o estado de antes; sem o ON CONFLICT, a chave recusa.
    RETURN NEW;
  ELSIF NOT EXISTS (SELECT 1 FROM estoque_linha x WHERE x.item_id = NEW.item_id AND x.area = NEW.area)
        AND NOT EXISTS (SELECT 1 FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id
                        WHERE e.id = NEW.item_id AND coalesce(i.area_estoque, e.area_preparo) = NEW.area) THEN
    -- Sem linha, fora da área do item e sem estado: o código não avalia (não grava).
    RAISE EXCEPTION 'A loja pública só grava a reposição que a baixa do próprio pedido online pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM loja_reposicao_da_conta(NEW.item_id, NEW.area, NEW.movimento_id, antes_usando);
  ok := loja_reposicao_da_baixa(NEW.item_id, NEW.area, NEW.movimento_id)
    AND NEW.situacao = c.situacao AND NEW.usando_guardado = c.usando AND NEW.abastecer = c.abastecer
    AND NEW.quantidade = c.quantidade AND NEW.em_uso = c.em_uso AND NEW.guardado = c.guardado AND NEW.dia = c.dia
    -- Cada mudança com o evento dela, gravado nesta transação pela mesma baixa.
    AND (NEW.situacao = antes_situacao OR EXISTS (SELECT 1 FROM estoque_reposicao_evento e WHERE e.item_id = NEW.item_id AND e.area = NEW.area
          AND e.tipo = 'situacao' AND e.movimento_id = NEW.movimento_id AND e.xmin = pg_current_xact_id()::xid AND e.de = antes_situacao AND e.para = NEW.situacao))
    AND (NEW.usando_guardado = antes_usando OR EXISTS (SELECT 1 FROM estoque_reposicao_evento e WHERE e.item_id = NEW.item_id AND e.area = NEW.area
          AND e.tipo = 'usando_guardado' AND e.movimento_id = NEW.movimento_id AND e.xmin = pg_current_xact_id()::xid))
    AND (NEW.abastecer = antes_abastecer OR EXISTS (SELECT 1 FROM estoque_reposicao_evento e WHERE e.item_id = NEW.item_id AND e.area = NEW.area
          AND e.tipo = 'abastecer' AND e.movimento_id = NEW.movimento_id AND e.xmin = pg_current_xact_id()::xid));
  IF NOT ok THEN
    RAISE EXCEPTION 'A loja pública só grava a reposição que a baixa do próprio pedido online pede.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_reposicao_estado_confere() FROM PUBLIC;

-- 3. No fim da transação, em cada linha da baixa da loja: o item e a área dela foram avaliados nesta transação, por uma baixa da
--    loja desta transação, e o estado ainda bate com a conta (nada mudou o saldo depois da avaliação); menos o que o código pula
--    (sem linha, fora da área do item e sem estado).
CREATE FUNCTION loja_baixa_avaliou_reposicao() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x record;
BEGIN
  SELECT st.*, st.xmin = pg_current_xact_id()::xid AS agora INTO x
  FROM estoque_reposicao_estado st WHERE st.item_id = NEW.item_id AND st.area = NEW.area;
  IF x.item_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM estoque_linha ln WHERE ln.item_id = NEW.item_id AND ln.area = NEW.area)
       AND NOT EXISTS (SELECT 1 FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id
                       WHERE e.id = NEW.item_id AND coalesce(i.area_estoque, e.area_preparo) = NEW.area) THEN
      RETURN NULL; -- o código não avalia este item nesta área
    END IF;
  ELSIF x.agora AND loja_reposicao_da_baixa(NEW.item_id, NEW.area, x.movimento_id)
        AND EXISTS (SELECT 1 FROM loja_reposicao_da_conta(NEW.item_id, NEW.area, x.movimento_id, x.usando_guardado) c
                    WHERE c.situacao = x.situacao AND c.usando = x.usando_guardado AND c.abastecer = x.abastecer
                      AND c.quantidade = x.quantidade AND c.em_uso = x.em_uso AND c.guardado = x.guardado AND c.dia = x.dia) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'A loja pública só grava a baixa junto com a reposição dos itens que ela toca.' USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION loja_baixa_avaliou_reposicao() FROM PUBLIC;

CREATE TRIGGER loja_reposicao_evento_confere BEFORE INSERT ON estoque_reposicao_evento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_reposicao_evento_confere();
CREATE TRIGGER loja_reposicao_estado_confere BEFORE INSERT OR UPDATE ON estoque_reposicao_estado
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_reposicao_estado_confere();
-- Na linha da baixa (o saldo muda antes dela, e o nome vem depois de loja_estoque_no_fim, da 0208, na ordem alfabética): as recusas
-- da 0208 sobre o movimento, o saldo e a linha continuam aparecendo primeiro.
CREATE CONSTRAINT TRIGGER loja_estoque_no_fim_reposicao AFTER INSERT ON estoque_movimento_linha DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_baixa_avaliou_reposicao();
