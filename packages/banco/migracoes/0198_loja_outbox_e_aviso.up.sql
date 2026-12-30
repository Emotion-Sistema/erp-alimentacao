-- Sondagem de segurança do papel da loja pública (29/12/2026), parte (b): a fila interna (outbox) e os avisos.
--
-- Condição de todos os ataques: alguém executar SQL como erp_loja (processo da loja invadido ou injeção). A loja tinha
-- INSERT livre em outbox_evento e em aviso. Com isso ela:
--   B1 plantava o evento ANTES do fato verdadeiro (um evento por fato: outbox_evento_um_por_fato). A transação verdadeira
--      caía depois com 23505: a rodada não ia para a cozinha, o ticket seguinte falhava, o caixa não marcava Pago (com a
--      emissão da nota ligada, o gatilho da 0065 grava o evento fiscal) e o Pix pago ficava "aguardando";
--   B2 plantava "caixa.fechamento_conferido" com o caixa aberto: o worker errava 5 vezes e desistia; o fechamento
--      verdadeiro, depois, nunca entrava no financeiro (o consumidor muda no código, financeiro-fila.ts);
--   B3 forjava "fiscal.emissao_pedida" de um pedido pago antes de ligar a emissão: a nota era criada;
--   B5 repetia "producao.ticket_criado" de um ticket com outro agregado: o ticket voltava às telas sem fim;
--   B6 gravava qualquer aviso (por exemplo "entrega.saida_nova"), que o aviso no celular da equipe entrega ao motoboy.
--
-- Agora, quando quem grava é o erp_loja (o current_user; as funções do sistema, SECURITY DEFINER, rodam como o dono e não
-- passam por aqui):
--   1. o gatilho do Pago que pede a nota (fiscal_pedir_nota_no_pago, 0065) vira SECURITY DEFINER, com o caminho de busca
--      fixo: o evento fiscal do "quitada" da fatura inteira do convênio continua nascendo (como o dono), e a loja deixa de
--      poder gravar fiscal.* direto;
--   2. outbox_evento: só os 4 tipos que a loja grava (o envio da rodada do pedido online pagar na entrega e da fatura
--      inteira do convênio, loja-pagamento.ts), cada um com o agregado fixo, o fato já existente e os dados iguais aos do
--      fato, de um pedido online que a PRÓPRIA LOJA manda à cozinha: pagar na entrega (o registro dele existe) ou a fatura do
--      valor inteiro, sem cobrança online. Nunca do totem, do balcão, da mesa, nem do pedido online que espera o Pix ou o
--      cartão (esse vai à cozinha pelo worker, com a confirmação do provedor).
--        producao.ticket_criado  (producao_ticket) o ticket da rodada ainda não enviada;
--        pedido.rodada_enviada   (pedido_rodada)   a rodada ainda não enviada (e o movimento, se houver, do pedido);
--        loja_online.na_entrega  (loja_pedido)     o pagar na entrega gravado e a rodada enviada;
--        loja_online.na_fatura   (loja_pedido)     a fatura do valor inteiro e a rodada enviada.
--      Plantar antes do fato não dá: esses pedidos só ficam visíveis com o "Pagar" já gravado, que grava os eventos
--      verdadeiros na mesma transação (o plantado bate na chave única e é recusado). Sem gatilho adiado: nada entra na fila
--      do COMMIT depois da senha do dia (0123, 0147, 0155);
--   3. aviso: só os tipos que a loja grava, cada um com os cargos, a prioridade, a natureza, a validade, a hora, os dados e o
--      texto que o código grava (lista abaixo, conferida no código e nos testes que rodam no papel da loja);
--   4. revisão do PR 715: a loja insere na outbox e nos avisos só as colunas do código, sem o id e sem a hora.
-- Sem trava longa: só funções e gatilhos novos (o CREATE TRIGGER pede uma trava curta em outbox_evento e aviso).

SET LOCAL lock_timeout = '5s';

-- 1. O evento fiscal do Pago nasce como o dono (o mesmo corpo da 0065; o caminho de busca fixo já vinha da 0083).
ALTER FUNCTION fiscal_pedir_nota_no_pago() SECURITY DEFINER;
ALTER FUNCTION fiscal_pedir_nota_no_pago() SET search_path = pg_catalog, public, pg_temp;

