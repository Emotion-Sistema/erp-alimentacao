-- Totem de autoatendimento, PR T3b (primeira parte): ligar a conta do app ao totem (decisão 0066, adendo H11 a H16;
-- hipóteses H70 a H77). Só a conexão: desconto, pontos no pedido e carrinho único entram nos próximos PRs.
--   - no totem, "Tenho o app" mostra um QR com um código de uso único que vale 2 minutos (H11). O código é sorteado pelo
--     domínio (32 bytes, base64url) e o banco guarda só o resumo (SHA-256). Um código aberto por totem: pedir outro encerra o
--     anterior ("muda a cada uso"). A hora e o prazo são sempre do banco (gatilho), como o código de pareamento da 0118;
--   - no celular, a pessoa logada na conta da loja abre o endereço do QR e confirma "Conectar ao Totem X". A loja (papel
--     erp_loja) chama uma função estreita com o código, o segredo da sessão da conta e o totem que a pessoa viu na tela: o
--     código vale uma vez só, só para aquele totem, só dentro do prazo e só com totem pareado e não revogado;
--   - o totem (papel erp_totem) pergunta a situação e recebe SÓ o primeiro nome e, se a conta é do Clube, os pontos (H15).
--     Nunca telefone, e-mail, CPF, endereço ou o número da conta;
--   - desconecta ao tocar "Sair", por 90 s sem toque, ao cancelar e ao pagar (H16), quando o totem reinicia, quando a pessoa
--     toca "Desconectar" no celular, quando a conta conecta em outro totem, quando o totem para de perguntar por 90 s
--     (desligou ou travou), depois de 30 minutos, quando a sessão da conta acaba (saiu, venceu, conta apagada) e quando o
--     totem é revogado (gatilho, na mesma transação da revogação);
--   - a conexão que chega ainda NÃO vale (H78, revisão do PR 442, M1): o totem pergunta "Você é Ana?" e só depois de "Sou eu"
--     ela conta (pontos, nome no topo). "Não sou eu" desconecta (motivo gravado). Sem resposta em 2 minutos, acaba sozinha.
--     Assim, quem fotografou o QR na fila e conectou a própria conta primeiro não entra no pedido de outra pessoa;
--   - o celular vê o totem por uma referência opaca (uuid sorteado), nunca pelo número interno (revisão do PR 442, B5);
--   - nada se apaga (RC-17): cada código e cada conexão ficam com a hora de início e de fim e o motivo do fim.

-- 0. A referência opaca do totem para o celular: sorteada uma vez, nunca muda.
ALTER TABLE totem ADD COLUMN ref uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE totem ADD CONSTRAINT totem_ref_unica UNIQUE (ref);
CREATE FUNCTION totem_conta_ref_nao_muda() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.ref IS DISTINCT FROM OLD.ref THEN
    RAISE EXCEPTION 'A referência do totem não muda.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_conta_ref_nao_muda BEFORE UPDATE OF ref ON totem FOR EACH ROW EXECUTE FUNCTION totem_conta_ref_nao_muda();

