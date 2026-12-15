-- Código de uso único para ligar o desconto de funcionário na conta da loja online (decisão 0061; condição da 0059 antes
-- do "Publique tudo"). Até aqui a loja recebia o resumo Argon2id da senha de UM login por vez
-- (loja_funcionario_para_ligar) e conferia a senha. Agora:
--   - o funcionário, logado na gestão, gera um código de 10 caracteres (sem 0, O, 1, I nem L; revisão: eram 8) que vale
--     10 minutos e serve uma vez só; um código novo encerra o anterior. A gestão guarda só o sal e o resumo (SHA-256 de
--     sal + código), nunca o código;
--   - a loja recebe o código digitado pelo cliente logado e chama duas funções estreitas (SECURITY DEFINER, search_path
--     fixo): loja_codigo_tentar (registra a tentativa e já confere o código, SEM dizer o resultado) e, em outra
--     transação, loja_codigo_usar (só aceita tentativa já gravada de vez, consome o código e grava o vínculo; devolve só
--     sim ou não e o id do vínculo). Em duas etapas porque um papel da loja comprometido poderia chamar uma função só
--     dentro de uma transação e desfazê-la (ROLLBACK) para apagar a tentativa: o limite não valeria nada;
--   - o limite de tentativas fica no banco: 5 erros em 15 minutos por conta e 50 no total bloqueiam (hipótese H4), e só
--     em READ COMMITTED (revisão: em REPEATABLE READ ou com foto importada a contagem via um banco antigo);
--   - a loja não lê as tabelas novas, não insere mais vínculo direto e perde a função que entregava o resumo da senha;
--   - revisão: a exclusão a pedido (LGPD) apaga os vínculos só por uma função que confere que a conta foi apagada; o
--     gatilho dos vínculos deixa de confiar só no parâmetro erp.exclusao_lgpd (que qualquer papel liga).
-- Nada se apaga: o código usado, trocado ou vencido fica marcado, e cada tentativa fica com o resultado (RC-17). Na
-- exclusão da conta a pedido (LGPD, decisão 0053), as tentativas perdem só o número da conta.

