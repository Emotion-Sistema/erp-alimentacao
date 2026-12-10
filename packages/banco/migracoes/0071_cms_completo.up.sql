-- 0071: painel do site completo (E25.5; RC-07 §4 e §7; decisão 0054). Só adiciona.
--
-- 1. Quatro páginas novas no painel (os modelos ficam em packages/dominio/src/site-cms-comum.ts):
--    Quem somos (missão, visão, valores e história: PROVISÓRIOS, dependem do dono), Cardápio no site (textos por turno,
--    textos e fotos das categorias, destaques e produtos escondidos só no site), Agenda (S7) e Avisos e campanhas (faixa
--    com data e hora de entrar e de sair). O conteúdo é o que ainda estava em apps/site/app/conteudo.ts, como versão 1 no
--    ar (origem "arquivo"), com o selo de provisório onde era provisório.
-- 2. "Hoje no almoço" (S2) e o cardápio da semana do almoço corporativo (P11): os pratos de cada dia, escolhidos na
--    gestão. Rotina do dia: vale na hora, sem a publicação do painel; cada escolha é uma linha nova (RC-17).
-- 3. A vitrine e a prévia dizem quais seções da página ainda são provisórias.
-- 4. Destaques e escondidos do cardápio pelo id do produto; o site recebe só o endereço de agora.

ALTER TABLE site_pagina DROP CONSTRAINT site_pagina_modelo_check;
ALTER TABLE site_pagina ADD CONSTRAINT site_pagina_modelo_check
  CHECK (modelo IN ('geral', 'inicio', 'visite', 'perguntas', 'privacidade', 'para-empresas', 'servico', 'livre', 'quem-somos', 'cardapio', 'agenda', 'avisos'));

