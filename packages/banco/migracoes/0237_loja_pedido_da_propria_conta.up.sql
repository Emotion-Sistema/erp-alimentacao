-- Segurança S8g do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8g; achado da revisão do PR 797).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção). Mexe com pontos e dinheiro.
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja agia em nome de OUTRO cliente só pelo número da conta:
--   - `loja_pedido` com o `conta_id` da vítima, sem o segredo dela: os pontos, a troca por prêmio e o presente do Clube só
--     conferem a conta da linha, então o pedido gastava os pontos e o presente da vítima;
--   - `loja_aviso_inscricao`: no pedido de uma conta, o gatilho pedia só o NÚMERO de uma sessão da conta (não o segredo); no
--     pedido de convidado, nada (a loja ligava os avisos do pedido de qualquer pessoa no aparelho dela);
--   - as funções que recebem só o número da conta: `clube_carrinho_guardar` (o carrinho do Clube da vítima),
--     `loja_codigo_tentar` e `loja_codigo_usar` (o desconto de funcionário na conta da vítima, gastando as tentativas dela) e
--     `clube_cortesia_pedir` (a cortesia de aniversário da vítima).
-- A correção, a mesma regra da S8e (a sessão da conta cujo segredo a loja pôs NESTA transação, `erp.loja_sessao`, pela
-- `loja_sessao_da_conta_nesta_transacao` da 0227):
--   - o pedido com conta só nasce com a sessão dessa conta nesta transação (o de convidado continua sem conta);
--   - a inscrição dos avisos só com o link do pedido nesta transação (`erp.loja_link`, o da 0215) e, no pedido de uma conta, com
--     a sessão da conta nesta transação, a mesma da linha;
--   - as quatro funções, chamadas pela loja, exigem a sessão da conta nesta transação (a gestão chama a da cortesia por
--     dentro da cortesia da comanda; ela não passa por isto).
-- Gatilhos só para current_user = 'erp_loja' (o totem grava o pedido dele por outro caminho); funções SECURITY DEFINER com o
-- caminho fixo. Também (L1 da revisão do PR 797): a inscrição das ofertas da 0227 recusa a sessão nula logo na entrada.
-- Nada se apaga (RC-17); a volta devolve exatamente as funções de antes e tira a função e os dois gatilhos novos.

SET LOCAL lock_timeout = '5s';

-- Quem chama é a loja pública? Por dentro de uma função SECURITY DEFINER o current_user é o dono; o papel da conexão é o
-- session_user (a loja entra como erp_loja) ou, nos testes, o papel posto na conexão (SET ROLE erp_loja).
CREATE FUNCTION loja_e_quem_chama() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT session_user = 'erp_loja' OR current_setting('role', true) = 'erp_loja'
$$;
REVOKE ALL ON FUNCTION loja_e_quem_chama() FROM PUBLIC;

CREATE FUNCTION loja_pedido_e_aviso_do_proprio_cliente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v_link text := current_setting('erp.loja_link', true);
BEGIN
  IF TG_TABLE_NAME = 'loja_pedido' THEN
    IF NEW.conta_id IS NOT NULL AND loja_sessao_da_conta_nesta_transacao(NEW.conta_id) IS NULL THEN
      RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  -- A inscrição dos avisos: o link do pedido desta transação, e no pedido de uma conta, a sessão dela (a mesma da linha).
  SELECT o.conta_id INTO v_conta FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id;
  IF v_link IS NULL OR v_link = '' OR length(v_link) > 200
     OR NOT EXISTS (SELECT 1 FROM loja_pedido_link l WHERE l.loja_pedido_id = NEW.loja_pedido_id
                      AND l.resumo = sha256(convert_to('loja-acompanhar:' || v_link, 'UTF8')))
     OR (v_conta IS NOT NULL AND (NEW.sessao_id IS NULL OR NEW.sessao_id IS DISTINCT FROM loja_sessao_da_conta_nesta_transacao(v_conta))) THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_e_aviso_do_proprio_cliente() FROM PUBLIC;

CREATE TRIGGER loja_pedido_do_proprio_cliente BEFORE INSERT ON loja_pedido
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_pedido_e_aviso_do_proprio_cliente();
-- Antes do gatilho do dono (loja_aviso_inscricao_confere): os gatilhos BEFORE disparam em ordem alfabética.
CREATE TRIGGER loja_aviso_inscricao_a_loja_do_proprio_cliente BEFORE INSERT ON loja_aviso_inscricao
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_pedido_e_aviso_do_proprio_cliente();

