-- 0134: o formulário Para empresas com teto por hora e aviso agrupado (revisão de segurança do Portão 3, parte B, achado
-- M1). Antes: só 5 envios por minuto por endereço, contados na memória do site; a chave contra repetição vinha do
-- navegador (bastava sortear outra); e cada pedido punha um aviso no sino. Reproduzido: 60 endereços criaram 300 pedidos e
-- 300 avisos em segundos.
--
-- Agora, dentro da função do banco (a última barreira, mesmo que o site seja enganado):
-- 1. Chave contra repetição feita AQUI, do conteúdo do pedido e do dia (fuso da loja). O mesmo pedido enviado de novo no
--    mesmo dia (duplo toque, recarregar, "Fazer outro pedido" igual) é um só. O navegador não manda mais chave nenhuma.
-- 2. Teto por hora por endereço (o site manda o IP, ou o bloco /64 do IPv6) e teto geral por hora (todos os endereços somados). Acima do teto o pedido NÃO é gravado: a função
--    responde 'limite_origem' ou 'limite_geral' e o site pede para chamar no WhatsApp. No teto geral sai UM aviso de "muitos
--    pedidos" por hora, para a equipe saber.
--    O IP não é guardado: fica um APELIDO dele, o SHA-256 do IP com um sal aleatório que muda a cada hora do relógio
--    (empresa_orcamento_sal). Enquanto o sal existe, o apelido identifica o mesmo IP naquela hora (é para isso que serve);
--    o sal e as contagens saem juntos em no máximo 2 horas (o worker limpa a cada 10 minutos, com ou sem pedido novo, pela
--    função empresa_orcamento_limpar). Sem o sal, o apelido não volta a ser IP: varrer os 4 bilhões de IPv4 não adianta.
-- 3. Um aviso no sino por janela (30 minutos): o primeiro pedido da janela avisa; os seguintes entram em Gestão, Empresas
--    sem aviso novo (o texto do aviso diz isso).
-- Os tetos e a janela ficam numa tabela de uma linha (empresa_orcamento_teto), que só o dono do banco e o aplicativo
-- mudam (o site não lê nem grava). APROVADO pelo responsável em 26/12/2026 (mudam sem migração): 5 por hora por endereço,
-- 30 por hora no total e 1 aviso no sino a cada 30 minutos. Um pedido de empresa de verdade é coisa de poucos por semana.
--
-- A função muda de assinatura (o primeiro parâmetro era a chave do navegador, uuid; agora é o endereço, text) e de
-- retorno (boolean -> text: 'novo', 'repetido', 'limite_origem', 'limite_geral'). Por isso sai a antiga (DROP) e entra a
-- nova, com o mesmo cuidado de permissão: nada para PUBLIC, EXECUTE só ao erp_site_orcamento (e ao aplicativo e ao worker,
-- pelos privilégios padrão, como antes). O papeis.ts repete o GRANT com a assinatura nova a cada implantação.
-- Durante a implantação, o site antigo chamando a função antiga recebe erro e mostra "chame no WhatsApp" por alguns
-- segundos, até o site novo subir. Os pedidos já gravados não mudam (a coluna chave continua única; os antigos têm a
-- chave sorteada pelo navegador).

