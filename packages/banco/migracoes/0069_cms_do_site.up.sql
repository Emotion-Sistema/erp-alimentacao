-- 0069: painel do site, o CMS base (E25.4; RC-07 §4 e §7; decisão 0052). Só adiciona.
--
-- O que muda: os textos e as fotos do site saem do arquivo apps/site/app/conteudo.ts e passam a ser editados pela
-- equipe na gestão (Conteúdo do site), com rascunho, prévia, publicar ou agendar, versões e "voltar para esta versão".
-- Nada se apaga nem se altera (RC-17): cada gravação é uma linha nova com autor e hora; o que está no ar é a última
-- publicação que já entrou e não foi cancelada.
--
-- O site continua só de leitura (papel erp_site): enxerga SÓ o que está publicado e no ar (visões vitrine_site_*),
-- nunca rascunho, versão agendada, autor, nota ou pedido de publicação. A prévia de um rascunho só sai por uma função
-- que exige o link secreto da prévia (válido por 30 minutos; o banco guarda só o resumo sha256 do link).

-- 1. Páginas. As fixas (o desenho fica no código do site) nascem aqui; as livres são criadas pela equipe.
--    Nome, modelo e endereço não mudam depois de criados (o endereço compartilhado não quebra).
CREATE TABLE site_pagina (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chave      text NOT NULL UNIQUE CHECK (chave ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(chave) <= 70),
  modelo     text NOT NULL CHECK (modelo IN ('geral', 'inicio', 'visite', 'perguntas', 'privacidade', 'para-empresas', 'servico', 'livre')),
  endereco   text UNIQUE CHECK (endereco ~ '^/([a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*)?$' AND length(endereco) <= 80),
  nome       text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  fixa       boolean NOT NULL,
  criada_por integer REFERENCES usuario (id),
  criada_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Fixa: nasce na migração, sem autor, e nunca é livre. Livre: criada por alguém, sempre com endereço.
  CONSTRAINT site_pagina_fixa CHECK (fixa = (criada_por IS NULL) AND fixa = (modelo <> 'livre') AND (fixa OR endereco IS NOT NULL))
);

-- 2. Biblioteca de fotos. A foto enviada é refeita pelo servidor (JPEG, PNG ou WebP conferidos pelos bytes, reduzida,
--    WebP novo sem EXIF nem GPS: o mesmo caminho da foto do produto, decisão 0022) e guardada AQUI, no banco (entra no
--    backup, E22). As fotos que vieram com o site (apps/site/public/fotos) entram com o nome do arquivo e sem conteúdo.
--    Código = 20 primeiras letras do sha256 do arquivo: a mesma foto enviada duas vezes é a mesma linha.
CREATE TABLE site_foto (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  codigo      text NOT NULL UNIQUE CHECK (codigo ~ '^[0-9a-f]{20}$'),
  sha256      text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  conteudo    bytea CHECK (octet_length(conteudo) BETWEEN 1 AND 1048576),
  arquivo     text CHECK (arquivo ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(arquivo) <= 60),
  largura     integer NOT NULL CHECK (largura BETWEEN 1 AND 4000),
  altura      integer NOT NULL CHECK (altura BETWEEN 1 AND 4000),
  descricao   text NOT NULL CHECK (length(descricao) BETWEEN 3 AND 160),
  origem      text NOT NULL CHECK (origem IN ('pessoa', 'arquivo')),
  enviada_por integer REFERENCES usuario (id),
  enviada_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT site_foto_codigo CHECK (left(sha256, 20) = codigo),
  -- Enviada por alguém: conteúdo no banco. Veio com o site: só o nome do arquivo.
  CONSTRAINT site_foto_origem CHECK (
    (origem = 'pessoa' AND enviada_por IS NOT NULL AND conteudo IS NOT NULL AND arquivo IS NULL)
    OR (origem = 'arquivo' AND enviada_por IS NULL AND conteudo IS NULL AND arquivo IS NOT NULL))
);

-- 3. Versões. Cada gravação de rascunho é uma versão nova, inteira, com número seguido por página (1, 2, 3...).
--    "Voltar para esta versão" grava uma versão nova igual à antiga (restaurada_de). `provisorios`: as seções que
--    ainda são texto de exemplo, a confirmar com o responsável.
CREATE TABLE site_versao (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pagina_id     integer NOT NULL REFERENCES site_pagina (id),
  numero        integer NOT NULL CHECK (numero >= 1),
  conteudo      jsonb NOT NULL CHECK (jsonb_typeof(conteudo) = 'object' AND octet_length(conteudo::text) <= 250000),
  provisorios   text[] NOT NULL DEFAULT '{}' CHECK (cardinality(provisorios) <= 40 AND array_position(provisorios, NULL) IS NULL),
  origem        text NOT NULL CHECK (origem IN ('pessoa', 'arquivo')),
  feita_por     integer REFERENCES usuario (id),
  feita_em      timestamptz NOT NULL DEFAULT clock_timestamp(),
  restaurada_de integer CHECK (restaurada_de >= 1 AND restaurada_de < numero),
  nota          text CHECK (length(nota) BETWEEN 1 AND 300),
  CONSTRAINT site_versao_autor CHECK ((origem = 'pessoa') = (feita_por IS NOT NULL)),
  CONSTRAINT site_versao_numero UNIQUE (pagina_id, numero),
  CONSTRAINT site_versao_da_pagina UNIQUE (id, pagina_id)
);

-- As fotos que cada versão usa (o servidor tira do conteúdo na gravação): o site só recebe foto de versão no ar.
CREATE TABLE site_versao_foto (
  versao_id integer NOT NULL REFERENCES site_versao (id),
  foto_id   integer NOT NULL REFERENCES site_foto (id),
  PRIMARY KEY (versao_id, foto_id)
);
CREATE INDEX site_versao_foto_foto ON site_versao_foto (foto_id);