-- clube_carrinho_guardar: a mesma função, com a sessão da conta exigida logo no começo.
CREATE OR REPLACE FUNCTION public.clube_carrinho_guardar(p_conta integer, p_chave text, p_itens jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v jsonb;
BEGIN
  -- Chamada pela loja, só com a sessão da conta nesta transação (Segurança S8g, revisão do PR 797): o número da conta
  -- sozinho não basta. A gestão chega aqui por outras funções (ex.: a cortesia pedida na comanda) e não passa por isto.
  IF loja_e_quem_chama() AND loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_conta IS NULL OR p_chave IS NULL OR p_chave !~ '^[A-Za-z0-9_-]{8,100}$' OR p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array'
     OR jsonb_array_length(p_itens) > 30 THEN
    RAISE EXCEPTION 'Carrinho do Clube em formato inválido: nada é guardado.' USING ERRCODE = 'check_violation';
  END IF;
  -- A mesma trava do "Pagar" para esta chave (revisão do PR 401, item 6): um "Pagar" em andamento com a chave termina antes
  -- (e o carrinho fica como estava), ou este guardar termina antes do "Pagar" gravar o pedido. Depois, uma volta por conta
  -- (dois aparelhos ao mesmo tempo não passam juntos do teto). O "Pagar" não pega a trava da conta: sem espera cruzada.
  -- Desde a 0132, a trava é pelo RESUMO da chave (a mesma do "Pagar" e do link novo da conta).
  PERFORM pg_advisory_xact_lock(hashtext('loja_pedido:' || loja_chave_resumo(p_chave)));
  PERFORM pg_advisory_xact_lock(hashtext('clube_carrinho:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  -- O carrinho que já virou pedido (o "Pagar" gravou o pedido com o resumo desta chave; 0132) fica como estava.
  IF EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = loja_chave_resumo(p_chave)) THEN
    RETURN false;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('produtoId', (x.e ->> 'produtoId')::integer, 'quantidade', (x.e ->> 'quantidade')::integer) ORDER BY x.n)
    INTO v
  FROM jsonb_array_elements(p_itens) WITH ORDINALITY AS x(e, n)
  WHERE jsonb_typeof(x.e) = 'object'
    AND jsonb_typeof(x.e -> 'produtoId') = 'number' AND (x.e ->> 'produtoId') ~ '^[1-9][0-9]{0,8}$'
    AND jsonb_typeof(x.e -> 'quantidade') = 'number' AND (x.e ->> 'quantidade') ~ '^[1-9][0-9]?$'
    AND EXISTS (SELECT 1 FROM produto p WHERE p.id = (x.e ->> 'produtoId')::integer);
  IF v IS NULL THEN
    RETURN false;
  END IF;
  -- O carrinho "fantasma" (revisão do PR 401, item 1): depois de um "Pagar", a loja continua com os mesmos itens numa chave
  -- nova. Um carrinho NOVO com exatamente os mesmos produtos e quantidades do último pedido da conta feito nas últimas 2
  -- horas (qualquer situação: pago, esperando o pagamento ou não pago, porque esse já aparece como "chegou ao Pagar") não é
  -- guardado. Compara a soma por produto, sem os prêmios do Clube (que não vão no carrinho guardado).
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT jsonb_object_agg(t.k, t.q) FROM (SELECT x.e ->> 'produtoId' AS k, sum((x.e ->> 'quantidade')::integer) AS q
                                                  FROM jsonb_array_elements(v) AS x(e) GROUP BY 1) t)
       = (SELECT (SELECT jsonb_object_agg(t.k, t.q) FROM (
                    SELECT i.produto_id::text AS k, sum(i.quantidade) AS q
                    FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id
                    WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL
                      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
                    GROUP BY 1) t)
          FROM loja_pedido o
          WHERE o.conta_id = p_conta AND o.criado_em > clock_timestamp() - interval '2 hours'
          ORDER BY o.id DESC LIMIT 1) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM clube_carrinho c WHERE c.conta_id = p_conta AND c.chave = p_chave)
     AND (SELECT count(*) FROM clube_carrinho c WHERE c.conta_id = p_conta) >= clube_carrinhos_por_conta() THEN
    RETURN false;
  END IF;
  INSERT INTO clube_carrinho AS c (conta_id, chave, itens) VALUES (p_conta, p_chave, v)
  ON CONFLICT (conta_id, chave) DO UPDATE SET itens = EXCLUDED.itens, mudou_em = clock_timestamp()
    WHERE c.itens IS DISTINCT FROM EXCLUDED.itens;
  RETURN true;
