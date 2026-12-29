# 0077: A porta da TV de retirada (pareamento, fila estreita e limite)

- Data: 26/12/2026
- Status: aceita em parte. O plano "senha para todos" (S1 a S6, D1 a D8) foi aprovado pelo responsável em 26/12/2026. As
  hipóteses H1 a H5 abaixo aguardam o "ok" dele.
- Assunto da sessão: ideia 28, "senha para todo pedido e fila visível", PR 4 (T4 real, parte 1). Plano:
  `cerebro/frentes/plano-senha-para-todos.md`.

## Contexto
**Fato:** a TV de retirada (a tela Preparando e Pronto do app do totem, `apps/totem/app/painel`) está pronta, mas usa dados
de exemplo: `escolherFonteDoPainel` (`apps/totem/fonte/index.ts`) sempre devolve a fonte fictícia. A decisão 0066 pede que a
fonte real tire a unidade **do aparelho pareado** (molde da T1a), nunca do endereço da página, e que a senha fique no
máximo 5 minutos no Pronto (decisão do responsável de 25/12/2026).

**Fato:** o único jeito que o sistema tem de dar identidade a um aparelho da casa sem pessoa logada é o do totem (migração
0118): cadastro e código de uso único pela gestão, pareamento em duas etapas no banco, token só pelo resumo, revogação. A
estação da cozinha é cadastrada com uma pessoa logada no próprio tablet, o que não serve para uma TV na parede.

**Fato:** o papel do app do totem (`erp_totem`) não lê as senhas (`pedido_senha`) nem os toques da cozinha
(`producao_item_evento`). A leitura que a gestão já tem (`senhasDoDiaNoPainel`, `pedido-origem.ts`) traz o primeiro nome e
não tem a etapa.

Este PR cria só a **porta segura**. Ligar a tela à fonte real é o PR 5a.

## Decisão
### 1. A TV é um aparelho pareado no molde do totem, com tabelas e cookie próprios
- Migração **0157**: `painel_tv` (a TV, por unidade), `painel_tv_codigo` e `painel_tv_tentativa`, com as mesmas regras e os
  mesmos números da 0118: código de 10 caracteres sem 0, O, 1, I nem L, que vale 10 minutos pelo relógio do banco e serve
  uma vez só; "Gerar outro código" encerra o anterior; o banco guarda só o sal e o resumo do código e o resumo do token;
  pareamento em duas etapas (`painel_pareamento_tentar` e `painel_pareamento_usar`, em transações separadas, a segunda só
  com o mesmo resumo do token); 10 tentativas por IP a cada 10 minutos, sem IP recusada, 20 erros em 15 minutos só avisam
  (aviso `painel.pareamento_erros`), teto de 500 em 15 minutos; a TV revogada perde o acesso na hora e não volta; nada se
  apaga (RC-17).
- **Por que tabelas próprias, e não uma coluna "tipo" no totem:** o token da TV não pode abrir nenhuma porta do totem
  (cardápio, pedido, Pix, conta do app), e o do totem não abre a fila. A TV fica na parede, à vista de todos: quem tirar o
  cookie dela só consegue a fila de senhas. Também não mexe em nenhuma função do totem que já existe (a volta da 0157 é só
  tirar o que ela criou; o teste confere que as funções do totem não mudam).
- O cookie da TV é **outro**: `__Host-erp_tv` (HttpOnly, Secure, SameSite=Strict, caminho "/"), não o `__Host-erp_totem`.
- O autor técnico das tentativas que não batem com nenhum código e das recusas de acesso é o do totem (`sistema.totem`): o
  app da TV é o do totem.

### 2. Quem pode (ação nova `tvs.gerenciar`)
- Cadastrar a TV, gerar o código, ver e revogar: `tvs.gerenciar`, com a sessão da própria pessoa (não o tablet da
  cozinha), só na unidade do cargo ativo (H1).
- Por enquanto só pela API da gestão: `GET` e `POST /api/tvs`, `POST /api/tvs/[id]/codigo`, `POST /api/tvs/[id]/revogar`.
  A tela (em Configurações) entra com a TV ligada (PR 5a).
- No app do totem: `POST /api/painel/parear` (`{ "codigo": "ABCDE-FGHJK" }`; responde só `{ nome }` e o cookie; origem
  conferida; corpo pequeno; 10 por minuto por IP antes do banco, e o limite de verdade no banco).

### 3. A fila: a função estreita `painel_fila`
- `painel_fila(resumo do token)`, SECURITY DEFINER, caminho de busca fixo, STABLE (só lê, nem auditoria). Confere a TV pelo
  resumo do token (pareada e não revogada; senão, erro 42501 e nada sai) e lê **só a unidade dela, no dia dela** (o fuso da
  unidade, o mesmo dia da senha). Só o papel `erp_totem` a executa; nem a gestão, nem o worker, nem a loja, nem o PUBLIC.