-- 1. Os códigos do QR. Um aberto por totem (índice único parcial). Fim: usado (conectou), substituido (o totem pediu outro),
--    vencido (passou dos 2 minutos; fica com a hora em que venceu), cancelado (o totem saiu da tela, cancelou ou reiniciou)
--    ou revogado (o totem foi revogado).
CREATE TABLE totem_conta_codigo (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id     integer NOT NULL REFERENCES totem (id),
  resumo       bytea NOT NULL UNIQUE CHECK (octet_length(resumo) = 32),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em    timestamptz NOT NULL,
  encerrado_em timestamptz,
  encerramento text CHECK (encerramento IN ('usado', 'substituido', 'vencido', 'cancelado', 'revogado')),
  CONSTRAINT totem_conta_codigo_encerrado CHECK ((encerrado_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT totem_conta_codigo_prazo CHECK (expira_em = criado_em + interval '2 minutes'),
  CONSTRAINT totem_conta_codigo_ordem CHECK (encerrado_em IS NULL OR encerrado_em >= criado_em)
);
CREATE UNIQUE INDEX totem_conta_codigo_aberto ON totem_conta_codigo (totem_id) WHERE encerrado_em IS NULL;
CREATE INDEX totem_conta_codigo_criado ON totem_conta_codigo (totem_id, criado_em);

-- 2. As conexões: qual conta, em qual totem, por qual código (uma conexão por código: uso único também no esquema) e por
--    qual sessão da conta (o login no celular que confirmou). Uma aberta por totem e uma aberta por conta. `visto_em`: a
--    última vez que o totem perguntou a situação (no máximo uma gravação a cada 10 s); 90 s sem perguntar, a conexão acaba.
CREATE TABLE totem_conta_conexao (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id          integer NOT NULL REFERENCES totem (id),
  conta_id          integer NOT NULL REFERENCES cliente_conta (id),
  codigo_id         bigint NOT NULL UNIQUE REFERENCES totem_conta_codigo (id),
  cliente_sessao_id bigint NOT NULL REFERENCES cliente_sessao (id),
  conectada_em      timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em         timestamptz NOT NULL,
  visto_em          timestamptz NOT NULL,
  -- H78: "Sou eu" no totem. Antes disso a conexão não vale (sem pontos, sem nome no topo).
  confirmada_em     timestamptz,
  encerrada_em      timestamptz,
  encerramento      text CHECK (encerramento IN ('sair', 'inatividade', 'cancelar', 'pagar', 'reinicio', 'nao_sou_eu', 'celular', 'outro_totem',
                                                 'sem_sinal', 'vencida', 'nao_confirmada', 'conta_saiu', 'revogado')),
  CONSTRAINT totem_conta_conexao_encerrada CHECK ((encerrada_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT totem_conta_conexao_prazo CHECK (expira_em = conectada_em + interval '30 minutes'),
  CONSTRAINT totem_conta_conexao_ordem CHECK (visto_em >= conectada_em AND (encerrada_em IS NULL OR encerrada_em >= conectada_em)
    AND (confirmada_em IS NULL OR confirmada_em >= conectada_em))
);
CREATE UNIQUE INDEX totem_conta_conexao_aberta_totem ON totem_conta_conexao (totem_id) WHERE encerrada_em IS NULL;
CREATE UNIQUE INDEX totem_conta_conexao_aberta_conta ON totem_conta_conexao (conta_id) WHERE encerrada_em IS NULL;
CREATE INDEX totem_conta_conexao_conta ON totem_conta_conexao (conta_id, conectada_em);

-- 3. Só os passos permitidos (RC-17): a hora é do banco; o código só é encerrado, uma vez; a conexão só anda o `visto_em`
--    (enquanto aberta) e é encerrada uma vez. Nada se apaga, nada se esvazia.
CREATE FUNCTION totem_conta_codigo_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.criado_em := clock_timestamp();
    NEW.expira_em := NEW.criado_em + interval '2 minutes';
    NEW.encerrado_em := NULL;
    NEW.encerramento := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrado_em IS NOT NULL OR NEW.encerrado_em IS NULL
     OR (NEW.id, NEW.totem_id, NEW.resumo, NEW.criado_em, NEW.expira_em) IS DISTINCT FROM (OLD.id, OLD.totem_id, OLD.resumo, OLD.criado_em, OLD.expira_em) THEN
    RAISE EXCEPTION 'O código do QR do totem só é encerrado, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento = 'vencido' AND NEW.encerrado_em <> OLD.expira_em THEN
    RAISE EXCEPTION 'Código vencido fica marcado com a hora em que venceu.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento <> 'vencido' AND OLD.expira_em <= NEW.encerrado_em THEN
    RAISE EXCEPTION 'Código já vencido só pode ser marcado como vencido.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_conta_codigo_guardar BEFORE INSERT OR UPDATE OR DELETE ON totem_conta_codigo FOR EACH ROW EXECUTE FUNCTION totem_conta_codigo_guardar();
CREATE TRIGGER totem_conta_codigo_sem_truncate BEFORE TRUNCATE ON totem_conta_codigo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION totem_conta_conexao_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.conectada_em := clock_timestamp();
    NEW.expira_em := NEW.conectada_em + interval '30 minutes';
    NEW.visto_em := NEW.conectada_em;
    NEW.confirmada_em := NULL;
    NEW.encerrada_em := NULL;
    NEW.encerramento := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrada_em IS NOT NULL
     OR (NEW.id, NEW.totem_id, NEW.conta_id, NEW.codigo_id, NEW.cliente_sessao_id, NEW.conectada_em, NEW.expira_em) IS DISTINCT FROM
        (OLD.id, OLD.totem_id, OLD.conta_id, OLD.codigo_id, OLD.cliente_sessao_id, OLD.conectada_em, OLD.expira_em)
     OR NEW.visto_em < OLD.visto_em
     OR (OLD.confirmada_em IS NOT NULL AND NEW.confirmada_em IS DISTINCT FROM OLD.confirmada_em)
     OR (OLD.confirmada_em IS NULL AND NEW.confirmada_em IS NOT NULL AND NEW.encerrada_em IS NOT NULL) THEN
    RAISE EXCEPTION 'A conexão do totem só anda: o último contato do totem, o "Sou eu" e o fim, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento = 'vencida' AND NEW.encerrada_em <> OLD.expira_em THEN
    RAISE EXCEPTION 'Conexão vencida fica marcada com a hora em que venceu.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_conta_conexao_guardar BEFORE INSERT OR UPDATE OR DELETE ON totem_conta_conexao FOR EACH ROW EXECUTE FUNCTION totem_conta_conexao_guardar();
CREATE TRIGGER totem_conta_conexao_sem_truncate BEFORE TRUNCATE ON totem_conta_conexao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. A sessão da conta (o login no celular) pelo segredo do cookie: valendo, de conta não apagada e com os dados. O mesmo
--    critério de `contaDaSessao` (cliente-conta.ts) e de clube_mesa_ligar (0112). Só para as funções abaixo.
CREATE FUNCTION totem_conta_sessao(p_segredo_conta text) RETURNS TABLE (sessao_id bigint, conta_id integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.id, s.conta_id FROM cliente_sessao s
  WHERE p_segredo_conta IS NOT NULL AND s.resumo = sha256(convert_to(p_segredo_conta, 'UTF8')) AND s.encerrada_em IS NULL AND s.expira_em > now()
    AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = s.conta_id)
    AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = s.conta_id)
$$;

-- 5. Arruma o totem (com a linha do totem travada por quem chama; `p_agora` é a hora lida DEPOIS da trava, a mesma em todas as
--    comparações e gravações de quem chama): o código aberto que venceu fica "vencido" (na hora em que venceu). A conexão
--    aberta acaba pelo que aconteceu PRIMEIRO (revisão do PR 442, B2), com a hora em que aconteceu: 30 minutos ("vencida"), o
--    totem 90 s sem perguntar ("sem_sinal") ou 2 minutos sem o "Sou eu" ("nao_confirmada", H78). Depois, a que sobrou acaba se
--    a sessão da conta que confirmou acabou ou a conta foi apagada ("conta_saiu").
CREATE FUNCTION totem_conta_arrumar(p_totem integer, p_agora timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE totem_conta_codigo c SET encerrado_em = c.expira_em, encerramento = 'vencido'
  WHERE c.totem_id = p_totem AND c.encerrado_em IS NULL AND c.expira_em <= p_agora;
  UPDATE totem_conta_conexao x SET encerrada_em = f.em, encerramento = f.motivo
  FROM (SELECT y.id, m.em, m.motivo FROM totem_conta_conexao y
        CROSS JOIN LATERAL (
          SELECT v.em, v.motivo FROM (VALUES (y.expira_em, 'vencida'), (y.visto_em + interval '90 seconds', 'sem_sinal'),
                                             (CASE WHEN y.confirmada_em IS NULL THEN y.conectada_em + interval '2 minutes' END, 'nao_confirmada')) v (em, motivo)
          WHERE v.em IS NOT NULL AND v.em <= p_agora ORDER BY v.em, v.motivo LIMIT 1) m
        WHERE y.totem_id = p_totem AND y.encerrada_em IS NULL) f
  WHERE x.id = f.id;
  UPDATE totem_conta_conexao x SET encerrada_em = p_agora, encerramento = 'conta_saiu'
  WHERE x.totem_id = p_totem AND x.encerrada_em IS NULL
    AND NOT EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = x.cliente_sessao_id AND s.encerrada_em IS NULL AND s.expira_em > p_agora
                      AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = s.conta_id)
                      AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = s.conta_id));
END $$;

-- 6. Totem: um código novo para o QR ("Tenho o app"). O domínio sorteia o código e manda só o resumo. Sob a trava do totem;
--    a hora é lida depois da trava (vale para todas as funções abaixo). Resultado: ok (com o número, o prazo e a hora do
--    banco), conectado (já tem conta ligada: "Sair" antes), limite (30 códigos do mesmo totem em 10 minutos, H73) ou sem_totem
--    (token que não é de totem pareado e não revogado).
CREATE FUNCTION totem_conta_codigo_novo(p_token_resumo text, p_codigo_resumo bytea)
RETURNS TABLE (resultado text, codigo_id bigint, expira_em timestamptz, agora timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  v_agora timestamptz;
  v_id bigint;
  v_expira timestamptz;
  v_criado timestamptz;
BEGIN
  IF p_codigo_resumo IS NULL OR octet_length(p_codigo_resumo) <> 32 THEN
    RAISE EXCEPTION 'Resumo do código do QR inválido.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NOT NULL THEN
    -- Depois da trava, de novo (pode ter sido revogado enquanto esperava).
    SELECT t.id INTO v_totem FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL FOR UPDATE;
  END IF;
  v_agora := clock_timestamp();
  IF v_totem IS NULL THEN
    RETURN QUERY SELECT 'sem_totem'::text, NULL::bigint, NULL::timestamptz, v_agora;
    RETURN;
  END IF;
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  IF EXISTS (SELECT 1 FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL) THEN
    RETURN QUERY SELECT 'conectado'::text, NULL::bigint, NULL::timestamptz, v_agora;
    RETURN;
  END IF;
  IF (SELECT count(*) FROM totem_conta_codigo c WHERE c.totem_id = v_totem AND c.criado_em > v_agora - interval '10 minutes') >= 30 THEN
    RETURN QUERY SELECT 'limite'::text, NULL::bigint, NULL::timestamptz, v_agora;
    RETURN;
  END IF;
  UPDATE totem_conta_codigo c SET encerrado_em = v_agora, encerramento = 'substituido' WHERE c.totem_id = v_totem AND c.encerrado_em IS NULL;
  INSERT INTO totem_conta_codigo (totem_id, resumo) VALUES (v_totem, p_codigo_resumo) RETURNING id, totem_conta_codigo.expira_em, totem_conta_codigo.criado_em INTO v_id, v_expira, v_criado;
  -- "agora" é a hora do código (a do banco), para a tela contar os 2 minutos sem depender do relógio do aparelho.
  RETURN QUERY SELECT 'ok'::text, v_id, v_expira, v_criado;
END $$;

-- 7. Totem: a situação (a cada poucos segundos, enquanto mostra o QR ou está conectado). Sob a trava do totem, arruma e grava
--    o contato do totem na conexão aberta (no máximo a cada 10 s). Devolve: confirmar (a conexão chegou e espera o "Sou eu":
--    só o primeiro nome, H78), conectado (SÓ o primeiro nome, se é do Clube e,
--    se for, os pontos para trocar agora, nunca negativos; H15), aguardando (o código pedido, deste totem, ainda vale; com o
--    prazo) ou livre (nada; `fim` diz por quê, sem dado pessoal: vencido para o código que venceu ou foi trocado,
--    desconectado para a conexão que acabou). Para token que não é de totem pareado e não revogado: sem_totem.
CREATE FUNCTION totem_conta_situacao(p_token_resumo text, p_codigo_id bigint)
RETURNS TABLE (estado text, fim text, expira_em timestamptz, primeiro_nome text, membro boolean, pontos integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  v_agora timestamptz;
  v_conexao bigint;
  v_conta integer;
  v_confirmada boolean;
  v_codigo bigint;
  v_aberto boolean;
  v_usado boolean;
  v_expira timestamptz;
  v_nome text;
  v_membro boolean;
  v_pontos integer;
BEGIN
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NOT NULL THEN
    SELECT t.id INTO v_totem FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL FOR UPDATE;
  END IF;
  IF v_totem IS NULL THEN
    RETURN QUERY SELECT 'sem_totem'::text, NULL::text, NULL::timestamptz, NULL::text, NULL::boolean, NULL::integer;
    RETURN;
  END IF;
  v_agora := clock_timestamp();
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  SELECT y.id, y.conta_id, y.confirmada_em IS NOT NULL INTO v_conexao, v_conta, v_confirmada
  FROM totem_conta_conexao y WHERE y.totem_id = v_totem AND y.encerrada_em IS NULL;
  IF v_conexao IS NOT NULL THEN
    UPDATE totem_conta_conexao y SET visto_em = v_agora WHERE y.id = v_conexao AND y.visto_em <= v_agora - interval '10 seconds';
    SELECT left((regexp_split_to_array(btrim(d.nome), '\s+'))[1], 20) INTO v_nome FROM cliente_dados d WHERE d.conta_id = v_conta;
    -- H78: antes do "Sou eu", só o primeiro nome, para a pergunta "Você é Ana?". Nada de pontos.
    IF NOT v_confirmada THEN
      RETURN QUERY SELECT 'confirmar'::text, NULL::text, NULL::timestamptz, v_nome, NULL::boolean, NULL::integer;
      RETURN;
    END IF;
    v_membro := clube_membro_ativo(v_conta) IS NOT NULL;
    IF v_membro THEN
      v_pontos := greatest(0,
        coalesce((SELECT sum(m.pontos) FROM clube_ponto_movimento m WHERE m.conta_id = v_conta), 0)
        - coalesce((SELECT sum(l.restante) FROM clube_pontos_lotes(v_conta) l WHERE l.expira_em <= v_agora AND l.restante > 0), 0))::integer;
    END IF;
    RETURN QUERY SELECT 'conectado'::text, NULL::text, NULL::timestamptz, v_nome, v_membro, v_pontos;
    RETURN;
  END IF;
  IF p_codigo_id IS NOT NULL THEN
    SELECT y.id, y.encerrado_em IS NULL, y.encerramento = 'usado', y.expira_em INTO v_codigo, v_aberto, v_usado, v_expira
    FROM totem_conta_codigo y WHERE y.id = p_codigo_id AND y.totem_id = v_totem;
    IF v_codigo IS NOT NULL THEN
      RETURN QUERY SELECT CASE WHEN v_aberto THEN 'aguardando' ELSE 'livre' END::text,
        CASE WHEN v_aberto THEN NULL WHEN v_usado THEN 'desconectado' ELSE 'vencido' END::text,
        CASE WHEN v_aberto THEN v_expira END, NULL::text, NULL::boolean, NULL::integer;
      RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT 'livre'::text, NULL::text, NULL::timestamptz, NULL::text, NULL::boolean, NULL::integer;
END $$;

-- 8. Totem: desconectar (H16) e encerrar o QR aberto. Motivos do totem: sair, inatividade, cancelar, pagar, reinicio (o app
--    do totem abriu de novo) e nao_sou_eu (H78: "Não sou eu" na pergunta da conexão que chegou). Devolve se havia conexão aberta. Sem totem válido: falso (a revogação já desconectou).
CREATE FUNCTION totem_conta_encerrar(p_token_resumo text, p_motivo text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_totem integer;
  v_agora timestamptz;
  v_havia integer;
BEGIN
  IF p_motivo IS NULL OR p_motivo NOT IN ('sair', 'inatividade', 'cancelar', 'pagar', 'reinicio', 'nao_sou_eu') THEN
    RAISE EXCEPTION 'Motivo de desconectar do totem desconhecido.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NOT NULL THEN
    SELECT t.id INTO v_totem FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL FOR UPDATE;
  END IF;
  IF v_totem IS NULL THEN
    RETURN false;
  END IF;
  v_agora := clock_timestamp();
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  UPDATE totem_conta_codigo c SET encerrado_em = v_agora, encerramento = 'cancelado' WHERE c.totem_id = v_totem AND c.encerrado_em IS NULL;
  UPDATE totem_conta_conexao x SET encerrada_em = v_agora, encerramento = p_motivo WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL;
  GET DIAGNOSTICS v_havia = ROW_COUNT;
  RETURN v_havia > 0;
END $$;

-- 8b. Totem: "Sou eu" (H78). Sob a trava do totem: a conexão aberta e ainda sem confirmação passa a valer. Devolve se havia
--     uma esperando (falso: já confirmada, acabou ou nunca houve).
CREATE FUNCTION totem_conta_confirmar(p_token_resumo text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_totem integer;
  v_agora timestamptz;
  v_havia integer;
BEGIN
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NOT NULL THEN
    SELECT t.id INTO v_totem FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL FOR UPDATE;
  END IF;
  IF v_totem IS NULL THEN
    RETURN false;
  END IF;
  v_agora := clock_timestamp();
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  UPDATE totem_conta_conexao x SET confirmada_em = v_agora, visto_em = greatest(x.visto_em, v_agora)
  WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL AND x.confirmada_em IS NULL;
  GET DIAGNOSTICS v_havia = ROW_COUNT;
  RETURN v_havia > 0;
END $$;

-- 9. Loja (celular): a prévia "Conectar ao Totem X?" com o primeiro nome da própria conta. Resultado: ok, sem_conta (a sessão
--    não vale: entrar de novo) ou codigo_invalido (o MESMO para código errado, vencido, já usado, trocado, de totem revogado
--    ou não pareado: o celular não descobre qual foi). Só lê.
CREATE FUNCTION totem_conta_previa(p_codigo text, p_segredo_conta text)
RETURNS TABLE (resultado text, totem_ref uuid, totem_nome text, primeiro_nome text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_conta integer;
  v_ref uuid;
  v_nome text;
BEGIN
  SELECT s.conta_id INTO v_conta FROM totem_conta_sessao(p_segredo_conta) s;
  IF v_conta IS NULL THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;
  IF p_codigo IS NOT NULL AND p_codigo ~ '^[A-Za-z0-9_-]{43}$' THEN
    SELECT x.ref, x.nome INTO v_ref, v_nome FROM totem_conta_codigo c JOIN totem x ON x.id = c.totem_id
    WHERE c.resumo = sha256(convert_to(p_codigo, 'UTF8')) AND c.encerrado_em IS NULL AND c.expira_em > clock_timestamp()
      AND x.pareado_em IS NOT NULL AND x.revogado_em IS NULL;
  END IF;
  IF v_ref IS NULL THEN
    RETURN QUERY SELECT 'codigo_invalido'::text, NULL::uuid, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'ok'::text, v_ref, v_nome,
    (SELECT left((regexp_split_to_array(btrim(d.nome), '\s+'))[1], 20) FROM cliente_dados d WHERE d.conta_id = v_conta);
END $$;

-- 10. Loja (celular): conectar. O código, o segredo da sessão da conta e a referência do totem que a pessoa confirmou na tela
--     (código de outro totem: recusado). Travas sempre na mesma ordem: a da conta (duas conexões da mesma conta ao mesmo tempo
--     não passam juntas) e depois as linhas dos totens envolvidos (este e, se a conta já estava em outro, aquele), em ordem de
--     número (revisão do PR 442, B3: duas contas trocando de totem ao mesmo tempo não se travam). Dois celulares com o mesmo
--     código: o primeiro leva; o outro recebe codigo_invalido. Depois das travas, tudo é lido de novo (a sessão, o código, o
--     totem). A conexão da conta no outro totem é arrumada antes (B2: se já tinha acabado por outro motivo, fica esse) e só
--     então acaba ("outro_totem"). A conexão nova chega SEM confirmação (H78). Resultado: conectado (com o nome do totem),
--     sem_conta ou codigo_invalido (o mesmo para tudo o que não serve).
CREATE FUNCTION totem_conta_conectar(p_codigo text, p_segredo_conta text, p_totem_ref uuid)
RETURNS TABLE (resultado text, totem_nome text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_sessao bigint;
  v_conta integer;
  v_resumo bytea;
  v_totem integer;
  v_outro integer;
  v_agora timestamptz;
  t totem%ROWTYPE;
  c totem_conta_codigo%ROWTYPE;
BEGIN
  SELECT s.sessao_id, s.conta_id INTO v_sessao, v_conta FROM totem_conta_sessao(p_segredo_conta) s;
  IF v_conta IS NULL THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::text;
    RETURN;
  END IF;
  IF p_codigo IS NULL OR p_codigo !~ '^[A-Za-z0-9_-]{43}$' OR p_totem_ref IS NULL THEN
    RETURN QUERY SELECT 'codigo_invalido'::text, NULL::text;
    RETURN;
  END IF;
  v_resumo := sha256(convert_to(p_codigo, 'UTF8'));
  SELECT y.totem_id INTO v_totem FROM totem_conta_codigo y JOIN totem x ON x.id = y.totem_id WHERE y.resumo = v_resumo AND x.ref = p_totem_ref;
  IF v_totem IS NULL THEN
    RETURN QUERY SELECT 'codigo_invalido'::text, NULL::text;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_conta_conexao'), v_conta);
  SELECT x.totem_id INTO v_outro FROM totem_conta_conexao x WHERE x.conta_id = v_conta AND x.encerrada_em IS NULL AND x.totem_id <> v_totem;
  PERFORM 1 FROM totem y WHERE y.id IN (v_totem, v_outro) ORDER BY y.id FOR UPDATE;
  v_agora := clock_timestamp();
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  IF v_outro IS NOT NULL THEN
    PERFORM totem_conta_arrumar(v_outro, v_agora);
  END IF;
  -- Depois das travas, de novo: o totem (pode ter sido revogado), o código (o outro celular pode ter usado; pode ter sido
  -- trocado ou vencido) e a sessão (pode ter saído da conta enquanto esperava).
  SELECT * INTO t FROM totem y WHERE y.id = v_totem;
  SELECT * INTO c FROM totem_conta_codigo y WHERE y.resumo = v_resumo FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM totem_conta_sessao(p_segredo_conta) s WHERE s.sessao_id = v_sessao) THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::text;
    RETURN;
  END IF;
  IF c.encerrado_em IS NOT NULL OR c.expira_em <= v_agora OR t.pareado_em IS NULL OR t.revogado_em IS NOT NULL
     OR EXISTS (SELECT 1 FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL) THEN
    RETURN QUERY SELECT 'codigo_invalido'::text, NULL::text;
    RETURN;
  END IF;
  UPDATE totem_conta_conexao x SET encerrada_em = v_agora, encerramento = 'outro_totem' WHERE x.conta_id = v_conta AND x.encerrada_em IS NULL;
  UPDATE totem_conta_codigo y SET encerrado_em = v_agora, encerramento = 'usado' WHERE y.id = c.id;
  INSERT INTO totem_conta_conexao (totem_id, conta_id, codigo_id, cliente_sessao_id) VALUES (v_totem, v_conta, c.id, v_sessao);
  RETURN QUERY SELECT 'conectado'::text, t.nome;
END $$;

-- 11. Loja (celular): a conexão aberta da própria conta (o nome do totem, desde quando e se o totem já confirmou "Sou eu",
--     H78), para o celular mostrar "Conectado ao Totem X" e o "Desconectar". Só lê; os mesmos prazos da arrumação.
CREATE FUNCTION totem_conta_do_celular(p_segredo_conta text) RETURNS TABLE (totem_nome text, conectada_em timestamptz, confirmada boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.nome, x.conectada_em, x.confirmada_em IS NOT NULL FROM totem_conta_sessao(p_segredo_conta) k
  JOIN totem_conta_conexao x ON x.conta_id = k.conta_id AND x.encerrada_em IS NULL
  JOIN totem t ON t.id = x.totem_id
  WHERE x.expira_em > clock_timestamp() AND x.visto_em > clock_timestamp() - interval '90 seconds' AND t.revogado_em IS NULL
    AND (x.confirmada_em IS NOT NULL OR x.conectada_em > clock_timestamp() - interval '2 minutes')
$$;

-- 12. Loja (celular): "Desconectar do totem" (H16, adendo item 6: "Sair" no totem e no celular). Trava a conta e depois o
--     totem (a mesma ordem de conectar) e arruma o totem antes (revisão do PR 442, B2: a conexão que já tinha acabado por outro
--     motivo fica com ele). Devolve se havia conexão aberta.
CREATE FUNCTION totem_conta_sair_celular(p_segredo_conta text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v_totem integer;
  v_agora timestamptz;
  v_havia integer;
BEGIN
  SELECT s.conta_id INTO v_conta FROM totem_conta_sessao(p_segredo_conta) s;
  IF v_conta IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_conta_conexao'), v_conta);
  SELECT x.totem_id INTO v_totem FROM totem_conta_conexao x WHERE x.conta_id = v_conta AND x.encerrada_em IS NULL;
  IF v_totem IS NULL THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM totem t WHERE t.id = v_totem FOR UPDATE;
  v_agora := clock_timestamp();
  PERFORM totem_conta_arrumar(v_totem, v_agora);
  UPDATE totem_conta_conexao x SET encerrada_em = v_agora, encerramento = 'celular' WHERE x.conta_id = v_conta AND x.encerrada_em IS NULL;
  GET DIAGNOSTICS v_havia = ROW_COUNT;
  RETURN v_havia > 0;
END $$;

-- 13. Revogar o totem desconecta na hora, na mesma transação (a gestão grava a revogação; o gatilho, como o dono das
--     tabelas, encerra o QR aberto e a conexão aberta daquele totem).
CREATE FUNCTION totem_conta_ao_revogar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_agora timestamptz := clock_timestamp();
BEGIN
  PERFORM totem_conta_arrumar(NEW.id, v_agora);
  UPDATE totem_conta_codigo c SET encerrado_em = v_agora, encerramento = 'revogado' WHERE c.totem_id = NEW.id AND c.encerrado_em IS NULL;
  UPDATE totem_conta_conexao x SET encerrada_em = v_agora, encerramento = 'revogado' WHERE x.totem_id = NEW.id AND x.encerrada_em IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER totem_conta_ao_revogar AFTER UPDATE OF revogado_em ON totem FOR EACH ROW
  WHEN (OLD.revogado_em IS NULL AND NEW.revogado_em IS NOT NULL) EXECUTE FUNCTION totem_conta_ao_revogar();

-- 14. Permissões. Funções novas: nenhuma para PUBLIC. As quatro do totem só para o erp_totem; as quatro do celular só para o
--     erp_loja (papeis-regras.ts: FUNCOES_DO_TOTEM e FUNCOES_DA_LOJA). As duas tabelas: nenhum papel lê nem grava direto
--     (nem a gestão, nem o worker, nem a loja, nem o totem). Se os papéis já existem, aplica agora (a cada implantação o
--     papeis.ts aplica de novo, pelas listas do papeis-regras.ts).
REVOKE ALL ON FUNCTION totem_conta_ref_nao_muda(), totem_conta_confirmar(text), totem_conta_codigo_guardar(), totem_conta_conexao_guardar(), totem_conta_sessao(text), totem_conta_arrumar(integer, timestamptz),
  totem_conta_codigo_novo(text, bytea), totem_conta_situacao(text, bigint), totem_conta_encerrar(text, text), totem_conta_previa(text, text),
  totem_conta_conectar(text, text, uuid), totem_conta_do_celular(text), totem_conta_sair_celular(text), totem_conta_ao_revogar() FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja', 'erp_totem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON totem_conta_codigo, totem_conta_conexao FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION totem_conta_sessao(text), totem_conta_arrumar(integer, timestamptz), totem_conta_codigo_novo(text, bytea), '
        'totem_conta_situacao(text, bigint), totem_conta_encerrar(text, text), totem_conta_previa(text, text), totem_conta_conectar(text, text, uuid), '
        'totem_conta_do_celular(text), totem_conta_sair_celular(text), totem_conta_confirmar(text) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_codigo_novo(text, bytea), totem_conta_situacao(text, bigint), totem_conta_encerrar(text, text),
      totem_conta_confirmar(text) TO erp_totem;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_previa(text, text), totem_conta_conectar(text, text, uuid), totem_conta_do_celular(text),
      totem_conta_sair_celular(text) TO erp_loja;
  END IF;
END $$;
