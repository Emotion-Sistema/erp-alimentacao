-- 0053: pedido de orçamento de empresas pelo site (E25 parte 3; RC-07 §3.3; decisão 0040 itens 5 e 6).
-- Só adiciona. O formulário de /para-empresas vira uma "oportunidade" em Gestão → Empresas, com situação
-- (novo, em conversa, proposta enviada, fechado, perdido com motivo), histórico com autor e hora (RC-17:
-- nada se altera nem se apaga) e aviso no sino de quem tem `empresas.ver` (RC-18).
--
-- Como o site grava (decisão 0040 item 6): o site NÃO grava com o papel de leitura `erp_site`. Um papel
-- próprio, `erp_site_orcamento`, não lê nenhuma tabela nem visão: só executa `registrar_orcamento(...)`,
-- uma função SECURITY DEFINER que valida tudo de novo no banco (o que o site valida não conta como
-- proteção) e grava o pedido, a primeira situação ("novo", autor "site") e o aviso, na mesma transação.
-- A resposta é só "registrado agora" (verdadeiro) ou "essa chave já tinha sido registrada" (falso):
-- nenhum dado interno volta ao site.
--
-- Dados pessoais (nome, e-mail, WhatsApp) ficam SÓ nestas tabelas internas, nunca nas visões vitrine_*.
-- Guarda (HIPÓTESE, a confirmar com o responsável, também na privacidade do site): 2 anos a partir do
-- envio (coluna guardar_dados_ate). Depois disso os dados pessoais serão anonimizados por uma rotina
-- própria (migração futura, com o seu próprio registro); o pedido em si fica para o histórico.