- **Devolve só cinco colunas:** `senha` (o número do dia), `situacao` (`preparando` ou `pronto`), `pronto_em` (a hora em
  que ficou pronta, para os 5 minutos), `modo` (`aqui` ou `levar`) e `origem` (`totem`, `app` ou `balcao`; o símbolo da
  H96 e do PR 5b). **Nada** de nome (nem com a escolha do PR 3; o nome entra depois), itens, valores, telefone, mesa (entra no
  PR 6), número de pedido ou de qualquer linha interna. O número da senha é a chave do cartão na tela (não se repete no dia
  da unidade). O tipo de produção não vai: a tela não usa (H4).
- **Quem entra:** as senhas do dia da unidade da TV de pedido para comer aqui ou levar (`pedido.tipo` balcão ou retirada),
  ainda não encerrado (`pedido_fim`) e ainda não entregue pela casa em todas as rodadas enviadas (a mesma regra das
  retiradas, `entregasDasRodadas`: o "Entregue" da rodada, o "Entregue" de tudo, ou de cada área quando a rodada é retirada
  em partes). A entrega da loja online nunca entra (ela nem tem senha; a função confere mesmo assim).
- **A situação vem da produção:** o último toque que vale (não é "desfeito" nem foi desfeito) de cada item que passa pela
  produção, que ainda vale (não tirado do pedido) e cuja rodada a casa ainda não entregou (a rodada entregue não segura a
  situação; revisão do PR 4, L2). Cada item está pronto **para o cliente** pela mesma regra das retiradas
  (`areasDasRodadas`, `retiradas.ts`): na cafeteria, "pronto" ou "enviado"; na cozinha, "enviado" (a comida subiu) ou, só
  na unidade **sem Elevador** (nenhuma estação valendo na tela "elevador"), também "pronto". Com o Elevador, o "pronto" na
  chapa ainda não chegou ao balcão (revisão do PR 4, B1). Todos prontos: `pronto`, com a hora do último desses toques (com o
  Elevador, a da subida); senão, `preparando` (recebido, na fila e em preparo, tudo no Preparando). Pedido sem nada pendente
  na produção fica pronto desde a senha (H2).
- **Paridade:** as duas regras repetidas no banco (as entregas e o pronto de cada área) têm um teste que compara, pedido a
  pedido, a fila com `entregasDosPedidos` e `areasDasRodadas`, com e sem Elevador: se uma mudar sem a outra, o teste falha.
- **5 minutos no Pronto:** a função não devolve o pronto há mais de 5 minutos, pelo relógio do banco
  (`MINUTOS_DA_SENHA_NO_PRONTO`, igual ao `MINUTOS_NO_PRONTO` da tela).
- **Ordem:** Preparando pela hora da senha (a mais antiga primeiro); Pronto pela hora do pronto (a mais recente primeiro).
- **Tetos** contra resposta enorme num dia anormal (a cozinha que esquece de tocar "Pronto"): as 150 senhas mais antigas em
  preparo e as 50 prontas mais recentes (H3).
- O domínio (`filaDaTv`, `packages/dominio/src/paineis-tv.ts`) formata a senha ("047"), separa as duas colunas e manda a
  hora do servidor (`lidoEm`, na mesma consulta), para a tela comparar com `prontoEm` sem confiar no relógio da TV.

### 4. A rota da fila e o limite
- `GET /api/painel/fila` no app do totem. Sem o cookie da TV: limite por IP **antes do banco** (60 por minuto, à parte do
  limite do totem). Com o cookie: `exigirTv` (TV revogada, token inventado ou de outra unidade do servidor,
  `ERP_TOTEM_UNIDADE`: recusada e registrada, com teto de 20 registros por motivo a cada 10 minutos, como o totem), depois o
  limite **por TV**, e só então a leitura. A resposta sai sem cache e fora da busca; o erro, sem detalhe interno.
- **O limite (H5):** a TV vai perguntar a cada **5 segundos** (12 por minuto; `PAINEL_PERGUNTA_A_CADA_SEGUNDOS`). O limite é
  **30 por minuto por TV**: dá folga para recarregar a página e para a rede que segura e depois manda tudo junto, sem deixar
  uma TV com defeito martelar o banco. O fusível de todas as TVs somadas é **1.500 por minuto** (50 TVs no ritmo normal).
  Por TV e não por IP: todos os aparelhos da loja saem pelo mesmo IP, e um estranho no wi-fi não pode apagar as TVs.
