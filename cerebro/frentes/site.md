# Frente: site (E25, emotionjf.com.br)

Aberta em 05/12/2026 a pedido do responsável ("E18 já está sendo feita em outro chat, podemos usar
esse aqui para o site?"). Este chat faz só o site (RC-07 v2, `docs/requisitos/RC-07-site-institucional.md`).
O chat principal (E18 em diante) continua dono de `cerebro/00-estado-atual.md` e `cerebro/para-voce-fazer.md`.

## Raia (arquivos desta frente)
- `apps/site/**` (tudo do site público).
- `packages/dominio/src/site*.ts`, `packages/dominio/src/empresas*.ts` e testes `packages/dominio/testes/site*`, `empresas*`.
- Telas novas da gestão em `apps/gestao/app/site/**` e `apps/gestao/app/empresas/**` (visual Balcão, skill `tela-da-gestao`).
- Toque mínimo em arquivos comuns, sempre avisado no mural: rota nova no **fim** de `rotas.ts`,
  ações novas na matriz de permissões (`site.editar`, `site.publicar`, `empresas.ver`,
  `empresas.gerenciar`, `equipe.site`), item de menu da gestão.

## Números reservados
- Migrações: **0200 em diante** (0200, 0201...). A migração do site pode depender de tabela do
  principal, nunca o contrário.
- Decisões: **0200 em diante** (para não colidir com a numeração do principal).

## Ordem (RC-07 seção 7)
| Parte | Entrega | Situação |
|---|---|---|
| E25.1 | Casca com a marca, Início, Quem somos (texto provisório), Visite, privacidade, 404, títulos e mapa do site | pendente |
| E25.2 | Cardápio sem preço lido da vitrine (usuário do banco só de leitura), fotos, horários, alergênicos, "acabou por hoje" | pendente |
| E25.3 | Para empresas: 3 serviços, portfólio, formulário → oportunidade na gestão, sino | pendente |
| E25.4 | CMS base | pendente |
| E25.5 | CMS completo + S2, S7, lembrete S4 | pendente |
| E25.6 | Equipe no site com autorização de imagem | pendente |
| E25.7 | Medição própria, dados estruturados, kit para empresas | pendente |
| depois | S10 (após E25.3), S3 (ao fim) | pendente |

**Situação (05/12/2026): só planejamento. O responsável pediu "não crie nada do site agora, é somente
vermos possibilidades e estruturarmos tudo". Nenhum código até o "ok" dele.** Estrutura completa em
`docs/requisitos/RC-07-estrutura-do-site.md`.

## Diário da frente
- 05/12/2026: frente aberta; endereço de teste `https://site.187-53-114-38.sslip.io` (homologação já sobe o app `site`).
  Domínio ainda não comprado: não bloqueia a construção, só a ida ao ar.
- 05/12/2026: estrutura completa escrita (mapa do site, ligações, CMS, telas, possibilidades P1 a P12, inventário de conteúdo, decisões que faltam).
- 05/12/2026: P1 a P12 aprovadas (na agenda). Ideia nº 17: cardápio único para ver e pedir em `emotionjf.com.br/cardapio`, propostas O1 a O24 (estrutura seção 11); aguarda decisão do preço e das O1 a O24.
- 05/12/2026: responsável aprovou fazer protótipos antes de construir (mesmo caminho da decisão 0028). Rodada 1 publicada
  (artefato privado https://claude.ai/artifact/Wox3TApatd6XKEGbV9KKX1; fonte em `site-prototipos/rodada-1.html`):
  3 caminhos na paleta Espuma e Brasa, cada um com Início e Cardápio, botão com/sem preço e sacola de exemplo:
  A Balcão (aconchegante, cena do balcão, cardápio de lista com pontilhado), B Brasa (faixa escura, hambúrguer na brasa,
  cartões grandes), C Express (cara de aplicativo, atalhos entrega/retirada, busca, abas embaixo).
  Aguarda escolha (ou mistura). Rodada 2: caminho escolhido completo (produto, sacola, endereço, pagamento,
  acompanhamento, Para empresas, Quem somos, Visite). Rodada 3: ajustes; o aprovado vira decisão na faixa 0200.
- 05/12/2026: responsável escolheu o caminho **A Balcão** ("gostei muito do A") e pediu mais completo, com ar de empresa
  profissional e confortável. Propostas de rodada 2 enviadas (fotos reais, prova social verdadeira, Para empresas com
  portfólio, rodapé com CNPJ e políticas, destaque por horário, pedido sem cadastro, ajuda fixa, perguntas frequentes).
- 05/12/2026: pedido do responsável: no cardápio, tocar no produto abre **janela (pop-up)** com o que importa da ficha, sem
  trocar de tela. Proposta: no celular sobe de baixo, no computador fica no centro; o endereço `/cardapio/<produto>` abre o
  cardápio com a janela aberta (link do WhatsApp e Google). Mostra foto, selos, preço (se ligado), descrição, "o que vai"
  (ingredientes em linguagem de cliente), alergênicos (S1), porção, tempo de preparo, opções/adicionais, observação,
  quantidade, "combina com". Nunca: custo, gramas, fornecedor, preparo interno. Tabela nutricional fica de fora por ora.
  Entra na rodada 2 (caminho A). Muda a estrutura seção 2: a página do produto vira janela com endereço próprio.
- 05/12/2026: **rodada 2 publicada** (caminho A completo; artefato privado https://claude.ai/artifact/CKrghCjvG8nSTHBG4yNMYT;
  fonte `site-prototipos/rodada-2.html`). Telas: Início que muda pela hora (manhã, almoço, noite, fechado), Cardápio com
  busca, filtros (vegetariano, sem glúten, sem lactose) e janela do produto (endereço `#produto-<slug>`, voltar do aparelho
  fecha), Sacola e pagamento numa página (entrega/retirada, CEP e taxa, sem conta, Pix/cartão/na entrega/vale, total antes),
  Acompanhar pedido (5 passos), Para empresas (pacotes, como funciona, galeria e logos só com autorização, orçamento em 3
  passos, PDF), Quem somos (história, missão/visão/valores de exemplo, equipe com frase), Visite (horário com "hoje",
  mapa, antes de vir, o espaço), Perguntas (10), rodapé com CNPJ e políticas, botão fixo de WhatsApp, "Pedir de novo".
  Modo "sem preço" esconde preço só no cardápio e no Início; sacola e pagamento sempre mostram. Aguarda ajustes (rodada 3).
- 05/12/2026: ajuste pedido pelo responsável na janela do produto: "Combina com" virou **"Leve junto"**: cada item tem
  botão "+ preço" que marca para ir junto (soma no "Adicionar" e vai à sacola junto); tocar na foto abre um **cartão
  pequeno por cima** (foto, preço, descrição, porção, ingredientes, alergênicos, "Levar junto"/"Fechar") sem sair do
  produto nem perder adicionais, observação e quantidade. Abrir o outro produto inteiro por cima foi testado e reprovado
  ("não achei prático").
- 05/12/2026: na janela do produto, tocar em qualquer coisa **não muda a posição da tela** (a janela é atualizada no
  lugar, sem remontar nem animar de novo). Regra para o site real.
- 05/12/2026: **DECISÃO do responsável: preço no site é escolha dos gerentes, página por página**, na gestão (Site →
  Preços no site): Início, Cardápio e Janela do produto, cada um com chave liga/desliga. Sacola e pagamento sempre
  mostram; Para empresas nunca (valor vai na proposta). Hipótese: quem muda é gerente geral, dono e administrador; vale na
  hora (sem passar por "publicar") e fica registrado quem mudou e quando. Fecha a pendência "preço" da estrutura §11.
  O cliente nunca vê essa chave. No protótipo: botão "Gestão: preços no site" na barra escura.
- 05/12/2026: protótipo passou a usar **fotos reais** da pasta "E-MOTION" do Drive (26 convertidas para WebP 640x800,
  4:5, 30 a 100 KB; as fotos não entram no repositório) e o **cardápio real** (nomes, composição e preços de
  `fichas-tecnicas/cardapio-x-fichas.md`; pratos do dia R$ 23,00 e feijoada R$ 29,90 pelas artes). Alergênicos,
  tempos e adicionais dos hambúrgueres continuam de exemplo.
- 05/12/2026: foto da janela do produto "esticava e dava zoom" (responsável). Regra para o site real: a foto aparece
  **na proporção dela** (4:5), nunca recortada para caber num quadro de outro formato. Computador: foto 4:5 à esquerda,
  parada enquanto o texto rola. Celular: foto quadrada no topo (corte leve de 4:5) e rola junto. Para isso o cadastro
  deve gerar a foto em 4:5 com o prato no centro (já previsto em `empresa/fotos-dos-produtos.md`), em 2 tamanhos
  (miniatura e janela, 800x1000 para telas de alta definição).
- 05/12/2026 (protótipo versão 9, https://claude.ai/artifact/CKrghCjvG8nSTHBG4yNMYT):
  - **Preço no site:** só gerentes e acima (gerente geral, dono e administrador) escolhem em quais páginas o preço
    aparece (início, cardápio, janela do produto). Sacola mostra sempre; Para empresas nunca.
  - **Leve junto por categoria** (aprovado, "Gostei"): o gerente define, por categoria, o que sugerir
    (ex.: hambúrguer sugere só sucos e refri). Vira configuração na gestão quando o site for construído.
  - Protótipo só com produtos que têm foto no Drive (42 itens). Refrigerante saiu por falta de foto (preço também pendente).
    Preços de exemplo, sem ficha: antepasto (24,90), risole (8,50), caipirinha cremosa (18,90).
  - As fotos são **reais** dos produtos: nada de "imagem ilustrativa". Pessoas da equipe: rostos fictícios gerados por
    IA (marcados "pessoa fictícia") até haver fotos autorizadas. Galerias usam fotos do Drive (salão, balcão, festival
    JF Beach Tennis).
  - **Respiro claro:** faixas claras fixas (classe `clara`) intercaladas mesmo no modo escuro, para o site não pesar.
  - **Sorvetes 60 Sabores** entram no site e no cardápio como bloco próprio (após Sobremesas, com atalho na barra de
    categorias) e faixa na página inicial: buffet por quilo na loja, até 60 sabores, lista "No buffet hoje" que no site
    real vem do controle de potes (RC-11). **Não vende online** por ora (venda é no Mollsales da franquia).
- 05/12/2026: responsável achou confuso o Cardápio abrir com todos os produtos. Protótipo versão 10 traz 3 entradas
  para ele escolher (seletor na barra): **1 Vitrine** (cartões grandes de categoria), **2 Agora** (faixa do horário,
  "Mais pedidos" e cartões de categoria; minha recomendação), **3 Prateleiras** (uma faixa deslizante por categoria).
  Em todas: busca no topo; categoria abre página própria (`#cardapio-<categoria>`) com abas para pular; buscar ou
  filtrar mostra a lista completa filtrada. Aguardando a escolha.
- 05/12/2026: **escolhida a entrada 2 "Agora"** para o Cardápio. Ajustes (protótipo versão 11): busca alinhada com o
  título; faixa do turno com foto, saudação, título, texto e botão próprios de cada turno (manhã, almoço, **tarde**
  novo, noite, fechado); "Mais pedidos" do turno, **no máximo 3**. No site real os 3 saem das vendas do turno
  (hipótese: últimos 30 dias). As entradas 1 e 3 continuam no seletor só para comparação.
- 05/12/2026 (protótipo versão 12): **turno da tarde aprovado** ("a tarde fica"). A categoria **Hoje no almoço só
  aparece no turno do almoço** (11h às 15h): fora dele some da entrada, das abas e da busca; quem abrir o link direto
  vê "O almoço do dia volta às 11h" com botão para os executivos. **Prioridade por turno:** abaixo dos mais pedidos,
  "Combina com a manhã/o almoço/a tarde/a noite" (fechado: "Os favoritos da casa") mostra 3 categorias grandes com selo
  "Agora" e frase curta; o resto vem em "Mais do cardápio" com cartões menores. Abas da categoria e resultados da busca
  seguem a mesma ordem. Ordem (hipótese, o gerente poderá mudar na gestão): manhã cafeteria, bebidas, sobremesas;
  almoço almoço do dia, executivos, bebidas; tarde cafeteria, sobremesas, sorvetes; noite hambúrgueres, porções, bar;
  fechado hambúrgueres, executivos, cafeteria.
- 05/12/2026 (protótipo versão 13): títulos das categorias "escondidos e misturados com as imagens" (responsável).
  Regra para o site real: **texto nunca em cima da foto** nos cartões de categoria; foto em cima e faixa sólida embaixo
  com selo, nome e frase (ou nº de opções), na cor do cartão, legível no claro e no escuro.
- 05/12/2026 (protótipo versão 14): abas de categoria **sempre à mostra, sem rolagem lateral** (responsável). Nomes
  curtos nas abas (Executivos, Porções, Cafeteria, Bar +18, Sorvetes, Almoço do dia); computador numa linha só,
  celular em grade de 3 colunas (3 linhas no máximo); no celular a barra deixa de ficar presa no topo ao rolar.
- 05/12/2026 (protótipo versão 15): sacola com **"+ Adicionar mais itens"** (volta ao cardápio, a sacola fica guardada)
  e **"Sim, são esses itens"** (confirma). Confirmado: lista resumida, borda verde, botões "Alterar itens" e
  "+ Adicionar mais". "Fazer pedido" só libera depois de confirmar; adicionar produto novo desfaz a confirmação.
  No celular "Seu pedido" vem primeiro e, ao confirmar, a página desce para a entrega.
- 05/12/2026 (protótipo versão 16): pacotes de coffee break "horríveis" no modo escuro (cartão escuro com texto
  apagado sobre faixa dourada). Regra: **faixa dourada é sempre clara** (cartões creme, texto marrom, em qualquer
  modo); o pacote em destaque (Completo) fica marrom com título dourado. Subtítulo do Completo deixou de repetir
  "mais pedido".
- 05/12/2026 (protótipo versão 17): responsável não gostou do **fundo amarelo** das faixas ("troca ele"). Trocado por
  **creme quente (#F2E7D8)** em todas as faixas que eram douradas (Para empresas, destaques do horário no Início).
  O dourado fica só para botões e detalhes.
- 05/12/2026 (protótipo versão 18): responsável pediu, **além do coffee break, almoço e eventos à noite com
  hambúrgueres** em Para empresas. A faixa creme virou "O que fazemos para empresas" com 3 abas (Coffee break,
  Almoço, Noite de hambúrguer); cada aba tem 3 fotos reais, uma frase de onde/quando, público (coffee e almoço a partir
  de 10 pessoas; noite de 15 a 60, no salão) e 3 pacotes com o do meio em destaque. Almoço: Executivo, Buffet da
  equipe, Almoço especial. Noite: Happy hour, Noite Burger, Festa completa (bar +18). Cada pacote tem "Pedir orçamento
  deste", que já marca o tipo no formulário. Itens dos pacotes são hipótese, a conferir com a cozinha. Título, texto
  do Início e formulário passaram a citar "noite de hambúrguer" no lugar de "evento no espaço".
- 06/12/2026: responsável gostou da versão 18 ("os pacotes serão trocados depois, mas para protótipo ficou bom").
  Levantamento de concorrentes e referências em `cerebro/frentes/site-concorrentes.md`, com 11 propostas novas
  aguardando escolha do responsável.
- 06/12/2026 (protótipo versão 19): responsável não leu a lista e pediu "faça tudo o que você entender que pode ficar
  bom". Entraram as propostas 1 a 9 de `site-concorrentes.md`: Início com "Pedindo direto, é melhor para você"
  (Clube 10% de exemplo, pontos, retirada sem fila, acompanhamento) e a consulta "Entregamos no seu bairro?" (taxa,
  tempo, pedido mínimo, formas de pagamento; bairros e valores de exemplo), avaliações do Google (pessoas fictícias);
  Cardápio com aviso "a cozinha fecha às 23h" (noite) ou "agendar para amanhã" (fechado) e "Pedir de novo";
  Visite com a seção Entrega; rodapé com pagamento. Para empresas: selo vegetariano/sem glúten/sem lactose nos
  pacotes, caixa individual no coffee break, "Bom saber antes de pedir" (prazos, financeiro, incluso, restrições),
  plano recorrente de café da manhã e almoço, "O salão para o seu evento" (60 pessoas, exclusivo à noite) e CNPJ
  opcional no formulário. Ficaram de fora o preço "a partir de" nos pacotes (decisão anterior: empresas sem preço) e a
  calculadora (depende de preço firme). Prazos e condições são exemplo, a definir pelo responsável.
- 06/12/2026 (protótipo versão 20): responsável pediu a página inicial "mostrando a empresa", completa, com os
  gatilhos para o cardápio. Nova ordem do Início: abertura escura com selo "Juiz de Fora · desde 2019", frase da casa,
  aberto/fechado, botões "Ver cardápio e pedir" e "Conheça a casa", fotos do salão, balcão e brasa, e 4 números
  (2019, nota 4,8, 60 lugares, 3 momentos); "Um dia na E-MOTION" (manhã e tarde, almoço, noite, cada um com foto,
  horário, selo Agora no turno e link para a categoria do cardápio); "Agora na casa" (3 produtos do turno);
  "Nossa história" com 3 valores (feito aqui, brasa de verdade, cara de casa); "Pedindo direto" com consulta de bairro;
  Sorvetes 60 Sabores; Para empresas; avaliações; Instagram (6 fotos); Visite com WhatsApp. Saíram do Início o "Quem
  faz" (fica em Quem somos) e o "Pedir de novo" (fica no Cardápio). Textos e números são exemplo.
- 06/12/2026: **"pode construir o site"**, E25 começou (decisão 0040). **Parte 1 juntada (PR 231)**: casca, Início
  institucional, Quem somos, Visite, Perguntas, Privacidade, 404, sitemap, robots, prévia no WhatsApp, JSON-LD, letra
  grande e alto contraste, CSP. Conteúdo provisório só em `apps/site/app/conteudo.ts` com `CONTEUDO_CONFIRMADO =
  false`; `pnpm --filter @erp/site conferir:producao` barra a publicação enquanto houver exemplo (skill `publicar`).
  Revisor reprovou 1x (alt de foto enganoso, privacidade prometendo medição, texto fixo fora do conteudo.ts) e aprovou.
  Na homologação: https://site.187-53-114-38.sslip.io. Parte 2 (vitrine `erp_site`, cardápio, preço por página na
  gestão) em construção.
- 06/12/2026: **Parte 2 (E25.2)** construída: migração 0052 (papel `erp_site` só lê 9 views `vitrine_*`; preço
  decidido no banco pelas chaves; `site_preco_mudanca` só acréscimo; `site_vitrine_calculo` recalculado pelo worker),
  permissão `site.precos` (dono, administrador, gerente geral), Gestão → Preços no site (padrão tudo desligado),
  `/cardapio` "Agora", categoria, produto, busca, "Aberto agora", "Cozinha fecha em N min", "Agora na casa" no Início.
  Dados reais em `conteudo.ts` (Av. Rui Barbosa, 1426, Santa Terezinha, CEP 36046-000; WhatsApp (32) 98511-6507;
  emotionjf@gmail.com; @emotionjf; desde 2026; lugares = soma do mapa de mesas, 43). Falta a história (CONTEUDO_
  CONFIRMADO = false). Revisor aprovou com ressalvas (foto sem limite, senha do papel trocada pelos testes, recálculo no
  laço do outbox, homologação); corrigidas no mesmo PR antes do merge. Hipóteses: mais pedidos em 30 dias (P1 diz
  semana), almoço 11h–15h, noite 18h, preço da loja, primeira unidade, selo "Imagem ilustrativa" em todas as fotos.
- 06/12/2026: **Parte 2 juntada (PR 232)** e no ar na homologação (cardápio lido do cadastro; lá só existe a Tábua
  de frios). **Parte 3 juntada (PR 233)**: `/para-empresas` (pacotes em abas, Bom saber, plano recorrente, salão com
  lugares do mapa de mesas, Como funciona; sem preço, logos ou depoimentos), páginas de serviço para o Google,
  formulário em 3 etapas sem JavaScript (limite, armadilha, idempotência, consentimento de lista conhecida, CNPJ, aviso
  de data curta), migração 0053 (`registrar_orcamento` SECURITY DEFINER, papel `erp_site_orcamento`, EXECUTE tirado de
  PUBLIC em todas as funções), Gestão → Empresas (situações com histórico), sino. Revisor reprovou 1x (mailto
  injetável, funções liberadas para PUBLIC, dado pessoal no log) e aprovou. Próximo: E25.4 CMS base.
- 09/12/2026: responsável mandou terminar a E25 inteira (25.4 a 25.7), uma parte por vez. **E25.4 CMS base construída**
  (branch `feat/e25-4-cms`, obra; decisão 0052, migração 0069): Gestão → Conteúdo do site (`/site` lista padrão com abas
  Páginas e Fotos; `/site/<chave>` edição na própria página). Modelos de página com campos (textos, fotos com texto
  alternativo, links, listas, grupos) e página livre com blocos; marcas `{nome}`, `{lugares}`...; versões só de acréscimo,
  conflito entre duas pessoas recusado com nome e hora; voltar para versão; prévia por link secreto de 30 min (janela de
  390 px ou aba); conferência antes de publicar; publicar ou agendar (entra sozinho); pedido de publicação com sino e
  devolução com motivo. Permissões: `site.editar` (sócios, adm, gerente) e `site.publicar` (sócios e adm). Fotos no
  banco, refeitas sem EXIF/GPS; as 14 da casa seguem como arquivo. O conteúdo de `conteudo.ts` virou a versão 1 no ar,
  com o selo de provisório onde era provisório; `conteudo.ts` ficou só com as regras e o que vai na E25.5 (história,
  missão/visão/valores, cardápio por turno). `conferir:producao` agora lê o painel do banco de produção. Hipóteses H1 a
  H12 na 0052. Próximo: E25.5 (avisos com data, cardápio no site, S2, S7, Quem somos, lembrete S4, P11).
- 10/12/2026: **E25.5 CMS completo construída** (branch `feat/e25-5-cms`, obra; decisão 0054, migração 0071). Páginas
  novas no painel: Quem somos (história com linha do tempo, missão, visão, valores, o jeito da casa; provisórios),
  Cardápio no site (textos por turno, frases e fotos das categorias, destaques com selo, escondidos só no site), Agenda
  (`/agenda`, o que passou sai sozinho; próximos 7 dias no Início) e Avisos (faixa que entra e sai na data e hora da
  loja, em todas as páginas ou só no Início). Gestão → Almoço da semana (`/site/almoco`, ação `almoco.escolher`: sócios,
  adm, gerente; hoje a 13 dias, até 12 pratos; vale na hora, sem publicação): "Hoje no almoço" no Início e no Cardápio
  (manhã e almoço) e o cardápio da semana no Almoço corporativo (só nomes, sem preço). Lembrete "atualize também no
  Google" no sino de quem publica ao mudar horário, data especial ou nome/endereço/contatos publicados. A nota "Texto
  provisório." agora é por parte (a vitrine diz quais seções têm o selo). `conteudo.ts` ficou só com regras. Hipóteses
  H1 a H10 na 0054. Próximo: E25.6.
- 10/12/2026: **E25.6 Equipe no site construída** (branch `feat/e25-6-equipe`, obra; decisão 0055, migração 0072).
  Gestão → Equipe no site (`/site/equipe`, ação `equipe.site`: sócios e adm): os funcionários ativos da loja vêm do
  cadastro; cada um só vai ao site com a autorização de imagem registrada (quem, quando, dia da assinatura e a versão do
  texto assinado) e só com nome de exibição, função e foto. Desligar (gatilho no banco), retirar ou tirar o cargo tira
  do site na hora; a foto (rota `/equipe-foto`, sem memória no site, cache de 1 h) para de sair no pedido seguinte.
  Fotos da equipe separadas da biblioteca do site. Texto da autorização PROVISÓRIO (falta o modelo do jurídico ou do
  contador; em produção barra autorização nova). Seção "Nossa equipe" em Quem somos. Hipóteses H1 a H7 na 0055.
- 10/12/2026: **E25.7 site final construída** (branch `feat/e25-7-site-final`, obra; decisão 0056, migração 0075).
  Medição própria sem cookies e sem dado pessoal: script próprio manda só a página e a categoria da origem (ou o tipo
  de link tocado: WhatsApp, Instagram, mapa, e-mail, telefone; sem iFood, que o site não mostra); o site soma na memória e grava as somas do dia a cada
  minuto pela função `site_contar` (papel de gravação do site); "não rastrear" e robôs não contam. Gestão → Visitas do
  site (`/site/visitas`, `site.editar`). Dados estruturados revistos: `@id` da casa, datas especiais do cadastro,
  FAQPage, Event, BreadcrumbList, dieta no item. Kit para empresas em PDF (`/para-empresas/kit.pdf`, pdf-lib + sharp,
  sem preço, com "Texto provisório." quando há selo). Carga leve (`carga:leve`): 20 visitantes por 30 s, 156 pedidos/s,
  p95 295 ms, nenhum erro; limite por endereço barrou o excesso. Hipóteses H1 a H6 na 0056 (S10, a proposta em PDF por
  oportunidade, segue para depois).
