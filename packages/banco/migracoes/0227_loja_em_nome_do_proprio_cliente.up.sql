-- Segurança S8e do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8e; achado da revisão do PR 778).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava, só pelo número, em nome de OUTRO cliente:
--   - `cliente_aceite`: um consentimento (LGPD) que ele não deu (as alergias, as ofertas, o Clube);
--   - `cliente_evento`: um registro da conta dele que ele não fez;
--   - `cliente_convenio_pedido`: um pedido de vínculo com convênio em nome dele;
--   - `clube_ofertas_inscricao_fim`: o fim das ofertas no celular dele;
--   - `loja_aviso_inscricao_fim`: o fim dos avisos do pedido dele.
-- A correção, a mesma regra da S8b ("só em nome do cliente da sessão desta transação"): a loja só grava estas linhas para a
-- conta da sessão cujo segredo ela tem NESTA transação (`erp.loja_sessao`; a sessão vale, ou terminou nesta transação:
-- `encerrada_em = now()`). O aviso do pedido tem dono pelo pedido: também vale o segredo do link dele nesta transação
-- (`erp.loja_link`, o da 0215), que é como o "Parar os avisos" da página do pedido funciona (também para o convidado).
-- O mesmo furo por função ou gatilho de dono (B1 da revisão do PR 797):
--   - `clube_entrada_conferir(<conta da vítima>, ...)`, chamada direto pela loja, gravava os aceites, o evento e as alergias e
--     punha a vítima no Clube: agora a função exige a sessão da conta nesta transação (só a loja a executa);
--   - `clube_ofertas_inscricao`: a loja inseria uma inscrição com o `endpoint_resumo` lido da vítima, e o gatilho do dono
--     gravava o fim `outra_conta` na inscrição dela: agora a inserção da loja exige a sessão da conta (a da linha) e o resumo
--     do próprio `endpoint` enviado.
-- As outras funções do banco que gravam essas linhas (entrar, o descadastro das ofertas) já recebem o segredo da sessão; o
-- worker e a gestão gravam em outro papel.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente as funções e os seis gatilhos e devolve a clube_entrada_conferir de antes.

SET LOCAL lock_timeout = '5s';

-- A sessão da conta cujo segredo a loja pôs NESTA transação (vale, ou terminou nesta transação). Só para as funções do dono.
CREATE FUNCTION loja_sessao_da_conta_nesta_transacao(p_conta integer) RETURNS bigint LANGUAGE sql STABLE
  SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id FROM cliente_sessao s
  WHERE current_setting('erp.loja_sessao', true) ~ '^[A-Za-z0-9_-]{43}$'
    AND s.resumo = sha256(convert_to(current_setting('erp.loja_sessao', true), 'UTF8')) AND s.conta_id = p_conta
    AND s.expira_em > now() AND (s.encerrada_em IS NULL OR s.encerrada_em = now())
$$;
REVOKE ALL ON FUNCTION loja_sessao_da_conta_nesta_transacao(integer) FROM PUBLIC;

CREATE FUNCTION loja_em_nome_do_proprio_cliente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := to_jsonb(NEW);
  v_conta integer;
  v_pedido integer;
  v_link text := current_setting('erp.loja_link', true);
