-- LGPD dos pedidos online (decisão 0053; pendências B4 e B5 da revisão do PR 493). Troca as funções da anonimização da 0137.
--
-- B4: a observação do item (pedido_item.observacao) é texto livre que o cliente escreve ("sem cebola, é para a Maria do
--     apto 12") e pode ter nome ou telefone. Agora ela sai junto com o contato: a MESMA regra e o MESMO prazo dos outros dados
--     do pedido (loja_pedido_anonimizavel). A cópia dela no ticket da produção (producao_ticket_item.descricao, o pedaço
--     " · Obs.: ...") sai também; o resto do ticket fica. O item continua (produto, quantidade, escolhas, preço aplicado):
--     relatórios, fiscal e estoque não mudam. A observação vira nula (é o "sem observação" de sempre).
--     Os pedidos já anonimizados antes desta migração têm a observação tirada na próxima volta do worker.
-- B5: o pedido parado (sem fim: nem fechado nem cancelado) nunca era anonimizado. Agora: sem conta ou da conta apagada,
--     parado há 90 dias ou mais desde que foi criado (HIPÓTESE para o "ok" do responsável, adendo de 29/12/2026 da 0053),
--     e só sem pagamento em aberto, em conferência ou com dinheiro recebido (abaixo). O prazo fica num lugar só:
--     loja_pedido_parado_prazo(). Mudar o prazo é uma migração nova que troca só essa função.
--
-- "Pagamento em aberto ou em conferência" (vale para QUALQUER pedido, concluído ou parado; o banco confere):
--   - a cobrança online (loja_pagamento) em 'criando' ou 'aguardando' (o cliente ainda pode pagar), 'incerto' (o cartão que
--     o provedor não confirmou nem negou) ou 'estorno_pendente' (a devolver), ou com a consulta ao provedor pedida e ainda
--     sem resposta (conferir_pedido_em);
--   - a devolução (loja_estorno) ainda não terminada: 'pendente', 'enviado', 'falhou' ou 'a_conferir' (terminadas:
--     'estornado' e 'resolvido_a_mao');
--   - o Pix do caixa (pix_cobranca) em 'aguardando';
--   - o Pix online encerrado sem pagamento ('expirado' ou 'falhou', com cobrança gerada) que o provedor ainda não confirmou
--     como não pago depois da validade (respondida_em vazia ou antes da validade; migração 0139): enquanto o worker ainda
--     pergunta ao provedor (sem_resposta_em vazia, os 30 minutos da 0139 e até ele marcar) e por 30 DIAS depois do alerta
--     "Pix não conferido" (sem_resposta_em), para a gerência conferir no banco e, se foi pago, devolver ao cliente. Depois dos
--     30 dias, libera (revisão do PR 694, 2ª rodada, L1; decisão do coordenador de 29/12/2026, adendo da 0053). Vale para o
--     pedido concluído, o parado e a conta apagada (a exclusão não tira o contato na hora; o worker tira depois).
--   - o cartão online sem confirmação da operadora: enquanto o sistema confere ('incerto', acima) e, depois que o prazo da
--     conferência acaba ('falhou' com motivo 'sem_confirmacao', com o alerta "Cartão online sem confirmação" para a gerência
--     conferir no painel do provedor e, se foi cobrado, devolver), por 30 DIAS depois do alerta. Mesmo princípio do Pix,
--     mesma decisão do coordenador (29/12/2026); vale para o concluído, o parado e a conta apagada.
-- E, só no pedido PARADO, também conta como em aberto (o dinheiro ou a cobrança existem e o pedido não terminou: alguém
-- precisa resolver, e pode precisar falar com o cliente):
--   - a cobrança online 'pago';
--   - um pagamento registrado no pedido (pedido_pagamento) que não foi devolvido;
--   - o "pagar na entrega" (loja_pedido_na_entrega): o pagamento é na entrega, que não aconteceu.
-- Terminadas e sem dinheiro: 'expirado', 'falhou' e 'estornado'. O pedido parado que fica de fora espera a gestão fechar ou
-- cancelar; depois vale a regra do pedido concluído.

SET LOCAL lock_timeout = '5s';

-- O prazo do pedido parado (B5): 90 dias depois de criado. Um lugar só.
CREATE FUNCTION loja_pedido_parado_prazo() RETURNS interval
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ SELECT interval '90 days' $$;
REVOKE ALL ON FUNCTION loja_pedido_parado_prazo() FROM PUBLIC;

-- O pedido online pode ser anonimizado agora? De quem: sem conta, ou da conta apagada a pedido (o fim gravado e os dados já
-- fora). Quando: concluído (da conta apagada, na hora; sem conta, 90 dias depois do fim, como na 0137) ou parado há o prazo
-- de loja_pedido_parado_prazo() desde a criação (a hora mais nova entre a do pedido e a do pedido online). Nunca com
-- pagamento em aberto ou em conferência (o cabeçalho).
CREATE OR REPLACE FUNCTION loja_pedido_anonimizavel(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
    WHERE o.id = p_loja_pedido
      AND (o.conta_id IS NULL OR (EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                  AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id)))
      AND CASE WHEN f.pedido_id IS NOT NULL THEN o.conta_id IS NOT NULL OR f.em <= now() - interval '90 days'
               ELSE greatest(p.aberto_em, o.criado_em) <= now() - loja_pedido_parado_prazo()
                    AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.estado = 'pago')
                    AND NOT EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = o.pedido_id
                                      AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
                                      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado = 'estornado'))
                    AND NOT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id) END
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id
                        AND (g.estado IN ('criando', 'aguardando', 'incerto', 'estorno_pendente') OR g.conferir_pedido_em IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g JOIN loja_estorno e ON e.loja_pagamento_id = g.id
                      WHERE g.loja_pedido_id = o.id AND e.estado NOT IN ('estornado', 'resolvido_a_mao'))
      AND NOT EXISTS (SELECT 1 FROM pix_cobranca c WHERE c.pedido_id = o.pedido_id AND c.estado = 'aguardando')
      -- O Pix online encerrado que o provedor ainda não confirmou como não pago (0139): enquanto o worker pergunta e por 30
      -- dias depois do alerta "Pix não conferido" (o cabeçalho).
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.forma = 'pix' AND g.estado IN ('expirado', 'falhou')
                        AND g.txid IS NOT NULL AND (g.respondida_em IS NULL OR g.respondida_em < g.expira_em)
                        AND (g.sem_resposta_em IS NULL OR g.sem_resposta_em > now() - interval '30 days'))
      -- O cartão online sem confirmação da operadora: enquanto o sistema confere, já segura ('incerto', acima); depois que o
      -- prazo da conferência acaba ('falhou' com 'sem_confirmacao' e o alerta para a gerência), por 30 dias depois do alerta
      -- (o cabeçalho). O alerta é gravado junto com o 'falhou' e sempre depois do encerramento: com o encerramento de menos
      -- de 30 dias, segura sem procurar o alerta.
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento g WHERE g.loja_pedido_id = o.id AND g.forma = 'cartao' AND g.estado = 'falhou'
                        AND g.motivo = 'sem_confirmacao'
                        AND (g.encerrado_em > now() - interval '30 days'
                             OR EXISTS (SELECT 1 FROM aviso a WHERE a.unidade_id = p.unidade_id AND a.criado_em > now() - interval '30 days'
                                          AND a.criado_em >= g.encerrado_em AND a.tipo = 'loja_online.cartao_sem_confirmacao'
                                          AND a.dados ->> 'lojaPagamentoId' = g.id::text))))
