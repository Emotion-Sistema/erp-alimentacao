-- 0102: Clube E-MOTION, parte 5a (decisão 0072; RC-21 §5a; H11, H24, H32 a H34 e H90 a H95): as alergias do membro no
-- pedido online e na cozinha, e a cópia dos dados. Reversível (0102 down, recusada se já houver escolha gravada ou cópia
-- baixada).
--
-- 1. Para quem é cada item (H32 e H34): quando a conta tem alergia registrada, cada linha do carrinho diz "para mim"
--    (titular) ou "para outra pessoa". A escolha fica gravada no item, com a hora, nunca muda, e só enquanto a rodada
--    não foi para a cozinha (depois não muda); sai na limpeza (1a, H96). Nenhum dado de saúde de outra pessoa: só "outra".
--    Ninguém além da loja (que grava no "Pagar" e lê só para a cópia dos dados da própria conta) e das funções do banco lê ou grava: a gestão e o worker não têm acesso (a
--    existência da escolha diria quem tem alergia, a mesma regra da revisão do PR 365, rodada 2).
-- 2. O alerta na cozinha (H33): sem ticket novo e sem baixa nova (RC-01). O ticket que já nasce na liberação mostra, só nos
--    itens do titular, os nomes das alergias (nunca o nome da pessoa nem o cadastro). O alerta não é copiado para o ticket:
--    a função estreita `producao_alertas_de_alergia` lê na hora, só para tickets das últimas 12 horas de pedidos ainda não
--    encerrados (o que as telas da produção mostram). Encerrado o pedido, ou tiradas as alergias, o alerta some (H91).
-- 3. A cópia dos dados (H24): o evento da conta `copia_baixada` (sem o dado).

