-- Volta da 0227 (Segurança S8e): devolve a clube_entrada_conferir de antes e tira exatamente os seis gatilhos e as duas
-- funções, sem tocar em dado. Com a volta, a loja pública
-- volta a poder gravar o aceite, o registro, o pedido de convênio e o fim das ofertas e dos avisos de outro cliente: só para
-- desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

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


DROP TRIGGER loja_em_nome_do_proprio_cliente ON loja_aviso_inscricao_fim;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON clube_ofertas_inscricao_fim;
DROP TRIGGER clube_ofertas_inscricao_a_loja_em_nome ON clube_ofertas_inscricao;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_convenio_pedido;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_evento;
DROP TRIGGER loja_em_nome_do_proprio_cliente ON cliente_aceite;
DROP FUNCTION loja_em_nome_do_proprio_cliente();
DROP FUNCTION loja_sessao_da_conta_nesta_transacao(integer);
