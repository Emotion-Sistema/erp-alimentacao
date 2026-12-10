# 0054: painel do site completo (E25.5)

- Data: 10/12/2026
- Status: aceita (construída na `feat/e25-5-cms`; hipóteses H1 a H10 a confirmar com o responsável)
- Assunto da sessão: E25.5, CMS completo do site emotionjf.com.br (RC-07 §4 e §7; S2, S4, S7, P11)
- Complementa: decisão 0052 (CMS base), 0040 (site a partir do protótipo v20), 0011 (matriz), 0042 (layout)

## Contexto
- A E25.4 (decisão 0052) fez o painel do site: páginas, modelos, rascunho, prévia, publicar, agendar e versões. O RC-07
  §7 deixou para a E25.5: avisos com data de entrar e sair, o cardápio no site (esconder produto só no site, destaque,
  textos por turno), "Hoje no almoço" (S2) e o cardápio da semana do almoço corporativo (P11), a agenda (S7), Quem somos
  (missão, visão, valores, história) e o lembrete "atualize no Google" (S4).
- Confirmado pelo responsável (19/11/2026): o almoço do dia não tem escala fixa; o gerente escolhe os pratos entre os
  produtos do cadastro, cada um com a foto e o preço de lá.
- O Perfil da Empresa no Google é cuidado à mão. Não há ligação automática com o Google exercitada: não prometemos.
- Até aqui ficavam no código do site (`apps/site/app/conteudo.ts`, provisórios): história, missão, visão, valores, o
  jeito da casa e os textos do cardápio por turno (saudação, título, texto, foto, ordem das categorias, frase, nome
  curto e foto de cada categoria).

## Decisão
1. **Quatro páginas novas no painel** (modelos em `packages/dominio/src/site-cms-comum.ts`; migração 0071 grava a
   versão 1 de cada uma, no ar, origem "arquivo", com o selo de provisório onde era provisório; o espelho legível é
   `site-cms-inicial.ts`):
   - **Quem somos** (`/quem-somos`): abertura, 3 fotos, história com linha do tempo (marcos com o ano; vazia até a
     história real chegar), missão, visão, valores, o jeito da casa (3 itens que aparecem no Início) e as 2 fotos da
     história no Início. História, missão, visão e valores seguem **provisórios** (dependem do dono); nada foi inventado:
     é o mesmo texto que já estava no site.
   - **Cardápio no site** (`/cardapio`): os textos de cada turno (manhã, almoço, tarde, noite, casa fechada: saudação,
     título, texto, foto, botão, categoria do botão, título dos mais pedidos, título das categorias e as categorias em
     destaque no turno), os textos e fotos das categorias (nome curto nas abas, frase, foto da porta), os **destaques**
     (até 12: selo "Destaque", primeiro na categoria e a faixa "Destaques da casa") e os **escondidos só no site** (até
     200: somem do cardápio, da busca, do Início, do almoço do dia, do mapa do site e da foto; continuam vendendo na loja).
     Os produtos (destaques e escondidos) ficam guardados pelo **id do produto** (revisão da E25.5): o endereço sai do
     nome e mudaria ao renomear ou quando sai um produto de nome igual (o "-2"). O site não vê ids: a visão
     `vitrine_site_produto_painel` devolve o endereço de agora de cada produto marcado (lida junto com a vitrine) e a
     prévia usa `site_cardapio_da_previa` (só com o link). A categoria é escolhida pelo endereço dela. Tudo numa lista do
     que o site mostra agora (`GET /api/site/catalogo`, `site.editar`); o painel mostra o nome. O que o site não mostra
     mais vira **aviso** na conferência, com o nome do produto (não bloqueia).
   - **Agenda** (`/agenda`, S7): título, frase e até 30 eventos (nome, dia, horário em texto, texto, foto e link
     opcionais). O que já passou sai do site sozinho; os dos próximos 7 dias aparecem também no Início ("Na agenda").
   - **Avisos e campanhas** (sem endereço): até 10 avisos, cada um com texto, onde aparece (todas as páginas ou só no
     Início), **entra em** e **sai em** (dia e hora no fuso da loja) e link opcional. A faixa aparece no alto do site só
     entre a entrada e a saída, sozinha, sem publicar de novo. Sair antes de entrar impede publicar.
   Tipos novos de campo: escolha, dia, dia e hora, categoria e produtos; foto e link podem ser opcionais.
