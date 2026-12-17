-- Reverte a 0084 (só em desenvolvimento): as duas funções voltam ao texto da 0080, letra por letra. Nenhum dado muda (a 0084 não gravou
-- nada). Com a volta, o furo reabre: o contador com a chave "sim" gravada volta a ter o desconto, e a gerência volta a
-- poder ligar a chave dele.

CREATE OR REPLACE FUNCTION funcionario_tem_desconto(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM usuario u JOIN funcionario_desconto_chave k ON k.usuario_id = u.id
    WHERE u.id = p_usuario AND u.ativo AND u.login <> 'sistema.loja_online' AND k.ligado
      AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL))
$$;

CREATE OR REPLACE FUNCTION funcionario_desconto_chave_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A chave do desconto de funcionário não se apaga.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem NOT IN ('cadastro', 'gerencia') THEN
    RAISE EXCEPTION 'Chave do desconto de funcionário: origem inválida.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.ligado AND EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.usuario_id AND u.login = 'sistema.loja_online') THEN
    RAISE EXCEPTION 'O autor técnico da loja online não tem desconto de funcionário.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem = 'cadastro' THEN
    -- Só o gatilho do primeiro cargo (usuario_perfil_desconto_padrao) grava o padrão do cadastro. Segunda revisão: antes
    -- bastava a profundidade de gatilho 2, e o aplicativo, com permissão de tabela temporária, punha um gatilho temporário
    -- dele por cima e chegava à profundidade 2. Agora: (a) quem grava é o DONO da função do primeiro cargo (ela é SECURITY
    -- DEFINER: dentro dela, current_user é o dono; o aplicativo e o worker nunca são o dono, nem por função temporária
    -- deles); (b) a pessoa já tem um cargo vigente (o gatilho é AFTER INSERT em usuario_perfil: o cargo já existe). O (b)
    -- fecha o caminho que sobra: o aplicativo pode executar a função do primeiro cargo e ligá-la a uma tabela temporária
    -- dele, mas sem um cargo de verdade da pessoa ela é recusada aqui (quem já tem cargo já tem a chave).
    IF pg_trigger_depth() < 2
       OR current_user IS DISTINCT FROM (SELECT r.rolname FROM pg_proc f JOIN pg_roles r ON r.oid = f.proowner
                                         WHERE f.oid = 'public.funcionario_desconto_chave_padrao()'::regprocedure)
       OR NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL) THEN
      RAISE EXCEPTION 'Chave do desconto de funcionário: o padrão do cadastro só entra ao dar o primeiro cargo.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ligado AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador') THEN
      RAISE EXCEPTION 'Chave do desconto de funcionário: o padrão do cadastro só é "sim" com um cargo que não seja o de contador.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.origem = 'gerencia' THEN
    IF NEW.mudado_por = NEW.usuario_id THEN
      RAISE EXCEPTION 'Ninguém muda a própria chave do desconto de funcionário.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM usuario g JOIN usuario_perfil gp ON gp.usuario_id = g.id
      WHERE g.id = NEW.mudado_por AND g.ativo AND g.login <> 'sistema.loja_online' AND gp.removido_em IS NULL
        AND gp.perfil_codigo IN ('dono', 'administrador', 'gerente_geral')
        AND gp.unidade_id IN (SELECT p.unidade_id FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id)) THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário só muda por sócio investidor, administrador ou sócio gerente ativo da unidade da pessoa.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.usuario_id <> OLD.usuario_id OR NEW.origem <> 'gerencia' THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário só muda pela gerência.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ligado = OLD.ligado THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário já está assim.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem = 'gerencia' AND NOT NEW.ligado THEN
    RAISE EXCEPTION 'A chave do desconto de funcionário já está assim.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.mudado_em := clock_timestamp();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION funcionario_tem_desconto(integer), funcionario_desconto_chave_confere() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION funcionario_tem_desconto(integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION funcionario_tem_desconto(integer) TO erp_worker;
  END IF;
END $$;
