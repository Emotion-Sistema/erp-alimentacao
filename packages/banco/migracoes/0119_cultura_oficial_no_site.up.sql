-- 0119: a missão, a visão e os valores OFICIAIS no Quem somos do site. Só adiciona (RC-17).
--
-- O responsável mandou o documento oficial de cultura da casa ("Definição da Cultura", consultoria de gestão de pessoas,
-- 25/12/2026; cerebro/empresa/cultura.md). Ele substitui o texto PROVISÓRIO que a 0071 gravou na versão 1 do Quem somos.
-- O espelho legível é CULTURA_OFICIAL (e CULTURA_PROVISORIA_DA_0071) em packages/dominio/src/site-cms-inicial.ts; um teste
-- confere que dizem o mesmo (packages/dominio/testes/site-cms.teste.ts).
--
-- Como no painel (e como a 0075 fez com a Privacidade): uma VERSÃO NOVA da página, feita a partir da que está no ar, com
-- as outras partes iguais, as mesmas fotos e sem o selo de provisório só na missão, na visão e nos valores (a abertura,
-- a história e o jeito da casa continuam provisórios). Origem "arquivo", sem autor de pessoa (o padrão do painel para o
-- que vem de migração), com a nota que diz de onde veio. Já entra no ar. Nada se altera nem se apaga.
--
-- SÓ troca se ninguém mexeu: a versão no ar ainda tem EXATAMENTE a missão, a visão e os valores provisórios da 0071, ela
-- é a versão mais nova (nenhum rascunho esperando) e nada está agendado para entrar depois. Se não, NÃO grava versão:
-- deixa um aviso na auditoria (acao site.publicar, recusado, detalhes.migracao = '0119', com o motivo) e no registro do
-- banco (WARNING). Aí quem publica cola o texto oficial pelo painel.
DO $$
DECLARE
  provisoria constant jsonb := $json${
    "missao": "Servir comida feita com cuidado, do café ao jantar, e fazer cada pessoa se sentir em casa.",
    "visao": "Ser a casa preferida de Juiz de Fora para comer bem em qualquer hora do dia.",
    "valores": [
      "Respeito a quem atende e a quem é atendido",
      "Ingrediente bom e receita certa",
      "Pontualidade",
      "Transparência"
    ]
  }$json$;
  oficial constant jsonb := $json${
    "missao": "Servir lanches e refeições saborosas, bem preparadas, com ingredientes frescos, acessíveis ao dia a dia e com um atendimento acolhedor que faz o cliente se sentir em casa.",
    "visao": "Ser referência em atendimento diferenciado e sabores que cativam a fidelidade dos clientes.",
    "valores": [
      "Respeito: valorizar todas as pessoas, respeitando as diferenças, as normas e os procedimentos.",
      "Trabalho em equipe: colaborar, compartilhar conhecimentos e assumir coletivamente a responsabilidade pelos resultados.",
      "Ética e transparência: agir com honestidade, integridade e coerência em todas as situações.",
      "Cordialidade: tratar clientes, colegas e parceiros com educação, empatia e gentileza.",
      "Excelência: buscar continuamente a qualidade dos produtos, serviços, processos e atendimento.",
      "Responsabilidade e comprometimento: cumprir os compromissos assumidos, cuidar dos recursos da empresa e contribuir para os resultados.",
      "Aprendizado contínuo: ter humildade para aprender, maturidade para receber feedback e disposição para evoluir.",
      "Sustentabilidade: agir com consciência ambiental, responsabilidade social e equilíbrio econômico."
    ]
  }$json$;
  secoes constant text[] := ARRAY['missao', 'visao', 'valores'];
  pagina integer;
  no_ar record;
  mais_nova integer;
  motivo text;
  nova integer;
BEGIN
  SELECT id INTO pagina FROM site_pagina WHERE chave = 'quem-somos' AND modelo = 'quem-somos';
  IF pagina IS NULL THEN
    motivo := 'sem_pagina';
  ELSE
    SELECT n.versao_id, n.numero, n.conteudo, n.provisorios INTO no_ar FROM site_versao_no_ar n WHERE n.pagina_id = pagina;
    SELECT max(numero) INTO mais_nova FROM site_versao WHERE pagina_id = pagina;
    IF no_ar.versao_id IS NULL THEN
      motivo := 'fora_do_ar';
    ELSIF EXISTS (SELECT 1 FROM unnest(secoes) s WHERE no_ar.conteudo -> s IS DISTINCT FROM provisoria -> s) THEN
      motivo := 'ja_editado_pelo_painel';
    ELSIF mais_nova <> no_ar.numero THEN
      motivo := 'rascunho_esperando';
    ELSIF EXISTS (
      SELECT 1 FROM site_publicacao p
      WHERE p.pagina_id = pagina AND p.entra_em > clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)
    ) THEN
      motivo := 'publicacao_agendada';
    END IF;
  END IF;

  IF motivo IS NOT NULL THEN
    INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
    VALUES (NULL, 'site.publicar', 'recusado', 'site_pagina', 'quem-somos',
            jsonb_build_object('operacao', 'cultura_oficial', 'migracao', '0119', 'motivo', motivo, 'versaoNoAr', no_ar.numero, 'versaoMaisNova', mais_nova));
    RAISE WARNING 'Migração 0119: o Quem somos NÃO foi trocado pela cultura oficial (motivo: %). Cole a missão, a visão e os valores oficiais pelo painel (cerebro/empresa/cultura.md).', motivo;
    RETURN;
  END IF;

  INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, nota)
  VALUES (
    pagina,
    no_ar.numero + 1,
    no_ar.conteudo || oficial,
    ARRAY(SELECT p FROM unnest(no_ar.provisorios) WITH ORDINALITY u (p, o) WHERE p <> ALL (secoes) ORDER BY o),
    'arquivo',
    'Cultura oficial (migração 0119): missão, visão e valores do documento "Definição da Cultura", sem o selo de provisório.'
  )
  RETURNING id INTO nova;
  INSERT INTO site_versao_foto (versao_id, foto_id) SELECT nova, foto_id FROM site_versao_foto WHERE versao_id = no_ar.versao_id;
  INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem) VALUES (pagina, nova, 'publicar', clock_timestamp(), 'arquivo');
END $$;