-- 1. Os códigos. Um aberto por funcionário (o índice único parcial; o domínio encerra o anterior na mesma transação).
CREATE TABLE loja_codigo_funcionario (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id   integer NOT NULL REFERENCES usuario (id),
  sal          bytea NOT NULL CHECK (octet_length(sal) = 16),
  resumo       bytea NOT NULL CHECK (octet_length(resumo) = 32),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em    timestamptz NOT NULL,
  -- Como acabou: usado pela loja, trocado por um novo ("Gerar outro") ou vencido (marcado pelo worker ou ao gerar outro).
  encerrado_em timestamptz,
  encerramento text CHECK (encerramento IN ('usado', 'substituido', 'vencido')),
  tentativa_id bigint,
  CONSTRAINT loja_codigo_funcionario_encerrado CHECK ((encerrado_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT loja_codigo_funcionario_usado CHECK ((encerramento IS NOT DISTINCT FROM 'usado') = (tentativa_id IS NOT NULL)),
  CONSTRAINT loja_codigo_funcionario_prazo CHECK (expira_em > criado_em AND expira_em <= criado_em + interval '10 minutes')
);
CREATE UNIQUE INDEX loja_codigo_funcionario_aberto ON loja_codigo_funcionario (usuario_id) WHERE encerrado_em IS NULL;
CREATE INDEX loja_codigo_funcionario_criado ON loja_codigo_funcionario (criado_em);

-- 2. As tentativas da loja. A conta que tentou (nula depois da exclusão a pedido), o código que bateu (nunca mostrado à
--    loja) e o resultado, dado na segunda etapa. `criada_xid`: a transação que gravou (a segunda etapa só aceita
--    tentativa de outra transação, já confirmada).
CREATE TABLE loja_codigo_tentativa (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id    integer REFERENCES cliente_conta (id),
  criada_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  criada_xid  xid8 NOT NULL DEFAULT pg_current_xact_id(),
  codigo_id   bigint REFERENCES loja_codigo_funcionario (id),
  resultado   text NOT NULL DEFAULT 'pendente'
    CHECK (resultado IN ('pendente', 'bloqueado', 'ligou', 'errado', 'vencido', 'usado', 'substituido', 'sem_cargo')),
  avaliada_em timestamptz,
  CONSTRAINT loja_codigo_tentativa_avaliada CHECK ((resultado IN ('pendente', 'bloqueado')) = (avaliada_em IS NULL))
);
CREATE INDEX loja_codigo_tentativa_quando ON loja_codigo_tentativa (criada_em);
CREATE INDEX loja_codigo_tentativa_conta ON loja_codigo_tentativa (conta_id, criada_em) WHERE conta_id IS NOT NULL;
ALTER TABLE loja_codigo_funcionario ADD CONSTRAINT loja_codigo_funcionario_tentativa FOREIGN KEY (tentativa_id) REFERENCES loja_codigo_tentativa (id);

-- 3. Só de inserção, com os únicos passos permitidos (RC-17).
CREATE FUNCTION loja_codigo_funcionario_so_encerra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrado_em IS NOT NULL OR NEW.encerrado_em IS NULL
     OR (NEW.id, NEW.usuario_id, NEW.sal, NEW.resumo, NEW.criado_em, NEW.expira_em) IS DISTINCT FROM
        (OLD.id, OLD.usuario_id, OLD.sal, OLD.resumo, OLD.criado_em, OLD.expira_em) THEN
    RAISE EXCEPTION 'O código da loja só é encerrado, uma vez (usado, trocado ou vencido).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento = 'vencido' AND NEW.encerrado_em <> OLD.expira_em THEN
    RAISE EXCEPTION 'Código vencido fica marcado com a hora em que venceu.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento <> 'vencido' AND OLD.expira_em <= NEW.encerrado_em THEN
    RAISE EXCEPTION 'Código já vencido só pode ser marcado como vencido.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_codigo_funcionario_so_encerra BEFORE UPDATE OR DELETE ON loja_codigo_funcionario
  FOR EACH ROW EXECUTE FUNCTION loja_codigo_funcionario_so_encerra();
CREATE TRIGGER loja_codigo_funcionario_sem_truncate BEFORE TRUNCATE ON loja_codigo_funcionario
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION loja_codigo_tentativa_so_avalia() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.criada_em, NEW.criada_xid, NEW.codigo_id) IS DISTINCT FROM (OLD.id, OLD.criada_em, OLD.criada_xid, OLD.codigo_id) THEN
    RAISE EXCEPTION 'A tentativa não muda.' USING ERRCODE = 'check_violation';
  END IF;
  -- A exclusão a pedido (LGPD): só tira o número da conta apagada; o resto fica.
  IF NEW.conta_id IS DISTINCT FROM OLD.conta_id THEN
    IF NEW.conta_id IS NOT NULL OR (NEW.resultado, NEW.avaliada_em) IS DISTINCT FROM (OLD.resultado, OLD.avaliada_em)
       OR NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = OLD.conta_id)
       OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = OLD.conta_id) THEN
      RAISE EXCEPTION 'A tentativa só perde o número da conta quando a conta é apagada.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.resultado <> 'pendente' OR NEW.resultado IN ('pendente', 'bloqueado') THEN
    RAISE EXCEPTION 'A tentativa recebe o resultado uma vez só.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_codigo_tentativa_so_avalia BEFORE UPDATE OR DELETE ON loja_codigo_tentativa
  FOR EACH ROW EXECUTE FUNCTION loja_codigo_tentativa_so_avalia();
