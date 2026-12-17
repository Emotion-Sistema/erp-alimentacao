-- O contador externo nunca tem desconto de funcionário (decisões 0062 e 0063, H11; responsável em 15/12/2026: "o contador
-- externo NÃO tem desconto"; em 17/12/2026: "o contador externo não tem desconto; é terceirizado").
-- Até a 0080, o contador só COMEÇAVA com "não" (no valor inicial e no padrão do cadastro). Ficavam dois furos:
--   a) quem tinha "sim" e voltava como contador pela readmissão (0081) continuava com "sim";
--   b) a gerência podia ligar a chave de quem só tem o cargo de contador (e quem tinha contador e outro cargo, com "sim",
--      ficava com "sim" ao perder o outro cargo).
-- Agora a regra é absoluta e fica no banco, nos dois lugares que decidem:
--   1. a regra única (caixa e loja online, funcionario_tem_desconto): só tem o desconto quem tem algum cargo vigente que
--      NÃO seja o de contador. Quem só tem o cargo de contador nunca tem, seja qual for a chave gravada. Quem tem contador
--      e outro cargo (caso raro) segue a chave, como qualquer pessoa;
--   2. a mudança da chave (funcionario_desconto_chave_confere): a gerência não liga "sim" para quem só tem o cargo de
--      contador ("O contador externo não tem desconto de funcionário."). Desligar continua permitido.
-- Nenhum dado muda: a chave gravada fica como está (RC-17). Se a pessoa ganhar outro cargo depois, a chave dela volta a
-- valer. Na readmissão como contador, a chave também não é regravada: a regra 1 anula (decisão 0063, H11 respondida).
-- As duas funções mantêm o nome, os argumentos, o dono, o search_path fixo e as permissões (CREATE OR REPLACE não mexe nos
-- GRANTs; ainda assim, o fim desta migração os reaplica, como a 0080). O papel da loja (erp_loja) continua sem executar a
-- regra direto: chega a ela só por loja_funcionario_da_conta (SECURITY DEFINER), que não muda.

-- 1. A regra única: "algum cargo vigente" virou "algum cargo vigente que não seja o de contador".
CREATE OR REPLACE FUNCTION funcionario_tem_desconto(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM usuario u JOIN funcionario_desconto_chave k ON k.usuario_id = u.id
    WHERE u.id = p_usuario AND u.ativo AND u.login <> 'sistema.loja_online' AND k.ligado
      AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador'))
$$;

-- 2. A mudança da chave: o mesmo da 0080, mais a recusa de ligar "sim" para quem só tem o cargo de contador (marcada com
--    "0084" abaixo).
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
    -- Só o gatilho do primeiro cargo (usuario_perfil_desconto_padrao) grava o padrão do cadastro (veja a 0080).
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
    -- 0084: quem tem como cargos vigentes SÓ o de contador não ganha "sim" (desligar continua permitido). Com contador e
    -- outro cargo, a chave vale como para qualquer pessoa. Sem nenhum cargo vigente, segue como na 0080.
    IF NEW.ligado
       AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL)
       AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador') THEN
      RAISE EXCEPTION 'O contador externo não tem desconto de funcionário.' USING ERRCODE = 'check_violation';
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

-- 3. As permissões de sempre (as mesmas da 0080): nenhuma para PUBLIC; o aplicativo e o worker executam a regra; a loja não.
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
