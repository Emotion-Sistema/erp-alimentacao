-- 0108: Clube E-MOTION, parte 6b: as CAMPANHAS por notificação e o aviso antes de vencer os pontos (decisão 0072; RC-21:
-- "campanhas só por notificação do aplicativo, só para quem aceitou"; decisão 0071, o Web Push da E28). Hipóteses H129 a
-- H139, aprovadas pela autorização de 24/12/2026, noite. Reversível (0108 down, recusada se alguma campanha já foi enviada,
-- algum aparelho já se inscreveu ou alguma chave já foi mudada).
--
-- Mandar mensagem a clientes pede a confirmação ESPECÍFICA do responsável (CLAUDE.md), mesmo depois de "Publique tudo". Por
-- isso nada sai sozinho:
-- 1. clube_chave: a chave geral "Campanhas do Clube" (e a do aviso antes de vencer), só de inserção (quem, quando, por quê).
--    Sem nenhuma linha, DESLIGADA. Só os sócios e o programador ligam (o código confere clube.enviar_campanhas). O aviso
--    antes de vencer (H39) fica travado no banco até a resposta do jurídico (pergunta 15): ligar é recusado.
-- 2. clube_ofertas_inscricao: o aparelho em que o MEMBRO, logado, tocou em "Receber ofertas neste celular" (o endereço do
--    servidor de push do navegador e as chaves do aparelho, como na 0071). Só membro ativo com as ofertas aceitas, na sessão
--    da conta; no máximo 5 aparelhos. Desligar as ofertas, sair do Clube ou apagar a conta encerra na hora (gatilho); sair da
--    conta, o worker encerra (a sessão) e limpa os dados do aparelho.
-- 3. A campanha só é enviada pela função clube_campanha_enviar, chamada pela gestão quando um sócio toca em "Enviar agora"
--    (com a prévia de quantos recebem). Ela confere a chave geral ligada, o Clube ligado, a casa aberta e o limite da semana,
--    escolhe o público (só membros ativos com as ofertas aceitas e um aparelho inscrito; nunca alergias nem outro dado de
--    saúde), tira quem passou do limite por pessoa (H132), grava um aviso por aparelho, o disparo (quem, quando, quantos) e a
--    campanha como enviada, tudo numa transação. A campanha só passa a "enviada" com o disparo (gatilho). O agendamento NÃO
--    envia sozinho (H130).
-- 4. clube_aviso_envio: cada aviso a um aparelho (da campanha ou do vencimento), que o worker manda (Web Push). Cada um leva
--    o código de descadastro: o toque em "Não quero mais ofertas" na notificação desliga as ofertas da conta
--    (clube_ofertas_descadastrar, da loja).
-- Papéis: a gestão envia e vê a prévia pelas funções, lê os disparos e conta os avisos (sem o endereço, as chaves nem o
-- código); a loja insere a inscrição e o fim e descadastra pela função; o worker lê e manda os avisos e limpa as inscrições.

-- 1. As chaves.
CREATE TABLE clube_chave (
  id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chave  text NOT NULL CHECK (chave IN ('campanhas', 'aviso_vencimento')),
  ligada boolean NOT NULL,
  por    integer NOT NULL REFERENCES usuario (id),
  em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  motivo text CHECK (length(btrim(motivo)) BETWEEN 2 AND 120 AND motivo !~ '[[:cntrl:]]')
);
CREATE TRIGGER clube_chave_imutavel BEFORE UPDATE OR DELETE ON clube_chave FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_chave_sem_truncate BEFORE TRUNCATE ON clube_chave FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION clube_chave_ligada(p_chave text) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT x.ligada FROM clube_chave x WHERE x.chave = p_chave ORDER BY x.id DESC LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION clube_chave_ligada(text) FROM PUBLIC;

-- Quem pode ligar a chave e enviar (a mesma lista de `clube.enviar_campanhas` no código, H145; um teste compara): usuário
-- ativo com o cargo de sócio investidor (dono), sócio gerente (gerente_geral) ou programador. O código confere o cargo com
-- que a pessoa age; o banco confere de novo que ela tem um desses cargos (revisão do PR 412, B6).
CREATE FUNCTION clube_pode_enviar_campanhas(p_usuario integer) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
                 WHERE u.id = p_usuario AND u.ativo AND p.removido_em IS NULL AND p.perfil_codigo IN ('dono', 'gerente_geral', 'programador'))
