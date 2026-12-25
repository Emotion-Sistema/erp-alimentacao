-- Portão 3, revisão de segurança da área pública, achado M1 (LGPD): o papel da loja (erp_loja), o único processo exposto à
-- internet, lia, mudava e apagava os dados pessoais de TODAS as contas (cliente_dados, clube_membro_dados com o CPF cifrado,
-- clube_membro_alergia, dado de saúde) e podia criar ou trocar a conta de uma sessão (cliente_sessao). Uma falha que desse
-- SQL na loja levava tudo e deixava entrar em qualquer conta.
--
-- Daqui em diante a loja chega a esses dados SÓ por funções estreitas (SECURITY DEFINER, caminho de busca fixo, nenhuma para
-- PUBLIC), que recebem o SEGREDO da sessão do aparelho (o cookie), calculam o resumo dentro do banco e mexem só na conta
-- daquela sessão (o mesmo desenho de clube_entrada_da_sessao, da 0106, e das totem_conta_*, da 0124). Um segredo inventado
-- não acha conta nenhuma. As permissões de tabela da loja ficam em packages/banco/src/papeis-regras.ts (aplicadas a cada
-- implantação); aqui elas também saem na hora, para não esperar a implantação.
--
--   - entrar: a conta nova, os dados, o aceite e a sessão nascem só por loja_conta_entrar (com um código de entrada do mesmo
--     e-mail, ainda valendo e não usado). A loja não insere mais sessão nem conta, e da sessão só pode gravar o fim
--     (gatilho abaixo: nenhuma sessão troca de conta nem de resumo, para ninguém);
--   - a conta: ler (loja_conta_dados), mudar nome e telefone, guardar endereço e carrinho, apagar os dados (exclusão a pedido);
--   - o Clube: ler o cadastro e as alergias (com o CPF cifrado, que a loja decifra só para o titular), mudar endereço e
--     ofertas, guardar ou tirar as alergias, apagar ao sair do Clube, e se a conta tem alergia (o "Pagar" e a mesa);
--   - pagar na entrega: o pedido aberto e a suspensão da conta (pelo telefone dela) viram sim ou não, sem a loja ler o
--     telefone (loja_na_entrega_da_conta);
--   - clube_membro_ativo passa a SECURITY DEFINER: devolve só o número do membro, como antes, sem a loja ler as tabelas.
-- A gestão (erp_app) e o worker continuam como estavam (não executam estas funções).

-- 1. A sessão: o segredo do cookie vira a conta e a sessão (nada mais). Sessão encerrada, vencida ou de conta apagada: nada.
CREATE FUNCTION loja_sessao_da_conta(p_segredo text) RETURNS TABLE (conta_id integer, sessao_id bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.conta_id, s.id FROM cliente_sessao s
  WHERE p_segredo ~ '^[A-Za-z0-9_-]{43}$' AND s.resumo = sha256(convert_to(p_segredo, 'UTF8'))
    AND s.encerrada_em IS NULL AND s.expira_em > now()
    AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = s.conta_id)
$$;
REVOKE ALL ON FUNCTION loja_sessao_da_conta(text) FROM PUBLIC;

-- 2. A sessão só ganha o fim (uma vez). Ninguém troca a conta, o resumo, o prazo ou a criação de uma sessão (antes, a loja
--    podia apontar a própria sessão para outra conta).
CREATE FUNCTION cliente_sessao_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.id, NEW.conta_id, NEW.resumo, NEW.criada_em, NEW.expira_em) IS DISTINCT FROM (OLD.id, OLD.conta_id, OLD.resumo, OLD.criada_em, OLD.expira_em)
     OR (OLD.encerrada_em IS NOT NULL AND NEW.encerrada_em IS DISTINCT FROM OLD.encerrada_em) THEN
    RAISE EXCEPTION 'A sessão da conta só recebe o fim, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER cliente_sessao_so_encerra BEFORE UPDATE ON cliente_sessao FOR EACH ROW EXECUTE FUNCTION cliente_sessao_so_encerra();