BEGIN
  IF TG_TABLE_NAME IN ('cliente_aceite', 'cliente_evento', 'cliente_convenio_pedido') THEN
    v_conta := (d ->> 'conta_id')::integer;
  ELSIF TG_TABLE_NAME = 'clube_ofertas_inscricao' THEN
    -- A inscrição nova (B1 da revisão do PR 797): a sessão da linha é a desta transação, e o resumo é o do endereço enviado
    -- (com o resumo de outro aparelho, o gatilho do dono encerraria a inscrição de outra conta).
    IF (d ->> 'sessao_id')::bigint IS DISTINCT FROM loja_sessao_da_conta_nesta_transacao((d ->> 'conta_id')::integer)
       OR NEW.endpoint IS NULL OR NEW.endpoint_resumo IS DISTINCT FROM sha256(convert_to('loja-aviso:' || NEW.endpoint, 'UTF8')) THEN
      RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'clube_ofertas_inscricao_fim' THEN
    SELECT i.conta_id INTO v_conta FROM clube_ofertas_inscricao i WHERE i.id = (d ->> 'inscricao_id')::bigint;
  ELSE
    SELECT s.conta_id, i.loja_pedido_id INTO v_conta, v_pedido
    FROM loja_aviso_inscricao i LEFT JOIN cliente_sessao s ON s.id = i.sessao_id WHERE i.id = (d ->> 'inscricao_id')::bigint;
    -- O link do pedido desta transação (o "Parar os avisos" da página do pedido).
    IF v_link IS NOT NULL AND v_link <> '' AND length(v_link) <= 200
       AND EXISTS (SELECT 1 FROM loja_pedido_link l WHERE l.loja_pedido_id = v_pedido
                     AND l.resumo = sha256(convert_to('loja-acompanhar:' || v_link, 'UTF8'))) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF v_conta IS NULL OR loja_sessao_da_conta_nesta_transacao(v_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_em_nome_do_proprio_cliente() FROM PUBLIC;

CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_aceite
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_evento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_convenio_pedido
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
-- Na inscrição das ofertas, antes do gatilho do dono (clube_ofertas_inscricao_confere, que encerra a inscrição de outra conta
-- no mesmo aparelho): os gatilhos BEFORE disparam em ordem alfabética.
CREATE TRIGGER clube_ofertas_inscricao_a_loja_em_nome BEFORE INSERT ON clube_ofertas_inscricao
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON clube_ofertas_inscricao_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON loja_aviso_inscricao_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();

-- A entrada no Clube (B1 da revisão do PR 797): a mesma função, com a sessão da conta exigida logo no começo.
CREATE OR REPLACE FUNCTION public.clube_entrada_conferir(p_conta integer, p_cpf_resumo text, p_cpf_cifrado text, p_nascimento date, p_cep text, p_endereco jsonb, p_ofertas boolean, p_alergenicos text[], p_outra boolean, p_aceite_clube text, p_aceite_ofertas text, p_aceite_alergias text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_tel text;
  v_end text;
  v_id bigint;
BEGIN
  -- Só em nome do cliente da sessão desta transação (Segurança S8e, B1 da revisão do PR 797): só a loja executa esta função,
  -- e chamada direto com o número de outra conta ela gravava os aceites, o evento e as alergias e punha a vítima no Clube.
  IF loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RAISE EXCEPTION 'Conta apagada ou inexistente: não entra no Clube.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NOT NULL THEN
    RAISE EXCEPTION 'A conta já é do Clube.' USING ERRCODE = 'unique_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_entrada_conferencia e WHERE e.conta_id = p_conta
             AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = e.id)) THEN
    RETURN 'em_conferencia';
  END IF;
  -- Com o Clube desligado ninguém entra (H6), nem chamando a função direto (revisão 2 do PR 396, item 1).
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'O Clube está desligado: ninguém entra agora.' USING ERRCODE = 'check_violation', HINT = 'clube_desligado';
  END IF;
  -- Os aceites valem desde já, também para a entrada que fica para conferir (liberada, ela entra com eles). O do Clube é
  -- obrigatório; o das alergias, obrigatório com alergias (e só com elas); o das ofertas, só se marcou. Cada um na versão
  -- que vale agora (revisão 2 do PR 396, item 2).
  IF p_aceite_clube IS NULL OR (p_alergenicos IS NOT NULL) <> (p_aceite_alergias IS NOT NULL) OR p_ofertas <> (p_aceite_ofertas IS NOT NULL) THEN
    RAISE EXCEPTION 'Entrada no Clube sem o aceite: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_aceite_clube <> clube_versao_do_aceite('clube')
     OR p_aceite_alergias IS DISTINCT FROM (CASE WHEN p_alergenicos IS NULL THEN NULL ELSE clube_versao_do_aceite('alergias') END)
     OR p_aceite_ofertas IS DISTINCT FROM (CASE WHEN p_ofertas THEN clube_versao_do_aceite('ofertas') END) THEN
    RAISE EXCEPTION 'Entrada no Clube com um aceite de outra versão: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'aceite_antigo';
  END IF;
  INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'clube', p_aceite_clube);
  IF p_aceite_ofertas IS NOT NULL THEN
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'ofertas', p_aceite_ofertas);
  END IF;
  IF p_alergenicos IS NOT NULL THEN
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (p_conta, 'alergias', p_aceite_alergias);
  END IF;
  SELECT clube_telefone_para_comparar(d.telefone) INTO v_tel FROM cliente_dados d WHERE d.conta_id = p_conta;
  v_end := clube_endereco_para_comparar(p_cep, p_endereco);
  PERFORM clube_entrada_travar(p_cpf_resumo, p_nascimento, v_end, v_tel);
  WITH outras AS (
    SELECT d.conta_id,
           array_remove(ARRAY[CASE WHEN d.cpf_resumo = p_cpf_resumo THEN 'cpf' END,
                              CASE WHEN d.nascimento = p_nascimento THEN 'nascimento' END,
                              CASE WHEN clube_endereco_para_comparar(d.cep, d.endereco) = v_end THEN 'endereco' END,
                              CASE WHEN clube_telefone_para_comparar(c.telefone) = v_tel THEN 'telefone' END], NULL) AS criterios
    FROM clube_membro_dados d
    JOIN cliente_dados c ON c.conta_id = d.conta_id
    WHERE d.conta_id <> p_conta
      AND EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = d.conta_id AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id))
  ), batidas AS (
    SELECT o.conta_id, o.criterios FROM outras o
    WHERE 'cpf' = ANY (o.criterios) OR cardinality(o.criterios) >= 2
    ORDER BY o.conta_id LIMIT 20
  ), e AS (
    INSERT INTO clube_entrada_conferencia (conta_id) SELECT p_conta WHERE EXISTS (SELECT 1 FROM batidas) RETURNING id
  ), f AS (
    INSERT INTO clube_entrada_conferencia_conta (conferencia_id, conta_id, criterios) SELECT e.id, b.conta_id, b.criterios FROM e, batidas b RETURNING 1
  ), g AS (
    INSERT INTO clube_entrada_conferencia_dados (conferencia_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas, alergenicos, outra, telefone_para_comparar)
    SELECT e.id, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas, p_alergenicos, CASE WHEN p_alergenicos IS NULL THEN NULL ELSE coalesce(p_outra, false) END, v_tel FROM e
    RETURNING 1
  )
  SELECT e.id INTO v_id FROM e WHERE (SELECT count(*) FROM f) > 0 AND (SELECT count(*) FROM g) = 1;
  IF v_id IS NOT NULL THEN
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (p_conta, 'clube_conferencia');
    RETURN 'conferir';
  END IF;
  -- Nada bateu: entra (com as travas ainda seguras, ninguém com os mesmos dados entra junto). O CPF único do cadastro não
  -- dispara aqui: toda gravação nele passa por esta função ou pela liberação, as duas com a trava do CPF e a comparação.
  INSERT INTO clube_membro (conta_id) VALUES (p_conta);
  INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
  VALUES (p_conta, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas);
  IF p_alergenicos IS NOT NULL THEN
    INSERT INTO clube_membro_alergia (conta_id, alergenicos, outra) VALUES (p_conta, p_alergenicos, coalesce(p_outra, false));
  END IF;
  INSERT INTO cliente_evento (conta_id, tipo) VALUES (p_conta, 'clube_entrou');
  RETURN 'livre';
END $function$;