$$;

-- A descrição do ticket sem o pedaço da observação (" · Obs.: <texto>", como o envio monta em pedidos.ts: depois do produto,
-- do combo e dos adicionais; antes só do " · Cliente: "). Procura do fim para o começo (o nome do produto ou de um adicional
-- pode ter " · Obs.: " no meio):
--   1. o pedaço inteiro, no fim do texto ou logo antes do " · Cliente: ": sai só ele;
--   2. o texto cortado no limite de 500 no meio da observação: sai do " · Obs.: " até o fim, SÓ se o que sobrou depois dele
--      for o começo da observação (revisão do PR 694, L2);
--   3. senão, a descrição fica igual.
CREATE FUNCTION producao_descricao_sem_observacao(p_descricao text, p_observacao text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  marca constant text := ' · Obs.: ';
  cliente constant text := ' · Cliente: ';
  pedaco text;
  fim integer;
BEGIN
  IF p_observacao IS NULL OR p_descricao IS NULL THEN
    RETURN p_descricao;
  END IF;
  pedaco := marca || p_observacao;
  FOR i IN REVERSE length(p_descricao) - length(pedaco) + 1 .. 2 LOOP
    fim := i + length(pedaco);
    IF substr(p_descricao, i, length(pedaco)) = pedaco
       AND (fim > length(p_descricao) OR substr(p_descricao, fim, length(cliente)) = cliente) THEN
      RETURN left(p_descricao, i - 1) || substr(p_descricao, fim);
    END IF;
  END LOOP;
  FOR i IN REVERSE length(p_descricao) - length(marca) + 1 .. 2 LOOP
    IF substr(p_descricao, i, length(marca)) = marca
       AND length(substr(p_descricao, i + length(marca))) < length(p_observacao)
       AND starts_with(p_observacao, substr(p_descricao, i + length(marca))) THEN
      RETURN left(p_descricao, i - 1);
    END IF;
  END LOOP;
  RETURN p_descricao;
END $$;
REVOKE ALL ON FUNCTION producao_descricao_sem_observacao(text, text) FROM PUBLIC;

-- A mudança no item é SÓ tirar a observação (todo o resto igual), num pedido online que pode ser anonimizado?
CREATE FUNCTION pedido_item_tira_observacao(p_velho pedido_item, p_novo pedido_item) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_velho.observacao IS NOT NULL AND p_novo.observacao IS NULL
    AND (to_jsonb(p_novo) - 'observacao') = (to_jsonb(p_velho) - 'observacao')
    AND EXISTS (SELECT 1 FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id
                WHERE r.id = p_velho.rodada_id AND loja_pedido_anonimizavel(o.id))
$$;
REVOKE ALL ON FUNCTION pedido_item_tira_observacao(pedido_item, pedido_item) FROM PUBLIC;

-- O item da rodada enviada não muda (0039), salvo tirar a observação num pedido que pode ser anonimizado. O resto, igual.
CREATE OR REPLACE FUNCTION public.pedido_item_trava()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- FOR SHARE: espera um envio em andamento (que trava a rodada) e então vê que ela foi enviada.
    IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado <> 'enviada' FOR SHARE) THEN
      RAISE EXCEPTION 'A rodada já foi enviada: comece outra.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = OLD.rodada_id AND estado = 'enviada' FOR SHARE) THEN
    -- LGPD (0177, B4): só a anonimização tira a observação do item enviado (o banco confere o pedido e o prazo).
    IF OLD.observacao IS NOT NULL AND NEW.observacao IS NULL THEN
      IF pedido_item_tira_observacao(OLD, NEW) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'O item já foi enviado para a produção e não muda.' USING ERRCODE = 'check_violation';
  END IF;
  -- Na rodada não enviada só muda: tirar (uma vez) e o preço aplicado no envio.
  IF NEW.rodada_id <> OLD.rodada_id OR NEW.produto_id <> OLD.produto_id OR NEW.lancado_por IS DISTINCT FROM OLD.lancado_por
     OR NEW.lancado_em <> OLD.lancado_em OR NEW.origem <> OLD.origem OR NEW.chave IS DISTINCT FROM OLD.chave
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR NEW.veio_de IS DISTINCT FROM OLD.veio_de
     OR NEW.sessao_id IS DISTINCT FROM OLD.sessao_id OR OLD.removido_em IS NOT NULL THEN
    -- LGPD (0177, B4): o item já tirado da rodada aberta (o pedido parado) também perde a observação na anonimização.
    IF OLD.observacao IS NOT NULL AND NEW.observacao IS NULL THEN
      IF pedido_item_tira_observacao(OLD, NEW) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

