-- 0075: medição própria do site (E25.7; RC-07 §5 e §7; decisão 0056). Só adiciona.
--
-- Sem cookies, sem serviço de fora e sem dado pessoal: o site soma na memória as visitas por página (com a origem já
-- reduzida a uma categoria: busca, Instagram, direto...) e os cliques em WhatsApp, iFood, Instagram, mapa e e-mail, e
-- a cada minuto grava só as SOMAS de cada dia. Nenhum IP, endereço de quem veio, aparelho ou identificador é guardado.
-- Contagem não é registro de alguém: a linha do dia é somada (UPDATE), mas nada se apaga (DELETE e TRUNCATE recusados).
-- Também publica a versão nova da Privacidade, que passa a explicar a medição (texto PROVISÓRIO, para o jurídico).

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

-- Soma um lote (o que o site juntou em até 1 minuto). Cada item: {"tipo", "caminho", "origem", "alvo", "n", "dia"}.
--  - "dia": o dia em que a visita aconteceu (fuso da loja), que o site manda junto; vale hoje ou ontem (a soma de perto
--    da meia-noite cai no dia certo); sem ele, hoje. Outro dia: ignorado.
--  - "n": número inteiro de 1 a 10 mil, comparado como número (valor fora disso é ignorado, nunca derruba o lote).
--  - "caminho": só páginas que o site tem agora (fixas, livres no ar, categorias e produtos que o site mostra),
--    calculadas UMA vez por lote (não página a página: um lote de caminhos inventados não estoura o tempo-limite).
-- No máximo 500 itens; item fora da regra é ignorado. Devolve quantos itens valeram. SECURITY DEFINER: o papel do site
-- não toca a tabela, só chama esta função.
CREATE FUNCTION site_contar(p_lote jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_hoje date := (now() AT TIME ZONE coalesce((SELECT fuso_horario FROM public.site_unidade), 'America/Sao_Paulo'))::date;
  v_valeram integer;
BEGIN
  IF jsonb_typeof(p_lote) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lote) > 500 THEN
    RETURN 0;
  END IF;
  WITH itens AS (
    SELECT e ->> 'tipo' AS tipo, e ->> 'caminho' AS caminho, coalesce(e ->> 'origem', '') AS origem, coalesce(e ->> 'alvo', '') AS alvo,
      CASE WHEN jsonb_typeof(e -> 'n') = 'number' THEN (e ->> 'n')::numeric END AS n,
      CASE WHEN e -> 'dia' IS NULL THEN to_char(v_hoje, 'YYYY-MM-DD') WHEN jsonb_typeof(e -> 'dia') = 'string' THEN e ->> 'dia' END AS dia
    FROM jsonb_array_elements(p_lote) e
    WHERE jsonb_typeof(e) = 'object'
  ),
  validos AS (
    SELECT tipo, caminho, origem, alvo, n::integer AS n, dia::date AS dia
    FROM itens
    WHERE n IS NOT NULL AND n >= 1 AND n <= 10000 AND n = trunc(n)
      AND dia IN (to_char(v_hoje, 'YYYY-MM-DD'), to_char(v_hoje - 1, 'YYYY-MM-DD'))
      AND caminho IS NOT NULL AND length(caminho) <= 161 AND caminho ~ '^/[a-z0-9/-]{0,160}$'
      AND ((tipo = 'visita' AND alvo = '' AND origem IN ('direto', 'busca', 'instagram', 'facebook', 'whatsapp', 'outro_site', 'proprio_site'))
        OR (tipo = 'clique' AND origem = '' AND alvo IN ('whatsapp', 'ifood', 'instagram', 'mapa', 'email', 'telefone')))
  ),
  -- As páginas do site agora, de uma vez só para o lote inteiro.
  paginas AS (
    SELECT unnest(ARRAY['/', '/cardapio', '/para-empresas', '/para-empresas/coffee-break', '/para-empresas/almoco-corporativo',
      '/para-empresas/eventos', '/quem-somos', '/visite', '/perguntas', '/privacidade', '/agenda']) AS caminho
    UNION SELECT n.endereco FROM public.site_versao_no_ar n WHERE n.endereco IS NOT NULL
    UNION SELECT '/cardapio/' || c.slug FROM public.site_categoria_publica c
    UNION SELECT '/cardapio/' || c.slug || '/' || p.slug FROM public.site_produto_publico p JOIN public.site_categoria_publica c ON c.id = p.categoria_id
  ),
  aceitos AS (
    SELECT v.* FROM validos v WHERE v.caminho IN (SELECT caminho FROM paginas)
  ),
  somados AS (
    INSERT INTO public.site_medicao_dia (dia, tipo, caminho, origem, alvo, quantidade)
    SELECT dia, tipo, caminho, origem, alvo, sum(n) FROM aceitos GROUP BY dia, tipo, caminho, origem, alvo
    ON CONFLICT (dia, tipo, caminho, origem, alvo) DO UPDATE SET quantidade = site_medicao_dia.quantidade + excluded.quantidade
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_valeram FROM aceitos;
  RETURN v_valeram;
END $$;
REVOKE ALL ON FUNCTION site_contar(jsonb) FROM PUBLIC;

-- A Privacidade, versão nova (a partir da que está no ar): a seção "Medição de visitas" passa a explicar a medição
-- própria (o espelho legível é PRIVACIDADE_MEDICAO_DE_VISITAS em packages/dominio/src/site-cms-inicial.ts; um teste
-- confere). Seção que não existir mais é acrescentada no fim. As seções continuam com o selo de PROVISÓRIO.
WITH atual AS (
  SELECT n.pagina_id, n.conteudo, n.provisorios FROM site_versao_no_ar n WHERE n.chave = 'privacidade' AND n.modelo = 'privacidade'
),
secao AS (SELECT '{"titulo": "Medição de visitas", "paragrafos": ["O site conta as visitas no nosso próprio sistema, sem cookies, sem guardar o seu endereço de internet (IP) e sem identificar quem visitou. Nada disso é repassado a outras empresas.", "Contamos só: qual página foi aberta, de onde a visita veio, por tipo (por exemplo: busca do Google, Instagram ou endereço digitado), e quantas vezes alguém tocou nos botões de contato (WhatsApp, iFood, Instagram, mapa, e-mail ou telefone). Guardamos apenas os totais de cada dia.", "Se o seu navegador estiver com \"Não rastrear\" (Do Not Track) ou com o Controle Global de Privacidade (GPC) ligado, o site não conta a sua visita."]}'::jsonb AS s),
nova AS (
  INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, nota)
  SELECT a.pagina_id,
    (SELECT max(numero) + 1 FROM site_versao WHERE pagina_id = a.pagina_id),
    jsonb_set(a.conteudo, '{secoes}',
      CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(a.conteudo -> 'secoes') x WHERE x ->> 'titulo' = 'Medição de visitas')
        THEN (SELECT jsonb_agg(CASE WHEN x ->> 'titulo' = 'Medição de visitas' THEN (SELECT s FROM secao) ELSE x END ORDER BY o)
              FROM jsonb_array_elements(a.conteudo -> 'secoes') WITH ORDINALITY y (x, o))
        ELSE (a.conteudo -> 'secoes') || jsonb_build_array((SELECT s FROM secao)) END),
    (SELECT array_agg(DISTINCT p) FROM unnest(a.provisorios || ARRAY['secoes']) p),
    'arquivo',
    'E25.7: a seção Medição de visitas explica a medição própria do site (texto provisório).'
  FROM atual a
  RETURNING id, pagina_id
)
INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem)
SELECT pagina_id, id, 'publicar', clock_timestamp(), 'arquivo' FROM nova;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN
    GRANT EXECUTE ON FUNCTION site_contar(jsonb) TO erp_site_orcamento;
  END IF;
END $$;
