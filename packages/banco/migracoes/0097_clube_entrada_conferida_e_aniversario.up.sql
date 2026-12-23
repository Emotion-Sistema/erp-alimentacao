-- 0097: Clube E-MOTION, respostas do responsável à parte 4 (23/12/2026; decisão 0072, H44 e H55). Só adiciona; reversível
-- (0097 down, recusada se já houver entrada conferida).
--
-- 1. H44: proteção contra cadastro repetido no Clube. Ao entrar, o banco compara o cadastro com os das OUTRAS contas que
--    estão no Clube agora (quem saiu não tem mais dado nenhum: o aceite diz que sair apaga): o CPF igual bloqueia sozinho;
--    nascimento, endereço (CEP + número + complemento, sem diferença de maiúscula, acento, espaço ou pontuação) e telefone
--    (o da conta, só os dígitos: DDD e os últimos 8) bloqueiam quando batem pelo menos 2 com a mesma conta. O e-mail fica
--    de fora (já é um por conta). Bloqueia a ENTRADA no Clube, não a conta: a entrada fica "para conferir" na gestão, com
--    o critério e a outra conta (sem dado pessoal), e o cadastro guardado à parte só até a conferência (no máximo 30 dias).
--    O gerente libera (a pessoa entra no Clube) ou recusa (ela pode pedir de novo), com autor, horário e motivo (RC-17).
-- 2. H55: o presente de aniversário passa a valer na semana do aniversário (do dia até 6 dias depois, vencendo no fim do
--    6º dia, no relógio da loja), uma vez por ano por conta; quem entra no Clube dentro da semana ganha na hora.