-- 1. Os tetos (uma linha só).
CREATE TABLE empresa_orcamento_teto (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Pedidos novos por endereço (IP ou bloco /64) em cada hora do relógio.
  por_origem_hora    integer NOT NULL CHECK (por_origem_hora BETWEEN 1 AND 100000),
  -- Pedidos novos de todos os endereços somados na última hora.
  geral_hora         integer NOT NULL CHECK (geral_hora BETWEEN 1 AND 1000000),
  -- Minutos depois de um aviso em que os pedidos seguintes não geram outro aviso. 0 = um aviso por pedido (só para testes
  -- que contam avisos; a produção usa a janela).
  janela_aviso_min   integer NOT NULL CHECK (janela_aviso_min BETWEEN 0 AND 1440),
  -- Autor e hora da última mudança (RC-17): o gatilho abaixo preenche; cada mudança fica também no histórico.
  mudado_em          timestamptz NOT NULL DEFAULT now(),
  mudado_por         text NOT NULL DEFAULT 'migração 0134'
);
INSERT INTO empresa_orcamento_teto (por_origem_hora, geral_hora, janela_aviso_min) VALUES (5, 30, 30);
CREATE TRIGGER empresa_orcamento_teto_sem_apagar BEFORE DELETE ON empresa_orcamento_teto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER empresa_orcamento_teto_sem_truncate BEFORE TRUNCATE ON empresa_orcamento_teto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 1b. Histórico das mudanças dos tetos (RC-17: nada se apaga; cada mudança com autor e hora). O autor é o papel do banco
--     que mudou (current_user: o dono do banco, à mão, ou o aplicativo); não há tela que mude os tetos.
--     Só o gatilho grava o histórico: o aplicativo e o worker não têm INSERT nele (papeis-regras.ts; revisão do PR 469,
--     B2), então ninguém inventa uma mudança em nome de outro. Dois gatilhos: o de ANTES roda como quem muda e carimba
--     autor e hora na própria linha (quem muda não escolhe o autor); o de DEPOIS é SECURITY DEFINER e copia para o
--     histórico o que o de antes carimbou.
CREATE TABLE empresa_orcamento_teto_mudanca (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  por       text NOT NULL,
  antes     jsonb NOT NULL,
  depois    jsonb NOT NULL
);
CREATE TRIGGER empresa_orcamento_teto_mudanca_imutavel BEFORE UPDATE OR DELETE ON empresa_orcamento_teto_mudanca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER empresa_orcamento_teto_mudanca_sem_truncate BEFORE TRUNCATE ON empresa_orcamento_teto_mudanca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE FUNCTION empresa_orcamento_teto_carimbar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.id := OLD.id;
  NEW.mudado_em := clock_timestamp();
  NEW.mudado_por := current_user;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION empresa_orcamento_teto_carimbar() FROM PUBLIC;
CREATE TRIGGER empresa_orcamento_teto_carimbar BEFORE UPDATE ON empresa_orcamento_teto FOR EACH ROW EXECUTE FUNCTION empresa_orcamento_teto_carimbar();
CREATE FUNCTION empresa_orcamento_teto_registrar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.empresa_orcamento_teto_mudanca (em, por, antes, depois)
  VALUES (NEW.mudado_em, NEW.mudado_por,
    jsonb_build_object('por_origem_hora', OLD.por_origem_hora, 'geral_hora', OLD.geral_hora, 'janela_aviso_min', OLD.janela_aviso_min),
    jsonb_build_object('por_origem_hora', NEW.por_origem_hora, 'geral_hora', NEW.geral_hora, 'janela_aviso_min', NEW.janela_aviso_min));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION empresa_orcamento_teto_registrar() FROM PUBLIC;
CREATE TRIGGER empresa_orcamento_teto_registrar AFTER UPDATE ON empresa_orcamento_teto FOR EACH ROW EXECUTE FUNCTION empresa_orcamento_teto_registrar();

-- 2. Contagem por endereço e hora: o apelido do IP (SHA-256 com o sal da hora, abaixo; o IP em si não é gravado).
--    Contador técnico, não é histórico do negócio: as horas passadas se apagam (como limite_publico), com o sal, em no
--    máximo 2 horas.
CREATE TABLE empresa_orcamento_origem (
  resumo    text NOT NULL CHECK (resumo ~ '^[0-9a-f]{64}$'),
  hora      timestamptz NOT NULL,
  contagem  integer NOT NULL CHECK (contagem >= 0),
  PRIMARY KEY (resumo, hora)
);
CREATE INDEX empresa_orcamento_origem_hora ON empresa_orcamento_origem (hora);

-- 2b. O sal de cada hora do relógio: 32 bytes aleatórios (dois gen_random_uuid, do gerador forte do PostgreSQL; sem
--     extensão). Criado no primeiro pedido da hora e apagado com as contagens da hora.
CREATE TABLE empresa_orcamento_sal (
  hora  timestamptz PRIMARY KEY,
  sal   bytea NOT NULL CHECK (octet_length(sal) = 32)
);

-- 2c. A limpeza (as horas passadas: contagens e sais). Chamada pela função do orçamento e pelo worker a cada 10 minutos,
--     com ou sem pedido novo. O que nasceu numa hora sai quando a hora acaba (na volta seguinte do worker): no máximo 2 h.
CREATE FUNCTION empresa_orcamento_limpar() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_n integer;
  v_s integer;
BEGIN
  DELETE FROM public.empresa_orcamento_origem WHERE hora < date_trunc('hour', now());
  GET DIAGNOSTICS v_n = ROW_COUNT;
  DELETE FROM public.empresa_orcamento_sal WHERE hora < date_trunc('hour', now());
  GET DIAGNOSTICS v_s = ROW_COUNT;
  RETURN v_n + v_s;
END $$;
REVOKE ALL ON FUNCTION empresa_orcamento_limpar() FROM PUBLIC;

