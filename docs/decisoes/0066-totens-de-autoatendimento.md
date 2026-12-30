# 0066: totens de autoatendimento como novo ponto de venda do canal loja

- Data: 16/12/2026
- Status: **aceita** (H1 a H34 aprovadas). **Construção autorizada pelo responsável em 25/12/2026**, pelo chat principal; plano e passagem em `cerebro/frentes/totens-passagem.md`. **H1 a H10 APROVADAS pelo responsável (16/12/2026); H11 a H16 (adendo) APROVADAS (18/12/2026); H17 a H23 (sobremesa agora ou depois) APROVADAS (22/12/2026).** H24 a H34 (padrão alto, pesquisa de mercado) APROVADAS (22/12/2026). H80 a H87 (porta do cartão presencial, PR T5 parte 1) APROVADAS pelo responsável (25/12/2026, página "Andamento do ERP"). H90 a H95 (número da mesa no Comer aqui, adendo de 25/12/2026) são HIPÓTESES para o "ok". **H96 (senha do dia e símbolo do app nos pedidos do app; a construir) e H100 a H112 (conta do app no pedido do totem e pontos) APROVADAS pelo responsável em 26/12/2026** ("ok"). **A T2c (sobremesa para depois, H17 a H23) foi CANCELADA pelo responsável em 26/12/2026**; a regra das 3 fica (H161 a H165, APROVADAS pelo responsável em 26/12/2026, página Andamento do ERP; adendo de 26/12/2026). A escolha da maquininha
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
  **Ajustada em 26/12/2026 (decisão D7 do responsável): o nome vai para a equipe; na TV, só se a pessoa escolher. Veja o adendo
  "Nome na TV só por escolha".**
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
- **26/12/2026, ajuste da H31 pelo responsável:** o "Combina com" **nunca sugere sobremesa** (ver o adendo de 26/12/2026 no fim).
- **25/12/2026, H36 decidida pelo responsável ("Esperar os 15 min"):** na tela do Pix a inatividade (H8) **não conta**:
  quem está pagando no app do banco não perde o pedido. A tela espera os 15 min do próprio Pix, com "Cancelar pedido"
  sempre à mão. Depois que o Pix vence, a inatividade volta a valer (nada foi cobrado).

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
  `limite_tentativa`. Ficou **sem login** até o PR "Totem na homologação" (adendo abaixo), que passou a gerar
  `ERP_SENHA_TOTEM` no servidor. Cardápio, pedido e pagamento entram nos PRs seguintes.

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

