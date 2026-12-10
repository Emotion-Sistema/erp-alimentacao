-- 0073: medição própria do site (E25.7; RC-07 §5 e §7; decisão 0056). Só adiciona.
--
-- Sem cookies, sem serviço de fora e sem dado pessoal: o site soma na memória as visitas por página (com a origem já
-- reduzida a uma categoria: busca, Instagram, direto...) e os cliques em WhatsApp, iFood, Instagram, mapa e e-mail, e
-- a cada minuto grava só as SOMAS do dia. Nenhum IP, endereço de quem veio, aparelho ou identificador é guardado.
-- Contagem não é registro de alguém: a linha do dia é somada (UPDATE), mas nada se apaga (DELETE e TRUNCATE recusados).

CREATE TABLE site_medicao_dia (
  dia        date NOT NULL,
  tipo       text NOT NULL CHECK (tipo IN ('visita', 'clique')),
  caminho    text NOT NULL CHECK (caminho ~ '^/[a-z0-9/-]{0,160}$'),
  -- Visita: de onde veio (categoria). Clique: em quê.
  origem     text NOT NULL DEFAULT '' CHECK (origem IN ('', 'direto', 'busca', 'instagram', 'facebook', 'whatsapp', 'outro_site', 'proprio_site')),
  alvo       text NOT NULL DEFAULT '' CHECK (alvo IN ('', 'whatsapp', 'ifood', 'instagram', 'mapa', 'email', 'telefone')),
  quantidade integer NOT NULL CHECK (quantidade >= 0),
  PRIMARY KEY (dia, tipo, caminho, origem, alvo),
  CONSTRAINT site_medicao_tipo CHECK ((tipo = 'visita') = (alvo = '') AND (tipo = 'clique') = (origem = ''))
);
CREATE TRIGGER site_medicao_sem_apagar BEFORE DELETE ON site_medicao_dia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_medicao_sem_truncate BEFORE TRUNCATE ON site_medicao_dia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O caminho conta só se é uma página que o site tem agora: as fixas, as livres no ar, as categorias e os produtos que
-- o site mostra. Endereço inventado (robô, erro de digitação) não vira linha.
CREATE FUNCTION site_caminho_medido(p_caminho text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT p_caminho IN ('/', '/cardapio', '/para-empresas', '/para-empresas/coffee-break', '/para-empresas/almoco-corporativo',
      '/para-empresas/eventos', '/quem-somos', '/visite', '/perguntas', '/privacidade', '/agenda')
    OR EXISTS (SELECT 1 FROM public.site_versao_no_ar n WHERE n.endereco = p_caminho)
    OR EXISTS (SELECT 1 FROM public.site_categoria_publica c WHERE '/cardapio/' || c.slug = p_caminho)
    OR EXISTS (SELECT 1 FROM public.site_produto_publico p JOIN public.site_categoria_publica c ON c.id = p.categoria_id
               WHERE '/cardapio/' || c.slug || '/' || p.slug = p_caminho)
$$;
REVOKE ALL ON FUNCTION site_caminho_medido(text) FROM PUBLIC;

-- Soma um lote (o que o site juntou em até 1 minuto). Cada item: {"tipo", "caminho", "origem", "alvo", "n"}. Só o dia
-- de hoje (fuso da loja); no máximo 500 itens e 10 mil por item; item fora da regra é ignorado. Devolve quantos itens
-- valeram. SECURITY DEFINER: o papel do site não toca a tabela, só chama esta função.
CREATE FUNCTION site_contar(p_lote jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_dia date := (now() AT TIME ZONE coalesce((SELECT fuso_horario FROM public.site_unidade), 'America/Sao_Paulo'))::date;
  v_item jsonb;
  v_tipo text;
  v_caminho text;
  v_origem text;
  v_alvo text;
  v_n integer;
  v_valeram integer := 0;
BEGIN
  IF jsonb_typeof(p_lote) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lote) > 500 THEN
    RETURN 0;
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_lote) LOOP
    CONTINUE WHEN jsonb_typeof(v_item) IS DISTINCT FROM 'object';
    v_tipo := v_item ->> 'tipo';
    v_caminho := v_item ->> 'caminho';
    v_origem := coalesce(v_item ->> 'origem', '');
    v_alvo := coalesce(v_item ->> 'alvo', '');
    CONTINUE WHEN jsonb_typeof(v_item -> 'n') IS DISTINCT FROM 'number';
    v_n := floor((v_item ->> 'n')::numeric)::integer;
    CONTINUE WHEN v_n IS NULL OR v_n < 1 OR v_n > 10000;
    CONTINUE WHEN v_tipo IS NULL OR v_tipo NOT IN ('visita', 'clique');
    CONTINUE WHEN v_caminho IS NULL OR length(v_caminho) > 161 OR v_caminho !~ '^/[a-z0-9/-]{0,160}$';
    IF v_tipo = 'visita' THEN
      CONTINUE WHEN v_alvo <> '' OR v_origem NOT IN ('direto', 'busca', 'instagram', 'facebook', 'whatsapp', 'outro_site', 'proprio_site');
    ELSE
      CONTINUE WHEN v_origem <> '' OR v_alvo NOT IN ('whatsapp', 'ifood', 'instagram', 'mapa', 'email', 'telefone');
    END IF;
    CONTINUE WHEN NOT public.site_caminho_medido(v_caminho);
    INSERT INTO public.site_medicao_dia (dia, tipo, caminho, origem, alvo, quantidade)
    VALUES (v_dia, v_tipo, v_caminho, v_origem, v_alvo, v_n)
    ON CONFLICT (dia, tipo, caminho, origem, alvo) DO UPDATE SET quantidade = site_medicao_dia.quantidade + excluded.quantidade;
    v_valeram := v_valeram + 1;
  END LOOP;
  RETURN v_valeram;
END $$;
REVOKE ALL ON FUNCTION site_contar(jsonb) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    GRANT EXECUTE ON FUNCTION site_contar(jsonb) TO erp_site_orcamento;
  END IF;
END $$;