-- 1a. Normalização para comparar (sem guardar nada a mais: compara na hora, com os dados que já existem).
--     Texto: minúsculas, sem acento, só letras e números ("Apto. 4-B" = "apto4b").
CREATE FUNCTION clube_texto_para_comparar(p text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT regexp_replace(
           translate(lower(coalesce(p, '')),
                     'áàâãäåéèêëíìîïóòôõöúùûüçñýÿÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ',
                     'aaaaaaeeeeiiiiooooouuuucnyyaaaaaaeeeeiiiiooooouuuucny'),
           '[^a-z0-9]', '', 'g')
$$;
--     Endereço: o CEP (8 números) + o número + o complemento (a rua, o bairro e a cidade vêm do CEP).
CREATE FUNCTION clube_endereco_para_comparar(p_cep text, p_endereco jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT regexp_replace(coalesce(p_cep, ''), '[^0-9]', '', 'g') || '|' || clube_texto_para_comparar(p_endereco ->> 'numero') || '|'
         || clube_texto_para_comparar(p_endereco ->> 'complemento')
$$;
--     Telefone: só os dígitos, sem o 55 do país nem o 0 da operadora, e o DDD + os últimos 8 (o celular com ou sem o 9 da
--     frente é o mesmo).
CREATE FUNCTION clube_telefone_para_comparar(p text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
BEGIN
  IF length(d) IN (12, 13) AND left(d, 2) = '55' THEN
    d := substr(d, 3);
  END IF;
  d := ltrim(d, '0');
  IF length(d) < 10 THEN
    RETURN NULLIF(d, '');
  END IF;
  RETURN left(d, 2) || right(d, 8);
END $$;
REVOKE ALL ON FUNCTION clube_texto_para_comparar(text), clube_endereco_para_comparar(text, jsonb), clube_telefone_para_comparar(text) FROM PUBLIC;

-- 1b. As entradas para conferir. Sem dado pessoal: a conta que pediu, quando, e com quais contas e critérios bateu. Só
--     inserção (RC-17).
CREATE TABLE clube_entrada_conferencia (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  pedida_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clube_entrada_conferencia_da_conta ON clube_entrada_conferencia (conta_id, id);
CREATE INDEX clube_entrada_conferencia_em ON clube_entrada_conferencia (pedida_em, id);
CREATE TABLE clube_entrada_conferencia_conta (
  conferencia_id bigint NOT NULL REFERENCES clube_entrada_conferencia (id),
  -- A outra conta do Clube que bateu (a da pessoa que já estava no Clube).
  conta_id       integer NOT NULL REFERENCES cliente_conta (id),
  criterios      text[] NOT NULL CHECK (criterios <@ ARRAY['cpf', 'nascimento', 'endereco', 'telefone']::text[]
                                        AND cardinality(criterios) BETWEEN 1 AND 4
                                        AND ('cpf' = ANY (criterios) OR cardinality(criterios) >= 2)),
  PRIMARY KEY (conferencia_id, conta_id)
);
-- O cadastro guardado para a conferência (dado pessoal, como clube_membro_dados): apagado na decisão, no prazo e na
-- exclusão da conta. Ninguém lê direto: só as funções do banco (liberar copia para o cadastro do Clube).
CREATE TABLE clube_entrada_conferencia_dados (
  conferencia_id bigint PRIMARY KEY REFERENCES clube_entrada_conferencia (id),
  cpf_resumo     text NOT NULL CHECK (cpf_resumo ~ '^[0-9a-f]{64}$'),
  cpf_cifrado    text NOT NULL CHECK (length(cpf_cifrado) <= 200 AND cpf_cifrado ~ '^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$'),
  nascimento     date NOT NULL CHECK (nascimento >= date '1900-01-01'),
  cep            text NOT NULL CHECK (cep ~ '^[0-9]{8}$'),
  endereco       jsonb NOT NULL CHECK (jsonb_typeof(endereco) = 'object' AND octet_length(endereco::text) <= 2000),
  ofertas        boolean NOT NULL,
  -- As alergias marcadas (com o aceite próprio gravado na hora do pedido); nulo: nenhuma.
  alergenicos    text[] CHECK (alergenicos IS NULL OR (cardinality(alergenicos) <= 30 AND array_position(alergenicos, NULL) IS NULL)),
  outra          boolean,
  CONSTRAINT clube_entrada_dados_alergias CHECK ((alergenicos IS NULL) = (outra IS NULL) AND (alergenicos IS NULL OR cardinality(alergenicos) > 0 OR outra))
);
CREATE TABLE clube_entrada_decisao (
  conferencia_id bigint PRIMARY KEY REFERENCES clube_entrada_conferencia (id),
  -- liberada e recusada: pela gestão (com o autor); vencida: passou o prazo sem conferência; conta_apagada: a pessoa
  -- apagou a conta antes.
  decisao        text NOT NULL CHECK (decisao IN ('liberada', 'recusada', 'vencida', 'conta_apagada')),
  por            integer REFERENCES usuario (id),
  motivo         text CHECK (motivo IS NULL OR (length(motivo) BETWEEN 2 AND 120 AND motivo = btrim(motivo) AND motivo !~ '[[:cntrl:]]')),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clube_entrada_decisao_autor CHECK ((decisao IN ('liberada', 'recusada')) = (por IS NOT NULL) AND (motivo IS NULL OR por IS NOT NULL))
);
CREATE TRIGGER clube_entrada_conferencia_so_insercao BEFORE UPDATE OR DELETE ON clube_entrada_conferencia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_conferencia_sem_truncate BEFORE TRUNCATE ON clube_entrada_conferencia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_conferencia_conta_so_insercao BEFORE UPDATE OR DELETE ON clube_entrada_conferencia_conta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_conferencia_conta_sem_truncate BEFORE TRUNCATE ON clube_entrada_conferencia_conta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_decisao_so_insercao BEFORE UPDATE OR DELETE ON clube_entrada_decisao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_decisao_sem_truncate BEFORE TRUNCATE ON clube_entrada_decisao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_entrada_conferencia_dados_sem_truncate BEFORE TRUNCATE ON clube_entrada_conferencia_dados FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Os eventos da conta (sem o dado): a entrada foi para a conferência, foi liberada ou foi recusada.
ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram',
  'endereco_mudou', 'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
  'apagada', 'clube_entrou', 'clube_saiu', 'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram',
  'alergias_retiradas', 'clube_recusado', 'clube_conferencia', 'clube_liberado', 'clube_entrada_recusada'));

-- 1c. As travas dos critérios: duas entradas (ou uma entrada e uma liberação) com dados que se cruzam passam uma de cada
--     vez, e a segunda vê a primeira. Sempre na mesma ordem (CPF, nascimento, endereço, telefone), uma trava por critério,
--     então não há espera mútua. Duas contas que batem em 2 critérios dividem pelo menos uma trava.
CREATE FUNCTION clube_entrada_travar(p_cpf_resumo text, p_nascimento date, p_endereco text, p_telefone text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(9701, hashtext(p_cpf_resumo));
  PERFORM pg_advisory_xact_lock(9702, hashtext(p_nascimento::text));
  PERFORM pg_advisory_xact_lock(9703, hashtext(p_endereco));
  PERFORM pg_advisory_xact_lock(9704, hashtext(coalesce(p_telefone, '')));
END $$;
REVOKE ALL ON FUNCTION clube_entrada_travar(text, date, text, text) FROM PUBLIC;

-- As versões dos aceites do Clube que valem agora (as mesmas de packages/dominio/src/clube-membro-comum.ts; um teste compara
-- as duas). A entrada só grava aceite com a versão que vale (revisão 2 do PR 396, item 2): mudar o texto de um aceite pede
-- versão nova no código E nesta função (migração nova).
CREATE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-23' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;
REVOKE ALL ON FUNCTION clube_versao_do_aceite(text) FROM PUBLIC;

-- 1d. A entrada no Clube pela loja, a ÚNICA porta de entrada (revisão do PR 396, item 2: a loja não insere mais direto em
--     clube_membro nem em clube_membro_dados; o banco é quem confere). Com uma entrada esperando a conferência, devolve
--     'em_conferencia' sem conferir nem gravar nada. Senão grava os aceites (com a versão), trava os critérios (até o fim da
--     transação) e compara com as outras contas que estão no Clube agora. Bate: grava a entrada para conferir (as contas e
--     os critérios, e o cadastro à parte) e devolve 'conferir'. Nada bate: grava o membro, o cadastro, as alergias (com o
--     aceite próprio), o evento e o presente de aniversário (H55), e devolve 'livre'. A comparação percorre as mesmas linhas
--     qualquer que seja o motivo.
CREATE FUNCTION clube_entrada_conferir(p_conta integer, p_cpf_resumo text, p_cpf_cifrado text, p_nascimento date, p_cep text, p_endereco jsonb,
                                       p_ofertas boolean, p_alergenicos text[], p_outra boolean,
                                       p_aceite_clube text, p_aceite_ofertas text, p_aceite_alergias text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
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
    INSERT INTO clube_entrada_conferencia_dados (conferencia_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas, alergenicos, outra)
    SELECT e.id, p_cpf_resumo, p_cpf_cifrado, p_nascimento, p_cep, p_endereco, p_ofertas, p_alergenicos, CASE WHEN p_alergenicos IS NULL THEN NULL ELSE coalesce(p_outra, false) END FROM e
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
  PERFORM clube_presente_aniversario(p_conta);
  RETURN 'livre';
END $$;
REVOKE ALL ON FUNCTION clube_entrada_conferir(integer, text, text, date, text, jsonb, boolean, text[], boolean, text, text, text) FROM PUBLIC;

-- Se a conta tem uma entrada esperando a conferência (a loja mostra "fale com o gerente"). Estreita (revisão do PR 396,
-- item 7): a loja não lê a tabela das entradas, só esta resposta da própria conta.
CREATE FUNCTION clube_conta_em_conferencia(p_conta integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM clube_entrada_conferencia e WHERE e.conta_id = p_conta
                 AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = e.id))
$$;
REVOKE ALL ON FUNCTION clube_conta_em_conferencia(integer) FROM PUBLIC;

-- 1e. Quem decide (a gestão confere a permissão `clube.conferir_entradas`; o banco confere que o autor é uma pessoa ativa
--     e que a entrada ainda está esperando).
CREATE FUNCTION clube_entrada_esperando(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_por AND u.ativo) THEN
    RAISE EXCEPTION 'Conferência da entrada no Clube sem uma pessoa ativa da equipe: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_motivo IS NOT NULL AND (length(p_motivo) NOT BETWEEN 2 AND 120 OR p_motivo <> btrim(p_motivo) OR p_motivo ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'Motivo da conferência inválido.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT e.conta_id INTO v_conta FROM clube_entrada_conferencia e WHERE e.id = p_id FOR UPDATE;
  IF v_conta IS NULL THEN
    RAISE EXCEPTION 'Entrada no Clube não encontrada.' USING ERRCODE = 'no_data_found';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = p_id) THEN
    RAISE EXCEPTION 'Esta entrada no Clube já foi conferida.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_entrada_esperando(bigint, integer, text) FROM PUBLIC;

-- Liberar: a pessoa entra no Clube com o cadastro guardado (o membro nasce agora: as boas-vindas valem no primeiro pedido
-- pago daqui para frente, e o aniversário, se ela estiver na semana). O CPF continua um por conta: com o mesmo CPF ainda
-- em outra conta do Clube, a liberação é recusada até a outra conta sair.
CREATE FUNCTION clube_entrada_liberar(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer := clube_entrada_esperando(p_id, p_por, p_motivo);
  d record;
BEGIN
  -- Com o Clube desligado ninguém entra (H6), nem pela liberação (revisão do PR 396, item 5).
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RAISE EXCEPTION 'O Clube está desligado: ninguém entra agora.' USING ERRCODE = 'check_violation', HINT = 'clube_desligado';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || v_conta));
  IF NOT EXISTS (SELECT 1 FROM cliente_dados c WHERE c.conta_id = v_conta) OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = v_conta) THEN
    RAISE EXCEPTION 'A conta desta entrada foi apagada.' USING ERRCODE = 'check_violation';
  END IF;
  IF clube_membro_ativo(v_conta) IS NOT NULL THEN
    RAISE EXCEPTION 'A conta desta entrada já está no Clube.' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT x.* INTO d FROM clube_entrada_conferencia_dados x WHERE x.conferencia_id = p_id;
  IF d.conferencia_id IS NULL THEN
    RAISE EXCEPTION 'O cadastro desta entrada não está mais guardado.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM clube_entrada_travar(d.cpf_resumo, d.nascimento, clube_endereco_para_comparar(d.cep, d.endereco),
                               (SELECT clube_telefone_para_comparar(c.telefone) FROM cliente_dados c WHERE c.conta_id = v_conta));
  IF EXISTS (SELECT 1 FROM clube_membro_dados x WHERE x.cpf_resumo = d.cpf_resumo) THEN
    RAISE EXCEPTION 'CPF da entrada ainda em outra conta do Clube.' USING ERRCODE = 'unique_violation', HINT = 'cpf_em_outra_conta';
  END IF;
  INSERT INTO clube_membro (conta_id) VALUES (v_conta);
  INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco, ofertas)
  VALUES (v_conta, d.cpf_resumo, d.cpf_cifrado, d.nascimento, d.cep, d.endereco, d.ofertas);
  IF d.alergenicos IS NOT NULL THEN
    INSERT INTO clube_membro_alergia (conta_id, alergenicos, outra) VALUES (v_conta, d.alergenicos, d.outra);
  END IF;
  DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = p_id;
  INSERT INTO clube_entrada_decisao (conferencia_id, decisao, por, motivo) VALUES (p_id, 'liberada', p_por, p_motivo);
  INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'clube_liberado'), (v_conta, 'clube_entrou');
  PERFORM clube_presente_aniversario(v_conta);
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_entrada_liberar(bigint, integer, text) FROM PUBLIC;

