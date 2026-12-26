-- Duas decisões do responsável (26/12/2026, página "Andamento do ERP"; Portão 3, achados M3 e M4 da revisão A):
--
-- PARTE 1, LGPD (M3): o pedido online guarda nome, telefone e endereço de quem pediu (loja_pedido_contato) e o nome no pedido
-- (pedido.nome; no totem, o "nome para chamar", sem contato). Agora eles saem:
--   - ao EXCLUIR A CONTA: os pedidos da conta já concluídos ficam na hora com o nome "Cliente", sem telefone e sem endereço;
--     os que ainda estão em andamento (a cozinha e o motoboy precisam do contato) ficam assim quando concluírem (o worker);
--   - pedido SEM CONTA (convidado da loja online e o do totem): o mesmo, 90 dias depois de concluído (o worker).
--   "Concluído" = o pedido tem o fim (fechado ou cancelado). O resto do pedido (itens, valores, pagamentos) fica: é histórico
--   (RC-17) e fiscal. Cada contato anonimizado guarda a hora (anonimizado_em). Os gatilhos que recusam mudança nessas duas
--   tabelas passam a aceitar SÓ essa troca, e só num pedido que pode ser anonimizado (o banco confere, para qualquer papel).
--
-- PARTE 2, ANIVERSÁRIO (M4): o presente de aniversário do Clube só vale para quem tem pelo menos 1 pedido pago. "Pago" =
-- um pedido da conta (online, ou a comanda em que ela estava identificada e não foi tirada) encerrado como fechado, com pelo
-- menos um pagamento de verdade que não foi devolvido (R$ 0 por desconto de 100% ou troca de pontos não conta; revisão do
-- PR 493, M4). Conferido onde o presente é gravado e nas funções que dizem se ele está à disposição.

-- ================================================================ PARTE 1: LGPD

ALTER TABLE loja_pedido_contato ALTER COLUMN telefone DROP NOT NULL;
ALTER TABLE loja_pedido_contato ADD COLUMN anonimizado_em timestamptz;
ALTER TABLE loja_pedido_contato ADD CONSTRAINT loja_pedido_contato_anonimizado
  CHECK (anonimizado_em IS NULL OR (nome = 'Cliente' AND telefone IS NULL AND endereco IS NULL));
ALTER TABLE loja_pedido_contato ADD CONSTRAINT loja_pedido_contato_telefone_so_anonimizado CHECK (telefone IS NOT NULL OR anonimizado_em IS NOT NULL);
-- O worker procura os que ainda não foram anonimizados.
CREATE INDEX loja_pedido_contato_por_anonimizar ON loja_pedido_contato (loja_pedido_id) WHERE anonimizado_em IS NULL;

-- O pedido online pode ser anonimizado agora? Concluído e: da conta apagada a pedido (o fim gravado e os dados já fora), ou
-- sem conta e concluído há 90 dias ou mais.
CREATE FUNCTION loja_pedido_anonimizavel(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id
    WHERE o.id = p_loja_pedido
      AND ((o.conta_id IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                   AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id))
        OR (o.conta_id IS NULL AND f.em <= now() - interval '90 days')))
$$;
REVOKE ALL ON FUNCTION loja_pedido_anonimizavel(integer) FROM PUBLIC;

-- O contato do pedido: nunca muda, salvo a anonimização (nome "Cliente", sem telefone nem endereço, com a hora do banco), uma
-- vez, num pedido que pode ser anonimizado. Apagar continua recusado (o gatilho de antes, só no DELETE).
CREATE FUNCTION loja_pedido_contato_so_anonimiza() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.anonimizado_em IS NULL AND NEW.loja_pedido_id = OLD.loja_pedido_id AND NEW.nome = 'Cliente' AND NEW.telefone IS NULL
     AND NEW.endereco IS NULL AND NEW.anonimizado_em IS NOT NULL AND loja_pedido_anonimizavel(OLD.loja_pedido_id) THEN
    NEW.anonimizado_em := clock_timestamp();
    RETURN NEW;
  END IF;
  -- A mesma recusa de antes (recusar_alteracao_salvo_exclusao).
  RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;
