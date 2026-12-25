# 0066: totens de autoatendimento como novo ponto de venda do canal loja

- Data: 16/12/2026
- Status: **aceita** (H1 a H34 aprovadas). **Construção autorizada pelo responsável em 25/12/2026**, pelo chat principal; plano e passagem em `cerebro/frentes/totens-passagem.md`. **H1 a H10 APROVADAS pelo responsável (16/12/2026); H11 a H16 (adendo) APROVADAS (18/12/2026); H17 a H23 (sobremesa agora ou depois) APROVADAS (22/12/2026).** H24 a H34 (padrão alto, pesquisa de mercado) APROVADAS (22/12/2026). A escolha da maquininha
  integrada (adquirente, modalidade e aparelho) e a forma de entregar a nota no totem aguardam o dono e o contador.
- Assunto da sessão: auditoria do sistema e arquitetura dos totens (ideia nº 20; RC-03, linha "Totem de autoatendimento")

A auditoria completa, com as evidências (arquivo, função, tabela, linha), está em `cerebro/frentes/totens.md`.

## Contexto
Fatos (lidos no código em 15/12/2026, `main` em 3d01812):
- Não existe código de totem. O RC-03 já previa "Totem de autoatendimento: pedido e pagamento na loja", como Evolução.
  O roteiro E01 a E36 não tem etapa para ele.
- O pedido do salão é **pós-pago**: vai à cozinha antes do Pago, e a conta paga trava o pedido (`pedidos.ts:187`).
- Só o pedido online é **pago antes do preparo**: `pagarPedidoOnline` (`loja-pagamento.ts:156`) recalcula tudo no
  servidor, confere o total visto, reserva o estoque e cria `loja_pedido` e `loja_pagamento`. A confirmação autenticada do
  provedor (`tratarPagamentoOnlineNaTrx`, :607) chama `enviarRodadaNaTrx`: baixa única, tickets e outbox. O gatilho do
  banco `loja_rodada_so_com_pagamento` (migração 0077) vale para todo pedido com linha em `loja_pedido`. Há devolução
  automática (`loja-estorno.ts`) e o estado "incerto" do cartão.
- Esse caminho está preso ao delivery: grava `canal='delivery'` fixo (`loja-pagamento.ts:234`), usa preço, horário e
  margem do delivery e limita por telefone, conta e IP.
- `pedido.canal` aceita só `loja` e `delivery`, e `pedido.tipo` só `mesa`, `balcao` e `retirada` (migração 0031).
  Criar um canal novo mexe em cerca de 6 restrições do banco, na função `situacao_de_venda` e em cerca de 30 pontos de
  código.
- No canal `loja`, o supervisor pode liberar a venda sem saldo (`pedidos.ts:421,600`). O delivery é rígido.
- A porta de cartão (`cartao-provedor.ts`) é só de cartão online tokenizado no navegador. Não há maquininha integrada,
  TEF nem terminal Android de pagamento. Também não há provedor real: Pix, cartão e nota fiscal só têm simulador.
- O único aparelho com identidade é o tablet da cozinha (`estacao`, token com resumo, revogável, `tipo='cozinha'`).
  Nenhum aparelho tem "última conexão".
- Pagamento sem caixa (online) não entra em `fin_lancamento` e não existe conciliação com o provedor.
- Estoque, produto e ficha não têm unidade: o sistema é de uma loja só.
- Não há senha numérica para chamar o cliente, painel de retirada nem impressão de comprovante (só `window.print()`).

Hipóteses: H1 a H10, abaixo.

## Decisão
1. O totem é um **novo ponto de venda do canal `loja`**, e não um sistema à parte nem um canal novo: mesmos preços,
   horários, cardápio e estoque da loja física (H1, H2).
2. O pedido do totem usa o **motor de "pagar antes do preparo" da loja online, generalizado**: um campo
   `ponto_de_venda` (`online` | `totem`) e `totem_id` em `loja_pedido`; o canal do pedido vem do ponto (`delivery` no
   online, `loja` no totem). Assim o totem herda a chave do carrinho, a reserva, a confirmação só pelo provedor, a baixa
   única, o gatilho do banco, a devolução automática e a tela Devoluções online. Nada disso é copiado.
3. No totem **não existe liberação sem saldo**: ele é rígido como o delivery (não há pessoa ao lado).
4. **App próprio `apps/totem`** (RC-03: uma experiência por função), só de tela: tela cheia, toque, letra grande. Ele não
   calcula preço nem decide nada. Papel de banco próprio **`erp_totem`**, gerado como o `erp_loja` em `papeis-regras.ts`.
5. **Identidade do aparelho** no molde da estação da cozinha: cadastro, pareamento pelo gerente logado, token com resumo
   no banco, revogação, batimento e alerta "totem sem sinal". Autor técnico `sistema.totem`. Limites por aparelho, não por
   IP (todos os totens saem pelo mesmo IP).
