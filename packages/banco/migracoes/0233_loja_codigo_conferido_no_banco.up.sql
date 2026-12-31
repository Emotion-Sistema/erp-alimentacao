-- Segurança S10a do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S10a; M1 da revisão do PR 470; opção 1
-- aprovada pelo coordenador, em 2 PRs). Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo: a loja tinha INSERT e UPDATE em `cliente_codigo` e conferia o código em TypeScript; o banco (loja_conta_entrar) recebia
-- só o NÚMERO da linha do código. A loja invadida gravava (ou reabria) uma linha para o e-mail de qualquer cliente e entrava na
-- conta dele, sem código nenhum.
-- A correção (primeira parte; a segunda, a S10b, tira o sorteio e o envio da loja). ATENÇÃO: enquanto a loja sorteia o
-- código (loja_codigo_gravar), a loja invadida ainda entra em qualquer conta: o M1 continua aberto até o S10b.
--   - o banco confere o código, em duas etapas (o desenho da 0079, decisão 0061; revisão do PR 815, B2):
--     1. `loja_conta_tentar(email, codigo, aparelho)` grava a tentativa (o resumo calculado aqui) e conta o erro, sem dizer o
--        resultado; só em READ COMMITTED e uma por transação;
--     2. `loja_conta_entrar(tentativa, email, segredo, ...)`, em OUTRA transação, só responde pela tentativa já gravada de vez
--        por uma transação anterior (`criada_xid` e `pg_xact_status`). Desfazer a transação não apaga tentativa nem erro: a
--        loja invadida não acha o código chutando dentro de uma transação que depois desfaz;
--   - os erros contam no próprio código, separados (revisão do PR 815, B1; decisão 0053, item 12 e H22): `erros_de_fora`
--     (de outro aparelho ou sem aparelho) e `erros_do_aparelho` (do aparelho que pediu), cada um com teto de 5. Com 5 erros de
--     fora, o código não vale mais para quem está fora, mas continua valendo no aparelho em que foi pedido: um estranho não
--     impede a dona de entrar;
--   - compara com os 2 últimos códigos que saíram para o e-mail (os do aparelho, se ele pediu um que ainda vale); a função
--     antiga, pelo número da linha, sai;
--   - a loja não lê, não grava e não apaga mais `cliente_codigo` nem as tentativas: só pelas funções estreitas abaixo;
--   - limite conhecido (decisão do coordenador, opção b): com um código válido, o "Entrar" ainda diz se o e-mail precisa de
--     cadastro; isso fecha na S10b, quando a loja deixa de ver qualquer código.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para PUBLIC (a loja recebe pelas regras de permissão).
-- Nada se apaga (RC-17); a volta desfaz exatamente (as colunas dos erros e as tentativas saem; a função antiga volta igual à
-- da 0133).

SET LOCAL lock_timeout = '5s';

ALTER TABLE cliente_codigo
  ADD COLUMN erros_de_fora smallint NOT NULL DEFAULT 0 CHECK (erros_de_fora BETWEEN 0 AND 5),
  ADD COLUMN erros_do_aparelho smallint NOT NULL DEFAULT 0 CHECK (erros_do_aparelho BETWEEN 0 AND 5);

-- As tentativas do "Entrar" (como as do código do funcionário, 0079): o e-mail e o aparelho (resumos), o código que bateu
-- (nunca mostrado à loja), o que a tentativa achou e o resultado, dado na segunda etapa. Só de inserção, fora o resultado.
CREATE TABLE cliente_codigo_tentativa (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_resumo bytea NOT NULL,
  aparelho_resumo bytea,
  criada_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criada_xid   xid8 NOT NULL DEFAULT pg_current_xact_id(),
  codigo_id    bigint REFERENCES cliente_codigo (id) ON DELETE SET NULL,
  achou        text NOT NULL CHECK (achou IN ('certo', 'errado', 'vencido')),
  resultado    text NOT NULL DEFAULT 'pendente' CHECK (resultado IN ('pendente', 'entrou', 'precisa_cadastro', 'errado', 'vencido')),
  avaliada_em  timestamptz,
  CONSTRAINT cliente_codigo_tentativa_avaliada CHECK ((resultado = 'pendente') = (avaliada_em IS NULL))
);
CREATE INDEX cliente_codigo_tentativa_quando ON cliente_codigo_tentativa (criada_em);
CREATE INDEX cliente_codigo_tentativa_do_email ON cliente_codigo_tentativa (email_resumo, criada_em);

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
  DELETE FROM cliente_codigo_tentativa WHERE criada_em < now() - interval '1 day';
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
  DELETE FROM cliente_codigo_tentativa
  WHERE email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.email = p_email);
  DELETE FROM cliente_codigo
  WHERE email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.email = p_email)