- Custo no banco: uma busca da TV pelo índice do token e uma leitura das senhas do dia da unidade (índice único por unidade,
  dia e número) com os toques de cada item (índice por item). Com 2 TVs a cada 5 s, são 24 leituras por minuto.

### Hipóteses (para o "ok" do responsável)
- **H1** Quem cuida das TVs (`tvs.gerenciar`): os mesmos do totem (H35 da 0066): **os sócios, o administrador e o
  programador**. O gerente (não sócio), o supervisor e o caixa, não.
- **H2** O pedido que não tem nada que passe pela cozinha (só bebida da geladeira) aparece no **Pronto desde a senha** (e
  sai em 5 minutos ou quando entregue).
- **H3** Tetos da fila: 150 no Preparando e 50 no Pronto (a tela já se ajusta; H98 e H99 da 0066).
- **H4** O tipo de produção não vai para a TV (não é usado); a etapa "Recebido" aparece como "Preparando".
- **H5** A TV pergunta a cada 5 segundos; o limite é 30 por minuto por TV e 1.500 por minuto somando todas.

## Alternativas descartadas
- **Uma coluna "tipo" (totem ou TV) na tabela do totem:** menos código, mas o token da TV passaria por `exigirTotem` e por
  toda função do totem que só confere o token, e cada uma teria de ganhar o filtro (hoje e em todo PR futuro). Também
  mexeria na vigia do "totem sem sinal" (a TV que não bate viraria alerta).
- **A TV como estação da cozinha:** a estação nasce com uma pessoa logada no próprio aparelho; a TV não tem teclado de
  verdade nem deve ter sessão de ninguém.
- **Um endereço secreto na página da TV (sem pareamento):** o endereço vaza em histórico e foto; não dá para revogar só
  aquela TV; a unidade viria do endereço (o que a 0066 proíbe).
- **Ler as tabelas direto pelo papel `erp_totem`:** daria ao servidor do totem a leitura das senhas e da cozinha inteiras.
  A função estreita devolve só o que a TV mostra.
- **Gravar a "última conexão" da TV a cada leitura:** a função ficaria de escrita a cada 5 segundos. O "TV sem sinal", se
  for querido, vem num PR próprio.

## Consequências
- O token da TV só abre a fila de senhas da unidade dela; o do totem não abre a fila.
- Para a TV mostrar dados reais falta o PR 5a: a tela de pareamento da TV no app, a fonte real (`/api/painel/fila` a cada
  5 s) e a tela da gestão para cadastrar e revogar as TVs.
- O PR 3 (nome na TV por escolha) e o PR 6 (mesa no Pronto) vão acrescentar colunas à fila: cada um muda a função com uma
  migração própria e o revisor confere de novo o que sai.
- Custo de manutenção: três tabelas e cinco funções a mais, cópia do molde do totem (se a regra do pareamento do totem
  mudar, a da TV deve mudar junto).

## Critério de aceite e evidência
- `packages/banco/testes/migracao-0157.teste.ts`: ida, volta e ida (as funções do totem não mudam); a hora e o prazo do
  código do banco; pareia uma vez, revoga uma vez, nada se apaga; a volta recusada com dados; as permissões dos papéis.
- `packages/dominio/testes/paineis-tv.teste.ts` (gestão no `erp_app`, TV no `erp_totem`): o pareamento uma vez só (o mesmo
  código de novo; 5 TVs ao mesmo tempo com o mesmo código: só 1); o código trocado e vencido; o limite por IP; os códigos
  por pessoa; cada cargo da matriz; o gestor de outra unidade; a TV de outra unidade; a TV revogada (também no meio do
  caminho); o token inventado (com o teto da auditoria); o token do totem que não abre a TV e o da TV que não abre o totem;
  os papéis; a forma da função (cinco colunas, SECURITY DEFINER, caminho fixo, STABLE).
- `packages/dominio/testes/painel-fila.teste.ts` (banco só do arquivo): o Elevador (o "pronto" da chapa fica no Preparando;
  o "enviado" vai para o Pronto), a rodada entregue que não segura, a paridade com o TypeScript, o nome na TV marcado que
  não sai, quem entra e quem sai, a situação pela cozinha (toque
  desfeito, item tirado do pedido, um item ainda na fila), a hora do pronto, os 5 minutos, a ordem, o modo e a origem
  (balcão, totem, app; a entrega fora), só a unidade e o dia da TV, e a resposta sem nome, itens, valores, mesa ou número de
  pedido.
- `apps/totem/testes/painel-rotas.teste.ts`: o pareamento pela rota (cookie e recusas), a fila pela rota (401, 403, sem cache),
  o limite por TV (30 por minuto) e sem cookie por IP (60 por minuto, antes do banco), sem detalhe interno.