6. **Porta nova `ProvedorCartaoPresencial`**, separada da porta de cartão online: iniciar cobrança num terminal pareado,
   consultar, cancelar ou desfazer, aviso autenticado. A modalidade (pela nuvem ou TEF/SDK local) só se escolhe depois da
   documentação oficial e do contrato do adquirente; nada é presumido (CLAUDE.md: não inventar API nem compatibilidade).
   Dado de cartão nunca toca o servidor.
7. **Pix** usa a porta, a rota de aviso e a conferência do worker que já existem; o QR Code aparece na tela do totem.
8. **Sem internet, o totem não vende** ("Indisponível no momento"). A decisão do estoque e a confirmação do pagamento
   moram no servidor.
9. **Senha diária por unidade** para chamar o cliente, mostrada na tela final e, depois, no painel de retirada (TV).
10. Pagamentos sem caixa (online e totem) entram no financeiro e na conciliação numa construção única, que serve os dois.

### Hipóteses (para o "ok")
- **H1** O totem usa o mesmo preço da loja (sem preço próprio).
- **H2** O totem usa os mesmos horários de venda da loja.
- **H3** O totem oferece "Comer aqui" (`tipo='balcao'`) e "Levar" (`tipo='retirada'`).
- **H4** Pede só o nome para chamar, opcional; sem conta, sem histórico e sem cadastro no totem (aparelho compartilhado).
  **Revista em 16/12/2026 pelo pedido do responsável (ideia nº 21): veja o adendo "Totem ligado à conta do app".**
- **H5** Sem desconto de funcionário e sem convênio no totem na primeira versão (ficam para depois, pelo código de uso
  único da 0061). **Revista em 16/12/2026 (ideia nº 21): descontos e pontos da conta valem no totem; só o convênio fica
  fora.**
- **H6** Sem internet, o totem não vende.
- **H7** "Vende no totem" por produto, ligado por padrão para o que vende na loja.
- **H8** Inatividade: o carrinho zera depois de 90 segundos sem toque, com aviso de 15 segundos antes.
- **H9** Quem entrega o pedido do totem é o atendente (marca Entregue), como no salão; o pedido fecha com Pago + Entregue.
- **H10** Primeira versão só com Pix; o cartão entra quando houver adquirente escolhido e aparelho testado na loja (RC-04).

## Alternativas descartadas
- **Canal novo `totem`**: cerca de 6 restrições do banco, a função `situacao_de_venda` e cerca de 30 pontos de código.
  Só compensa se o totem precisar de preço ou horário próprios (H1 e H2 dizem que não). Fica como caminho se isso mudar.
- **Tabelas próprias `totem_pedido` e `totem_pagamento`**: duplicariam a máquina de estados do pagamento e os gatilhos, a
  parte mais delicada do sistema, revista pelo revisor em várias rodadas.
- **Totem como terminal do caixa** (`caixa_terminal`): a sessão de caixa exige operador humano e fundo de troco.
- **Totem dentro do `apps/loja`**: misturaria aparelho da casa com público da internet; desligar um afetaria o outro.
- **Venda sem internet**: contraria o RC-01 e o RC-09 (estoque e pagamento decididos no servidor).

## Consequências
- Benefício: o totem nasce com as garantias do pedido online (uma baixa, só vai à cozinha pago, devolução automática) e
  com a disponibilidade real do RC-09.
- Custo: generalizar `pagarPedidoOnline` e as telas que supõem "pedido online = delivery" (por exemplo, as contas abertas
  do caixa filtram `canal='loja'` em `caixa-conta.ts:350` e passariam a mostrar os pedidos do totem). Precisa de testes
  contra PostgreSQL real e do revisor.
- Dependências: Pix real (E19 parte 2, Itaú), adquirente e aparelho para cartão, emissor fiscal real (E20 parte 2),
  produção no ar (E23), financeiro dos pagamentos sem caixa e conciliação (E30).
- Riscos: o navegador não imprime em silêncio nem fala com maquininha USB; pode ser preciso um aplicativo nativo ou agente
  local no totem (RC-03: nativo só com periférico). Modo quiosque e travamento do Android precisam do aparelho exato.
- Fases propostas (T0 a T8) em `cerebro/frentes/totens.md`. Regra do projeto: a generalização do pagamento e a porta do
  cartão presencial vão em PRs separados, cada um com o revisor.

## Critério de aceite e evidência
- Pedido do totem só vai à cozinha com o pagamento confirmado pelo provedor, com uma baixa, mesmo com aviso repetido,
  toque duplo e pedidos simultâneos do caixa, do delivery e do totem (testes contra PostgreSQL real, skill
  `teste-idempotencia-estoque`).
