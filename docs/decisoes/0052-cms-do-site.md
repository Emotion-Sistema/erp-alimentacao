# 0052: painel do site, o CMS base (E25.4)

- Data: 09/12/2026
- Status: aceita (construída na `feat/e25-4-cms`; hipóteses H1 a H12 a confirmar com o responsável)
- Assunto da sessão: E25.4, CMS base do site emotionjf.com.br (RC-07 §4 e §7)
- Complementa: decisão 0040 (site a partir do protótipo v20), 0011 (matriz), 0022 (foto do produto), 0042 (layout)

## Contexto
- Pedido do responsável (18/11/2026, RC-07 §4): tudo o que aparece no site se configura num painel, sem programador,
  dentro da gestão (mesmo login, mesmo banco). Confirmado: editam dono, administrador e gerente geral; publicam dono e
  administrador. Depois da decisão 0041, o "gerente geral" de então é o cargo `gerente` (não sócio); os dois sócios
  têm o mesmo poder.
- RC-07 §7 divide o CMS em duas partes. **E25.4, CMS base:** páginas, blocos, textos, fotos, menu, rascunho, prévia,
  publicar, agendar, versões, editor x publicador. **E25.5, CMS completo:** avisos com data, cardápio no site, "Hoje
  no almoço" (S2), Quem somos (missão, visão, valores, história), agenda (S7), lembrete do Google (S4), P11.
- Até aqui o conteúdo do site estava num arquivo só, `apps/site/app/conteudo.ts`, com o que é provisório marcado
  (decisão 0040). Avaliações, pessoas fictícias e números de exemplo já não estavam no site (E25.1).
- O site lê o banco só pela vitrine, com o papel `erp_site` só de leitura (E25.2). Fotos ficam no banco (E22).

## Decisão
1. **Modelos e campos.** Cada página do site tem um modelo (o desenho fica no código do site, igual ao protótipo v20)
   e o modelo diz o que a equipe muda: textos, fotos com texto alternativo, links, listas e grupos que se repetem
   (`packages/dominio/src/site-cms-comum.ts`, `MODELOS`). As partes de cima de cada modelo são as **seções**: a unidade
   do selo "provisório" e do "o que mudou".
   - Páginas fixas: Dados da casa, menu e rodapé (`geral`), Início, Para empresas, as 3 páginas de serviço, Visite,
     Perguntas e Política de privacidade.
   - **Página livre** (evento, campanha, aviso): título, busca do Google e blocos (texto, foto, galeria, cartões,
     perguntas, botão), na ordem que a equipe escolher. Fica em `emotionjf.com.br/<endereço>`.
   - **Marcas** no texto: `{nome}`, `{cidade}`, `{bairro}`, `{rua}`, `{estado}`, `{ano}`, `{lugares}` (do mapa das mesas,
     nunca digitado), `{prazo_coffee_break}`, `{prazo_almoco}`, `{prazo_noite}`, `{guarda_dos_dados}`. O site troca na
     hora de mostrar. Marca desconhecida é recusada.
2. **Nada se apaga (RC-17), migração 0069.** `site_pagina`, `site_versao` (cada gravação é a versão seguinte, inteira,
   com autor, hora e nota), `site_foto`, `site_versao_foto`, `site_publicacao` (publicar ou tirar do ar, agora ou
   agendado), `site_publicacao_cancelada`, `site_pedido_publicacao`, `site_pedido_devolvido` e `site_previa`. Todas só
   de acréscimo (gatilho `recusar_alteracao` para UPDATE, DELETE e TRUNCATE nas 9). O que está no ar é a última publicação que já entrou e não foi cancelada:
   o agendamento entra sozinho, sem processo de fundo (a vitrine compara com o relógio do banco).