-- Recusar: a conta continua sem o Clube (e comprando normalmente); o cadastro guardado sai; a pessoa pode pedir de novo.
CREATE FUNCTION clube_entrada_recusar(p_id bigint, p_por integer, p_motivo text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_conta integer := clube_entrada_esperando(p_id, p_por, p_motivo);
BEGIN
  DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = p_id;
  INSERT INTO clube_entrada_decisao (conferencia_id, decisao, por, motivo) VALUES (p_id, 'recusada', p_por, p_motivo);
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = v_conta) THEN
    INSERT INTO cliente_evento (conta_id, tipo) VALUES (v_conta, 'clube_entrada_recusada');
  END IF;
  RETURN v_conta;
END $$;
REVOKE ALL ON FUNCTION clube_entrada_recusar(bigint, integer, text) FROM PUBLIC;

-- O prazo (o worker, de hora em hora): a entrada sem conferência depois de p_dias vence; o cadastro guardado sai e a
-- pessoa pode pedir de novo. No máximo 500 por volta; a que outra conexão está decidindo fica para a próxima volta.
CREATE FUNCTION clube_entradas_vencer(p_dias integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  x record;
  n integer := 0;
BEGIN
  IF p_dias IS NULL OR p_dias < 1 OR p_dias > 365 THEN
    RAISE EXCEPTION 'Prazo da conferência inválido.' USING ERRCODE = 'check_violation';
  END IF;
  FOR x IN
    SELECT e.id FROM clube_entrada_conferencia e
    WHERE e.pedida_em <= clock_timestamp() - make_interval(days => p_dias)
      AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = e.id)
    ORDER BY e.id LIMIT 500
    FOR UPDATE SKIP LOCKED
  LOOP
    IF EXISTS (SELECT 1 FROM clube_entrada_decisao d WHERE d.conferencia_id = x.id) THEN
      CONTINUE;
    END IF;
    DELETE FROM clube_entrada_conferencia_dados WHERE conferencia_id = x.id;
    INSERT INTO clube_entrada_decisao (conferencia_id, decisao) VALUES (x.id, 'vencida');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION clube_entradas_vencer(integer) FROM PUBLIC;