-- 3. Entrar com o código: o domínio já conferiu o código (o resumo, o aparelho e o limite de tentativas); aqui o banco também
--    confere que o código é do MESMO e-mail, ainda vale e não foi usado (isso pega erro de programação; não para uma loja
--    comprometida, que grava cliente_codigo: decisão 0059, M1 da revisão do PR 470), marca o uso, acha a conta pelo e-mail (ou
--    cria, com o cadastro e o aceite) e grava a sessão com o resumo do segredo. Sem cadastro e sem conta: 'precisa_cadastro' (o
--    código continua valendo). Não devolve nada da conta além do número.
CREATE FUNCTION loja_conta_entrar(p_email text, p_codigo_id bigint, p_segredo text, p_dias integer, p_nome text, p_telefone text, p_versao_aceite text)
RETURNS TABLE (situacao text, conta_id integer, expira_em timestamptz, criada boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_conta integer;
  v_criada boolean := false;
  v_expira timestamptz;
BEGIN
  IF p_segredo IS NULL OR p_segredo !~ '^[A-Za-z0-9_-]{43}$' OR p_dias IS NULL OR p_dias NOT BETWEEN 1 AND 90 OR p_email IS NULL THEN
    RAISE EXCEPTION 'Entrada da conta com dados inválidos.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM 1 FROM cliente_codigo c
  WHERE c.id = p_codigo_id AND c.email_resumo = sha256(convert_to('email:' || p_email, 'UTF8')) AND c.usado_em IS NULL AND c.expira_em > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Código de entrada vencido, usado ou de outro e-mail.' USING ERRCODE = 'check_violation', HINT = 'codigo_invalido';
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
  UPDATE cliente_codigo SET usado_em = now() WHERE id = p_codigo_id;
  INSERT INTO cliente_sessao (conta_id, resumo, expira_em)
  VALUES (v_conta, sha256(convert_to(p_segredo, 'UTF8')), now() + make_interval(days => p_dias))
  RETURNING cliente_sessao.expira_em INTO v_expira;
  RETURN QUERY SELECT 'entrou'::text, v_conta, v_expira, v_criada;
END $$;
REVOKE ALL ON FUNCTION loja_conta_entrar(text, bigint, text, integer, text, text, text) FROM PUBLIC;

-- 4. A conta da sessão, como a própria pessoa vê (e para o "Pagar", a mesa e a cópia dos dados).
CREATE FUNCTION loja_conta_dados(p_segredo text)
RETURNS TABLE (conta_id integer, criada_em timestamptz, nome text, email text, telefone text, endereco jsonb, carrinho jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.conta_id, k.criada_em, d.nome, d.email, d.telefone, d.endereco, d.carrinho
  FROM loja_sessao_da_conta(p_segredo) s JOIN cliente_dados d ON d.conta_id = s.conta_id JOIN cliente_conta k ON k.id = d.conta_id
$$;
REVOKE ALL ON FUNCTION loja_conta_dados(text) FROM PUBLIC;

-- 5. Mudar o nome e o telefone (só a conta da sessão). Devolve se mudou; nulo: sem sessão.
CREATE FUNCTION loja_conta_mudar_dados(p_segredo text, p_nome text, p_telefone text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL THEN RETURN NULL; END IF;
  UPDATE cliente_dados SET nome = p_nome, telefone = p_telefone, atualizado_em = now()
  WHERE conta_id = v_conta AND (nome <> p_nome OR telefone <> p_telefone);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_conta_mudar_dados(text, text, text) FROM PUBLIC;

-- 6. Guardar o último endereço e o último carrinho (nulo apaga). Devolvem se mudou; nulo: sem sessão.
CREATE FUNCTION loja_conta_guardar_endereco(p_segredo text, p_endereco jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL THEN RETURN NULL; END IF;
  UPDATE cliente_dados SET endereco = p_endereco, atualizado_em = now() WHERE conta_id = v_conta AND endereco IS DISTINCT FROM p_endereco;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_conta_guardar_endereco(text, jsonb) FROM PUBLIC;

CREATE FUNCTION loja_conta_guardar_carrinho(p_segredo text, p_carrinho jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL THEN RETURN NULL; END IF;
  UPDATE cliente_dados SET carrinho = p_carrinho WHERE conta_id = v_conta;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_conta_guardar_carrinho(text, jsonb) FROM PUBLIC;

-- 7. A exclusão a pedido (LGPD): apaga os dados pessoais da conta da sessão e devolve o e-mail (para o domínio limpar os
--    códigos e os contadores daquele e-mail). Depois disso a sessão já não acha a conta. Sem sessão: nulo.
CREATE FUNCTION loja_conta_apagar_dados(p_segredo text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v_email text;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL THEN RETURN NULL; END IF;
  DELETE FROM cliente_dados WHERE conta_id = v_conta RETURNING email INTO v_email;
  RETURN v_email;
END $$;
REVOKE ALL ON FUNCTION loja_conta_apagar_dados(text) FROM PUBLIC;

-- 8. Pagar na entrega (E29 parte 5): se a conta (ou o telefone dela) tem pedido para pagar na entrega em aberto e se está
--    suspensa. Só dois sim ou não: a loja não lê o telefone da conta.
CREATE FUNCTION loja_na_entrega_da_conta(p_conta integer) RETURNS TABLE (aberto boolean, suspensa boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH t AS (SELECT (SELECT d.telefone FROM cliente_dados d WHERE d.conta_id = p_conta) AS telefone)
  SELECT EXISTS (SELECT 1 FROM loja_pedido_na_entrega n JOIN loja_pedido o ON o.id = n.loja_pedido_id LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
                 WHERE (o.conta_id = p_conta OR k.telefone = t.telefone)
                   AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id)),
         loja_na_entrega_suspensa(p_conta, t.telefone)
  FROM t
$$;
REVOKE ALL ON FUNCTION loja_na_entrega_da_conta(integer) FROM PUBLIC;

-- 9. O Clube da sessão: o cadastro e as alergias do membro ativo (o CPF só cifrado; a loja decifra só para o titular).
CREATE FUNCTION loja_clube_cadastro(p_segredo text)
RETURNS TABLE (entrou_em timestamptz, cpf_cifrado text, nascimento date, cep text, endereco jsonb, ofertas boolean, alergenicos text[], outra boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.entrou_em, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas, a.alergenicos, a.outra
  FROM loja_sessao_da_conta(p_segredo) s
  JOIN clube_membro m ON m.id = clube_membro_ativo(s.conta_id)
  JOIN clube_membro_dados d ON d.conta_id = s.conta_id
  LEFT JOIN clube_membro_alergia a ON a.conta_id = s.conta_id
$$;
REVOKE ALL ON FUNCTION loja_clube_cadastro(text) FROM PUBLIC;

-- 10. A conta da sessão é membro ativo com alergia registrada (o "Pagar" pergunta "para quem"; a mesa mostra o aviso).
--     Sem sessão válida: NULO, e não falso (revisão do PR 470, BAIXO 2): "sem alergia" e "a sessão acabou" não se confundem,
--     e o "Pagar" recusa em vez de seguir sem o alerta da cozinha.
CREATE FUNCTION loja_clube_tem_alergia(p_segredo text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (SELECT clube_membro_ativo(s.conta_id) IS NOT NULL AND EXISTS (SELECT 1 FROM clube_membro_alergia a WHERE a.conta_id = s.conta_id)
          FROM loja_sessao_da_conta(p_segredo) s)
$$;
REVOKE ALL ON FUNCTION loja_clube_tem_alergia(text) FROM PUBLIC;

-- 11. Corrigir o CEP e o endereço, e as ofertas, do membro ativo da sessão (o CPF e o nascimento não mudam: gatilho da 0090).
--     Devolvem se mudou; nulo: sem sessão ou sem membro ativo.
CREATE FUNCTION loja_clube_mudar_endereco(p_segredo text, p_cep text, p_endereco jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL OR clube_membro_ativo(v_conta) IS NULL THEN RETURN NULL; END IF;
  UPDATE clube_membro_dados SET cep = p_cep, endereco = p_endereco, atualizado_em = clock_timestamp()
  WHERE conta_id = v_conta AND (cep <> p_cep OR endereco <> p_endereco);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_clube_mudar_endereco(text, text, jsonb) FROM PUBLIC;

CREATE FUNCTION loja_clube_mudar_ofertas(p_segredo text, p_ofertas boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL OR clube_membro_ativo(v_conta) IS NULL OR p_ofertas IS NULL THEN RETURN NULL; END IF;
  UPDATE clube_membro_dados SET ofertas = p_ofertas, atualizado_em = clock_timestamp() WHERE conta_id = v_conta AND ofertas <> p_ofertas;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_clube_mudar_ofertas(text, boolean) FROM PUBLIC;

-- 12. Guardar as alergias (o aceite das alergias, gravado antes na mesma transação, é conferido pelo gatilho da 0090) ou tirar
--     (apaga na hora: dado de saúde). Só do membro ativo da sessão. Devolvem se mudou; nulo: sem sessão ou sem membro ativo.
CREATE FUNCTION loja_clube_guardar_alergias(p_segredo text, p_alergenicos text[], p_outra boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL OR clube_membro_ativo(v_conta) IS NULL THEN RETURN NULL; END IF;
  INSERT INTO clube_membro_alergia (conta_id, alergenicos, outra) VALUES (v_conta, p_alergenicos, p_outra)
  ON CONFLICT (conta_id) DO UPDATE SET alergenicos = excluded.alergenicos, outra = excluded.outra, atualizado_em = clock_timestamp();
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loja_clube_guardar_alergias(text, text[], boolean) FROM PUBLIC;

CREATE FUNCTION loja_clube_tirar_alergias(p_segredo text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL OR clube_membro_ativo(v_conta) IS NULL THEN RETURN NULL; END IF;
  DELETE FROM clube_membro_alergia WHERE conta_id = v_conta;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION loja_clube_tirar_alergias(text) FROM PUBLIC;

-- 13. Sair do Clube: apaga as alergias e o cadastro (CPF, nascimento, endereço) da conta da sessão. O fim do membro o domínio
--     grava na mesma transação. Sem sessão: falso.
CREATE FUNCTION loja_clube_apagar_cadastro(p_segredo text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM loja_sessao_da_conta(p_segredo) s;
  IF v_conta IS NULL THEN RETURN false; END IF;
  DELETE FROM clube_membro_alergia WHERE conta_id = v_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = v_conta;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION loja_clube_apagar_cadastro(text) FROM PUBLIC;

-- 14. O membro ativo da conta (o número do membro, como antes): agora SECURITY DEFINER, para a loja não precisar ler o
--     cadastro nem os dados da conta. Não devolve dado pessoal.
ALTER FUNCTION clube_membro_ativo(integer) SECURITY DEFINER;

-- 15. As permissões de tabela da loja que saem (as mesmas de papeis-regras.ts; a implantação as reaplica) e as funções novas,
--     que a gestão e o worker não executam.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON cliente_dados, clube_membro_dados, clube_membro_alergia FROM erp_loja;
    REVOKE INSERT, UPDATE ON cliente_sessao FROM erp_loja;
    REVOKE INSERT ON cliente_conta FROM erp_loja;
    GRANT UPDATE (encerrada_em) ON cliente_sessao TO erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION loja_sessao_da_conta(text), loja_conta_entrar(text, bigint, text, integer, text, text, text), loja_conta_dados(text),
      loja_conta_mudar_dados(text, text, text), loja_conta_guardar_endereco(text, jsonb), loja_conta_guardar_carrinho(text, jsonb),
      loja_conta_apagar_dados(text), loja_na_entrega_da_conta(integer), loja_clube_cadastro(text), loja_clube_tem_alergia(text),
      loja_clube_mudar_endereco(text, text, jsonb), loja_clube_mudar_ofertas(text, boolean), loja_clube_guardar_alergias(text, text[], boolean),
      loja_clube_tirar_alergias(text), loja_clube_apagar_cadastro(text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION loja_sessao_da_conta(text), loja_conta_entrar(text, bigint, text, integer, text, text, text), loja_conta_dados(text),
      loja_conta_mudar_dados(text, text, text), loja_conta_guardar_endereco(text, jsonb), loja_conta_guardar_carrinho(text, jsonb),
      loja_conta_apagar_dados(text), loja_na_entrega_da_conta(integer), loja_clube_cadastro(text), loja_clube_tem_alergia(text),
      loja_clube_mudar_endereco(text, text, jsonb), loja_clube_mudar_ofertas(text, boolean), loja_clube_guardar_alergias(text, text[], boolean),
      loja_clube_tirar_alergias(text), loja_clube_apagar_cadastro(text) FROM erp_worker;
  END IF;
END $$;