REVOKE ALL ON FUNCTION loja_pedido_contato_so_anonimiza() FROM PUBLIC;
DROP TRIGGER loja_pedido_contato_imutavel ON loja_pedido_contato;
CREATE TRIGGER loja_pedido_contato_imutavel BEFORE DELETE ON loja_pedido_contato FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
CREATE TRIGGER loja_pedido_contato_so_anonimiza BEFORE UPDATE ON loja_pedido_contato FOR EACH ROW EXECUTE FUNCTION loja_pedido_contato_so_anonimiza();
-- O contato nasce com os dados (revisão do PR 493, B2): ninguém insere um contato já "anonimizado" (sem telefone).
CREATE FUNCTION loja_pedido_contato_nasce_inteiro() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.anonimizado_em IS NOT NULL OR NEW.telefone IS NULL THEN
    RAISE EXCEPTION 'O contato do pedido nasce com o nome e o telefone (a anonimização vem depois, pelo banco).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_contato_nasce_inteiro() FROM PUBLIC;
CREATE TRIGGER loja_pedido_contato_nasce_inteiro BEFORE INSERT ON loja_pedido_contato FOR EACH ROW EXECUTE FUNCTION loja_pedido_contato_nasce_inteiro();

-- O pedido: nunca muda, salvo o nome virar "Cliente" num pedido online que pode ser anonimizado (todo o resto igual).
CREATE FUNCTION pedido_so_anonimiza() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - 'nome') = (to_jsonb(OLD) - 'nome') AND NEW.nome = 'Cliente' AND OLD.nome IS DISTINCT FROM 'Cliente'
     AND EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = OLD.id AND loja_pedido_anonimizavel(o.id)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Registro de % não pode ser alterado nem apagado (RC-17).', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION pedido_so_anonimiza() FROM PUBLIC;
DROP TRIGGER pedido_imutavel ON pedido;
CREATE TRIGGER pedido_imutavel BEFORE UPDATE ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_so_anonimiza();

-- Anonimiza um pedido online: o contato (loja online) e o nome do pedido (também o "nome para chamar" do totem, que não tem
-- contato). Só o que pode; devolve se mudou algo. O contato em uso por outra transação é pulado (fica para a próxima volta);
-- a linha do pedido, não: o UPDATE do nome pode esperar uma transação que segura o pedido (o caixa, a cozinha), como
-- qualquer gravação no pedido.
CREATE FUNCTION loja_pedido_anonimizar(p_loja_pedido integer) RETURNS boolean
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
  RETURN v_mudou OR FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_anonimizar(integer) FROM PUBLIC;

-- O worker (de hora em hora): até p_limite pedidos que já podem ser anonimizados (os da conta apagada que concluíram depois
-- da exclusão e os sem conta concluídos há 90 dias). Devolve quantos.
CREATE FUNCTION loja_pedidos_anonimizar(p_limite integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Limite da anonimização fora de 1 a 10000.' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN
    SELECT o.id FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id JOIN pedido p ON p.id = o.pedido_id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    -- Falta tirar: o contato (loja online) ou, sem contato (totem), o nome do pedido.
    WHERE (k.anonimizado_em IS NULL AND k.loja_pedido_id IS NOT NULL OR (k.loja_pedido_id IS NULL AND p.nome IS NOT NULL AND p.nome <> 'Cliente'))
      AND ((o.conta_id IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                   AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id))
        OR (o.conta_id IS NULL AND f.em <= now() - interval '90 days'))
    ORDER BY o.id LIMIT p_limite
  LOOP
    IF loja_pedido_anonimizar(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION loja_pedidos_anonimizar(integer) FROM PUBLIC;

-- Na exclusão a pedido (a loja, na mesma transação): os pedidos JÁ concluídos da conta, na hora. Só com a conta já apagada
-- (o fim gravado e os dados fora); os em andamento ficam para o worker, quando concluírem. Devolve quantos.
CREATE FUNCTION loja_conta_anonimizar_pedidos(p_conta integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'Os pedidos só ficam sem o contato por aqui com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN SELECT o.id FROM loja_pedido o WHERE o.conta_id = p_conta ORDER BY o.id LOOP
    IF loja_pedido_anonimizar(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION loja_conta_anonimizar_pedidos(integer) FROM PUBLIC;

-- ================================================================ PARTE 2: ANIVERSÁRIO

-- A conta tem pelo menos 1 pedido pago: um pedido dela (online, pela conta; ou a comanda em que ela estava identificada e
-- não foi tirada) encerrado como fechado e com pelo menos um pagamento recebido (valor maior que zero, sempre) que não foi
-- devolvido (nem o estorno do caixa, nem a devolução do pagamento online).
CREATE FUNCTION clube_conta_tem_pedido_pago(p_conta integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM (
      SELECT o.pedido_id FROM loja_pedido o WHERE o.conta_id = p_conta
      UNION
      SELECT c.pedido_id FROM pedido_clube c WHERE c.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM pedido_clube_fim x WHERE x.pedido_clube_id = c.id)
    ) q
    JOIN pedido_fim f ON f.pedido_id = q.pedido_id AND f.situacao = 'fechado'
    WHERE EXISTS (SELECT 1 FROM pedido_pagamento g WHERE g.pedido_id = q.pedido_id AND g.valor_centavos > 0
                    AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = g.id)
                    AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.id = g.loja_pagamento_id AND lp.estado IN ('estorno_pendente', 'estornado'))))