2. **Almoço da semana** (S2 e P11; tabela `site_almoco_dia`, só de acréscimo, UPDATE/DELETE/TRUNCATE recusados): tela
   nova na gestão `/site/almoco` (grupo Cardápio; lista padrão com hoje e os próximos 13 dias, gaveta do dia com até 12
   pratos na ordem). É a **rotina do dia**: vale na hora no site, sem a publicação do painel; cada escolha é uma linha
   nova com autor e hora (RC-17) e vale a última do dia. O servidor confere o dia (hoje a 13 dias à frente), o formato,
   os produtos (ativos no cadastro) e o limite; escolha igual à atual não grava. Duas escolhas do mesmo dia ao mesmo
   tempo ficam em fila (trava por dia) e as duas vão ao histórico. O site lê pela visão `vitrine_almoco_dia` (papel
   `erp_site`): dia, posição e o endereço do produto, só dos produtos que o site mostra; nunca quem escolheu nem quando.
   - **"Hoje no almoço"**: no Início e no Cardápio, de manhã e no turno do almoço, quando há pratos escolhidos.
   - **Cardápio da semana** (P11): na página do Almoço corporativo, os próximos 7 dias com pratos, **só os nomes** (Para
     empresas nunca mostra preço, decisão 0040 item 4).
3. **Lembrete "atualize também no Google"** (S4): o sino de quem publica o site (sócios e administrador) recebe o texto
   pronto para copiar quando muda o horário da semana da loja, quando entra ou sai uma data especial da loja (feriado,
   evento) e quando entra no ar em Dados da casa outro nome, endereço, WhatsApp ou e-mail. Salvar igual não avisa.
   Publicado agora: o lembrete sai na hora. **Agendado: sai quando a mudança entra no ar** (o worker confere a cada
   minuto as publicações agendadas que entraram, uma vez só por publicação); agendamento cancelado não lembra.
4. **"Texto provisório." por parte.** A vitrine (`vitrine_site_pagina`) e a prévia (`site_ler_previa`) passam a dizer
   quais seções ainda têm o selo (só os nomes das seções do modelo). O site mostra a nota só embaixo dessas partes; tirou
   o selo, a nota some. A `site_ler_previa` foi refeita com o mesmo nome e a mesma permissão.
   Função nova do papel `erp_site`: só `site_cardapio_da_previa` (exige o link da prévia); a lista do
   `ensaio-local.sh` e de `empresas.teste.ts` foi atualizada.
   **Fuso numa fonte só:** avisos, agenda e "Hoje no almoço" usam o fuso da unidade (`vitrine_unidade`), o mesmo do
   horário; o fixo "America/Sao_Paulo" só vale se o banco nunca respondeu.
5. **Permissão:** ação nova `almoco.escolher` (ver e escolher o almoço da semana). Rotas novas na matriz da API:
   `GET /api/site/catalogo` (`site.editar`), `GET` e `POST /api/site/almoco` (`almoco.escolher`).
6. **Prévia** também para Quem somos, Agenda, Cardápio no site (com a vitrine de agora) e Avisos (o Início com todos os
   avisos do rascunho, fora de data também, para ver antes de entrar).
7. **Fica no código** (`conteudo.ts`, só regras): janela padrão do almoço, início da noite, aviso da cozinha, categoria
   do almoço, ligação dos cartões "Um dia na casa" com categoria e turno, prazos, consentimento, abas de pacotes. Os
   textos que estavam lá (história, missão, visão, valores, textos por turno) saíram do arquivo.

### Hipóteses (a confirmar com o responsável)
- **H1** Quem escolhe o almoço da semana (`almoco.escolher`): sócios, administrador e gerente (quem já muda os
  cadastros; RC-07, estrutura §5). Caixa, atendente, cozinha e estoquista não.
- **H2** O almoço da semana vale na hora, sem rascunho nem publicação (é rotina; o erro se corrige escolhendo de novo).
- **H3** Até 13 dias à frente (duas semanas) e até 12 pratos por dia.
- **H4** "Hoje no almoço" aparece de manhã (para planejar) e durante o almoço; à tarde e à noite, não.
- **H5** Categorias (textos, fotos e ordem do turno) seguem pelo endereço da categoria: renomear uma categoria faz a
  conferência avisar que ela "não está no cardápio agora" até alguém escolher de novo (os produtos já vão pelo id).
- **H6** Foto da porta da categoria: a escolhida no painel vale primeiro; sem ela, a do primeiro produto com foto; sem
  nenhuma, uma foto da casa. A versão 1 trouxe as fotos que o site já usava quando o produto não tinha foto.