$$;
REVOKE ALL ON FUNCTION loja_codigos_da_conta_apagada(text) FROM PUBLIC;

-- Primeira etapa do "Entrar": grava a tentativa e conta o erro, sem dizer o resultado (revisão do PR 815, B2). Só em READ
-- COMMITTED (em REPEATABLE READ a conta abaixo veria o banco de antes da trava) e uma tentativa por transação. O nulo e o
-- formato errado são recusados antes da tabela (L6).
CREATE FUNCTION loja_conta_tentar(p_email text, p_codigo text, p_aparelho text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_er bytea;
  v_ap bytea;
  v_do_aparelho boolean;
  v_validos bigint[];
  v_certo bigint;
  v_achou text;
  v_id bigint;
BEGIN
  IF p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 254 OR p_codigo IS NULL OR p_codigo !~ '^[0-9]{6}$'
     OR (p_aparelho IS NOT NULL AND p_aparelho !~ '^[A-Za-z0-9_-]{43}$') THEN
    RAISE EXCEPTION 'Tentativa de entrada com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A tentativa de entrada só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM cliente_codigo_tentativa t WHERE t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Uma tentativa de entrada por transação.' USING ERRCODE = 'check_violation';
  END IF;
  v_er := sha256(convert_to('email:' || p_email, 'UTF8'));
  -- A mesma trava do código (uma tentativa por e-mail de cada vez): a conta abaixo vê os erros já gravados.
  PERFORM pg_advisory_xact_lock(hashtext('cliente_codigo:' || encode(v_er, 'hex')));
  v_ap := CASE WHEN p_aparelho IS NOT NULL THEN sha256(convert_to('aparelho:' || p_aparelho, 'UTF8')) END;
  v_do_aparelho := v_ap IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_codigo c WHERE c.email_resumo = v_er AND c.aparelho_resumo = v_ap
                                                  AND c.usado_em IS NULL AND c.expira_em > now());
  -- Os 2 últimos códigos que saíram (do aparelho, se ele pediu um que vale), dos que ainda valem para ESTA tentativa: do
  -- aparelho que pediu, com menos de 5 erros do aparelho; de fora, com menos de 5 erros de fora (B1).
  SELECT array_agg(x.id) INTO v_validos FROM (
    SELECT c.id, c.usado_em, c.expira_em, c.aparelho_resumo, c.erros_de_fora, c.erros_do_aparelho FROM cliente_codigo c
    WHERE c.email_resumo = v_er AND (NOT v_do_aparelho OR c.aparelho_resumo = v_ap) AND c.expira_em > c.criado_em + interval '1 second'
    ORDER BY c.id DESC LIMIT 2) x
  WHERE x.usado_em IS NULL AND x.expira_em > now()
    AND CASE WHEN x.aparelho_resumo = v_ap THEN x.erros_do_aparelho < 5 ELSE x.erros_de_fora < 5 END;
  IF v_validos IS NULL THEN
    v_achou := 'vencido';
  ELSE
    SELECT c.id INTO v_certo FROM cliente_codigo c
    WHERE c.id = ANY (v_validos) AND c.codigo_resumo = sha256(convert_to('codigo:' || p_email || ':' || p_codigo, 'UTF8'));
    IF v_certo IS NULL THEN
      v_achou := 'errado';
      -- O erro conta em cada código que valia, do lado de quem tentou (do aparelho que pediu, ou de fora).
      UPDATE cliente_codigo SET erros_do_aparelho = erros_do_aparelho + 1 WHERE id = ANY (v_validos) AND aparelho_resumo = v_ap;
      UPDATE cliente_codigo SET erros_de_fora = erros_de_fora + 1 WHERE id = ANY (v_validos) AND aparelho_resumo IS DISTINCT FROM v_ap;
    ELSE
      v_achou := 'certo';
    END IF;
  END IF;
  INSERT INTO cliente_codigo_tentativa (email_resumo, aparelho_resumo, codigo_id, achou) VALUES (v_er, v_ap, v_certo, v_achou)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION loja_conta_tentar(text, text, text) FROM PUBLIC;