-- 2. A outbox da loja. Sem SECURITY DEFINER de propósito (como os gatilhos da 0077 e da 0132): o current_user tem de ser
--    o de quem grava. A loja lê todas as tabelas consultadas aqui (TABELAS_DA_LOJA).
CREATE FUNCTION outbox_evento_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id integer;
  v_chaves text[];
  v_pedido integer;
  ok boolean := false;
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF NEW.agregado_id !~ '^[1-9][0-9]{0,8}$' THEN
    RAISE EXCEPTION 'A loja pública só grava na fila interna o evento de um fato que existe.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  v_id := NEW.agregado_id::integer;
  -- As chaves em ordem de bytes (COLLATE "C"): a ordem não pode depender do idioma do banco ("emUso" e "emergencia" trocam de
  -- lugar em en_US; o CI da revisão do PR 715 achou).
  SELECT coalesce(array_agg(k ORDER BY k COLLATE "C"), '{}') INTO v_chaves FROM jsonb_object_keys(NEW.dados) k;
  IF NEW.tipo = 'producao.ticket_criado' THEN
    SELECT r.pedido_id INTO v_pedido FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id
    WHERE t.id = v_id AND r.estado <> 'enviada' AND NEW.agregado = 'producao_ticket'
      AND v_chaves = ARRAY['pedidoId', 'rodadaId', 'ticketId', 'tipoProducaoId']
      AND NEW.dados ->> 'ticketId' = t.id::text AND NEW.dados ->> 'rodadaId' = r.id::text
      AND NEW.dados ->> 'pedidoId' = r.pedido_id::text AND NEW.dados ->> 'tipoProducaoId' = t.tipo_producao_id::text;
  ELSIF NEW.tipo = 'pedido.rodada_enviada' THEN
    SELECT r.pedido_id INTO v_pedido FROM pedido_rodada r
    WHERE r.id = v_id AND r.estado <> 'enviada' AND NEW.agregado = 'pedido_rodada'
      AND v_chaves = ARRAY['movimentoId', 'pedidoId', 'rodadaId']
      AND NEW.dados ->> 'rodadaId' = r.id::text AND NEW.dados ->> 'pedidoId' = r.pedido_id::text
      AND (NEW.dados ->> 'movimentoId' IS NULL OR EXISTS (
        SELECT 1 FROM estoque_movimento m
        WHERE m.id = (CASE WHEN NEW.dados ->> 'movimentoId' ~ '^[1-9][0-9]{0,17}$' THEN (NEW.dados ->> 'movimentoId')::bigint END)
          AND m.origem_tipo = 'pedido' AND m.origem_id = r.pedido_id::text));
  ELSIF NEW.tipo IN ('loja_online.na_entrega', 'loja_online.na_fatura') THEN
    SELECT o.pedido_id INTO v_pedido FROM loja_pedido o
    WHERE o.id = v_id AND NEW.agregado = 'loja_pedido' AND NEW.dados ->> 'pedidoId' = o.pedido_id::text
      AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
      AND CASE NEW.tipo
            WHEN 'loja_online.na_entrega' THEN v_chaves = ARRAY['forma', 'pedidoId', 'valorCentavos'] AND EXISTS (
              SELECT 1 FROM loja_pedido_na_entrega n
              WHERE n.loja_pedido_id = o.id AND NEW.dados ->> 'forma' = n.forma AND NEW.dados ->> 'valorCentavos' = n.valor_centavos::text)
            ELSE v_chaves = ARRAY['faturaCentavos', 'pedidoId'] AND NEW.dados ->> 'faturaCentavos' = o.fatura_centavos::text
              AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
          END;
  ELSE
    RAISE EXCEPTION 'A loja pública não grava este evento na fila interna: só o envio do próprio pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O pedido é um pedido online que a própria loja manda à cozinha no "Pagar": o pagar na entrega, ou a fatura do valor
  -- inteiro (sem cobrança online). O que espera o Pix ou o cartão vai pelo worker.
  IF v_pedido IS NOT NULL THEN
    ok := EXISTS (
      SELECT 1 FROM loja_pedido o JOIN pedido p0 ON p0.id = o.pedido_id
      WHERE o.pedido_id = v_pedido AND o.ponto_de_venda = 'online' AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
        -- O pedido online de verdade (como a 0182): do canal delivery, aberto pelo autor técnico da loja. Um loja_pedido colado
        -- num pedido da equipe não conta.
        AND p0.canal = 'delivery' AND p0.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
        AND (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
             OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                 AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.pedido_id = o.pedido_id AND p.forma = 'fatura_empresa'))));
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'A loja pública só grava na fila interna o evento do envio do próprio pedido online, com os dados do fato.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION outbox_evento_confere_loja() FROM PUBLIC;
-- "a_": os gatilhos BEFORE rodam em ordem alfabética; este é o primeiro (hoje o único BEFORE INSERT da tabela).
CREATE TRIGGER outbox_evento_a_loja_confere BEFORE INSERT ON outbox_evento FOR EACH ROW EXECUTE FUNCTION outbox_evento_confere_loja();