- Totem revogado não lista cardápio nem cria pedido; totem sem sinal gera alerta aos gerentes.
- Relatório de vendas e histórico separam o que veio do totem.
- Teste na loja com o aparelho exato do totem e da maquininha, registrado (RC-04).

## Adendo (16/12/2026): totem ligado à conta do app do cliente (ideia nº 21, proposta)
Pedido do responsável: "o totem conversar diretamente com o app da empresa: o cliente que apontar o QR Code pode fazer o
pedido no app ou no totem, já conectado nos dois na conta dele, e os pontos e descontos valem da mesma forma. Somente
convênios ficam de fora."

Fatos (código em `main`, 8ff1543):
- O app do cliente é o `apps/loja` (RC-21: "um aplicativo só"). A conta é `cliente_conta` com os dados em
  `cliente_dados`; entra por código de 6 dígitos no e-mail; sessão `cliente_sessao` (só o resumo do segredo, cookie de
  90 dias) (migração 0070; `cliente-conta.ts`). O envio real do e-mail ainda não existe (só simulador,
  `cliente-codigo-envio.ts`).
- O desconto da conta já é calculado num lugar só, `descontoDaConta` (`cliente-conta.ts:556`), e **já tem a opção
  `{ convenio: false }`**: o totem usa a mesma função sem convênio. Vale o maior desconto (ideias 10 e 12).
- O pedido online já guarda a conta (`loja_pedido.conta_id`, migração 0074).
- O Clube só tem as regras (migração 0018). `descontoDoClube` existe, mas nenhum pedido o usa; **não existe saldo de
  pontos** em lugar nenhum. Histórico de pedidos na conta também não existe (fica para a E28).
- Precedentes de "ligar dois aparelhos" sem senha: QR da mesa (código sorteado, só o resumo no banco, troca ao gerar de
  novo; `mesa-qr.ts`), código de uso único (0061) e aprovação pelo celular (E18).

Proposta:
1. **Entrar com o celular:** a tela inicial do totem mostra um QR Code que muda a cada uso (código sorteado, vale 2
   minutos e uma vez só, só o resumo no banco, preso àquele totem). O cliente aponta a câmera; o app abre "Conectar ao
   Totem 2 como Ana?". Com o toque, o servidor liga a sessão do totem à conta. Quem não tem conta faz o cadastro no
   próprio celular, no mesmo passo. Nada se digita no totem.
2. **Carrinho único no servidor:** o carrinho da sessão do totem fica no servidor; o totem e o celular mostram o mesmo
   carrinho e os dois podem mexer e pagar (no totem: QR do Pix ou maquininha; no celular: Pix ou cartão online, que já
   existem). O pedido continua sendo do totem: canal `loja`, preço e horário da loja, retirada no balcão. O delivery do
   app segue como é (preço e horário do delivery).
3. **Desconto:** `descontoDaConta(..., { convenio: false })` mais o desconto do Clube como terceiro candidato, valendo o
   maior. Funcionário com a conta ligada (0061) tem o desconto dele, como no delivery.
4. **Pontos:** um só registro de pontos por conta (lançamento quando o pagamento é confirmado, compensatório na
   devolução), o mesmo para app, totem e mesa. É o Clube do RC-21, construído uma vez.
5. **Depois do pedido:** o celular mostra a senha, a etapa e o "pronto" (acompanhamento da E28); o cliente não precisa
   ficar perto do totem.
6. **Desligar:** botão "Sair" no totem e no celular; sai sozinho ao pagar, ao cancelar e por inatividade. O totem mostra
   só o primeiro nome e os pontos; nunca e-mail, telefone, CPF ou endereço.

Alternativas descartadas: digitar e-mail e código no totem (lento e expõe o e-mail na tela); o totem ler um QR do
celular com câmera (depende de câmera no totem e de print do QR).

Consequências: o totem passa a depender da conta do cliente (envio real do e-mail), do Clube (pontos e desconto, com
as respostas pendentes do responsável desde 19/11/2026) e do acompanhamento da E28. Riscos: funcionário emprestar o
celular para o desconto (o mesmo risco aceito no delivery); alguém apontar o QR de um totem em uso (o QR some depois do
primeiro uso e o totem mostra o nome conectado, com "Sair").

Hipóteses do adendo (para o "ok"): **H11** QR que muda a cada uso, 2 minutos, uma vez. **H12** Carrinho único no
servidor; pedido começado no totem é sempre do totem (preço da loja), mesmo pago no celular. **H13** No totem vale
desconto de funcionário (conta ligada) e do Clube, o maior deles; convênio nunca. **H14** Pontos em todo pagamento
confirmado da conta, em qualquer canal. **H15** O totem mostra só o primeiro nome e os pontos. **H16** Desliga ao pagar,
cancelar, tocar "Sair" ou 90 segundos sem toque.