-- Os itens do pedido online não mudam (0078), salvo tirar a observação num pedido que pode ser anonimizado.
CREATE OR REPLACE FUNCTION public.pedido_item_do_pedido_online()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE r integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    r := OLD.rodada_id;
  ELSE
    r := NEW.rodada_id;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada y JOIN loja_pedido o ON o.pedido_id = y.pedido_id WHERE y.id IN (r, NEW.rodada_id)) THEN
    -- LGPD (0177, B4): só a anonimização tira a observação (o banco confere o pedido e o prazo).
    IF TG_OP = 'UPDATE' THEN
      IF pedido_item_tira_observacao(OLD, NEW) THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Os itens do pedido online não mudam depois de o pedido ser gravado (o preço, a fatura e a cobrança já foram conferidos com eles).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

-- O item do ticket da produção: nunca muda (0031), salvo a descrição perder o pedaço da observação, enquanto o item ainda
-- tem a observação, num pedido que pode ser anonimizado. Apagar continua recusado (o gatilho de antes, só no DELETE).
CREATE FUNCTION producao_ticket_item_so_anonimiza() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_obs text;
BEGIN
  SELECT i.observacao INTO v_obs FROM pedido_item i WHERE i.id = OLD.pedido_item_id;
  IF v_obs IS NOT NULL AND (to_jsonb(NEW) - 'descricao') = (to_jsonb(OLD) - 'descricao') AND NEW.descricao <> OLD.descricao
     AND NEW.descricao = producao_descricao_sem_observacao(OLD.descricao, v_obs)
     AND EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN loja_pedido o ON o.pedido_id = r.pedido_id
                 WHERE i.id = OLD.pedido_item_id AND loja_pedido_anonimizavel(o.id)) THEN
    RETURN NEW;
  END IF;
  -- A mesma recusa de antes (recusar_alteracao).
  RAISE EXCEPTION 'Registro de % não pode ser alterado nem apagado (RC-17).', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION producao_ticket_item_so_anonimiza() FROM PUBLIC;
