-- 0181: o pacote contábil do mês (E31, PR 1; RC-15 "Pacote para a contabilidade", critérios 3, 4 e 5; decisão 0082). Só
-- adiciona: quatro tabelas novas, todas só de inserção (nada se apaga nem muda, RC-17), e as regras delas.
--
-- 1. Os dados da empresa que vão na capa (razão social e CNPJ; H11): um cadastro com histórico, por loja (cada
--    estabelecimento tem o seu CNPJ; com uma loja só, é o da empresa). Vale a última linha. Nenhum dado real fica aqui:
--    quem cuida das configurações preenche pela tela (PR seguinte). Sem cadastro, o pacote não é gerado.
-- 2. O pacote do mês: um por loja e mês (a competência, H3), e só de mês que já acabou no fuso da loja.
-- 3. As versões do pacote, cada uma com a "fotografia" dos números (H1): os dados de cada seção como o servidor os reuniu.
--    O PDF, as planilhas e o ZIP saem sempre da fotografia, então a versão 1 continua igual mesmo se o mês mudar depois.
--    Gerar de novo sem mudança devolve a mesma versão (H2): o banco recusa uma versão nova igual à última. Com mudança,
--    nasce a próxima, com a lista do que mudou; a anterior fica "substituída pela versão N" (H13), sem sumir.
-- 4. A entrega: "Enviado" (quando e por onde) e "Recebido" (quando o contador confirmou, marcado por quem enviou; H5). O
--    contador não entra no sistema (resposta do responsável, 29/12/2026).
--
-- O que o pacote lê (faturamento, notas e XML, fechamentos, estoque e, quando existir, o financeiro da E30) fica nas
-- tabelas de origem; aqui só a fotografia. As guias e protocolos do mês (PR das guias) e a foto do estoque no fim do mês
-- (H7) vêm em migrações próprias.
--
-- As chaves estrangeiras novas para usuario e unidade pedem uma trava rápida nessas tabelas: com uma venda parada na frente,
-- desiste em 5 segundos (e a implantação tenta de novo) em vez de segurar a loja.
SET LOCAL lock_timeout = '5s';