CREATE TRIGGER loja_codigo_tentativa_sem_truncate BEFORE TRUNCATE ON loja_codigo_tentativa
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. Primeira etapa, chamada pela loja: registra a tentativa da conta e confere o código, sem dizer o resultado.
--    - Só em READ COMMITTED (revisão): em REPEATABLE READ, SERIALIZABLE ou com SET TRANSACTION SNAPSHOT, a contagem
--      abaixo veria o banco de antes da trava, e o limite não valeria.
--    - Uma tentativa por transação (nada de tentar de novo dentro da mesma transação para medir o limite). A consulta usa
--      o índice da hora (as linhas desta transação nasceram depois do início dela).
--    - Limite (H4): 5 tentativas sem sucesso em 15 minutos na conta bloqueiam a conta. No total, 50 em 15 minutos
--      bloqueiam todas; a conta já bloqueada conta 1 no total, e não 5 (revisão: uma conta só não gasta o total); a
--      tentativa de conta apagada conta 1 cada (segunda revisão: apagar a conta não zera a parte dela no total). A
--      tentativa ainda sem resultado conta como erro. Bloqueada: no máximo uma linha por conta a cada 15 minutos, e não
--      conta. Quando o total é atingido, a gerência e os sócios recebem um alerta (no máximo um a cada 15 minutos).
--    - Compara com os códigos do último dia (abertos ou não, para o registro dizer "vencido" ou "usado"); percorre todos,
--      sem parar no primeiro (o tempo não diz se bateu).
--    Devolve o número da tentativa, ou nulo quando bloqueada.
CREATE FUNCTION loja_codigo_tentar(p_conta integer, p_codigo text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_codigo text := upper(coalesce(p_codigo, ''));
  v_bateu bigint;
  v_id bigint;
  v_na_conta integer;
  v_total integer;
  v_unidade integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A tentativa de código só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'Conta da loja não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM loja_codigo_tentativa t WHERE t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Uma tentativa de código por transação.' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma de cada vez em todo o sistema: a contagem abaixo (um comando novo, em READ COMMITTED) vê as tentativas já
  -- gravadas de vez.
  PERFORM pg_advisory_xact_lock(hashtext('loja_codigo_tentativa'));
  SELECT count(*) INTO v_na_conta FROM loja_codigo_tentativa t
  WHERE t.conta_id = p_conta AND t.criada_em > now() - interval '15 minutes' AND t.resultado NOT IN ('ligou', 'bloqueado');
  SELECT coalesce(sum(CASE WHEN x.n >= 5 THEN 1 ELSE x.n END), 0) INTO v_total FROM (
    SELECT count(*) AS n FROM loja_codigo_tentativa t
    WHERE t.criada_em > now() - interval '15 minutes' AND t.resultado NOT IN ('ligou', 'bloqueado')
    -- Segunda revisão: a tentativa de conta apagada (sem número) conta sozinha; antes, as apagadas viravam um grupo só e
    -- valiam 1, e o ciclo "criar conta, errar 5, apagar" passava do total sem bloquear.
    GROUP BY coalesce(t.conta_id::bigint, -t.id)) x;
  IF v_na_conta >= 5 OR v_total >= 50 THEN
    IF NOT EXISTS (SELECT 1 FROM loja_codigo_tentativa t WHERE t.conta_id = p_conta AND t.resultado = 'bloqueado'
                     AND t.criada_em > now() - interval '15 minutes') THEN
      INSERT INTO loja_codigo_tentativa (conta_id, resultado) VALUES (p_conta, 'bloqueado');
    END IF;
    IF v_total >= 50 AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'loja_online.codigo_limite_total'
                                       AND a.criado_em > now() - interval '15 minutes') THEN
      SELECT u.id INTO v_unidade FROM site_unidade u;
      IF v_unidade IS NOT NULL THEN
        INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
        VALUES (v_unidade, ARRAY['dono', 'administrador', 'gerente_geral', 'gerente'], 'loja_online.codigo_limite_total',
                'Muitos códigos de funcionário errados na loja online: ninguém consegue ligar o desconto por até 15 minutos. Pode ser um ataque à loja.',
                'urgente', 'alerta', now() + interval '7 days');
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF v_codigo ~ '^[2-9A-HJKMNP-Z]{10}$' THEN
    SELECT max(c.id) INTO v_bateu FROM loja_codigo_funcionario c
    WHERE c.criado_em > now() - interval '1 day' AND sha256(c.sal || convert_to(v_codigo, 'UTF8')) = c.resumo;
  END IF;
  INSERT INTO loja_codigo_tentativa (conta_id, codigo_id) VALUES (p_conta, v_bateu) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 5. Segunda etapa, chamada pela loja em OUTRA transação: só aceita tentativa da mesma conta, ainda sem resultado e já