## Análises de 16/12/2026 (sem construir nada, a pedido do responsável)
- **Totem sem app e sem CPF:** é o modelo aprovado (H4). "Tenho o app (ganhar pontos)" é um botão opcional; sem conta,
  paga por Pix ou cartão, recebe a senha, sem pontos nem desconto. CPF na nota, se o contador pedir, é digitado só para
  aquela nota, sem cadastro.
- **Totem na sorveteria com a balança do self-service (ideia nº 22):** possível na técnica, **travado pela franquia**:
  pelo RC-11 o sorvete é vendido no Mollsales (obrigatório pela 60 Sabores) e este sistema não vende, não controla o
  estoque nem emite a nota do sorvete. Precisa da autorização da franqueadora e do contador (quem emite a nota). Se
  liberar, dois caminhos, ambos só com o modelo exato testado (RC-04): (a) balança que imprime etiqueta com código de
  barras de peso e preço, lida pelo totem (leitor ou câmera); (b) balança ligada ao totem por agente local, sem ficar na
  internet. Regras de metrologia (Inmetro) a confirmar; nada presumido. Pontos a resolver: controle de saída no
  autoatendimento e compra misturada (café + sorvete) se a nota ou o pagamento tiverem de ser separados. Até lá, o totem
  vende só os produtos da E-MOTION.
- **Clube:** só os sócios mudam, e cada troca vale daqui para frente (adendo da decisão 0024; RC-21 §6).
- **18/12/2026:** H11 a H16 aprovadas ("Tudo ok"); a regra do resgate de prêmio pelo preço do dia foi confirmada (0024).
  As perguntas à franqueadora (ideia nº 22) ficam sem resposta por agora: o totem começa só com os produtos da E-MOTION.

## Adendo (22/12/2026): sobremesa agora ou depois, pelo app (ideia nº 26, proposta)
Pedido do responsável: com sobremesa junto de lanches ou porções, o cliente escolhe receber a sobremesa agora ou depois de
terminar; no app, um botão para pedir a sobremesa ou chamar o atendente. Só com o app.

Fatos (código em `main`, 7a9c5a9):
- O envio por partes já existe: cada envio é uma rodada (`pedido_rodada`), e a baixa acontece uma vez, no envio
  (`enviarRodadaNaTrx`). Mas o banco aceita **só uma rodada não enviada por pedido** (índice `pedido_rodada_uma_aberta`,
  migração 0031).
- A conta do pedido soma **só as rodadas enviadas** (`calcularConta`, `caixa-conta.ts:122`). No pedido pago antes, a
  confirmação confere conta = valor pago; com a sobremesa guardada, daria "conta mudou" e devolução automática.
- A reserva de estoque dura **no máximo 1 hora** (migração 0035). Não existe devolução parcial (0058, H4).
- O app já acompanha o pedido (E28, decisão 0068) e a mesa já tem "Chamar o atendente" com motivo (`chamarPelaMesa`,
  `mesa-qr.ts:431`). Aviso no celular com o app fechado ainda não existe (E28 parte 3).

Proposta: no "Pagar", a parte "para depois" vira uma rodada **guardada** (já paga, preço congelado, estoque reservado). A
conta passa a contar a rodada guardada, só no pedido pago antes. O toque "Pode preparar a sobremesa" no app envia a rodada
guardada (uma baixa, ticket, outbox; o toque repetido não faz nada). É regra de dinheiro e estoque: PR próprio, revisor e
testes contra PostgreSQL (toque duplo, toque junto com o prazo, falta de estoque, cancelamento).

Hipóteses (**aprovadas pelo responsável em 22/12/2026**, "Ok para tudo"): **H17** Só com a conta do app ligada; sem app, tudo vai junto. **H18** O que pode ficar para
depois é marcado por categoria (começa com Sobremesas), configurável na gestão. **H19** A sobremesa é paga junto, no
totem, e o estoque fica reservado até ir para a cozinha. **H20** No app: "Pode preparar a sobremesa", que vale uma vez, e
a previsão aparece na hora. **H21** Sem o toque em 45 minutos, a sobremesa vai sozinha para a cozinha (a reserva dura no
máximo 1 hora) e o app avisa. **H22** "Chamar o atendente" no app pede o número da mesa na primeira vez; o atendente recebe
"Mesa 12 · senha 047 · Ana". **H23** A nota sai no pagamento, com a sobremesa (confirmar com o contador).


## Adendo (22/12/2026): padrão alto, a partir da pesquisa de mercado (H24 a H34, APROVADAS em 22/12/2026)
Base: `cerebro/frentes/totens-pesquisa/reports/Totem de alto padrão no Brasil.md` (pesquisa de 22/12/2026, fontes nas
notas). Registradas a pedido do responsável ("Pode fazer os dois", 22/12/2026); o protótipo já mostra cada uma.