3. **Rascunho, prévia, publicar.**
   - Salvar rascunho grava uma versão nova. Pode faltar coisa (campo vazio, foto sem escolher): o trabalho pela metade
     fica salvo. Tamanho, formato, marcas, links e letras invisíveis são conferidos sempre.
   - **Duas pessoas editando:** quem salva diz de qual versão partiu; se outra pessoa salvou depois, o servidor recusa
     com o nome e a hora ("Abrir a versão nova"). A trava é a linha da página (`FOR UPDATE`) e o par (página, número)
     é único: ao mesmo tempo, só uma das gravações passa.
   - **Voltar para esta versão** grava uma versão nova igual à escolhida; depois se publica como qualquer outra.
   - **Prévia:** link secreto de 30 minutos (`/previa/<link>` no site), numa janela do tamanho do celular (390 px) ou
     numa aba (computador). O banco guarda só o resumo sha256 do link; o site lê o rascunho por funções que exigem o
     link (`site_ler_previa`, `site_fotos_da_previa`, `site_foto_da_previa`). A página da prévia não entra no Google
     nem fica guardada (no-store, noindex) e tem a faixa "Prévia". **A prévia não disputa com o site** (revisão):
     tem uma conexão própria com o banco (a vitrine tem 2 e as fotos 1; a prévia, 1 só dela) e um limite próprio no
     proxy, 30 pedidos por minuto por endereço (`SITE_LIMITE_DA_PREVIA_POR_MINUTO`), além do limite geral do site.
   - **Conferência antes de publicar** (também antes de pedir e de abrir a prévia): impedem a foto sem texto
     alternativo, a foto fora da biblioteca, o link para página que não está no ar e o campo obrigatório vazio. Só avisam
     as partes provisórias, palavras de exemplo ("exemplo", "provisório", "teste") e título longo para o celular. A
     gaveta de publicar mostra o que muda no site em relação ao que está no ar.
   - **Selo de provisório em produção** (revisão): com `ERP_AMBIENTE=producao`, versão com selo de provisório não é
     publicada nem agendada (a conferência impede e diz quais partes). Fora de produção (homologação, desenvolvimento),
     só avisa. A conferência do `conferir:producao` (item 9) continua valendo antes de o site ir ao domínio.
   - **Agendar:** de 1 minuto a 180 dias à frente; cancelar só antes de entrar (o banco também confere). A hora digitada
     vai como está ("2026-12-24T18:00") e o servidor a lê **no fuso da unidade** (Juiz de Fora), nunca no do aparelho.
   - Página livre sai do ar (e pode voltar); as fixas não saem (são o desenho do site). **Tirar do ar é recusado
     enquanto houver link para a página** numa página no ar (o menu está nos Dados da casa) ou numa versão agendada que
     ainda vai entrar; a mensagem diz quais páginas. E a conferência não deixa publicar link para uma página livre que
     tem a saída do ar agendada.
     **Limite registrado:** a conferência vale na hora de publicar ou agendar. Se depois disso uma página com link
     agendado sair do ar por outro caminho que não passe por aqui (não existe hoje), o link quebraria; e uma versão
     agendada só pode ter link para página livre que JÁ está no ar no momento de agendar.
   - **Cancelar agendamento e devolver pedido ao mesmo tempo** (revisão): a página é travada antes de ler a situação;
     o segundo recebe "já foi cancelado"/"já foi devolvido", nunca erro técnico (e a chave única, se chegar a ela, vira a
     mesma mensagem). **Pedido já publicado não é devolvido**, nem o pedido trocado por um mais novo (devolve-se o
     mais novo).
4. **Quem pode** (matriz, decisão 0011): `site.editar` = sócios, administrador e gerente (grava rascunho, prévia, pede
   a publicação, cria página livre, envia foto); `site.publicar` = sócios e administrador (publica, agenda, tira do ar,
   cancela agendamento, devolve pedido e **tira o selo de provisório**). Cada rota confere no servidor; a recusa vai
   para a auditoria; cada ação gravada também.
5. **Editor x publicador:** o pedido de publicação avisa no sino quem publica (`site.pedido_publicacao`); quem publica
   devolve com o motivo (aviso para quem pediu, `site.pedido_devolvido`) ou publica (aviso `site.publicada`). O pedido
   fecha sozinho quando a versão, ou uma mais nova, é publicada.