--    gravada de vez por uma transação anterior (assim, desfazer a transação não apaga tentativa nenhuma). Sob a trava do
--    código: o primeiro que usar leva; os outros recebem "não". Confere o funcionário (ativo, com algum cargo, e não o
--    autor técnico da loja; H15 revista: todos os cargos). Grava o vínculo (o anterior da conta e o do funcionário em
--    outra conta acabam), marca o código como usado e a tentativa com o resultado, e registra na auditoria.
--    Devolve só sim ou não e o id do vínculo.
CREATE FUNCTION loja_codigo_usar(p_tentativa bigint, p_conta integer) RETURNS TABLE (ligou boolean, vinculo_id integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t loja_codigo_tentativa%ROWTYPE;
  c loja_codigo_funcionario%ROWTYPE;
  v_resultado text;
  v_vinculo integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O uso do código só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM loja_codigo_tentativa x WHERE x.id = p_tentativa AND x.conta_id = p_conta FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN QUERY SELECT false, NULL::integer;
    RETURN;
  END IF;
  IF t.codigo_id IS NULL THEN
    v_resultado := 'errado';
  ELSE
    SELECT * INTO c FROM loja_codigo_funcionario x WHERE x.id = t.codigo_id FOR UPDATE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
    ELSIF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = c.usuario_id AND u.ativo AND u.login <> 'sistema.loja_online'
                        AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)) THEN
      v_resultado := 'sem_cargo';
    ELSE
      v_resultado := 'ligou';
    END IF;
  END IF;
  IF v_resultado = 'ligou' THEN
    -- Revisão: uma conta e um funcionário por vez, sempre nesta ordem (primeiro a conta, depois o funcionário): dois
    -- funcionários ligando a mesma conta ao mesmo tempo não deixam dois vínculos ativos. Em READ COMMITTED, as consultas
    -- seguintes já veem o que o outro gravou.
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario_conta:' || p_conta));
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario:' || c.usuario_id));
    SELECT f.id INTO v_vinculo FROM cliente_funcionario f
    WHERE f.conta_id = p_conta AND f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id);
    IF v_vinculo IS NULL THEN
      -- O funcionário em outra conta: acaba ali (quem pediu foi ele, com o código gerado na gestão).
      -- Segunda revisão: na troca cruzada (este funcionário liga outra conta enquanto outro liga a conta dele), as duas
      -- ligações encerram o mesmo vínculo antigo; o primeiro fim vale e o outro não faz nada (antes, erro de chave).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo, por)
        SELECT f.id, 'gestao', c.usuario_id FROM cliente_funcionario f
        WHERE f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      -- Outro funcionário nesta conta: acaba (como quando o cliente desliga).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo)
        SELECT f.id, 'cliente' FROM cliente_funcionario f
        WHERE f.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (p_conta, c.usuario_id) RETURNING id INTO v_vinculo;
    END IF;
    UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'usado', tentativa_id = t.id WHERE id = c.id;
  END IF;
  UPDATE loja_codigo_tentativa SET resultado = v_resultado, avaliada_em = now() WHERE id = t.id;
  -- Na auditoria, sem nada da conta do cliente: o funcionário do código (quando bateu), o código e a tentativa.
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
  VALUES (CASE WHEN t.codigo_id IS NOT NULL THEN c.usuario_id END, 'loja_online.codigo_usado',
          CASE WHEN v_resultado = 'ligou' THEN 'permitido' ELSE 'falhou' END, 'loja_online_codigo',
          CASE WHEN t.codigo_id IS NOT NULL THEN t.codigo_id::text END,
          jsonb_build_object('tentativa', t.id, 'resultado', v_resultado));
  RETURN QUERY SELECT v_resultado = 'ligou', CASE WHEN v_resultado = 'ligou' THEN v_vinculo END;
END $$;