- **H24** O caixa humano fica sempre aberto; o totem nunca é obrigatório. (Reclamação pública de "totem obrigatório";
  a Lei Brasileira de Inclusão pede atendimento em igualdade.)
- **H25** "Chamar atendente" aparece em todas as telas do cliente e avisa a equipe (usa os avisos que já existem).
- **H26** Comprovante sempre: número do pedido na tela, nota por QR na tela (WhatsApp ou e-mail como opção) e impressão
  para quem quiser. A forma da nota depende do contador (MG permite envio eletrônico por opção do cliente).
- **H27** Acessibilidade mínima em todos os totens: modo alcance, alto contraste, letra grande, chamar atendente e
  "continuar no meu celular". Áudio com fone e teclado tátil entram quando o aparelho for escolhido (PL 6997/25 ainda não
  é lei).
- **H28** Conferência diária de tudo o que o totem recebeu contra o extrato do banco e da adquirente, com alerta de
  diferença (fase T6).
- **H29** O aviso de totem parado cobre também papel acabando, impressora parada e maquininha desligada (fase T1).
- **H30** O cardápio do totem muda com o horário: manhã com cafeteria primeiro; almoço com atalho para prato do dia e
  executivos; noite com hambúrgueres e porções. Usa os horários de venda que já existem (H2).
- **H31** No máximo duas sugestões por pedido (uma no produto, uma no fim), com "Não, obrigado" do mesmo tamanho de
  "Adicionar"; sempre uma opção leve entre as sugestões.
- **H32** Nada de reconhecimento facial; a câmera do aparelho, se houver, fica desligada (LGPD, art. 11).
- **H33** Se o piloto começar só com Pix (H10), ele acontece fora do horário do almoço.
- **H34** Os alérgenos e as informações do prato aparecem no totem antes de adicionar; quem cadastra e confere é a
  cozinha.

Também no protótipo, sem hipótese própria: "repetir meu último pedido" para quem entra pelo app (depende do histórico
da conta, E28), aviso de cozinha cheia com previsão maior e talheres/sacola perguntados só para quem leva.
- **22/12/2026, ajuste da H31 pelo responsável:** o resumo do pedido fica **sem sugestões** ("retire recomendações"). A única
  sugestão do pedido é a "Combina com" na tela do produto.

## Adendo (25/12/2026): PR T1a, o aparelho (H35 e H37, HIPÓTESES para o "ok")
Construído no PR T1a (PR 430, branch `feat/totem-t1a-aparelho`, migração **0118**), pelas regras de sempre. A H36 é a do Pix
do totem (PR 431); estas são a H35 e a **H37**. O que entrou:
- **Cadastro e pareamento pelo gerente logado** (Configurações, Totens): o nome do totem e um **código de uso único** de 10
  caracteres (sem 0, O, 1, I nem L, como o código da loja online da 0061), que vale **10 minutos** pelo relógio do banco
  (um gatilho põe a hora e o prazo; a gestão não consegue gravar um código "do futuro") e serve uma vez só; "Gerar outro
  código" encerra o anterior. O banco guarda só o sal e o resumo do código; o código aparece uma vez, na gaveta.
- **No totem** (app `apps/totem`, ligado no PR T3a): digita o código, o app sorteia o token do aparelho e chama
  `parearTotem` (domínio, `packages/dominio/src/totens.ts`), que usa duas funções estreitas do banco em transações separadas
  (`totem_pareamento_tentar` e `totem_pareamento_usar`, como a 0061: desfazer a transação não apaga tentativa). A segunda
  etapa só vale com o mesmo resumo do token da primeira: só o aparelho que começou a tentativa consegue terminá-la, e ela já
  devolve o totem pareado. O token vai no cookie `__Host-erp_totem` (HttpOnly, Secure, SameSite=Strict); o banco fica só com o
  resumo. Toda rota do totem começa por `exigirTotem(db, token, { unidadeId })`: totem revogado, token inventado ou de outra
  unidade é recusado e registrado (com o autor técnico do totem).
- **Revogar**: o aparelho perde o acesso na hora e não volta (outro aparelho é outro cadastro). Nada se apaga (RC-17). Cada
  gestor só vê, gera código e revoga os totens da unidade do cargo ativo.
- **Autor técnico `sistema.totem`** (migração 0118): nunca entra, sem senha, cargo, CPF nem matrícula; as travas da 0081
  valem para ele. É o autor das tentativas de pareamento que não batem com nenhum código e das recusas de acesso do totem.
- **Papel de banco `erp_totem`** (`permissoesDoTotem`, `papeis-regras.ts`): só as quatro funções do aparelho (parear em duas
  etapas, achar pelo token e registrar a recusa de acesso) e **nenhuma tabela**: nem a auditoria direto, nem o contador
  `limite_tentativa`. Fica **sem login** até o PR T3a (que gera `ERP_SENHA_TOTEM` no servidor). Cardápio, pedido e pagamento
  entram nos PRs seguintes.

