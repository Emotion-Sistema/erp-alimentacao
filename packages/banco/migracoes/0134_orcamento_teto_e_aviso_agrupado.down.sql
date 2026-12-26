-- Volta da 0134: a função de antes (a da 0086, com o caminho de busca da 0131), com a chave vinda do site e um aviso por
-- pedido; saem os tetos (com o histórico das mudanças deles), a contagem por endereço e os sais da hora. Os pedidos
-- gravados ficam como estão (a coluna chave continua única e os gravados pela 0134 têm a chave feita no banco, que
-- continua válida). A contagem por endereço e os sais são técnicos e de no
-- máximo 2 horas: apagar não perde histórico. Os tetos ajustados depois da ida (e o histórico deles) se perdem na volta:
-- anote os valores antes de voltar (decisão 0040). O site da versão anterior volta a mandar a chave do navegador.
DROP FUNCTION registrar_orcamento(text, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer);
DROP FUNCTION empresa_orcamento_limpar();
DROP TABLE empresa_orcamento_origem;
DROP TABLE empresa_orcamento_sal;
DROP TABLE empresa_orcamento_teto;
DROP FUNCTION empresa_orcamento_teto_registrar();
DROP FUNCTION empresa_orcamento_teto_carimbar();
DROP TABLE empresa_orcamento_teto_mudanca;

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
  v_servico       text;
BEGIN
  -- Tudo é conferido AQUI, antes de gravar, com mensagem fixa e sem a linha: assim nenhum CHECK da tabela
  -- recusa (o PostgreSQL escreveria a linha inteira, com nome, e-mail e WhatsApp, no DETAIL do erro e no
  -- registro do servidor). Os CHECKs da tabela continuam como última barreira.
  IF p_chave IS NULL THEN
    RAISE EXCEPTION 'orçamento: falta a chave' USING ERRCODE = 'check_violation';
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

  INSERT INTO public.empresa_orcamento (
    chave, unidade_id, servico, pacote, data_evento, horario, pessoas, onde, detalhes, empresa, cnpj, nome,
    email, whatsapp, consentimento_id, consentimento_texto, consentimento_em, antecedencia_dias, prazo_minimo_dias,
    guardar_dados_ate
  ) VALUES (
    p_chave, v_unidade, p_servico, v_pacote, p_data, p_horario, p_pessoas, p_onde, v_detalhes, v_empresa, v_cnpj,
    v_nome, v_email, v_zap, v_consentimento, p_consentimento, clock_timestamp(), greatest(p_data - v_hoje, 0),
    p_prazo_minimo_dias, (v_hoje + interval '2 years')::date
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
    ARRAY['dono', 'administrador', 'gerente_geral', 'gerente', 'programador'],
    'empresas.orcamento',
    format('Pedido de orçamento pelo site: %s, %s pessoas, para %s.%s Veja em Gestão, Empresas.',
      v_servico, p_pessoas, to_char(p_data, 'DD/MM/YYYY'),
      CASE WHEN greatest(p_data - v_hoje, 0) < p_prazo_minimo_dias THEN ' Prazo curto.' ELSE '' END),
    'normal',
    'alerta',
    now() + interval '7 days',
    jsonb_build_object('orcamentoId', v_id)
  );
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    GRANT EXECUTE ON FUNCTION registrar_orcamento(uuid, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer) TO erp_site_orcamento;
  END IF;
END $$;