-- 1. Dados da empresa (capa do pacote).
CREATE TABLE empresa_cadastro (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id    integer NOT NULL REFERENCES unidade (id),
  razao_social  text NOT NULL CHECK (length(razao_social) BETWEEN 3 AND 150 AND razao_social = btrim(razao_social) AND empresa_texto_limpo(razao_social, false)),
  -- Sem caractere de controle nem invisível (espaço de largura zero, troca de direção...): a mesma empresa_texto_limpo da 0053.
  -- Só os 14 números, com os dígitos verificadores conferidos (a mesma função do formulário Para empresas, migração 0053).
  cnpj          text NOT NULL CHECK (empresa_cnpj_valido(cnpj)),
  nome_fantasia text CHECK (length(nome_fantasia) BETWEEN 2 AND 80 AND nome_fantasia = btrim(nome_fantasia) AND empresa_texto_limpo(nome_fantasia, false)),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX empresa_cadastro_unidade ON empresa_cadastro (unidade_id, id DESC);
CREATE TRIGGER empresa_cadastro_imutavel BEFORE UPDATE OR DELETE ON empresa_cadastro FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER empresa_cadastro_sem_truncate BEFORE TRUNCATE ON empresa_cadastro FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- A hora é sempre a do banco (ninguém grava uma mudança com outra data), como em todas as tabelas abaixo.
CREATE FUNCTION empresa_cadastro_hora_do_banco() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER empresa_cadastro_hora_do_banco BEFORE INSERT ON empresa_cadastro FOR EACH ROW EXECUTE FUNCTION empresa_cadastro_hora_do_banco();

-- 2. O pacote do mês. A competência é o 1º dia do mês (H3: do dia 1 às 23h59 do último dia, no fuso da loja).
CREATE TABLE contabil_pacote (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  competencia date NOT NULL CHECK (competencia = date_trunc('month', competencia)::date AND competencia >= date '2026-01-01'),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contabil_pacote_um_por_mes UNIQUE (unidade_id, competencia)
);
CREATE TRIGGER contabil_pacote_imutavel BEFORE UPDATE OR DELETE ON contabil_pacote FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER contabil_pacote_sem_truncate BEFORE TRUNCATE ON contabil_pacote FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O dia da loja num instante, pelo fuso DELA (nunca o da sessão nem o do servidor), e se um mês já acabou nesse instante.
-- O instante é parâmetro para o teste fixar o relógio na virada do mês; as regras abaixo passam a hora do banco. O fuso
-- da loja só aparece aqui.
CREATE FUNCTION contabil_dia_da_loja(p_unidade integer, p_em timestamptz) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (p_em AT TIME ZONE u.fuso_horario)::date FROM unidade u WHERE u.id = p_unidade
$$;
CREATE FUNCTION contabil_mes_acabou(p_unidade integer, p_competencia date, p_em timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(p_competencia < date_trunc('month', contabil_dia_da_loja(p_unidade, p_em))::date, false)
$$;

-- Só mês que já acabou no fuso da loja (H14): o pacote de um mês pela metade sairia com números que ainda vão mudar.
CREATE FUNCTION contabil_pacote_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT contabil_mes_acabou(NEW.unidade_id, NEW.competencia, clock_timestamp()) THEN
    RAISE EXCEPTION 'O pacote é de um mês que já acabou: % ainda não terminou na loja.', to_char(NEW.competencia, 'MM/YYYY') USING ERRCODE = 'check_violation';
  END IF;
  NEW.criado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER contabil_pacote_regra BEFORE INSERT ON contabil_pacote FOR EACH ROW EXECUTE FUNCTION contabil_pacote_regra();

-- 3. As versões. A fotografia tem a forma
--    {"formato": 1, "competencia": "AAAA-MM", "simulacao": false, "empresa": {"razaoSocial": ..., "cnpj": ..., ...},
--     "secoes": {...}}
--    e nada que mude sozinho (nem a hora de gerar: ela fica em gerada_em, a mesma para sempre nesta versão). A impressão é o
--    sha256 do texto da fotografia, calculada pelo banco (ninguém informa outra).
CREATE TABLE contabil_pacote_versao (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pacote_id           integer NOT NULL REFERENCES contabil_pacote (id),
  versao              integer NOT NULL CHECK (versao BETWEEN 1 AND 999),
  -- A linha dos dados da empresa que valia ao gerar (a capa mostra o que está na fotografia, que tem de bater com ela).
  empresa_cadastro_id integer NOT NULL REFERENCES empresa_cadastro (id),
  fotografia          jsonb NOT NULL CHECK (jsonb_typeof(fotografia) = 'object' AND octet_length(fotografia::text) <= 20000000),
  impressao           text NOT NULL CHECK (impressao ~ '^[0-9a-f]{64}$'),
  -- O que mudou desde a versão anterior (uma lista; a 1 não tem). É o motivo da troca (H13).
  mudancas            jsonb CHECK (jsonb_typeof(mudancas) = 'array' AND jsonb_array_length(mudancas) BETWEEN 1 AND 200),
  gerada_por          integer NOT NULL REFERENCES usuario (id),
  gerada_em           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contabil_pacote_versao_uma_por_numero UNIQUE (pacote_id, versao),
  CONSTRAINT contabil_pacote_versao_mudancas CHECK ((versao = 1) = (mudancas IS NULL))
);
CREATE TRIGGER contabil_pacote_versao_imutavel BEFORE UPDATE OR DELETE ON contabil_pacote_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER contabil_pacote_versao_sem_truncate BEFORE TRUNCATE ON contabil_pacote_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A versão nova: sob a trava do pacote (duas gerações ao mesmo tempo esperam uma pela outra), a próxima depois da última,
-- diferente da última (H2), com os dados da empresa de agora e a fotografia do mês e da empresa certos.
CREATE FUNCTION contabil_pacote_versao_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pacote contabil_pacote;
  v_ultima contabil_pacote_versao;
  v_cadastro empresa_cadastro;
  f jsonb := NEW.fotografia;
BEGIN
  SELECT * INTO v_pacote FROM contabil_pacote WHERE id = NEW.pacote_id FOR UPDATE;
  IF NOT contabil_mes_acabou(v_pacote.unidade_id, v_pacote.competencia, clock_timestamp()) THEN
    RAISE EXCEPTION 'O pacote é de um mês que já acabou.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_ultima FROM contabil_pacote_versao WHERE pacote_id = NEW.pacote_id ORDER BY versao DESC LIMIT 1;
  IF NEW.versao <> coalesce(v_ultima.versao, 0) + 1 THEN
    RAISE EXCEPTION 'Versão do pacote fora de ordem: a próxima é a %.', coalesce(v_ultima.versao, 0) + 1 USING ERRCODE = 'check_violation';
  END IF;
  IF v_ultima.id IS NOT NULL AND v_ultima.fotografia = NEW.fotografia THEN
    RAISE EXCEPTION 'Nada mudou desde a versão %: é o mesmo pacote.', v_ultima.versao USING ERRCODE = 'check_violation';
  END IF;
  -- Os dados da empresa: a última linha desta loja (não uma antiga, nem a de outra loja).
  SELECT * INTO v_cadastro FROM empresa_cadastro WHERE unidade_id = v_pacote.unidade_id ORDER BY id DESC LIMIT 1;
  IF v_cadastro.id IS NULL OR v_cadastro.id <> NEW.empresa_cadastro_id THEN
    RAISE EXCEPTION 'O pacote usa os dados da empresa de agora (razão social e CNPJ em Configurações).' USING ERRCODE = 'check_violation';
  END IF;
  -- A forma da fotografia e o que ela diz do mês e da empresa. O bloco da empresa é exatamente o do cadastro, com as três
  -- chaves (nome fantasia vazio = null, nunca ausente) e nada mais: assim a mesma empresa é sempre o mesmo JSON, e "nada
  -- mudou" não depende de como o servidor escreveu (ausente e null seriam uma versão nova sem mudança).
  IF jsonb_typeof(f -> 'formato') IS DISTINCT FROM 'number' OR (f ->> 'formato') !~ '^[1-9][0-9]?$'
     OR f ->> 'competencia' IS DISTINCT FROM to_char(v_pacote.competencia, 'YYYY-MM')
     OR jsonb_typeof(f -> 'simulacao') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(f -> 'secoes') IS DISTINCT FROM 'object'
     OR f -> 'empresa' IS DISTINCT FROM jsonb_build_object('razaoSocial', v_cadastro.razao_social, 'cnpj', v_cadastro.cnpj, 'nomeFantasia', v_cadastro.nome_fantasia) THEN
    RAISE EXCEPTION 'A fotografia do pacote não bate com o mês ou com os dados da empresa.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.impressao := encode(sha256(convert_to(NEW.fotografia::text, 'UTF8')), 'hex');
  NEW.gerada_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER contabil_pacote_versao_regra BEFORE INSERT ON contabil_pacote_versao FOR EACH ROW EXECUTE FUNCTION contabil_pacote_versao_regra();

-- 4. A entrega de uma versão. "Enviado": quem enviou diz o dia e por onde (pode marcar depois; nunca antes de a versão
--    existir nem no futuro). Reenviar a mesma versão é outra linha (outro dia ou outro meio). "Recebido": o contador
--    confirmou (uma vez por versão), depois de um envio dela.
CREATE TABLE contabil_pacote_entrega (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  versao_id   integer NOT NULL REFERENCES contabil_pacote_versao (id),
  tipo        text NOT NULL CHECK (tipo IN ('enviado', 'recebido')),
  meio        text NOT NULL CHECK (meio IN ('email', 'whatsapp', 'em_maos', 'outro')),
  dia         date NOT NULL,
  observacao  text CHECK (length(observacao) BETWEEN 1 AND 300 AND observacao = btrim(observacao) AND empresa_texto_limpo(observacao, false)),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- "Outro" meio pede a observação (qual foi).
  CONSTRAINT contabil_pacote_entrega_outro CHECK (meio <> 'outro' OR observacao IS NOT NULL)
);
CREATE INDEX contabil_pacote_entrega_versao ON contabil_pacote_entrega (versao_id, id);
-- Dois toques em "Enviado" não viram dois envios; e o contador confirma uma versão uma vez só.
CREATE UNIQUE INDEX contabil_pacote_entrega_envio_unico ON contabil_pacote_entrega (versao_id, dia, meio) WHERE tipo = 'enviado';
CREATE UNIQUE INDEX contabil_pacote_entrega_um_recebido ON contabil_pacote_entrega (versao_id) WHERE tipo = 'recebido';
CREATE TRIGGER contabil_pacote_entrega_imutavel BEFORE UPDATE OR DELETE ON contabil_pacote_entrega FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER contabil_pacote_entrega_sem_truncate BEFORE TRUNCATE ON contabil_pacote_entrega FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION contabil_pacote_entrega_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_gerada date;
  v_hoje date;
BEGIN
  -- A trava da versão: o envio e o recebido da mesma versão, um de cada vez.
  SELECT contabil_dia_da_loja(p.unidade_id, v.gerada_em), contabil_dia_da_loja(p.unidade_id, clock_timestamp()) INTO v_gerada, v_hoje
  FROM contabil_pacote_versao v JOIN contabil_pacote p ON p.id = v.pacote_id
  WHERE v.id = NEW.versao_id FOR UPDATE OF v;
  IF NEW.dia < v_gerada OR NEW.dia > v_hoje THEN
    RAISE EXCEPTION 'O dia vai de % (quando a versão foi gerada) até hoje.', to_char(v_gerada, 'DD/MM/YYYY') USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'recebido' AND NOT EXISTS (
    SELECT 1 FROM contabil_pacote_entrega e WHERE e.versao_id = NEW.versao_id AND e.tipo = 'enviado' AND e.dia <= NEW.dia
  ) THEN
    RAISE EXCEPTION 'O recebido vem depois do envio desta versão.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER contabil_pacote_entrega_regra BEFORE INSERT ON contabil_pacote_entrega FOR EACH ROW EXECUTE FUNCTION contabil_pacote_entrega_regra();