-- 2. Pratos do almoço de cada dia. Os produtos por id (sem FK em vetor: o servidor confere que existem e estão ativos).
CREATE TABLE site_almoco_dia (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  data       date NOT NULL,
  produtos   integer[] NOT NULL CHECK (cardinality(produtos) <= 12 AND array_position(produtos, NULL) IS NULL),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX site_almoco_dia_data ON site_almoco_dia (unidade_id, data, id DESC);
CREATE TRIGGER site_almoco_dia_imutavel BEFORE UPDATE OR DELETE ON site_almoco_dia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_almoco_dia_sem_truncate BEFORE TRUNCATE ON site_almoco_dia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Para o site (papel erp_site): de ontem até 13 dias à frente, a última escolha de cada dia, só produtos que o site
-- mostra (pelo endereço, nunca pelo id), na ordem escolhida. Sem quem escolheu nem quando.
CREATE VIEW vitrine_almoco_dia AS
SELECT to_char(e.data, 'YYYY-MM-DD') AS data, x.ordem::integer AS posicao, p.slug AS produto
FROM site_unidade u
CROSS JOIN LATERAL (
  SELECT DISTINCT ON (a.data) a.data, a.produtos FROM site_almoco_dia a
  WHERE a.unidade_id = u.id
    AND a.data BETWEEN (now() AT TIME ZONE u.fuso_horario)::date - 1 AND (now() AT TIME ZONE u.fuso_horario)::date + 13
  ORDER BY a.data, a.id DESC
) e
CROSS JOIN LATERAL unnest(e.produtos) WITH ORDINALITY x (produto_id, ordem)
JOIN site_produto_publico p ON p.id = x.produto_id;

-- 1. As páginas novas e a versão 1 de cada uma (o espelho legível é packages/dominio/src/site-cms-inicial.ts; um teste
--    confere que dizem o mesmo).
INSERT INTO site_pagina (chave, modelo, endereco, nome, fixa) VALUES
  ('quem-somos', 'quem-somos', '/quem-somos', 'Quem somos', true),
  ('cardapio', 'cardapio', '/cardapio', 'Cardápio no site', true),
  ('agenda', 'agenda', '/agenda', 'Agenda', true),
  ('avisos', 'avisos', NULL, 'Avisos e campanhas', true);

INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem)
SELECT g.id, 1, x.conteudo, x.provisorios, 'arquivo' FROM site_pagina g JOIN (VALUES
  ('quem-somos', '{
  "google": {
    "titulo": "Quem somos",
    "descricao": "Quem somos: a {nome}, com café, almoço e brasa no mesmo balcão em {cidade}. Conheça a casa."
  },
  "abertura": {
    "titulo": "Café, almoço e brasa no mesmo balcão.",
    "texto": "Na {nome}, o café, o almoço e a brasa dividem o mesmo balcão, do começo ao fim do dia."
  },
  "fotos": [
    {
      "foto": {
        "codigo": "ee63ae5f8cd5e6605ca8",
        "alt": "Prato executivo de picanha com arroz e batatas"
      }
    },
    {
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili e canela"
      }
    },
    {
      "foto": {
        "codigo": "b7b73f31459bf64dac6e",
        "alt": "Hambúrguer com bacon e batatas fritas"
      }
    }
  ],
  "historia": {
    "resumo": "A {nome} é uma casa em {cidade} com café, almoço e brasa no mesmo balcão.",
    "marcos": []
  },
  "missao": "Servir comida feita com cuidado, do café ao jantar, e fazer cada pessoa se sentir em casa.",
  "visao": "Ser a casa preferida de Juiz de Fora para comer bem em qualquer hora do dia.",
  "valores": [
    "Respeito a quem atende e a quem é atendido",
    "Ingrediente bom e receita certa",
    "Pontualidade",
    "Transparência"
  ],
  "valoresDaCasa": [
    {
      "titulo": "Feito aqui",
      "texto": "Pão de queijo, blend do hambúrguer e molhos preparados na nossa cozinha."
    },
    {
      "titulo": "Brasa de verdade",
      "texto": "Carne no ponto que você pediu, do executivo ao hambúrguer."
    },
    {
      "titulo": "Cara de casa",
      "texto": "Atendimento de quem lembra o seu pedido."
    }
  ],
  "fotosNoInicio": [
    {
      "foto": {
        "codigo": "55614278e1946d71e91c",
        "alt": "Pão de queijo e café com chantili"
      }
    },
    {
      "foto": {
        "codigo": "ee63ae5f8cd5e6605ca8",
        "alt": "Prato executivo de picanha com arroz e batatas"
      }
    }
  ]
}'::jsonb, ARRAY['google', 'abertura', 'historia', 'missao', 'visao', 'valores', 'valoresDaCasa']::text[]),
  ('cardapio', '{
  "google": {
    "titulo": "Cardápio",
    "descricao": "Cardápio da {nome} em {cidade}: café, almoço, executivos, hambúrgueres na brasa e porções."
  },
  "turnos": {
    "manha": {
      "saudacao": "Bom dia! O café está saindo.",
      "titulo": "Para a manhã",
      "texto": "Pão de queijo saindo do forno e café moído na hora.",
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili e canela"
      },
      "botao": "Ver a cafeteria",
      "categoria": "cafeteria",
      "maisPedidos": "Mais pedidos de manhã",
      "tituloDasCategorias": "Combina com a manhã",
      "prioridade": [
        {
          "categoria": "cafeteria"
        },
        {
          "categoria": "bebidas"
        },
        {
          "categoria": "sobremesas"
        }
      ]
    },
    "almoco": {
      "saudacao": "Boa tarde! O almoço está servido.",
      "titulo": "Hoje no almoço",
      "texto": "Pratos do dia escolhidos pela cozinha, para o horário corrido.",
      "foto": {
        "codigo": "d7f0701512983a2434ad",
        "alt": "Strogonoff com arroz, batata palha e salada"
      },
      "botao": "Ver o almoço de hoje",
      "categoria": "almoco",
      "maisPedidos": "Mais pedidos no almoço",
      "tituloDasCategorias": "Combina com o almoço",
      "prioridade": [
        {
          "categoria": "almoco"
        },
        {
          "categoria": "executivos"
        },
        {
          "categoria": "bebidas"
        }
      ]
    },
    "tarde": {
      "saudacao": "Boa tarde! Hora da pausa.",
      "titulo": "Café da tarde",
      "texto": "Cappuccino, torta e o sorvete da 60 Sabores para dar uma pausa no dia.",
      "foto": {
        "codigo": "386d0a13a3d40e9aa1a2",
        "alt": "Torta de chocolate com sorvete"
      },
      "botao": "Ver a cafeteria",
      "categoria": "cafeteria",
      "maisPedidos": "Mais pedidos à tarde",
      "tituloDasCategorias": "Combina com a tarde",
      "prioridade": [
        {
          "categoria": "cafeteria"
        },
        {
          "categoria": "sobremesas"
        },
        {
          "categoria": "sorvetes"
        }
      ]
    },
    "noite": {
      "saudacao": "Boa noite! A brasa está acesa.",
      "titulo": "Para a noite",
      "texto": "Hambúrguer na brasa, porções para dividir e bebida gelada.",
      "foto": {
        "codigo": "7137275527a6d241014a",
        "alt": "Hambúrguer com cheddar e bacon, com batatas fritas"
      },
      "botao": "Ver os hambúrgueres",
      "categoria": "hamburgueres",
      "maisPedidos": "Mais pedidos à noite",
      "tituloDasCategorias": "Combina com a noite",
      "prioridade": [
        {
          "categoria": "hamburgueres"
        },
        {
          "categoria": "porcoes"
        },
        {
          "categoria": "bar"
        }
      ]
    },
    "fechado": {
      "saudacao": "Estamos descansando.",
      "titulo": "Veja o cardápio com calma",
      "texto": "Agora a casa está fechada. Olhe tudo com calma e venha quando abrirmos.",
      "foto": {
        "codigo": "d4db391e13ba41f54da8",
        "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
      },
      "botao": "Ver os hambúrgueres",
      "categoria": "hamburgueres",
      "maisPedidos": "Os mais pedidos da casa",
      "tituloDasCategorias": "Os favoritos da casa",
      "prioridade": [
        {
          "categoria": "hamburgueres"
        },
        {
          "categoria": "executivos"
        },
        {
          "categoria": "cafeteria"
        }
      ]
    }
  },
  "categorias": [
    {
      "categoria": "almoco",
      "nomeCurto": "Almoço do dia",
      "frase": "Pratos do dia, no horário do almoço.",
      "foto": {
        "codigo": "d7f0701512983a2434ad",
        "alt": "Strogonoff com arroz, batata palha e salada"
      }
    },
    {
      "categoria": "executivos",
      "nomeCurto": "",
      "frase": "Pratos completos, servidos o dia todo.",
      "foto": {
        "codigo": "ee63ae5f8cd5e6605ca8",
        "alt": "Prato executivo de picanha com arroz e batatas"
      }
    },
    {
      "categoria": "hamburgueres",
      "nomeCurto": "Hambúrgueres",
      "frase": "Hambúrguer na brasa, com batata.",
      "foto": {
        "codigo": "7137275527a6d241014a",
        "alt": "Hambúrguer com cheddar e bacon, com batatas fritas"
      }
    },
    {
      "categoria": "porcoes",
      "nomeCurto": "",
      "frase": "Para dividir na mesa.",
      "foto": {
        "codigo": "d1472b1f8e4da64b60dd",
        "alt": "Porção com carnes, linguiça e batatas"
      }
    },
    {
      "categoria": "cafeteria",
      "nomeCurto": "",
      "frase": "Café moído na hora, pão de queijo e salgados.",
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili e canela"
      }
    },
    {
      "categoria": "sobremesas",
      "nomeCurto": "",
      "frase": "Tortas da casa, fatia generosa.",
      "foto": {
        "codigo": "9d52989e1c1daad4e0d4",
        "alt": "Fatia de torta red velvet"
      }
    },
    {
      "categoria": "bebidas",
      "nomeCurto": "",
      "frase": "Sucos, refrigerantes e água.",
      "foto": {
        "codigo": "d4db391e13ba41f54da8",
        "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
      }
    },
    {
      "categoria": "bar",
      "nomeCurto": "Bar +18",
      "frase": "Caipirinhas e drinks. Maiores de 18.",
      "foto": {
        "codigo": "156537d136444f33cb57",
        "alt": "Limonada suíça"
      }
    },
    {
      "categoria": "salgados",
      "nomeCurto": "",
      "frase": "Salgados assados e fritos.",
      "foto": {
        "codigo": "55614278e1946d71e91c",
        "alt": "Pão de queijo e café com chantili"
      }
    }
  ],
  "destaques": [],
  "escondidos": []
}'::jsonb, ARRAY['google', 'turnos', 'categorias']::text[]),
  ('agenda', '{
  "google": {
    "titulo": "Agenda",
    "descricao": "Agenda da {nome} em {cidade}: música, festivais e datas especiais. Veja o que vem por aí na casa."
  },
  "titulo": "Agenda da casa",
  "apoio": "",
  "eventos": []
}'::jsonb, ARRAY['google']::text[]),
  ('avisos', '{
  "avisos": []
}'::jsonb, ARRAY[]::text[])
) AS x (chave, conteudo, provisorios) ON x.chave = g.chave;