-- 4. Publicações. "publicar" põe uma versão no ar; "tirar" tira uma página livre do ar (a página e as versões ficam).
--    `entra_em` no futuro = agendada (entra sozinha na hora, sem nenhum processo: a vitrine compara com o relógio).
CREATE TABLE site_publicacao (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pagina_id integer NOT NULL REFERENCES site_pagina (id),
  versao_id integer,
  acao      text NOT NULL CHECK (acao IN ('publicar', 'tirar')),
  entra_em  timestamptz NOT NULL,
  origem    text NOT NULL CHECK (origem IN ('pessoa', 'arquivo')),
  feita_por integer REFERENCES usuario (id),
  feita_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT site_publicacao_versao FOREIGN KEY (versao_id, pagina_id) REFERENCES site_versao (id, pagina_id),
  CONSTRAINT site_publicacao_acao CHECK ((acao = 'publicar') = (versao_id IS NOT NULL)),
  CONSTRAINT site_publicacao_autor CHECK ((origem = 'pessoa') = (feita_por IS NOT NULL))
);
CREATE INDEX site_publicacao_pagina ON site_publicacao (pagina_id, entra_em DESC, id DESC);

-- Agendamento cancelado antes de entrar (linha nova; a publicação fica no histórico).
CREATE TABLE site_publicacao_cancelada (
  publicacao_id integer PRIMARY KEY REFERENCES site_publicacao (id),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 5. Quem edita pede, quem publica aprova (RC-07 §4.2): o pedido avisa no sino quem tem site.publicar.
--    O pedido fecha sozinho quando a versão (ou uma mais nova) é publicada; ou é devolvido com o motivo.
CREATE TABLE site_pedido_publicacao (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  versao_id  integer NOT NULL REFERENCES site_versao (id),
  pedido_por integer NOT NULL REFERENCES usuario (id),
  pedido_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  nota       text CHECK (length(nota) BETWEEN 1 AND 300)
);
CREATE INDEX site_pedido_publicacao_versao ON site_pedido_publicacao (versao_id);
CREATE TABLE site_pedido_devolvido (
  pedido_id integer PRIMARY KEY REFERENCES site_pedido_publicacao (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  motivo    text NOT NULL CHECK (length(motivo) BETWEEN 3 AND 300)
);

-- 6. Prévia: link secreto de 30 minutos para ver um rascunho como ele fica no site (celular e computador).
--    O banco guarda só o resumo (sha256) do link; quem tem o banco não abre a prévia.
CREATE TABLE site_previa (
  token_sha256 text PRIMARY KEY CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  versao_id    integer NOT NULL REFERENCES site_versao (id),
  criada_por   integer NOT NULL REFERENCES usuario (id),
  criada_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  expira_em    timestamptz NOT NULL,
  CONSTRAINT site_previa_validade CHECK (expira_em > criada_em AND expira_em <= criada_em + interval '1 hour')
);

-- Tudo acima é só de acréscimo (RC-17).
CREATE TRIGGER site_pagina_imutavel BEFORE UPDATE OR DELETE ON site_pagina FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_foto_imutavel BEFORE UPDATE OR DELETE ON site_foto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_versao_imutavel BEFORE UPDATE OR DELETE ON site_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_versao_foto_imutavel BEFORE UPDATE OR DELETE ON site_versao_foto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_publicacao_imutavel BEFORE UPDATE OR DELETE ON site_publicacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_publicacao_cancelada_imutavel BEFORE UPDATE OR DELETE ON site_publicacao_cancelada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_pedido_publicacao_imutavel BEFORE UPDATE OR DELETE ON site_pedido_publicacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_pedido_devolvido_imutavel BEFORE UPDATE OR DELETE ON site_pedido_devolvido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_previa_imutavel BEFORE UPDATE OR DELETE ON site_previa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_pagina_sem_truncate BEFORE TRUNCATE ON site_pagina FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_foto_sem_truncate BEFORE TRUNCATE ON site_foto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_versao_sem_truncate BEFORE TRUNCATE ON site_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_publicacao_sem_truncate BEFORE TRUNCATE ON site_publicacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_versao_foto_sem_truncate BEFORE TRUNCATE ON site_versao_foto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_publicacao_cancelada_sem_truncate BEFORE TRUNCATE ON site_publicacao_cancelada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_pedido_publicacao_sem_truncate BEFORE TRUNCATE ON site_pedido_publicacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_pedido_devolvido_sem_truncate BEFORE TRUNCATE ON site_pedido_devolvido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER site_previa_sem_truncate BEFORE TRUNCATE ON site_previa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Regras que o banco confere de novo (a gestão já confere antes):
-- a) só página livre sai do ar (as fixas são o desenho do site); b) agendamento só até 180 dias;
-- c) só se cancela o que ainda não entrou no ar.
CREATE FUNCTION site_conferir_publicacao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.acao = 'tirar' AND (SELECT fixa FROM public.site_pagina WHERE id = NEW.pagina_id) THEN
    RAISE EXCEPTION 'página fixa do site não sai do ar' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.entra_em > now() + interval '180 days' THEN
    RAISE EXCEPTION 'agendamento passa de 180 dias' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER site_publicacao_conferir BEFORE INSERT ON site_publicacao FOR EACH ROW EXECUTE FUNCTION site_conferir_publicacao();

CREATE FUNCTION site_conferir_cancelamento() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (SELECT entra_em FROM public.site_publicacao WHERE id = NEW.publicacao_id) <= now() THEN
    RAISE EXCEPTION 'a publicação já entrou no ar: não dá para cancelar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER site_publicacao_cancelada_conferir BEFORE INSERT ON site_publicacao_cancelada FOR EACH ROW EXECUTE FUNCTION site_conferir_cancelamento();
REVOKE ALL ON FUNCTION site_conferir_publicacao(), site_conferir_cancelamento() FROM PUBLIC;

-- 7. O que está no ar (internas, com id; NÃO liberadas ao site).
-- A publicação que vale agora em cada página: a última que já entrou (pela hora de entrar e, empatando, a mais nova)
-- e não foi cancelada.
CREATE VIEW site_publicacao_vigente AS
SELECT DISTINCT ON (p.pagina_id) p.pagina_id, p.id AS publicacao_id, p.versao_id, p.acao, p.entra_em
FROM site_publicacao p
WHERE p.entra_em <= now() AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)
ORDER BY p.pagina_id, p.entra_em DESC, p.id DESC;

