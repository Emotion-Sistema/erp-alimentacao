-- Segurança S10a do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S10a; M1 da revisão do PR 470; opção 1
-- aprovada pelo coordenador, em 2 PRs). Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo: a loja tinha INSERT e UPDATE em `cliente_codigo` e conferia o código em TypeScript; o banco (loja_conta_entrar) recebia
-- só o NÚMERO da linha do código. A loja invadida gravava (ou reabria) uma linha para o e-mail de qualquer cliente e entrava na
-- conta dele, sem código nenhum.
-- A correção (primeira parte; a segunda, a S10b, tira o sorteio e o envio da loja):
--   - o banco confere o código: `loja_conta_entrar(email, codigo, aparelho, ...)` recebe o código em TEXTO, calcula o resumo,
--     compara com os 2 últimos códigos que saíram para o e-mail (os do aparelho, se ele pediu um que ainda vale), conta os erros
--     no próprio código (5 erros e ele não vale mais) e marca o código como usado; a antiga, pelo número da linha, sai;
--   - a loja não lê, não grava e não apaga mais `cliente_codigo`: grava o código novo, marca o que não saiu e apaga os da conta
--     apagada só pelas funções estreitas abaixo (o resumo é calculado no banco);
--   - limite conhecido (decisão do coordenador, opção b): com um código válido, o "Entrar" ainda diz se o e-mail precisa de
--     cadastro; isso fecha na S10b, quando a loja deixa de ver qualquer código.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para PUBLIC (a loja recebe pelas regras de permissão).
-- Nada se apaga (RC-17); a volta desfaz exatamente (a coluna dos erros sai; a função antiga volta igual à da 0133).

SET LOCAL lock_timeout = '5s';

ALTER TABLE cliente_codigo ADD COLUMN erros smallint NOT NULL DEFAULT 0 CHECK (erros BETWEEN 0 AND 5);

-- O código novo (o "Pedir código"): o banco calcula os resumos; apaga os de mais de um dia (como o código fazia).
CREATE FUNCTION loja_codigo_gravar(p_email text, p_codigo text, p_aparelho text, p_minutos integer) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id bigint;
BEGIN
  IF p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 254 OR p_codigo !~ '^[0-9]{6}$' OR p_aparelho !~ '^[A-Za-z0-9_-]{43}$'
     OR p_minutos NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Código de entrada com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM cliente_codigo WHERE criado_em < now() - interval '1 day';
  INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em)
  VALUES (sha256(convert_to('email:' || p_email, 'UTF8')), sha256(convert_to('codigo:' || p_email || ':' || p_codigo, 'UTF8')),
          sha256(convert_to('aparelho:' || p_aparelho, 'UTF8')), now() + make_interval(mins => p_minutos))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION loja_codigo_gravar(text, text, text, integer) FROM PUBLIC;