6. **Fotos** (mesmo caminho da foto do produto, decisão 0022): conferidas pelos bytes (JPEG, PNG ou WebP), até 8 MB,
   lado menor de 300 px, proporção até 4:1, refeitas em WebP (lado maior 1200 px, até 1 MB) **sem EXIF nem GPS** e
   guardadas no banco. Código = 20 letras do sha256 (a mesma foto enviada de novo é a mesma). A descrição é o texto
   alternativo sugerido. As 14 fotos que vieram com o site continuam como arquivo do site (`apps/site/public/fotos`) e
   entram na biblioteca pelo nome (um teste confere o sha256 de cada uma).
   **Cache de `/site-foto/<código>`** (revisão): o endereço é o resumo do arquivo, então o mesmo endereço é sempre a
   mesma foto (nunca outra) e não precisa de versão no endereço. O que precisa é poder SUMIR: a foto que sai do site
   (ex.: a pessoa retira a autorização de imagem, E25.6) deixa de ser servida em até 1 minuto (só sai foto de versão no
   ar) e o navegador guarda por no máximo **1 hora** (`public, max-age=3600` com ETag; antes era 1 ano, `immutable`).
   O endereço não muda quando a foto sai; quem já baixou pode ter a cópia por até 1 hora.
7. **O site lê do painel pela vitrine.** O papel `erp_site` lê só `vitrine_site_pagina` (páginas no ar: chave, modelo,
   endereço, número da versão, conteúdo, `tem_provisorio`, quando entrou) e `vitrine_site_foto` (só fotos de versões no
   ar). Nunca rascunho, agendada, autor, nota, pedido ou id. O site confere de novo cada página com o modelo (página que
   não passa fica de fora, com uma linha no registro). Memória de até 30 s: o que é publicado aparece em até 1 minuto.
   Banco fora: a última leitura boa; sem nenhuma desde que o site subiu, as páginas avisam "sendo atualizada" e o topo
   e o rodapé usam os Dados da casa da versão 1.
8. **Conteúdo inicial = versão 1, sem inventar nada.** A migração 0069 grava o conteúdo que estava em `conteudo.ts`
   como versão 1 de cada página fixa, no ar (origem "arquivo", sem autor), para o site continuar igual. As seções que o
   arquivo marcava PROVISÓRIO ficam com o selo de provisório (só quem publica tira). O espelho legível é
   `packages/dominio/src/site-cms-inicial.ts` (um teste confere que a migração e ele dizem o mesmo).
9. **Produção:** `pnpm --filter @erp/site conferir:producao` passa a ler também o painel do banco de produção
   (`DATABASE_URL_SITE`, papel `erp_site`): página no ar com selo de provisório ou marcador de exemplo impede a
   publicação. Sem a variável, falha (não dá para publicar o site sem conferir o painel). Skill `publicar` atualizada.
10. **Fica no código** (não é texto, ou vai na E25.5): horários (`SEMANA`), prazos de antecedência, texto do
    consentimento (o banco só aceita os da lista `empresa_consentimento`), horário de resposta, ligação das abas de
    pacotes com o serviço do formulário; e, para a E25.5, a história, missão, visão e valores e os textos do cardápio
    por turno (`apps/site/app/conteudo.ts`, ainda com `CONTEUDO_CONFIRMADO = false`).
11. **Na gestão:** item "Conteúdo do site" (grupo Cardápio; aplicativo Gestão). `/site`: lista padrão das páginas
    (situação: no ar, rascunho, esperando publicação, agendada, fora do ar; partes provisórias) e a aba Fotos (biblioteca
    com envio). `/site/<chave>`: edição na própria página, com o resumo fixo (situação, prévia, publicar, histórico) e o
    rodapé "Salvar rascunho". Visual Balcão (decisões 0028 e 0042).

### Hipóteses (a confirmar com o responsável)
- **H1** O `gerente` (não sócio) edita e pede a publicação, mas não publica; o sócio gerente publica (decisão 0041).
- **H2** O conteúdo de `conteudo.ts` entrou como versão 1 já publicada (é o mesmo que já estava na homologação), com o
  selo de provisório onde era provisório. Nada de exemplo virou "confirmado".
- **H3** O endereço da página livre não muda depois de criado (link compartilhado não quebra). Para outro endereço,
  cria-se outra página.