## Adendo (25/12/2026): o totem na homologação (PR "Totem na homologação", branch `feat/totem-homologacao`)
Sem regra nova de negócio nem migração; só infraestrutura, pelas regras de sempre (decisões 0014 e 0067).
- **Endereço:** `https://totem.<domínio>`, hoje **`https://totem.187-53-114-38.sslip.io`**, com HTTPS e os cabeçalhos do Caddy
  como a gestão, a loja e o site (`noindex`, HSTS, sem `X-Powered-By`). A tela abre com a **fonte FICTÍCIA** (marca "Dados de
  exemplo"): nada do que aparece ali é real e o Pix "paga" sozinho, como no `pnpm dev`. A fonte real entra no T2a.
- **Serviço `totem`** no `infra/homologacao/compose.yml`, da mesma imagem (`pnpm build` já monta o totem), porta 3003 só na
  rede interna, com saúde do contêiner (`healthcheck`). O atualizador sobe o totem e confere a página antes de dar a versão
  por boa; se algo falha, volta tudo para a versão anterior (o Caddy traz o totem junto). A restauração do backup também o liga.
- **`ERP_SENHA_TOTEM`**: gerada **no servidor**, uma vez, em `/opt/erp/segredos/erp.env` (só root), pelo `atualizar.sh` (servidor
  que já existe) e pelo `preparar-servidor.sh` (servidor novo), como a `ERP_SENHA_LOJA`. O `papeis.ts` (no "migrar") liga o
  login do `erp_totem` com ela; o contêiner do totem recebe o endereço do banco com esse papel (nunca o do aplicativo). Nunca
  no Git, no GitHub nem no chat. No desenvolvimento e nos testes, `ERP_SENHA_TOTEM` ou a senha sorteada em `.env.site` (fora do
  Git); obras em paralelo no mesmo PostgreSQL usam a mesma, por exemplo `ERP_SENHA_TOTEM=senha-local-paralela-totem` (o papel é
  do PostgreSQL inteiro, como o `erp_loja`). O `pnpm dev` liga o login (`DATABASE_URL_TOTEM`) e o teste de tela dos totens na
  gestão pareia por ele.
- **No servidor real não há nada a fazer à mão:** quando o PR for juntado na `main` e o CI passar, o fluxo de sempre marca a
  branch `homologacao` e o atualizador do servidor (roda sozinho a cada minuto; `erp atualizar` só adianta) gera a senha,
  monta, migra e sobe o totem. Isso é a **homologação, não a produção**: nada vai para a produção sem "Publique tudo".
- **Evidência:** `ensaio-local.sh` (CI "Ensaio da homologação (Docker)"): o `erp_totem` entra com a senha do `erp.env`, executa a
  função do aparelho, não lê nem grava tabela nenhuma (cada recusa por permissão) e não entra com senha errada; o endereço do
  totem responde pelo HTTPS com os cabeçalhos e o título da tela; o contêiner fica `healthy` com o papel restrito.
  `conferir-variaveis.sh`: a senha é criada num servidor antigo e num novo. `ensaio-atualizador.sh`: a volta deixa o totem na
  versão anterior. `totem-login.teste.ts`: o login local do `erp_totem`.

## Adendo (25/12/2026): PR T1b, o batimento e o "totem sem sinal" (H50 a H54, HIPÓTESES para o "ok")
Construído no PR T1b (branch `feat/totem-t1b-batimento`, migração **0121**), pelas regras de sempre. As H35 a H49 ficam
reservadas para os outros PRs do totem. O que entrou:
- **Batida ("estou vivo")**: o totem pareado manda a batida por uma função estreita do papel do totem (`totem_batimento`,
  SECURITY DEFINER, caminho de busca fixo), com o resumo do token; o domínio começa por `exigirTotem` (totem revogado, token
  inventado ou de outra unidade: recusado e registrado) e a função confere de novo, sob a trava de leitura do totem (uma
  revogação no meio do caminho também recusa). O papel `erp_totem` continua **sem nenhuma tabela**: ganhou só esta quinta
  função. No app do totem, o relógio da batida (`apps/totem/fonte/batimento.ts`) só liga com a fonte de verdade; a fictícia
  não chama nada. A rota do app que leva a batida ao servidor entra com a fonte de verdade (PR T3a), chamando
  `registrarBatimentoDoTotem`.
- **Última conexão sem crescer o histórico (RC-17)**: uma tabela com **uma linha por totem** (`totem_conexao`), que só anda
  para a frente (gatilho: não volta no tempo, não se apaga). **Não é histórico, e por isso pode ser atualizada**: é o estado
  "quando o aparelho falou pela última vez", como um relógio. Guardar cada batida seria uma linha a cada 30 segundos por
  totem (cerca de 2.900 por dia por totem) sem nenhum fato a contar. O que é fato fica para sempre: cada episódio "sem sinal"
  (`totem_sem_sinal`: o último sinal, quando a vigia viu, quando e como acabou; só é encerrado, uma vez; nada se apaga) e os
  alertas (`aviso`, só de inserção).
- **Vigia do worker**: a cada minuto, só pela função `totem_sinal_vigiar` (o worker não lê nenhuma tabela do totem; desde a 0167,
  só o número e o nome do totem, para o aviso do Pix pago sem confirmação, adendo H270 a H274). Um
  episódio aberto por totem (índice único): duas vigias juntas não mandam dois alertas. O alerta nasce na mesma transação do
  episódio. A batida depois do começo do episódio o encerra como "voltou", com o aviso; o totem revogado com episódio aberto
  tem o episódio encerrado como "revogado", sem aviso.
- **Gestão (Configurações, Totens)**: no totem pareado, o sinal com a palavra ("Com sinal", "Sem sinal", "Esperando a
  primeira conexão") e "Última conexão: há X min", pelo relógio do servidor; a lista é lida de novo a cada minuto. A gestão
  só LÊ a última conexão; não lê os episódios.

Hipóteses (para o "ok" do responsável; a H55 veio na revisão, abaixo):
- **H50** O totem bate a cada **30 segundos**; o banco grava no máximo **uma batida a cada 20 segundos** por totem (a mais cedo
  não grava nada: o aparelho com defeito não enche o banco). **Sem batida há mais de 3 minutos** é "sem sinal".
- **H51** O alerta "Totem sem sinal" (urgente) e o aviso "Totem voltou" (informação) vão aos **gerentes** (sócio gerente e
  gerente) e a **quem gerencia os totens** (ação `totens.gerenciar`, H35: sócios, administrador e programador; a lista sai da
  matriz e muda junto com ela). Chegam mesmo a quem está fora do turno, e ficam 12 horas na caixa de quem ainda não abriu o
  aplicativo. **Um alerta por episódio**: enquanto o totem continua sem sinal, nada se repete; voltou e sumiu de novo, é outro
  episódio, com outro alerta. Sem tela de destino (o gerente não abre Configurações, Totens; o que fazer está no texto).
- **H52** **Só no horário da loja** (o da unidade, com as datas especiais), e com a loja **aberta há pelo menos 3 minutos** (quem
  liga o totem na abertura tem esse tempo). Fora do horário nenhum episódio começa. O "voltou" sai **a qualquer hora**,
  porque fecha um alerta que já saiu (o totem desligado de noite, depois de um alerta à tarde, avisa que voltou de manhã).
- **H53** **Papel, impressora e maquininha (H29)**: a batida já aceita um estado opcional desses três, mas ele é **ignorado**
  (não se grava, não avisa e não recusa a batida) até existir o aparelho escolhido e testado na loja (RC-04). Nenhuma
  compatibilidade com equipamento é presumida; um PR próprio liga isso quando houver hardware.
- **H54** Na gestão, "Sem sinal" vale pela mesma regra dos 3 minutos **a qualquer hora** (é um fato, também com a loja
  fechada); só o alerta depende do horário. O totem pareado que **nunca bateu** conta do pareamento: "Esperando a primeira
  conexão" nos 3 primeiros minutos, depois "Sem sinal".

Revisão do PR 440 (aprovado com ressalvas; ajustes na mesma branch):
- **B1, a vigia sem hora inventada**: o worker executa só `totem_sinal_vigiar()`, **sem parâmetro** (sempre a hora do banco). A
  regra mora em `totem_sinal_vigiar_em(instante)`, que **nenhum papel** executa (só a vigia e os testes, como dono do banco):
  um worker com defeito não abre episódio nem manda alerta com uma hora inventada (episódio e alerta são fatos para sempre).
- **B2, a rota da batida (para o PR T3a)**: a rota do app do totem que chama `registrarBatimentoDoTotem` precisa de **limite de
  requisições por totem e por IP** (como a loja), além do limite de 20 segundos do banco: a recusa de token inválido grava na
  auditoria e a batida faz consultas mesmo quando não grava. No banco, a batida cedo demais já é respondida por uma leitura
  **sem trava nem escrita**; só depois dos 20 segundos ela trava e grava.
- **B3, o alerta resolvido pelo sistema**: quando o totem volta, ou é revogado no meio do episódio, o alerta "Totem sem sinal"
  do episódio (e os lembretes) aparece **resolvido, com "o sistema" como autor**, na central de alertas e no sino. Nada se apaga
  nem muda no alerta: o fato é o fim do episódio (`totem_sem_sinal.fim_em`, gravado uma vez pela vigia); a gestão lê só o
  número e o fim do episódio para isso.
- **B4, o dia no texto**: "o último contato foi às 22:15" no mesmo dia; "ontem às 22:15" no dia anterior; "24/12 às 22:15" antes
  (o dia da loja). O totem que nunca bateu: "não se conectou nenhuma vez desde o pareamento, ontem às 22:15".
- **H55** (hipótese, decisão do revisor) **Lembrete do dia**: se o episódio ainda estiver aberto na **abertura seguinte da loja**
  (passados os 3 minutos de loja aberta), sai **um lembrete por dia** ("continua sem sinal"), para as mesmas pessoas, com a
  mesma prioridade (urgente). Fica registrado em `totem_sem_sinal_lembrete` (um por episódio e dia; só de inserção).

## Adendo (25/12/2026): PR T3b, primeira parte: ligar a conta do app ao totem (H70 a H77, HIPÓTESES para o "ok")
Construído na branch `feat/totem-t3b-conectar` (migração **0124**), pelas regras de sempre. **Só a conexão** (H11, H15, H16):
o desconto (H13), os pontos no pedido (H14), o carrinho único (H12) e "repetir o último pedido" ficam para os próximos PRs do
T3b. O que entrou:
- **No totem**, no início ("Onde você vai comer?"), o cartão **"Tem o app E-MOTION?"** (protótipo) com a tecla **"Tenho o
  app"**; nas outras telas, a tecla "Tenho o app" no topo leva ao início com o QR aberto. O QR traz um **código de uso único
  que vale 2 minutos e só para aquele totem** (H11); pedir outro encerra o anterior ("muda a cada uso"). Ao conectar, a tela
  **volta (ou fica) em "Onde você vai comer?"** com "Olá, Ana! Agora escolha onde vai comer"; nunca pula a escolha. O totem
  mostra **só o primeiro nome e os pontos** (H15): no cartão "Conectado ao seu app" e na tecla "Ana · 320 pts" do topo, que
  abre "Sair da sua conta?".
- **No celular**, a página `/totem` da loja (o QR leva a ela): logada, "Conectar ao Totem X?" com "Você vai entrar como Ana.
  O totem mostra só seu primeiro nome e seus pontos." e **Conectar**; depois, "Desconectar do totem". Sem login, manda entrar
  (`/entrar?volta=/totem`) e volta. Pela API da conta (`totem-previa`, `totem-conectar`, `totem-ver`, `totem-sair`), com a
  validação, o Origin obrigatório e o limite de requisições que a conta já tinha.
- **Desconecta** (H16): "Sair", 90 s sem toque (o aviso de inatividade), cancelar ("Recomeçar", "Cancelar") e pagar (o Pix
  confirmado). Toda desconexão fica registrada com hora e motivo (RC-17).
- **Banco (0124)**: os códigos do QR (só o resumo SHA-256; hora e prazo do banco) e as conexões (conta, totem, código, a sessão
  da conta que confirmou, início, último contato do totem, fim e motivo), só de inserção (o fim é gravado uma vez; nada se
  apaga). Nenhum papel lê as tabelas: o totem (`erp_totem`) só chama três funções estreitas (pedir o QR, a situação e
  desconectar, sempre pelo resumo do token do aparelho), a loja (`erp_loja`) quatro (prévia, conectar, ver a própria conexão e
  desconectar pelo celular, sempre pelo segredo da sessão da conta). **Revogar o totem desconecta na hora** (gatilho, na mesma
  transação da revogação). Código errado, vencido, já usado, trocado, de outro totem ou de totem revogado: a MESMA mensagem.
- **App do totem**: `FonteDoTotem` ganhou `qrDaConta()`, `situacaoDaConta(codigoId)` e `desconectarConta(motivo)`, feitas na
  fonte fictícia (o QR de exemplo "conecta" sozinho em 6 s como Ana, 320 pontos; `?simular=appvence|semclube|celularsai`).
  **A fonte real ainda não existe** (o app do totem ainda não fala com o servidor; a T2a não está na `main`): as rotas do
  lado do totem estão descritas no `packages/dominio/src/totem-conta.ts` e no README do app, prontas para quando o servidor do
  totem nascer (`POST /api/totem/conta/qr`, `GET /api/totem/conta?codigo=<id>`, `POST /api/totem/conta/sair`).

Hipóteses (para o "ok" do responsável):
- **H70** O código do QR é sorteado (32 bytes, impossível de adivinhar), o banco guarda só o resumo, e ele vai no endereço
  **depois do "#"** (`https://<loja>/totem#<código>`): o navegador não manda essa parte ao servidor nem a outros sites, então o
  código não fica em registro de acesso. O celular vê o nome do totem antes de confirmar.
- **H71** O QR só aparece **ao tocar "Tenho o app"** (não a cada cliente que abre o início): quem não tem app não gera código à
  toa. Aberto, ele continua valendo enquanto a pessoa navega; se o celular conectar, a tela volta para "Onde você vai comer?"
  com o pedido guardado (H12: o pedido continua sendo do totem). "Agora não" fecha e encerra o código.
- **H72** **Uma conta por totem e um totem por conta**: com conta ligada, o totem não gera outro QR ("Sair" antes); a conta que
  conecta em outro totem sai do primeiro.
- **H73** Limites: no totem, **30 QRs a cada 10 minutos por totem** (no banco; todos os totens saem pelo mesmo IP, então o
  limite é por aparelho, como pede o item 5). No celular, conectar: **20 tentativas por hora por conta** e **60 por hora por IP**
  (as erradas contam; contadas antes de conferir e fora de transação), além do limite por minuto da API da conta (20 por
  aparelho e por IP; ver a conexão, 60).
- **H74** Além das quatro da H16, desconecta sozinho: **30 minutos** de conexão no máximo; o totem que **passa 90 s sem
  perguntar** a situação (desligou ou travou: o próximo cliente nunca vê o nome do anterior); o totem que **abre de novo**; a
  **sessão da conta que acaba** (saiu no celular, venceu, conta apagada a pedido); a conta que conecta **em outro totem**; e o
  **totem revogado**.
- **H75** "Desconectar do totem" **também no celular** (adendo de 16/12, item 6: "Sair" no totem e no celular).
- **H76** Os pontos mostrados são os que **dá para trocar agora** (sem os lotes já vencidos), **nunca negativos**, e só para quem
  é **membro ativo do Clube**; sem Clube, só o primeiro nome. O primeiro nome é a primeira palavra do nome da conta (até 20
  letras).
- **H77** Sem login no celular, a página manda entrar e **guarda o código só naquela aba, por 2 minutos**; se demorar mais (o
  código do e-mail), é só apontar a câmera de novo. O texto do cartão segue o protótipo ("ganhe pontos e descontos neste
  pedido"), mas o desconto e os pontos do pedido só valem quando os próximos PRs do T3b entrarem.

Revisão do PR 442 (25/12/2026; M1 decidido pela sessão principal: corrigir já):
- **H78** **A conexão que chega ainda não vale.** O totem pergunta **"Você é Ana?"**, com **[Sou eu]** e **[Não sou eu]**. Até
  o "Sou eu": nada de nome no topo, nada de pontos, e a tela não anda (a pergunta fica por cima). "Não sou eu" desconecta
  (motivo `nao_sou_eu` gravado) e mostra um QR novo. Sem resposta em 2 minutos, a conexão acaba sozinha (`nao_confirmada`).
  Motivo: alguém na fila pode fotografar o QR e conectar a própria conta antes da pessoa que está no totem.
- **Regra para os próximos PRs do T3b (H13 e H14):** aplicar desconto ou trocar pontos de uma conta ligada ao totem **exige a
  confirmação no celular** da própria conta (além do "Sou eu" no totem), e só com a conexão confirmada (`confirmada_em`).
- A página `/totem` da loja avisa: **"Só conecte se você está na frente do totem agora."**
- O celular vê o totem por uma **referência opaca** (uuid sorteado, `totem.ref`), nunca pelo número interno.
- Na arrumação, a conexão acaba pelo que aconteceu **primeiro** (30 minutos, 90 s sem sinal ou 2 minutos sem "Sou eu"), com a
  hora em que aconteceu. "Desconectar" no celular e a conta que vai para outro totem arrumam antes, para o histórico ficar com
  o motivo real. Conectar trava a conta e depois os totens envolvidos **em ordem de número**; um impasse que ainda assim
  aconteça vira erro claro ("Tente de novo"), nunca erro 500. Se o servidor diz que o totem já tem conta, a tela do totem
  assume a conta (com a pergunta da H78) em vez de mostrar só o erro.
- **25/12/2026, T4 decidido pelo responsável ("Aceito as duas"):** a senha fica no máximo **5 minutos** na coluna
  "Pronto" da TV de retirada se ninguém der baixa no balcão (`MINUTOS_NO_PRONTO = 5`, `apps/totem/fonte/painel.ts`).


## Adendo (25/12/2026): PR T2a, pagar antes do preparo (H38 a H49 e H56 a H58, HIPÓTESES para o "ok")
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
- **H40** Limites por aparelho: no máximo **2 pedidos esperando o Pix** por totem (no código e também no banco) e **60 pedidos
  por hora** por totem (só no código, contado sob a trava do totem), mais limites por minuto por aparelho nas rotas. Na conta da hora entram os que esperam o Pix e os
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
- **H44** Até a senha diária (PR T2b), a senha mostrada no "Pedido confirmado" é o número do pedido. **Substituída pelo PR T2b
  (H60 a H64): a tela mostra a senha do dia.**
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

2ª revisão (25/12/2026), com o papel `erp_totem` de verdade: o banco agora confere cada item do pedido do totem contra o
cardápio da LOJA (`totem_preco_do_item`, a mesma conta da 0078 com os preços da loja: um item a R$ 0,01 é recusado); todo
pedido que o papel do totem abre tem de virar pedido do totem na mesma transação (nada de pedido "fantasma"); o papel do totem
nunca muda o estado da rodada (o envio para a cozinha é da gestão e do worker) e só mexe em pedido do totem, ou no que nasceu
na própria transação; o item do estoque que ele cria nasce vazio; no máximo 2 cobranças esperando o Pix por totem também no
banco; a cobrança só é lida com o resumo do token do próprio totem; sem os textos livres da equipe (motivo da pausa,
observação do estoque, valores da contagem). O servidor do totem falha fechado sem `ERP_TOTEM_UNIDADE` válida (e na produção
ela é obrigatória).

3ª revisão (25/12/2026), de novo com o papel `erp_totem`: o preço por variação (tamanho, adicional no mínimo e no máximo do
grupo, combo com acréscimo, opção de outra parte, parte faltando) tem teste no banco; a versão do preço gravada no item tem de
ser igual à remontada pelo banco, com os nomes (a equipe vê no detalhe o que o cliente pagou); a reserva segue a H56 abaixo; o
autor é sempre `sistema.totem` (item, rodada, histórico da rodada, reserva e fim da reserva) e o horário é o do banco; o totem
só solta a reserva depois de a cobrança deixar de esperar o Pix; fora de READ COMMITTED o totem não grava; o totem não lê a
chave dos lançamentos. Na homologação, `ERP_TOTEM_UNIDADE` vem do `erp.env` ou é a única unidade da casa (o `atualizar.sh` para
se houver mais de uma), e o servidor do totem não sobe se a unidade não existir. As hipóteses extras do T2a, que eram H50 a H52,
viraram **H56 a H58** (a H50 a H55 são do T1b).

4ª revisão (25/12/2026): a reserva só no "Pagar" (o pedido que espera o Pix não reserva de novo), o Pix do totem com prazo de
no máximo 16 minutos no banco, e a rodada e o item do totem gravados por coluna, sem os horários (H56 e H58 com o pior caso).

Mais hipóteses (para o "ok"):
- **H56** A linha da reserva que o papel do totem grava (quanto de cada insumo) NÃO é conferida no banco contra a ficha técnica:
  a conta da ficha (frações, combos, adicionais, preparos) mora no código. O que o banco garante (4ª revisão): a reserva só
  nasce **na transação que cria o pedido** (o "Pagar"); depois disso, nunca mais (nem quando ela vence); **uma por rodada**; no
  máximo **25 minutos** (o "Pagar" pede 20: 15 do Pix mais 5 de folga); a linha só entra nessa reserva; todo pedido que o totem
  abre termina a transação com a cobrança, que conta nos **2 esperando o Pix por totem**; e o Pix do totem vence em no máximo
  **16 minutos** da gravação da cobrança (o worker encerra logo depois). Desde a migração **0135**, quando o totem encerra a
  própria cobrança ("falhou"), a reserva daquele pedido é solta na mesma transação, e o pedido do totem com reserva ativa conta
  nos 2 esperando o Pix (antes, 4 "Pagar" seguidos encerrados pelo próprio totem deixavam 4 reservas). **Pior caso real** (servidor do totem invadido): cada
  pedido segura estoque por no máximo 25 minutos, mas como a quantidade de cada linha só é conferida no código, um pedido pode
  reservar TODO o insumo; e como o limite de **60 pedidos por hora** também é só do código, repetindo o "Pagar" ele mantém o
  estoque preso (o cardápio mostra "esgotado") enquanto estiver invadido. Nunca baixa nem cria estoque; a baixa de verdade, no
  envio, é sempre pela ficha (gestão e worker). **Como parar:** revogar só o aparelho afetado NÃO basta, porque pelo H57 o
  servidor invadido grava em nome de qualquer totem pareado da casa. A saída é **trocar a senha do papel** (`ERP_SENHA_TOTEM`)
  ou **revogar todos os totens**; o estoque volta sozinho em até **25 minutos** (o prazo máximo da reserva).
  **Próximo passo (não feito agora; tetos simples sugeridos pelo revisor na 4ª revisão do PR 443):**
  (a) a linha da reserva do totem só aceita item do estoque que esteja nas fichas dos produtos do pedido;
  (b) a soma das reservas do totem e do online, por item, não passa da parte do livre (`porcentoGeralDoLivre`, Configurações,
  Loja online), conferida no banco. Com os dois, o pior caso deixa de ser "todo o insumo".
  **Próximo passo (não feito agora; sonda A1 do revisor, PR 478):** hoje o banco aceita que o papel do totem grave o fim do
  pedido ("cancelado") com a cobrança ainda "aguardando" o Pix. A regra futura: o totem só cancela o pedido depois que a
  cobrança deixa de esperar o Pix (como o "Cancelar" do domínio já faz: primeiro encerra a cobrança, depois cancela).
- **H57** O papel do totem não prova no banco QUAL totem está falando ao gravar (o `totem_id` do pedido e a mudança da cobrança
  para "aguardando" ou "falhou"): o servidor do totem recebe os tokens de todos os aparelhos. Risco aceito: um servidor do totem
  adulterado poderia gravar pedido em nome de outro totem da mesma casa ou encerrar a cobrança de outro totem que ainda espera o
  Pix (o cliente veria o Pix vencer; se pagasse, a devolução automática devolve). A LEITURA da cobrança já exige o token.
- **H58** Risco residual do servidor do totem invadido (com a senha do `erp_totem`): ele lê o cardápio, a fila da cozinha e o nome
  da equipe; grava pedidos do totem (cada item no preço da loja, com a versão do preço igual à do banco), reservas e cobranças
  Pix (que só o provedor confirma). Ele NÃO marca Pago, não manda nada para a cozinha, não baixa nem cria estoque, não lê dados
  de clientes (chave do carrinho e do lançamento, contato, nome, observações, Pix dos outros), não mexe em comanda do salão nem
  em pedido online, não grava outro autor nem outro horário (sempre `sistema.totem` e a hora do banco: a rodada e o item por
  coluna, sem as de horário; o encerramento da cobrança na hora do banco; a reserva e o Pix só com prazo curto) e não apaga
  nada. Defesas **no banco**: o papel com o mínimo, os gatilhos da 0120, no máximo **2 cobranças esperando o Pix por totem** (só
  em READ COMMITTED; fora dele, o banco recusa a gravação), o Pix de no máximo **16 minutos** da gravação, reserva só no
  "Pagar", de no máximo **25 minutos**, uma por rodada. Defesas **só no
  código** (o servidor invadido pularia): **60 pedidos por hora por totem**, os limites por minuto das rotas, a quantidade de
  cada linha da reserva e o teto da parte do livre. Fora dos dois: a senha do papel só no servidor (`ERP_SENHA_TOTEM`), o
  servidor do totem separado da gestão e a conferência diária com o extrato (H28, fase T6).

## Adendo (25/12/2026): PR T5, primeira parte: a porta do cartão presencial e o simulador (H80 a H87, APROVADAS em 25/12/2026)
Construído na branch `feat/totem-t5-porta-cartao` (migração **0125**), pelas regras de sempre. **Só a porta e o simulador**:
nenhuma adquirente foi escolhida (as perguntas de `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md` ainda não
voltaram) e o aparelho não foi testado na loja (RC-04). **Nada muda para o cliente nem para a equipe**: o totem continua só
com Pix (H10, H33); a porta não está ligada à cobrança do totem. O que entrou:
- **A porta `ProvedorCartaoPresencial`** (`packages/dominio/src/cartao-presencial-provedor.ts`): iniciar a cobrança num
  terminal (valor em centavos e a nossa referência, que é a chave de idempotência), consultar, cancelar antes da aprovação,
  devolver o valor inteiro e conferir o aviso autenticado. Os tipos do pagamento e da devolução são os mesmos do Pix e do
  cartão online (decisão 0058): nenhum campo de adquirente. O que falta confirmar com as adquirentes está escrito na porta,
  pergunta por pergunta.
- **O simulador `ProvedorCartaoPresencialSimulado`**: faz o papel da adquirente e da maquininha, guarda tudo no banco
  (`cartao_presencial_simulador_cobranca` e `cartao_presencial_simulador_fim`, só de inserção; nenhum cartão existe), assina
  os avisos como o Pix simulado (com outro segredo) e devolve pelo "banco" de devoluções simuladas da 0076. Nunca liga em
  produção (o código recusa e `infra/conferir-sem-simulador.sh` reprova `ERP_CARTAO_PRESENCIAL_PROVEDOR=simulador`).
- **O contrato de testes** (`packages/dominio/testes/contrato-cartao-presencial.ts`): os testes que todo provedor da porta
  precisa passar. O simulador passa hoje; cada adaptador de adquirente vai passar pelo mesmo, no ambiente de teste dela.

Hipóteses (para o "ok" do responsável):
- **H80** O adaptador de uma adquirente real só é construído com as respostas **por escrito** (com o link da documentação) e
  depois de o aparelho ser **testado na loja** (RC-04). Até lá, a porta e o simulador ficam prontos, e o piloto segue só com
  Pix, fora do almoço (H10, H33).
- **H81** **A referência é nossa e é a chave de idempotência**: uma por tentativa de pagar. A mesma referência de novo
  (queda de rede, toque duplo) devolve a MESMA cobrança, nunca cobra duas vezes; com outro valor ou outro terminal, é
  recusada. Cartão recusado, tempo esgotado ou cancelado: a nova tentativa usa **referência nova**.
- **H82** **Cinco situações**: aguardando, aprovado, recusado, cancelado e expirado. As quatro últimas são **finais**: nunca
  mudam. Aviso repetido não muda nada (o mesmo pagamento). Aviso velho ("aguardando" depois de "aprovado") é ignorado. Duas
  finais diferentes para a mesma referência (ex.: "cancelado" depois de "aprovado") **não mudam nada sozinhas**: o sistema
  consulta a adquirente e avisa a gerência (se uma delas é "aprovado", o dinheiro pode ter entrado). Aviso com assinatura
  errada ou velho demais é recusado e não muda nada.
- **H83** **Cancelar × aprovar**: vale o que a adquirente registrar primeiro. Se o cliente aprovou antes, o cancelamento não
  cancela nada e devolve "aprovado"; o dinheiro só volta pela **devolução**. Antes de mandar outra cobrança ao mesmo
  terminal, o sistema cancela a que está esperando (não supomos que o aparelho aceite duas ao mesmo tempo; pergunta 10).
- **H84** **Devolução só do valor inteiro**, como no resto do sistema hoje (o cancelamento de pedido online pago). Devolução
  parcial só se um dia o sistema passar a fazer em algum lugar, com decisão própria.
- **H85** **O pedido só vai para a cozinha com a confirmação do provedor**: o aviso autenticado dele ou a consulta do nosso
  servidor ao dele (quando o aviso se perde, como no Pix). **Nunca** pela tela do totem, pelo app do aparelho ou por um
  resultado que a maquininha entregue só ao totem: o totem não é confiável para dizer que foi pago. Adquirente sem aviso
  servidor a servidor não serve (pergunta 5, eliminatória).
- **H86** **Como vai ligar (PR seguinte, depois da T2a, PR 443):** o mesmo motor de "pagar antes do preparo" que a T2a liga
  ao totem com o Pix (o da loja online: a cobrança gravada antes de falar com o provedor, o gatilho
  `loja_rodada_so_com_pagamento`, a baixa uma vez só na liberação, RC-01), com uma **forma de pagamento nova, "cartão presencial"**, ao lado de "pix" e "cartao". O totem
  escolhe o terminal ligado a ele, mostra "Aproxime ou insira o cartão na maquininha" e espera; a confirmação chega **só
  pelo aviso do provedor** (ou pela consulta do worker), nunca pelo totem. Recusado ou expirado: o totem oferece tentar de
  novo (referência nova) ou pagar com Pix. "Cancelar" no totem cancela no terminal. O pedido que for cancelado depois de
  pago devolve pela porta (a mesma devolução automática do pedido online). O cartão presencial só aparece no totem com o
  provedor configurado e o terminal cadastrado; sem isso, só Pix.
  Para esse PR (revisão do PR 458):
  - **B1**: antes de liberar o pedido, o motor compara o `pagamento.valorCentavos` aprovado com o valor da cobrança gravada;
    diferente, não libera e alerta (como o "valor_diferente" do Pix);
  - **B4**: definir qual papel chama `iniciarCobranca` na homologação: o `erp_totem` não tem acesso às tabelas do simulador
    (H87), então ou o servidor do totem fala com o provedor por outro papel, ou o simulador ganha funções estreitas.
- **H87** O simulador **nunca liga em produção** (a mesma trava do Pix e do cartão online). As tabelas dele ficam no banco
  como as do Pix simulado, **sem permissão nenhuma para a loja, o site e o totem** (só a gestão e o worker, pela regra de
  sempre). **Todo adaptador de adquirente passa pelo mesmo contrato de testes** do simulador antes de ser ligado.

## Adendo (25/12/2026): texto de pronto por modo (pedido do responsável)
Pedido do responsável (25/12/2026): "tem atendente que leva o pedido até a mesa. Logo, não deve ficar escrito vá até o balcão
retirar e sim que já está pronto o atendente levará. Quando for para alguém somente levar para casa e não comer no local pode
ficar escrito que pode ser retirado no caixa." Regra, nas telas do cliente (TV, "Acompanhe pelo celular" e totem):
- **Comer aqui** (H3, `tipo='balcao'`): o atendente leva até a mesa (H9). **Nenhuma tela diz "retire no balcão".**
- **Levar** (`tipo='retirada'`): o cliente retira **no caixa**.

O que mudou (branch `fix/totem-texto-pronto-por-modo`): a coluna da TV passou de "Pronto! Retire no balcão" para **"Pronto"**,
e cada senha pronta tem uma etiqueta: "O atendente leva até a mesa" ou "Retire no caixa". O acompanhamento diz "Pronto! O
atendente já vai levar até a sua mesa." ou "Pronto! Retire no caixa."; no fim, "Pedido entregue" (Comer aqui) ou "Pedido
retirado" (Levar). A tela "Pedido confirmado" diz "Quando ficar pronto, o atendente leva até a sua mesa" ou "Quando ficar pronto,
retire no caixa". A fonte do painel passou a mandar o modo (`"aqui" | "levar"`) na senha e no acompanhamento (não é dado
pessoal). Os outros textos que mandavam ao balcão viraram "caixa" ou "equipe" (sem conexão: "se precisar, pergunte no caixa").
Os nomes técnicos (`tipo='balcao'`) e as telas da equipe não mudaram.

## Adendo (25/12/2026): número da mesa no Comer aqui (H90 a H95, HIPÓTESES para o "ok")
Pedido do responsável (25/12/2026), para o atendente achar o cliente: "o cliente seleciona no totem o número da mesa em que
está ou ficará, fará isso quando confirmar que é para comer no local e também ao fechar o pedido como uma forma de confirmar."

**Neste PR, só as telas e a fonte fictícia** (mesma branch do adendo acima). O banco e o servidor ficam para depois do PR 443
(T2a). O que entrou:
- Ao tocar "Comer aqui", a tela **"Em qual mesa você está?"**: grade de números grandes; um toque escolhe e segue para o
  cardápio. No fim do pedido, antes de pagar, **"Sua mesa: 12. Está certo?"**, com **Sim** e **Trocar mesa** (do mesmo
  tamanho). "Levar" não pergunta mesa.
- A fonte ganhou `mesasDaUnidade()`; o pedido (`PedidoDoTotem.mesa`), o pagamento confirmado (`pago.mesa`), a senha da TV e o
  acompanhamento ganharam `mesa` (número, opcional, só no Comer aqui). Com o número: TV "O atendente leva até a mesa 12";
  acompanhamento "Pronto! O atendente já vai levar até a mesa 12."; confirmado "Quando ficar pronto, o atendente leva até a
  mesa 12". Sem número, os textos do adendo acima.
- Fonte fictícia: mesas 1 a 11 (a 9 é o Mesão), como o mapa padrão da loja; `?simular=semmesas` para a unidade sem mesas.

Hipóteses (para o "ok" do responsável):
- **H90** A lista vem do **cadastro de mesas da unidade** (o mapa da loja, `packages/dominio/src/mesas.ts`, com os números que
  supervisor e acima escolhem). O totem não inventa mesa. Unidade sem mesas cadastradas: o Comer aqui segue sem perguntar.
- **H91** O número escolhido aparece **para o atendente na entrega** e **na TV** (e no acompanhamento). Número de mesa não é dado
  pessoal.
- **H92** O número pode ser de uma **mesa com comanda aberta**: o pedido do totem é **separado** (continua `tipo='balcao'`, pago
  no totem) e não entra na conta da mesa. A empresa não cobra taxa de serviço (responsável, 25/12/2026).
- **H93** **Trocar de mesa depois do pagamento fica com o atendente** (o totem não muda nada depois de pago).
- **H94** Fica para o **PR do banco** (depois da T2a): uma coluna no pedido para a mesa do totem (a `pedido.mesa` de hoje só
  vale para `tipo='mesa'`, pela regra `pedido_mesa_no_tipo`; a forma sai do PR, pela skill `migracao-segura`) e a **validação
  no servidor** de que a mesa existe na unidade (o servidor recusa mesa desconhecida; no Levar, não grava mesa). A fictícia já
  recusa ("Escolha a sua mesa de novo.").
- **H95** Como a tela se comporta: um toque escolhe; "Trocar mesa" abre a grade com a atual marcada e a nova segue direto para
  o pagamento; quem começou no Levar e trocou para Comer aqui escolhe a mesa antes de pagar; a inatividade (H8) vale nas duas
  telas novas e apaga a mesa junto com o pedido; "Chamar atendente" aparece nas duas. As **bancadas** do mapa não são mesas
  (não têm número) e não aparecem na grade. **Pergunta aberta ao responsável:** como fica quem vai sentar na bancada.
  (Respondida em 25/12/2026: a bancada entra na grade; ver H97.)

## Adendo (25/12/2026): símbolo do app nas senhas da TV (H96, APROVADO pelo responsável em 26/12/2026; a construir)
Pedido do responsável (25/12/2026): "Coloca algum símbolo que lembre a emotion em pedidos feitos pelo app e que aparecem na TV,
pode até ser o símbolo do app que vai no app que a pessoa baixar." O que entrou (mesma branch, PR 475; só tela e fonte fictícia):
- A senha do painel ganhou `origem: "totem" | "app"`. Na TV, o cartão da senha que veio do app mostra o **ícone do app** (o
  mesmo da loja instalável, `apps/totem/public/marca/icone-192.png`), pequeno: no canto do cartão na coluna "Pronto" e ao lado
  do nome no "Preparando" (o cartão é estreito). Texto para o leitor de tela: "Pedido pelo app". Não cobre o número da senha.
- O "Acompanhe pelo celular" não muda. (26/12/2026: com a H96 aprovada, a **senha** do pedido do app passa a aparecer no
  "Acompanhe"; se o símbolo do app também vai para lá não foi dito, então fica de fora até o responsável pedir.)
- **H96** Os pedidos de **retirada** ou de **comer aqui** feitos pelo app (loja online: site ou aplicativo) entram na TV com a
  **senha do dia** e o símbolo do app; **delivery não entra** na TV. A fonte real vem depois da T2b (senha diária) e da T4 real
  (painel ligado ao servidor).
  **APROVADO pelo responsável em 26/12/2026 ("ok"), com esta regra:** os pedidos do app (loja online: site ou aplicativo)
  para **retirar** ou **comer aqui** ganham a senha **da mesma sequência do totem** (a do dia da unidade, sem repetir no dia) e
  aparecem na TV com o símbolo do app e no "Acompanhe". **Delivery não ganha senha.** Isto muda a H60 (abaixo).
  **A construir** (outro PR): conferido em 26/12/2026 no código da `main`, a senha do dia só nasce no pedido do totem (o gatilho
  da migração 0123 só olha `loja_pedido.ponto_de_venda = 'totem'`, e `totem_senha_do_pedido` também). Falta levar a senha aos
  pedidos do app de retirada e de comer aqui, na mesma sequência; o momento exato em que ela nasce nesses pedidos fica para o
  PR que construir, pelas regras da 0123 (uma vez por pedido, sem pular número).

## Adendo (25/12/2026): a bancada na escolha do lugar (H97, HIPÓTESE para o "ok")
Decisão do responsável (25/12/2026), respondendo à pergunta da H95: "Bancada". O que entrou (mesma branch, PR 475):
- Na tela "Em qual mesa você está?", um botão **"Bancada"**, do mesmo tamanho dos números, no fim da grade. A confirmação fica
  **"Seu lugar: Bancada. Está certo?"**. Na TV, no acompanhamento e no confirmado: **"O atendente leva até a bancada"**
  (a mesa com número continua "até a mesa 12").
- Na fonte, o lugar é `LugarNaLoja = number | "bancada"` (no pedido, no pagamento confirmado, na senha da TV e no
  acompanhamento); `mesasDaUnidade()` devolve `{ mesas, bancada }`.
- **H97** As bancadas do mapa da loja (`MARCOS_DA_LOJA` em `packages/dominio/src/mesas.ts`, duas de 2 lugares, sem número)
  entram na escolha como **um lugar só, "Bancada"**: o atendente procura nas duas. A unidade sem bancada no mapa não mostra o
  botão. No PR do banco, o servidor aceita "bancada" só se a unidade tiver bancada.

## Adendo (25/12/2026): todas as senhas expostas na TV, com ajuste automático (H98 e H99, HIPÓTESES para o "ok")
Pedido do responsável (25/12/2026): "Sempre faça todos os prontos e os em preparo ficarem expostos, ou seja, faça com que
essas tabelas sejam ajustáveis de forma automática de acordo com a quantidade de pedido, mas tendo sempre um tamanho ideal
máximo e mínimo quando a quantidade de pedidos não precisar encurtar o tamanho de todos." O que entrou (mesma branch, PR 475;
só tela e fonte fictícia):
- Acabou o "e mais N". Toda senha em Preparando e em Pronto aparece.
- Cada coluna se ajusta pela própria quantidade (`apps/totem/app/painel/ajuste.ts`): com poucas senhas, o cartão fica no
  **tamanho máximo** (o ideal de hoje, sem crescer além dele); com mais, todos diminuem por igual até o **mínimo**; a conta
  escolhe quantas colunas e linhas deixam o maior cartão no espaço da coluna. Nada corta nem rola; nada pisca; a troca de
  tamanho é suave (0,6 s; sem movimento se o aparelho pedir menos movimento).
- **H99** **Tamanho mínimo:** o número da senha nunca fica com menos de **60 px** na TV de 1920 x 1080 (para ler a uns
  5 metros); a etiqueta longa ("O atendente leva até a mesa 12") nunca com menos de 22 px. Máximos (os de hoje): no Pronto,
  cartão de 496 x 340 (até 4 senhas) ou 496 x 152; no Preparando, 196 x 150.
- **H98** **No mínimo, se ainda não couber:** primeiro some o nome e a etiqueta longa, e fica o número da senha com um ícone
  pequeno de mesa ou de caixa e a etiqueta curta ("M12", "Bancada", "Mesa" sem número, ou "Caixa"; o símbolo do app continua).
  O leitor de tela continua ouvindo tudo (nome, app e modo). **Só se nem assim couber** (caso extremo: na TV de hoje, mais de
  42 prontas ou de 32 em preparo), as senhas que sobram **alternam em páginas a cada 8 segundos**, com o indicador "1/2" no
  título da coluna.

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
  PRÓPRIO pedido, pela função `totem_senha_do_pedido(token do aparelho, cobrança)` (como a `totem_cobranca` da 0120), em `situacaoNoTotem`, depois do `exigirTotem` e da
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
  **Mudou em 26/12/2026 (APROVADO pelo responsável, H96):** os pedidos do app para retirar ou comer aqui também ganham a senha,
  da mesma sequência do totem (sem repetir no dia); o delivery continua sem senha. **A construir** (hoje só o totem ganha).
- **H61** A contagem é por **unidade e dia do envio à cozinha**, no fuso da unidade: o pedido enviado às 23h59 fica com a
  senha do dia que acabava; o de 00h00, com a 001 do dia novo. Senha de pedido cancelado ou devolvido depois **não volta**
  (o próximo pega o número seguinte).
- **H62** Formato: **três algarismos** ("001" a "999"); de 1000 em diante, o número inteiro ("1000"). Sem letra nem prefixo.
  Teto técnico de 99.999 por unidade e dia (mais de uma por segundo, 24 horas): se um dia passar, o pedido fica **sem senha**
  e as telas mostram o **número do pedido** no lugar (como nos pedidos pagos antes da 0123); o pagamento e a liberação para a
  cozinha seguem normalmente; a gerência (sócios, administrador e gerentes) recebe um **alerta urgente**, um por unidade e dia,
  e o banco registra um aviso no log.
- **H63** A origem "Totem" fica **separada** do balcão e da retirada da equipe e do delivery no Histórico, no Relatório de
  vendas e na Hoje. Na Hoje, mesa, balcão e retirada da equipe aparecem juntos como **"Caixa e mesas"**; o número "Pedidos do
  salão" do supervisor não conta o totem (que aparece à parte em "Por origem"); o supervisor não vê o delivery. O
  **financeiro não ganha** a linha do totem agora: o lançamento vem do fechamento do caixa, e o pagamento do totem entra no
  T6 (item 10).
- **H64** O pedido do totem no Histórico se chama **"Totem: Ana"** (com o nome para chamar) ou **"Totem, senha 047"** (sem
  nome). Na cozinha o rótulo continua o do tipo (Balcão ou Retirada, que diz comer aqui ou levar), com a senha ao lado.

## Adendo (26/12/2026): PR T3b parte 2a, a conta do app no pedido do totem e os pontos (H100 a H112, APROVADAS pelo responsável em 26/12/2026)
Construído na branch `feat/totem-t3b2a-conta-pontos` (migração **0141**), pelo plano `cerebro/frentes/totens-plano-t3b2-t2c.md`
(seção A, parte 2a) e pelas 6 decisões do responsável de 25/12/2026. **Só a conta e os pontos**: o desconto (funcionário e Clube),
a confirmação de 2 dígitos no celular, a troca de pontos, o carrinho ligado à conta e "repetir o último pedido" ficam para as
partes 2b e 2c (a porta fica aberta: a regra única do desconto já existe e o pedido já guarda a conexão). O que entrou:
- **Regra única, duas leituras** (plano, item 1): `escolherDescontoDaConta` e `pontosDoPagamentoDaConta` são funções puras sobre
  as "entradas" da conta (funcionário e a chave dele, membro do Clube, em serviço, a versão das regras do Clube, o momento da
  unidade); `entradasDaConta` lê com acesso ao cadastro e `entradasDaContaNoTotem` lê as MESMAS entradas pela função do banco
  `totem_conta_entradas`, que só responde para a conexão aberta e confirmada ("Sou eu") daquele totem e nunca devolve o número da
  conta, o nome, o contato ou o saldo. O papel `erp_totem` continua sem ler conta, Clube, funcionário ou conexões. Um teste
  compara as duas leituras e a escolha pura com `descontoDaConta` (a da loja online), em vários casos.
- **A conta no pedido do totem** só pela conexão: o servidor do totem grava o número da conexão e o banco confere (deste totem,
  aberta, confirmada, dentro dos 30 minutos, com o totem perguntando, sessão da conta valendo), trava a conexão até o fim do
  "Pagar" e preenche a conta. Desconto, convênio, troca e presente continuam recusados no pedido do totem (parte 2b).
- **Pontos** (H14): calculados no "Pagar" e gravados no pedido (imutável), ganhos UMA vez no Pago com o pedido liberado para a
  cozinha e estornados quando a gerência cancela o pedido pago, pela mesma máquina dos pontos do online (0094). Aviso do Pix
  repetido, a conferência do worker e os dois ao mesmo tempo dão um ganho só (teste).
- **Travas do "Pagar"** na ordem do plano: chave do pedido → `totem_pedido:<totem>` → a trava da conta (a da 0124) → a linha do
  totem FOR SHARE → a conexão relida → as regras do Clube → pedido → estoque → `loja_pedido`. Um teste mexe na conexão durante o
  "Pagar" (desconectar no celular, sair no totem, a conta indo para outro totem, a situação, a confirmação de outro pedido da
  mesma conta) e não há impasse (40P01); sem essas travas, o mesmo teste falha.
- **App do totem**: as rotas `/api/totem/conta/qr`, `/api/totem/conta`, `/conta/confirmar` e `/conta/sair` (com `exigirTotem`,
  origem conferida, corpo pequeno e limite por aparelho) e a fonte real ligada a elas; o "Revisar" mostra "Você ganha N pontos
  quando o pedido for pago"; o "Pagar" manda se a tela mostrava a conta.

Hipóteses (APROVADAS pelo responsável em 26/12/2026, "ok" às regras do totem com a conta do app, H100 a H112):
- **H100** O totem nunca escreve nem lê o número da conta: grava só o número da conexão confirmada e o banco preenche a conta.
  Assim nem um servidor do totem adulterado põe a conta de outra pessoa no pedido (o banco recusa conexão de outro totem, sem o
  "Sou eu", encerrada, vencida ou com outra conta).
- **H101** No totem os pontos são exatos (o banco recusa a mais, a menos e o zero quando a conta tem pontos a ganhar): são os
  reais inteiros do total vezes os pontos por real, como no online. O pedido pago que não foi para a cozinha (devolução
  automática) não ganha; o Pix vencido ou cancelado no totem também não.
- **H102** No "Pagar", a tela diz se mostrava a conta conectada; se o servidor vê outra coisa (a conta saiu, ou acabou de entrar),
  o pedido é recusado sem cobrar nada, com a frase do que fazer ("Sua conta do app saiu do totem..." ou "...acabou de entrar...").
  A pessoa nunca paga com uma conta diferente da que viu. A conexão que chegou e ainda espera o "Sou eu" não conta (o pedido
  sai sem conta).
- **H103** A conexão continua aberta enquanto o Pix espera; quem desconecta ao pagar é o totem, numa chamada separada, quando vê o
  "pago" (H16). A confirmação do Pix (gestão e worker) nunca mexe na conexão (cruzaria a trava do estoque com a da conta). Os
  pontos já estão gravados no pedido: desconectar antes do Pago não os perde.
- **H104** "Em serviço" é a regra que já existe para o Clube na mesa (0112): conta ligada a alguém da equipe com a sessão da gestão
  valendo, de turno e com cargo na unidade do totem. Em serviço, o pedido do totem leva a conta mas dá 0 pontos (decisão de 25/12,
  item 2); o desconto de funcionário entra na parte 2b. Saindo da gestão, o próximo pedido ganha.
- **H105** Sem teto diário de pontos no totem (decisão de 25/12, item 3). Acima de 3 pedidos do totem que ganharam pontos na
  mesma unidade e no mesmo dia (no fuso da unidade), sai **um** alerta por conta e por dia para quem vê os membros do Clube (os
  dois sócios e o programador), com o número da conta e do pedido, sem nome. Pedido sem pontos (sem Clube, em serviço) não conta.
- **H106** O presente de boas-vindas do Clube (0095) também vale no primeiro pedido pago do totem com a conta, MENOS no pedido
  feito em serviço (revisão do PR 538, M1; decisão de 25/12, item 2: em serviço, sem Clube nem pontos): esse pedido não dá o
  presente e **não conta como o primeiro pedido pago**, então a pessoa ainda ganha o presente depois, no primeiro pedido pago fora
  do serviço. Quem estava em serviço fica gravado no pedido pelo próprio banco, na hora do "Pagar" (`totem_em_servico`; o totem
  não escolhe), e vale para os pontos (0) e para o presente (o gatilho do Pago e a conferência do movimento).
- **H107** A loja online continua com `descontoDaConta` neste PR (o arquivo `cliente-conta.ts` está em outro PR aberto, o 493);
  trocar o miolo dela por `escolherDescontoDaConta` é um passo pequeno depois. Até lá, o teste garante que as duas escolhem igual.
- **H108** "Tenho o app" leva o celular a `ENDERECO_DA_LOJA` (na homologação, `https://loja.<domínio>`); sem ela, ao endereço do
  totem com `loja.` no lugar de `totem.`; sem os dois, "Tenho o app" fica indisponível e o pedido sem o app segue normal. **Na
  produção ela é obrigatória** (com `https`), como a `ERP_TOTEM_UNIDADE`: sem ela, ou inválida, o servidor do totem não sobe, e o
  QR nunca usa o `Host` do pedido (revisão do PR 538, B5).
- **H109** A tela do pedido mostra os pontos só com a conta confirmada e pontos acima de zero ("Você ganha 25 pontos quando o
  pedido for pago"); sem Clube ou em serviço, nada aparece (sem explicar o porquê na tela do totem, que é pública).
- **H110** Com a conta do app no pedido do totem, o alerta de alergia do Clube (0102) também chega à cozinha: a pessoa membro com
  alergia registrada tem o aviso em todos os itens do pedido do totem (no totem não há "para outra pessoa"; na dúvida, a cozinha
  é avisada, H32 da 0072). O totem não mostra a alergia na tela.
- **H111** Se no meio do "Pagar" a sessão da conta acaba (a pessoa saiu da conta no celular) ou a pessoa entra no turno, o banco
  recusa o pedido e o totem mostra a frase do que fazer ("Sua conta do app saiu do totem..." ou "Os pontos da sua conta mudaram
  agora... Nada foi cobrado."), nunca um erro técnico (revisão do PR 538, B4).

- **H112** Pela mesma regra do M1, o pedido do totem feito em serviço também não conta como "pedido pago" para nada do Clube que
  dependa dessa condição (a função da 0137, `clube_conta_tem_pedido_pago`, que entrou na main com o PR 493): o presente de
  aniversário (`clube_presente_aniversario`) e a cortesia do Clube (`clube_cortesia_disponivel` e `clube_cortesia_pedir`).

Revisão do PR 538 (26/12/2026): **M1** corrigido (H106 acima). Baixos: B1 (testes da sessão da conta encerrada e da conexão de
mais de 30 minutos), B3 (a volta da 0141 tira do papel do totem o que ela deu), B4 (H111) e B5 (H108) feitos.
**B2, risco aceito junto com a H57:** o `totem_id` do pedido do totem é o que o servidor do totem diz; o banco confere que a
conexão é do MESMO totem do pedido, aberta e confirmada, mas não prova qual aparelho está falando, porque o servidor do totem tem
os tokens de todos os aparelhos (H57) e qualquer ligação "pelo token" seria só tão forte quanto ele. O que um servidor do totem
adulterado conseguiria: pôr num pedido "do Totem 2" a conta que está conectada e confirmada AGORA no Totem 2 (nunca a de uma
conexão de outro totem, encerrada, vencida ou sem "Sou eu"), ganhando os pontos desse pedido para essa conta. Não tira dinheiro
nem pontos de ninguém. **Regra para a parte 2b:** a autorização do desconto e da troca de pontos tem de ser confirmada no
celular da própria conta (com os 2 dígitos) e amarrada à conexão e ao valor, NUNCA ao `totem_id` que o servidor do totem diz.
Os testes de servidor adulterado gravam como `erp_totem` (o papel de verdade), e conferem também, como dono, o que o papel do
totem nem consegue mandar (a conta).

## Adendo (26/12/2026): o pagamento do totem depois da faxina (defeitos 10 a 14, PR 562)
Uma cobrança por vez: toda cobrança nova passa por uma regra única (`apps/totem/fonte/porta-do-pagar.ts`), que só deixa gerar outra depois que a
anterior acabou. O aparelho guarda só o número da cobrança (nada da pessoa) e a retoma se a página recarregar. A senha antiga sai em 20 segundos e,
passados 30 minutos do pagamento, não aparece mais: só o aviso para procurar o caixa. Cada conta que entra ou sai ganha a própria cobrança.

**Para o T3a, da faxina:**
1. O modo quiosque não pode apagar os dados do navegador ao reiniciar; senão, o servidor precisa informar a última cobrança do totem.
2. Avisar a equipe quando uma cobrança paga demora a ser confirmada: enquanto isso o totem fica preso no Pix, de propósito, para não cobrar duas vezes.
3. Não criar outro caminho de "gerar Pix" fora da regra única.
4. No PR do desconto e da troca de pontos (567), refazer os cenários de queda e retomada com ponto gasto.
5. Sair da conta não fecha o Pix já aberto: se outra pessoa pagar aquele QR, os pontos vão para a conta que fez o pedido.

## Adendo (26/12/2026): a senha do dia também no pedido do app (H130 a H137, HIPÓTESES para o "ok")
Pedido aprovado pelo responsável em 26/12/2026: "Pedidos feitos pelo app ou loja online para retirar ou comer aqui ganham
senha, na mesma sequência do totem; os números não se repetem no dia; aparecem na TV com o símbolo do app; a senha também
aparece no Acompanhe do celular; delivery não ganha senha." Construído na branch `feat/senha-pedido-app` (migração **0147**),
pelas regras de sempre. Muda a H60 (antes, só o totem ganhava). O que entrou:
- **O banco dá a senha** pelo MESMO gatilho do totem (`loja_pagamento_senha_do_dia`, 0123), agora também para o pedido da
  loja online com `receber = 'retirada'`. Mesmo contador, mesma trava, mesma regra do dia, mesma ordem das travas (o gatilho
  continua o último a travar). Só a condição de quem ganha mudou; as tabelas e os dados não mudam. A volta da 0147 devolve
  o gatilho de antes e não apaga senha nenhuma.
- **O "Acompanhe" do celular** (a página do link do pedido, `apps/loja`) mostra "Sua senha 047" no alto, só depois do
  pagamento confirmado e só na retirada. A loja lê só a senha do pedido do link, pela função nova `loja_senha_do_pedido`
  (SECURITY DEFINER, estreita, só o número; o papel `erp_loja` continua sem ler `pedido_senha`).
- **A TV**: o símbolo do app já existia (PR 475, conferido no teste de tela `painel.spec.ts`). Como a TV ainda usa a fonte de
  exemplo (a T4 real não foi construída), entrou a leitura do banco que a fonte real vai usar, `senhasDoDiaNoPainel`
  (`packages/dominio/src/pedido-origem.ts`): as senhas do dia em andamento, com a origem ("totem" ou "app"), o modo e o
  primeiro nome; o delivery fica de fora.
- A cozinha, o elevador e o Histórico já leem a tabela das senhas: passam a mostrar a senha do pedido do app sem mudança.

Hipóteses (para o "ok" do responsável):
- **H130** Ganha senha o pedido do app (loja online: site ou aplicativo) para **retirar na loja**. Hoje a loja online só tem
  "Retirar na loja" e "Entrega": **não existe "comer aqui" pelo app**. Se um dia existir, ganha senha pela mesma regra (será
  outra migração). O pedido pelo QR da mesa continua sem senha (o atendente leva à mesa). O **delivery não ganha**.
- **H131** A senha do app é da **mesma sequência** do totem (o mesmo contador por unidade e dia, no fuso da unidade, pelo
  envio à cozinha), sem letra nem prefixo. Quem diferencia é o símbolo do app na TV. Dois pedidos (totem e app) nunca têm
  o mesmo número no dia, e não há número pulado. Com a trava do contador, a confirmação de um pedido do app para retirar
  espera o fim (milissegundos) de outra confirmação com senha da mesma unidade; o delivery, o balcão e a mesa não esperam.
- **H132** A senha nasce **no mesmo momento do totem**: na confirmação autenticada do pagamento pelo provedor (o aviso
  assinado ou a conferência do worker), na mesma transação da liberação para a cozinha; nunca pelo retorno da tela. Uma vez
  por pedido: aviso repetido, o worker junto com o aviso, o reenvio da outbox e do ticket não geram outra. Pago que não foi
  à cozinha (a loja fechou, faltou insumo: devolução) não gasta número; a senha de pedido cancelado depois não volta. Uma
  cobrança gravada "pago" à mão, sem o pedido liberado, não ganha senha e não falha (até a 0147, o gatilho recusava e o
  "pago" à mão do totem falhava inteiro; agora ele só não dá senha, como os pontos do Clube).
- **H133** (DECIDIDA pela sessão principal em 26/12/2026, reversível; era pergunta ao responsável) O pedido do app para
  retirar **todo pago pela empresa do convênio** também ganha a senha do dia, na mesma sequência e uma vez só, no momento em
  que é liberado para a cozinha (no próprio "Pagar", sem cobrança online: a liberação faz as vezes da confirmação). O banco
  dá a senha por um gatilho adiado no "quitada" desse pedido (`pedido_conta_evento_senha_do_dia`, na 0147), a penúltima
  instrução da transação, e a trava do contador continua a última. O pedido com parte da empresa e o resto no Pix ganha a
  senha só na confirmação do provedor, como os outros. O "pagar na entrega" e a entrega paga pelo convênio: sem senha.
- **H134** No "Acompanhe", a senha aparece grande no alto da página, com "Quando o pedido ficar pronto, chamamos por esta
  senha. Retire no caixa." O leitor de tela lê os algarismos um a um ("Sua senha: 0 4 7"). Antes de pagar, nada.
- **H135** Na TV, o pedido do app aparece com a senha, o primeiro nome, o símbolo do app e o texto do **Levar** ("retire no
  caixa"). A etapa (Preparando ou Pronto), o tempo no Pronto e a porta da TV ao servidor ficam para a **T4 real**.
- **H136** O Histórico continua chamando o pedido online de "Delivery 123" (o canal dele), com a coluna Senha preenchida
  na retirada; a cozinha mostra "Senha 047" no cartão, como no totem.
- **H137** Os avisos no celular (o "Pronto" do Web Push) e a lista "Seus pedidos" da conta ainda **não** mostram a senha (só
  a página do pedido). O teto do dia (H62) vale igual para o app; o alerta do teto continua com o texto do totem.

Revisão do PR 575 (26/12/2026, aprovado com ressalvas baixas):
- **L1** (feito): testes da guarda do "Acompanhe": pedido pago e depois cancelado pela gerência (e o da fatura cancelado) não
  mostra mais a senha; ela continua no banco (RC-17).
- **L2** (feito): a cobrança do **totem** gravada "pago" sem o pedido na cozinha volta a ser **recusada**, como desde a 0123
  (a proteção "totem pago implica pedido na cozinha"); a do app continua passando sem senha.
- **L3** (feito): o gatilho do convênio só dá senha na **primeira quitação** do pedido criado **depois da 0147** (a hora vem
  de `migracao_aplicada`); pedido reaberto e quitado de novo, ou de antes da 0147, não ganha senha atrasada.
- **L4** (registrada, sem mudança de código neste PR).
- **L5** (registrada): a TV ainda **não mostra** a senha do app de verdade: ela usa a fonte de exemplo; a leitura do banco
  (`senhasDoDiaNoPainel`) está pronta e a ligação fica para a **T4 real**.
- **L6** (feito): o teste da ordem das travas cobre também o registro do aviso do Pix (`pix_aviso`) e o alerta (`aviso`).

## Adendo (26/12/2026): PR T3b parte 2b, o desconto e a troca de pontos no totem, com a confirmação no celular (H113 a H124, HIPÓTESES para o "ok")
Construído na branch `feat/totem-t3b2b-desconto-troca` (migração **0151**; era 0142 e depois 0144, renumerada para ficar depois das que já estão na main), pelo plano `cerebro/frentes/totens-plano-t3b2-t2c.md`
(seção A), pela decisão do responsável de 25/12/2026 (item 1: conferência por número de 2 dígitos contra golpe; item 2: em serviço,
desconto de funcionário sim, Clube e pontos não), pela regra da revisão do PR 442 (desconto ou troca só com a confirmação no
celular da própria conta) e pela nota B2 da revisão do PR 538 (a autorização amarrada à conexão e ao valor, nunca ao `totem_id`).
O que entrou:
- **No totem**, na tela "Seu pedido", com a conta confirmada: o desconto que a conta tem direito (o maior entre funcionário e
  Clube, pela regra única `escolherDescontoDaConta`; em serviço, sem o Clube), os prêmios do Clube para trocar (até 3) e a tecla
  **"Confirmar no celular"**. O banco sorteia **2 números**, que a tela mostra em letra grande.
- **No celular**, na página `/totem` da loja (a mesma do "Conectar"): "O Totem 2 pede para usar: Desconto de funcionário −R$ 3,89
  (pedido de R$ 25,90: você paga R$ 22,01). Só confirme se você está na frente do totem agora." e o campo para **digitar os 2
  números**. Só com eles o desconto e o prêmio entram no total.
- **No banco (0151)**: a tabela da autorização (só de inserção; os passos permitidos: erros, autorizada e fim, uma vez cada), a
  coluna `loja_pedido.totem_autorizacao_id` (uso único, por índice único), a regra do pedido do totem refeita (desconto de
  funcionário ou do Clube e troca, só com a autorização; convênio, fatura e presente, nunca), o gatilho da conexão (0141) que confere
  a autorização (a MESMA conexão do pedido, autorizada no celular, sem fim, no prazo, com exatamente o tipo e o valor do desconto, o
  subtotal, os pontos e os prêmios; em serviço, recusa o Clube e a troca), a conferência do pedido do totem somando os prêmios, o
  item do prêmio no pedido do totem (preço da loja) e cinco funções estreitas: três do totem (os prêmios da conta, pedir a
  confirmação, a situação dela) e duas do celular (ver a confirmação, autorizar).
- **H107 feita**: `descontoDaConta` (loja online) agora só lê (as entradas e os convênios) e chama `escolherDescontoDaConta`; o teste
  "as duas leituras dão o mesmo" (totem-conta-pontos.teste.ts) segue igual.

Hipóteses (para o "ok" do responsável):
- **H113** **O totem mostra os 2 números e a pessoa digita no celular dela** (não o contrário). Assim o totem nunca autoriza nada (o
  papel do totem nem consegue chamar a função do celular) e um servidor do totem adulterado não consegue adivinhar os números: quem
  digita é o dono da conta, no próprio celular. Quem manda um link de golpe precisaria convencer a pessoa a digitar números que só
  aparecem na tela do totem. Os números valem **10 minutos**, **uma vez**; **3 erros** encerram (o totem pede de novo); pedir de novo
  encerra a anterior. Errado, vencido, encerrado, usado, de outra conta ou de conexão que acabou: a MESMA mensagem no celular.
- **H114** **A troca no totem** usa os prêmios do Clube que valem agora (a versão vigente, ativa, com produto) cujo produto **vende no
  totem**, 1 unidade sem escolha (combo e produto com tamanho ou adicional não servem, como no online), no **preço da loja** (o do
  totem, H1). Os pontos saem **uma vez**, no "Pagar" (a mesma máquina da loja online, 0095/0098), e voltam sozinhos se o Pix vencer,
  falhar ou for cancelado; o prêmio vai para a cozinha com o pedido. **O que existe na parte fiscal (conferido no código, revisão
  do PR 567):** no Pago, o banco pede a nota (`fiscal.emissao_pedida`, se a emissão estiver ligada na loja, 0065) como em todo
  pedido pago; a nota é montada pela conta do pedido, e o desconto da conta vai item por item (`descontoDaContaNosItens`): o
  valor do prêmio na linha do prêmio e o desconto do Clube nos itens do Clube (o de funcionário, na conta inteira), a mesma
  regra do pedido online (resposta do contador de 25/12/2026, decisão 0048, H10). Um teste confere que a soma fecha. Hoje só
  existe o emissor de SIMULAÇÃO: como esse desconto vai no XML do emissor real (o campo de desconto do item) fica para conferir
  com o contador na integração. Nenhuma regra fiscal nova foi criada aqui.
- **H115** **O celular não recalcula o desconto** (ele não tem o carrinho, que está no totem): mostra o que o totem pediu, e quem
  confere é o banco, duas vezes: ao pedir (a conta tem direito agora, dentro do teto da regra; o saldo cobre os prêmios) e no
  "Pagar" (a autorização bate exatamente com o pedido e as regras de sempre do desconto valem). Muda o item 5 do plano ("a página
  recalcula com `descontoDaConta`"), pelo mesmo efeito: a pessoa nunca paga um valor diferente do que viu no celular.
- **H116** **O presente de desconto do Clube (0107) fica fora do totem** nesta parte: não entra na disputa do maior e fica guardado
  para a loja online. Convênio, nunca (H13).
- **H117** **Até 3 prêmios por pedido** (como no online), e a troca **soma** com o desconto (funcionário ou Clube), como no online
  (H178 da 0072): o desconto é calculado só sobre os itens pagos.
- **H118** **A tela do totem é pública**: o desconto de funcionário aparece como "Desconto da sua conta do app" (o celular da própria
  pessoa mostra "Desconto de funcionário"); o totem não mostra por que um desconto não vale (como a H109).
- **H119** **Todo desconto no totem pede a confirmação no celular**, também o do Clube (a decisão de 25/12 falava de funcionário e
  troca; a regra da revisão do PR 442 pede para qualquer desconto). Sem confirmar, a pessoa paga o preço cheio normalmente (e ganha
  os pontos do preço cheio); com prêmio no pedido, sem confirmar, não paga (tira o prêmio ou confirma).
- **H120** **Em serviço**: o desconto de funcionário vale; o do Clube e a troca, não. O banco recusa os dois mesmo com uma
  autorização pedida antes de a pessoa entrar no turno (o "Pagar" diz para pedir a confirmação de novo; nada é cobrado nem sai do
  saldo).
- **H121** **A autorização vale pela conexão e pelos valores** (o tipo e o valor do desconto, o subtotal dos itens pagos, os prêmios
  e os pontos), nunca pelo `totem_id` (nota B2). A tela do totem lê a situação da confirmação pelo token do aparelho só para mostrar.
  Usada num pedido cujo Pix não sai, vence ou é cancelado, ela não volta: o totem pede de novo (os pontos da troca voltam).
- **H122** **Os pontos que o pedido dá** são sobre o que a pessoa paga (o total com o desconto), como no online; o valor do prêmio
  não dá pontos.
- **H123** O pedido que muda depois da confirmação (mais um item, outro prêmio) perde a confirmação na tela e no banco (os valores
  não batem): "Confirmar no celular" de novo.
- **H124** A página `/totem` da loja pergunta ao servidor a cada 3 s enquanto a conta está conectada (para mostrar o "Sou eu" e a
  confirmação pedida), dentro do limite que já existia (60 por minuto por aparelho).

Revisão do PR 567 (26/12/2026): **B1** o papel do totem só grava a linha da troca em pedido do PRÓPRIO totem (gatilho que olha o
papel que grava e o autor técnico do pedido; a regra geral "toda troca com a saída dos pontos na mesma transação", para todo
papel, vem num PR próprio na main). **L1** testes que gravam direto como `erp_totem` com outro prêmio de mesmos pontos e com a
autorização vencida. **L2** só o papel do totem abre pedido com o autor técnico do totem. **L3** a volta da 0151 apaga as
autorizações (registrado no diário). H114 reescrita com o que existe na parte fiscal. Item 4 do adendo do PR 562 (queda e retomada com ponto gasto):
teste com o "Pagar" repetido depois de recarregar (a mesma cobrança, nada tirado de novo), o Pix que vence (o worker devolve os
pontos uma vez) e o pago depois de vencer (sem ganho e sem devolver de novo).
**Respostas do responsável (26/12/2026, "Tudo ok!"): H115, H116, H119 e H121 APROVADAS** (o celular só mostra e confirma, e o banco
confere; o presente de desconto fica fora do totem por enquanto; o desconto do Clube também pede os 2 números; Pix que falha devolve
os pontos da troca, mas não a confirmação). As outras hipóteses deste adendo seguem para o "ok".

## Adendo (26/12/2026): desconto e pontos quando a internet cai ou o preço muda (faxina, depois dos PRs 562 e 567)
Regras que o totem passou a garantir: (1) nunca gera cobrança de valor diferente do último total que a pessoa viu; se mudou, volta a "Seu pedido" com o valor novo e
o motivo; (2) a conta que sai leva junto o prêmio escolhido e a confirmação; (3) os 2 números só aparecem para o pedido e a conta que os pediram; (4) a cobrança de um
"Pagar" sem resposta acaba antes de o servidor dizer o saldo, para os pontos não ficarem presos; (5) estoque ocupado não gasta a confirmação do celular.


## Adendo (26/12/2026): a senha do dia também no pedido do balcão (ideia 28, PR 1; H154 a H160, hipóteses do PR)
Decisões D1 a D3 do plano `cerebro/frentes/plano-senha-para-todos.md`, **aprovadas pelo responsável em 26/12/2026** ("tudo
ok"). Construído na branch `feat/senha-no-balcao` (migração **0155**), só banco e domínio, sem telas (as telas da gestão são o
PR 2). Muda a H60 e a H130 ("o balcão não ganha"). O que entrou:
- **O banco dá a senha** por um gatilho novo e adiado na rodada (`ultima_trava_senha_do_balcao`), quando ela vira 'enviada',
  com o mesmo miolo (`pedido_senha_dar`, 0123): mesmo contador, mesma trava, mesma regra do dia. O totem e o app ficam com os
  gatilhos de hoje (`loja_pagamento_senha_do_dia` e `pedido_conta_evento_senha_do_dia`); este não mexe neles.
- **A leitura das senhas do dia para a TV** (`senhasDoDiaNoPainel`) passa a trazer o balcão, com a origem `balcao`.
- A cozinha (o cartão "Senha 047") e o Histórico (a coluna Senha) já leem a tabela das senhas: passam a mostrar a do balcão
  sem mudança de tela.

Hipóteses do PR (dentro do que D1 a D3 aprovaram; para o "ok" do responsável):
- **H154** A senha do balcão nasce no **primeiro envio à cozinha** (D1), na mesma transação do envio (a baixa pela ficha, os
  tickets e a outbox, RC-01). O dia é o do envio, no fuso da unidade (como o totem e o app). Envio recusado (falta de saldo,
  trava ocupada, liberação com senha errada) ou desfeito não gasta número; a venda sem saldo liberada pelo supervisor é um
  envio de verdade e ganha a senha.
- **H155** Ganham o **balcão** (comer aqui) e a **retirada** (para levar) lançados pela equipe, o atendente ou o caixa (canal
  da loja, sem `loja_pedido`) (D2). A **mesa** e o **delivery** não ganham. O **iFood** não vira pedido neste sistema (só o
  registro de quem retirou, 0109): nada muda nele.
- **H156** **Uma senha por pedido** (D3): a 2ª rodada (mais um item) e a parte que fica para depois no envio por partes vão
  à cozinha com a mesma senha; reenvio, reimpressão e cancelamento depois não geram outra nem devolvem a dada.
- **H157** Só o pedido do balcão **aberto depois da 0155** ganha (como a L3 da 0147): o pedido aberto antes e enviado depois
  não ganha senha atrasada. Cancelado antes do envio não chega a ganhar (nem na mesma transação do envio).
- **H158** **A ordem das travas**: a trava do contador dura até o COMMIT, então continua a última da transação. O gatilho é
  adiado e fica no mesmo evento dos outros três adiados da rodada, com o nome depois deles na ordem alfabética
  (`loja_rodada_presente_confere`, `loja_rodada_so_com_pagamento`, `totem_rodada_sem_falta`, `ultima_trava_senha_do_balcao`);
  os três de antes só leem, e depois do UPDATE da rodada o envio não grava nada com gatilho adiado. Um teste recusa gatilho
  adiado novo que venha depois. **No totem e no app o nome não basta** (revisão do PR 624, B1): a ordem pelo nome só vale
  dentro do mesmo evento, e na confirmação deles a rodada vira 'enviada' antes de a cobrança virar 'pago', então os adiados da
  rodada rodam antes dos do Clube. Quem mantém o contador por último ali é a guarda "sem `loja_pedido`" do gatilho novo (ele
  não toca no contador para o totem e o app), junto com essa ordem dos eventos. Sem a guarda, o totem com Clube pegaria o
  contador antes do Clube e o app da mesma conta, o Clube antes do contador: impasse (40P01). Há teste com o totem da mesma
  conta com pontos e teste de que a rodada enviada com a cobrança não paga não faz o contador andar. **Efeito**: com o contador preso por outra transação (um totem, um app ou outro balcão da
  mesma unidade no COMMIT), o envio do balcão espera esse COMMIT no seu próprio COMMIT, com a trava do estoque já pega; a
  medida do PR mostra o tamanho dessa espera. A mesa e o delivery continuam sem esperar.
- **H159** O alerta do teto (H62) passa a falar da senha do dia em geral: "A senha do dia passou de 99.999 hoje. Os pedidos do
  totem, do app e do balcão seguem para a cozinha sem senha...". O tipo do aviso continua `totem.senha_no_teto` (a chave de
  um alerta por unidade e dia; nenhuma tela filtra por ele).
- **H160** Na leitura para a TV, o balcão vem com a origem `balcao` (o símbolo do balcão do PR 5b) e o modo pelo tipo
  ("aqui" no balcão, "levar" na retirada). O nome segue a regra do adendo abaixo (0156, D7): só o primeiro nome, e só com o
  "sim" (`nome_na_tv`), marcado pelo atendente; sem o "sim", a TV não mostra o nome anotado.

## Adendo (26/12/2026): o "Combina com" nunca sugere sobremesa (decisão do responsável)
Pedido do responsável: "Não recomendar complemento de sobremesas quando o cliente estiver fazendo pedido no app ou totem.
Senão a pessoa vai querer na hora e pode dar confusão." No mesmo dia ele decidiu que a sobremesa só é pedida na hora de
comer, como pedido novo (no totem, no app ou com o atendente).

- **Muda a H31:** o "Combina com" da tela do produto **nunca sugere sobremesa**, nem quando ela é "a mais pedida junto". A
  sobremesa sai da lista antes de escolher as até 3 sugestões; a opção leve continua.
- **Vale para qualquer sugestão futura no app** (loja online e app instalável) e no totem. Hoje a loja online não tem
  sugestão de produto; a única é o "Combina com" do totem.
- **Uma regra só:** `sugestoesSemSobremesa` em `packages/dominio/src/sugestoes-comum.ts` (`@erp/dominio/sugestoes`). A
  sobremesa é reconhecida pelo nome da categoria (doce, sobremesa, bolo, torta), o mesmo critério do ícone "doces" do
  totem; o cadastro de categorias ainda não tem marca de "sobremesa". Como as telas e a fonte do totem não importam o
  domínio, o totem tem uma cópia (`apps/totem/fonte/sugestoes.ts`) que um teste mantém igual à do domínio. A fonte fictícia
  já usa a regra; a fonte real (ainda sem "Combina com" do servidor) vai usá-la no servidor do totem; a tela do produto
  tira de novo, por garantia.

Hipóteses (escolhas da construção; confirmadas por quem coordena em 26/12/2026, ficam como estão):
- **H166** A sobremesa é reconhecida pelo **nome da categoria** (doce, sobremesa, bolo, torta). Uma categoria como "Tortas
  salgadas" também sairia das sugestões; quando o cadastro tiver uma marca de "sobremesa", só a regra muda.
- **H167** **Sorvete fica fora das palavras**: o sorvete é da 60 Sabores, franquia com sistema próprio (RC-11).
- **H168** **Na dúvida, não sugerir**: sugestão sem categoria conhecida também sai da lista.

## Adendo (26/12/2026): nome na TV só por escolha (ajuste da H4 e da H15; decisão D7, APROVADA pelo responsável em 26/12/2026)

Plano "senha para todo pedido" (ideia 28), PR 3. Branch `feat/nome-na-tv-por-escolha`, migração **0156**. LGPD: o nome de uma
pessoa numa TV da loja é dado pessoal exposto a quem passa; por isso só com o sim dela.

- **Padrão: só a senha na TV.** O nome para chamar continua opcional (H4) e vai para a equipe (cozinha, caixa, Histórico); a TV da
  retirada mostra o primeiro nome **só** quando a pessoa marcou "Mostrar meu primeiro nome na TV".
- **Onde se marca** (sempre desmarcado ao começar):
  - **totem**: na tela do nome, a opção "Mostrar meu primeiro nome na TV" (desligada sem o nome; apagar o nome todo desmarca;
    "Pular, só a senha" também);
  - **app (loja online)**: a caixinha "Mostrar meu primeiro nome na TV da loja" no "Pagar", **só na retirada** (a entrega não
    passa pela TV; mesmo que chegue o sim numa entrega, o servidor grava "não");
  - **balcão (gestão)**: a caixinha "Mostrar o primeiro nome na TV" no novo pedido de balcão ou retirada; o atendente pergunta ao
    cliente. Desligada sem o nome; o servidor recusa o sim sem nome.
- **Só o primeiro nome, nunca o sobrenome** (H15): a fonte da TV (`senhasDoDiaNoPainel`) só lê o nome do pedido com o sim e
  devolve a primeira palavra (até 20 caracteres, contados por letra ou símbolo inteiro: um emoji nunca sai partido); a tela da
  TV corta de novo (`primeiroNomeParaMostrar`, 12 letras). "Primeira palavra" é o que vem antes do primeiro espaço: um nome
  escrito sem espaço (ex.: "Maria.Silva" ou "Maria_Silva") aparece inteiro, até 20 caracteres. Quem marca o sim vê o nome que
  escreveu.
- **Nada novo guardado** além do sim ou não: a coluna `pedido.nome_na_tv` (padrão "não"; os pedidos de antes ficam "não").
- **Gravado só quando o pedido nasce** (RC-17): depois, ninguém liga nem desliga (um gatilho recusa, para qualquer papel, até o
  dono do banco); o sim só vale com o nome (regra do banco). O papel do totem ganha **só a inserção** da coluna, no pedido que ele
  cria (não muda nem lê o de outro pedido); a loja e a gestão também só gravam ao criar. O "Pagar" repetido com a mesma chave não
  muda a escolha (o totem devolve a mesma cobrança; a loja recusa o corpo diferente).
- A volta da 0156 é recusada se algum pedido já tem o sim (a escolha registrada não se apaga).
- **Não voltar o código para antes deste PR em produção.** O código de antes mostra na TV o primeiro nome de TODO pedido que
  tem nome, sem olhar a escolha: os nomes de quem não marcou o sim voltariam para a TV (LGPD). Se precisar desfazer algo
  depois deste PR, corrija para a frente; voltar a versão no ar para uma anterior a ele não deve ser feito (skill `publicar`).
- Na anonimização (0137) o nome vira "Cliente" e o sim fica como estava; o pedido anonimizado já terminou e não aparece na TV.


## Adendo (26/12/2026): PR T5-2a, o cartão presencial no motor do totem (H240 a H249, HIPÓTESES para o "ok")
Construído na branch `feat/totem-cartao-motor` (migração **0161**), só com o **simulador**. Pela decisão do responsável de 26/12/2026, a
maquininha é a **Mercado Pago Point**: a porta e o simulador seguem a documentação dela (`docs/integracoes/mercado-pago-point-perguntas.md`).
O adaptador real é outro PR (branch `feat/cartao-mercado-pago-point`), com a rota pública do aviso na gestão
(`/api/cartao-presencial/aviso/[provedor]`, que chama `tratarAvisoCartaoPresencial`). **Nada muda na tela do totem** (T5-2c) nem nas rotas dele.
O que entrou:
- **O motor** (`packages/dominio/src/totem-cartao.ts`): `pagarComCartaoNoTotem` usa o MESMO "Pagar" do Pix (`pagarNoTotemPelo`, em
  `totem-pedido.ts`: a chave, os limites, a revisão, o pedido, os itens e a reserva, numa transação), com a forma nova `cartao_presencial`. A
  confirmação é a mesma do Pix (`tratarPagamentoPix` -> `tratarPagamentoOnlineNaTrx`): uma baixa só, na liberação (RC-01), o valor diferente
  não libera (nota B1 da revisão do PR 458), e o pago depois de vencer, de cancelar ou de ficar incerto devolve o valor inteiro pela devolução
  automática que já existe.
- **A maquininha ligada ao totem** (`totem_terminal`, com quem ligou, quem desligou e quando; nada se apaga) e a **ordem de cobrança**
  mandada a ela (`totem_cartao_cobranca`, só inserção). O banco recusa: ordem para a maquininha de outro totem ou desligada, uma segunda
  cobrança esperando na mesma maquininha e cobrança do cartão sem maquininha (o "Pagar" inteiro volta).
- **O worker** (`conferirCartoesDoTotem`, a cada 5 s) e os **avisos na gestão**: maquininha que não responde, resultado para conferir na
  maquininha, prazo da dúvida que acabou e situação diferente da gravada.
- **O contrato para a tela** (T5-2c): `cartaoNoTotem` (o cartão aparece?), `pagarComCartaoNoTotem` (o mesmo corpo do "Pagar" do Pix; devolve
  `CobrancaDoCartaoNoTotem`), `situacaoDoCartaoNoTotem` (`SituacaoDoCartaoNoTotem`: enviando, na_maquininha, pago, recusado, cancelado, vencido,
  nao_enviado, sem_confirmacao, devolvido) e `cancelarCartaoNoTotem`.
- **A gestão**: `ligarMaquininhaAoTotem` e `desligarMaquininhaDoTotem` (ação `totens.gerenciar`, H35), por enquanto só no domínio.

Hipóteses (para o "ok" do responsável):
- **H240** **O aviso só "acorda" o sistema.** Depois de conferir a assinatura, o motor CONSULTA cada cobrança no provedor e decide pelo que a
  consulta devolver, nunca pelo corpo do aviso. O motivo: no Mercado Pago Point a assinatura cobre só o identificador da ordem, a hora e o número
  do pedido, não o corpo. Se a consulta não responder, nada muda e o worker consulta depois.
- **H241** **Quem fala com a maquininha é o servidor do totem** (nota B4 da revisão do PR 458), como no Pix do totem. O simulador ganhou três
  funções estreitas para o papel do totem: iniciar, consultar e cancelar. Aprovar e recusar continuam só nos testes e na homologação. Risco que
  fica, se o servidor do totem for invadido: ele pode mandar uma cobrança a outra maquininha da casa ou cancelar uma que espera. Ele **nunca
  confirma pagamento**: o banco recusa o "pago" gravado pelo papel do totem, e quem confirma é o aviso consultado ou o worker.
- **H242** **"Conferir" nunca libera.** É o `action_required` do Mercado Pago (o resultado ficou só na tela da maquininha), ou uma situação que o
  adaptador não sabe traduzir. A gerência é avisada uma vez. Dentro do prazo, a confirmação autenticada que vier depois libera. Depois do prazo,
  o pedido não é feito (fica "incerto") e, se o cliente pagou, o valor volta sozinho.
- **H243** **Uma cobrança esperando por maquininha**, como no Mercado Pago, que responde com erro a uma segunda ordem. Antes de mandar outra
  cobrança, o "Pagar" cancela a anterior desse totem (H83). O cancelamento só vale depois de confirmado pela consulta, porque a maquininha pode
  dar prioridade ao pagamento que já está em andamento. Se não valeu, o totem diz "A maquininha ainda está terminando o pagamento anterior" e
  nada é gravado. Um pagamento que chega depois do cancelamento segue o caminho do pago depois de vencer (devolução).
- **H244** O prazo da cobrança vai de 30 segundos a 3 horas, e a referência vale como chave de idempotência por 24 horas (Mercado Pago). Cada
  tentativa usa uma referência nova; a mesma referência nunca é repetida depois.
- **H245** A cobrança no totem vale **3 minutos**, contados pelo relógio do banco (o servidor do totem não escolhe o prazo). A reserva do
  estoque dura 8 minutos: os 3 mais 5 de folga para a confirmação chegar.
- **H246** No pedido, o cartão presencial entra como **"crédito"**, como o cartão online (H3 da 0058), porque a porta não diz se foi crédito,
  débito ou vale. A separação fica para o financeiro (T6), quando o adaptador disser.
- **H247** Os tempos do worker: confere a cada 5 s; pergunta ao provedor pela cobrança que está "mandando" há mais de 30 s; consulta a mesma
  cobrança no máximo a cada 10 s; espera 30 s depois do prazo antes de pedir o cancelamento; acompanha a cobrança incerta por 60 minutos.
- **H248** **A maquininha não responde** (ao mandar ou depois do prazo, sem resposta, ou o provedor não conhece a cobrança): o pedido não é
  feito e a reserva é solta. A cobrança fica "incerta" e a gerência recebe um aviso por cobrança (`totem.maquininha_sem_resposta`). Nunca se
  diz "nada foi cobrado" sem o provedor dizer. Passados os 60 minutos sem resposta, a gerência recebe outro aviso, para conferir no painel da
  adquirente (`totem.cartao_sem_confirmacao`).
- **H249** **A maquininha é ligada ao totem pela gestão** (quem gerencia os totens, H35): uma por totem e um totem por maquininha. Ligar outra
  maquininha desliga a anterior. Desligar com um pagamento esperando é recusado. A tela e a rota da gestão entram em outro PR. Situação final
  diferente da gravada (por exemplo, "cancelado" depois de "aprovado"): nada muda sozinho e a gerência é avisada uma vez
  (`totem.cartao_conflito`).

Revisão do PR 633 (26/12/2026), com as correções feitas no mesmo PR:
- **B1:** o cliente cancela no totem e o provedor diz que não conhece a cobrança. Antes, o totem mostrava "cancelado, nada cobrado".
  Agora a cobrança fica **incerta** (H248): o pedido não é feito, a reserva é solta, o worker continua consultando, a gerência é
  avisada e a tela mostra "sem_confirmacao". Para isso, a 0161 deixa o papel do totem levar a própria cobrança do cartão a
  "incerto", e a reserva sai junto, pelo gatilho da 0135.
- **L1:** quando a mesma chave chega pelas duas formas, quem perde recebe "Este pedido já foi feito".
- **L2:** a devolução escolhe o provedor pela forma do pagamento, e a conferência do cartão online deixa de fora o cartão presencial,
  mesmo quando os dois provedores têm o mesmo nome.
- **L3:** as devoluções que vêm no aviso também só acordam o sistema: vale o que a consulta de cada uma responder.
- **L4:** um aviso por cobrança e tipo, garantido por um índice parcial único em `aviso`.
- **L5:** novos testes do cancelado e do vencido que o provedor depois diz aprovado: uma devolução e nenhuma baixa.
- **L6:** o teste da 0149 confere a versão da volta pela lista das migrações aplicadas.
- **L7:** as regras CHECK novas entram com NOT VALID e são conferidas logo depois, com VALIDATE.
- **L8:** no cartão, o texto do limite de pedidos abertos por totem não fala em Pix.

## Adendo (26/12/2026): PR A3, a vitrine com dados reais: fotos, cozinha cheia e atalhos do almoço (H210 a H219, HIPÓTESES para o "ok")
Construído na branch `feat/totem-vitrine-real`, **sem migração** (a permissão nova do papel do totem entra pelo
`papeis-regras.ts`, que o `papeis.ts` aplica a cada implantação). Regra nova em `packages/dominio/src/totem-vitrine.ts`; a rota
da foto em `apps/totem/servidor/rotas-vitrine.ts` (`GET /api/totem/foto/<produto>?v=<versão>`); na fonte real
(`apps/totem/fonte/servidor.ts`) só o corpo de `situacao`, `descanso`, `cardapio` e `revisar` mudou (a tradução fica em
`fonte/vitrine.ts`). O cardápio do totem (`cardapioDoTotem`) passa a levar o campo `vitrine`: as versões das fotos, a cozinha
cheia, os pratos de preparo longo, os atalhos do almoço e as fotos do descanso. A conta da cozinha cheia do aviso do cardápio
saiu do meio do `cardapioOnline` para a função `cozinhaCheiaAgora` (loja-online.ts), que o aviso do cardápio da loja online e o
totem chamam (a revisão e o "Pagar" da loja online continuam com a conferência deles, que recusa o pedido do delivery).

Hipóteses (para o "ok" do responsável):
- **H210** **Cozinha cheia no totem é a MESMA da loja online**: a faixa de horário de agora já tem o limite de pedidos do delivery
  (Configurações, Loja online, "limite por faixa"). Conta **só os pedidos do delivery** na faixa (os do atendente e da loja
  online, menos os cancelados e os Pix vencidos); os do salão, do caixa e do próprio totem (canal loja) **não contam**. Sem limite
  configurado, nunca cheia. No totem ela só avisa (a faixa "Cozinha
  cheia agora" e o selo "Demora mais agora"); o totem **continua vendendo** (a loja física não tem esse limite). Um teste confere
  que o totem e a loja dizem o mesmo no mesmo estado (livre, cheia, e com pedido cancelado).
- **H211** **A foto do totem é a mesma da loja online e do site**: a foto ativa de um produto ativo de categoria ativa (a visão
  `loja_foto`, migração 0096), e só de produto marcado "vende no totem". Produto sem foto mostra o símbolo da casa (como hoje).
  Foto trocada, tirada ou produto tirado do totem some da tela em até 5 s.
- **H212** **"Demora mais agora"** aparece só com a cozinha cheia, nos produtos com **tempo de preparo de 15 minutos ou mais** no
  cadastro. O tempo em número não sai do servidor (só a lista dos ids).
- **H213** **Atalhos do almoço**: só aparecem se houver uma categoria com "prato do dia" ou "almoço" no nome (sem ligar para acento
  e maiúscula) com produto **à venda agora** (o horário da categoria decide o turno, RC-09); senão, nenhum. No máximo **2**, na
  ordem do cardápio; no cartão, o nome do produto em cima e o nome da categoria embaixo.
- **H214** **Fotos do descanso**: o cadastro não tem "destaque por turno" que o totem leia (os destaques do site ficam no painel do
  site, fora do papel do totem). Até haver, o descanso mostra os produtos **à venda agora que têm foto**, na ordem do cardápio, no
  máximo **8** (o turno sai sozinho do horário das categorias). Sem nenhum com foto, o descanso fica só com o título e a marca.
- **H215** **Permissão mínima**: o papel `erp_totem` ganha só a leitura da visão `loja_foto` (versão, tamanho e arquivo da foto
  ativa) e a execução de `site_slug` (a visão a usa; só troca letras de um texto), como o `erp_loja`. Da tabela `produto_foto`
  continua só com o id, o produto e se está ativa (nada do arquivo inativo, de quem enviou ou de quando). Testado no papel de verdade.
- **H216** **O tipo do conteúdo é conferido nos bytes**: só sai como `image/webp` o arquivo que é WebP de verdade; outro formato
  responde 404 e fica no registro do servidor (o envio pela gestão já refaz tudo em WebP: isto é a segunda barreira).
- **H217** **Limites e cache da rota da foto** (em memória, no arquivo dela): 600 por minuto por aparelho (a primeira abertura do
  cardápio pede todas as fotos de uma vez), 12.000 somando todos os totens, e 60 por minuto por IP sem o cookie do totem (antes de
  ler o banco; é o MESMO limite das outras rotas do aparelho, `limitarSemTotem` de rotas.ts, somando todas: a exceção escrita à
  regra "o aparelho primeiro"). Com o cookie, a rota começa por `exigirTotem` como as outras, antes até de conferir o id. Com a versão no endereço o aparelho guarda a foto para sempre
  (`private, immutable`); versão errada ou faltando leva à certa (308).
- **H218** Antes da primeira previsão do servidor (a fonte real só sabe a faixa de tempo depois de revisar um pedido), a faixa da
  cozinha cheia diz "os pedidos estão levando mais tempo", sem número (antes ficava "pedidos levando " com o número vazio).
- **H219** A foto de cada linha de "Seu pedido" é a do cardápio que a tela já tem (o servidor já manda o produto de cada linha);
  nenhum campo novo na revisão.
## Adendo (26/12/2026): a rota da batida do totem (H205 a H209, HIPÓTESES para o "ok")
Construído na branch `feat/totem-batimento-rota`, sem migração (checklist da revisão do PR 440, B2). A batida do PR T1b agora chega
ao servidor: o relógio do app (`apps/totem/fonte/batimento.ts`, a cada 30 s, só com a fonte de verdade) chama, pela fonte real,
`POST /api/totem/batimento` (`apps/totem/servidor/rotas-batimento.ts`), que confere a origem, lê um corpo pequeno e chama
`registrarBatimentoDoTotem` (começa por `exigirTotem`; grava pela função `totem_batimento` do papel `erp_totem`, uma vez a cada
20 s, H50). O papel do totem não ganhou nada. A "Última conexão" da gestão e o alerta "totem sem sinal" / "voltou" do worker já
existiam: agora andam com o aparelho de verdade.
- **H205** **Limite por IP antes do banco** para quem o servidor do totem ainda não conhece (sem cookie, token inventado, totem
  revogado ou de outra unidade): é o **mesmo limitador** das outras rotas do aparelho para quem não é totem (`semTotem` de
  `rotas.ts`, exportado como `limitarSemTotem`: **60 por minuto por IP**, somando as rotas, e o fusível dele, **6.000 por minuto**,
  somando todos os IPs; revisão de outro PR do totem). Passou disso, a resposta é "muitos toques" (429) sem tocar no banco nem na
  auditoria.
- **H206** **O totem de verdade não conta no IP nem no fusível de quem não é totem** depois da primeira batida aceita (todos os
  totens saem pelo mesmo IP da loja, e do wi-fi dos clientes: uma enxurrada de batidas falsas, de um IP ou de muitos, não pode deixar
  o totem de verdade "sem sinal"; revisão do batimento, B1). Ele continua conferido no banco a **cada** batida (a revogação vale na
  hora; o recusado, 401 ou 403, deixa de ser conhecido e volta a contar no IP) e tem os limites **só dele**, em
  `rotas-batimento.ts`: **6 por minuto por totem** (ele bate 2; a folga é para a tela que recarrega) e um fusível **só dos
  conhecidos** (6.000 por minuto), que nenhum estranho gasta (só um token aceito pelo banco vira conhecido). Quem é "conhecido" fica
  só na memória do servidor do totem (até **1.000** totens; passou disso, o mais antigo é esquecido e volta a contar no IP).
  **Risco que fica (revisão, L2):** depois de **reiniciar o servidor do totem**, nenhum totem é conhecido até a primeira batida aceita.
  Nesse intervalo, um cliente no wi-fi da loja que mande muitas chamadas sem ser totem gasta o limite do IP (o mesmo das outras rotas)
  e pode impedir os totens de voltarem a ser conhecidos enquanto durar a enxurrada (a loja vê "sem sinal" depois de 3 minutos); uma
  enxurrada de muitos IPs pode fazer o mesmo pelo fusível. Não há cota à parte para o token no formato do aparelho (o limite dos
  desconhecidos é o comum, por decisão da revisão; o formato é fácil de imitar). Nada é cobrado, gravado errado ou liberado: o efeito é
  o alerta falso, até a enxurrada parar.
- **H207** **Resposta sem nada interno**: só `{ proximaEmSegundos, agora }` (nem o número do totem, nem se gravou, nem a hora da
  última conexão). Totem não pareado ou revogado: **401** com "Este aparelho não está pareado como totem."; de outra unidade:
  **403**; limite: **429**; banco fora do ar: **409** com a frase de fora do ar. Sem cache e fora da busca, como as outras rotas.
- **H208** **Corpo de até 256 bytes** (`{}` ou `{ "estado": {...} }`). O estado do papel, da impressora e da maquininha continua
  **ignorado** (H53); a fonte só o manda quando houver aparelho (hoje manda `{}`). Corpo maior ou JSON quebrado: 400. **De
  propósito, o corpo é lido ANTES do banco** (antes de `registrarBatimentoDoTotem`, que confere o aparelho), depois dos limites: é
  pequeno, e o corpo grande ou quebrado não chega ao banco nem à auditoria. É a exceção registrada no `telas.teste.ts`
  (`EXCECOES_DA_PORTA`, com `permitidoAntes: /corpoJson\(/`: só a leitura do corpo pode vir antes; a porta, nada de banco antes
  dela e a origem antes dela continuam conferidos) e escrita no arquivo da rota.
- **H209** O **aparelho recusado** (401/403) espaça a batida junto com as outras perguntas da fonte real: **uma pergunta por minuto**
  (a mesma espera que já valia para o cardápio e o pagamento), para não encher a auditoria; reconhecido de novo, volta na batida
  seguinte.

## Adendo (26/12/2026): "Chamar atendente" avisa a equipe de verdade (H220 a H226, HIPÓTESES para o "ok")
Construído na branch `feat/totem-chamar-atendente` (tarefa A5, migração **0163**), pelas regras de sempre. Antes, o botão só mostrava
"Já avisamos a equipe" e a fonte real não mandava nada. Agora o toque vai ao servidor do totem (`POST /api/totem/chamar`, arquivo
próprio `apps/totem/servidor/rotas-chamado.ts`: exigirTotem, origem conferida, corpo pequeno e limite por aparelho), que chama uma
função estreita do banco (`totem_chamado_abrir`, SECURITY DEFINER, só do papel `erp_totem`, pelo resumo do token). A regra fica em
`packages/dominio/src/totem-chamado.ts`. Usa os avisos que já existem (E05, decisão 0013): por cargo ativo, unidade e turno, no sino e
na central de alertas. Nenhum canal novo.
- **H220** O aviso vai para os **cargos de atendimento da unidade do totem: atendente e supervisor** (os mesmos do "Chamar o
  atendente" da mesa), urgente, valendo até o fim do turno (aviso operacional). Tipo `totem.chamado`, título "Totem chamou".
- **H221** **Um chamado aberto por totem.** Tocar de novo com o chamado aberto mostra **"A equipe já foi chamada"** ("Alguém já está
  vindo até você. Seu pedido continua aqui.") e não manda outro aviso. Toques ao mesmo tempo dão um chamado só (trava por totem e
  índice único no banco).
- **H222** Chamado aberto há **5 minutos** sem ninguém marcar "atendido": o toque seguinte fecha esse como **"sem resposta"** (pelo
  sistema) e abre outro, **com um aviso novo** (a equipe é lembrada). O aviso antigo aparece resolvido pelo sistema.
- **H223** **No máximo um chamado novo por minuto por totem** (no banco), mesmo que o anterior já tenha sido atendido: dentro do
  minuto, a tela mostra "A equipe já foi chamada". Na rota, além disso, **10 toques por minuto por aparelho** (e um fusível geral de
  1.200 por minuto); passou disso, a tela diz "Não conseguimos avisar a equipe. Peça ajuda no caixa."
- **H224** A tela do totem **não tem motivo para escolher** (o protótipo não tem). O aviso diz o **nome do totem, o horário e onde o
  cliente está** (por exemplo "Totem 1: um cliente chamou o atendente às 14h05 (no pagamento)."). **Nenhum dado pessoal**: o totem não
  sabe quem é o cliente (nem o nome para chamar, nem a conta do app vão no aviso).
- **H225** **"Atendido" é o "Resolver" do aviso** no sino ou na central de alertas, por quem recebeu e pode atender (a ação
  `pedidos.lancar`, a mesma do "atendido" da mesa; sem ação nova na matriz). Fica gravado **quem e quando** (hora do banco; RC-17),
  uma vez. Para os outros que receberam, o aviso aparece resolvido, com o nome de quem atendeu. O "Desfazer" da central desfaz só a
  resolução da pessoa; o chamado continua atendido (o fato não se apaga).
- **Limites da rota:** o do aparelho fica no próprio arquivo, de propósito (`LIMITES_DO_CHAMADO` em `rotas-chamado.ts`: a regra das
  rotas novas do totem é um arquivo por assunto, sem crescer o `LIMITES` de `rotas.ts`). O de quem chega **sem o cookie** do totem é
  o MESMO das outras rotas (`limitarSemTotem`, exportado de `rotas.ts`, `LIMITES.semTotem`): um estranho não ganha outra cota por IP.
- **Revisão (26/12/2026, sem bloqueio; pontos leves):** o toque e o "atendido" ao mesmo tempo não dão erro (o chamado aberto é lido
  travado; o "sem resposta" só fecha o que ainda está aberto, senão "já chamamos"); "Resolver" só enquanto o aviso vale (depois, a
  frase "Este chamado do totem já venceu (o turno acabou)..."); "sem resposta" só pelo sistema (o gatilho recusa da gestão); o
  horário do aviso no fuso da unidade.
- **H226** Os chamados ficam para sempre (tabela `totem_chamado`, só encerra uma vez; a volta da 0163 é recusada com dados; ida e volta com `lock_timeout` de 5 s, como a 0149 e a 0152, para não segurar as vendas). A gestão
  lê e só marca o atendido; o papel do totem não lê nem grava a tabela nem os avisos; o worker e a loja não leem.

## Adendo (27/12/2026): PR T5-2b, ligar a maquininha de cada totem pela gestão (H291 a H295, HIPÓTESES para o "ok")
Construído na branch `feat/totem-maquininha-gestao`, sem migração (as tabelas são as da 0161). Em **Configurações → Totens**, logo
abaixo dos totens, entrou o bloco **"Maquininhas dos totens"**: para cada totem pareado, a maquininha ligada agora, quem ligou e quando,
"Ligar maquininha" / "Trocar maquininha" (uma gaveta com o número), "Desligar" (pergunta antes) e o histórico de todas as ligações, com
quem ligou, quem desligou e quando (nada se apaga). Rotas novas na gestão, em `rotas/aparelhos.ts`: `GET /api/totens/maquininhas`,
`POST /api/totens/[id]/maquininha` e `POST /api/totens/[id]/maquininha/desligar`. Nada muda no totem (a tela do cartão é o T5-2c).

Hipóteses (para o "ok" do responsável):
- **H291** O número da maquininha é o identificador do terminal no **Mercado Pago Point**: o tipo do aparelho, dois sublinhados e o
  número de série (ex.: `NEWLAND_N950__N950NCB123456789`; `docs/integracoes/mercado-pago-point-perguntas.md`). A gestão aceita
  minúsculas e espaços nas pontas e guarda em maiúsculas; qualquer outro formato é recusado, com o exemplo. Se um dia vier outra
  adquirente, a regra do formato muda junto com o adaptador dela.
- **H292** Quem liga, troca e desliga a maquininha é **quem já gerencia os totens** (`totens.gerenciar`, H35: sócios, administrador e
  programador), na própria unidade. Nenhuma ação nova.
- **H293** O histórico mostra **todas** as ligações de cada totem, a mais recente primeiro, com quem ligou, quem desligou e quando.
  Ligar outra maquininha desliga a anterior na mesma hora (as duas ficam no histórico).
- **H294** Uma maquininha fica ligada a **um totem por vez**: ligar a mesma em outro totem é recusado ("já está ligada a outro totem.
  Desligue lá primeiro"). Desligar (ou trocar) com um pagamento esperando nela é recusado.
- **H295** Sem o pagamento com cartão ligado no servidor (sem `ERP_CARTAO_PRESENCIAL_PROVEDOR`), a seção mostra o histórico, mas
  **não deixa ligar** e diz o porquê. O provedor é sempre o do servidor, nunca o que a tela manda.
- **H296** **Revogar o totem desliga a maquininha dele na mesma hora** (mesma transação, com quem revogou como autor e o registro na
  auditoria). Assim, ela pode ser ligada a outro totem, por exemplo ao parear um aparelho novo no lugar. Revogar com um pagamento aberto
  na maquininha (o cliente pagando) é recusado, com a frase do porquê; terminado o pagamento, revoga.

Revisão do PR 656 (27/12/2026), com as correções no mesmo PR:
- **B1:** a H296 acima.
- **M1:** duas pessoas ligando a mesma maquininha ao mesmo tempo dá "já está ligada a outro totem", nunca erro interno.
- **M2:** a troca e o desligar com pagamento aberto são recusados pela conferência do domínio, que trava a ligação antes de
  conferir, e não pela frase do gatilho. O gatilho da 0161 continua de defesa.
- **M3:** teste do totem de outra unidade: não liga, não aparece na lista e não desliga.
- **L1:** o texto do desligar diz o que o banco faz (pagamento aberto agora).
- **L2:** o comentário marca a regra das letras como hipótese (H291).
- **L3:** a tela marca a ligação feita com outro provedor.
- **L5:** a gaveta tem o passo de revisar antes de ligar.
- **Pendência (L4):** a homologação ainda não tem `ERP_CARTAO_PRESENCIAL_PROVEDOR`; o coordenador cuida.

## Adendo (26/12/2026): o Pix do totem pago e ainda sem confirmação (H270 a H274, e H290, HIPÓTESES para o "ok")
Item 2 da lista "Para o T3a, da faxina". Construído na branch `feat/totem-aviso-pago-sem-confirmacao` (migração **0167**), pelas regras
de sempre. Enquanto o Pix do totem não é confirmado, o totem fica preso na tela do Pix, de propósito, para não cobrar duas vezes. Quando o
banco JÁ disse que foi pago e a confirmação não terminou (deu erro e vai ser tentada de novo, ou ficou presa numa trava), o cliente fica
esperando na frente do totem sem a equipe saber. O que entrou:
- **O fato "o banco disse pago"** (`totem_pago_visto`, uma linha por cobrança, a primeira vez, com a hora do pagamento quando o banco a
  deu), numa instrução curta e fora da transação da confirmação, sem travar a cobrança (sem chave estrangeira para ela, de propósito; o
  gatilho confere que ela existe e é Pix do totem):
  - pela **conferência do worker**, logo que o banco responde "paga", ANTES de tentar confirmar: se a confirmação ficar presa numa
    trava (da cobrança ou do estoque), o fato já está lá. A marca "conferida" da conferência não espera mais a trava da cobrança: a
    cobrança presa não segura a consulta;
  - pelo **aviso autenticado do banco**, só quando a confirmação dá erro (ou os dados vêm inválidos). O caminho que confirma na hora
    fica igual ao de antes (nenhuma escrita a mais: a 1ª versão gravava antes e atrasava o aviso na corrida com o worker).
- **A vigia** (`avisarPagoSemConfirmacaoNoTotem`, no worker, num **ciclo próprio**, a cada 30 s: a conferência pode ficar presa numa
  confirmação travada, e é aí que o aviso precisa sair): a cobrança que o banco disse paga há mais de 2 minutos e que ainda não ficou paga
  nem foi para devolver vira UM aviso urgente, mesmo com dois workers e a conferência ao mesmo tempo (a linha do fato é travada e marcada
  com o aviso na mesma transação). A confirmação em andamento é esperada até 2 s: se termina paga, nada de aviso; se continua presa, o
  aviso sai. O erro de uma cobrança vai para o log e não segura as outras. Só o último dia de fatos é lido.
- **O aviso some sozinho** (resolvido pelo sistema, na central de alertas e no sino) quando a cobrança fica **paga** ou vai para
  **devolver**. Vencer ou cancelar NÃO resolve: o dinheiro pode estar pago e sem confirmação.
- **Só aviso:** nada é liberado, confirmado nem cobrado por aqui. A cozinha só recebe o pedido pela confirmação de sempre.
- **Sem `lock_timeout` na confirmação** (pensado e deixado de fora): a confirmação do pagamento espera a trava como sempre (plano G3,
  `estoque-espera.ts`: nunca espera curta na confirmação). Com o fato gravado antes e a vigia em ciclo próprio, a confirmação presa já
  gera o aviso; uma espera curta só trocaria a confirmação que termina por uma que tenta de novo a cada 30 s.
- O worker passou a ler o número e o nome do totem (só essas duas colunas; nunca o token, o pareamento nem os códigos): o texto do aviso
  traz o nome. O ensaio da homologação confere que são exatamente essas.

Hipóteses (para o "ok" do responsável):
- **H270** A equipe é avisada **2 minutos** depois de o banco dizer que o Pix foi pago sem a confirmação terminar.
- **H271** O aviso vai ao **atendente e ao supervisor** da unidade do totem (quem fala com o cliente no salão); não ao caixa nem à
  gerência (a gerência continua com os alertas de dinheiro de sempre, como o "Pix não conferido").
- **H272** O texto: "Totem da entrada: o Pix foi pago às 14:03, mas o sistema ainda não confirmou. O cliente está esperando no totem.
  Não cobre de novo: chame a gerência para conferir. Quando confirmar, o pedido vai sozinho para a cozinha." Sem a hora do pagamento
  (o banco não informou): "o banco avisou às 14:05 que o Pix foi pago". Sem valor, sem nome do cliente, sem número do pedido.
  **Atualizado em 30/12/2026 (PRs 744 e seguinte; decisão 0057, atualização de 29/12):** o fim do texto passou a ser "Se confirmar
  nos próximos minutos, o pedido vai sozinho para a cozinha; senão, o valor volta ao cliente.", porque o Pix pago visto agora tem
  prazo (30 minutos): passado, ele encerra sem confirmação, e esse encerramento também resolve o aviso (a H273 também mudou nisso).
- **H273** O aviso some quando a cobrança fica paga ou vai para devolver; vencer ou cancelar não resolve. Se nada acontecer, ele vale 2
  horas na caixa de quem ainda não o recebeu.
- **H274** **Só o Pix.** O cartão presencial do totem (PR 633, migração 0161, adendo acima) já tem os avisos dele ("conferir" na maquininha,
  maquininha sem resposta, sem confirmação, conflito), para a gerência. O "cliente diz que pagou" (um botão no totem) não existe hoje e
  não foi criado.
- **H290** (registrada na revisão do PR 643, sem mudança de código) Quando várias confirmações ficam presas pela mesma causa (a mesma
  trava do estoque, por exemplo), só a **primeira** cobrança é avisada: a conferência do worker para nela, e as seguintes nem chegam a
  ser consultadas. Um aviso já chama a equipe para o totem; quando a causa sai, a conferência segue e confirma as outras.

## Adendo (26/12/2026): PR T3b parte 2c, "repetir o último pedido" (H230 a H236, HIPÓTESES para o "ok")
Construído na branch `feat/totem-repetir-ultimo` (migração **0160**), pelo plano `cerebro/frentes/totens-plano-t3b2-t2c.md`
(seção A, item 8) e pela decisão do responsável de 25/12/2026, item 4 ("último pedido pago em qualquer ponto, sem observação"; "qualquer ponto"
ajustado para app e totem, H230).
O que entrou:
- **No totem**, depois do "Sou eu" (H78), o cardápio mostra no alto o cartão do protótipo **"Ana, repetir seu último pedido?"**
  com a lista (quantidade e nome, sem valor nenhum) e a tecla **Repetir**. Ao tocar, o totem pergunta de novo ao servidor, põe no
  carrinho o que está à venda e mostra **"Seu último pedido foi para o pedido, menos:"** com o que não entrou e o motivo
  ("Acabou por hoje.", "Fora do horário agora...", "Este produto não está mais no cardápio."). Depois, o "Revisar" normal dá o
  preço de hoje e confere tudo de novo (RC-09, horário, "vende no totem"; a regra das 3 somada no carrinho todo quando o PR 622
  entrar, porque ela fica na mesma conferência).
- **No servidor**, a rota `POST /api/totem/conta/repetir` (arquivo próprio `apps/totem/servidor/rotas-repetir.ts`): começa por
  `exigirTotem`, origem conferida, corpo de até 256 bytes, limite por aparelho. A regra fica em `packages/dominio/src/totem-repetir.ts`
  e usa a MESMA conferência do carrinho do totem (`conferirItensDoCarrinho`, ponto "totem").
- **No banco (0160)**, uma função estreita só do papel do totem, `totem_conta_ultimo_pedido(token)`: só responde para a conexão
  aberta e confirmada daquele totem (a mesma regra das entradas, 0141, e dos prêmios, 0151); sem ela, nulo. Devolve só produto,
  quantidade e escolha (os itens que voltam saem de uma ajudante, `totem_repetir_itens`, que nenhum papel executa). O papel do
  totem continua sem ler conta, pedido, pagamento ou Clube. O ensaio da homologação conhece as duas funções.

Hipóteses (para o "ok" do responsável):
- **H230** Vale só o pedido que a **própria pessoa fez com a conta**: o do app (entrega ou retirada) e o do totem. A comanda de
  mesa ou balcão ligada à conta do Clube **não** conta, mesmo fechada e mais recente: repetir a comanda da mesa inteira confunde
  (ajuste pedido pelo coordenador em 26/12/2026, antes da revisão).
- **H231** "Pago" é: com pagamento maior que zero que não foi estornado (o estorno do caixa, a devolução automática e o
  cancelamento com estorno não contam) e o pedido não cancelado. **O pagamento parcial conta** (revisão, L3). O pedido do app pago
  há pouco, ainda na cozinha, já conta; o que espera o Pix (ou o pagar na entrega ainda não pago) não. Vale o de pagamento mais
  recente **que tenha pelo menos 1 item que volte**: o pedido com tudo cancelado é pulado e vale o anterior (revisão, L2). O
  pedido feito em serviço também conta (é da própria pessoa).
- **H232** Os itens: só os que foram para a cozinha; sem os tirados antes do envio; o que foi cancelado depois sai (a quantidade
  cancelada não volta); o envio por partes conta uma vez; no máximo 30 linhas e 20 por linha (o carrinho do totem).
- **H233** O nome que aparece é o do **cardápio**; o produto fora do cardápio (desativado ou de categoria escondida) aparece como
  "Produto fora do cardápio", sem o nome do cadastro (a mesma frase do carrinho; revisão, L1). O banco nem devolve o nome.
  Nunca volta: o preço de antes, a **observação** (texto livre, pode ter apartamento ou telefone; o "sem cebola"
  escolhido no totem vai nela, então também não volta), o **prêmio do Clube** (a troca se escolhe de novo, com a confirmação no
  celular), o desconto, o número da conta ou do pedido, a data e o endereço. O totem continua vendo só o primeiro nome (H15).
- **H234** O cartão fica no alto do **cardápio** (como no protótipo), não no "Onde você vai comer?" (que nunca pula a escolha, H11).
  Uma vez por pedido; só aparece quando pelo menos um item pode entrar agora (sem nenhum, nada aparece). Outra conta que entra
  depois, no mesmo pedido, pode repetir o dela; o que já está no carrinho fica (o pedido é do totem, H12).
- **H235** Limite: 20 por minuto por totem (a tela pergunta ao abrir o cardápio e ao tocar "Repetir") e 2.400 por minuto somando
  todos os totens.
- **H236** Se o carrinho somado passar de 30 linhas ou do teto de unidades da loja, o "Revisar" recusa como sempre e a pessoa tira
  o que não quer (o repetir não corta nada sozinho). O adicional que o cardápio de agora não tem mais deixa o item de fora
  ("Esta escolha não existe mais"), nunca entra sem o grupo (revisão, L5).

## Adendo (27/12/2026): A4, o "Combina com" com dados reais (H280 a H285, HIPÓTESES para o "ok")
Branch `feat/totem-combina-real`, migração **0169**. A fonte real do totem devolvia uma lista vazia no "Combina com"; agora o
servidor do totem responde com sugestões de verdade. Não existe cadastro de sugestões: a regra é automática e reversível.

- **Rota**: `GET /api/totem/combina/<produto>` (`apps/totem/servidor/rotas-combina.ts`), com o aparelho conferido (`exigirTotem`),
  o limite por aparelho no próprio arquivo e, sem cookie, o MESMO limite por IP das outras rotas (`limitarSemTotem`). A resposta
  leva **só os ids** (até 3) e a hora do servidor: nada de contagem, pedido, pessoa ou valor; a tela acha o nome no cardápio.
- **Regra** (`packages/dominio/src/totem-combina.ts`): os mais pedidos junto com o produto, só do que está à venda agora no totem
  (a mesma disponibilidade e horário do cardápio do totem, RC-09, e "vende no totem"), nunca o próprio produto, **nunca
  sobremesa** (`sugestoesSemSobremesa`, antes de contar as 3), até 3, com uma opção leve.
- **O totem não lê pedidos para isso**: a função estreita `totem_combina_com` (SECURITY DEFINER, caminho fixo, só o `erp_totem`
  executa; entrou nas listas do `ensaio-local.sh`) recebe o resumo do token do aparelho, acha a unidade dele e devolve só pares de
  ids e a posição (até 10 por produto).

Hipóteses (para o "ok" do responsável):
- **H280** "Pedido junto" = no mesmo pedido, na mesma unidade, nos **últimos 30 dias**, em qualquer canal; conta cada pedido uma
  vez (não a quantidade). Empate: o produto de id menor.
- **H281** A **opção leve é uma bebida**, reconhecida pelo nome da categoria (bebida, suco, refri, água, chá), como a sobremesa:
  a bebida mais pedida junto; sem ela, a bebida mais barata à venda. Vai por último na lista.
- **H282** O servidor do totem guarda os "mais pedidos juntos" por **10 minutos** e o que está à venda por **15 segundos**,
  sempre **por unidade**. Um produto que acabou sai das sugestões em até 15 s (e a tela já tira o que não está à venda no
  cardápio dela). A leitura vazia (unidade ainda sem histórico) fica só 15 s: os primeiros pedidos passam a contar logo.
  O que o totem mostra tem uma regra só (`itensDoTotem`), a mesma do cardápio do totem e do "Combina com".
- **H283** **Sem histórico** bastante, completa com **outras categorias à venda agora** (nem a do produto, nem bebida, nem
  sobremesa), uma de cada, na ordem do cardápio. O horário de venda de cada produto já é o do turno.
- **H284** Só contam itens que **foram à cozinha** (rodada enviada) e **não foram tirados**; pedido **cancelado** não conta. O
  pedido pago e devolvido depois conta (foi pedido junto).
- **H285** Sem nenhuma bebida à venda, a lista vai **sem a opção leve** (só as outras, até 3), em vez de sugerir outra coisa como
  "leve".

## Adendo (27/12/2026): o servidor informa a última cobrança do totem (lista "Para o T3a, da faxina", item 1; H275 a H279, HIPÓTESES para o "ok")
Branch `feat/totem-ultima-cobranca`. Sem migração nem permissão nova: o papel `erp_totem` já lia as colunas usadas e a função
`totem_cobranca` (0120). Nenhum caminho novo de gerar Pix: a rota só lê, e o Pix continua nascendo só no "Pagar", pela porta única.
- **H275** **O aparelho que abre com o armazenamento do navegador novo ou apagado pergunta ao servidor pela última cobrança DELE**
  (`GET /api/totem/ultima`, `apps/totem/servidor/rotas-ultima-cobranca.ts`; regra em `packages/dominio/src/totem-ultima-cobranca.ts`).
  A resposta é só o número da cobrança, comer aqui ou levar, o vencimento do Pix e a hora do servidor: nada da pessoa (nome, conta,
  itens) e nem o valor. Com ela, a fonte guarda a cobrança como se nunca tivesse saído do aparelho, e tudo segue o caminho de
  sempre: Pix aberto volta para a tela do Pix com o QR e o valor da PRÓPRIA cobrança (o total que a pessoa viu); paga, mostra a
  senha; devolvida, a devolução. "A última" é: a cobrança aberta mais recente deste totem (mesmo com uma encerrada mais nova);
  senão a mais recente de todas, só se acabou com pagamento há até 30 minutos (paga; ou devolvida, contando do vencimento do Pix),
  a mesma janela da tela. A busca confere o token do aparelho nas duas leituras (`totem_do_token` e `totem_cobranca`).
  **Só o Pix.** O cartão presencial (motor da T5-2a, PR 633) ainda não tem tela no totem (T5-2c), e a fonte retoma pelas rotas do
  Pix: uma cobrança de cartão retomada como Pix seria cancelada sem perguntar à maquininha, com o cliente talvez pagando nela. Por
  isso a `/ultima` só devolve cobrança de Pix (teste em `packages/dominio/testes/totem-cartao.teste.ts`). A T5-2c, que liga o
  cartão na tela, estende a regra: a forma na resposta e a retomada pelas rotas do cartão (situação e cancelar do cartão).
- **H276** Uma cobrança depois dela (mesmo cancelada) quer dizer que o totem já seguiu para outro cliente: a de antes não volta.
  **A devolução só volta se a cobrança foi paga DENTRO do prazo, com o Pix ainda na tela** (revisão do PR 645, L5): o Pix pago
  depois de vencer, o que só confirmou depois de o sistema encerrar (motivo `confirmado_apos_encerrar`), o cobrado depois da
  conferência e o QR cancelado no totem que alguém pagou (`cobranca_encerrada`) já tinham saído da tela (ela mostrou "vencido" ou
  voltou ao início): não voltam; a devolução corre sozinha e a gerência é avisada, como sempre.
  **Limite aceito:** o servidor não sabe se a senha já foi vista. Se o armazenamento for apagado nos 30 minutos depois de um
  pagamento e antes do próximo pedido, a senha já vista aparece de novo uma vez, por 20 segundos (só número, previsão e onde
  retirar; nada da pessoa). Gravar "vista" no servidor pediria uma escrita nova do totem; não vale para esse caso raro.
- **H277** **Só pergunta quando o armazenamento não tem a marca do totem** (`erp_totem_aparelho`; `fonte/retomada.ts`). **A marca só
  é gravada quando o servidor RESPONDEU** qual é a última cobrança (depois de guardar a cobrança achada; revisão do PR 645, B1):
  aberto sem rede e recarregado sem apagar, o armazenamento continua sem a marca e a pergunta é feita de novo, e o "Pagar" não gera
  outro Pix enquanto ela não tiver resposta. Com a marca, o que está guardado vale, inclusive "nada" (a senha vista e esquecida não
  volta ao recarregar). Sem armazenamento nenhum (bloqueado), pergunta a cada abertura. Um aparelho de antes da marca, com uma
  cobrança guardada, ganha a marca na hora (o armazenamento não foi apagado). A resposta que chega depois de outra (duas perguntas
  ao mesmo tempo) ou depois de um "Pagar" começar não guarda nada.
  **Limite aceito (L-a, revisão do PR 645):** um "Pagar" da página antiga ainda sendo gravado no servidor quando o quiosque reinicia
  e apaga o armazenamento. A página nova pergunta pela `/ultima` e recebe "nenhuma"; o "Pagar" antigo termina de gravar a cobrança
  A; o "Pagar" seguinte gera B, e ficam 2 cobranças abertas no mesmo totem. A janela é de poucos segundos (a espera do estoque no
  "Pagar"), e o banco já aceita até 2 abertas por totem (H40). A chave do "Pagar" antigo sumiu com o armazenamento, então a página
  nova não acha A pela chave; o QR de A nunca apareceu na tela (ninguém tem como pagá-la), e ela vence sozinha em 15 minutos (o
  worker solta o estoque). **Alternativa, para decisão do responsável:** o servidor recusar (ou encerrar) a cobrança nova quando
  já houver outra aberta no mesmo totem, ou seja, mudar a H40 de 2 para 1 aberta por totem. Até ele decidir, fica como está.
- **H278** **O cookie do pareamento apagado junto continua "fora do ar"**: sem o cookie, esta rota também recusa (401, com o limite
  comum de quem não é totem, `limitarSemTotem`, antes do banco), e o totem não vende nem cobra até ser pareado de novo em `/parear`.
  Uma cobrança aberta daquele aparelho vence sozinha em 15 minutos (o worker solta o estoque); paga, vai para a cozinha como sempre.
- **H279** Até o servidor responder, o "Pagar" não gera Pix ("Sem resposta agora. Tente de novo.") e a retomada pergunta de novo em
  5, 10, 20 e 30 s. Resposta fora do formato conta como sem resposta. Limite da rota: 20 por minuto por totem e 2.400 somando todos.

Evidência: `apps/totem/testes/fonte-servidor-pix.teste.ts`, bloco "o armazenamento do aparelho foi apagado" (contra o PostgreSQL,
no papel `erp_totem`, pelas rotas de verdade: no meio do Pix volta a mesma cobrança com o mesmo valor e sem gerar outra; o próximo
Pagar acaba com a de antes primeiro; paga volta com a senha e, vista, não volta; mais de 30 minutos, ou outra cobrança depois:
nada; outro totem não vê; sem cookie, token inventado ou totem revogado: 401; a resposta só tem os quatro campos; sem resposta, o
Pagar não gera; apagado e aberto sem rede, recarregado sem apagar: pergunta de novo e nunca ficam duas abertas (B1); a aberta mais
antiga vence a encerrada mais nova (L1); a resposta atrasada não guarda nada (L2); o número de um totem com o token de outro: nada
(L4); o Pix pago depois de vencer não volta (L5));
`apps/totem/testes-tela/servidor-apagado.spec.ts` (1080 x 1920: apagado no meio do Pix e depois do pagamento); `telas.teste.ts`
(lista fechada `ROTAS_DO_SERVIDOR`: a porta antes do banco e o limite); sem cookie, a cota é a comum de quem não é totem (teste). Sabotagens: sem a janela dos 30 minutos no servidor, sem a pergunta
antes do Pagar, sem a pergunta ao abrir, sem `limitarSemTotem`, a marca gravada ao abrir (B1), sem a regra do prazo da devolução
(L5) e sem a preferência pela aberta (L1): vermelhos. A resposta atrasada (L2) tem duas guardas (a pergunta já respondida e o
"Pagar" começado): sem só uma delas fica verde; sem as duas, vermelho.

## Adendo (26/12/2026): o adaptador da Mercado Pago Point (H250 a H262, HIPÓTESES para o "ok")

Decisão do responsável (26/12/2026): a maquininha do totem será a **Mercado Pago Point**, e tudo se constrói para ela. As respostas
por escrito do Mercado Pago chegam depois do fim de semana. Por isso o adaptador segue **só** a documentação oficial
(`docs/integracoes/mercado-pago-point-perguntas.md`, PR 628, e as páginas que ele cita), e o que ela não confirma virou hipótese,
sempre com o comportamento mais seguro. Isso ajusta a **H80**: o adaptador fica pronto antes das respostas. **Ligar de verdade**
continua dependendo das respostas por escrito e do teste do aparelho na loja (RC-04). Branch `feat/cartao-mercado-pago-point`,
migração **0165**, sobre a porta da T5-2a (H240 a H249). A API de verdade **nunca** foi chamada (não há credencial). Os testes usam
um servidor da Mercado Pago **falso**, local, no formato exato dos exemplos da documentação, e o adaptador passa no **mesmo
contrato** da porta que o simulador (H87).

O que entrou:
- `packages/dominio/src/cartao-presencial-mercado-pago.ts`: o adaptador `ProvedorCartaoPresencialMercadoPago`, que faz:
  - criar a ordem: `POST /v1/orders`, `type: point`, com `X-Idempotency-Key`. 409 do terminal ocupado → `TerminalOcupado`. 423 → espera e repete;
  - consultar a ordem: `GET /v1/orders/{id}`, com o mapa da porta;
  - cancelar: `POST /cancel`. Com a ordem `at_terminal`, manda o cabeçalho `x-allow-cancelable-status: at_terminal`. O 202 não é "cancelado";
  - devolver o valor inteiro: `POST /refund`, com o corpo `{}`;
  - conferir a assinatura do aviso.
- Migração 0165: guarda a ligação da nossa referência ao número da ordem da Mercado Pago (`order_id`), cada envio da criação,
  cada recusa certa e as devoluções aceitas. Só inserção (RC-17). O servidor do totem (`erp_totem`) inicia, consulta e cancela
  como no simulador da 0161 (nota B4), só por quatro funções estreitas (`cartao_presencial_mp_linha`, `_pedir`, `_enviar` e
  `_gravar_ordem`), sempre pela referência. Ele nunca lê as tabelas nem faz a devolução. A loja e o site não têm nada.
- A rota pública do aviso, `/api/cartao-presencial/aviso/[provedor]`, na **gestão** (onde já fica o aviso do Pix), no mesmo padrão:
  - só o provedor ligado;
  - limite por endereço e no total;
  - corpo de até 16 KB;
  - resposta sem nada interno.

  Ela passa adiante os parâmetros da URL (`data.id`) e responde em até 12 s (a Mercado Pago espera 22 s). Chama o tratador do motor,
  `tratarAvisoCartaoPresencial` (T5-2a), que consulta cada cobrança e cada devolução antes de aplicar.
- **Quando a resposta da criação se perde** (H254, texto corrigido na revisão): sem o número da ordem, a consulta e o
  cancelamento dão ERRO e nunca dizem "não conheço". O motor não repete a referência (cada tentativa tem uma nova), então a
  cobrança fica **incerta**, o worker continua consultando, e o alerta de 60 min avisa a gerência para conferir no painel. Só
  o **aviso autêntico** da ordem a reencontra: a consulta dele traz o `external_reference`, que liga a ordem à nossa cobrança.
  Repetir a criação com a mesma chave também a acharia, mas o motor não faz isso. Só a recusa CERTA da criação (terminal
  ocupado, pedido inválido, credencial) faz a consulta dizer "não conheço". A consulta nunca cria ordem.
- A escolha pela configuração: `ERP_CARTAO_PRESENCIAL_PROVEDOR=mercado_pago_point`. O simulador continua o padrão nos testes e no
  desenvolvimento. Declarada sem a credencial ou sem o segredo do aviso, a **gestão não sobe** e a mensagem diz o que falta.

| Assunto | Veio da documentação | Hipótese (lado seguro) |
|---|---|---|
| Criar | `POST /v1/orders`, `type: point`, `config.point.terminal_id`, valor em texto ("Pode conter duas casas decimais ou nenhuma"), `external_reference` (até 64; letras, números, - e _), descrição até 150, `X-Idempotency-Key` obrigatório (até 128), resposta 201 com `id` "ORD" + 26 | **H255**: a chave é calculada só da nossa referência (`erp-cp-criar-<referência>`), e o corpo mandado é sempre o primeiro que gravamos (mesma chave, mesmo corpo). **H257**: o prazo vai na forma `PT2M30S`; sem `print_on_terminal` nem `payment_method` (o aparelho usa o padrão dele, que aceita todos os meios) |
| 409 e 423 | 409 `already_queued_order_for_terminal`; 423 `resource_locked` ("retry after some time"); 409 `idempotency_key_already_used` (24 h) | 423: até 4 tentativas, com espera crescente. 409 do terminal: `TerminalOcupado`, registrado como recusa certa |
| Consultar | `GET /v1/orders/{id}`, só pelo número da ordem e por 3 meses; as situações e os detalhes da página "Situações" | **H254**: a consulta pela nossa referência NÃO existe na documentação. Por isso o número da ordem fica gravado (0165). Sem o número (resposta perdida), a consulta dá erro, sem adivinhar. Só diz "não conhece" quando todo envio foi recusado com certeza |
| Mapa | created / at_terminal / processed / failed / canceled / expired / refunded / action_required (o mapa está na porta, T5-2a) | **H250**: "aprovado" só com a ordem `processed`, o pagamento `processed` e o valor igual ao pedido; qualquer diferença vira "conferir". Uma ordem que volta com outra referência, outro número ou outro terminal é erro, nunca situação |
| Cancelar | `POST /cancel`. `created` dá 200 síncrono. `at_terminal` precisa do cabeçalho `x-allow-cancelable-status: at_terminal` (só Point Smart 1 e 2), e o 202 "confirma apenas que a solicitação foi aceita". Sem o cabeçalho, 409 `cannot_cancel_order` | **H253**: consulta antes e manda o cabeçalho só em `at_terminal`. Depois de 202 ou 409, vale a consulta: "aguardando" até o aviso. O corpo do 202 não está na documentação e não é usado |
| Aviso | `x-signature` `ts=…,v1=…`; texto assinado `id:[data.id];request-id:[x-request-id];ts:[ts];`, com o `data.id` da URL em minúsculas; HMAC SHA-256 em hexadecimal; 200 em até 22 s; reenvio a cada 15 min | **H251**: a assinatura não cobre o corpo, então o corpo **nem é lido**: depois de conferir, consulta a ordem. **H252**: `ts` de 13 dígitos (ms, como diz a página da Point) ou de 10 (s, como no exemplo da página geral), com a mesma janela de 5 min, e outro tamanho é recusado. **H257**: sem `x-request-id` o aviso é recusado (a documentação manda tirá-lo do texto assinado; recusar é o lado seguro, e a consulta do worker cobre o aviso perdido) |
| Erros | Dois formatos: `{"errors":[{"code","message"}]}` e `{"errorKey"}` | **H257**: lê os dois; o log leva só o status e o código, nunca o corpo ou o token |
| Estorno | `POST /refund` sem valor ("sempre uma devolução total"), com chave; 201 com `refunds[].status` `processing`; 409 `order_already_refunded`, `cannot_refund_order`, `refund_period_exceeded`… | **H256**: o número do pagamento para o sistema é o número da **ordem** (o estorno é pela ordem). A hora do pagamento é a hora de criação da ordem, porque a doc não traz a hora do pagamento. "devolvida" só com `processed` na consulta; senão, "em processamento". A hora da devolução é a última atualização da ordem. **Efeito na regra "pago depois de vencer"** (loja-pagamento.ts): o motor só libera com a cobrança ainda "aguardando" e `pagoEm` ≤ o prazo. Como a hora de criação é sempre anterior ao prazo, um pagamento que a Mercado Pago aceitou fora do NOSSO prazo, com a cobrança ainda "aguardando", passaria. A janela é o atraso entre a nossa gravação da cobrança e a criação da ordem lá: o prazo dela é o mesmo, mas conta a partir de quando ela criou a ordem. Esse atraso pode chegar a alguns segundos (a espera de até 8 s por chamada e as novas tentativas no 423). O efeito é inofensivo: o cliente pagou dentro do prazo que a Mercado Pago deu e o pedido segue normalmente. Ela não processa ordem vencida ("expirará automaticamente e não poderá ser utilizada"). Com a cobrança já vencida, cancelada ou incerta do nosso lado, o desfecho continua "cobrança expirada", com a devolução automática. Muda só o motivo no alerta ("confirmado depois de encerrar" ou "encerrada", no lugar de "expirada"). **H262**: a resposta 201 traz `transactions.refunds[0].id` e `amount`, como no exemplo. Sem eles, erro: nada é dado por devolvido, e o sistema tenta de novo com a mesma chave |
| Devolvida sem pedido nosso | `refunded`: "o valor da transação foi integralmente devolvido ao pagador"; no diagrama da página "Situações", `processed --> refunded: Full refund via API, activity, or terminal` (texto conferido em 27/12/2026; citação e link em mercado-pago-point-perguntas.md, item 10) | **H260**: a ordem `refunded` só conta como o pagamento que houve se **nós** pedimos a devolução (o pedido fica gravado ANTES do `/refund`, na 0165). Sem o nosso pedido (estorno pelo painel, na maquininha, ou antes de o sistema ver o `processed`), vira **"conferir"**: nunca vai para a cozinha e a gerência confere. Pergunta 10 à Mercado Pago |
| Número da ordem | "ORD" seguido de 26 caracteres; o exemplo vem em maiúsculas; o `data.id` vai em minúsculas na assinatura | **H261**: o número é guardado, procurado, comparado e usado na consulta sempre em MAIÚSCULAS (`numeroDaOrdemMp`), num lugar só. Se a Mercado Pago diferenciar maiúsculas na URL, a consulta falha e nada é aprovado . O **terminal** (com a H291 da T5-2b) também é comparado normalizado dos dois lados, pela MESMA função com que a gestão guarda o número da maquininha (`maquininhaNormalizada`, `mesmoTerminalMp`): o `terminal_id` que a Mercado Pago devolver com outra caixa não vira "ordem de outro terminal" |
| Prazo | `expiration_time` de PT30S a PT3H (sem ele, 15 min) | o prazo é igual ao da nossa cobrança. A idempotência dura 24 h (H244): depois disso, a mesma referência é recusada sem chamar a Mercado Pago |
| Configuração | credenciais no painel "Suas integrações"; segredo do aviso em "Webhooks > Configurar notificação" | **H258**: os NOMES `ERP_MP_POINT_TOKEN` e `ERP_MP_POINT_SEGREDO_AVISO`, só do cofre. O segredo só é exigido na gestão, que recebe o aviso. O servidor do totem e o worker sobem só com a credencial e recusam todo aviso. O endereço da API é fixo (`https://api.mercadopago.com`), e só os testes trocam, pelo código. Os limites da rota (120 por minuto por endereço, 600 no total, 16 KB) seguem os do Pix |
| Contrato | — | **H259**: o contrato da porta (T5-2a) aceita, para a Mercado Pago, o corpo mexido como "autêntico e igual à consulta". Os controles do falso (`liberarTerminal`, `passarDoPrazo`, `chegarAoTerminal`, `deixarParaConferir`) imitam o aparelho e a simulação da documentação (`POST /v1/orders/{id}/events`) |

De ponta a ponta (`totem-cartao-mercado-pago.teste.ts`), com o motor da T5-2a, os papéis de verdade e o servidor falso:
- só a ordem `processed` consultada libera, com uma baixa e um ticket, mesmo com o aviso repetido 6 vezes ao mesmo tempo e o
  worker junto;
- `action_required` nunca libera;
- o corpo mexido não paga;
- cancelar no totem cancela na Mercado Pago.

Sabotagens feitas, uma por vez, e desfeitas. Com cada uma os testes ficaram vermelhos:
- sem conferir a assinatura;
- `action_required` liberando como aprovado;
- chave de idempotência aleatória.

**Decisão a tomar antes do T5-2c** (risco apontado na revisão): o `ERP_MP_POINT_TOKEN` é a credencial da conta **inteira** da
Mercado Pago, e não só da maquininha. No servidor do totem, quem tomasse esse servidor poderia, com ela, ver e devolver
pagamentos da conta toda. Há três caminhos, e o responsável escolhe um antes de ligar:
- a Mercado Pago tem uma credencial só para Point (ou com menos poder)? Fica como pergunta 11;
- o totem cria e cancela por um servidor nosso que tem a credencial, e o totem nunca a tem;
- ou se aceita o risco, com a credencial só no servidor do totem e no cofre.

Por ora, o segredo do aviso já não vai para o totem (H258).

O que fica para o responsável: o "ok" nas H250 a H262; as respostas por escrito do Mercado Pago, que confirmam ou corrigem as
hipóteses (perguntas 3, 4, 6, 7, 9, 10 e 11 da mensagem pronta); a credencial e o segredo **no cofre**, só quando for ligar.

## Adendo (26/12/2026): a T2c cancelada e a regra das 3 (H161 a H165, APROVADAS pelo responsável em 26/12/2026, página Andamento do ERP)
**A sobremesa para depois foi cancelada pelo responsável** (26/12/2026): "a sobremesa só é pedida no momento em que a pessoa quer
comer; pediu é porque quer comer; evita toda uma confusão". Quem quiser sobremesa depois de comer faz um **pedido novo** (no totem,
no app ou com o atendente), depois de terminar o anterior. Com isso perdem o efeito: o adendo de 22/12/2026 (H17 a H23, que tinham
sido aprovadas), a parte B do plano `cerebro/frentes/totens-plano-t3b2-t2c.md` e as hipóteses do PR 611 (rodada para depois), que
nunca entraram na main (reserva de 55 minutos, prazo de 45 minutos, "Pode preparar a sobremesa" no app, "Enviar agora" e "A
sobremesa acabou: encerrar" na comanda). O PR 611 foi fechado sem juntar; a branch `feat/totem-t2c-sobremesa` fica só como registro. Também
decidido no mesmo dia: o app e o totem não sugerem sobremesa como complemento ("Combina com"), num PR próprio.

**A regra das 3 fica** (ideia aceita em 25/12/2026), num PR próprio, `feat/regra-das-3` (migração **0159**; era 0154, renumerada para ficar acima da 0156 da main, sem a 0157 e a 0158, reservadas): na categoria, "Esconder
do app e do totem com N porções" (começa 3 nas categorias que se chamam Sobremesa ou Sobremesas). O app (a loja online) e o totem
mostram "Acabou por hoje" com N ou menos e vendem só o que passa de N; o balcão e a mesa vendem até acabar. O que está à venda
continua vindo do estoque e das fichas (RC-09): só o N é configuração.

Hipóteses, **APROVADAS pelo responsável em 26/12/2026, página Andamento do ERP** ("ok para os três": H161, H162 e H164, as marcadas com **R**; H163 e H165, técnicas, vão juntas):
- **H161 (R)** A regra é por categoria (não por produto) e o mesmo N vale para o app e o totem. Recomendo: ok; por produto só se
  aparecer um caso. **APROVADA.**
- **H162 (R)** O app e o totem mostram "Acabou por hoje" (igual ao esgotado, sem dizer que a sobra é do balcão) e aceitam no
  carrinho só o que passa de N, somado no carrinho todo (com 5 e N = 3, no máximo 2: "Restam poucas: peça no máximo 2."). **O combo não
  entra nessa soma**: só o produto da categoria pedido sozinho conta. Por isso vários combos que levam a sobremesa (ou combos junto
  com a sobremesa avulsa) podem passar de N e deixar menos para o balcão; o estoque continua garantido pela reserva. Recomendo: ok
  (contar as partes dos combos fica para quando houver combo com sobremesa no cardápio). **APROVADA.** Desde a 3ª revisão do PR
  758 (decisão 0021): a opção do combo vale pela situação dela no combo (só a ficha, o "acabou" e o horário, sem a regra das 3),
  então ela vende abaixo de N no app e no totem e só para quando o estoque chega a zero.
- **H163** O prêmio do Clube trocado por pontos é uma unidade a mais do produto e entra na soma (no totem e no app): o prêmio que
  passa do que sobra aparece "acabou por hoje".
- **H164 (R)** Dois carrinhos ao mesmo tempo podem deixar menos de N para o balcão: a regra é conferida na revisão do carrinho,
  antes das travas do estoque. **Recomendo: aceitar.** É raro (dois "Pagar" do mesmo produto no mesmo instante, perto das últimas
  porções) e o estoque nunca fica negativo, porque a reserva do "Pagar" confere o saldo sob a trava: no pior caso o balcão fica com
  menos que N, nunca com menos que zero. **Alternativa** (não feita): conferir o N também sob a trava, dentro de
  `reservarRodadaNaTrx`, para o app e o totem nunca passarem de N juntos (mais uma conta na transação do "Pagar", no momento mais
  disputado). **APROVADA** (aceitar o caso raro; a alternativa não é feita).
- **H165** O app deixa de mostrar "Acompanhar" no pedido feito no totem (o link de acompanhamento é só do pedido online e o botão
  dava erro); o pedido aparece como "No totem".

## Adendo (26/12/2026): o totem da homologação com a fonte REAL e a tela final sem o que ainda não funciona (H200 a H204, HIPÓTESES para o "ok")
Branch `feat/totem-homologacao-fonte-real`. Sem regra de dinheiro, estoque nem migração: montagem da imagem e tela final.
- **H200** (decisão do coordenador, 26/12/2026) **Tela final com a fonte real, até haver contador, impressora e canal de mensagem:
  ficam a senha, a previsão, onde retirar (ou a mesa) e o QR "Acompanhe pelo celular" QUANDO o servidor mandar a imagem. Somem os
  botões "Receber por WhatsApp", "Receber por e-mail" e "Imprimir comprovante" e o QR da nota.** Nulo é nada na tela: nunca o
  desenho de QR de exemplo (`Qr` de `comum.tsx` só é usado na tela final quando há imagem ou a fonte é a fictícia). Se um dia o
  servidor mandar o QR da nota, ele aparece sozinho (sem os botões). A fonte fictícia continua mostrando tudo, com os QR de exemplo
  (como o protótipo). Hoje o servidor manda os dois nulos (`fonte/servidor.ts`), então na homologação a tela final mostra só senha,
  previsão e retirada. Isto suspende, só na fonte real, a parte "WhatsApp/e-mail e impressão" da H26 até o contador e o
  equipamento; a H26 volta inteira quando existirem.
- **H201** **Quem escolhe a fonte é a montagem da imagem.** `NEXT_PUBLIC_TOTEM_FONTE` é escrita na página pelo `next build`; pôr a
  variável no `compose.yml` (na hora de rodar) não muda nada. Por isso o `infra/homologacao/Dockerfile` ganhou o argumento de
  montagem **`TOTEM_FONTE`, padrão `servidor`**, e monta com `NEXT_PUBLIC_TOTEM_FONTE="$TOTEM_FONTE" pnpm build` (só o totem lê
  a variável; gestão, loja, site e worker não mudam). O `atualizar.sh` monta sem argumento: a homologação passa a ter a fonte real.
  `--build-arg TOTEM_FONTE=ficticia` monta a de exemplo. O cabeçalho da página diz a fonte da montagem
  (`<meta name="erp-totem-fonte" content="servidor|ficticia">`; não é dado interno), e o ensaio da homologação (`ensaio-local.sh`)
  falha se a imagem não vier com `servidor`, e confere que a rota real recusa quem não é totem pareado (401). Na montagem real, o
  `?fonte=` do endereço não volta para a de exemplo (só liga a real na montagem de exemplo, para os testes de tela).
- **H202** (atualizada em 27/12/2026, L5 da 0077) **A TV de retirada (`/painel`) segue a mesma escolha de montagem**:
  `escolherFonteDoPainel` usa `fonteDaMontagem()` (`fonte/montagem.ts`), como o totem. Com a montagem da homologação (`servidor`),
  a homologação passa a ter a TV REAL (a fila da TV pareada, PR 647), que mostra "TV desligada do sistema" até ser pareada pela
  gestão. O "Acompanhe pelo celular" deste app (`/acompanhe/...`) continua sempre de exemplo: o acompanhamento de verdade é o link
  da loja (decisão 0076), e o QR do totem passa a apontar para ele em outro PR (até lá a tela final não mostra esse QR, H200).
- **H203** Na homologação, o aparelho que não foi pareado abre "Este totem está fora do ar agora" (a fonte real recusa sem o cookie
  do aparelho). Para testar: a gestão gera o código do totem e o aparelho abre `https://totem.<domínio>/parear` e digita o código.
  **Limite (revisão do PR 639, M1):** na homologação ainda NÃO dá para pagar o Pix do totem. O "Simular pagamento (teste)" da loja
  acha o pedido pelo link de acompanhamento, que o banco recusa para o totem (`loja_pedido_link_so_online`), e o da gestão
  (`simularPagamentoPix`) só trata a cobrança do caixa (`pix_cobranca`). Dá para ver o cardápio, montar o pedido e gerar o Pix (o QR
  do simulador); o pagamento e a tela final entram com o "Simular pagamento (teste)" do Pix do totem, em PR próprio
  (`feat/totem-pix-simulado-homologacao`).
  **A montagem fica presa (L2 e L3):** na montagem `servidor`, nenhum `?fonte=` volta o totem ou a TV para a de exemplo
  (`apps/totem/testes/montagem.teste.ts`); e com `ERP_AMBIENTE` igual a `homologacao` ou `producao` o servidor do totem NÃO sobe com a
  montagem de exemplo (`conferirMontagem`, na partida, `instrumentation.ts`). A montagem da produção, quando existir, deve usar
  `TOTEM_FONTE=servidor`; com outra, o servidor recusa subir. **O "Acompanhe" de exemplo deste app (`/acompanhe/<código>`) responde
  404 na montagem real** (L6; o ensaio da homologação confere), até a A7 ligar o Acompanhe real ao QR do totem.
- **H204** (atualizada em 27/12/2026) A fonte real usa tudo o que já entrou na main: as fotos, os atalhos do almoço e a cozinha
  cheia (PR A3), a batida (A2), "Chamar atendente" (0163), a conta do app e "Repetir o último pedido" (T3b), o "Combina com" (A4), a
  última cobrança do totem (`/ultima`, só de Pix; a cobrança de cartão fica fora, H275) e a TV ligada (H202). `formasDePagar`
  continua só Pix: o cartão na tela é a T5-2c. Ainda não vêm do servidor: o comprovante (nota e acompanhar), os ingredientes para
  tirar e a mesa do Comer aqui (H94). **Maquininha na homologação:** o `compose.yml` não define `ERP_CARTAO_PRESENCIAL_PROVEDOR`, então
  a seção "Maquininhas dos totens" da gestão diz que o cartão não está ligado. Está certo assim até a T5-2c.

**A lista "Para o T3a, da faxina" antes de ligar a fonte real (conferida de novo em 27/12/2026, com a main cec3bf7d: os itens 1 e 2
entraram nos PRs 645 e 643).** Este PR liga a fonte real na HOMOLOGAÇÃO, com o Pix do simulador.
| Item | Situação | Onde |
|---|---|---|
| 1. Quiosque não apaga os dados ao reiniciar (ou o servidor informa a última cobrança) | **Garantido (PR 645, H275 a H279).** O aparelho que abre com o armazenamento novo ou apagado pergunta `GET /api/totem/ultima` (só leitura, só Pix, só do próprio totem) e volta ao Pix aberto, com o mesmo valor, ou à senha de quem pagou; até a resposta, o "Pagar" não gera Pix. O cookie do pareamento apagado junto continua "fora do ar" (H278). Limite aceito L-a na H277. Para o aparelho: no aplicativo de quiosque, não apagar cookies ao reiniciar (senão é preciso parear de novo). | `apps/totem/testes/fonte-servidor-pix.teste.ts` (bloco "o armazenamento do aparelho foi apagado"); `apps/totem/testes-tela/servidor-apagado.spec.ts`; `packages/dominio/testes/totem-cartao.teste.ts` (cartão fica fora) |
| 2. Avisar a equipe quando uma cobrança paga demora a ser confirmada | **Garantido (PR 643, H270 a H274 e H290).** O fato "o banco disse pago" fica gravado antes da confirmação; a vigia do worker, em ciclo próprio, avisa atendente e supervisor 2 minutos depois, uma vez, e o aviso some quando a cobrança fica paga ou vai para devolver. | `packages/dominio/testes/totem-pago-sem-confirmacao.teste.ts` |
| 3. Nenhum outro caminho de "gerar Pix" fora da regra única | **Garantido.** Um lugar da tela (`app/partes/pix.ts`) e um da fonte (`fonte/servidor.ts`, depois de `passarPelaPorta`). | `apps/totem/testes/telas.teste.ts` ("uma porta só para cobrar"), `porta-do-pagar.teste.ts` |
| 4. Refazer os cenários de queda e retomada com ponto gasto (PR 567) | **Garantido.** | `packages/dominio/testes/totem-desconto-troca.teste.ts` (troca paga com Pix que vence, Pagar repetido, pago depois de vencer); `apps/totem/testes/fonte-servidor-pix.teste.ts` ("ponto gasto: o Pagar sem resposta repetido..." e "ponto gasto num Pagar sem resposta, e a pessoa muda o pedido...") |
| 5. Sair da conta não fecha o Pix aberto; quem pagar, os pontos vão para a conta do pedido | **Garantido.** A conta é do pedido (`loja_pedido.conta_id`, gravada pelo banco no Pagar); o ganho sai na confirmação, para ela. | `packages/dominio/testes/totem-conta-pontos.teste.ts` ("Pagar com conta x Desconectar no celular x ... x Sair ...": o pedido de antes, pago depois do Sair, ganha os pontos na conta dele; e, em sequência, "a Ana paga com a conta, toca Sair, a Bia entra e paga..."); `fonte-servidor-pix.teste.ts` ("o Pagar da Ana sem resposta, ela sai e outra conta entra...") |

**O adendo "quando a internet cai ou o preço muda" (conferido em 27/12/2026):**
| Regra | Onde |
|---|---|
| (1) Nunca gera cobrança de valor diferente do último total visto; se mudou, volta a "Seu pedido" com o valor novo e o motivo | O servidor recusa o `totalVistoCentavos` diferente (`pagarNoTotem`, `totem-pedido.ts`; contra o PostgreSQL em `packages/dominio/testes/totem-pedido.teste.ts`, "o preço é o da loja...": "O total mudou para R$ 50,00"); telas em `apps/totem/testes-tela/servidor-desconto.spec.ts` ("o preço muda com o Pix vencido na tela...", "o Pix com desconto vence, a conta sai...", "esperando a cobrança de antes, a conta sai e o total muda...") |
| (2) A conta que sai leva junto o prêmio escolhido e a confirmação | `servidor-desconto.spec.ts` ("a conta sai pelo celular com o prêmio já confirmado...") |
| (3) Os 2 números só aparecem para o pedido e a conta que os pediram | `servidor-desconto.spec.ts` ("os 2 números chegam depois de o pedido mudar ou de a conta sair: não aparecem"); `packages/dominio/testes/totem-desconto-troca.teste.ts` ("outra conta não autoriza...") |
| (4) A cobrança de um "Pagar" sem resposta acaba antes de o servidor dizer o saldo | `apps/totem/testes/fonte-servidor-pix.teste.ts` ("ponto gasto num Pagar sem resposta, e a pessoa muda o pedido..."); `servidor-desconto.spec.ts` ("o pedido muda com o Pagar no caminho...") |
| (5) Estoque ocupado não gasta a confirmação do celular | `servidor-desconto.spec.ts` ("estoque ocupado no Pagar: nada foi gasto...") |

Evidência: `apps/totem/testes-tela/servidor-pronto.spec.ts` (1080 x 1920, fonte real com os QR nulos: senha e previsão, nenhum QR,
nenhum desenho de exemplo, nenhum WhatsApp, e-mail nem imprimir; a montagem de exemplo diz `ficticia` no cabeçalho);
`fluxo.spec.ts` (a fictícia segue com os exemplos); `NEXT_PUBLIC_TOTEM_FONTE=servidor pnpm --filter @erp/totem build` com o
cabeçalho `servidor` e a página, aberta sem `?fonte=`, pedindo `/api/totem/cardapio` e mostrando "fora do ar" (sem banco); o
`ensaio-local.sh` no CI (a imagem Docker não foi montada na sessão).

## Adendo (27/12/2026): "Simular pagamento (teste)" do Pix do totem, na gestão (H310 a H314, HIPÓTESES para o "ok")
Branch `feat/totem-pix-simulado-homologacao` (revisão do PR 639, M1). Sem migração. Na homologação o Pix do totem é do provedor de
simulação, e não havia como pagá-lo: o "Simular pagamento" da loja acha o pedido pelo link de acompanhamento (o banco recusa o link
para o totem, `loja_pedido_link_so_online`) e o da gestão (`simularPagamentoPix`) só trata a cobrança do caixa (`pix_cobranca`). Este
adendo resolve o limite registrado na H203 (PR 639): com ele, o roteiro de teste da homologação vai até a senha na tela final.
- **H310** **Onde:** na gestão, Configurações, Totens, seção **"Pix dos totens (teste)"**, abaixo das maquininhas: cada Pix de totem
  esperando o pagamento (o totem, o valor, a hora em que foi gerado e a em que vence) com o botão **"Simular pagamento (teste)"**.
  Sem a simulação ligada, a seção nem aparece. Rotas `GET /api/totens/pix` e `POST /api/totens/pix/[id]/simular`
  (`apps/gestao/src/servidor/rotas/totens-pix.ts`); a regra em `packages/dominio/src/totem-pix-simulado.ts`.
- **H311** **Quem:** quem gerencia os totens (`totens.gerenciar`, H35: sócios, administrador e programador), entrando com o próprio
  usuário, e só os Pix dos totens da SUA unidade. Nenhuma ação nova; o caixa e o gerente não veem. **Cada toque no botão gera um
  registro na auditoria** (quem, quando, a cobrança, o pedido e o valor; RC-17), gravado ANTES do pagamento simulado: fica mesmo se
  o banco de teste recusar; sem conseguir gravá-lo, nada é pago nem a conferência é pedida. Se o banco simulado recusar, sai um
  segundo registro, com o resultado "falhou" e o motivo `recusado_pelo_simulador` (o primeiro fica como estava). Tocar de novo
  enquanto a confirmação não chegou gera outro registro, mas não outro pagamento (o banco simulado devolve o mesmo).
- **H312** **Quem confirma é o worker, nunca a tela.** O botão paga no banco SIMULADO e PEDE a conferência ao worker (como o "Simular
  pagamento" da loja, Portão 3, M2); o worker consulta o banco simulado pelo caminho de verdade (o mesmo de um aviso perdido) e libera
  o pedido: uma baixa só, a senha e a cozinha, como num Pix de verdade. A gestão não assina, não trata aviso e não marca nada; a tela
  do totem só vê a situação mudar. Se o worker não responder em alguns segundos, a gestão diz "a confirmação ainda não chegou" e o
  pedido continua esperando o worker.
- **H313** **Nunca na produção.** A simulação só vale com o provedor de simulação E num ambiente que declara o simulador, pela mesma
  regra do provedor (`ambientePermiteSimulador`): homologação, treino, desenvolvimento e os testes automáticos. Na produção (ou num
  servidor sem ambiente declarado) o servidor recusa, mesmo que alguém ligasse o simulador lá. No banco: só existe pagamento simulado de cobrança criada pelo simulador
  (`pix_simulador_cobranca`), então a cobrança de um banco de verdade não tem como ser "paga" por aqui; o banco não sabe em que
  ambiente está, por isso a trava do ambiente fica no servidor (e a produção não liga o simulador: `infra/conferir-sem-simulador.sh`).
- **H314** Só o **Pix do totem ainda esperando e dentro do prazo** (nunca o cartão presencial, nem o Pix do caixa ou da loja online),
  e só o deste provedor. Já pago, cancelado ou com o prazo vencido (mesmo antes de o worker encerrá-lo): "não encontrado".

Evidência: `packages/dominio/testes/totem-pix-simulado.teste.ts` (contra o PostgreSQL, nos papéis da gestão e do worker: a lista só com
a simulação; simular, o worker confirma, o totem vê pago, a auditoria; sem o worker responder, a gestão não confirma e o worker
confirma depois; na produção, sem o simulador ou sem a permissão: recusado e nada pago; de outra unidade, da loja online e de outro
provedor: fora da lista, não acha e nada pago; cinco toques ao mesmo tempo e o worker em paralelo: nada na cozinha antes do worker,
e depois uma baixa, um ticket, um Pago e o estoque menos 1; sabotagens do ambiente, do pedido de conferência, do filtro da unidade
e do filtro do provedor vermelhas; N1 a N3 da revisão: o Pix com o prazo vencido fica fora e não é pago, sem a auditoria nada é
pago, e a recusa do banco simulado sai como "falhou", cada um com a sabotagem vermelha); `apps/gestao/testes/matriz-api.teste.ts` (as duas rotas, 403 para quem não tem a ação);
`apps/gestao/testes-tela/totens-pix-simulado.spec.ts` (a tela: o Pix aparece, o botão paga e o sistema confirma; com a simulação
desligada, a seção não aparece).

## Adendo (27/12/2026): PR T5-2c, o cartão na tela do totem (H297 a H304, HIPÓTESES para o "ok")
Construído na branch `feat/totem-cartao-na-tela`, sem migração, só com o **simulador** da maquininha. O motor é o da T5-2a; a
ligação da maquininha, a da T5-2b; o adaptador real, o do PR 630.

**Pré-requisito (revisão do PR 645):** a última cobrança do totem (`/api/totem/ultima`) agora considera **todas as formas**. A
resposta diz a forma (`pix` ou `cartao`) e, para o cartão ainda na maquininha, a frase do bloqueio. A fonte retoma o cartão pelas
rotas DELE (nunca pelas do Pix), fica pendente e não gera Pix nem outra cobrança. A situação e o cancelar do Pix só aceitam
cobrança do Pix; as do cartão, só do cartão (L2).

- **H297** (caminho 2 da "Decisão a tomar antes do T5-2c", como hipótese até o responsável escolher): **o servidor do totem NUNCA
  tem a credencial da Mercado Pago.** Ele só monta o simulador (que passa pelo banco, sem credencial). Com
  `ERP_CARTAO_PRESENCIAL_PROVEDOR=mercado_pago_point`, o totem fica sem cartão (só o Pix) e nada do adaptador real é montado nele.
  Com `ERP_MP_POINT_TOKEN` ou `ERP_MP_POINT_SEGREDO_AVISO` no ambiente dele, o servidor do totem **não sobe**. O trajeto em que
  um processo nosso que já tem a credencial (o worker ou a gestão) cria, consulta e cancela a ordem fica para a **parte seguinte**
  (T5-2c parte 2, o trajeto), com a espera medida. Não se presume credencial restrita da Mercado Pago (pergunta 11).
- **H298** O cartão na maquininha (criando ou aguardando) **bloqueia**: o servidor recusa o Pix do mesmo totem ("Há um pagamento
  no cartão em andamento neste totem: termine na maquininha ou chame o atendente."), e a porta única do Pagar (`porta-do-pagar.ts`)
  nunca cancela um cartão na maquininha: ela bloqueia, e a tela tenta de novo sozinha a cada 5 s. Só o botão da tela do cartão
  cancela, e a maquininha diz se valeu. O cartão **incerto** (sem confirmação) não bloqueia: ele nunca libera, e se a maquininha
  cobrar, o valor volta sozinho (T5-2a, item 6).
- **H299** "Cartão" aparece no Pagar só com a maquininha ligada a ESTE totem e o provedor no servidor (o cardápio diz,
  `loja.cartao`). Sem isso, "Em breve" (H10).
- **H300** O aparelho guarda a forma da cobrança na tela (`forma: "cartao"`; sem ela, o Pix, como os aparelhos de antes). Uma
  forma que ele não conhece conta como armazenamento apagado: pergunta ao servidor.
- **H301** O "Pagar" sem resposta (achado pela chave) volta com a forma, e o cartão é cancelado perguntando à maquininha.
- **H302** O reinício com o cartão na maquininha volta para a tela do cartão; o aprovado enquanto o totem estava fora mostra a senha.
- **H303** As frases da tela, no lado seguro: "Aproxime ou insira o cartão na maquininha ao lado"; recusado, cancelado, vencido ou
  não mandado: "Nada foi cobrado." (o provedor disse); **sem confirmação: nunca "nada foi cobrado" nem a senha**: "Se o valor for
  cobrado, ele volta sozinho. Chame o atendente para conferir." Daí não se passa por "Pedido cancelado" (que diz "nada foi
  cobrado"): o "Voltar ao início" vai direto.
- **H304** A tela do cartão não volta sozinha por inatividade (quem está ali pode estar pagando na maquininha); ela acaba no prazo
  da maquininha (3 min, H245). O mesmo total visto do Pix vale para o cartão: as duas formas passam pelo mesmo Pagar da tela
  (`app/partes/pix.ts`) e pelo mesmo caminho da fonte (`pagarPelaPorta`, em `fonte/servidor.ts`).

Rotas novas em `apps/totem/servidor/rotas-cartao.ts` (com os limites dela): `POST /api/totem/cartao/pagar`,
`GET /api/totem/cartao/[id]` e `POST /api/totem/cartao/[id]/cancelar`. Telas: `app/telas/Cartao.tsx` (1080 x 1920). Na fonte de
exemplo: `?simular=cartao`, `cartaorecusa`, `cartaoincerto` e `cartaosegura`.

Este adendo atualiza a H204 (o `formasDePagar` passa a ter "cartao" quando a maquininha e o provedor existem) e a H275 (a
última cobrança passa a ser de todas as formas). Na homologação, o cartão só aparece com `ERP_CARTAO_PRESENCIAL_PROVEDOR=simulador`
na gestão, no worker e no servidor do totem (o `compose.yml` ainda não define).

**Revisão do PR 660 (corrigido no mesmo PR):**
- **B1:** o "Pagar com cartão" com a resposta perdida e pago na maquininha não é esquecido. A chave acha a cobrança (agora com a
  forma, o modo e o vencimento), o cancelar recebe 409, e a cobrança paga vira a do aparelho antes de a chave sair: a porta mostra
  a senha, e o `retomar()` também.
- **B2:** "Pedido cancelado" (que diz "Nada foi cobrado") só depois de resolver o "Pagar" sem resposta desta tela (a maquininha é
  perguntada; sem resposta, a tela fica com o aviso; pago, a senha). Se o pedido teve um cartão "sem confirmação", o Recomeçar leva
  à frase da H303, nunca a "nada foi cobrado".
- **B3:** a mesma chave com outro total (o preço mudou) não devolve a cobrança de antes, no Pix e no cartão: o servidor recusa
  ("O total mudou desde o primeiro toque em Pagar...") e a fonte troca de chave quando o total muda. A de antes acaba pela rota da
  forma dela (o cartão perguntando à maquininha; se ela não deixa, bloqueia) e só então o total novo é cobrado.
- **L4:** o servidor também recusa o cartão com um Pix aberto no mesmo totem ("Há um Pix aberto neste totem...").
- **L1 e L2:** "Pago no cartão" na senha; os textos da devolução e do "fora do ar" dizem a forma.

**Re-revisão do PR 660 (corrigido no mesmo PR):**
- **B2 (resto):** o "Pagar com cartão" perdido que acaba **sem confirmação** (o worker já o deixou incerto, ou a maquininha não o
  reconhece) nunca vira "nada foi cobrado": o Recomeçar leva à frase da H303, e o Pagar seguinte mostra essa frase antes de cobrar.
- **B4:** o Recomeçar espera o "Pagar" que ainda está a caminho; a cobrança dele, se aparecer, é encerrada como qualquer outra (o
  cartão perguntando à maquininha); se a maquininha não deixa, a tela fica com o cartão e nada é esquecido.
- **H305** (hipótese): o "Pagar com cartão" sem resposta e sem cobrança achada pela chave deixa a chave guardada por **60 s** (o
  pedido pode chegar atrasado ao servidor e ir à maquininha). Nesse tempo, a tela não diz "nada foi cobrado" e pede para tentar
  de novo. Passado o tempo, ele não chega mais. Vale só para o cartão: o Pix que chegasse tarde nunca teve o QR na tela.
  **Só para o "Pagar" SEM resposta** (3ª revisão, B5): se o servidor respondeu (um 409 de preço, de estoque ou da maquininha
  ocupada), a janela não vale. **Só um 4xx conta como resposta** (L11, PR de seguimento): um 502 ou 504 vem do proxy e não diz se o
  pedido chegou; com 5xx a janela continua. A chave fica, porque alguns 409 gravam a cobrança, e a busca acha ou solta na hora. A hora do
  "Pagar" fica guardada no aparelho junto da chave (L8), e um reinício no meio não a apaga na primeira busca.
  **O que a tela diz na janela (L13, antes do cartão real):** o Pix e o Recomeçar barrados pela janela dizem "Estamos conferindo o
  pagamento no cartão. Espere N s e tente de novo, ou chame o atendente." (N é o que falta da janela, contado na hora do toque; a
  frase não corre sozinha e nunca promete mais do que falta). Fora da janela, os textos continuam como antes ("Sem resposta agora. Tente de novo." e, no Recomeçar, "Não
  deu para conferir o pagamento agora...").
- **3ª revisão do PR 660:**
  - O "sem confirmação" do pedido fica num lugar só, na fonte (B2). Ela marca quando a maquininha não confirma, venha de onde vier:
    o cancelar da cobrança que chegou tarde, depois de "‹ Voltar", ou o pedido mudado com a conta do app. Só zerar o pedido apaga.
  - Enquanto o Recomeçar espera o "Pagar", a tela diz "Conferindo o pagamento…" (L9).
  - O aviso "não deu para conferir" vem com o ícone de alerta (L10).
- **L12 (PR de seguimento):** a retomada que resolve, no descanso, o cartão sem confirmação de quem já foi não marca o "sem
  confirmação" do pedido de agora (a próxima pessoa nem usou cartão). Escolhida a opção (b): é o único caminho em que quem resolve
  não é o pedido de agora, e a opção (a) deixaria a marca ligar se a retomada resolvesse depois de a pessoa tocar para começar.
- **L14 (antes do cartão real; substitui o jeito da L12, mesma regra):** a marca de "sem confirmação" é **por pedido**, não por
  momento. A fonte guarda o número do pedido de agora (`novoPedido` aumenta) e, em cada "Pagar", o número do pedido daquele toque.
  O contador de "retomada em andamento" saiu: com ele, a pessoa B que pagava no cartão e ficava "sem confirmação" bem na hora da
  retomada perdia a marca, e o Recomeçar dela podia dizer "Nada foi cobrado". Quem marca:
  - **o Recomeçar, a porta do Pagar e a revisão** marcam SEMPRE o cartão sem confirmação que descobrirem (o "Pagar" perdido, ou o
    cartão guardado no aparelho), seja de quem for a cobrança: depois de a página reabrir ou de o pedido zerar (a internet caiu e
    voltou), não dá para saber se é outra pessoa ou a mesma, e a regra de ouro é nunca dizer "Nada foi cobrado" quando o cartão
    pode ter cobrado (B1 da revisão do PR 696). O Recomeçar também respeita o "sem confirmação" que ele mesmo achou, e resolve o
    cartão guardado no aparelho como a porta do Pagar (3ª revisão): ainda na maquininha, cancela perguntando a ela (se ela não
    deixa, a tela fica com o aviso); sem confirmação, marca e leva à frase da H303; pago ou devolvido, mostra o fim. O Pix guardado
    fica como antes. **O fim de uma cobrança que não é a do "Pagar" desta tela** (a guardada de antes, ou o "Pagar" perdido de outro
    pedido; 4ª revisão) vai pelo mesmo caminho da porta do Pagar e da retomada: a janela "Senha do pedido anterior… É seu?" com a
    senha e o modo DELA (devolvida: "O pedido anterior não pôde ser feito"), sem os itens nem o total do pedido de agora, que
    continua na tela. A fonte diz qual é qual (`deAntes`), e o fim só é "desta tela" se a cobrança for **do pedido como ele está
    agora** (5ª revisão): a tela manda o pedido de agora, o total que ela mostra e se a conta está ligada, e a fonte compara com a
    tentativa do "Pagar" (o mesmo pedido, já que cada item novo ou trocado faz outro; o mesmo número do pedido; o mesmo total; a
    mesma conta), a regra com que a porta do Pagar reaproveita a chave. Vale para o "Pagar" perdido (a mesma chave) e para o cartão
    guardado (a cobrança dessa tentativa). A pessoa aumentou ou trocou o pedido depois do "Pagar" perdido, a página reabriu, o pedido
    zerou ou não há total na tela: o fim é de antes. O antigo (mais de 30 min) só avisa, sem a senha, nos dois caminhos. Nunca pela
    ordem dos acontecimentos, e a revisão de agora nunca vai para uma cobrança de outra revisão;
  - **a retomada com um pedido em montagem** (`soNaTela`; 3ª revisão) segue a regra de quem está ali: o cartão guardado sem
    confirmação marca este pedido antes de sair do aparelho;
  - **só a retomada do descanso** (ninguém pediu nada ainda; L12) marca apenas a cobrança do número do pedido de agora;
  - **as perguntas da tela** (a consulta do cartão, o Cancelar dele, o cancelar da cobrança que chegou tarde) marcam a cobrança do
    pedido de agora: a do "Pagar" dele, ou a que a retomada trouxe e a tela mostrou (`assumida`: ela troca de dono para o pedido
    de agora, tenha o dono que tiver).
  - **o cancelar do "Pagar com cartão" que respondeu depois de o pedido zerar** (a internet caiu e voltou com o Pagar a caminho;
    B1 da 2ª revisão do PR 696): se já há um pedido em montagem no totem (alguém está ali, que pode ser a mesma pessoa), marca. Se
    a tela está no descanso sem pedido em montagem, não marca (a próxima pessoa não herda), e a chave fica guardada para a
    retomada resolver, como antes. A mesma regra vale quando a própria resposta tardia do Pagar já diz "sem confirmação" (L2 da 3ª
    revisão): com alguém ali, marca; no descanso vazio, a chave fica (se o cancelar seguinte cair, nada se perde).
  - Depois de cada Pagar, a tela lê a marca da fonte (L4 da 2ª revisão): a porta pode ter achado um cartão guardado sem
    confirmação e seguido ao Pix; se o Pix vencer, a tela diz "Nada foi cobrado nesta tentativa.". A frase "O total mudou... Nada
    foi cobrado" também lê a marca da fonte na hora (L1 da 3ª revisão).
- **L6:** o aviso do Recomeçar sem conferir aparece em qualquer tela (o aviso de baixo). **L7:** depois de um cartão sem
  confirmação no mesmo pedido, as telas dizem "Nada foi cobrado nesta tentativa".

O que fica para o responsável: o "ok" nas H297 a H305 e a escolha do caminho da credencial (a H297 segue o caminho 2 até lá).