$$;
REVOKE ALL ON FUNCTION clube_pode_enviar_campanhas(integer) FROM PUBLIC;

-- O aviso antes de vencer os pontos (H39) depende da pergunta 15 ao jurídico: até a resposta, ligar é recusado aqui. Depois
-- da resposta, uma migração nova tira esta trava (e o texto vai em versão nova). E só quem pode enviar muda uma chave.
CREATE FUNCTION clube_chave_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT clube_pode_enviar_campanhas(NEW.por) THEN
    RAISE EXCEPTION 'Só os sócios e o programador mudam as chaves do Clube.' USING ERRCODE = 'insufficient_privilege', HINT = 'sem_permissao';
  END IF;
  IF NEW.chave = 'aviso_vencimento' AND NEW.ligada THEN
    RAISE EXCEPTION 'O aviso antes de vencer os pontos espera a resposta do jurídico (pergunta 15): não liga ainda.' USING ERRCODE = 'check_violation', HINT = 'aguarda_juridico';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_chave_confere() FROM PUBLIC;
CREATE TRIGGER clube_chave_confere BEFORE INSERT ON clube_chave FOR EACH ROW EXECUTE FUNCTION clube_chave_confere();

-- 2. Os aparelhos que recebem as ofertas.
CREATE TABLE clube_ofertas_inscricao (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ref             uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  conta_id        integer NOT NULL REFERENCES cliente_conta (id),
  sessao_id       bigint NOT NULL REFERENCES cliente_sessao (id),
  endpoint        text CHECK (endpoint ~ '^https://[^/?#@\s]+/' AND length(endpoint) <= 1024),
  p256dh          text CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth            text CHECK (auth ~ '^[A-Za-z0-9_-]{22}$'),
  endpoint_resumo bytea NOT NULL CHECK (octet_length(endpoint_resumo) = 32),
  criada_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  limpa_em        timestamptz,
  CONSTRAINT clube_ofertas_inscricao_dados CHECK (
    (limpa_em IS NULL AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL)
    OR (limpa_em IS NOT NULL AND endpoint IS NULL AND p256dh IS NULL AND auth IS NULL))
);
CREATE INDEX clube_ofertas_inscricao_conta ON clube_ofertas_inscricao (conta_id);
CREATE INDEX clube_ofertas_inscricao_com_dados ON clube_ofertas_inscricao (id) WHERE limpa_em IS NULL;

CREATE TABLE clube_ofertas_inscricao_fim (
  inscricao_id bigint PRIMARY KEY REFERENCES clube_ofertas_inscricao (id),
  -- cliente: tocou em "Parar neste celular"; saiu_da_conta: a sessão acabou; ofertas_desligadas: desligou as ofertas, saiu do
  -- Clube ou apagou a conta (também o descadastro pela notificação); servidor_recusou: 404/410 do servidor de push;
  -- outra_conta: o mesmo aparelho foi ligado por outra conta (revisão do PR 412, B4).
  motivo       text NOT NULL CHECK (motivo IN ('cliente', 'saiu_da_conta', 'ofertas_desligadas', 'servidor_recusou', 'outra_conta')),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER clube_ofertas_inscricao_fim_imutavel BEFORE UPDATE OR DELETE ON clube_ofertas_inscricao_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();

-- Quantos aparelhos uma conta inscreve ao mesmo tempo (como os 5 por pedido da 0071).
CREATE FUNCTION clube_ofertas_aparelhos_por_conta() RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 5
$$;
REVOKE ALL ON FUNCTION clube_ofertas_aparelhos_por_conta() FROM PUBLIC;

-- A inscrição ativa: sem fim, com os dados e a sessão valendo.
CREATE FUNCTION clube_ofertas_inscricao_ativa(p_inscricao bigint) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM clube_ofertas_inscricao i JOIN cliente_sessao s ON s.id = i.sessao_id
                 WHERE i.id = p_inscricao AND i.limpa_em IS NULL AND s.encerrada_em IS NULL AND s.expira_em > now()
                   AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id))