Hipóteses (para o "ok" do responsável):
- **H35** Quem gerencia os totens (cadastrar, gerar o código, ver e revogar; ação `totens.gerenciar`): **os sócios (investidor
  e gerente), o administrador e o programador**. O gerente (não sócio), o supervisor e o caixa, não. (A passagem de 25/12
  pedia confirmar; está na matriz como hipótese.)
- **H37** Limites do pareamento (revisão do PR 430, M2, decidida pelo revisor):
  - código de 10 caracteres (31^10 combinações) que vale 10 minutos; cada pessoa gera no máximo 20 códigos por hora;
  - **por IP: 10 tentativas a cada 10 minutos**, no próprio banco (só o resumo do IP fica gravado). O item 5 da decisão pede
    limite "por aparelho, não por IP", porque todos os totens saem pelo mesmo IP; isso vale para o que vem DEPOIS do
    pareamento. **Antes de parear não existe aparelho para contar**: o pareamento é a única parte limitada por IP (é raro e
    feito por alguém da casa). **Sem o IP de quem pede, a tentativa é recusada** ("origem desconhecida");
  - **muitos erros só avisam, não bloqueiam**: 20 tentativas erradas em 15 minutos, somando todas, mandam um alerta urgente
    a quem gerencia os totens, **no máximo um por unidade a cada hora**. Bloquear todos deixaria qualquer pessoa com dois IPs
    travar o pareamento para sempre quando a rota pública abrir (T3a), e adivinhar o código já é inviável;
  - **teto contra encher a tabela**: 500 tentativas em 15 minutos, somando todas, bloqueiam novas tentativas até a janela
    passar (não é defesa do código; é só para o banco não encher);
  - a tentativa fica presa ao aparelho que a começou (o resumo do token). Quem tiver o papel do totem e chamar a segunda etapa
    com o número de outra tentativa não consegue nada: a tentativa continua esperando o dono.

## Adendo (25/12/2026): PR T2a, pagar antes do preparo (H38 a H46, HIPÓTESES para o "ok")
Construído no PR T2a (branch `feat/totem-t2a-motor`, migração **0120**), pelas regras de sempre. O que entrou:
- **Motor generalizado, sem copiar tabela:** `loja_pedido.ponto_de_venda` (`online` | `totem`) e `totem_id`. O pedido do totem usa
  as mesmas tabelas (`loja_pedido`, `loja_pagamento`), a mesma confirmação (`tratarPagamentoOnlineNaTrx`, que agora confere o
  horário do canal do pedido), o mesmo gatilho `loja_rodada_so_com_pagamento`, a mesma conferência do worker (vencido, aviso
  perdido) e a mesma devolução automática (só valor inteiro). O fluxo online não mudou (a suíte inteira passa).
- **Domínio** (`packages/dominio/src/totem-pedido.ts`): `cardapioDoTotem`, `revisarNoTotem`, `pagarNoTotem`, `situacaoNoTotem`,
  `cancelarNoTotem`. Recebem o totem já conferido por `exigirTotem` e só enxergam os pedidos daquele totem.
- **Banco (0120):** "vende no totem" no produto (ligado por padrão); o pedido do totem só nasce de totem pareado e não revogado,
  da mesma unidade, canal loja (comer aqui = balcão; levar = retirada), sem mesa, sem taxa de serviço, com o autor técnico do
  totem, só com produto "vende no totem", cada item no preço da LOJA e a soma igual ao total; sem liberação sem saldo e sem ir
  para a cozinha com falta no estoque; o caixa não marca Pago nele; o papel `erp_totem` só grava pedido do totem, nunca
  confirma pagamento e só cancela o que não foi para a cozinha. A reversão recusa se houver dado.
- **Caixa:** o pedido do totem não aparece nas contas abertas do caixa (nem conta como comanda aberta no fechamento).
  `caixa_recebimento_na_sessao` (versão da 0077) já aceita o Pago do provedor sem sessão em pedido de qualquer canal, desde que
  a cobrança do pedido esteja paga com o mesmo valor: conferido com teste (pedido canal loja, Pago sem caixa e sem pessoa).
- **App do totem:** rotas `apps/totem/app/api/totem/...` (parear, cardápio, revisar, pagar com o QR pronto, situação, cancelar),
  todas (menos o pareamento) começando por `exigirTotem`, no papel `erp_totem`; a fonte real (`fonte/servidor.ts`); a tela
  `/parear`. A fonte fictícia continua o padrão (desenvolvimento e testes de tela).
- **Gestão:** "Vende no totem" na janela do produto (aba Preço), para quem já edita o produto.

