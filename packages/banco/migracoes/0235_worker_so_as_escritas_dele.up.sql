-- Segurança S11a-2 do papel do worker (erp_worker), 31/12/2026 (decisão 0011, adendo S11a-2; pontos da revisão do PR 796).
-- Condição: alguém executar SQL como erp_worker (o processo do worker invadido ou uma injeção).
--
-- O S11a deixou o worker gravar em 3 tabelas de identidade, só na operação e nas colunas que as tarefas dele usam. A permissão
-- não olha a linha: com ela, o worker invadido
--   - apagava o código de entrada de qualquer cliente, mesmo o que acabou de chegar no e-mail (a pessoa não entra);
--   - marcava como "vencido" o código de funcionário que ainda vale (a ligação da conta à pessoa da equipe não acontece);
--   - gravava no celular da mesa "removida", "encerrou", "voltou" e o resto, em nome de qualquer pessoa da equipe (o gerente,
--     por exemplo), e não só o "enviado" do pedido que ele mesmo mandou à cozinha.
-- A correção: um gatilho em cada tabela, só para current_user = 'erp_worker', que aceita só o que a tarefa dele faz:
--   1. cliente_codigo, apagar: só o código de mais de um dia (a mesma regra de limparDadosCurtosDaLoja);
--   2. loja_codigo_funcionario, mudar: só "vencido", do código que já venceu (expira_em <= now());
--   3. mesa_sessao_evento, inserir: só "enviado", com o autor técnico (sistema.loja_online ou sistema.totem) e um item daquela
--      sessão numa rodada que esse autor mandou à cozinha NESTA transação (enviarRodadaNaTrx grava os dois juntos, RC-20).
-- E as duas limpezas do Clube que só o worker executa passam a ter um prazo mínimo dentro da função (30 dias, o prazo da regra:
-- PRAZO_DA_CONFERENCIA_DIAS e DIAS_DA_ESCOLHA_PARA_QUEM): o worker não adianta a limpeza chamando com 1 dia.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém. Nada se apaga (RC-17); a volta devolve
-- exatamente as funções e os gatilhos de antes.

SET LOCAL lock_timeout = '5s';

-- 1. A limpeza dos códigos de entrada: só os de mais de um dia.
CREATE FUNCTION worker_cliente_codigo_so_os_velhos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (OLD.criado_em < now() - interval '1 day') THEN
    RAISE EXCEPTION 'O worker só apaga código de entrada de mais de um dia.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION worker_cliente_codigo_so_os_velhos() FROM PUBLIC;
CREATE TRIGGER cliente_codigo_worker_so_os_velhos BEFORE DELETE ON cliente_codigo
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_cliente_codigo_so_os_velhos();

-- 2. O código de funcionário da loja: só "vencido", do que já venceu. (A hora do fim, igual à do vencimento, já é conferida
--    pelo gatilho loja_codigo_funcionario_so_encerra da 0079.)
CREATE FUNCTION worker_loja_codigo_so_vencido() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.encerramento IS DISTINCT FROM 'vencido' OR NOT (OLD.expira_em <= now()) THEN
    RAISE EXCEPTION 'O worker só marca como vencido o código de funcionário que já venceu.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_loja_codigo_so_vencido() FROM PUBLIC;
CREATE TRIGGER loja_codigo_funcionario_worker_so_vencido BEFORE UPDATE ON loja_codigo_funcionario
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_loja_codigo_so_vencido();

-- 3. O celular da mesa: só o "enviado" do pedido que o próprio worker mandou à cozinha, agora, com o autor técnico.
CREATE FUNCTION worker_mesa_evento_so_enviado() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.tipo IS DISTINCT FROM 'enviado'
     OR NEW.por IS NULL
     OR NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.por AND u.login IN ('sistema.loja_online', 'sistema.totem'))
     OR NOT EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                    WHERE i.sessao_id = NEW.sessao_id AND i.removido_em IS NULL
                      AND r.estado = 'enviada' AND r.enviada_por = NEW.por AND r.enviada_em >= now()) THEN
    RAISE EXCEPTION 'O worker só grava no celular da mesa o "enviado" do pedido que ele mandou à cozinha nesta transação, com o autor técnico.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION worker_mesa_evento_so_enviado() FROM PUBLIC;
CREATE TRIGGER mesa_sessao_evento_worker_so_enviado BEFORE INSERT ON mesa_sessao_evento
  FOR EACH ROW WHEN (current_user = 'erp_worker') EXECUTE FUNCTION worker_mesa_evento_so_enviado();

-- 4. As limpezas do Clube com o prazo mínimo da regra (30 dias) dentro da função. O resto, igual ao da 0097 e da 0102.
CREATE OR REPLACE FUNCTION clube_entradas_vencer(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x record;
  n integer := 0;
BEGIN
  IF p_dias IS NULL OR p_dias < 30 OR p_dias > 365 THEN
    RAISE EXCEPTION 'Prazo da conferência inválido (de 30 a 365 dias).' USING ERRCODE = 'check_violation';
  END IF;
  FOR x IN
    SELECT e.id FROM clube_entrada_conferencia e
    WHERE e.pedida_em <= clock_timestamp() - make_interval(days => p_dias)
      AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = e.id)
    ORDER BY e.id LIMIT 500
    FOR UPDATE SKIP LOCKED
  LOOP
    IF EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = x.id) THEN
      CONTINUE;
    END IF;
    DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = x.id;
    INSERT INTO clube_entrada_decisao (conferencia_id, decisao) VALUES (x.id, 'vencida');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION pedido_item_para_quem_limpar(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF p_dias IS NULL OR p_dias < 30 THEN
    RAISE EXCEPTION 'Prazo da limpeza inválido (no mínimo 30 dias).' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r, pedido_fim f
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id AND f.pedido_id = r.pedido_id AND f.em < clock_timestamp() - make_interval(days => p_dias);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('prazo', n);
  END IF;
  RETURN n;
END $$;