$$;
REVOKE ALL ON FUNCTION clube_ofertas_inscricao_ativa(bigint) FROM PUBLIC;

-- O membro que recebe ofertas agora: ativo no Clube, com as ofertas aceitas no cadastro e a conta não apagada.
CREATE FUNCTION clube_recebe_ofertas(p_conta integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT clube_membro_ativo(p_conta) IS NOT NULL
     AND EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = p_conta AND d.ofertas)
     AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
$$;
REVOKE ALL ON FUNCTION clube_recebe_ofertas(integer) FROM PUBLIC;

-- A inscrição nasce coerente: a sessão ativa é da própria conta, o membro recebe ofertas, no máximo 5 aparelhos (trava da
-- conta: dois toques ao mesmo tempo não passam do teto).
CREATE FUNCTION clube_ofertas_inscricao_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_ofertas:' || NEW.conta_id));
  IF NOT EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = NEW.sessao_id AND s.conta_id = NEW.conta_id AND s.encerrada_em IS NULL AND s.expira_em > now())
     OR NOT clube_recebe_ofertas(NEW.conta_id) OR NEW.limpa_em IS NOT NULL THEN
    RAISE EXCEPTION 'Aparelho para ofertas sem o membro com as ofertas aceitas ou sem a sessão da conta: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  -- O mesmo aparelho (o mesmo endereço) ligado antes por OUTRA conta: aquela inscrição termina (o aparelho é um só; as ofertas
  -- de uma conta não chegam ao aparelho em que outra pessoa entrou).
  INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo)
  SELECT i.id, 'outra_conta' FROM clube_ofertas_inscricao i
  WHERE i.endpoint_resumo = NEW.endpoint_resumo AND i.conta_id <> NEW.conta_id
    AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
  ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM clube_ofertas_inscricao i WHERE i.conta_id = NEW.conta_id AND clube_ofertas_inscricao_ativa(i.id)) >= clube_ofertas_aparelhos_por_conta() THEN
    RAISE EXCEPTION 'No máximo 5 aparelhos recebendo as ofertas do Clube.' USING ERRCODE = 'check_violation', HINT = 'aparelhos_demais';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_ofertas_inscricao_confere() FROM PUBLIC;
CREATE TRIGGER clube_ofertas_inscricao_confere BEFORE INSERT ON clube_ofertas_inscricao FOR EACH ROW EXECUTE FUNCTION clube_ofertas_inscricao_confere();

-- Só a limpeza muda a inscrição: depois do fim, uma vez, tirando o endereço e as chaves.
CREATE FUNCTION clube_ofertas_inscricao_so_limpa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.limpa_em IS NOT NULL OR NEW.limpa_em IS NULL
     OR NEW.endpoint IS NOT NULL OR NEW.p256dh IS NOT NULL OR NEW.auth IS NOT NULL
     OR (NEW.id, NEW.ref, NEW.conta_id, NEW.sessao_id, NEW.endpoint_resumo, NEW.criada_em) IS DISTINCT FROM (OLD.id, OLD.ref, OLD.conta_id, OLD.sessao_id, OLD.endpoint_resumo, OLD.criada_em)
     OR NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = OLD.id) THEN
    RAISE EXCEPTION 'A inscrição de ofertas só muda para ser limpa, uma vez, depois do fim.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_ofertas_inscricao_so_limpa() FROM PUBLIC;
CREATE TRIGGER clube_ofertas_inscricao_so_limpa BEFORE UPDATE OR DELETE ON clube_ofertas_inscricao FOR EACH ROW EXECUTE FUNCTION clube_ofertas_inscricao_so_limpa();

-- Desligar as ofertas (no cadastro, na conta ou pelo descadastro), sair do Clube ou apagar a conta (o cadastro do Clube sai):
-- os aparelhos da conta param NA HORA, por qualquer caminho.
CREATE FUNCTION clube_ofertas_param() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo)
  SELECT i.id, 'ofertas_desligadas' FROM clube_ofertas_inscricao i
  WHERE i.conta_id = OLD.conta_id AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clube_ofertas_param() FROM PUBLIC;