CREATE VIEW site_versao_no_ar AS
SELECT g.id AS pagina_id, g.chave, g.modelo, g.endereco, v.id AS versao_id, v.numero, v.conteudo, v.provisorios, w.entra_em AS publicada_em
FROM site_publicacao_vigente w
JOIN site_versao v ON v.id = w.versao_id
JOIN site_pagina g ON g.id = w.pagina_id
WHERE w.acao = 'publicar';

-- 8. Visões públicas (liberadas ao papel erp_site): só o que está no ar. Sem autor, nota, id ou rascunho.
CREATE VIEW vitrine_site_pagina AS
SELECT chave, modelo, endereco, numero AS versao, conteudo, cardinality(provisorios) > 0 AS tem_provisorio, publicada_em
FROM site_versao_no_ar;

-- Só as fotos usadas por uma versão no ar. Foto que veio com o site: o nome do arquivo (o site serve de public/fotos).
CREATE VIEW vitrine_site_foto AS
SELECT f.codigo, f.arquivo, f.largura, f.altura, f.conteudo
FROM site_foto f
WHERE EXISTS (SELECT 1 FROM site_versao_no_ar n JOIN site_versao_foto vf ON vf.versao_id = n.versao_id WHERE vf.foto_id = f.id);

-- 9. Prévia (SECURITY DEFINER: o site não lê rascunho; a função devolve só a versão do link, se o link vale).
--    O link tem 43 letras (32 bytes em base64url); outro formato nem é procurado.
CREATE FUNCTION site_previa_valida(p_token text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.versao_id FROM public.site_previa p
  WHERE p_token ~ '^[A-Za-z0-9_-]{43}$'
    AND p.token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    AND p.expira_em > now()
$$;

CREATE FUNCTION site_ler_previa(p_token text)
RETURNS TABLE (chave text, modelo text, endereco text, versao integer, conteudo jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT g.chave, g.modelo, g.endereco, v.numero, v.conteudo
  FROM public.site_versao v JOIN public.site_pagina g ON g.id = v.pagina_id
  WHERE v.id = public.site_previa_valida(p_token)
$$;

-- As fotos da versão da prévia (sem o conteúdo) e o conteúdo de uma delas.
CREATE FUNCTION site_fotos_da_previa(p_token text)
RETURNS TABLE (codigo text, arquivo text, largura integer, altura integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f.codigo, f.arquivo, f.largura, f.altura
  FROM public.site_versao_foto vf JOIN public.site_foto f ON f.id = vf.foto_id
  WHERE vf.versao_id = public.site_previa_valida(p_token)
$$;

CREATE FUNCTION site_foto_da_previa(p_token text, p_codigo text) RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f.conteudo
  FROM public.site_versao_foto vf JOIN public.site_foto f ON f.id = vf.foto_id
  WHERE vf.versao_id = public.site_previa_valida(p_token) AND f.codigo = p_codigo
$$;
REVOKE ALL ON FUNCTION site_previa_valida(text), site_ler_previa(text), site_fotos_da_previa(text), site_foto_da_previa(text, text) FROM PUBLIC;

-- 10. O conteúdo inicial: o que estava em apps/site/app/conteudo.ts (packages/dominio/src/site-cms-inicial.ts; um teste
--     confere que os dois dizem o mesmo), como versão 1 de cada página fixa, já no ar, sem autor (origem "arquivo").
--     O que era provisório continua marcado provisório.
INSERT INTO site_pagina (chave, modelo, endereco, nome, fixa) VALUES
  ('geral', 'geral', NULL, 'Dados da casa, menu e rodapé', true),
  ('inicio', 'inicio', '/', 'Início', true),
  ('para-empresas', 'para-empresas', '/para-empresas', 'Para empresas', true),
  ('coffee-break', 'servico', '/para-empresas/coffee-break', 'Coffee break', true),
  ('almoco-corporativo', 'servico', '/para-empresas/almoco-corporativo', 'Almoço corporativo', true),
  ('eventos', 'servico', '/para-empresas/eventos', 'Eventos no espaço', true),
  ('visite', 'visite', '/visite', 'Visite', true),
  ('perguntas', 'perguntas', '/perguntas', 'Perguntas', true),
  ('privacidade', 'privacidade', '/privacidade', 'Política de privacidade', true);

INSERT INTO site_foto (codigo, sha256, arquivo, largura, altura, descricao, origem) VALUES
  ('55614278e1946d71e91c', '55614278e1946d71e91c7feebb0435e86992a80da1c0d695b3555c8acfe9d3d5', 'cafe-2', 640, 800, 'Pão de queijo e café com chantili', 'arquivo'),
  ('79ab031757a77d1b45d8', '79ab031757a77d1b45d8f7b9ff52715156434169ab7c69744543f6bc508f97c9', 'cafe-3', 640, 800, 'Bebida de café com chantili na mesa', 'arquivo'),
  ('7cbf344142a02495eca6', '7cbf344142a02495eca6edcc61f0b577c992c27fb81e91bdf33335775f13c1fa', 'cappuccino', 640, 800, 'Cappuccino com chantili e canela', 'arquivo'),
  ('7137275527a6d241014a', '7137275527a6d241014acf1d6789b296fed59f8516040774a0a10a2f9abdb292', 'cheddar-emotion-bacon', 640, 800, 'Hambúrguer com cheddar e bacon, com batatas fritas', 'arquivo'),
  ('0a2871f88e3e21bbc588', '0a2871f88e3e21bbc588e628d4e13d0a43cadd35198474eb39a3d7973580d503', 'evento-3', 640, 1138, 'Hambúrguer com batatas servido no balcão', 'arquivo'),
  ('ae11ef293beb0d0f5ccf', 'ae11ef293beb0d0f5ccf350f0aa406c9bd98f4f3ae48f06ef3925f4a7ad78fe0', 'gelato-cassis', 640, 800, 'Copo de gelato da 60 Sabores na mesa', 'arquivo'),
  ('156537d136444f33cb57', '156537d136444f33cb57d0f5f4a32a45bfed137dd1acc315b4d2da55d08e8cfb', 'limonada-suica', 640, 800, 'Limonada suíça', 'arquivo'),
  ('b7b73f31459bf64dac6e', 'b7b73f31459bf64dac6e1e79d4fb391da88bc63cd4959793a751f7b45295a4ac', 'mr-catra', 640, 800, 'Hambúrguer com bacon e batatas fritas', 'arquivo'),
  ('ee63ae5f8cd5e6605ca8', 'ee63ae5f8cd5e6605ca8e0e39d4b715e33200abfd9137bc0abdfc752c965d4f3', 'picanha-executivo', 640, 800, 'Prato executivo de picanha com arroz e batatas', 'arquivo'),
  ('d7f0701512983a2434ad', 'd7f0701512983a2434ad3a846019d3d6469a795c1c30830dc8240ebbacd1dab3', 'strogonoff', 640, 800, 'Strogonoff com arroz, batata palha e salada', 'arquivo'),
  ('d4db391e13ba41f54da8', 'd4db391e13ba41f54da890d89a95cecc1080cf08f8770958ddf3a87d75599c9d', 'suco-4', 640, 800, 'Suco de laranja na mesa, com o salão e a marca ao fundo', 'arquivo'),
  ('386d0a13a3d40e9aa1a2', '386d0a13a3d40e9aa1a269b86be255fbc908fc2972a88c900df866446a53f9a9', 'torta-chocolate-sorvete', 640, 800, 'Torta de chocolate com sorvete', 'arquivo'),
  ('9d52989e1c1daad4e0d4', '9d52989e1c1daad4e0d4a7b7bf7dd803e033ec5402a1f0f1bd9014d28baa1259', 'torta-red-velvet', 640, 800, 'Fatia de torta red velvet', 'arquivo'),
  ('d1472b1f8e4da64b60dd', 'd1472b1f8e4da64b60dd31db848c4aeb92984e5d9cbad59205a41d1069110ab6', 'trio-mineiro', 640, 800, 'Porção com carnes, linguiça e batatas', 'arquivo');

INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem)
SELECT g.id, 1, x.conteudo, x.provisorios, 'arquivo' FROM site_pagina g JOIN (VALUES
  ('geral', '{
  "nome": "E-MOTION",
  "frase": "Coffee, Grill, Express. Café, almoço e hambúrguer na brasa em Juiz de Fora (MG).",
  "sorvetes": "Sorvetes 60 Sabores na loja.",
  "endereco": {
    "rua": "Av. Rui Barbosa, 1426",
    "bairro": "Santa Terezinha",
    "cep": "36046-000",
    "cidade": "Juiz de Fora",
    "estado": "MG"
  },
  "whatsapp": {
    "texto": "(32) 98511-6507",
    "numero": "5532985116507"
  },
  "email": "emotionjf@gmail.com",
  "instagram": "emotionjf",
  "ano": "2026",
  "menu": [
    {
      "texto": "Cardápio",
      "link": "/cardapio"
    },
    {
      "texto": "Para empresas",
      "link": "/para-empresas"
    },
    {
      "texto": "Quem somos",
      "link": "/quem-somos"
    },
    {
      "texto": "Visite",
      "link": "/visite"
    },
    {
      "texto": "Perguntas",
      "link": "/perguntas"
    }
  ],
  "google": {
    "titulo": "{nome}: café, almoço e brasa em {cidade}",
    "descricao": "Cafeteria, almoço e hambúrguer na brasa em {cidade} ({estado})."
  }
}'::jsonb, ARRAY['nome', 'frase', 'sorvetes', 'google']::text[]),
  ('inicio', '{
  "google": {
    "titulo": "{nome}: café, almoço e hambúrguer na brasa em {cidade}",
    "descricao": "Cafeteria, almoço executivo e hambúrguer na brasa no {bairro}, em {cidade} ({estado}). Veja o cardápio, os horários e como chegar."
  },
  "abertura": {
    "titulo": "Café, almoço e brasa. Uma casa para o dia inteiro.",
    "texto": "A E-MOTION junta no mesmo balcão o café passado na hora, o almoço caprichado e o hambúrguer na brasa. Gente daqui, cozinhando todo dia para você."
  },
  "fotosDaAbertura": [
    {
      "foto": {
        "codigo": "d4db391e13ba41f54da8",
        "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
      },
      "legenda": "O salão ao fundo"
    },
    {
      "foto": {
        "codigo": "79ab031757a77d1b45d8",
        "alt": "Bebida de café com chantili na mesa"
      },
      "legenda": "O balcão do café"
    },
    {
      "foto": {
        "codigo": "0a2871f88e3e21bbc588",
        "alt": "Hambúrguer com batatas servido no balcão"
      },
      "legenda": "Da brasa para a mesa"
    }
  ],
  "momentos": [
    {
      "titulo": "Manhã e tarde",
      "horario": "Desde a abertura",
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili e canela"
      },
      "texto": "Café moído na hora, pão de queijo saindo do forno, salgados, tortas e o sorvete da 60 Sabores.",
      "link": "Ver a cafeteria"
    },
    {
      "titulo": "Almoço",
      "horario": "11h às 15h",
      "foto": {
        "codigo": "d7f0701512983a2434ad",
        "alt": "Strogonoff com arroz, batata palha e salada"
      },
      "texto": "Pratos do dia escolhidos pela cozinha e executivos completos, prontos para o horário corrido.",
      "link": "Ver os executivos"
    },
    {
      "titulo": "Noite",
      "horario": "A partir das 18h",
      "foto": {
        "codigo": "7137275527a6d241014a",
        "alt": "Hambúrguer com cheddar e bacon, com batatas fritas"
      },
      "texto": "Hambúrguer na brasa com blend feito aqui, porções para dividir e drinks gelados.",
      "link": "Ver os hambúrgueres"
    }
  ],
  "paraEmpresas": {
    "texto": "Coffee break, almoço da equipe e noites de hambúrguer aqui no espaço. Conte o que precisa e a gente monta a proposta."
  },
  "sessentaSabores": {
    "texto": "Aqui dentro da E-MOTION: buffet de sorvete por quilo, com até 60 sabores e coberturas. Monte o seu no balcão da 60 Sabores. Também vai na nossa torta de chocolate.",
    "fotos": [
      {
        "foto": {
          "codigo": "ae11ef293beb0d0f5ccf",
          "alt": "Copo de gelato da 60 Sabores na mesa"
        },
        "legenda": "Gelato 60 Sabores"
      },
      {
        "foto": {
          "codigo": "386d0a13a3d40e9aa1a2",
          "alt": "Torta de chocolate com sorvete"
        },
        "legenda": "Torta com sorvete"
      }
    ]
  },
  "instagram": [
    {
      "foto": {
        "codigo": "7137275527a6d241014a",
        "alt": "Hambúrguer com cheddar e bacon"
      }
    },
    {
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili"
      }
    },
    {
      "foto": {
        "codigo": "d7f0701512983a2434ad",
        "alt": "Strogonoff com arroz e batata palha"
      }
    },
    {
      "foto": {
        "codigo": "9d52989e1c1daad4e0d4",
        "alt": "Fatia de torta red velvet com sorvete"
      }
    },
    {
      "foto": {
        "codigo": "d1472b1f8e4da64b60dd",
        "alt": "Porção com carnes, linguiça e batatas"
      }
    },
    {
      "foto": {
        "codigo": "156537d136444f33cb57",
        "alt": "Limonada suíça"
      }
    }
  ],
  "visitar": [
    {
      "foto": {
        "codigo": "d4db391e13ba41f54da8",
        "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
      },
      "legenda": "O salão ao fundo"
    },
    {
      "foto": {
        "codigo": "79ab031757a77d1b45d8",
        "alt": "Bebida de café com chantili na mesa"
      },
      "legenda": "O balcão do café"
    },
    {
      "foto": {
        "codigo": "ae11ef293beb0d0f5ccf",
        "alt": "Copo de gelato da 60 Sabores na mesa"
      },
      "legenda": "Sorvetes 60 Sabores"
    }
  ]
}'::jsonb, ARRAY['google', 'abertura', 'momentos', 'paraEmpresas', 'sessentaSabores']::text[]),
  ('para-empresas', '{
  "google": {
    "titulo": "Para empresas",
    "descricao": "Coffee break, almoço corporativo e noites de hambúrguer para empresas em {cidade}, com a {nome}. Peça um orçamento e receba a proposta no mesmo dia."
  },
  "abertura": {
    "titulo": "Coffee break, almoço e noites de hambúrguer para a sua empresa.",
    "texto": "Da reunião das 8h ao almoço da equipe e à confraternização à noite. Você conta o que precisa e recebe a proposta no mesmo dia."
  },
  "fotosDaAbertura": [
    {
      "foto": {
        "codigo": "7cbf344142a02495eca6",
        "alt": "Cappuccino com chantili e canela"
      }
    },
    {
      "foto": {
        "codigo": "ee63ae5f8cd5e6605ca8",
        "alt": "Prato executivo de picanha com arroz e batatas"
      }
    },
    {
      "foto": {
        "codigo": "7137275527a6d241014a",
        "alt": "Hambúrguer com cheddar e bacon, com batatas fritas"
      }
    }
  ],
  "servicos": [
    {
      "titulo": "Coffee break",
      "texto": "Para reuniões, treinamentos e eventos, na sua empresa."
    },
    {
      "titulo": "Almoço corporativo",
      "texto": "Refeições para a equipe, entregues no horário combinado."
    },
    {
      "titulo": "Noites de hambúrguer",
      "texto": "Happy hour e confraternizações à noite, aqui no espaço."
    }
  ],
  "nota": "Pacotes, prazos e condições provisórios, a confirmar com a cozinha. Dá para montar do seu jeito no pedido de orçamento.",
  "selo": "Pergunte pelas opções vegetarianas, sem glúten e sem lactose",
  "coffee": {
    "aba": "Coffee break",
    "fotos": [
      {
        "foto": {
          "codigo": "55614278e1946d71e91c",
          "alt": "Pão de queijo e café com chantili"
        },
        "legenda": "Café e pão de queijo"
      },
      {
        "foto": {
          "codigo": "7cbf344142a02495eca6",
          "alt": "Cappuccino com chantili e canela"
        },
        "legenda": "Cappuccino"
      },
      {
        "foto": {
          "codigo": "9d52989e1c1daad4e0d4",
          "alt": "Fatia de torta red velvet"
        },
        "legenda": "Tortas da casa"
      }
    ],
    "onde": "Na sua empresa ou aqui no espaço, de manhã ou à tarde.",
    "quem": "A partir de 10 pessoas",
    "pacotes": [
      {
        "nome": "Essencial",
        "para": "Para reuniões rápidas",
        "itens": [
          "Café e chá",
          "Suco natural",
          "Pão de queijo",
          "Bolo do dia"
        ],
        "destaque": false
      },
      {
        "nome": "Completo",
        "para": "Para treinamentos e reuniões longas",
        "itens": [
          "Tudo do Essencial",
          "Salgados assados",
          "Mini sanduíches",
          "Frutas da estação"
        ],
        "destaque": true
      },
      {
        "nome": "Especial",
        "para": "Para eventos e treinamentos",
        "itens": [
          "Tudo do Completo",
          "Cappuccino e mocha",
          "Doces finos",
          "Montagem com toalha e louça"
        ],
        "destaque": false
      }
    ]
  },
  "almoco": {
    "aba": "Almoço",
    "fotos": [
      {
        "foto": {
          "codigo": "ee63ae5f8cd5e6605ca8",
          "alt": "Prato executivo de picanha com arroz e batatas"
        },
        "legenda": "Executivos na brasa"
      },
      {
        "foto": {
          "codigo": "d7f0701512983a2434ad",
          "alt": "Strogonoff com arroz, batata palha e salada"
        },
        "legenda": "Pratos da casa"
      },
      {
        "foto": {
          "codigo": "d4db391e13ba41f54da8",
          "alt": "Suco de laranja na mesa"
        },
        "legenda": "Suco natural"
      }
    ],
    "onde": "Entregue na sua empresa no horário marcado, ou servido aqui no salão.",
    "quem": "A partir de 10 pessoas",
    "pacotes": [
      {
        "nome": "Executivo",
        "para": "Para o dia a dia da equipe",
        "itens": [
          "Prato executivo do dia",
          "Arroz, feijão e salada",
          "Suco natural",
          "Entrega em embalagem individual"
        ],
        "destaque": false
      },
      {
        "nome": "Buffet da equipe",
        "para": "Para reuniões e treinamentos",
        "itens": [
          "Duas carnes à escolha",
          "Arroz, feijão e guarnições",
          "Salada e suco natural",
          "Sobremesa do dia"
        ],
        "destaque": true
      },
      {
        "nome": "Almoço especial",
        "para": "Para receber clientes e parceiros",
        "itens": [
          "Entrada da casa",
          "Prato principal à escolha",
          "Sobremesa da casa",
          "Servido no salão, com mesa posta"
        ],
        "destaque": false
      }
    ]
  },
  "noite": {
    "aba": "Noite de hambúrguer",
    "fotos": [
      {
        "foto": {
          "codigo": "7137275527a6d241014a",
          "alt": "Hambúrguer com cheddar e bacon, com batatas fritas"
        },
        "legenda": "Hambúrguer na brasa"
      },
      {
        "foto": {
          "codigo": "d1472b1f8e4da64b60dd",
          "alt": "Porção com carnes, linguiça e batatas"
        },
        "legenda": "Porções para dividir"
      },
      {
        "foto": {
          "codigo": "156537d136444f33cb57",
          "alt": "Limonada suíça"
        },
        "legenda": "Bebidas geladas"
      }
    ],
    "onde": "Confraternização, happy hour ou aniversário da equipe, aqui no espaço, à noite.",
    "quem": "De 15 a {lugares} pessoas · no nosso salão",
    "pacotes": [
      {
        "nome": "Happy hour",
        "para": "Para fechar a semana com a equipe",
        "itens": [
          "Porções para dividir",
          "Mini hambúrgueres na brasa",
          "Refrigerante e suco",
          "Mesas reservadas"
        ],
        "destaque": false
      },
      {
        "nome": "Noite Burger",
        "para": "Para confraternizações",
        "itens": [
          "Hambúrguer na brasa à escolha",
          "Batata e porções na mesa",
          "Refrigerante e suco à vontade",
          "Sobremesa"
        ],
        "destaque": true
      },
      {
        "nome": "Festa completa",
        "para": "Para fim de ano e aniversários",
        "itens": [
          "Tudo da Noite Burger",
          "Bar com caipirinhas (+18)",
          "Salão reservado (até {lugares} lugares)",
          "Música ambiente e decoração simples"
        ],
        "destaque": false
      }
    ]
  },
  "caixaIndividual": {
    "titulo": "Também em caixa individual",
    "texto": "Lanche fechado para cada pessoa: bom para reunião pequena, sala sem mesa ou equipe em turnos.",
    "foto": {
      "codigo": "79ab031757a77d1b45d8",
      "alt": "Bebida de café com chantili"
    }
  },
  "bomSaber": [
    {
      "titulo": "Prazos",
      "itens": [
        "Coffee break e almoço: peça com {prazo_coffee_break} dias de antecedência",
        "Noite no salão: {prazo_noite} dias",
        "Resposta no mesmo dia útil",
        "Proposta vale 5 dias"
      ]
    },
    {
      "titulo": "Para o financeiro",
      "itens": [
        "Nota fiscal no CNPJ da empresa",
        "Pix ou boleto",
        "Faturado para clientes de plano recorrente",
        "Proposta em PDF para aprovação interna"
      ]
    },
    {
      "titulo": "O que está incluso",
      "itens": [
        "Montagem e recolhimento no horário",
        "Louça ou descartável, você escolhe",
        "Reposição durante o evento",
        "Equipe da casa nas noites no salão"
      ]
    },
    {
      "titulo": "Restrições alimentares",
      "itens": [
        "Vegetariano",
        "Sem glúten",
        "Sem lactose",
        "Avise as alergias: a cozinha separa o preparo"
      ]
    }
  ],
  "recorrente": {
    "sobre": "Para todo dia",
    "titulo": "Café da manhã e almoço recorrentes",
    "texto": "Para empresas que recebem a equipe todo dia ou toda semana. Você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ.",
    "itens": [
      "Semanal ou mensal, sem fidelidade",
      "Condição especial a partir de 20 pessoas",
      "Troque o cardápio ou pause quando precisar"
    ],
    "foto": {
      "codigo": "55614278e1946d71e91c",
      "alt": "Pão de queijo e café com chantili"
    }
  },
  "salao": {
    "sobre": "Eventos à noite",
    "titulo": "O salão para o seu evento",
    "fotos": [
      {
        "foto": {
          "codigo": "d4db391e13ba41f54da8",
          "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
        },
        "legenda": "O salão ao fundo"
      },
      {
        "foto": {
          "codigo": "79ab031757a77d1b45d8",
          "alt": "Bebida de café com chantili na mesa"
        },
        "legenda": "O balcão do café"
      }
    ],
    "fatos": [
      {
        "destaque": "Até {lugares}",
        "texto": "pessoas sentadas (pelo mapa das mesas)"
      },
      {
        "destaque": "Exclusivo",
        "texto": "salão só para o seu grupo, à noite"
      },
      {
        "destaque": "Sem taxa",
        "texto": "de espaço com pacote de noite"
      }
    ]
  },
  "comoFunciona": [
    {
      "titulo": "Você pede",
      "texto": "Preenche o formulário abaixo em 2 minutos."
    },
    {
      "titulo": "Proposta no mesmo dia",
      "texto": "Em PDF, com itens, valores e validade."
    },
    {
      "titulo": "Confirmação",
      "texto": "Ajustamos o que precisar e fechamos a data."
    },
    {
      "titulo": "No dia",
      "texto": "Entregamos e montamos no horário, ou recebemos aqui."
    }
  ]
}'::jsonb, ARRAY['google', 'abertura', 'servicos', 'nota', 'selo', 'coffee', 'almoco', 'noite', 'caixaIndividual', 'bomSaber', 'recorrente', 'salao', 'comoFunciona']::text[]),
  ('coffee-break', '{
  "google": {
    "titulo": "Coffee break em {cidade} para empresas",
    "descricao": "Coffee break em {cidade} para reuniões, treinamentos e eventos: café passado na hora, pão de queijo, salgados e doces, na sua empresa ou no nosso espaço."
  },
  "titulo": "Coffee break em {cidade}",
  "abertura": "Café passado na hora, pão de queijo saindo do forno, salgados e doces da casa para a reunião, o treinamento ou o evento da sua empresa. Montamos na sua empresa ou recebemos aqui.",
  "topicos": [
    {
      "titulo": "Formatos",
      "itens": [
        "Café da manhã de reunião",
        "Intervalo de treinamento",
        "Café da tarde",
        "Caixa individual para cada pessoa"
      ]
    },
    {
      "titulo": "Onde",
      "itens": [
        "Montagem na sua empresa, no horário combinado",
        "Ou aqui no nosso espaço"
      ]
    }
  ],
  "perguntas": [
    {
      "pergunta": "Qual o mínimo de pessoas?",
      "resposta": "Os pacotes de coffee break são a partir de 10 pessoas. Para menos, peça a caixa individual."
    },
    {
      "pergunta": "Com quanto tempo de antecedência peço?",
      "resposta": "Peça com {prazo_coffee_break} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender."
    },
    {
      "pergunta": "Vocês montam e recolhem?",
      "resposta": "Sim. Montamos no horário combinado, repomos durante o evento e recolhemos no fim."
    },
    {
      "pergunta": "Qual o valor?",
      "resposta": "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido."
    }
  ]
}'::jsonb, ARRAY['google', 'titulo', 'abertura', 'topicos', 'perguntas']::text[]),
  ('almoco-corporativo', '{
  "google": {
    "titulo": "Almoço corporativo em {cidade} para equipes",
    "descricao": "Almoço corporativo em {cidade}: executivos na brasa e buffet para a equipe, entregues na empresa no horário marcado ou servidos no salão."
  },
  "titulo": "Almoço corporativo em {cidade}",
  "abertura": "Executivos na brasa, buffet da equipe e almoço especial para receber clientes. Entregamos na sua empresa no horário marcado, ou servimos aqui no salão.",
  "topicos": [
    {
      "titulo": "Para um dia",
      "itens": [
        "Almoço da equipe numa reunião ou treinamento",
        "Almoço para receber clientes e parceiros"
      ]
    },
    {
      "titulo": "Para todo dia",
      "itens": [
        "Semanal ou mensal, sem fidelidade",
        "Condição especial a partir de 20 pessoas",
        "Troque o cardápio ou pause quando precisar"
      ]
    }
  ],
  "perguntas": [
    {
      "pergunta": "Vocês entregam na empresa?",
      "resposta": "Sim, no horário marcado, em embalagem individual ou para servir no local."
    },
    {
      "pergunta": "Dá para ter almoço todo dia para a equipe?",
      "resposta": "Dá: no plano recorrente você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ."
    },
    {
      "pergunta": "Com quanto tempo de antecedência peço?",
      "resposta": "Peça com {prazo_almoco} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender."
    },
    {
      "pergunta": "Qual o valor?",
      "resposta": "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido."
    }
  ]
}'::jsonb, ARRAY['google', 'titulo', 'abertura', 'topicos', 'perguntas']::text[]),
  ('eventos', '{
  "google": {
    "titulo": "Espaço para eventos e confraternização em {cidade}",
    "descricao": "Espaço para eventos em {cidade}: confraternização, happy hour e aniversário da equipe à noite, com hambúrguer na brasa no salão da {nome}."
  },
  "titulo": "Eventos no nosso espaço em {cidade}",
  "abertura": "Confraternização, happy hour, aniversário, lançamento ou reunião: à noite, o salão é do seu grupo, com hambúrguer na brasa, porções e bebida gelada. Até {lugares} pessoas sentadas.",
  "topicos": [
    {
      "titulo": "Tipos de evento",
      "itens": [
        "Confraternização e fim de ano",
        "Happy hour da equipe",
        "Aniversário",
        "Lançamento e reunião"
      ]
    },
    {
      "titulo": "O que a casa oferece",
      "itens": [
        "Até {lugares} lugares sentados",
        "Salão só para o seu grupo, à noite",
        "Equipe da casa servindo as mesas"
      ]
    }
  ],
  "perguntas": [
    {
      "pergunta": "Quantas pessoas cabem?",
      "resposta": "Até {lugares} pessoas sentadas, contando as mesas e as bancadas do salão."
    },
    {
      "pergunta": "Com quanto tempo de antecedência reservo?",
      "resposta": "Peça com {prazo_noite} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender."
    },
    {
      "pergunta": "Tem bar?",
      "resposta": "Tem caipirinhas e drinks, só para maiores de 18 anos."
    },
    {
      "pergunta": "Qual o valor?",
      "resposta": "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido."
    }
  ]
}'::jsonb, ARRAY['google', 'titulo', 'abertura', 'topicos', 'perguntas']::text[]),
  ('visite', '{
  "google": {
    "titulo": "Visite: endereço e horários",
    "descricao": "Endereço, horários da semana e como chegar à {nome}, na {rua}, {bairro}, {cidade} ({estado})."
  },
  "titulo": "Venha nos visitar",
  "antesDeVir": [
    {
      "titulo": "Estacionamento",
      "texto": "Rua com estacionamento rotativo."
    },
    {
      "titulo": "Acessibilidade",
      "texto": "Entrada no nível da rua e banheiro adaptado."
    },
    {
      "titulo": "Família e pets",
      "texto": "Cadeirão para crianças. Pets na área externa."
    }
  ],
  "espaco": [
    {
      "foto": {
        "codigo": "d4db391e13ba41f54da8",
        "alt": "Suco de laranja na mesa, com o salão e a marca ao fundo"
      },
      "legenda": "O salão ao fundo"
    },
    {
      "foto": {
        "codigo": "79ab031757a77d1b45d8",
        "alt": "Bebida de café com chantili na mesa"
      },
      "legenda": "Balcão do café"
    },
    {
      "foto": {
        "codigo": "0a2871f88e3e21bbc588",
        "alt": "Hambúrguer com batatas servido no balcão"
      },
      "legenda": "Hambúrguer saindo no balcão"
    },
    {
      "foto": {
        "codigo": "ae11ef293beb0d0f5ccf",
        "alt": "Copo de gelato da 60 Sabores na mesa"
      },
      "legenda": "Sorvetes 60 Sabores"
    }
  ]
}'::jsonb, ARRAY['google', 'antesDeVir']::text[]),
  ('perguntas', '{
  "google": {
    "titulo": "Perguntas frequentes",
    "descricao": "Como pedir, formas de pagamento na loja, alergias, Wi-Fi, eventos e nota fiscal na {nome}."
  },
  "titulo": "Perguntas frequentes",
  "apoio": "Não achou? Fale com a gente no WhatsApp, respondemos durante o funcionamento.",
  "perguntas": [
    {
      "pergunta": "Como faço um pedido?",
      "resposta": "No balcão da loja ou pelo WhatsApp."
    },
    {
      "pergunta": "Vocês entregam no meu bairro?",
      "resposta": "Chame a gente no WhatsApp com o seu endereço. Respondemos se conseguimos entregar e como fica."
    },
    {
      "pergunta": "Quais formas de pagamento aceitam?",
      "resposta": "Na loja: Pix, cartão, dinheiro e vale-refeição."
    },
    {
      "pergunta": "Posso agendar um pedido?",
      "resposta": "Para empresas e eventos, sim. Chame no WhatsApp e combine o dia e o horário."
    },
    {
      "pergunta": "Tem opções vegetarianas, sem glúten ou sem lactose?",
      "resposta": "Pergunte no balcão ou no WhatsApp. A equipe diz quais pratos servem para você."
    },
    {
      "pergunta": "Como sei se um prato tem algo a que sou alérgico?",
      "resposta": "Pergunte antes de pedir: a equipe confere os ingredientes da receita. Em caso de alergia grave, avise sempre."
    },
    {
      "pergunta": "Tem Wi-Fi?",
      "resposta": "Sim, para clientes. A senha está no balcão."
    },
    {
      "pergunta": "Posso fazer aniversário aí?",
      "resposta": "Pode. Veja a página Para empresas e eventos, ou chame no WhatsApp."
    },
    {
      "pergunta": "Como peço a nota fiscal?",
      "resposta": "Peça no caixa, na hora de pagar. Se quiser CPF ou CNPJ na nota, avise antes."
    }
  ]
}'::jsonb, ARRAY['google', 'perguntas']::text[]),
  ('privacidade', '{
  "google": {
    "titulo": "Política de privacidade",
    "descricao": "Como o site da {nome} trata os seus dados: sem cookies de rastreamento e dados usados só para responder."
  },
  "titulo": "Política de privacidade",
  "aviso": "Texto provisório, ainda em revisão com a {nome}.",
  "introducao": "Esta página explica, em palavras simples, o que o site da {nome} faz com os seus dados.",
  "secoes": [
    {
      "titulo": "Cookies e rastreamento",
      "paragrafos": [
        "O site não usa cookies de rastreamento nem de propaganda. Não usamos ferramentas de outras empresas para seguir o que você faz aqui.",
        "Se você ligar \"Letra grande\" ou \"Alto contraste\", essa escolha fica guardada só no seu aparelho, para a próxima visita. Ela não vem para a gente."
      ]
    },
    {
      "titulo": "Medição de visitas",
      "paragrafos": [
        "Hoje o site não mede as visitas. Se um dia medirmos, será sem cookies de rastreamento e no nosso próprio sistema, sem repassar nada a outras empresas."
      ]
    },
    {
      "titulo": "Mapa e redes sociais",
      "paragrafos": [
        "Nenhum mapa ou conteúdo de outra empresa carrega sozinho. O Google Maps, o WhatsApp e o Instagram só abrem quando você toca no botão, e aí valem as regras de cada um."
      ]
    },
    {
      "titulo": "Formulários",
      "paragrafos": [
        "Quando você preenche um formulário do site, como um pedido de orçamento, usamos os dados só para responder ao seu pedido. Pedimos apenas o necessário e não vendemos nem repassamos os seus dados.",
        "No pedido de orçamento para empresas guardamos o nome, a empresa, o CNPJ (se você informar), o e-mail, o WhatsApp, os detalhes do evento e o texto que você aceitou, com a data. Esses dados ficam guardados por {guarda_dos_dados} e só a gerência da casa vê."
      ]
    },
    {
      "titulo": "Seus direitos",
      "paragrafos": [
        "Você pode pedir para ver, corrigir ou apagar os seus dados a qualquer momento, como garante a Lei Geral de Proteção de Dados (LGPD)."
      ]
    }
  ],
  "contato": {
    "titulo": "Fale com o responsável pelos dados",
    "quem": "Responsável pelos dados pessoais da {nome}"
  }
}'::jsonb, ARRAY['google', 'aviso', 'introducao', 'secoes', 'contato']::text[])
) AS x (chave, conteudo, provisorios) ON x.chave = g.chave;

-- As fotos que cada versão 1 usa (todo "codigo" dentro do conteúdo).
INSERT INTO site_versao_foto (versao_id, foto_id)
SELECT DISTINCT v.id, f.id
FROM site_versao v
CROSS JOIN LATERAL jsonb_path_query(v.conteudo, 'strict $.**.codigo') c
JOIN site_foto f ON f.codigo = c #>> '{}';

-- No ar desde já (para o site continuar igual).
INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem)
SELECT v.pagina_id, v.id, 'publicar', clock_timestamp(), 'arquivo' FROM site_versao v;

-- 11. O papel do site lê as duas visões novas e executa só as funções da prévia (na homologação o papeis.ts repete).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    GRANT SELECT ON vitrine_site_pagina, vitrine_site_foto TO erp_site;
    GRANT EXECUTE ON FUNCTION site_ler_previa(text), site_fotos_da_previa(text), site_foto_da_previa(text, text) TO erp_site;
  END IF;
END $$;