DROP TRIGGER producao_ticket_item_imutavel ON producao_ticket_item;
CREATE TRIGGER producao_ticket_item_imutavel BEFORE DELETE ON producao_ticket_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_item_so_anonimiza BEFORE UPDATE ON producao_ticket_item FOR EACH ROW EXECUTE FUNCTION producao_ticket_item_so_anonimiza();

-- O pedido online só nasce em pedido online (revisão do PR 694, L1): a loja pública só grava o pedido online num pedido do
-- canal delivery (o que ela mesma abre, na mesma transação; um pedido online por pedido). Sem isso, a loja comprometida
-- apontava um pedido online para um pedido alheio (um balcão de 100 dias, por exemplo) e o worker anonimizava esse pedido.
-- O totem já era conferido (0120: loja_pedido_ponto_confere e totem_pedido_confere recusam o pedido do totem que não foi
-- aberto pelo autor técnico do totem, nesta unidade, no canal da loja), e esse gatilho roda antes deste: aqui só a loja.
-- Sem SECURITY DEFINER de propósito: o usuário corrente tem de ser o de quem grava (como o gatilho da 0132). A gestão, o
-- worker e o dono não mudam.
CREATE FUNCTION loja_pedido_so_em_pedido_online() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_loja' THEN
    IF NEW.ponto_de_venda IS DISTINCT FROM 'online'
       OR NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'delivery') THEN
      RAISE EXCEPTION 'O pedido online só nasce num pedido do canal delivery.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_so_em_pedido_online() FROM PUBLIC;
CREATE TRIGGER loja_pedido_so_em_pedido_online BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_so_em_pedido_online();