INSERT INTO site_versao_foto (versao_id, foto_id)
SELECT DISTINCT v.id, f.id
FROM site_versao v
JOIN site_pagina g ON g.id = v.pagina_id AND g.chave IN ('quem-somos', 'cardapio', 'agenda', 'avisos')
CROSS JOIN LATERAL jsonb_path_query(v.conteudo, 'strict $.**.codigo') c
JOIN site_foto f ON f.codigo = c #>> '{}';

INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem)
SELECT v.pagina_id, v.id, 'publicar', clock_timestamp(), 'arquivo'
FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
WHERE g.chave IN ('quem-somos', 'cardapio', 'agenda', 'avisos');

-- 3. O site mostra a nota "Texto provisório." só na parte que ainda tem o selo (antes: só sabia se a página tinha
--    alguma). A vitrine e a prévia passam a dizer quais seções são provisórias (os nomes das seções do modelo; nada
--    interno). Visão: a coluna nova vai no fim (CREATE OR REPLACE). Função: muda o retorno, então é recriada.
CREATE OR REPLACE VIEW vitrine_site_pagina AS
SELECT chave, modelo, endereco, numero AS versao, conteudo, cardinality(provisorios) > 0 AS tem_provisorio, publicada_em, provisorios
FROM site_versao_no_ar;