- **H7** O lembrete do Google vai para quem publica o site (sócios e administrador), que é quem cuida da presença da
  casa na internet.
- **H8** O aviso "só no Início" não aparece nas outras páginas; o de "todas as páginas" aparece também no Início.
- **H9** A agenda mostra o evento até o fim do dia dele (dia na hora da loja).
- **H10** A agenda não entra sozinha no menu do topo: o menu é do painel (Dados da casa); quem quiser põe `/agenda`
  lá (o link já é aceito).

### Continua para depois (não estava no pedido da E25.5)
Imagem de compartilhar por página, textos dos formulários (agradecimento, campos opcionais), textos legais com a data
da versão e aparência das faixas (clara, creme ou escura), listados na decisão 0052. TV do salão e o delivery (E26)
não leem o almoço da semana nesta etapa.

### Reversão da migração 0071
`0071_cms_completo.down.sql` é **só para desenvolvimento e teste**: ele desliga os gatilhos de "nada se apaga" e
**apaga o histórico** das quatro páginas novas (versões, publicações, pedidos, prévias) e todas as escolhas do almoço da
semana. Em homologação ou produção não se roda; voltar atrás lá é uma migração nova que desliga o uso, sem apagar nada
(skill `migracao-segura`).

## Alternativas descartadas
- **Almoço do dia como página do painel (com rascunho e publicação):** a escolha é diária e feita pelo gerente, que não
  publica (H1 da 0052); passar por pedido de publicação todo dia atrasaria o site.
- **Escala fixa de pratos por dia da semana:** o responsável disse que não há (19/11/2026).
- **Esconder o produto no cadastro (inativar):** tiraria o produto da loja também. "Escondido só no site" mexe só no site.
- **Mandar o horário ao Google automaticamente:** não há integração exercitada; o lembrete com o texto pronto cumpre o
  S4 sem prometer o que não testamos.
- **Destaques e escondidos pelo endereço do produto:** renomear o produto (ou desligar outro de nome igual) faria o
  escondido voltar ao site ou esconderia o produto errado.
- **Lembrete do Google na hora de agendar:** avisaria de uma mudança que ainda não está no site e que pode ser
  cancelada.
- **Nota de provisório por página inteira:** a página Quem somos misturaria partes já confirmadas com as não
  confirmadas; por seção, a nota fica onde vale.

## Consequências
- A equipe muda os textos do cardápio, Quem somos, agenda e avisos sem programador, com histórico; o gerente monta o
  almoço da semana sozinho e o site mostra na hora.
- O site passa a depender da página "Cardápio no site" para os textos do cardápio; sem leitura do painel (banco fora
  desde que subiu), usa os da versão 1.
- Avisos com data mudam o site sem publicação nova; a prévia mostra todos para conferir antes.

## Critério de aceite e evidência
- Testes contra PostgreSQL real: `packages/dominio/testes/site-cms-completo.teste.ts` (páginas novas no ar, seções
  provisórias na vitrine, modelos novos, conferência com o catálogo, catálogo só para quem edita, almoço cargo por cargo,
  prazo, produto inativo, limite, histórico, duas escolhas ao mesmo tempo, vitrine do almoço pelo papel `erp_site` sem
  autor, tabela imutável, lembrete do Google no horário, na data especial e nos Dados da casa) e
  `apps/site/testes/cms-completo.teste.ts` (escondido some do cardápio, da página, da foto e do mapa do site; destaque;
  textos do turno; prévia do cardápio; "Hoje no almoço" e o cardápio da semana sem preço; agenda sem o que passou;
  aviso só na janela e só onde deve, também 1h30 à frente e 1 h depois da saída no fuso da loja; escondido some do
  Início, do "Hoje no almoço" e dos destaques; Quem somos com a nota só nas partes provisórias). No domínio também:
  renomear o produto escondido não o traz de volta; desligar um produto de nome igual não troca qual fica escondido;
  lembrete da mudança agendada só quando entra, uma vez só. Rotas na matriz da API.
- Telas: `apps/gestao/testes-tela/site-cms-completo.spec.ts` (Almoço da semana e editores em 390, 1280 e 1440, claro e
  escuro; o gerente escolhe e o site mostra; o dono publica um aviso e a faixa aparece e some; o site em Quem somos,
  Agenda, Cardápio e Almoço corporativo), mais `site-cms.spec.ts`, `cascas.spec.ts` e `site.spec.ts`.
- Migração 0071 ida e volta testada; `infra/homologacao/ensaio-local.sh` rodado.