-- 3. A função nova.
DROP FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer);

CREATE FUNCTION registrar_orcamento(
  p_origem text,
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
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_unidade       integer;
  -- O mesmo fuso do site (FUSO_DA_LOJA em apps/site/app/_partes/orcamento.ts).
  v_hoje          date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_id            integer;
  v_consentimento integer;
  v_pacote        text := nullif(btrim(coalesce(p_pacote, '')), '');
  v_detalhes      text := nullif(btrim(replace(coalesce(p_detalhes, ''), E'\r\n', E'\n')), '');
  v_empresa       text := btrim(coalesce(p_empresa, ''));
  v_nome          text := btrim(coalesce(p_nome, ''));
  v_cnpj          text := nullif(regexp_replace(coalesce(p_cnpj, ''), '[^0-9]', '', 'g'), '');
  v_zap           text := nullif(regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g'), '');
  v_email         text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_origem        text := btrim(coalesce(p_origem, ''));
  v_servico       text;
  v_chave         uuid;
  v_resumo        text;
  v_sal           bytea;
  v_hora          timestamptz := date_trunc('hour', now());
  v_teto          public.empresa_orcamento_teto%ROWTYPE;
  v_da_origem     integer;
  v_na_hora       integer;
BEGIN
  -- Tudo é conferido AQUI, antes de gravar, com mensagem fixa e sem a linha: assim nenhum CHECK da tabela
  -- recusa (o PostgreSQL escreveria a linha inteira, com nome, e-mail e WhatsApp, no DETAIL do erro e no
  -- registro do servidor). Os CHECKs da tabela continuam como última barreira.
  IF char_length(v_origem) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'orçamento: falta o endereço de origem' USING ERRCODE = 'check_violation';
  END IF;
  IF p_servico IS NULL OR p_servico NOT IN ('coffee_break', 'almoco', 'noite', 'recorrente', 'outro') THEN
    RAISE EXCEPTION 'orçamento: serviço inválido' USING ERRCODE = 'check_violation';
  END IF;
  -- Antecedência pedida por serviço (P10): os mesmos dias de PRAZOS_DE_ANTECEDENCIA (conteudo.ts; um teste
  -- confere). O site manda o prazo que mostrou; outro valor é recusado.
  IF p_prazo_minimo_dias IS DISTINCT FROM (CASE p_servico WHEN 'noite' THEN 7 ELSE 2 END) THEN
    RAISE EXCEPTION 'orçamento: prazo mínimo diferente do combinado' USING ERRCODE = 'check_violation';
  END IF;
  IF v_pacote IS NOT NULL AND (char_length(v_pacote) > 60 OR NOT empresa_texto_limpo(v_pacote, false)) THEN
    RAISE EXCEPTION 'orçamento: pacote inválido' USING ERRCODE = 'check_violation';
  END IF;
  -- Data: de hoje até 400 dias (a mesma janela do site). Um dia de folga para trás: o site conferiu antes da
  -- meia-noite e o pedido chegou aqui depois; o que o site aceitou o banco não recusa.
  IF p_data IS NULL OR p_data < v_hoje - 1 OR p_data > v_hoje + 400 THEN
    RAISE EXCEPTION 'orçamento: data fora do intervalo' USING ERRCODE = 'check_violation';
  END IF;
  IF p_pessoas IS NULL OR p_pessoas NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'orçamento: número de pessoas inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF p_onde IS NULL OR p_onde NOT IN ('na_empresa', 'no_espaco') THEN
    RAISE EXCEPTION 'orçamento: lugar inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_detalhes IS NOT NULL AND (char_length(v_detalhes) > 1000 OR NOT empresa_texto_limpo(v_detalhes, true)) THEN
    RAISE EXCEPTION 'orçamento: detalhes inválidos' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_empresa) NOT BETWEEN 2 AND 120 OR NOT empresa_texto_limpo(v_empresa, false) THEN
    RAISE EXCEPTION 'orçamento: empresa inválida' USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(v_nome) NOT BETWEEN 2 AND 120 OR NOT empresa_texto_limpo(v_nome, false) THEN
    RAISE EXCEPTION 'orçamento: nome inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_cnpj IS NOT NULL AND NOT empresa_cnpj_valido(v_cnpj) THEN
    RAISE EXCEPTION 'orçamento: CNPJ inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_email IS NOT NULL AND NOT empresa_email_valido(v_email) THEN
    RAISE EXCEPTION 'orçamento: e-mail inválido' USING ERRCODE = 'check_violation';
  END IF;
  -- WhatsApp preenchido: de 10 a 13 dígitos (sem nenhum dígito também é recusado).
  IF btrim(coalesce(p_whatsapp, '')) <> '' AND (v_zap IS NULL OR v_zap !~ '^[0-9]{10,13}$') THEN
    RAISE EXCEPTION 'orçamento: WhatsApp inválido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_email IS NULL AND v_zap IS NULL THEN
    RAISE EXCEPTION 'orçamento: falta o contato' USING ERRCODE = 'check_violation';
  END IF;
  SELECT id INTO v_consentimento FROM public.empresa_consentimento WHERE texto = p_consentimento;
  IF v_consentimento IS NULL THEN
    RAISE EXCEPTION 'orçamento: texto de consentimento desconhecido' USING ERRCODE = 'check_violation';
  END IF;
  SELECT id INTO v_unidade FROM public.site_unidade;
  IF v_unidade IS NULL THEN
    RAISE EXCEPTION 'orçamento: nenhuma unidade cadastrada' USING ERRCODE = 'check_violation';
  END IF;

  -- Um registro por vez (o formulário recebe poucos por dia): as contagens abaixo e a janela do aviso ficam exatas mesmo
  -- com envios ao mesmo tempo. A trava sai no fim da transação.
  PERFORM pg_advisory_xact_lock(hashtextextended('erp.registrar_orcamento', 0));

  -- 1. Chave contra repetição, feita aqui: o conteúdo já limpo (maiúsculas e minúsculas iguais nos textos) e o dia.
  v_chave := encode(substring(sha256(convert_to(concat_ws(chr(31),
    'orcamento.v1', v_hoje::text, p_servico, coalesce(v_pacote, ''), p_data::text, coalesce(p_horario::text, ''),
    p_pessoas::text, p_onde, lower(coalesce(v_detalhes, '')), lower(v_empresa), coalesce(v_cnpj, ''), lower(v_nome),
    coalesce(v_email, ''), coalesce(v_zap, '')), 'UTF8')) FROM 1 FOR 16), 'hex')::uuid;
  IF EXISTS (SELECT 1 FROM public.empresa_orcamento WHERE chave = v_chave) THEN
    RETURN 'repetido';
  END IF;

  -- 2. Tetos por hora. As horas passadas (contagens e sais) saem aqui também (a tabela fica com poucas linhas).
  SELECT * INTO v_teto FROM public.empresa_orcamento_teto;
  PERFORM public.empresa_orcamento_limpar();
  INSERT INTO public.empresa_orcamento_sal (hora, sal)
  VALUES (v_hora, decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'))
  ON CONFLICT (hora) DO NOTHING;
  SELECT sal INTO v_sal FROM public.empresa_orcamento_sal WHERE hora = v_hora;
  -- O apelido do IP nesta hora: SHA-256 do sal da hora com o IP.
  v_resumo := encode(sha256(v_sal || convert_to(v_origem, 'UTF8')), 'hex');
  SELECT contagem INTO v_da_origem FROM public.empresa_orcamento_origem WHERE resumo = v_resumo AND hora = v_hora;
  IF coalesce(v_da_origem, 0) >= v_teto.por_origem_hora THEN
    RETURN 'limite_origem';
  END IF;
  SELECT count(*)::integer INTO v_na_hora FROM public.empresa_orcamento WHERE recebido_em > now() - interval '1 hour';
  IF v_na_hora >= v_teto.geral_hora THEN
    -- Um aviso por hora de "muitos pedidos" (o teto parou o formulário; quem for de verdade chama no WhatsApp).
    IF NOT EXISTS (SELECT 1 FROM public.aviso WHERE unidade_id = v_unidade AND tipo = 'empresas.orcamento_teto'
                   AND criado_em > now() - interval '1 hour') THEN
      INSERT INTO public.aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
      VALUES (
        v_unidade,
        ARRAY['dono', 'administrador', 'gerente_geral', 'gerente', 'programador'],
        'empresas.orcamento_teto',
        format('Muitos pedidos de orçamento pelo site na última hora (mais de %s). O formulário parou de aceitar novos por enquanto e pede para chamar no WhatsApp. Pode ser robô: confira em Gestão, Empresas.', v_teto.geral_hora),
        'normal',
        'alerta',
        now() + interval '7 days',
        jsonb_build_object('teto', v_teto.geral_hora)
      );
    END IF;
    RETURN 'limite_geral';
  END IF;

  INSERT INTO public.empresa_orcamento (
    chave, unidade_id, servico, pacote, data_evento, horario, pessoas, onde, detalhes, empresa, cnpj, nome,
    email, whatsapp, consentimento_id, consentimento_texto, consentimento_em, antecedencia_dias, prazo_minimo_dias,
    guardar_dados_ate
  ) VALUES (
    v_chave, v_unidade, p_servico, v_pacote, p_data, p_horario, p_pessoas, p_onde, v_detalhes, v_empresa, v_cnpj,
    v_nome, v_email, v_zap, v_consentimento, p_consentimento, clock_timestamp(), greatest(p_data - v_hoje, 0),
    p_prazo_minimo_dias, (v_hoje + interval '2 years')::date
  )
  -- Com a trava acima não acontece; fica como garantia (a chave é única na tabela).
  ON CONFLICT (chave) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN 'repetido';
  END IF;

  INSERT INTO public.empresa_orcamento_origem (resumo, hora, contagem) VALUES (v_resumo, v_hora, 1)
  ON CONFLICT (resumo, hora) DO UPDATE SET contagem = public.empresa_orcamento_origem.contagem + 1;

  INSERT INTO public.empresa_orcamento_situacao (orcamento_id, situacao, pelo_site) VALUES (v_id, 'novo', true);

  -- 3. Aviso (decisão 0039): chega a quem tem o cargo quando abre o aplicativo, mesmo fora do turno, por 7 dias. Um por
  --    janela: se já saiu um nos últimos minutos da janela, este pedido entra em Gestão, Empresas sem aviso novo.
  --    O texto não leva nome, e-mail nem telefone: o detalhe fica em Gestão, Empresas.
  IF v_teto.janela_aviso_min > 0 AND EXISTS (
    SELECT 1 FROM public.aviso WHERE unidade_id = v_unidade AND tipo = 'empresas.orcamento'
      AND criado_em > now() - make_interval(mins => v_teto.janela_aviso_min)) THEN
    RETURN 'novo';
  END IF;
  v_servico := CASE p_servico
    WHEN 'coffee_break' THEN 'Coffee break'
    WHEN 'almoco' THEN 'Almoço corporativo'
    WHEN 'noite' THEN 'Noite de hambúrguer'
    WHEN 'recorrente' THEN 'Plano recorrente'
    ELSE 'Outro pedido' END;
  INSERT INTO public.aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
  VALUES (
    v_unidade,
    ARRAY['dono', 'administrador', 'gerente_geral', 'gerente', 'programador'],
    'empresas.orcamento',
    format('Pedido de orçamento pelo site: %s, %s pessoas, para %s.%s Veja em Gestão, Empresas.%s',
      v_servico, p_pessoas, to_char(p_data, 'DD/MM/YYYY'),
      CASE WHEN greatest(p_data - v_hoje, 0) < p_prazo_minimo_dias THEN ' Prazo curto.' ELSE '' END,
      CASE WHEN v_teto.janela_aviso_min > 0
        THEN format(' Os que chegarem nos próximos %s minutos entram lá sem outro aviso.', v_teto.janela_aviso_min)
        ELSE '' END),
    'normal',
    'alerta',
    now() + interval '7 days',
    jsonb_build_object('orcamentoId', v_id)
  );
  RETURN 'novo';
END $$;
REVOKE ALL ON FUNCTION registrar_orcamento(text, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) FROM PUBLIC;

-- 4. Permissões: o site não lê nem grava as tabelas novas (só pela função). O aplicativo e o worker recebem as permissões
--    das tabelas pelo papeis.ts (PERMISSOES_DAS_TABELAS), como as outras.
REVOKE ALL ON empresa_orcamento_teto, empresa_orcamento_teto_mudanca, empresa_orcamento_origem, empresa_orcamento_sal FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_site', 'erp_site_orcamento', 'erp_loja', 'erp_totem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON empresa_orcamento_teto, empresa_orcamento_teto_mudanca, empresa_orcamento_origem, empresa_orcamento_sal FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION empresa_orcamento_limpar() FROM %I', r);
    END IF;
  END LOOP;
  -- O aplicativo e o worker (revisão do PR 469, B1 e B2; o papeis.ts repete a cada implantação, em papeis-regras.ts): sem
  -- acesso ao sal e aos apelidos (com o sal, dava para desfazer os apelidos); o histórico dos tetos, só lido.
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON empresa_orcamento_sal, empresa_orcamento_origem FROM %I', r);
      EXECUTE format('REVOKE INSERT, UPDATE ON empresa_orcamento_teto_mudanca FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    GRANT EXECUTE ON FUNCTION registrar_orcamento(text, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) TO erp_site_orcamento;
  END IF;
END $$;