CREATE TRIGGER clube_ofertas_param_ao_desligar AFTER UPDATE OF ofertas ON clube_membro_dados FOR EACH ROW
  WHEN (OLD.ofertas AND NOT NEW.ofertas) EXECUTE FUNCTION clube_ofertas_param();
CREATE TRIGGER clube_ofertas_param_ao_sair AFTER DELETE ON clube_membro_dados FOR EACH ROW EXECUTE FUNCTION clube_ofertas_param();

-- 3. O disparo da campanha (quem enviou, quando e quantos), só de inserção, gravado só pela função do envio.
CREATE TABLE clube_campanha_disparo (
  campanha_id   integer PRIMARY KEY REFERENCES clube_campanha (id),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Quantas pessoas (contas) e quantos aparelhos; quantas ficaram de fora pelo limite por pessoa (H132).
  destinatarios integer NOT NULL CHECK (destinatarios >= 0),
  aparelhos     integer NOT NULL CHECK (aparelhos >= destinatarios),
  pulados       integer NOT NULL CHECK (pulados >= 0)
);
CREATE TRIGGER clube_campanha_disparo_imutavel BEFORE UPDATE OR DELETE ON clube_campanha_disparo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();

-- A campanha só vira "enviada" com o disparo gravado (pela função), e a enviada nunca muda.
CREATE FUNCTION clube_campanha_so_envia_pelo_disparo() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d record;
BEGIN
  IF OLD.situacao = 'enviada' THEN
    RAISE EXCEPTION 'Campanha enviada não muda (RC-17).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.situacao = 'enviada' THEN
    SELECT * INTO d FROM clube_campanha_disparo x WHERE x.campanha_id = NEW.id;
    IF d.campanha_id IS NULL OR NEW.destinatarios IS DISTINCT FROM d.destinatarios OR NEW.enviada_em IS DISTINCT FROM d.em THEN
      RAISE EXCEPTION 'Campanha só é enviada pela função do envio (com o disparo gravado).' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_campanha_so_envia_pelo_disparo() FROM PUBLIC;
CREATE TRIGGER clube_campanha_so_envia_pelo_disparo BEFORE UPDATE ON clube_campanha FOR EACH ROW EXECUTE FUNCTION clube_campanha_so_envia_pelo_disparo();
CREATE TRIGGER clube_campanha_nasce_agendada BEFORE INSERT ON clube_campanha FOR EACH ROW WHEN (NEW.situacao = 'enviada') EXECUTE FUNCTION recusar_alteracao();

-- 4. Os avisos a cada aparelho (campanha ou vencimento dos pontos).
CREATE TABLE clube_aviso_envio (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo         text NOT NULL CHECK (tipo IN ('campanha', 'vencimento')),
  campanha_id  integer REFERENCES clube_campanha (id),
  lote_id      bigint REFERENCES clube_ponto_movimento (id),
  -- Do vencimento: quantos pontos do lote vencem e quando (o texto do aviso).
  pontos       integer CHECK (pontos > 0),
  vence_em     timestamptz,
  inscricao_id bigint NOT NULL REFERENCES clube_ofertas_inscricao (id),
  conta_id     integer NOT NULL REFERENCES cliente_conta (id),
  -- O código do "Não quero mais ofertas" (vai cifrado dentro do aviso): só o worker lê; a loja só confere pela função.
  descadastro  text NOT NULL UNIQUE CHECK (descadastro ~ '^[0-9a-f]{64}$'),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  situacao     text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviado', 'sem_inscricao', 'desistiu', 'cancelado')),
  tentativas   smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 20),
  proxima_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  resposta     smallint,
  terminado_em timestamptz,
  CONSTRAINT clube_aviso_envio_tipo CHECK (
    (tipo = 'campanha' AND campanha_id IS NOT NULL AND lote_id IS NULL AND pontos IS NULL AND vence_em IS NULL)
    OR (tipo = 'vencimento' AND campanha_id IS NULL AND lote_id IS NOT NULL AND pontos IS NOT NULL AND vence_em IS NOT NULL)),
  CONSTRAINT clube_aviso_envio_fim CHECK ((situacao = 'pendente') = (terminado_em IS NULL)),
  CONSTRAINT clube_aviso_envio_um_por_campanha UNIQUE (campanha_id, inscricao_id),
  CONSTRAINT clube_aviso_envio_um_por_lote UNIQUE (lote_id, inscricao_id)
);
CREATE INDEX clube_aviso_envio_pendente ON clube_aviso_envio (proxima_em, id) WHERE situacao = 'pendente';
CREATE INDEX clube_aviso_envio_conta ON clube_aviso_envio (conta_id, criado_em);