END $function$;

-- loja_codigo_tentar: a mesma função, com a sessão da conta exigida logo no começo.
CREATE OR REPLACE FUNCTION public.loja_codigo_tentar(p_conta integer, p_codigo text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_codigo text := upper(coalesce(p_codigo, ''));
  v_bateu bigint;
  v_id bigint;
  v_na_conta integer;
  v_total integer;
  v_unidade integer;
BEGIN
  -- Chamada pela loja, só com a sessão da conta nesta transação (Segurança S8g, revisão do PR 797): o número da conta
  -- sozinho não basta. A gestão chega aqui por outras funções (ex.: a cortesia pedida na comanda) e não passa por isto.
  IF loja_e_quem_chama() AND loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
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
END $function$;

-- clube_cortesia_pedir: a mesma função, com a sessão da conta exigida logo no começo.
CREATE OR REPLACE FUNCTION public.clube_cortesia_pedir(p_conta integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  ini date;
  dada boolean;
BEGIN
  -- Chamada pela loja, só com a sessão da conta nesta transação (Segurança S8g, revisão do PR 797): o número da conta
  -- sozinho não basta. A gestão chega aqui por outras funções (ex.: a cortesia pedida na comanda) e não passa por isto.
  IF loja_e_quem_chama() AND loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_cortesia_disponivel(p_conta) IS NULL THEN
    SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
    IF clube_membro_ativo(p_conta) IS NULL OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
       OR NOT coalesce((SELECT p.ligado AND p.beneficio = 'pontos' AND p.valor IS NOT NULL FROM clube_presente p WHERE p.tipo = 'aniversario'), false) THEN
      RETURN 'indisponivel';
    END IF;
    IF ini IS NULL THEN
      RETURN 'fora_da_semana';
    END IF;
    -- Decisão do responsável (26/12/2026, Portão 3, M4): só com pelo menos 1 pedido pago.
    IF NOT clube_conta_tem_pedido_pago(p_conta) THEN
      RETURN 'sem_pedido_pago';
    END IF;
    RETURN 'ja_pediu';
  END IF;
  PERFORM set_config('erp.clube_cortesia_pedida', p_conta::text, true);
  dada := clube_presente_aniversario(p_conta);
  PERFORM set_config('erp.clube_cortesia_pedida', '', true);
  RETURN CASE WHEN dada THEN 'dada' ELSE 'indisponivel' END;
END $function$;

-- loja_codigo_usar: a mesma função, com a sessão da conta exigida logo no começo.
CREATE OR REPLACE FUNCTION public.loja_codigo_usar(p_tentativa bigint, p_conta integer)
 RETURNS TABLE(ligou boolean, vinculo_id integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  t loja_codigo_tentativa%ROWTYPE;
  c loja_codigo_funcionario%ROWTYPE;
  v_resultado text;
  v_vinculo integer;
BEGIN
  -- Chamada pela loja, só com a sessão da conta nesta transação (Segurança S8g, revisão do PR 797): o número da conta
  -- sozinho não basta. A gestão chega aqui por outras funções (ex.: a cortesia pedida na comanda) e não passa por isto.
  IF loja_e_quem_chama() AND loja_sessao_da_conta_nesta_transacao(p_conta) IS NULL THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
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
    -- Decisão 0062: a chave da pessoa travada para leitura (desligar ao mesmo tempo espera esta ligação terminar).
    PERFORM 1 FROM funcionario_desconto_chave k WHERE k.usuario_id = c.usuario_id FOR SHARE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
    ELSIF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = c.usuario_id AND u.ativo AND u.login <> 'sistema.loja_online'
                        AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)) THEN
      v_resultado := 'sem_cargo';
    ELSIF NOT funcionario_tem_desconto(c.usuario_id) THEN
      v_resultado := 'sem_desconto';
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
END $function$;

-- A regra da 0227 (L1 da revisão do PR 797): a inscrição das ofertas sem a sessão na linha, recusada logo na entrada.
CREATE OR REPLACE FUNCTION loja_em_nome_do_proprio_cliente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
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
    -- Sem a sessão na linha, recusada logo na entrada (L1 da revisão do PR 797; antes, nula com nula passava aqui e só o gatilho
    -- do dono recusava).
    IF (d ->> 'sessao_id') IS NULL
       OR (d ->> 'sessao_id')::bigint IS DISTINCT FROM loja_sessao_da_conta_nesta_transacao((d ->> 'conta_id')::integer)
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