- `apps/gestao/testes/matriz-api.teste.ts`: as 4 rotas novas, cada cargo.

## Adendo: a TV ligada ao sistema (PR 5a do plano da senha, 26/12/2026)
Branch `feat/tv-ligada`. **Sem migração**: a porta (0157) já tinha tudo o que a TV e a gestão precisam.

- **A fonte real do painel** (`apps/totem/fonte/painel-servidor.ts`): `GET /api/painel/fila` a cada 5 s (o
  `PAINEL_PERGUNTA_A_CADA_SEGUNDOS`, com o qual o limite da rota foi dimensionado; a fonte não importa o domínio e um teste
  confere que os dois batem), a hora do servidor (`lidoEm`) no relógio do topo, e a tradução para as telas do painel sem nome
  e sem mesa (a fila não devolve nenhum dos dois). Cartão fora do formato fica de fora (não derruba a TV). Escolhida pela
  mesma regra de montagem do totem (`NEXT_PUBLIC_TOTEM_FONTE=servidor`, ou `?fonte=servidor` na montagem de exemplo). O PR
  639 (`fonte/montagem.ts`) troca essa regra pela função dele; quem juntar por último leva a linha do painel para ela e
  atualiza a H202 da 0066 (com a montagem da fonte do servidor, a homologação passa a ter a TV real, que mostra "TV desligada
  do sistema" até ser pareada).
- **A fila na TV:** senha só com números, de 3 a 5 (o teto do dia no banco); a repetida (na mesma coluna ou nas duas) aparece
  uma vez só. A tela de parear tem o desenho da TV deitada (duas colunas, letra grande, nada rola).
- **"TV desligada do sistema"** (sem dado interno: nem o nome da TV, nem a mensagem do servidor): a resposta 401 (não
  pareada, revogada, token inventado) e 403 (de outra unidade), e a falta de resposta do sistema por mais de 2 minutos. A
  tela tira as senhas (nada de senha velha) e mostra o link "Parear esta TV" (`/painel/parear`).
- **A tela de parear a TV** (`/painel/parear` no app do totem): o código de 10 caracteres (hífen, espaço e minúsculas
  aceitos; o servidor confere), a mensagem do servidor na recusa, e o painel logo depois de parear.
- **A gestão** (Configurações): a seção dos totens passa a se chamar **"Totens e TVs"**, com a tela nova **"TVs de senhas"**
  (`tvs.gerenciar`; o mesmo molde da tela dos totens: lista com a situação na palavra, a gaveta "Parear TV" com o código
  mostrado uma vez, "Gerar outro código" e "Revogar" com confirmação). As rotas são as do PR 4 (`/api/tvs`). Nenhuma aba nova
  no menu: a tela de Configurações já está nele, e `ACOES_DAS_CONFIGURACOES` ganha `tvs.gerenciar` sozinha.

### Hipóteses (para o "ok" do responsável)
- **H6** Sem resposta do sistema por **2 minutos**, a TV deixa de mostrar as senhas e diz "TV desligada do sistema" (antes
  disso, só o aviso "Sem conexão" no topo, com as senhas). Ela volta sozinha quando a conexão volta. Vale só na TV ligada ao
  sistema (a de exemplo continua como era). Os 2 minutos contam pelo relógio que só anda para a frente (acertar a hora da TV
  não muda a conta), e a conta zera quando o sistema responde, também com o 401 ou o 403. O 429 ("muitas perguntas") não é
  "sem resposta": a TV mantém as senhas, sem o aviso, e pergunta de novo em um minuto.
- **H7** A TV não pareada ou revogada pergunta de novo **a cada minuto** (e não a cada 5 s): não enche o registro de recusas.
  Desligada assim, uma resposta com erro (429, 409, 5xx) não a faz voltar aos 5 s: só a fila respondida a liga de novo.
- **H8** As TVs ficam em Configurações, na seção "Totens e TVs" (e não numa seção própria), porque são o mesmo tipo de
  aparelho da casa, no mesmo app, cuidado pelas mesmas pessoas (H1).
- **H9** O "Acompanhe pelo celular" do app do totem continua o de exemplo: o de verdade é o link da loja (decisão 0076); o QR
  do totem passa a apontar para ele no PR 8.

## Adendo (27/12/2026): a mesa no Pronto (PR 6 do plano da senha; S2 e D5)
Branch `feat/tv-mesa`, migração **0162**. Aprovado pelo responsável em 26/12/2026: "mesa sem senha ('Mesa 12' na TV)" (S2) e "mesa e
bancada só no Pronto, sem nome" (D5).

- **A fila** (`painel_fila`) ganha duas colunas: `mesa` (o código da mesa no mapa da loja) e `mesa_numero` (o número que a casa
  gravou; nulo: vale o do mapa). O pedido de **mesa** (a comanda, que não tem senha) da unidade da TV, aberto e com rodada
  enviada, entra pela **mesma regra** das senhas (a produção, o Elevador, a rodada já entregue que não segura, os 5 minutos no
  Pronto; sai quando a casa entrega todas as rodadas enviadas ou o pedido termina), mas **só sai no Pronto**. As linhas das
  senhas não mudam (mesa nula). O retorno mudou de forma: a função foi apagada e criada de novo, com as mesmas permissões (só o
  `erp_totem`) e a mesma segurança; a volta da 0162 repõe a da 0157 letra por letra. Nenhuma tabela muda.
- **A resposta à TV** ganha `mesas: [{ mesa, prontoEm }]`, à parte das senhas: **só o número** da mesa (de 1 a 999) e a hora do
  pronto. O servidor da TV troca o código pelo número (o gravado, ou o do mapa `MESAS_DA_LOJA`, a regra de "Número das mesas");
  a TV nunca recebe o código interno, o nome, os itens, os valores nem o número do pedido.
- **Na TV**: o cartão "Mesa 12" no Pronto, junto das senhas, na ordem da hora do pronto ("Mesa" pequeno, o número grande, e a
  etiqueta "O atendente leva até a mesa"; no cartão enxuto, o número e "Mesa"). Nunca no Preparando.

### Hipóteses (para o "ok" do responsável)
- **H10** A mesa aparece **só quando fica pronta**, pelos **5 minutos** do Pronto ou até a casa marcar a rodada como **entregue**
  (o "Entregue" da comanda), pela mesma regra das senhas (com o Elevador, só quando a comida sobe). Nunca no Preparando.
- **H11** **Cada rodada nova** que fica pronta faz a mesa **voltar** ao Pronto (com a hora do último toque). A mesa tem **um cartão
  só**, mesmo com várias pessoas pedindo pelo QR da mesa (o pedido da mesa é um só).
- **H12** O cartão da mesa diz "**O atendente leva até a mesa**", sem símbolo de origem (nem do QR, nem da equipe), e entra com o
  mesmo "plim" e a mesma animação das senhas.
- **H13** A mesa escolhida **no totem** (o "Comer aqui" com mesa, H90 a H94 da 0066) e a **bancada** (H97) ainda **não** vão para a
  TV: o pedido do totem ainda não grava o lugar (fica para o PR do banco da H94). A bancada não tem comanda própria (não é mesa do
  mapa). Quando o pedido do totem gravar o lugar, a senha ganha a etiqueta da mesa pelo mesmo caminho.
- **H14** O número que aparece é o da casa (o gravado em "Número das mesas", ou o do mapa); **mesa sem número** (código fora do mapa
  e sem número gravado) fica fora da TV. O mesmo número aparece uma vez só.

## Adendo (28/12/2026): os leves do revisor na mesa do Pronto (PR 665; migração 0171)
Branch `fix/tv-mesa-leves`, migração **0171** (só a função `painel_fila`, mesmo retorno, mesma segurança e as mesmas permissões:
só o `erp_totem` executa; a volta repõe a da 0162 letra por letra).

- **O custo (L1).** A busca da mesa lia o `pedido` e o `pedido_fim` inteiros a cada 5 s por TV (com 40 mil comandas fictícias
  encerradas, de 14 a 24 ms por chamada, e crescendo com o histórico). Agora a função junta antes, pelo índice das rodadas
  enviadas (`pedido_rodada_enviada_em`, 0056), os pedidos com alguma rodada enviada nas **últimas 12 horas**, e lê o pedido e o
  `pedido_fim` só pela chave (menos de 1 ms com os mesmos dados). Consequência: a rodada que fica pronta mais de 12 horas
  depois de enviada não leva a mesa à TV (não acontece num dia de loja; a senha também só vale no dia).
- **A ordem na publicação (L4).** Na ida, o banco (0162 e 0171) entra antes do app; na volta, o app sai antes do banco. O app
  de antes do PR 665 não convive com a 0162 (mostra um cartão "null" por mesa pronta). Em produção, a volta do banco **não** é
  pelo `pnpm banco:reverter` (ele recusa com `NODE_ENV=production` e desfaz sempre a última migração aplicada, levando junto
  as que entraram entre a 0162 e a 0171): conserta-se para a frente com uma migração nova ou, se não der, a volta é manual e
  só da função, pela skill `migracao-segura`. O `.down.sql` da 0171 (que repõe a da 0162) vale nos testes e na homologação.
  Registrado na skill `publicar`.

### Hipóteses (para o "ok" do responsável)
- **H15** **Rodada nova com a anterior pronta e não entregue:** a mesa **sai** da TV até a rodada nova ficar pronta, e volta
  com a hora do toque novo. É a mesma regra das senhas (o pedido só está pronto quando tudo o que ainda não foi entregue está
  pronto). Quem já levou a 1ª rodada à mesa marca "Entregue" na comanda; aí a 1ª não conta mais.
- **H16** **Rodada nova só de bebida** (ou de item que não vai à produção): conta como **pronta no envio**. A hora do pronto da
  mesa é a mais nova entre o último toque da produção e o envio dessa rodada; assim a mesa volta ao Pronto por 5 minutos a cada
  rodada nova (H11), mesmo com a anterior pronta há mais de 5 minutos e não entregue. Antes, nesse caso, valia a hora do toque
  antigo e a mesa não voltava (com a anterior entregue, já voltava). As senhas não mudam: a senha sem toque continua com a hora
  da senha. **Caso raro, aceito:** a rodada nova com **todos** os itens da cozinha cancelados passa a contar como "sem
  produção" (pronta no envio), e a mesa pode voltar ao Pronto por até 5 minutos sem nada novo a levar. Sai sozinha nos 5
  minutos (ou com o "Entregue"), e não vale complicar a regra por isso (revisão do PR 677).

## Adendo (28/12/2026): o papel da senha do balcão em 80 mm (plano da senha para todos, PR 9)
Branch `feat/senha-impressa-balcao`, **sem migração**. Fecha o "QR do comprovante do balcão" que o PR 8 deixou para cá (D8:
comprovante impresso pelo caixa).

- **Onde fica o botão.** "Imprimir senha" aparece (1) no pedido de balcão ou retirada aberto no Novo pedido, depois do 1º envio
  à cozinha (é quando a senha nasce, 0155), para o atendente e quem lança; (2) na conta do pedido no caixa (Receber), ao lado da
  senha ("Senha 047"). O botão abre a página `/imprimir-senha?pedido=N` numa aba nova (sem casca; linha 72 da 0042) e a impressão
  do navegador abre sozinha uma vez. Na tela ficam "Imprimir de novo" e "Fechar"; no papel, não.
- **O que sai no papel:** "SUA SENHA", a senha bem grande, o tipo ("Comer aqui (balcão)" ou "Para levar (retirada)"), o dia e a
  hora em que a senha nasceu (fuso da unidade), o QR do Acompanhe e a frase "Aponte a câmera e acompanhe a sua senha pelo
  celular." Sem a chave do Acompanhe ou com o link vencido: sem QR, com "Acompanhe a sua senha na TV da loja.". **Nada** de nome,
  itens, observação ou valores (D8), nem o link em texto.
- **A regra (`packages/dominio/src/senha-impressa.ts`, `senhaParaImprimir`).** Quem pode é quem já vê a comanda (`pedidos.lancar`
  ou `pedidos.ver_todos`, a mesma regra de `verPedido`): mesma unidade; pedido fechado só para quem vê todos (o caixa, o
  supervisor). Mesa, delivery, outra unidade ou inexistente: "não encontrado". Sem senha ainda: "ainda não tem senha". Só lê: a
  senha é a do pedido, o link é o de `linkDoAcompanhe` (um por pedido, sempre o mesmo). Grava só a linha da auditoria
  (`pedido.senha_impressa`, com quem imprimiu e se saiu com QR; nunca o segredo) e, na 1ª vez, o sal do link. **Imprimir de novo
  não gera nova senha, novo ticket de cozinha, nova rodada, evento da outbox nem baixa de estoque (RC-01)**: testado contra
  PostgreSQL real, em sequência e 6 ao mesmo tempo (`packages/dominio/testes/senha-impressa.teste.ts`, com duas sabotagens que
  ficaram vermelhas).
- **A rota:** `GET /api/pedidos/senha?id=N` (na matriz da API), recusa vinda de outro site (ela grava a auditoria); devolve a
  senha, o tipo, o dia, a hora e o QR já desenhado (SVG feito no servidor), nunca o segredo em texto. A conta do caixa
  (`verConta`) passou a trazer a `senha` (só para o botão; não entra em conta nenhuma).
- **O papel:** CSS `@page { size: 80mm 135mm; margin: 0 }` (o conteúdo mede uns 120 mm: folga de mais de 8 mm, conferida no teste de tela, também com a senha de 4 algarismos), folha de 72 mm (a área que as impressoras de 80 mm costumam
  imprimir), preto no branco sempre (também no tema escuro), senha com 26 mm de altura (17 mm de 1000 em diante), QR de 40 mm.
- **Limite honesto: testado só pela impressão do Chrome em PDF de 80 mm; a impressora térmica da loja precisa ser conferida
  pelo responsável.** Nenhuma compatibilidade com impressora específica é afirmada.
- **Passo a passo no Chrome (para o responsável conferir na impressora do caixa):** 1. toque "Imprimir senha"; 2. na janela de
  impressão do Chrome, em "Destino", escolha a impressora do caixa; 3. em "Mais definições": "Tamanho do papel" no rolo de 80 mm
  (o nome muda conforme a impressora), "Margens: Nenhuma", "Escala: Padrão" e **desmarque "Cabeçalhos e rodapés"**; 4. Imprimir.
  O Chrome guarda essas escolhas para as próximas vezes.

### Hipóteses (para o "ok" do responsável)
- **H17** O tipo no papel segue o que a TV já mostra (H160 da 0066): o pedido "Balcão" sai como **"Comer aqui (balcão)"** e a
  "Retirada" como **"Para levar (retirada)"**.
- **H18** **Sem impressão automática por enquanto:** o papel sai quando a pessoa toca "Imprimir senha" (no pedido ou no caixa), e o
  Chrome pede a confirmação da impressão. Imprimir sem perguntar exige ligar o Chrome do caixa num modo próprio (impressão
  silenciosa), que depende do aparelho e da impressora da loja; fica para quando a impressora for definida (como no totem).
- **H19** No papel vão o **dia e a hora em que a senha nasceu** (o 1º envio à cozinha), e não a hora da impressão: a reimpressão
  sai igual à primeira.
- **H20** Cada impressão fica na **auditoria** (quem e quando), para saber quem reimprimiu uma senha.

## Adendo (28/12/2026): o aviso "Senha 047 pronta" no celular (plano da senha para todos, PR 10; S6 e D8)
Branch `feat/senha-aviso-celular`, **migrações 0173 e 0174**. Revisor: superfície pública e LGPD. Nenhum serviço pago novo, nenhuma chave
nova: o mesmo Web Push e o mesmo par VAPID da E28 (decisão 0071; `ERP_WEB_PUSH_CHAVE_*`, só no cofre).

- **Quem já recebia (antes deste PR):** só quem pediu pelo **app** e tocou "Avisar no celular" na página do pedido
  (`/pedido/<segredo>`, 0071): "Pedido de Ana: pronto para retirada". **Quem não recebia:** o balcão, o totem e quem só tinha o
  link do Acompanhe (0076), que não tem conta nem nome.
- **Agora, no Acompanhe** (`/acompanhe/<segredo>`, o QR do papel do balcão e da tela final do totem): enquanto o pedido está na
  fila ou preparando, o cartão **"Aviso no celular"** com o botão **"Avisar no celular"** (a permissão do navegador só no toque;
  sem suporte, o cartão não aparece; no iPhone sem o aplicativo na Tela de Início, só a explicação). Quando a senha fica
  **Pronta** (a MESMA leitura da página: `situacaoNoAcompanhe`), o worker manda **um** aviso: título "E-MOTION", texto
  **"Senha 047 pronta"**. Nada de nome, itens, valores, observação, mesa ou número do pedido (teste confere o texto e a lista
  fechada de campos). O toque abre o Acompanhe (o aparelho guarda a ligação "inscrição -> link"; o banco nunca tem o segredo).
- **No app:** o aviso que já existia leva a senha: **"Pedido de Ana: senha 047 pronta para retirada"** (só o pedido do app com
  senha do dia, 0147; o resto do texto da 0071 não muda).
- **Uma vez só** (idempotência): um aviso por inscrição, com chave única no banco (`acompanhe_aviso_envio`, sem contar o
  "superado"). Voltas repetidas, quatro voltas ao mesmo tempo, o reinício e o "pronto" desfeito e refeito depois do aviso não
  repetem; o "pronto" desfeito ANTES do envio vira "superado" (não sai) e sai uma vez quando fica pronto de novo. Testado contra
  PostgreSQL real (`packages/dominio/testes/acompanhe-avisos.teste.ts`), com duas sabotagens que ficaram vermelhas (sem a chave
  única: 3 avisos nas voltas juntas; sem a conferência na hora de enviar: o aviso sai depois do "desfazer").
- **O que fica guardado e por quanto tempo (LGPD):** a inscrição guarda o pedido, o endereço do servidor de push do navegador,
  as duas chaves públicas do aparelho e o resumo do endereço. **Termina** quando o aviso sai ("avisado"), quando o pedido é
  entregue, fechado ou cancelado, quando o servidor de push diz que a inscrição não existe (404/410), quando a pessoa toca
  "Parar o aviso", quando o aviso desiste ou vence sem sair, ou quando o link vence (a regra única `pedido_acompanhe_vale`: no máximo a meia-noite do dia da senha, no fuso
  da unidade). Terminada, o worker apaga na mesma volta (5 s) o endereço, as chaves **e o resumo**; ficam só o pedido, a hora e
  o motivo (RC-17: a linha não se apaga).
- **Banco e permissões:** a loja só pelas funções estreitas `acompanhe_aviso_ligar` e `acompanhe_aviso_parar` (SECURITY DEFINER,
  pelo resumo do segredo do link; errado ou vencido: a mesma resposta 404 do Acompanhe); não lê nem grava as tabelas. A gestão
  não tem acesso. O worker lê, termina e esvazia (não cria inscrição) e cria e anda os envios. No máximo 5 aparelhos por pedido ao mesmo tempo e 20 inscrições no total.
- **Rotas públicas:** `POST /api/loja/acompanhe/<segredo>/avisos` e `.../avisos/parar`, Origin obrigatório e da própria loja,
  limite próprio (`acompanheAvisos`: 20 por minuto por IP, 10 por código, fusível 3.000), corpo de até 4 KB.
- **Nunca propaganda:** o texto é fixo (só a senha) e só nasce do "pronto" de um pedido em que a pessoa tocou "Avisar"; a
  inscrição acaba com o pedido. Campanhas continuam só pelo Clube (parte 6), com a chave geral.
- **RC-01:** nada disso mexe em baixa, ticket, pagamento, senha, entrega ou fim do pedido (teste confere as contagens).

- **Revisão do PR 684 (aprovado, com os leves corrigidos no mesmo PR):**
  - **L1 (LGPD):** o aviso que desiste (5xx até a última tentativa) ou vence (15 min sem sair) também encerra a inscrição
    (motivo novo `nao_entregue` na 0173), e o endereço e as chaves saem na mesma volta. Antes ficavam até o fim do pedido.
  - **L2 (tela):** quando o pedido passa da espera, a ligação guardada no aparelho fica marcada como usada: numa rodada nova o
    cartão volta a oferecer "Avisar no celular" (a H21), e o toque no aviso ainda abre o Acompanhe.
  - **L3:** além dos 5 aparelhos ao mesmo tempo, no máximo **20 inscrições por pedido** no total (ligar e parar em sequência).
  - **L4:** teste chama `acompanhe_aviso_ligar` e `acompanhe_aviso_parar` direto, no papel da loja, com o link vencido: recusam.
  - **L5:** a Privacidade do site ganhou a seção **"Avisos no celular"** (migração **0174**, texto provisório para o jurídico,
    espelho `PRIVACIDADE_AVISOS_NO_CELULAR`): o que é guardado (sem nome), para quê, por quanto tempo e como parar. O texto da
    Privacidade mora no banco do site (CMS); a migração publica uma versão nova a partir da que está no ar.

### Hipóteses (para o "ok" do responsável)
- **H21** **Um aviso só, no Pronto.** O Acompanhe não avisa "na fila" nem "preparando" (o app continua com as etapas dele, 0071):
  quem está no balcão ou no totem só precisa saber quando buscar. Pedido com mais de uma rodada (a mesma senha, D3): o aviso sai
  no primeiro "Pronto"; uma rodada nova depois disso só avisa se a pessoa tocar "Avisar no celular" de novo (a TV e o
  Acompanhe mostram).
- **H22** **No app, a senha entra no aviso de pronto para retirada** ("Pedido de Ana: senha 047 pronta para retirada"), mantendo o
  primeiro nome aprovado na H3 da 0071. Se preferir o mesmo texto do Acompanhe, sem nome ("Senha 047 pronta"), é uma linha.
- **H23** **O aviso vale 15 minutos** no servidor de push (o celular desligado mais que isso não recebe aviso velho) e tenta de
  novo em 15 s, 1 min e 5 min (4 tentativas). Passou de 15 min sem sair: desiste (a pessoa já viu na TV ou foi chamada).
- **H24** **Mesmo aparelho nas duas páginas:** quem pediu pelo app e ligou o aviso no link do pedido E no Acompanhe recebe os
  dois avisos (um de cada). É raro (o app não mostra o QR do Acompanhe) e fica assim.
- **H25** **Sem conferir "o aviso ainda está ligado?" ao reabrir a página** (o link do app confere, 0071): o Acompanhe guarda no
  aparelho que ligou e mostra "Aviso ligado"; se o servidor de push recusou a inscrição no meio, a pessoa não recebe o aviso e
  continua vendo a senha na página e na TV. Menos uma rota pública.
- **Pendente (como na 0071):** conferir num Android de verdade e num iPhone com o aplicativo instalado, na homologação, que o aviso
  chega e que o toque abre o Acompanhe (os testes daqui usam um servidor de push falso).