-- O aviso só anda para a frente: nasce pendente; o tipo, o alvo, a conta e o código nunca mudam; o fim é uma vez.
CREATE FUNCTION clube_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.situacao <> 'pendente'
     OR (NEW.id, NEW.tipo, NEW.campanha_id, NEW.lote_id, NEW.pontos, NEW.vence_em, NEW.inscricao_id, NEW.conta_id, NEW.descadastro, NEW.criado_em)
        IS DISTINCT FROM (OLD.id, OLD.tipo, OLD.campanha_id, OLD.lote_id, OLD.pontos, OLD.vence_em, OLD.inscricao_id, OLD.conta_id, OLD.descadastro, OLD.criado_em) THEN
    RAISE EXCEPTION 'Aviso do Clube não muda depois de terminado, nem de destino (RC-17).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_aviso_envio_so_avanca() FROM PUBLIC;
CREATE TRIGGER clube_aviso_envio_so_avanca BEFORE UPDATE OR DELETE ON clube_aviso_envio FOR EACH ROW EXECUTE FUNCTION clube_aviso_envio_so_avanca();

-- O limite por pessoa (H132): no máximo 1 campanha a cada 24 horas e, em 7 dias corridos, o limite de campanhas por semana
-- dos sócios. Conta a campanha que o aparelho recebeu ou que ainda vai receber (o aviso criado).
CREATE FUNCTION clube_campanha_passa_do_limite(p_conta integer) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM clube_aviso_envio e WHERE e.conta_id = p_conta AND e.tipo = 'campanha' AND e.situacao IN ('pendente', 'enviado') AND e.criado_em > now() - interval '24 hours')
      OR (SELECT count(DISTINCT e.campanha_id) FROM clube_aviso_envio e WHERE e.conta_id = p_conta AND e.tipo = 'campanha' AND e.situacao IN ('pendente', 'enviado') AND e.criado_em > now() - interval '7 days')
         >= (SELECT r.campanhas_por_semana FROM clube_regras r WHERE r.id = 1)
$$;
REVOKE ALL ON FUNCTION clube_campanha_passa_do_limite(integer) FROM PUBLIC;

-- O público de uma campanha agora: cada aparelho ativo de cada membro que recebe ofertas e que está no público escolhido
-- (todos; quem faz aniversário no mês, pelo nascimento do cadastro, no relógio da loja; quem não fez pedido pelo aplicativo
-- nos últimos 30 dias). Nunca alergias nem outro dado de saúde. `pulado`: passou do limite por pessoa.
CREATE FUNCTION clube_campanha_publico_agora(p_campanha integer) RETURNS TABLE (conta_id integer, inscricao_id bigint, pulado boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT i.conta_id, i.id, clube_campanha_passa_do_limite(i.conta_id)
  FROM clube_campanha c
  JOIN clube_ofertas_inscricao i ON true
  JOIN clube_membro_dados d ON d.conta_id = i.conta_id
  WHERE c.id = p_campanha AND clube_ofertas_inscricao_ativa(i.id) AND clube_recebe_ofertas(i.conta_id)
    -- A segmentação (aniversário, tempo sem pedir) só para quem aceitou o texto que diz isso (2026-12-24 em diante, H144).
    AND (c.publico = 'todos'
         OR (SELECT a.versao FROM cliente_aceite a WHERE a.conta_id = i.conta_id AND a.tipo = 'ofertas' ORDER BY a.id DESC LIMIT 1) >= '2026-12-24')
    AND (c.publico = 'todos'
         OR (c.publico = 'aniversariantes_do_mes' AND extract(month FROM d.nascimento) = extract(month FROM hoje_na_loja()))
         OR (c.publico = 'sem_pedir_30_dias' AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.conta_id = i.conta_id AND o.criado_em > now() - interval '30 days')))