-- 1f. A exclusão a pedido (LGPD; a da 0094, mais a entrada esperando a conferência: o cadastro guardado sai e a decisão
--     fica "conta apagada").
CREATE OR REPLACE FUNCTION loja_conta_apagar_clube(p_conta integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE saldo integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'O cadastro do Clube só se apaga por aqui com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  DELETE FROM clube_membro_alergia WHERE conta_id = p_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = p_conta;
  INSERT INTO clube_membro_fim (membro_id, motivo)
  SELECT m.id, 'conta_apagada' FROM clube_membro m
  WHERE m.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id);
  DELETE FROM clube_entrada_conferencia_dados d USING clube_entrada_conferencia e WHERE e.id = d.conferencia_id AND e.conta_id = p_conta;
  INSERT INTO clube_entrada_decisao (conferencia_id, decisao)
  SELECT e.id, 'conta_apagada' FROM clube_entrada_conferencia e
  WHERE e.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = e.id);
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  saldo := clube_pontos_saldo(p_conta);
  IF saldo <> 0 THEN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por)
    VALUES (p_conta, 'conta_apagada', -saldo, (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT (conta_id) WHERE tipo = 'conta_apagada' DO NOTHING;
  END IF;
END $$;
REVOKE ALL ON FUNCTION loja_conta_apagar_clube(integer) FROM PUBLIC;

-- 1g. H45 (responsável, 23/12/2026: "nunca prêmio em dinheiro, sempre em pontos ou desconto em produtos"): o presente em
--     R$ ("desconto_valor", do cadastro da 0018) é proibido para sempre. Ligar fora de pontos já é recusado
--     (clube_presente_so_pontos, 0095); agora nenhum presente PASSA a ser em R$ (o que já está guardado assim fica como está,
--     desligado, e só pode mudar para outro benefício). O desconto em % ou em produto fica para a parte 6 (campanhas).
CREATE FUNCTION clube_presente_sem_reais() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.beneficio = 'desconto_valor' AND (TG_OP = 'INSERT' OR OLD.beneficio IS DISTINCT FROM 'desconto_valor') THEN
    RAISE EXCEPTION 'Presente do Clube em dinheiro (desconto em R$) não existe: só em pontos.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_presente_sem_reais() FROM PUBLIC;
CREATE TRIGGER clube_presente_sem_reais BEFORE INSERT OR UPDATE ON clube_presente FOR EACH ROW EXECUTE FUNCTION clube_presente_sem_reais();

-- 2. H55: a semana do aniversário.
-- O aniversário num ano: 29/02 vira 28/02 nos anos que não são bissextos (H60 da 0072).
CREATE FUNCTION clube_aniversario_no_ano(p_nascimento date, p_ano integer) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN extract(month FROM p_nascimento) = 2 AND extract(day FROM p_nascimento) = 29
                   AND NOT (p_ano % 4 = 0 AND (p_ano % 100 <> 0 OR p_ano % 400 = 0))
              THEN make_date(p_ano, 2, 28)
              ELSE make_date(p_ano, extract(month FROM p_nascimento)::int, extract(day FROM p_nascimento)::int) END
$$;
-- O dia do aniversário que abriu a semana em que `p_hoje` está (do dia até 6 dias depois), ou nulo fora dela. A semana
-- que vira o ano (28/12 a 03/01) é a do aniversário do ano anterior.
CREATE FUNCTION clube_aniversario_inicio(p_nascimento date, p_hoje date) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT x.d FROM (VALUES (clube_aniversario_no_ano(p_nascimento, extract(year FROM p_hoje)::int)),
                          (clube_aniversario_no_ano(p_nascimento, extract(year FROM p_hoje)::int - 1))) AS x(d)
  WHERE p_hoje BETWEEN x.d AND x.d + 6
  ORDER BY x.d DESC LIMIT 1
$$;
-- O fim de um dia no relógio da loja (o mesmo fuso de hoje_na_loja): a meia-noite que começa o dia seguinte.
CREATE FUNCTION clube_fim_do_dia_na_loja(p_dia date) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (p_dia + 1)::timestamp AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo')
$$;
REVOKE ALL ON FUNCTION clube_aniversario_no_ano(date, integer), clube_aniversario_inicio(date, date), clube_fim_do_dia_na_loja(date) FROM PUBLIC;

-- O presente de aniversário de UMA conta, se ela está na semana e ainda não ganhou o deste ano: o worker (de hora em hora)
-- e a entrada no Clube (quem entra dentro da semana ganha na hora). Devolve se entrou. Trava a conta; o banco confere de
-- novo (clube_ponto_movimento_confere).
CREATE FUNCTION clube_presente_aniversario(p_conta integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN false;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
    VALUES (p_conta, 'presente', cfg.valor, 'infinity', 'aniversario', to_char(ini, 'YYYY'), (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
    RETURN FOUND;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de aniversário do Clube não entrou (conta %).', p_conta;
    RETURN false;
  END;
END $$;
REVOKE ALL ON FUNCTION clube_presente_aniversario(integer) FROM PUBLIC;

-- A conferência do extrato (a da 0095), com o aniversário na semana: o dia que abriu a semana dá o ano da referência e o
-- fim do 6º dia é o vencimento.
CREATE OR REPLACE FUNCTION clube_ponto_movimento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  g record;
  v integer;
  esperado integer;
  cfg record;
  mb record;
  rs record;
  ini date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || NEW.conta_id));
  IF NEW.tipo <> 'conta_apagada' AND EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Pontos do Clube em conta apagada: nada é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'ganho' THEN
    SELECT x.id, x.pedido_id, x.conta_id, x.clube_pontos, x.clube_pontos_versao_id INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.clube_pontos <> NEW.pontos OR o.clube_pontos_versao_id IS DISTINCT FROM NEW.versao_id
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                      WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
       OR NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')
       OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id) THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube que não confere com o pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    SELECT x.pontos_validade_meses INTO v FROM clube_regras_versao x WHERE x.id = NEW.versao_id;
    IF v IS NULL THEN
      RAISE EXCEPTION 'Ganho de pontos do Clube sem validade nas regras: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.expira_em := NEW.em + make_interval(months => v);
  ELSIF NEW.tipo = 'estorno' THEN
    -- O lote de um pedido: o ganho dele ou o presente de boas-vindas que ele deu (H59: sai junto com o pedido).
    SELECT x.* INTO g FROM clube_ponto_movimento x WHERE x.id = NEW.lote_id AND x.conta_id = NEW.conta_id
      AND (x.tipo = 'ganho' OR (x.tipo = 'presente' AND x.presente = 'boas_vindas'));
    IF g.id IS NULL OR g.loja_pedido_id IS DISTINCT FROM NEW.loja_pedido_id
       OR NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = g.loja_pedido_id AND c.por = NEW.por) THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube sem o pedido cancelado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    esperado := -(g.pontos + coalesce((SELECT sum(x.pontos) FROM clube_ponto_movimento x WHERE x.lote_id = g.id AND x.tipo = 'vencimento'), 0));
    IF NEW.pontos <> esperado THEN
      RAISE EXCEPTION 'Estorno de pontos do Clube com valor que não confere: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'vencimento' THEN
    SELECT l.restante, l.expira_em INTO g FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.lote_id = NEW.lote_id;
    IF g.expira_em IS NULL OR g.expira_em > clock_timestamp() OR NEW.pontos <> -g.restante THEN
      RAISE EXCEPTION 'Vencimento de pontos do Clube que não confere com o lote: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'conta_apagada' THEN
    IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id)
       OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = NEW.conta_id)
       OR NEW.pontos <> -clube_pontos_saldo(NEW.conta_id) THEN
      RAISE EXCEPTION 'Zerar os pontos do Clube só com a conta apagada e pelo saldo: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'resgate' THEN
    -- A troca: o pedido online desta conta com o prêmio, o membro ativo, o Clube ligado, nada vencido por gravar e o saldo
    -- (positivo) que cobre a troca inteira. Duas trocas da mesma conta passam uma de cada vez (a trava da conta).
    SELECT x.id, x.conta_id, x.resgate_pontos INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
    IF o.id IS NULL OR o.conta_id IS DISTINCT FROM NEW.conta_id OR o.resgate_pontos <= 0 OR NEW.pontos <> -o.resgate_pontos
       OR clube_membro_ativo(NEW.conta_id) IS NULL
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false)
       OR (clube_pontos_algum_vencido(NEW.conta_id)
           AND EXISTS (SELECT 1 FROM clube_pontos_lotes(NEW.conta_id) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0))
       OR clube_pontos_saldo(NEW.conta_id) < o.resgate_pontos THEN
      RAISE EXCEPTION 'Troca de pontos do Clube que não confere com o saldo ou o pedido: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.tipo = 'resgate_desfeito' THEN
    -- A troca desfeita: a troca deste pedido, o mesmo número, e o pedido que não foi feito (a cobrança vencida, que falhou,
    -- incerta ou a devolver, sem nada enviado para a cozinha). Pedido feito e depois devolvido: nunca (H17).
    SELECT x.id, x.conta_id, x.pontos INTO rs FROM clube_ponto_movimento x WHERE x.loja_pedido_id = NEW.loja_pedido_id AND x.tipo = 'resgate';
    IF rs.id IS NULL OR rs.conta_id <> NEW.conta_id OR NEW.pontos <> -rs.pontos
       OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = NEW.loja_pedido_id AND lp.estado IN ('expirado', 'falhou', 'incerto', 'estorno_pendente'))
       OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id WHERE x.id = NEW.loja_pedido_id AND y.estado = 'enviada') THEN
      RAISE EXCEPTION 'Troca desfeita de pontos do Clube sem o pedido que não foi feito: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    -- O presente: o membro ativo, o Clube ligado, o presente ligado em pontos com este número, a validade dele em dias e a
    -- referência certa de cada tipo.
    SELECT x.* INTO cfg FROM clube_presente x WHERE x.tipo = NEW.presente;
    SELECT x.id, x.entrou_em INTO mb FROM clube_membro x WHERE x.id = clube_membro_ativo(NEW.conta_id);
    IF mb.id IS NULL OR cfg.tipo IS NULL OR NOT cfg.ligado OR cfg.beneficio <> 'pontos' OR cfg.valor IS DISTINCT FROM NEW.pontos
       OR NOT coalesce((SELECT x.ligado FROM clube_regras_versao x WHERE x.id = clube_versao_vigente()), false) THEN
      RAISE EXCEPTION 'Presente de pontos do Clube que não confere com o presente ligado: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.presente = 'boas_vindas' THEN
      -- No primeiro pedido online pago da conta desde que entrou no Clube (sem contar os cancelados ou devolvidos), e sem
      -- outro presente de boas-vindas de pé na conta (H59: o do pedido cancelado saiu por estorno e volta a valer).
      SELECT x.id, x.pedido_id, x.conta_id, x.criado_em INTO o FROM loja_pedido x WHERE x.id = NEW.loja_pedido_id;
      IF o.id IS NULL OR NEW.presente_ref <> 'pedido:' || o.id OR o.conta_id <> NEW.conta_id OR o.criado_em < mb.entrou_em
         OR NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento p ON p.loja_pagamento_id = lp.id AND p.pedido_id = o.pedido_id
                        WHERE lp.loja_pedido_id = o.id AND lp.estado = 'pago')
         OR NOT EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
         OR EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = o.id)
         OR EXISTS (SELECT 1 FROM clube_ponto_movimento b WHERE b.conta_id = NEW.conta_id AND b.tipo = 'presente' AND b.presente = 'boas_vindas'
                    AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = b.id AND e.tipo = 'estorno'))
         OR EXISTS (SELECT 1 FROM loja_pedido x JOIN pedido_rodada y ON y.pedido_id = x.pedido_id AND y.estado = 'enviada'
                    WHERE x.conta_id = NEW.conta_id AND x.id <> o.id AND x.criado_em >= mb.entrou_em
                      AND NOT EXISTS (SELECT 1 FROM loja_pedido_cancelamento c WHERE c.loja_pedido_id = x.id)) THEN
        RAISE EXCEPTION 'Presente de boas-vindas do Clube fora do primeiro pedido pago: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW.presente = 'aniversario' THEN
      -- H55 (responsável, 23/12/2026): na semana do aniversário, do dia do aniversário até 6 dias depois, pelo relógio da
      -- loja; uma vez por ano, e o ano é o do dia do aniversário (a semana que vira o ano conta no ano em que começou).
      SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = NEW.conta_id;
      IF NEW.loja_pedido_id IS NOT NULL OR ini IS NULL OR NEW.presente_ref IS DISTINCT FROM to_char(ini, 'YYYY') THEN
        RAISE EXCEPTION 'Presente de aniversário do Clube fora da semana do aniversário: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      -- Sentimos sua falta: o último pedido online feito da conta desde que entrou (ou a entrada, sem pedido) há pelo menos
      -- os dias do presente.
      SELECT x.id, x.criado_em INTO o FROM loja_pedido x
      WHERE x.conta_id = NEW.conta_id AND x.criado_em >= mb.entrou_em
        AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = x.pedido_id AND y.estado = 'enviada')
      ORDER BY x.criado_em DESC, x.id DESC LIMIT 1;
      IF NEW.loja_pedido_id IS NOT NULL OR cfg.dias_sem_pedir IS NULL
         OR NEW.presente_ref <> (CASE WHEN o.id IS NULL THEN 'membro:' || mb.id ELSE 'pedido:' || o.id END)
         OR coalesce(o.criado_em, mb.entrou_em) + make_interval(days => cfg.dias_sem_pedir) > clock_timestamp() THEN
        RAISE EXCEPTION 'Presente "sentimos sua falta" do Clube antes do prazo: nada é gravado.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    -- O de aniversário vence no fim do 6º dia depois do aniversário, no relógio da loja (H55); os outros, pela validade em
    -- dias do presente.
    NEW.expira_em := CASE WHEN NEW.presente = 'aniversario' THEN clube_fim_do_dia_na_loja(ini + 6)
                          ELSE NEW.em + make_interval(days => cfg.validade_dias) END;
  END IF;
  RETURN NEW;