-- 1. CNPJ com dígito verificador (o mesmo cálculo de documentoValido em packages/dominio/src/cadastros.ts).
CREATE FUNCTION empresa_cnpj_valido(c text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  d integer[];
  s integer;
  r integer;
  p1 constant integer[] := ARRAY[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  p2 constant integer[] := ARRAY[6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
BEGIN
  IF c IS NULL OR c !~ '^[0-9]{14}$' OR c ~ '^(.)\1+$' THEN
    RETURN false;
  END IF;
  d := ARRAY(SELECT substr(c, i, 1)::integer FROM generate_series(1, 14) AS i ORDER BY i);
  s := 0;
  FOR i IN 1..12 LOOP s := s + d[i] * p1[i]; END LOOP;
  r := s % 11;
  IF (CASE WHEN r < 2 THEN 0 ELSE 11 - r END) <> d[13] THEN
    RETURN false;
  END IF;
  s := 0;
  FOR i IN 1..13 LOOP s := s + d[i] * p2[i]; END LOOP;
  r := s % 11;
  RETURN (CASE WHEN r < 2 THEN 0 ELSE 11 - r END) = d[14];
END $$;
-- Só o dono das tabelas usa (no CHECK abaixo, que roda dentro de registrar_orcamento): ninguém mais executa.
REVOKE ALL ON FUNCTION empresa_cnpj_valido(text) FROM PUBLIC;

-- 2. O pedido de orçamento. Só inserção (gatilho abaixo). Os textos chegam sem espaço nas pontas e
--    sem caractere de controle; o CNPJ e o WhatsApp só com dígitos (CNPJ é texto, nunca número).
CREATE TABLE empresa_orcamento (
  id                  integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Chave de idempotência do formulário: duplo toque ou recarregar a página não cria outro registro.
  chave               uuid NOT NULL UNIQUE,
  unidade_id          integer NOT NULL REFERENCES unidade (id),
  servico             text NOT NULL CHECK (servico IN ('coffee_break', 'almoco', 'noite', 'recorrente', 'outro')),
  -- Pacote escolhido em "Pedir orçamento deste" (texto do site; os pacotes ainda vão mudar).
  pacote              text CHECK (pacote IS NULL OR (char_length(pacote) BETWEEN 1 AND 60 AND pacote = btrim(pacote) AND pacote !~ '[[:cntrl:]]')),
  data_evento         date NOT NULL,
  horario             time,
  pessoas             integer NOT NULL CHECK (pessoas BETWEEN 1 AND 1000),
  onde                text NOT NULL CHECK (onde IN ('na_empresa', 'no_espaco')),
  detalhes            text CHECK (detalhes IS NULL OR (char_length(detalhes) BETWEEN 1 AND 1000 AND detalhes !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]')),
  empresa             text NOT NULL CHECK (char_length(empresa) BETWEEN 2 AND 120 AND empresa = btrim(empresa) AND empresa !~ '[[:cntrl:]]'),
  cnpj                text CHECK (cnpj IS NULL OR empresa_cnpj_valido(cnpj)),
  nome                text NOT NULL CHECK (char_length(nome) BETWEEN 2 AND 120 AND nome = btrim(nome) AND nome !~ '[[:cntrl:]]'),
  email               text CHECK (email IS NULL OR (char_length(email) <= 200 AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  whatsapp            text CHECK (whatsapp IS NULL OR whatsapp ~ '^[0-9]{10,13}$'),
  -- Consentimento (LGPD): o texto exato que a pessoa marcou e quando.
  consentimento_texto text NOT NULL CHECK (char_length(consentimento_texto) BETWEEN 10 AND 500),
  consentimento_em    timestamptz NOT NULL,
  -- Antecedência (P10): dias entre o envio e a data pedida, e o prazo mínimo que o site usou (conteudo.ts).
  antecedencia_dias   integer NOT NULL CHECK (antecedencia_dias >= 0),
  prazo_minimo_dias   integer NOT NULL CHECK (prazo_minimo_dias BETWEEN 0 AND 60),
  prazo_curto         boolean NOT NULL GENERATED ALWAYS AS (antecedencia_dias < prazo_minimo_dias) STORED,
  -- Autor e hora (RC-17): todo pedido vem do site.
  autor               text NOT NULL DEFAULT 'site' CHECK (autor = 'site'),
  recebido_em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- HIPÓTESE: dados pessoais guardados por 2 anos (veja o cabeçalho).
  guardar_dados_ate   date NOT NULL,
  CHECK (email IS NOT NULL OR whatsapp IS NOT NULL)
);
CREATE INDEX empresa_orcamento_recebido ON empresa_orcamento (recebido_em DESC);
CREATE TRIGGER empresa_orcamento_imutavel BEFORE UPDATE OR DELETE ON empresa_orcamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER empresa_orcamento_sem_truncate BEFORE TRUNCATE ON empresa_orcamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. Situação de cada pedido: cada troca é uma linha nova (vale a última). A primeira, "novo", é do site
--    (por nulo); as outras têm a pessoa da gestão. "Perdido" exige motivo.
CREATE TABLE empresa_orcamento_situacao (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  orcamento_id  integer NOT NULL REFERENCES empresa_orcamento (id),
  situacao      text NOT NULL CHECK (situacao IN ('novo', 'em_conversa', 'proposta_enviada', 'fechado', 'perdido')),
  motivo        text CHECK (motivo IS NULL OR (char_length(motivo) BETWEEN 3 AND 300 AND motivo = btrim(motivo) AND motivo !~ '[[:cntrl:]]')),
  pelo_site     boolean NOT NULL DEFAULT false,
  por           integer REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((situacao = 'perdido') = (motivo IS NOT NULL)),
  CHECK (pelo_site = (por IS NULL)),
  CHECK (NOT pelo_site OR situacao = 'novo')
);
CREATE INDEX empresa_orcamento_situacao_ultima ON empresa_orcamento_situacao (orcamento_id, id DESC);
CREATE TRIGGER empresa_orcamento_situacao_imutavel BEFORE UPDATE OR DELETE ON empresa_orcamento_situacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER empresa_orcamento_situacao_sem_truncate BEFORE TRUNCATE ON empresa_orcamento_situacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. A única porta do site para gravar. Confere tudo de novo, grava o pedido, a situação "novo" e o
--    aviso no sino, numa transação só. Mesma chave de novo: não grava nada e devolve falso.
--    Quem recebe o aviso: os cargos com `empresas.ver` (dono, administrador, gerente geral; HIPÓTESE do
--    RC-07). A lista é a mesma de packages/dominio/src/permissoes.ts; um teste confere as duas.
CREATE FUNCTION registrar_orcamento(
  p_chave uuid,
  p_servico text,
  p_pacote text,
  p_data date,
  p_horario time,
  p_pessoas integer,
  p_onde text,
  p_detalhes text,
  p_empresa text,
  p_cnpj text,
  p_nome text,
  p_email text,
  p_whatsapp text,
  p_consentimento text,
  p_prazo_minimo_dias integer
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_unidade integer;
  v_fuso    text;
  v_hoje    date;
  v_id      integer;
  v_cnpj    text := nullif(regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g'), '');
  v_zap     text := nullif(regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g'), '');
  v_email   text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_servico text;
BEGIN
  SELECT id, fuso_horario INTO v_unidade, v_fuso FROM public.site_unidade;
  IF v_unidade IS NULL THEN
    RAISE EXCEPTION 'orçamento: nenhuma unidade cadastrada' USING ERRCODE = 'check_violation';
  END IF;
  v_hoje := (now() AT TIME ZONE v_fuso)::date;
  IF p_chave IS NULL THEN
    RAISE EXCEPTION 'orçamento: falta a chave' USING ERRCODE = 'check_violation';
  END IF;
  -- Data: de hoje até cerca de um ano e um mês (a mesma janela do site).
  IF p_data IS NULL OR p_data < v_hoje OR p_data > v_hoje + 400 THEN
    RAISE EXCEPTION 'orçamento: data fora do intervalo' USING ERRCODE = 'check_violation';
  END IF;
  IF p_prazo_minimo_dias IS NULL THEN
    RAISE EXCEPTION 'orçamento: falta o prazo mínimo' USING ERRCODE = 'check_violation';
  END IF;
  -- WhatsApp preenchido sem nenhum dígito: recusado (o tamanho, 10 a 13 dígitos, e o CNPJ ficam no CHECK da tabela).
  IF p_whatsapp IS NOT NULL AND btrim(p_whatsapp) <> '' AND v_zap IS NULL THEN
    RAISE EXCEPTION 'orçamento: WhatsApp inválido' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.empresa_orcamento (
    chave, unidade_id, servico, pacote, data_evento, horario, pessoas, onde, detalhes, empresa, cnpj, nome,
    email, whatsapp, consentimento_texto, consentimento_em, antecedencia_dias, prazo_minimo_dias, guardar_dados_ate
  ) VALUES (
    p_chave, v_unidade, p_servico, nullif(btrim(coalesce(p_pacote, '')), ''), p_data, p_horario, p_pessoas, p_onde,
    nullif(btrim(coalesce(p_detalhes, '')), ''), btrim(coalesce(p_empresa, '')), v_cnpj, btrim(coalesce(p_nome, '')),
    v_email, v_zap, btrim(coalesce(p_consentimento, '')), clock_timestamp(), p_data - v_hoje, p_prazo_minimo_dias,
    (v_hoje + interval '2 years')::date
  )
  ON CONFLICT (chave) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.empresa_orcamento_situacao (orcamento_id, situacao, pelo_site) VALUES (v_id, 'novo', true);

  v_servico := CASE p_servico
    WHEN 'coffee_break' THEN 'Coffee break'
    WHEN 'almoco' THEN 'Almoço corporativo'
    WHEN 'noite' THEN 'Noite de hambúrguer'
    WHEN 'recorrente' THEN 'Plano recorrente'
    ELSE 'Outro pedido' END;
  -- Alerta (decisão 0039): chega a quem tem o cargo quando abre o aplicativo, mesmo fora do turno, por 7 dias.
  -- O texto não leva nome, e-mail nem telefone: o detalhe fica em Gestão → Empresas.
  INSERT INTO public.aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
  VALUES (
    v_unidade,
    ARRAY['dono', 'administrador', 'gerente_geral'],
    'empresas.orcamento',
    format('Pedido de orçamento pelo site: %s, %s pessoas, para %s.%s Veja em Gestão, Empresas.',
      v_servico, p_pessoas, to_char(p_data, 'DD/MM/YYYY'),
      CASE WHEN p_data - v_hoje < p_prazo_minimo_dias THEN ' Prazo curto.' ELSE '' END),
    'normal',
    'alerta',
    now() + interval '7 days',
    jsonb_build_object('orcamentoId', v_id)
  );
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) FROM PUBLIC;

-- 5. O papel que grava pelo site: sem tabela nenhuma, só a função acima. Criado aqui quando quem roda a
--    migração pode criar papéis (desenvolvimento, CI); na homologação o papeis.ts cria com a senha da
--    variável ERP_SENHA_SITE_ORCAMENTO (nunca no código).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
      CREATE ROLE erp_site_orcamento NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    ELSE
      RAISE NOTICE 'Papel erp_site_orcamento não existe e este usuário não cria papéis: rode o papeis.ts (homologação) ou crie o papel antes.';
      RETURN;
    END IF;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO erp_site_orcamento', current_database());
  GRANT USAGE ON SCHEMA public TO erp_site_orcamento;
  GRANT EXECUTE ON FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) TO erp_site_orcamento;
  -- Limites do papel: consulta para em 3 s e no máximo 5 conexões.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolcreaterole)) THEN
    ALTER ROLE erp_site_orcamento CONNECTION LIMIT 5;
    ALTER ROLE erp_site_orcamento SET statement_timeout = '3s';
    ALTER ROLE erp_site_orcamento SET idle_in_transaction_session_timeout = '10s';
  END IF;
END $$;