$$;
REVOKE ALL ON FUNCTION clube_conta_tem_pedido_pago(integer) FROM PUBLIC;

-- As funções do aniversário (as da 0098, com a conferência do pedido pago).
CREATE OR REPLACE FUNCTION public.clube_cortesia_disponivel(p_conta integer)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN NULL;
  END IF;
  -- Decisão do responsável (26/12/2026, Portão 3, M4): só com pelo menos 1 pedido pago.
  IF NOT clube_conta_tem_pedido_pago(p_conta) THEN
    RETURN NULL;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL OR EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo = 'presente'
                            AND g.presente = 'aniversario' AND g.presente_ref = to_char(ini, 'YYYY')) THEN
    RETURN NULL;
  END IF;
  RETURN ini + 6;
END $function$;

CREATE OR REPLACE FUNCTION public.clube_cortesia_pedir(p_conta integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  ini date;
  dada boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_cortesia_disponivel(p_conta) IS NULL THEN
    SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
    IF clube_membro_ativo(p_conta) IS NULL OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
       OR NOT coalesce((SELECT p.ligado AND p.beneficio = 'pontos' AND p.valor IS NOT NULL FROM clube_presente p WHERE p.tipo = 'aniversario'), false) THEN
      RETURN 'indisponivel';
    END IF;
    IF ini IS NULL THEN
      RETURN 'fora_da_semana';
    END IF;
    -- Decisão do responsável (26/12/2026, Portão 3, M4): só com pelo menos 1 pedido pago.
    IF NOT clube_conta_tem_pedido_pago(p_conta) THEN
      RETURN 'sem_pedido_pago';
    END IF;
    RETURN 'ja_pediu';
  END IF;
  PERFORM set_config('erp.clube_cortesia_pedida', p_conta::text, true);
  dada := clube_presente_aniversario(p_conta);
  PERFORM set_config('erp.clube_cortesia_pedida', '', true);
  RETURN CASE WHEN dada THEN 'dada' ELSE 'indisponivel' END;
END $function$;

CREATE OR REPLACE FUNCTION public.clube_presente_aniversario(p_conta integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN false;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  -- Decisão do responsável (26/12/2026, Portão 3, M4): só com pelo menos 1 pedido pago. Conferido aqui, onde o presente é
  -- gravado: vale para o app, para a comanda e para qualquer caminho futuro.
  IF NOT clube_conta_tem_pedido_pago(p_conta) THEN
    RETURN false;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
    VALUES (p_conta, 'presente', cfg.valor, 'infinity', 'aniversario', to_char(ini, 'YYYY'), (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
    RETURN FOUND;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de aniversário do Clube não entrou (conta %).', p_conta;
    RETURN false;
  END;
END $function$;

-- ================================================================ permissões
-- As funções novas: a loja só a da exclusão (FUNCOES_DA_LOJA); o worker só a da anonimização de hora em hora; os ajudantes,
-- ninguém (só as funções do banco). Ficam também em papeis-regras.ts (a implantação reaplica).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_pedido_anonimizavel(integer), loja_pedido_anonimizar(integer), loja_pedidos_anonimizar(integer),
      loja_conta_anonimizar_pedidos(integer), clube_conta_tem_pedido_pago(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_pedido_anonimizavel(integer), loja_pedido_anonimizar(integer), loja_conta_anonimizar_pedidos(integer),
      clube_conta_tem_pedido_pago(integer) FROM erp_worker;
  END IF;
END $$;