END $$;

-- O worker dos presentes (o da 0095), com o aniversário pela função de uma conta.
CREATE OR REPLACE FUNCTION clube_presentes_dar(p_limite integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg record;
  x record;
  n integer := 0;
  autor integer := (SELECT t.id FROM loja_autor_tecnico() t);
  hoje date := hoje_na_loja();
BEGIN
  IF p_limite IS NULL OR p_limite < 1 OR p_limite > 5000 THEN
    RAISE EXCEPTION 'Limite de presentes por volta inválido.' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma volta por vez (revisão do PR 385, item 9): dois workers ao mesmo tempo travariam as contas em ordens diferentes
  -- (aniversário e depois "sentimos sua falta") e poderiam se esperar para sempre. Quem não pega a trava pula esta volta.
  IF NOT pg_try_advisory_xact_lock(hashtext('clube_presentes_dar')) THEN
    RETURN 0;
  END IF;
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN 0;
  END IF;
  -- O aniversário (H55): quem está na semana do aniversário hoje e ainda não ganhou o deste ano; cada conta pela função de
  -- uma conta (a mesma que a entrada no Clube chama), que trava a conta e confere tudo de novo.
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF cfg.ligado AND cfg.beneficio = 'pontos' AND cfg.valor IS NOT NULL THEN
    FOR x IN
      SELECT q.conta_id FROM (
        SELECT m.conta_id, clube_aniversario_inicio(d.nascimento, hoje) AS ini
        FROM clube_membro m JOIN clube_membro_dados d ON d.conta_id = m.conta_id
        WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
      ) q
      WHERE q.ini IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = q.conta_id AND g.tipo = 'presente' AND g.presente = 'aniversario' AND g.presente_ref = to_char(q.ini, 'YYYY'))
      ORDER BY q.conta_id LIMIT p_limite
    LOOP
      IF clube_presente_aniversario(x.conta_id) THEN
        n := n + 1;
      END IF;
    END LOOP;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'sentimos_falta';
  IF cfg.ligado AND cfg.beneficio = 'pontos' AND cfg.valor IS NOT NULL AND cfg.dias_sem_pedir IS NOT NULL THEN
    FOR x IN
      SELECT q.conta_id, q.ref FROM (
        SELECT m.conta_id, CASE WHEN u.id IS NULL THEN 'membro:' || m.id ELSE 'pedido:' || u.id END AS ref, coalesce(u.criado_em, m.entrou_em) AS desde
        FROM clube_membro m
        LEFT JOIN LATERAL (SELECT o.id, o.criado_em FROM loja_pedido o
                           WHERE o.conta_id = m.conta_id AND o.criado_em >= m.entrou_em
                             AND EXISTS (SELECT 1 FROM pedido_rodada y WHERE y.pedido_id = o.pedido_id AND y.estado = 'enviada')
                           ORDER BY o.criado_em DESC, o.id DESC LIMIT 1) u ON true
        WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)
          AND EXISTS (SELECT 1 FROM clube_membro_dados d WHERE d.conta_id = m.conta_id)
      ) q
      WHERE q.desde + make_interval(days => cfg.dias_sem_pedir) <= clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = q.conta_id AND g.tipo = 'presente' AND g.presente = 'sentimos_falta' AND g.presente_ref = q.ref)
      ORDER BY q.conta_id LIMIT p_limite
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || x.conta_id));
      IF clube_membro_ativo(x.conta_id) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = x.conta_id) THEN
        CONTINUE;
      END IF;
      BEGIN
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (x.conta_id, 'presente', cfg.valor, 'infinity', 'sentimos_falta', x.ref, autor)
        ON CONFLICT DO NOTHING;
        IF FOUND THEN
          n := n + 1;
        END IF;
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING 'Presente "sentimos sua falta" do Clube não entrou (conta %).', x.conta_id;
      END;
    END LOOP;
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION clube_presentes_dar(integer) FROM PUBLIC;

-- 3. Permissões (o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts; aqui, para quem migra sem ele).
--    A gestão lê as entradas para conferir (sem dado pessoal) e só decide pelas funções; a loja só entra pela função e lê
--    se a própria conta tem uma entrada esperando; o worker só vence pelo prazo. O cadastro guardado: ninguém lê.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT ON clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao FROM erp_app;
    REVOKE ALL ON clube_entrada_conferencia_dados FROM erp_app;
    GRANT EXECUTE ON FUNCTION clube_entrada_liberar(bigint, integer, text), clube_entrada_recusar(bigint, integer, text) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao, clube_entrada_conferencia_dados FROM erp_worker;
    GRANT EXECUTE ON FUNCTION clube_entradas_vencer(integer) TO erp_worker;
  END IF;
  -- A entrada no Clube só pela função (revisão do PR 396, item 2): ninguém insere o membro nem o cadastro direto.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE INSERT ON clube_membro, clube_membro_dados FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE INSERT, UPDATE ON clube_membro FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE INSERT, UPDATE ON clube_membro FROM erp_worker;
  END IF;
END $$;