-- Anonimiza um pedido online: o contato (loja online), o nome do pedido (também o "nome para chamar" do totem) e, agora, a
-- observação dos itens (primeiro a cópia no ticket, depois o item). Só o que pode; devolve se mudou algo. O contato em uso
-- por outra transação é pulado (fica para a próxima volta); as linhas do pedido e dos itens, não: podem esperar quem as
-- segura (o caixa, a cozinha), como qualquer gravação no pedido.
CREATE OR REPLACE FUNCTION loja_pedido_anonimizar(p_loja_pedido integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_contato boolean;
  v_mudou boolean := false;
BEGIN
  SELECT o.pedido_id, EXISTS (SELECT 1 FROM loja_pedido_contato k WHERE k.loja_pedido_id = o.id) INTO v_pedido, v_contato
  FROM loja_pedido o WHERE o.id = p_loja_pedido;
  IF v_pedido IS NULL OR NOT loja_pedido_anonimizavel(p_loja_pedido) THEN
    RETURN false;
  END IF;
  IF v_contato THEN
    PERFORM 1 FROM loja_pedido_contato k WHERE k.loja_pedido_id = p_loja_pedido AND k.anonimizado_em IS NULL FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
      UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = NULL, endereco = NULL, anonimizado_em = clock_timestamp()
      WHERE loja_pedido_id = p_loja_pedido;
      v_mudou := true;
    END IF;
  END IF;
  UPDATE pedido SET nome = 'Cliente' WHERE id = v_pedido AND nome IS NOT NULL AND nome <> 'Cliente';
  v_mudou := v_mudou OR FOUND;
  UPDATE producao_ticket_item t SET descricao = producao_descricao_sem_observacao(t.descricao, i.observacao)
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
  WHERE t.pedido_item_id = i.id AND r.pedido_id = v_pedido AND i.observacao IS NOT NULL
    AND producao_descricao_sem_observacao(t.descricao, i.observacao) <> t.descricao;
  v_mudou := v_mudou OR FOUND;
  UPDATE pedido_item i SET observacao = NULL FROM pedido_rodada r
  WHERE r.id = i.rodada_id AND r.pedido_id = v_pedido AND i.observacao IS NOT NULL;
  RETURN v_mudou OR FOUND;
END $$;

-- O worker (de hora em hora): até p_limite pedidos que já podem ser anonimizados e ainda têm o que tirar (o contato; sem
-- contato, o nome do pedido; ou a observação de algum item). A regra é uma só (loja_pedido_anonimizavel); o filtro da conta
-- vem antes só para não perguntar dos pedidos de conta que existe. Devolve quantos.
CREATE OR REPLACE FUNCTION loja_pedidos_anonimizar(p_limite integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Limite da anonimização fora de 1 a 10000.' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN
    SELECT o.id FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    WHERE (k.anonimizado_em IS NULL AND k.loja_pedido_id IS NOT NULL OR (k.loja_pedido_id IS NULL AND p.nome IS NOT NULL AND p.nome <> 'Cliente')
           OR EXISTS (SELECT 1 FROM pedido_rodada y JOIN pedido_item i ON i.rodada_id = y.id WHERE y.pedido_id = o.pedido_id AND i.observacao IS NOT NULL))
      AND (o.conta_id IS NULL OR (EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                  AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id)))
      AND loja_pedido_anonimizavel(o.id)
    ORDER BY o.id LIMIT p_limite
  LOOP
    IF loja_pedido_anonimizar(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- ================================================================ permissões
-- As funções novas são ajudantes do banco: a gestão e o worker não executam (a loja e o totem nunca tiveram). O gatilho do
-- ticket fica como os da 0137. Ficam também em papeis-regras.ts (a implantação reaplica).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_pedido_parado_prazo(), producao_descricao_sem_observacao(text, text),
      pedido_item_tira_observacao(pedido_item, pedido_item) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_pedido_parado_prazo(), producao_descricao_sem_observacao(text, text),
      pedido_item_tira_observacao(pedido_item, pedido_item) FROM erp_worker;
  END IF;
END $$;