- **H4** Só a página livre sai do ar; as fixas sempre ficam (dá para mudar o conteúdo delas).
- **H5** A prévia vale 30 minutos; "no celular" é uma janela de 390 px.
- **H6** Tirar o selo de provisório é de quem publica (quem confirma o texto com o responsável).
- **H7** O menu do topo é do painel (até 7 itens); o logo leva ao Início e o botão "Ver cardápio" fica fixo.
- **H8** Os títulos das faixas do desenho ("Antes de vir", "Como funciona", "Bom saber antes de pedir") seguem fixos;
  o título principal de cada página e todo o texto das faixas são do painel.
- **H9** Banco fora desde que o site subiu: as páginas avisam "sendo atualizada" (como o cardápio) em vez de mostrar o
  texto antigo do arquivo.
- **H10** A ordem de itens e blocos muda com Subir e Descer (teclado e toque); arrastar fica para depois.
- **H11** Fotos do site com as regras da foto do produto e lado menor de 300 px.
- **H12** As 14 fotos que vieram com o site ficam como arquivo do site (não copiadas para o banco); as enviadas ficam no
  banco e entram no backup.

### Fica para a E25.5 (RC-07 §7)
> Feito na E25.5 (decisão 0054): avisos com data, cardápio no site, "Hoje no almoço" e o cardápio da semana, agenda,
> Quem somos e o lembrete do Google. O resto desta lista segue para depois (ver a 0054).

Avisos e campanhas com data de entrar e sair; cardápio no site (esconder produto só do site, destaque, foto do site,
texto da categoria, textos por turno); "Hoje no almoço" (S2) e o cardápio da semana (P11); agenda (S7); Quem somos
(missão, visão, valores, história, compromissos); lembrete "atualize no Google" (S4); imagem de compartilhar por página;
formulários (texto de agradecimento, campos opcionais); textos legais com data da versão; aparência (faixa clara,
creme ou escura).

## Alternativas descartadas
- **CMS de fora (serviço pago ou outro sistema):** o RC-07 pede o painel dentro da gestão, mesmo login e mesmo banco.
- **O site ler o rascunho direto:** o papel do site passaria a ver tudo o que ainda não foi publicado. A prévia por
  link secreto e funções que exigem o link mantém o site só com o que está no ar.
- **Prévia dentro da gestão num quadro (iframe):** o Caddy da homologação manda `X-Frame-Options: DENY` em tudo; mudar
  isso abriria o site para ser posto em quadro. A janela do tamanho do celular mostra o site de verdade.
- **Copiar o conteúdo para o banco por um programa ao subir:** dependeria de quem sobe o sistema; a migração grava a
  versão 1 em todo lugar (desenvolvimento, CI, homologação, produção) do mesmo jeito.
- **Editor de texto livre (HTML):** abriria caminho para quebrar o desenho e o contraste conferidos; os campos do
  modelo mantêm o protótipo v20.

## Consequências
- A equipe muda textos, fotos e páginas sem programador, com histórico e sem perder nada.
- Mudança no desenho de uma página (campo novo) exige mudar o modelo e o componente do site juntos, com migração que
  grava a versão nova do conteúdo quando o campo for obrigatório.
- Todas as páginas do site passaram a ser feitas a cada visita (leitura em memória de 30 s), como o cardápio.
- O `conteudo.ts` encolheu: só as regras e o que vai na E25.5.

## Critério de aceite e evidência
- Testes contra PostgreSQL real: `packages/dominio/testes/site-cms.teste.ts` (permissão cargo por cargo, versão e
  conflito também ao mesmo tempo, publicar, agendar, cancelar, voltar para versão, vitrine sem rascunho, prévia só com o
  link, fotos sem EXIF/GPS e recusadas fora do formato, selo de provisório, pedido e devolução com aviso) e
  `apps/site/testes/cms.teste.ts` (o site mostra o publicado, rascunho só na prévia, foto só no ar, banco fora, limite
  de pedidos nas rotas novas). Rotas na matriz da API (`apps/gestao/testes/matriz-api.teste.ts`).
- Telas: `apps/gestao/testes-tela/site-cms.spec.ts` (gestão e site em 390, 1280 e 1440, claro e escuro; criar, prévia,
  publicar, duas pessoas editando), mais `cascas.spec.ts` e `site.spec.ts`.
- Nada vai ao domínio real sem "Publique tudo" e o `conferir:producao` passando (selo de provisório no painel impede).