DROP FUNCTION site_ler_previa(text);
CREATE FUNCTION site_ler_previa(p_token text)
RETURNS TABLE (chave text, modelo text, endereco text, versao integer, conteudo jsonb, provisorios text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT g.chave, g.modelo, g.endereco, v.numero, v.conteudo, v.provisorios
  FROM public.site_versao v JOIN public.site_pagina g ON g.id = v.pagina_id
  WHERE v.id = public.site_previa_valida(p_token)
$$;
REVOKE ALL ON FUNCTION site_ler_previa(text) FROM PUBLIC;

-- 4. Destaques e escondidos do Cardápio no site guardam o ID do produto (nunca o endereço, que sai do nome e muda
--    quando o nome muda ou quando sai um produto de nome igual). O site não vê ids: a visão devolve o endereço de AGORA
--    de cada produto marcado, só dos produtos que o site mostra. `posicao`: a ordem do destaque (nula: não é destaque).
CREATE VIEW vitrine_site_produto_painel AS
SELECT p.slug AS produto, d.posicao, (e.v IS NOT NULL) AS escondido
FROM site_versao_no_ar n
CROSS JOIN site_produto_publico p
LEFT JOIN LATERAL (
  SELECT min(x.ordem)::integer AS posicao FROM jsonb_array_elements_text(coalesce(n.conteudo -> 'destaques', '[]'::jsonb)) WITH ORDINALITY x (v, ordem)
  WHERE x.v = p.id::text
) d ON true
LEFT JOIN LATERAL (
  SELECT y.v FROM jsonb_array_elements_text(coalesce(n.conteudo -> 'escondidos', '[]'::jsonb)) y (v) WHERE y.v = p.id::text LIMIT 1
) e ON true
WHERE n.chave = 'cardapio' AND n.modelo = 'cardapio' AND (d.posicao IS NOT NULL OR e.v IS NOT NULL);

-- O mesmo para o rascunho da prévia (só com o link válido e só se a página do link é o Cardápio no site).
CREATE FUNCTION site_cardapio_da_previa(p_token text)
RETURNS TABLE (produto text, posicao integer, escondido boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.slug, d.posicao, (e.v IS NOT NULL)
  FROM public.site_versao v
  JOIN public.site_pagina g ON g.id = v.pagina_id AND g.modelo = 'cardapio'
  CROSS JOIN public.site_produto_publico p
  LEFT JOIN LATERAL (
    SELECT min(x.ordem)::integer AS posicao FROM jsonb_array_elements_text(coalesce(v.conteudo -> 'destaques', '[]'::jsonb)) WITH ORDINALITY x (v, ordem)
    WHERE x.v = p.id::text
  ) d ON true
  LEFT JOIN LATERAL (
    SELECT y.v FROM jsonb_array_elements_text(coalesce(v.conteudo -> 'escondidos', '[]'::jsonb)) y (v) WHERE y.v = p.id::text LIMIT 1
  ) e ON true
  WHERE v.id = public.site_previa_valida(p_token) AND (d.posicao IS NOT NULL OR e.v IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION site_cardapio_da_previa(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    GRANT SELECT ON vitrine_almoco_dia TO erp_site;
    GRANT EXECUTE ON FUNCTION site_ler_previa(text) TO erp_site;
    GRANT SELECT ON vitrine_site_produto_painel TO erp_site;
    GRANT EXECUTE ON FUNCTION site_cardapio_da_previa(text) TO erp_site;
  END IF;
END $$;