$$;
REVOKE ALL ON FUNCTION clube_campanha_publico_agora(integer) FROM PUBLIC;

-- A campanha é do dia em que foi enviada (H148): o aviso criado hoje, no relógio da unidade da campanha, ainda vale; depois
-- da virada do dia da loja, não (o worker cancela o que ainda não saiu).
CREATE FUNCTION clube_campanha_do_dia(p_campanha integer, p_criado timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (p_criado AT TIME ZONE u.fuso_horario)::date = (clock_timestamp() AT TIME ZONE u.fuso_horario)::date
                   FROM clube_campanha c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = p_campanha), false)
$$;
REVOKE ALL ON FUNCTION clube_campanha_do_dia(integer, timestamptz) FROM PUBLIC;

-- O resumo do que vai na campanha (título, texto e público): o envio só sai com o mesmo resumo que a prévia mostrou (B7).
CREATE FUNCTION clube_campanha_resumo(p_campanha integer) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(sha256(convert_to(c.titulo || chr(10) || c.texto || chr(10) || c.publico, 'UTF8')), 'hex') FROM clube_campanha c WHERE c.id = p_campanha
$$;
REVOKE ALL ON FUNCTION clube_campanha_resumo(integer) FROM PUBLIC;

-- A prévia (só números): quantas pessoas recebem, em quantos aparelhos, e quantas ficam de fora pelo limite por pessoa; e o
-- resumo do conteúdo (que o envio confere).
CREATE FUNCTION clube_campanha_previa(p_campanha integer, OUT destinatarios integer, OUT aparelhos integer, OUT pulados integer, OUT resumo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(DISTINCT p.conta_id) FILTER (WHERE NOT p.pulado)::int, count(*) FILTER (WHERE NOT p.pulado)::int, count(DISTINCT p.conta_id) FILTER (WHERE p.pulado)::int,
    clube_campanha_resumo(p_campanha)
  FROM clube_campanha_publico_agora(p_campanha) p
$$;
REVOKE ALL ON FUNCTION clube_campanha_previa(integer) FROM PUBLIC;

-- O envio (só a gestão chama, depois de conferir clube.enviar_campanhas e com a confirmação do sócio): a trava das campanhas
-- (a mesma do agendar), a campanha agendada, a chave geral ligada, o Clube ligado, a casa aberta agora e o limite da semana
-- (as campanhas ENVIADAS na semana do fuso da unidade). Grava um aviso por aparelho do público (sem os que passaram do
-- limite por pessoa), o disparo e a campanha enviada. Recusas com a dica certa para o código traduzir.
CREATE FUNCTION clube_campanha_enviar(p_campanha integer, p_usuario integer, p_confirmo integer, p_resumo text, OUT destinatarios integer, OUT aparelhos integer, OUT pulados integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c record;
  v_fuso text;
  v_semana integer;
  v_agora timestamptz := clock_timestamp();
BEGIN
  -- Só quem pode enviar (o banco confere de novo o cargo, B6).
  IF NOT clube_pode_enviar_campanhas(p_usuario) THEN
    RAISE EXCEPTION 'Só os sócios e o programador enviam campanhas.' USING ERRCODE = 'insufficient_privilege', HINT = 'sem_permissao';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube:campanhas'));
  SELECT x.* INTO c FROM clube_campanha x WHERE x.id = p_campanha FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'Campanha não encontrada.' USING ERRCODE = 'check_violation', HINT = 'campanha_nao_encontrada';
  END IF;
  IF c.situacao <> 'agendada' THEN
    RAISE EXCEPTION 'Só a campanha agendada pode ser enviada.' USING ERRCODE = 'check_violation', HINT = 'campanha_nao_agendada';
  END IF;
  IF NOT clube_chave_ligada('campanhas') THEN
    RAISE EXCEPTION 'A chave geral das campanhas do Clube está desligada.' USING ERRCODE = 'check_violation', HINT = 'campanhas_desligadas';
  END IF;
  IF NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'O Clube está desligado.' USING ERRCODE = 'check_violation', HINT = 'clube_desligado';
  END IF;
  IF NOT unidade_aberta_em(c.unidade_id, v_agora) THEN
    RAISE EXCEPTION 'Campanha só sai com a casa aberta.' USING ERRCODE = 'check_violation', HINT = 'casa_fechada';
  END IF;
  SELECT u.fuso_horario INTO v_fuso FROM unidade u WHERE u.id = c.unidade_id;
  SELECT count(*)::int INTO v_semana FROM clube_campanha x JOIN unidade xu ON xu.id = x.unidade_id
  WHERE x.situacao = 'enviada' AND date_trunc('week', x.enviada_em AT TIME ZONE xu.fuso_horario) = date_trunc('week', v_agora AT TIME ZONE v_fuso);
  IF v_semana >= (SELECT r.campanhas_por_semana FROM clube_regras r WHERE r.id = 1) THEN
    RAISE EXCEPTION 'O limite de campanhas da semana já foi atingido.' USING ERRCODE = 'check_violation', HINT = 'limite_da_semana';
  END IF;
  -- O conteúdo é o da prévia que o sócio viu (B7).
  IF p_resumo IS DISTINCT FROM clube_campanha_resumo(p_campanha) THEN
    RAISE EXCEPTION 'A campanha mudou depois da prévia.' USING ERRCODE = 'check_violation', HINT = 'conteudo_mudou';
  END IF;
  -- Sem trava por conta (revisão do PR 412, B2; H143): a trava das campanhas já põe os envios em fila, e um aparelho ligado
  -- no meio entra ou não; o número final é conferido contra o confirmado logo abaixo.
  WITH p AS (SELECT * FROM clube_campanha_publico_agora(p_campanha)),
  ins AS (
    INSERT INTO clube_aviso_envio (tipo, campanha_id, inscricao_id, conta_id, descadastro)
    SELECT 'campanha', p_campanha, p.inscricao_id, p.conta_id, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
    FROM p WHERE NOT p.pulado ORDER BY p.inscricao_id
    RETURNING conta_id)
  SELECT (SELECT count(DISTINCT x.conta_id) FROM ins x)::int, (SELECT count(*) FROM ins x)::int, (SELECT count(DISTINCT y.conta_id) FROM p y WHERE y.pulado)::int
    INTO destinatarios, aparelhos, pulados;
  -- O número final de pessoas é o que o sócio confirmou (B7): senão, nada é gravado (a transação inteira volta).
  IF destinatarios IS DISTINCT FROM p_confirmo THEN
    RAISE EXCEPTION 'O público mudou depois da prévia.' USING ERRCODE = 'check_violation', HINT = 'publico_mudou';
  END IF;
  INSERT INTO clube_campanha_disparo (campanha_id, por, em, destinatarios, aparelhos, pulados) VALUES (p_campanha, p_usuario, v_agora, destinatarios, aparelhos, pulados);
  UPDATE clube_campanha SET situacao = 'enviada', enviada_em = v_agora, destinatarios = clube_campanha_enviar.destinatarios, atualizada_em = v_agora WHERE id = p_campanha;
END $$;
REVOKE ALL ON FUNCTION clube_campanha_enviar(integer, integer, integer, text) FROM PUBLIC;

-- O aviso antes de vencer (H39, travado até o jurídico): com a chave ligada, um aviso por lote que vence nos próximos 7 dias
-- e ainda tem pontos, para cada aparelho ativo de quem recebe ofertas. Do worker. Devolve quantos avisos criou.
CREATE FUNCTION clube_avisos_de_vencimento(p_limite integer DEFAULT 500) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  IF NOT clube_chave_ligada('aviso_vencimento') THEN
    RETURN 0;
  END IF;
  INSERT INTO clube_aviso_envio (tipo, lote_id, pontos, vence_em, inscricao_id, conta_id, descadastro)
  SELECT 'vencimento', l.lote_id, l.restante, l.expira_em, i.id, i.conta_id, replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
  FROM (SELECT DISTINCT i0.conta_id FROM clube_ofertas_inscricao i0 WHERE clube_ofertas_inscricao_ativa(i0.id) AND clube_recebe_ofertas(i0.conta_id) ORDER BY i0.conta_id LIMIT p_limite) contas
  CROSS JOIN LATERAL clube_pontos_lotes(contas.conta_id) l
  JOIN clube_ofertas_inscricao i ON i.conta_id = contas.conta_id AND clube_ofertas_inscricao_ativa(i.id)
  WHERE l.restante > 0 AND l.expira_em > now() AND l.expira_em <= now() + interval '7 days'
  ON CONFLICT (lote_id, inscricao_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION clube_avisos_de_vencimento(integer) FROM PUBLIC;

-- O "Não quero mais ofertas" da notificação (da loja, sem login: o código do aviso é a chave, 256 bits sorteados). Sem prazo
-- (2ª rodada da revisão do PR 412): o código só desliga ofertas, e um prazo faria o toque num aviso antigo dizer "Pronto"
-- sem desligar nada. Desliga as ofertas da conta
-- (e, pelo gatilho, todos os aparelhos dela), com o evento sem o dado. Devolve se mudou (a loja responde igual nos dois casos).
CREATE FUNCTION clube_ofertas_descadastrar(p_codigo text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer; n integer;
BEGIN
  IF p_codigo IS NULL OR p_codigo !~ '^[0-9a-f]{64}$' THEN
    RETURN false;
  END IF;
  SELECT e.conta_id INTO v_conta FROM clube_aviso_envio e WHERE e.descadastro = p_codigo;
  IF v_conta IS NULL THEN
    RETURN false;
  END IF;
  UPDATE clube_membro_dados SET ofertas = false, atualizado_em = clock_timestamp() WHERE conta_id = v_conta AND ofertas;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'clube_ofertas_mudaram');
  END IF;
  -- Mesmo com as ofertas já desligadas, os aparelhos param (de novo, sem efeito se já pararam).
  INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo)
  SELECT i.id, 'ofertas_desligadas' FROM clube_ofertas_inscricao i
  WHERE i.conta_id = v_conta AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
  ON CONFLICT DO NOTHING;
  RETURN n > 0;
END $$;
REVOKE ALL ON FUNCTION clube_ofertas_descadastrar(text) FROM PUBLIC;

-- 5. O aceite das ofertas em versão nova (H137): diz os aparelhos, o público, o limite e o descadastro em um toque.
CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-24b' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-24' END
$$;

-- Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON clube_ofertas_inscricao, clube_ofertas_inscricao_fim, clube_aviso_envio FROM erp_app;
    GRANT SELECT (id, tipo, campanha_id, conta_id, situacao, criado_em, terminado_em) ON clube_aviso_envio TO erp_app;
    GRANT SELECT (id, conta_id, sessao_id) ON clube_ofertas_inscricao TO erp_app;
    GRANT SELECT (inscricao_id), INSERT ON clube_ofertas_inscricao_fim TO erp_app;
    REVOKE INSERT, UPDATE ON clube_campanha_disparo FROM erp_app;
    REVOKE UPDATE ON clube_chave FROM erp_app;
    REVOKE EXECUTE ON FUNCTION clube_avisos_de_vencimento(integer), clube_ofertas_descadastrar(text), clube_campanha_resumo(integer) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE INSERT ON clube_aviso_envio, clube_ofertas_inscricao FROM erp_worker;
    REVOKE INSERT, UPDATE ON clube_chave, clube_campanha_disparo FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_campanha_enviar(integer, integer, integer, text), clube_campanha_previa(integer), clube_campanha_resumo(integer), clube_pode_enviar_campanhas(integer), clube_ofertas_descadastrar(text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT INSERT ON clube_ofertas_inscricao, clube_ofertas_inscricao_fim TO erp_loja;
    GRANT SELECT (id, ref, conta_id, sessao_id, endpoint_resumo) ON clube_ofertas_inscricao TO erp_loja;
    GRANT SELECT (inscricao_id) ON clube_ofertas_inscricao_fim TO erp_loja;
    GRANT EXECUTE ON FUNCTION clube_ofertas_descadastrar(text), clube_recebe_ofertas(integer) TO erp_loja;
  END IF;
END $$;