-- 1. Para quem é cada item.
CREATE TABLE pedido_item_para_quem (
  pedido_item_id integer PRIMARY KEY REFERENCES pedido_item (id),
  para           text NOT NULL CHECK (para IN ('titular', 'outra')),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE pedido_item_para_quem IS 'Clube (0072, H32 e H34): para quem é o item quando a conta tem alergia (titular ou outra pessoa). Só de inserção; só antes de a rodada ir para a cozinha.';

CREATE FUNCTION pedido_item_para_quem_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_estado text; v_removido timestamptz;
BEGIN
  SELECT r.estado, i.removido_em INTO v_estado, v_removido
    FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = NEW.pedido_item_id FOR SHARE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item do pedido não encontrado.' USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- H34: depois de ir para a cozinha, a escolha não muda (nem nasce).
  IF v_estado = 'enviada' OR v_removido IS NOT NULL THEN
    RAISE EXCEPTION 'A escolha "para quem" só vale antes de o item ir para a cozinha.' USING ERRCODE = 'check_violation', HINT = 'para_quem_depois_do_envio';
  END IF;
  -- A hora é a do banco, nunca a de quem grava.
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_item_para_quem_confere() FROM PUBLIC;
CREATE TRIGGER pedido_item_para_quem_confere BEFORE INSERT ON pedido_item_para_quem FOR EACH ROW EXECUTE FUNCTION pedido_item_para_quem_confere();
CREATE TRIGGER pedido_item_para_quem_so_insercao BEFORE UPDATE ON pedido_item_para_quem FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_para_quem_sem_truncate BEFORE TRUNCATE ON pedido_item_para_quem FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 1a. A escolha só serve até a cozinha terminar (H96, revisão do PR 404, item 2: minimização, LGPD). Ela diz que a conta tem
--     alergia, então sai: (a) quando as alergias saem (a pessoa tira as alergias, sai do Clube, é tirada pelo gerente ou
--     apaga a conta: todos esses caminhos apagam as alergias) e (b) pelo worker, 30 dias depois de o pedido terminar. Nunca
--     muda (UPDATE recusado). DELETE só por estas funções (nenhum papel tem DELETE na tabela; o gatilho confere a marca da
--     função). Cada limpeza fica registrada só com o número de linhas e o motivo, sem o pedido nem a conta.
CREATE TABLE pedido_item_para_quem_limpeza (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  motivo  text NOT NULL CHECK (motivo IN ('alergias_saiu', 'prazo')),
  linhas  integer NOT NULL CHECK (linhas > 0),
  em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER pedido_item_para_quem_limpeza_so_insercao BEFORE UPDATE OR DELETE ON pedido_item_para_quem_limpeza FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_para_quem_limpeza_sem_truncate BEFORE TRUNCATE ON pedido_item_para_quem_limpeza FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION pedido_item_para_quem_so_pela_limpeza() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('erp.para_quem_limpeza', true) IS DISTINCT FROM 'sim' THEN
    RAISE EXCEPTION 'A escolha "para quem" só sai pela limpeza do banco.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION pedido_item_para_quem_so_pela_limpeza() FROM PUBLIC;
CREATE TRIGGER pedido_item_para_quem_so_pela_limpeza BEFORE DELETE ON pedido_item_para_quem FOR EACH ROW EXECUTE FUNCTION pedido_item_para_quem_so_pela_limpeza();

-- (a) As alergias da conta saíram: as escolhas dos pedidos da conta saem junto.
CREATE FUNCTION clube_membro_alergia_limpa_para_quem() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM set_config('erp.para_quem_limpeza', 'sim', true);
  DELETE FROM pedido_item_para_quem q USING pedido_item i, pedido_rodada r, loja_pedido lp
  WHERE q.pedido_item_id = i.id AND i.rodada_id = r.id AND lp.pedido_id = r.pedido_id AND lp.conta_id = OLD.conta_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('erp.para_quem_limpeza', '', true);
  IF n > 0 THEN
    INSERT INTO pedido_item_para_quem_limpeza (motivo, linhas) VALUES ('alergias_saiu', n);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_membro_alergia_limpa_para_quem() FROM PUBLIC;
CREATE TRIGGER clube_membro_alergia_limpa_para_quem AFTER DELETE ON clube_membro_alergia FOR EACH ROW EXECUTE FUNCTION clube_membro_alergia_limpa_para_quem();

-- (b) O worker: as escolhas de pedidos que terminaram (fim gravado) há mais de p_dias dias. Devolve quantas saíram.
CREATE FUNCTION pedido_item_para_quem_limpar(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF p_dias IS NULL OR p_dias < 1 THEN
    RAISE EXCEPTION 'Prazo da limpeza inválido.' USING ERRCODE = 'check_violation';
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
REVOKE ALL ON FUNCTION pedido_item_para_quem_limpar(integer) FROM PUBLIC;

-- 2. O alerta de alergia dos itens dos tickets (H33, H91): os nomes das alergias do catálogo (na ordem dele) e se a pessoa
--    marcou "outra". Só para tickets das últimas 12 horas de pedidos não encerrados, de conta que é membro ativo do Clube,
--    nos itens que não são "para outra pessoa" (sem escolha gravada vale o titular: na dúvida, a cozinha é avisada, H32).
--    No máximo 2000 itens por chamada. O texto ("ALERGIA: glúten, ovos") é montado no código, num lugar só.
CREATE FUNCTION producao_alertas_de_alergia(p_itens bigint[]) RETURNS TABLE (ticket_item_id bigint, nomes text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ti.id,
    (SELECT coalesce(array_agg(coalesce(c.nome, x.codigo) ORDER BY coalesce(c.ordem, 99999), x.codigo), '{}')
       FROM unnest(a.alergenicos) AS x(codigo) LEFT JOIN alergenico c ON c.codigo = x.codigo),
    a.outra
  FROM producao_ticket_item ti
  JOIN producao_ticket t ON t.id = ti.ticket_id
  JOIN pedido_rodada r ON r.id = t.rodada_id
  JOIN loja_pedido lp ON lp.pedido_id = r.pedido_id
  JOIN clube_membro_alergia a ON a.conta_id = lp.conta_id
  WHERE ti.id = ANY (p_itens[1:2000])
    AND t.criado_em > clock_timestamp() - interval '12 hours'
    AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = r.pedido_id)
    AND clube_membro_ativo(lp.conta_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pedido_item_para_quem q WHERE q.pedido_item_id = ti.pedido_item_id AND q.para = 'outra')
$$;
COMMENT ON FUNCTION producao_alertas_de_alergia(bigint[]) IS 'Clube (0072, H33 e H91): o alerta de alergia dos itens dos tickets em andamento (só os nomes das alergias). Só a gestão (telas da produção).';

-- 2a. A entrada no Clube que espera a conferência, para a cópia dos dados da própria conta (revisão do PR 404, item 3): o
--     cadastro guardado (CPF cifrado; a loja decifra só para o titular), quando pediu. A loja não lê as tabelas da entrada.
CREATE FUNCTION clube_entrada_da_conta(p_conta integer)
RETURNS TABLE (pedida_em timestamptz, cpf_cifrado text, nascimento date, cep text, endereco jsonb, ofertas boolean, alergenicos text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.pedida_em, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas, d.alergenicos, d.outra
  FROM clube_entrada_conferencia c JOIN clube_entrada_conferencia_dados d ON d.conferencia_id = c.id
  WHERE c.conta_id = p_conta
  ORDER BY c.id
$$;
REVOKE ALL ON FUNCTION clube_entrada_da_conta(integer) FROM PUBLIC;

-- 3. A cópia dos dados (H24): o evento, sem o dado.
ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram',
  'endereco_mudou', 'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
  'apagada', 'clube_entrou', 'clube_saiu', 'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram',
  'alergias_retiradas', 'clube_recusado', 'clube_conferencia', 'clube_liberado', 'clube_entrada_recusada', 'copia_baixada'));

-- As permissões (o papeis.ts reaplica a cada implantação, pelas listas de papeis-regras.ts): a escolha, só a loja insere (e
-- lê, para a cópia dos dados); o alerta, só a gestão lê.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON pedido_item_para_quem FROM erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pedido_item_para_quem_limpeza FROM erp_app;
    REVOKE EXECUTE ON FUNCTION pedido_item_para_quem_limpar(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON pedido_item_para_quem FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION producao_alertas_de_alergia(bigint[]) FROM erp_worker;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pedido_item_para_quem_limpeza FROM erp_worker;
    GRANT EXECUTE ON FUNCTION pedido_item_para_quem_limpar(integer) TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT SELECT, INSERT ON pedido_item_para_quem TO erp_loja;
    -- A cópia dos dados (H24) lê os aceites da própria conta e a entrada no Clube que espera a conferência.
    GRANT SELECT ON cliente_aceite TO erp_loja;
    GRANT EXECUTE ON FUNCTION clube_entrada_da_conta(integer) TO erp_loja;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION producao_alertas_de_alergia(bigint[]) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN REVOKE EXECUTE ON FUNCTION clube_entrada_da_conta(integer) FROM erp_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN REVOKE EXECUTE ON FUNCTION clube_entrada_da_conta(integer) FROM erp_worker; END IF;
END $$;