-- 3. Os avisos que a loja grava, cada tipo com o que o código grava (conferido no código que roda no processo da loja e nos
--    testes que rodam no papel dela): os cargos de destino, a prioridade, a natureza, a validade (a do turno, fim_do_aviso, ou
--    os 7 dias do alerta), a hora (a da transação: a loja não grava criado_em nem o id, só as colunas da lista em
--    papeis-regras.ts), sem pessoa de destino, as chaves e os tipos dos dados (os números de fatos que existem) e o texto (o
--    mesmo que o código monta a partir dos dados; o nome da mesa, pelo formato):
--      mesa.chamado, mesa.cliente_encerrou   a mesa pelo QR Code (mesa-qr.ts), com o evento do celular nesta transação;
--      clube_mesa_funcionario                 o Clube da mesa usado por conta ligada à equipe (mesa-qr.ts), um por dia;
--      loja_online.preco_divergente           o preço que o banco recusou no "Pagar" (loja-pagamento.ts);
--      loja_online.codigo_fusivel             o fusível do código de entrada (cliente-codigo-tetos.ts), um a cada 10 min;
--      estoque.repor, .emergencia, .esgotado, .usando_guardado, .abastecer
--                                             a reposição que a baixa do PRÓPRIO pedido online cruza (RC-09,
--                                             estoque-reposicao-estado.ts), com o movimento da baixa e o item dele.
--    Tipo novo (ou dado novo) que a loja precise gravar entra aqui, numa migração nova.
CREATE FUNCTION aviso_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := NEW.dados;
  v_chaves text[];
  v_cargos text[];
  v_turno boolean;
  v_alerta boolean;
  ok boolean := false;
  v_mesa text;
  v_rotulo text;
  v_sufixo text;
  v_item integer;
  v_area text;
  v_nome text;
  v_lugar text;
  v_pedido integer;
  v_cheio boolean;
  v_mov bigint;
  v_motivos text[];
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR NEW.para_usuario_id IS NOT NULL OR NEW.criado_em IS DISTINCT FROM now()
     OR NEW.para_cargos IS NULL OR array_position(NEW.para_cargos, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(k ORDER BY k COLLATE "C"), '{}') INTO v_chaves FROM jsonb_object_keys(d) k;
  SELECT coalesce(array_agg(DISTINCT c COLLATE "C" ORDER BY c COLLATE "C"), '{}') INTO v_cargos FROM unnest(NEW.para_cargos) c;
  IF cardinality(v_cargos) <> cardinality(NEW.para_cargos) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Aviso do turno (criarAviso) ou alerta de 7 dias (criarAlerta), como o código grava.
  v_turno := NEW.natureza = 'operacional' AND NEW.expira_em IS NOT DISTINCT FROM fim_do_aviso(NEW.unidade_id, now());
  v_alerta := NEW.natureza = 'alerta' AND NEW.expira_em IS NOT DISTINCT FROM now() + make_interval(days => 7);

  IF NEW.tipo IN ('mesa.chamado', 'mesa.cliente_encerrou') THEN
    -- O nome da mesa no começo do texto ("Mesa", "Mesa 4", "Mesa 4 (Varanda)"), como mesaDoCodigo/nomeDaMesa.
    IF NEW.tipo = 'mesa.chamado' THEN
      -- Como avisoDoChamado (mesa-qr.ts, PR 710): o motivo (o último), os motivos juntos quando são mais de um, e, com o
      -- celular, a sessão, o pedido e o chamado (o evento "chamou" gravado nesta transação).
      v_mesa := CASE WHEN jsonb_typeof(d -> 'mesa') = 'string' THEN d ->> 'mesa' END;
      IF v_chaves @> ARRAY['motivos'] THEN
        v_motivos := CASE WHEN jsonb_typeof(d -> 'motivos') = 'array' AND jsonb_array_length(d -> 'motivos') BETWEEN 2 AND 3
                            AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d -> 'motivos') x(e) WHERE jsonb_typeof(x.e) <> 'string')
                          THEN ARRAY(SELECT x.e #>> '{}' FROM jsonb_array_elements(d -> 'motivos') WITH ORDINALITY x(e, n) ORDER BY x.n) END;
      ELSE
        v_motivos := ARRAY[d ->> 'motivo'];
      END IF;
      ok := v_motivos IS NOT NULL AND jsonb_typeof(d -> 'motivo') = 'string' AND v_motivos[cardinality(v_motivos)] = d ->> 'motivo'
        AND v_motivos <@ ARRAY['ajustar', 'conta', 'outro']
        AND cardinality(v_motivos) = (SELECT count(DISTINCT x) FROM unnest(v_motivos) x);
      IF v_chaves = ARRAY['mesa', 'motivo'] THEN
        v_rotulo := 'um cliente';
        -- Sem ter entrado: um por mesa e motivo a cada 5 minutos (a mesma regra do código, sob a trava dele).
        ok := ok AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = NEW.unidade_id AND a.tipo = 'mesa.chamado' AND a.dados ->> 'mesa' = v_mesa
                            AND a.dados ->> 'motivo' = d ->> 'motivo' AND NOT (a.dados ? 'sessaoId') AND a.criado_em > now() - interval '5 minutes');
      ELSIF v_chaves IN (ARRAY['chamadoId', 'mesa', 'motivo', 'pedidoId', 'sessaoId'], ARRAY['chamadoId', 'mesa', 'motivo', 'motivos', 'pedidoId', 'sessaoId']) THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number' AND jsonb_typeof(d -> 'chamadoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND q.mesa = v_mesa AND p.unidade_id = NEW.unidade_id
          -- O chamado deste aviso: o "chamou" deste celular gravado nesta transação, de um dos motivos.
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.id::text = d ->> 'chamadoId' AND e.sessao_id = s.id AND e.tipo = 'chamou'
                        AND e.motivo = ANY (v_motivos) AND e.em >= now())
          -- Cada motivo junto: um "chamou" deste celular depois do último "Atendi".
          AND NOT EXISTS (SELECT 1 FROM unnest(v_motivos) mo WHERE NOT EXISTS (
                SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'chamou' AND e.motivo = mo
                  AND e.id > coalesce((SELECT max(t.id) FROM mesa_sessao_evento t WHERE t.sessao_id = s.id AND t.tipo = 'atendido'), 0)));
        ok := ok AND v_rotulo IS NOT NULL;
      ELSE
        ok := false;
      END IF;
      ok := ok AND NEW.prioridade = 'urgente' AND EXISTS (SELECT 1 FROM mesa_qr q WHERE q.unidade_id = NEW.unidade_id AND q.mesa = v_mesa);
      v_sufixo := ': ' || v_rotulo || ' chamou o atendente ('
        || (SELECT string_agg(CASE x.mo WHEN 'ajustar' THEN 'ajustar o pedido' WHEN 'conta' THEN 'pedir a conta' ELSE 'outra coisa' END, ' + ' ORDER BY x.n)
            FROM unnest(v_motivos) WITH ORDINALITY x(mo, n)) || ').';
    ELSE
      IF v_chaves = ARRAY['pedidoId', 'sessaoId'] THEN
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) INTO v_rotulo
        FROM mesa_sessao s JOIN pedido p ON p.id = s.pedido_id
        WHERE jsonb_typeof(d -> 'sessaoId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'number'
          AND s.id::text = d ->> 'sessaoId' AND s.pedido_id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id
          AND EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'encerrou' AND e.em >= now());
      END IF;
      ok := v_rotulo IS NOT NULL AND NEW.prioridade = 'informativo';
      v_sufixo := ': ' || v_rotulo || ' pediu para confirmar o pedido com o atendente.';
    END IF;
    ok := ok AND v_turno AND v_cargos = ARRAY['atendente', 'supervisor']
      AND length(NEW.texto) > length(v_sufixo) AND right(NEW.texto, length(v_sufixo)) = v_sufixo
      AND left(NEW.texto, length(NEW.texto) - length(v_sufixo)) ~ '^Mesa( [0-9]{1,4}( \([^()[:cntrl:]]{1,40}\))?)?$';

  ELSIF NEW.tipo = 'clube_mesa_funcionario' THEN
    ok := v_alerta AND NEW.prioridade = 'normal' AND v_cargos = ARRAY['dono', 'gerente_geral', 'programador']
      AND v_chaves = ARRAY['contaId', 'pedidoId'] AND jsonb_typeof(d -> 'contaId') = 'number' AND jsonb_typeof(d -> 'pedidoId') = 'string'
      AND EXISTS (SELECT 1 FROM pedido p WHERE p.id::text = d ->> 'pedidoId' AND p.unidade_id = NEW.unidade_id AND p.mesa IS NOT NULL)
      AND EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id::text = d ->> 'contaId')
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'clube_mesa_funcionario' AND a.dados ->> 'pedidoId' = d ->> 'pedidoId'
                        AND a.dados ->> 'contaId' = d ->> 'contaId' AND a.criado_em > now() - interval '1 day')
      AND NEW.texto = 'Clube E-MOTION: a conta nº ' || (d ->> 'contaId') || ', ligada a alguém da equipe, usou o Clube pelo QR Code da mesa fora do serviço (pedido '
        || (d ->> 'pedidoId') || '). Veja em "Clube: membros", na visão "Comandas do Clube".';

  ELSIF NEW.tipo = 'loja_online.preco_divergente' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su)
      AND v_chaves = ARRAY['itens'] AND jsonb_typeof(d -> 'itens') = 'array' AND jsonb_array_length(d -> 'itens') BETWEEN 1 AND 100
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(d -> 'itens') x(e)
        WHERE jsonb_typeof(x.e) <> 'object' OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(x.e) k) <> ARRAY['produtoId', 'unitarioCentavos']
           OR jsonb_typeof(x.e -> 'produtoId') <> 'number' OR jsonb_typeof(x.e -> 'unitarioCentavos') <> 'number'
           OR (x.e ->> 'produtoId') !~ '^[1-9][0-9]{0,8}$' OR (x.e ->> 'unitarioCentavos') !~ '^[0-9]{1,9}$'
           OR NOT EXISTS (SELECT 1 FROM produto pr WHERE pr.id = (CASE WHEN (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$' THEN (x.e ->> 'produtoId')::integer END)))
      AND NEW.texto = 'A loja online recusou um pedido porque o preço calculado pelo sistema não conferiu com o banco (produtos '
        || (SELECT string_agg(t.id, ', ' ORDER BY t.n) FROM (
              SELECT x.e ->> 'produtoId' AS id, min(x.n) AS n FROM jsonb_array_elements(d -> 'itens') WITH ORDINALITY x(e, n) GROUP BY 1) t)
        || '). Nada foi cobrado. Avise o suporte do sistema.';

  ELSIF NEW.tipo = 'loja_online.codigo_fusivel' THEN
    ok := v_alerta AND NEW.prioridade = 'urgente' AND v_cargos = ARRAY['administrador', 'dono', 'gerente', 'gerente_geral']
      AND NEW.unidade_id IN (SELECT su.id FROM site_unidade su) AND v_chaves = '{}'
      AND NEW.texto = 'Muitos códigos de entrada pedidos na loja online: a entrada por código parou por até 10 minutos. Pode ser um ataque à loja. Quem já entrou e o pedido sem conta seguem normais.'
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'loja_online.codigo_fusivel'
                        AND a.criado_em >= date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00'));

  ELSIF NEW.tipo IN ('estoque.repor', 'estoque.emergencia', 'estoque.esgotado', 'estoque.usando_guardado', 'estoque.abastecer') THEN
    v_item := CASE WHEN jsonb_typeof(d -> 'itemId') = 'number' AND (d ->> 'itemId') ~ '^[1-9][0-9]{0,8}$' THEN (d ->> 'itemId')::integer END;
    v_area := CASE WHEN jsonb_typeof(d -> 'area') = 'string' THEN d ->> 'area' END;
    v_lugar := CASE v_area WHEN 'cozinha' THEN 'Alimentos da cozinha' WHEN 'bebidas_salao' THEN 'Bebidas do salão' WHEN 'cafeteria' THEN 'Cafeteria'
                           WHEN 'sorvete' THEN 'Potes de sorvete (60 Sabores)' END;
    SELECT coalesce(i.nome, f.nome) INTO v_nome FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE e.id = v_item;
    -- O movimento da baixa do PRÓPRIO pedido online (o que a loja manda à cozinha), com o item do aviso.
    v_mov := CASE WHEN jsonb_typeof(d -> 'movimentoId') = 'string' AND (d ->> 'movimentoId') ~ '^[1-9][0-9]{0,17}$' THEN (d ->> 'movimentoId')::bigint END;
    SELECT CASE WHEN m.origem_id ~ '^[1-9][0-9]{0,8}$' THEN m.origem_id::integer END INTO v_pedido
    -- A baixa DESTA transação (revisão do PR 715, 2ª rodada, L1): o aviso de uma baixa antiga, repetido com outra quantidade,
    -- não passa.
    FROM estoque_movimento m WHERE m.id = v_mov AND m.tipo = 'consumo' AND m.origem_tipo = 'pedido'
      AND m.criado_em >= now() AND m.criado_em <= clock_timestamp();
    ok := v_turno AND v_nome IS NOT NULL AND v_lugar IS NOT NULL AND v_pedido IS NOT NULL
      AND NEW.unidade_id = (SELECT u.id FROM unidade u ORDER BY u.id LIMIT 1)
      AND (EXISTS (SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = v_mov AND mi.item_id = v_item)
           OR EXISTS (SELECT 1 FROM estoque_movimento_linha ml WHERE ml.movimento_id = v_mov AND ml.item_id = v_item))
      AND EXISTS (
        SELECT 1 FROM loja_pedido o JOIN pedido p0 ON p0.id = o.pedido_id
        WHERE o.pedido_id = v_pedido AND o.ponto_de_venda = 'online' AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
          AND p0.canal = 'delivery' AND p0.aberto_por IS NOT DISTINCT FROM (SELECT t.id FROM loja_autor_tecnico() t)
          AND (EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id)
               OR (o.fatura_centavos > 0 AND o.fatura_centavos = o.total_centavos
                   AND EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.loja_pedido_id = o.id AND p.pedido_id = o.pedido_id AND p.forma = 'fatura_empresa'))))
      AND d ->> 'estado' IN ('saudavel', 'repor', 'emergencia', 'esgotado') AND jsonb_typeof(d -> 'estado') = 'string'
      AND jsonb_typeof(d -> 'acao') = 'string';
    -- Os dados para a gestão de compras (com as quantidades) e os "cegos" (sem quantidades, para quem cuida da área).
    v_cheio := v_chaves = ARRAY['abastecimento', 'acao', 'area', 'emUso', 'emergencia', 'estado', 'guardado', 'ingredienteId', 'itemId', 'movimentoId',
                                'paraRepor', 'preparoId', 'quantidade', 'saudavel', 'unidade']
      AND EXISTS (SELECT 1 FROM estoque_item e WHERE e.id = v_item
                    AND (d ->> 'ingredienteId') IS NOT DISTINCT FROM e.ingrediente_id::text AND (d ->> 'preparoId') IS NOT DISTINCT FROM e.preparo_id::text)
      AND jsonb_typeof(d -> 'unidade') = 'string' AND length(d ->> 'unidade') BETWEEN 1 AND 20
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['quantidade', 'emUso', 'guardado']) k WHERE jsonb_typeof(d -> k) <> 'string' OR (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$')
      AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['saudavel', 'emergencia', 'abastecimento', 'paraRepor']) k
                        WHERE jsonb_typeof(d -> k) NOT IN ('string', 'null') OR (jsonb_typeof(d -> k) = 'string' AND (d ->> k) !~ '^-?[0-9]{1,12}(\.[0-9]{1,4})?$'));
    v_cheio := coalesce(v_cheio, false);
    ok := ok AND CASE NEW.tipo
      WHEN 'estoque.repor' THEN NEW.prioridade = 'normal' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'repor' AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ')) = '"' || v_nome || '" entrou em reposição (' || v_lugar || '): há '
        AND substr(NEW.texto, length('"' || v_nome || '" entrou em reposição (' || v_lugar || '): há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha saudável -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Coloque na lista de compras\.$'
      WHEN 'estoque.emergencia' THEN NEW.prioridade = 'urgente' AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'estado' = 'emergencia' AND d ->> 'acao' = 'comprar_agora'
        AND left(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '))
            = 'Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há '
        AND substr(NEW.texto, length('Emergência: "' || v_nome || '" (' || v_lugar || ') está abaixo da linha de emergência: há ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}, linha -?[0-9.,]{1,20} [^ [:cntrl:]]{1,20}\. Comprar agora\.$'
      WHEN 'estoque.esgotado' THEN NEW.prioridade = 'urgente' AND NOT v_cheio
        AND v_cargos = (SELECT array_agg(c ORDER BY c COLLATE "C") FROM unnest(ARRAY['gerente_geral', 'gerente'] || (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)) c)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'estado' = 'esgotado' AND d ->> 'acao' = 'ver_produtos_afetados'
        AND NEW.texto = '"' || v_nome || '" esgotou (' || v_lugar || '). Registre a entrada ou confira os produtos afetados.'
      WHEN 'estoque.usando_guardado' THEN NEW.prioridade IN ('urgente', 'normal', 'informativo') AND v_cargos = ARRAY['gerente', 'gerente_geral'] AND v_cheio
        AND d ->> 'acao' = 'lista_de_compras'
        AND left(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '))
            = 'Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam '
        AND substr(NEW.texto, length('Começou a usar o estoque guardado de "' || v_nome || '" (' || v_lugar || '): restam ') + 1)
            ~ '^-?[0-9.,]{1,20} [^ [:cntrl:]]{1,20} no guardado\. Coloque na lista de compras\.$'
      ELSE NEW.prioridade = 'normal' AND NOT v_cheio
        AND v_cargos = (CASE v_area WHEN 'cozinha' THEN ARRAY['cozinheira'] ELSE ARRAY['supervisor'] END)
        AND v_chaves = ARRAY['acao', 'area', 'estado', 'itemId', 'movimentoId'] AND d ->> 'acao' = 'confirmar_que_trouxe'
        AND NEW.texto = 'Abastecer a linha: trazer "' || v_nome || '" do guardado para o em uso (' || v_lugar || ').'
    END;
  END IF;
  IF NOT coalesce(ok, false) THEN
    RAISE EXCEPTION 'A loja pública não grava este aviso.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION aviso_confere_loja() FROM PUBLIC;
CREATE TRIGGER aviso_a_loja_confere BEFORE INSERT ON aviso FOR EACH ROW EXECUTE FUNCTION aviso_confere_loja();

-- 4. A loja não escolhe o número nem a hora (revisão do PR 715, B1): na outbox e nos avisos ela insere só as colunas do código
--    (as mesmas de TABELAS_DA_LOJA.inserirColunas em papeis-regras.ts, que o papeis.ts aplica a cada implantação). Com o INSERT
--    na tabela, OVERRIDING SYSTEM VALUE gravava os próximos ids sem a sequência andar, e o envio verdadeiro caía na chave
--    primária. O RETURNING id continua (a leitura da coluna id).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE INSERT ON aviso, outbox_evento FROM erp_loja;
    GRANT INSERT (unidade_id, para_cargos, tipo, texto, prioridade, natureza, para_usuario_id, expira_em, dados) ON aviso TO erp_loja;
    GRANT INSERT (tipo, agregado, agregado_id, dados) ON outbox_evento TO erp_loja;
  END IF;
END $$;