-- Segunda etapa, em OUTRA transação: só responde pela tentativa deste e-mail, ainda sem resultado e já gravada de vez por uma
-- transação anterior. situacao: 'entrou', 'precisa_cadastro' (código certo, e-mail sem conta, sem o cadastro; o código não é
-- gasto), 'codigo_errado' ou 'codigo_vencido' (nenhum código que valha, ou a tentativa que não serve).
CREATE FUNCTION loja_conta_entrar(p_tentativa bigint, p_email text, p_segredo text, p_dias integer, p_nome text, p_telefone text,
                                  p_versao_aceite text)
RETURNS TABLE (situacao text, conta_id integer, expira_em timestamptz, criada boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  t cliente_codigo_tentativa%ROWTYPE;
  v_conta integer;
  v_criada boolean := false;
  v_expira timestamptz;
BEGIN
  IF p_segredo IS NULL OR p_segredo !~ '^[A-Za-z0-9_-]{43}$' OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 90 OR p_email IS NULL
     OR p_tentativa IS NULL THEN
    RAISE EXCEPTION 'Entrada da conta com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A entrada da conta só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM cliente_codigo_tentativa x
  WHERE x.id = p_tentativa AND x.email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN QUERY SELECT 'codigo_vencido'::text, NULL::integer, NULL::timestamptz, false;
    RETURN;
  END IF;
  IF t.achou = 'errado' THEN
    UPDATE cliente_codigo_tentativa SET resultado = 'errado', avaliada_em = now() WHERE id = t.id;
    RETURN QUERY SELECT 'codigo_errado'::text, NULL::integer, NULL::timestamptz, false;
    RETURN;
  END IF;
  -- O código certo ainda vale (ninguém o usou entre as duas etapas)?
  IF t.achou = 'vencido' OR NOT EXISTS (SELECT 1 FROM cliente_codigo c WHERE c.id = t.codigo_id AND c.usado_em IS NULL AND c.expira_em > now()) THEN
    UPDATE cliente_codigo_tentativa SET resultado = 'vencido', avaliada_em = now() WHERE id = t.id;
    RETURN QUERY SELECT 'codigo_vencido'::text, NULL::integer, NULL::timestamptz, false;
    RETURN;
  END IF;
  PERFORM 1 FROM cliente_codigo c WHERE c.id = t.codigo_id FOR UPDATE;
  SELECT d.conta_id INTO v_conta FROM cliente_dados d WHERE d.email = p_email;
  IF v_conta IS NULL THEN
    IF p_nome IS NULL THEN
      UPDATE cliente_codigo_tentativa SET resultado = 'precisa_cadastro', avaliada_em = now() WHERE id = t.id;
      RETURN QUERY SELECT 'precisa_cadastro'::text, NULL::integer, NULL::timestamptz, false;
      RETURN;
    END IF;
    INSERT INTO cliente_conta DEFAULT VALUES RETURNING id INTO v_conta;
    INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (v_conta, p_nome, p_email, p_telefone);
    INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (v_conta, 'conta', p_versao_aceite);
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'criada');
    v_criada := true;
  END IF;
  UPDATE cliente_codigo SET usado_em = now() WHERE id = t.codigo_id AND usado_em IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O código foi usado ao mesmo tempo por outra entrada.' USING ERRCODE = 'serialization_failure';
  END IF;
  UPDATE cliente_codigo_tentativa SET resultado = 'entrou', avaliada_em = now() WHERE id = t.id;
  INSERT INTO cliente_sessao (conta_id, resumo, expira_em)
  VALUES (v_conta, sha256(convert_to(p_segredo, 'UTF8')), now() + make_interval(days => p_dias))
  RETURNING cliente_sessao.expira_em INTO v_expira;
  RETURN QUERY SELECT 'entrou'::text, v_conta, v_expira, v_criada;
END $$;
REVOKE ALL ON FUNCTION loja_conta_entrar(bigint, text, text, integer, text, text, text) FROM PUBLIC;

-- A antiga, pelo número da linha do código (o furo), sai.
DROP FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text);

-- As funções novas são só da loja (as regras de permissão dão a ela): a gestão e o worker não executam (o privilégio padrão do
-- dono daria).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(bigint, text, text, integer, text, text, text), loja_conta_tentar(text, text, text), loja_codigo_gravar(text, text, text, integer),
      loja_codigo_nao_saiu(bigint), loja_codigo_do_aparelho(text, text), loja_codigos_da_conta_apagada(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_conta_entrar(bigint, text, text, integer, text, text, text), loja_conta_tentar(text, text, text), loja_codigo_gravar(text, text, text, integer),
      loja_codigo_nao_saiu(bigint), loja_codigo_do_aparelho(text, text), loja_codigos_da_conta_apagada(text) FROM erp_worker;
  END IF;
END $$;