Revisão prévia (25/12/2026): o worker (`erp_worker`) confirmava o pedido do totem e parava no Clube da mesa (sem permissão):
agora o Clube da mesa só roda no pedido de mesa, com teste no papel do worker e da gestão; o papel do totem foi reduzido ao
próprio pedido (H46); o "Pagar" da loja online com a chave de um pedido do totem é recusado e o banco só aceita link de
acompanhamento de pedido online; o pedido do totem esperando o Pix não aparece nos pedidos abertos da equipe.

Hipóteses (para o "ok" do responsável):
- **H38** O "Pagar" do totem é uma porta própria (`pagarNoTotem`) sobre o mesmo motor, e não mais um parâmetro dentro do "Pagar"
  da loja online (que tem entrega, convênio, Clube e pagar na entrega, que o totem não usa): assim o online fica exatamente
  como estava. O pedido do totem retira no balcão (comer aqui ou levar) e não guarda telefone; o nome para chamar (H4) vai no
  próprio pedido.
- **H39** Autor técnico `sistema.totem` em tudo do pedido do totem (abrir, itens, reserva, envio para a cozinha, cancelar e o
  vencido). A devolução automática segue com o autor da loja online (a máquina das devoluções é uma só).
- **H40** Limites por aparelho: no máximo **2 pedidos esperando o Pix** por totem e **60 pedidos por hora** por totem (no banco,
  sob a trava do totem), mais limites por minuto por aparelho nas rotas. Na conta da hora entram os que esperam o Pix e os
  pagos; cancelado, vencido e Pix que não foi gerado NÃO contam ("Pagar" e "Cancelar" repetidos não travam o totem; quem segura
  o estoque é o limite de 2 esperando o Pix). O máximo de unidades por pedido e a parte do livre que um pedido pode reservar são
  os mesmos da Loja online (Configurações, Loja online).
- **H41** O Pix do totem vale sempre **15 minutos** (H36), sem depender da validade do Pix da loja online; a reserva dura 20
  minutos (15 mais 5 de folga para a confirmação do banco), dentro do máximo de 1 hora.
- **H42** "Cancelar" no totem pergunta antes ao provedor: se já foi pago, não cancela (o pedido vai para a cozinha); se não foi
  (ou o provedor não respondeu), encerra a cobrança e solta a reserva. Se o Pix chegar mesmo assim, o valor inteiro volta
  sozinho (devolução automática) e a gerência recebe o alerta "pedido do totem".
- **H43** "Vende no totem" começa ligado para **todos** os produtos (o totem só mostra o que também está à venda na loja agora,
  RC-09). Quem muda é quem já edita o produto (`cadastros.gerenciar`).
- **H44** Até a senha diária (PR T2b), a senha mostrada no "Pedido confirmado" é o número do pedido. **Substituída pelo PR
  T2b (H60 a H64): a tela mostra a senha do dia.**
- **H45** Até o PR T3b, o pedido do totem não tem conta do app, desconto, convênio, Clube nem troca de pontos (o banco recusa).
- **H46** O papel do totem lê, como a loja, o nome da equipe (id, nome e se está ativa: a disponibilidade lê a ficha com o nome
  de quem a gravou) e a fila da cozinha (para a previsão), **sem** dado de outras pessoas: por coluna, nada de chave do
  carrinho, IP, conta, contato, nome do pedido, observação, descrição do ticket ou Pix (txid, "copia e cola", pagamento) dos
  outros; o do próprio pedido vem por funções do banco. Grava só no próprio pedido (um gatilho recusa itens, rodadas e reservas
  de outro pedido) e nunca muda o saldo do estoque (só reserva). Nunca o login, a senha, os pagamentos, a auditoria ou o
  cadastro dos totens. O servidor do totem diz a unidade dele em `ERP_TOTEM_UNIDADE` (totem de outra unidade é recusado).
- **H47** O teto geral da reserva ("somados, os pedidos esperando o pagamento nunca reservam mais do que esta parte do livre")
  é UM só para a loja online e o totem juntos (os dois esperam o pagamento do mesmo jeito). Com os dois ligados, um pode
  ocupar a parte que o outro usaria; a casa ajusta o percentual em Configurações, Loja online.
- **H48** "Vende no totem" desligado DEPOIS do "Pagar": o pedido já feito segue (o banco confere na gravação, como o preço
  congelado do pedido online). Só os pedidos novos são recusados.
- **H49** Totem revogado entre o "Pagar" e o Pix: o pedido já pago vai para a cozinha (o dinheiro já entrou e quem confirma é o
  provedor). A revogação vale para tudo o que o aparelho pedir depois.

