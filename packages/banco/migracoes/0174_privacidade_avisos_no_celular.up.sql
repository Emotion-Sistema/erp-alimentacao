-- A Privacidade, versão nova (a partir da que está no ar): a seção "Avisos no celular" (plano da senha para todos, PR 10;
-- revisão do PR 684, L5; decisões 0071 e 0077) explica o que é guardado, para quê, por quanto tempo e como parar. O espelho
-- legível é PRIVACIDADE_AVISOS_NO_CELULAR em packages/dominio/src/site-cms-inicial.ts (um teste confere). A seção que já
-- existir é trocada; senão, entra no fim. As seções continuam com o selo de PROVISÓRIO (o responsável revisa com o jurídico).
-- Só a Privacidade do site muda: nenhuma outra página, tabela ou permissão.
WITH atual AS (
  SELECT n.pagina_id, n.conteudo, n.provisorios FROM site_versao_no_ar n WHERE n.chave = 'privacidade' AND n.modelo = 'privacidade'
),
secao AS (SELECT '{"titulo": "Avisos no celular", "paragrafos": ["Se você tocar em \"Avisar no celular\" na página que acompanha o seu pedido, guardamos só o que o navegador entrega para mandar o aviso: o endereço do serviço de avisos do próprio navegador (do Google, da Apple, da Mozilla ou da Microsoft) e as chaves do aparelho. Esses dados não trazem o seu nome.", "Usamos esses dados só para avisar sobre aquele pedido: no acompanhamento pela senha, o aviso mostra só a senha (\"Senha 047 pronta\"); no pedido feito pelo aplicativo, o primeiro nome e a etapa. Nunca para propaganda.", "No acompanhamento pela senha, os dados são apagados assim que o aviso sai, quando o pedido termina ou, no máximo, no fim do dia. No pedido feito pelo aplicativo, quando não há mais etapa para avisar, no máximo em 7 dias.", "Para parar antes, toque em \"Parar o aviso\" (ou \"Parar os avisos\") na mesma página, ou bloqueie as notificações do site nas configurações do navegador."]}'::jsonb AS s),
nova AS (
  INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, nota)
  SELECT a.pagina_id,
    (SELECT max(numero) + 1 FROM site_versao WHERE pagina_id = a.pagina_id),
    jsonb_set(a.conteudo, '{secoes}',
      CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(a.conteudo -> 'secoes') x WHERE x ->> 'titulo' = 'Avisos no celular')
        THEN (SELECT jsonb_agg(CASE WHEN x ->> 'titulo' = 'Avisos no celular' THEN (SELECT s FROM secao) ELSE x END ORDER BY o)
              FROM jsonb_array_elements(a.conteudo -> 'secoes') WITH ORDINALITY y (x, o))
        ELSE (a.conteudo -> 'secoes') || jsonb_build_array((SELECT s FROM secao)) END),
    (SELECT array_agg(DISTINCT p) FROM unnest(a.provisorios || ARRAY['secoes']) p),
    'arquivo',
    'Plano da senha, PR 10: a seção Avisos no celular (texto provisório).'
  FROM atual a
  RETURNING id, pagina_id
)
INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem)
SELECT pagina_id, id, 'publicar', clock_timestamp(), 'arquivo' FROM nova;