-- O e-mail não saiu: o código acabado de gravar vence na hora (não ocupa uma das 2 vagas). Só o gravado há menos de 5 minutos.
CREATE FUNCTION loja_codigo_nao_saiu(p_id bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE cliente_codigo SET expira_em = criado_em + interval '1 millisecond'
  WHERE id = p_id AND usado_em IS NULL AND criado_em > now() - interval '5 minutes'
$$;
REVOKE ALL ON FUNCTION loja_codigo_nao_saiu(bigint) FROM PUBLIC;

-- O aparelho pediu um código para o e-mail que ainda vale? (só sim ou não; decide os limites de tentativa do "Entrar").
CREATE FUNCTION loja_codigo_do_aparelho(p_email text, p_aparelho text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_aparelho ~ '^[A-Za-z0-9_-]{43}$' AND EXISTS (
    SELECT 1 FROM cliente_codigo c
    WHERE c.email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND c.aparelho_resumo = sha256(convert_to('aparelho:' || p_aparelho, 'UTF8'))
      AND c.usado_em IS NULL AND c.expira_em > now())
$$;
REVOKE ALL ON FUNCTION loja_codigo_do_aparelho(text, text) FROM PUBLIC;

-- Os códigos do e-mail de uma conta apagada (a exclusão, LGPD): só quando o e-mail já não tem conta.
CREATE FUNCTION loja_codigos_da_conta_apagada(p_email text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM cliente_codigo
  WHERE email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.email = p_email)
$$;
REVOKE ALL ON FUNCTION loja_codigos_da_conta_apagada(text) FROM PUBLIC;

-- A entrada pelo código em texto. situacao: 'entrou', 'precisa_cadastro' (código certo, e-mail sem conta, sem o cadastro),
-- 'codigo_errado' (o erro conta nos códigos que ainda valiam) ou 'codigo_vencido' (nenhum código que valha).
CREATE FUNCTION loja_conta_entrar(p_email text, p_codigo text, p_aparelho text, p_segredo text, p_dias integer, p_nome text, p_telefone text,
                                  p_versao_aceite text)
RETURNS TABLE (situacao text, conta_id integer, expira_em timestamptz, criada boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_er bytea;
  v_ap bytea;
  v_do_aparelho boolean;
  v_validos bigint[];
  v_certo bigint;
  v_conta integer;
  v_criada boolean := false;
  v_expira timestamptz;
BEGIN
  IF p_segredo IS NULL OR p_segredo !~ '^[A-Za-z0-9_-]{43}$' OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 90 OR p_email IS NULL THEN
    RAISE EXCEPTION 'Entrada da conta com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  v_er := sha256(convert_to('email:' || p_email, 'UTF8'));
  -- A mesma trava do código (uma entrada por e-mail de cada vez).
  PERFORM pg_advisory_xact_lock(hashtext('cliente_codigo:' || encode(v_er, 'hex')));
  v_ap := CASE WHEN p_aparelho ~ '^[A-Za-z0-9_-]{43}$' THEN sha256(convert_to('aparelho:' || p_aparelho, 'UTF8')) END;
  v_do_aparelho := v_ap IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_codigo c WHERE c.email_resumo = v_er AND c.aparelho_resumo = v_ap
                                                  AND c.usado_em IS NULL AND c.expira_em > now());
  -- Os 2 últimos códigos que saíram (do aparelho, se ele pediu um que vale), dos que ainda valem e têm menos de 5 erros.
  SELECT array_agg(x.id) INTO v_validos FROM (
    SELECT c.id, c.usado_em, c.expira_em, c.erros FROM cliente_codigo c
    WHERE c.email_resumo = v_er AND (NOT v_do_aparelho OR c.aparelho_resumo = v_ap) AND c.expira_em > c.criado_em + interval '1 second'
    ORDER BY c.id DESC LIMIT 2) x
  WHERE x.usado_em IS NULL AND x.expira_em > now() AND x.erros < 5;
  IF v_validos IS NULL THEN
    RETURN QUERY SELECT 'codigo_vencido'::text, NULL::integer, NULL::timestamptz, false;
    RETURN;
  END IF;
  SELECT c.id INTO v_certo FROM cliente_codigo c
  WHERE c.id = ANY (v_validos) AND p_codigo ~ '^[0-9]{6}$'
    AND c.codigo_resumo = sha256(convert_to('codigo:' || p_email || ':' || p_codigo, 'UTF8'))
  FOR UPDATE;
  IF v_certo IS NULL THEN
    -- O erro conta em cada código que valia (5 erros e ele não serve mais).
    UPDATE cliente_codigo SET erros = erros + 1 WHERE id = ANY (v_validos);
    RETURN QUERY SELECT 'codigo_errado'::text, NULL::integer, NULL::timestamptz, false;
    RETURN;
  END IF;
  SELECT d.conta_id INTO v_conta FROM cliente_dados d WHERE d.email = p_email;
  IF v_conta IS NULL THEN
    IF p_nome IS NULL THEN
      RETURN QUERY SELECT 'precisa_cadastro'::text, NULL::integer, NULL::timestamptz, false;
      RETURN;
    END IF;
    INSERT INTO cliente_conta DEFAULT VALUES RETURNING id INTO v_conta;
    INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (v_conta, p_nome, p_email, p_telefone);
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (v_conta, 'conta', p_versao_aceite);
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'criada');
    v_criada := true;
  END IF;
  UPDATE cliente_codigo SET usado_em = now() WHERE id = v_certo;
  INSERT INTO cliente_sessao (conta_id, resumo, expira_em)
  VALUES (v_conta, sha256(convert_to(p_segredo, 'UTF8')), now() + make_interval(days => p_dias))
  RETURNING cliente_sessao.expira_em INTO v_expira;
  RETURN QUERY SELECT 'entrou'::text, v_conta, v_expira, v_criada;
END $$;
REVOKE ALL ON FUNCTION loja_conta_entrar(text, text, text, text, integer, text, text, text) FROM PUBLIC;

-- A antiga, pelo número da linha do código (o furo), sai.
DROP FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text);

-- As funções novas são só da loja (as regras de permissão dão a ela): a gestão e o worker não executam (o privilégio padrão do
-- dono daria).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(text, text, text, text, integer, text, text, text), loja_codigo_gravar(text, text, text, integer),
      loja_codigo_nao_saiu(bigint), loja_codigo_do_aparelho(text, text), loja_codigos_da_conta_apagada(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(text, text, text, text, integer, text, text, text), loja_codigo_gravar(text, text, text, integer),
      loja_codigo_nao_saiu(bigint), loja_codigo_do_aparelho(text, text), loja_codigos_da_conta_apagada(text) FROM erp_worker;
  END IF;
END $$;