-- 6. A exclusão a pedido (LGPD, decisão 0053). Revisão: antes, a loja e o aplicativo apagavam os vínculos direto, com o
--    parâmetro erp.exclusao_lgpd ligado, e qualquer papel liga esse parâmetro: a loja apagava o "fim" de um vínculo
--    encerrado e o vínculo voltava a valer. Agora:
--    - só esta função apaga os vínculos (funcionário e convênio, com as decisões e os fins), e só de conta já apagada (o
--      fim gravado e os dados pessoais apagados); as tentativas do código perdem só o número da conta (o resto fica, e o
--      limite total continua contando);
--    - o gatilho dos vínculos confere, além do parâmetro, que a conta do vínculo foi apagada;
--    - a loja e o aplicativo não têm mais DELETE nessas tabelas (papeis-regras.ts).
CREATE FUNCTION loja_conta_apagar_vinculos(p_conta integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'Os vínculos só se apagam com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM set_config('erp.exclusao_lgpd', 'sim', true);
  DELETE FROM cliente_funcionario_fim WHERE vinculo_id IN (SELECT id FROM cliente_funcionario WHERE conta_id = p_conta);
  DELETE FROM cliente_funcionario WHERE conta_id = p_conta;
  DELETE FROM cliente_convenio_fim WHERE pedido_id IN (SELECT id FROM cliente_convenio_pedido WHERE conta_id = p_conta);
  DELETE FROM cliente_convenio_decisao WHERE pedido_id IN (SELECT id FROM cliente_convenio_pedido WHERE conta_id = p_conta);
  DELETE FROM cliente_convenio_pedido WHERE conta_id = p_conta;
  PERFORM set_config('erp.exclusao_lgpd', '', true);
  UPDATE loja_codigo_tentativa SET conta_id = NULL WHERE conta_id = p_conta;
END $$;

-- O gatilho dos vínculos (0070, usado também no contato do pedido online, 0074): o DELETE só com o parâmetro E, nas
-- tabelas da conta do cliente, com a conta do vínculo já apagada (o fim gravado e sem os dados pessoais).
CREATE OR REPLACE FUNCTION recusar_alteracao_salvo_exclusao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_conta integer;
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('erp.exclusao_lgpd', true) = 'sim' THEN
    IF TG_TABLE_NAME IN ('cliente_funcionario', 'cliente_convenio_pedido') THEN
      v_conta := OLD.conta_id;
    ELSIF TG_TABLE_NAME = 'cliente_funcionario_fim' THEN
      SELECT f.conta_id INTO v_conta FROM cliente_funcionario f WHERE f.id = OLD.vinculo_id;
    ELSIF TG_TABLE_NAME IN ('cliente_convenio_decisao', 'cliente_convenio_fim') THEN
      SELECT p.conta_id INTO v_conta FROM cliente_convenio_pedido p WHERE p.id = OLD.pedido_id;
    ELSE
      -- Outras tabelas (o contato do pedido online): ninguém além do dono tem DELETE nelas.
      RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = v_conta)
       AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = v_conta) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;

-- 7. A loja não recebe mais o resumo da senha da equipe.
DROP FUNCTION loja_funcionario_para_ligar(text);

-- 8. Funções novas: nenhuma para PUBLIC; o aplicativo e o worker executam todas (como sempre, decisão 0053); a loja, só
--    as três dela (FUNCOES_DA_LOJA em papeis-regras.ts, aplicada pelo papeis.ts).
REVOKE ALL ON FUNCTION loja_codigo_tentar(integer, text), loja_codigo_usar(bigint, integer), loja_conta_apagar_vinculos(integer),
  loja_codigo_funcionario_so_encerra(), loja_codigo_tentativa_so_avalia() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE DELETE ON cliente_funcionario, cliente_funcionario_fim, cliente_convenio_pedido, cliente_convenio_decisao, cliente_convenio_fim FROM erp_app;
    GRANT EXECUTE ON FUNCTION loja_codigo_tentar(integer, text), loja_codigo_usar(bigint, integer), loja_conta_apagar_vinculos(integer) TO erp_app;
    GRANT SELECT, INSERT, UPDATE ON loja_codigo_funcionario, loja_codigo_tentativa TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION loja_codigo_tentar(integer, text), loja_codigo_usar(bigint, integer), loja_conta_apagar_vinculos(integer) TO erp_worker;
    GRANT SELECT, INSERT, UPDATE ON loja_codigo_funcionario, loja_codigo_tentativa TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE INSERT ON cliente_funcionario FROM erp_loja;
    REVOKE DELETE ON cliente_funcionario, cliente_funcionario_fim, cliente_convenio_pedido, cliente_convenio_decisao, cliente_convenio_fim FROM erp_loja;
    GRANT EXECUTE ON FUNCTION loja_codigo_tentar(integer, text), loja_codigo_usar(bigint, integer), loja_conta_apagar_vinculos(integer) TO erp_loja;
  END IF;
END $$;
