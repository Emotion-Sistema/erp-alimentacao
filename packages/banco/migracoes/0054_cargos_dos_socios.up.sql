-- 0054: cargos dos sócios e o cargo novo "gerente" (decisão 0041, pedido do responsável em 06/12/2026).
-- Só adiciona e renomeia na tela; nenhum código de cargo muda e nada é apagado.
-- 1. O cargo `gerente` (gerente que não é sócio) entra no catálogo. As ações dele ficam no código
--    (packages/dominio/src/permissoes.ts): exatamente o que o `gerente_geral` tinha até aqui.
-- 2. Nome na tela: `dono` = "Sócio investidor"; `gerente_geral` = "Sócio gerente".
-- 3. A liberação de venda sem saldo (0033) passa a aceitar também o cargo `gerente`.
-- 4. O aviso de pedido de orçamento pelo site (0053) vai também ao `gerente`, que tem `empresas.ver`
--    (a lista continua igual à de permissoes.ts; o teste de empresas confere as duas).

INSERT INTO perfil (codigo, nome) VALUES ('gerente', 'Gerente');
UPDATE perfil SET nome = 'Sócio investidor' WHERE codigo = 'dono';
UPDATE perfil SET nome = 'Sócio gerente' WHERE codigo = 'gerente_geral';

ALTER TABLE pedido_rodada_liberacao DROP CONSTRAINT pedido_rodada_liberacao_cargo_check;
ALTER TABLE pedido_rodada_liberacao ADD CONSTRAINT pedido_rodada_liberacao_cargo_check
  CHECK (cargo IN ('supervisor', 'gerente_geral', 'gerente'));

-- Mesma função da 0053, só com o `gerente` na lista do aviso. CREATE OR REPLACE mantém dono, permissões
-- (REVOKE de PUBLIC, GRANT ao erp_site_orcamento) e a assinatura.
CREATE OR REPLACE FUNCTION registrar_orcamento(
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
    ARRAY['dono', 'administrador', 'gerente_geral', 'gerente'],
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