## Adendo (25/12/2026): PR T2b, a senha do dia e a origem "totem" (H60 a H64, HIPÓTESES para o "ok")
Construído no PR T2b (branch `feat/totem-t2b-senha`, migração **0123**), pelas regras de sempre (item 9 da decisão). O que
entrou:
- **Senha do dia por unidade** (`pedido_senha` e o contador `pedido_senha_dia`), **só no pedido do totem** (H60). O banco dá a
  senha num gatilho da confirmação do pagamento (`loja_pagamento` vira `pago`), que no totem é a mesma transação da
  liberação para a cozinha. Única por unidade e dia (`UNIQUE (unidade, dia, número)`), à prova de corrida (o contador avança
  com a trava da linha dele) e **sem pular número**: desfeita a transação, o avanço também é; pago que não foi à cozinha
  (loja fechou, faltou insumo, a conta mudou: devolução) não gasta senha. Recomeça a cada dia, no fuso da unidade
  (`unidade.fuso_horario`; a casa: America/Sao_Paulo), pelo instante do envio à cozinha; o fuso da sessão não conta. Uma vez
  por pedido, para sempre: só de inserção; o contador só avança de um em um.
- **A ordem das travas** (revisão prévia do PR T2b): a trava do contador dura até o COMMIT e por isso é a **última** da
  transação. O gatilho é adiado e fica no MESMO evento dos gatilhos do Clube (`loja_pagamento_ganha_pontos` e
  `loja_pagamento_presente_boas_vindas`, que pegam a trava `clube_pontos:<conta>`), com o nome depois deles na ordem
  alfabética (a ordem em que o PostgreSQL dispara gatilhos do mesmo evento): `loja_pagamento_senha_do_dia`. Pegar o contador
  logo depois da trava do pedido não serviria: os gatilhos do Clube viriam depois, com o contador preso. Um teste recusa
  gatilho adiado novo que dispare depois. Com o contador preso, o balcão e o delivery da unidade não esperam; só outra
  confirmação do totem da mesma unidade espera o COMMIT.
- **Quem lê**: a gestão e o worker leem a tabela (só números); a loja (papel público) não lê nada; o totem lê só a senha do
  PRÓPRIO pedido, pela função `totem_senha_do_pedido(pedido, totem)`, em `situacaoNoTotem`, depois do `exigirTotem` e da
  cobrança do aparelho. `senhaDoPedido` (domínio) não confere permissão: é para as telas internas, depois da conferência.
- **Onde aparece**: a tela final do totem (`situacaoDoPagamento` em `apps/totem/fonte/tipos.ts`; substitui a H44), o cartão
  da cozinha e do elevador ("Senha 047"), o Histórico (coluna Senha, o cartão do celular, a gaveta e o evento "Senha do dia:
  047") e, depois, o painel de retirada (T4).
- **Origem "totem"** (`ORIGEM_DO_PEDIDO`, `packages/dominio/src/pedido-origem.ts`, lê `loja_pedido.ponto_de_venda` da 0120):
  uma definição só para o Histórico (canal "Totem" no filtro e na coluna), o Relatório de vendas (linha "Totem" nas vendas por
  canal) e a tela Hoje (bloco novo "Por origem": Caixa e mesas, Totem, Delivery).

Hipóteses (para o "ok" do responsável):
- **H60** Por enquanto, **só o pedido do totem** ganha a senha do dia, na confirmação do pagamento pelo provedor (que no
  totem é a mesma transação da liberação para a cozinha). Mesa, balcão, retirada e delivery continuam como hoje. Levar a
  senha a outros canais pede o "ok" do responsável depois (decisão do chat principal na revisão do PR T2b, 25/12/2026).
- **H61** A contagem é por **unidade e dia do envio à cozinha**, no fuso da unidade: o pedido enviado às 23h59 fica com a
  senha do dia que acabava; o de 00h00, com a 001 do dia novo. Senha de pedido cancelado ou devolvido depois **não volta**
  (o próximo pega o número seguinte).
- **H62** Formato: **três algarismos** ("001" a "999"); de 1000 em diante, o número inteiro ("1000"). Sem letra nem prefixo.
  Teto técnico de 99.999 por unidade e dia (mais de uma por segundo, 24 horas): se um dia passar, a confirmação falha com um
  erro claro ("a senha do dia da unidade passou de 99999") e o pagamento cai na conferência e na devolução de sempre.
- **H63** A origem "Totem" fica **separada** do balcão e da retirada da equipe e do delivery no Histórico, no Relatório de
  vendas e na Hoje. Na Hoje, mesa, balcão e retirada da equipe aparecem juntos como **"Caixa e mesas"**; o número "Pedidos do
  salão" do supervisor não conta o totem (que aparece à parte em "Por origem"); o supervisor não vê o delivery. O
  **financeiro não ganha** a linha do totem agora: o lançamento vem do fechamento do caixa, e o pagamento do totem entra no
  T6 (item 10).
- **H64** O pedido do totem no Histórico se chama **"Totem: Ana"** (com o nome para chamar) ou **"Totem, senha 047"** (sem
  nome). Na cozinha o rótulo continua o do tipo (Balcão ou Retirada, que diz comer aqui ou levar), com a senha ao lado.
