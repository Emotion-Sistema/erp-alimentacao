# 0057: pagamento online da loja (E27)

- Data: 10/12/2026
- Status: proposta. A parte 1 (Pix e o fluxo completo) está na branch `feat/e27-pagamento-parte1`. As hipóteses
  aguardam o "ok".
- Assunto da sessão: E27, pagamento online (RC-08 critérios 1 a 5; RC-01; continua as decisões 0043, 0048, 0051 e 0053)

## Contexto
Fatos:
- A loja online (E26, decisões 0051 e 0053) já calcula o pedido no servidor, mas não grava pedido: o botão "Pagar"
  está desligado. O banco recusa ligar o pagamento online (`loja_online_config.pagamento_online`, migração 0068).
- Regra inegociável: o pedido pago online só vai para a cozinha depois da **confirmação autenticada do provedor**,
  servidor a servidor. O retorno da tela do cliente nunca libera o pedido.
- O RC-01 já tem as peças:
  - a reserva de estoque com prazo (`estoque_reserva`, `reservarRodada`, decisão 0031), que tira o reservado do livre
    para venda dos outros (L = F - B - R);
  - o envio da rodada (`enviarRodada`), que converte a reserva e faz **uma** baixa, os tickets e a outbox numa
    transação.
- O Pix integrado (decisão 0043) tem a porta `ProvedorPix`, o simulador (nunca em produção) e o tratamento idempotente
  do aviso (`tratarPagamentoPix`, `pix_aviso`). Mas a cobrança e o pagamento dele pertencem a um **caixa aberto**
  (`sessao_id` obrigatório, e um gatilho que exige o operador do caixa).
- O Pago grava o evento "quitada" na conta (`pedido_conta_evento`), e é esse evento que pede a nota fiscal (decisão
  0048, ponto "Delivery online (E27)").
- Nenhum provedor de cartão foi escolhido. Nenhuma API de provedor pode ser inventada.

## Decisão
### Partes
1. **Parte 1 (esta): Pix e o fluxo completo.**
   - o "Pagar" grava o pedido aguardando pagamento e a reserva, e gera a cobrança;
   - a confirmação do provedor libera para a cozinha numa transação (reserva → uma baixa, ticket, outbox, Pago e
     "quitada");
   - os desfechos: expirou, ou pagou e não dá para fazer;
   - o link mínimo de acompanhamento;
   - a conferência no worker (o aviso que se perdeu).
2. **Parte 2:** a porta `ProvedorCartao` com simulador, e o **estorno automático** pela porta, para o Pix e o cartão.
3. **Parte 3:** o convênio no pedido online (limite e fatura da empresa) e o papel restrito do banco para a loja
   pública.

### O pedido online no banco (migração 0074)
1. **Autor técnico.** O pedido online não tem funcionário: os registros (quem abriu o pedido, quem lançou, quem
   reservou, quem enviou) ficam com o usuário técnico **"Loja online (sistema)"**:
   - criado na migração, já desligado e sem senha, então nunca entra no sistema;
   - o servidor monta o ator dele só dentro do código da loja, com a unidade da loja online.
   Assim, todo registro continua com autor e hora (RC-17), e o caminho do pedido é o mesmo do atendente.
   - Ele **não conta como pessoa** (`LOGINS_TECNICOS`): o primeiro acesso de um servidor novo, a trava do treino e a
     semente o ignoram.
   - Os testes acharam isso: sem esse cuidado, o primeiro acesso de um servidor novo ficaria bloqueado.
2. **O pedido** é um `pedido` comum com `canal = 'delivery'` e `tipo = 'retirada'`. A entrega ou a retirada ficam em
   `loja_pedido.receber`, e o nome para chamar é o do cliente.
   - Entra nas filas como os outros, marcado pelo canal.
   - Um tipo novo "entrega" mexeria em todas as telas por tipo. A expedição (E28 e E29) decide se ele vale a pena.
3. **`loja_pedido`**: um por pedido online. Guarda:
   - a **chave do carrinho** (única: a idempotência do "Pagar");
   - o resumo curto do IP de quem pediu (o teto de pedidos esperando o pagamento por IP);
   - a conta (ou nada, para o convidado), o bairro;
   - os valores aplicados (subtotal, taxa, desconto, total, em centavos), versionados no pedido como os preços.
3b. **`loja_pedido_link`**: os links de acompanhamento. Cada "Pagar" do carrinho **sorteia** um segredo, e no banco fica
   só o resumo. A chave do carrinho, que fica em texto, não revela o link. Até 20 links por pedido.
4. **`loja_pedido_contato`**: o nome, o telefone e o endereço de quem pediu. São os únicos dados pessoais, separados
   para a regra de exclusão (pendência abaixo).
5. **`loja_pagamento`**: a cobrança online, uma por pedido online.
   - Campos: forma, provedor, valor, validade; o identificador da cobrança e o "copia e cola"; e, quando pago, o
     identificador do pagamento, o valor e a hora.
   - Estados:
     - `criando`: o pedido e a reserva já estão gravados, falta a resposta do provedor;
     - `aguardando`;
     - `pago`;
     - `expirado`;
     - `falhou`: o provedor não gerou a cobrança;
     - `estorno_pendente`: o dinheiro entrou, mas o pedido não pôde ser feito; a parte 2 devolve pela porta.
6. **O Pago online usa o mesmo caminho do Pago de hoje**, sem caixa:
   - `pedido_pagamento` com `sessao_id` vazio e `loja_pagamento_id` preenchido (um ou outro, nunca os dois);
   - "quitada" com o `loja_pagamento_id` como autor no lugar da pessoa.
   - O gatilho do caixa aceita o Pago sem sessão só com a cobrança online daquele pedido, paga e com o mesmo valor.
   - O gatilho fiscal (0048) pede a nota sozinho.
   - O dinheiro online não entra em gaveta nenhuma, e por isso não aparece no fechamento do caixa.
7. **`pix_aviso`** registra também os avisos da cobrança online (`loja_pagamento_id`). Um aviso só tem efeito uma vez
   por pagamento: é o mesmo índice único da 0043.
8. **Ligar o pagamento online:**
   - a 0074 tira a trava da 0068;
   - na gestão (Configurações, Loja online) há "Aceitar pagamento online", desligado por padrão;
   - o botão "Pagar" só aparece com a chave ligada **e** um provedor Pix disponível no ambiente;
   - "pagar na entrega" continua travado no banco.

### Ao tocar em "Pagar" (uma transação, sem a memória da revisão)
1. A chave do carrinho é travada:
   - a mesma chave devolve o mesmo pedido (com um link novo sorteado), sem outro pedido, reserva ou cobrança: clique
     duplo, página recarregada e repetição;
   - se o primeiro "Pagar" ainda está gerando a cobrança, o segundo recebe "gerando" e a tela acompanha pelo link.
2. Na mesma transação, tudo é conferido de novo:
   - a loja aberta e sem pausa, o horário do canal delivery;
   - a área e o bairro, o pedido mínimo;
   - o limite por faixa, contado sob uma trava da unidade (só quando a casa configurou um limite). Ele conta os pedidos
     online pagos **e os que esperam o pagamento dentro da validade** (estes já têm teto por cliente): dois "Pagar"
     juntos não passam da última vaga. Vencido, falhou ou a devolver não conta;
   - os tetos contra segurar o estoque sem pagar (veja "Revisão da parte 1");
   - o preço de cada item pelo canal delivery;
   - o desconto da conta;
   - o **estoque exato**: a reserva da rodada inteira soma os adicionais e os ingredientes divididos entre produtos e
     usa a margem de segurança do delivery.
3. **Valor adulterado:** o navegador manda o total que viu (`totalVistoCentavos`). O servidor nunca usa esse número
   para cobrar. Se ele é diferente do total calculado, recusa com "O total mudou para R$ X: confira e toque em Pagar de
   novo".
4. Falta de estoque: recusa antes de cobrar, com uma mensagem sem número e sem nome de ingrediente ("Não temos o
   suficiente para todo o carrinho agora...").
5. Grava, na mesma transação:
   - o pedido;
   - os itens, pelo mesmo caminho do atendente (`inserirItem`);
   - a **reserva** (prazo = validade do Pix + 5 minutos de folga para a confirmação chegar);
   - o `loja_pedido` e o contato;
   - o `loja_pagamento` em `criando`.
6. Fora da transação, pede a cobrança ao provedor. Depois grava o "copia e cola" e o pagamento vai para `aguardando`.
7. O provedor falhou: o pagamento vai para `falhou`, a reserva é solta e o pedido é cancelado pelo autor técnico.
   Nada vai para a cozinha.
8. A resposta traz a cobrança, a validade e o link de acompanhamento `/pedido/<segredo>`. O segredo é sorteado e vale
   como senha: no banco, só o resumo.

### A confirmação do provedor (uma transação)
1. Só um **aviso autêntico** ou a **conferência do worker** (consulta ao provedor) chegam aqui. A tela do cliente só lê.
2. A trava é pelo identificador do pagamento; o aviso repetido, em sequência ou ao mesmo tempo, vira `repetido`, sem
   efeito.
3. Se a cobrança é online e está `aguardando`, pagou no prazo, com o valor certo e com a loja aberta agora, numa
   transação:
   - o envio da rodada pelo autor técnico: a reserva vira consumo (**uma baixa**), os tickets e a outbox;
   - o `pedido_pagamento`, o "quitada" (e a nota fiscal pelo gatilho);
   - o pagamento `pago`;
   - o evento `loja_online.pago` na outbox.
4. **Pagou e não dá para fazer** (o pedido não vai para a cozinha, e o dinheiro precisa voltar):
   - faltou insumo (a reserva venceu e outro pedido levou);
   - a loja fechou ou pausou entre o pagamento e a confirmação;
   - o valor é diferente;
   - pagou depois de vencer;
   - a cobrança já estava paga ou falhou.
   Nesses casos, numa transação:
   - o envio é desfeito por um ponto de retorno, e nada da baixa fica;
   - o pagamento vai para `estorno_pendente`, e a reserva e o pedido são encerrados;
   - um alerta vai para quem cuida do caixa, e o cliente vê no link: "Recebemos o seu pagamento, mas não conseguimos
     fazer o pedido. O valor será devolvido."
   A devolução pela porta é da parte 2; até lá, a equipe devolve pelo banco, com o alerta. **Feito na parte 2 (decisão
   0058):** a devolução sai sozinha pela porta do provedor, pelo worker.
5. **Expirou sem pagar:** o worker, depois da validade e de uma folga, consulta o provedor.
   - Se pagou, trata como confirmação.
   - Se não pagou, o pagamento vai para `expirado`, a reserva é solta e o pedido é cancelado.
   - O carrinho continua no aparelho para tentar de novo, com uma chave nova.
6. **Gerando para sempre** (o servidor caiu entre a transação e o provedor): o worker encerra como `falhou` o que está
   em `criando` há mais de 2 minutos.

### O link de acompanhamento (mínimo; o completo é da E28)
`/pedido/<segredo>` mostra:
- a situação: aguardando o pagamento (com o "copia e cola" e a validade), pago e recebido pela cozinha, expirado ou a
  devolver;
- o resumo dos itens e o total.
Ele se atualiza sozinho a cada poucos segundos e não mostra nada de outro pedido: sem o segredo, nada. No simulador
(homologação e treino), um botão "Simular pagamento (teste)" faz o papel do banco. Ele manda o aviso assinado pelo
caminho de verdade, e a produção nunca tem simulador.

### Outros pontos da parte 1
- **O preço fica o do "Pagar".**
  - O item do pedido online já nasce com o preço que o cliente viu e vai pagar.
  - O envio da rodada só grava o preço do item que ainda não tem; no caixa, o preço é sempre gravado no envio, então
    nada muda lá.
  - Se a gestão mudar um preço entre o "Pagar" e a confirmação, o pedido fica com o preço pago.
- **A conta do pedido online bate com o pago.**
  - A conta (`calcularConta`) soma a taxa de entrega (`entregaCentavos`) e usa o desconto gravado no "Pagar".
  - O "quitada" e a nota fiscal levam o mesmo total; a nota leva a taxa de entrega como campo próprio.
  - Como a taxa aparece na nota (frete) é do contador e do adaptador do emissor, como o serviço.
- **O caixa não recebe pedido do delivery** ("o caixa só acompanha"): o pagamento dele é só pelo provedor.
- **A loja da homologação gera o Pix de simulação** (`ERP_PIX_PROVEDOR=simulador`), sem receber a chave do cofre (veja
  "Revisão da parte 1"). São linhas que nunca vão para a produção (trava `infra/conferir-sem-simulador.sh`). Com um
  provedor de verdade, a loja recebe só as credenciais dele (parte 3, junto com o papel restrito).
- **O texto do convidado muda** com o pagamento ligado: "Usamos seu nome e telefone só para este pedido". Agora eles vão
  para o servidor com o pedido.
- **Só o "copia e cola"** do Pix aparece no link (quem pede pelo celular cola no aplicativo do banco). O QR desenhado na
  tela fica como pendência (sem serviço de fora).

### Revisão da parte 1 (10/12/2026)
O revisor bloqueou a primeira versão. Corrigido:
- **B1. A equipe não mexe no pedido online.**
  - O que é recusado: lançar, tirar, mudar, enviar para a cozinha, reservar, soltar a reserva, cancelar, mexer na conta
    no caixa (receber, desconto, dividir, Pix do caixa) e estornar, para qualquer cargo.
  - Só o fluxo do pagamento (o autor técnico) mexe nele.
  - Uma trava só (`recusarPedidoOnline`) em `travarPedido`, no `travar` do caixa, no cancelamento e nas alterações.
  - Assim, nada vai para a cozinha sem o pagamento confirmado pelo banco.
- **B2. A conta tem de bater com o pago.**
  - Na confirmação, depois do envio e dentro do ponto de retorno, a conta do pedido liberado tem de ser igual ao valor
    cobrado e ao valor pago.
  - Se não for, o envio é desfeito e o pagamento fica a devolver (motivo `conta_mudou`, com alerta).
- **B3. O usuário técnico não conta como pessoa** também na semente de exemplo (`pnpm dev`).
- **B4. Ninguém segura o estoque sem pagar.** Tetos configuráveis na Loja online (hipótese H9):
  - pedidos esperando o pagamento: 2 por telefone, por conta e por IP;
  - 30 unidades por pedido;
  - um pedido reserva no máximo 50% do livre para venda de cada item;
  - o limite por faixa conta os pagos e os que esperam o pagamento dentro da validade, sob a trava da faixa (segunda
    revisão: contar só os pagos deixava dois clientes passarem da última vaga);
  - em produção, sem o IP de quem pede (o `CONFIAR_PROXY=1` faltando atrás do proxy), o "Pagar" fica indisponível e o
    log diz o motivo, sem dado pessoal. Sem isso, o teto por IP sumiria e o teto por telefone se contornaria com números
    inventados. A conferência entrou no checklist da skill `publicar`.
  - **Risco que fica:** quem tiver muitos telefones e muitos IPs pode abrir vários pedidos (2 de cada) e, a cada um,
    segurar até metade do que sobrou livre de um ingrediente, por até 20 minutos (a reserva vence sozinha). Contra isso,
    a casa pode baixar os tetos, pausar a loja online ou marcar o item como "acabou".
- **Ajuste 1:** o estorno do caixa recusa pagamento online. A devolução é pela porta do provedor (parte 2).
- **Ajuste 2:**
  - o link de acompanhamento é sorteado (`loja_pedido_link`, só o resumo);
  - a chave do carrinho é sorteada pelo gerador seguro do navegador, sem `Math.random`.
- **Ajuste 3:** um gatilho no banco só deixa o estado da cobrança andar para a frente:
  - `criando` → `aguardando` ou `falhou`;
  - `aguardando` → `pago`, `expirado`, `falhou` ou "a devolver";
  - `expirado` ou `falhou` → "a devolver".
  O pedido, a forma, o provedor, o valor e a criação nunca mudam. A cobrança e o pagamento do provedor, uma vez gravados,
  também não.
- **Ajuste 4: simulador da homologação.**
  - A loja pública não recebe a chave do cofre: o simulador assina com um segredo só dele (`ERP_PIX_SIMULADOR_SEGREDO`).
  - "Simular pagamento (teste)" pede o **código de teste** (`ERP_PIX_SIMULADOR_CODIGO`).
  - Os dois são gerados no servidor (`segredos/erp.env`, por `preparar-servidor.sh` e `atualizar.sh`).
  - Quem testa pega o código com quem cuida do servidor.
  - Sem o código configurado, ninguém simula.
- **Ajuste 5: o treino.**
  - A loja do treino tem o segredo do simulador dela (`ERP_TREINO_PIX_SIMULADOR_SEGREDO`, gerado pelo `treino.sh`).
  - A semente do treino já liga o pagamento online.
  - "Simular pagamento" funciona sem código: o treino é de mentira e fica atrás da porta do treino.
- **Ajuste 6:** a trava da faixa só é usada quando há limite por faixa configurado.
- **Ajuste 7: o motivo certo no alerta.** Pagamento feito no prazo, mas confirmado depois de o sistema encerrar a cobrança
  por vencimento, fica a devolver com o motivo `confirmado_apos_encerrar` ("pago dentro do prazo...").
- **Testes novos:**
  - cada ação da equipe, como atendente, caixa e supervisor;
  - a conta que mudou antes da confirmação;
  - cada teto;
  - a confirmação ao mesmo tempo que a expiração;
  - o aviso e o worker ao mesmo tempo;
  - o gatilho da cobrança;
  - o link sorteado;
  - o código da homologação;
  - o treino pagando pelo simulador.

### Portão 3 (25/12/2026): a loja não confirma pagamento; a chave do carrinho só como resumo (migração 0132)
Revisão de segurança da área pública, parte A, achados M2 e M5.

**M2. Quem confirma o pagamento online:** só o aviso assinado do provedor (a rota da gestão) e a consulta ao provedor
pelo worker. O processo da loja (papel `erp_loja`), o único exposto à internet, não confirma nada.
- Antes, a loja chamava a confirmação em dois lugares: a consulta do cartão logo depois de cobrar e o "Simular pagamento"
  da homologação. Com a loja comprometida, um pagamento inventado punha o pedido na cozinha de graça (sonda S3).
- Agora a loja só **pede a conferência** (`loja_pagamento.conferir_pedido_em`) e espera a resposta. O worker olha os
  pedidos de conferência a cada segundo, consulta o provedor e confirma pelo mesmo caminho de sempre. Ao responder, ele
  limpa o pedido.
- A tela continua igual para o cliente:
  - o cartão aprovado já volta "pago" no "Pagar" quando o worker responde a tempo (até o tempo do provedor mais 3 s);
  - senão, a tela mostra "Estamos confirmando o pagamento" e o link continua perguntando até o worker confirmar;
  - o "Simular pagamento" paga só no banco simulado (sem assinar aviso) e o worker confirma pela consulta.
- O banco recusa, quando quem grava é a loja ou o totem (gatilho `loja_pagamento_a_loja_nao_confirma`):
  - a cobrança criada fora de "criando";
  - o "pago", o "a devolver" e o "devolvido";
  - qualquer gravação do pagamento do provedor (identificador, valor pago, hora) e da hora da consulta.
  Sem o "pago", o gatilho da rodada (0077) não deixa o pedido ir para a cozinha.
- Na HOMOLOGAÇÃO (e no treino), o simulador ainda deixa uma loja comprometida "pagar" pelo banco simulado
  (`pagarNoBanco`, o mesmo que o botão "Simular pagamento" faz): o worker consulta o banco simulado, acha o pagamento e
  confirma. É de propósito (é o que permite testar o fluxo inteiro sem banco de verdade) e nunca vale em produção: o
  simulador não liga com `ERP_AMBIENTE=producao` nem sem declaração (`infra/conferir-sem-simulador.sh`).
- As conferências pedidas de um provedor que o worker não tem são limpas na hora, sem consulta, e não entram na volta (a
  fila das pedidas não trava; revisão do PR 468). O worker registra um aviso uma vez por nome de provedor.
- A loja perdeu o acesso ao registro dos avisos (`pix_aviso`). Com a inserção, ela gravaria um "já tratado" falso e o
  aviso verdadeiro viraria "repetido".

**M5. A chave do carrinho não é a senha do pedido:**
- em `loja_pedido.chave` fica só o resumo SHA-256 da chave (`loja_chave_resumo`, o mesmo do código). Os pedidos que já
  existiam passaram ao resumo na migração;
- o "Pagar" repetido só devolve o pedido (com link novo) com o MESMO corpo e a mesma conta. Fica gravado o resumo do corpo
  (`loja_pedido.corpo_resumo`), calculado no servidor com a chave em texto, sem o token do cartão nem o código de teste.
  Outro corpo, outra conta ou um pedido de antes da 0132 recebe 409 sem nenhum dado e sem link (sonda S2);
- o link vencido continua com a resposta "carrinho encerrado" (a loja troca a chave), antes da conferência do corpo;
- no máximo 5 links novos a cada 10 minutos por pedido pelo "Pagar" repetido, além do teto de 20.
- a trava do "Pagar", do link novo da conta ("Acompanhar") e do carrinho do Clube é a mesma: `loja_pedido:<resumo da
  chave>` (revisão do PR 468: antes o "Pagar" travava pela chave em texto e o link da conta pelo resumo, e os dois juntos
  passavam do teto de 20 links);
- **fica em texto:** `clube_carrinho.chave` (o carrinho guardado do membro do Clube). O ataque com ela fica coberto pela
  conferência do corpo e da conta (o carrinho do Clube é sempre de conta logada, e a conta entra no resumo do corpo).

## Hipóteses para o "ok" do responsável

**Aprovadas pelo responsável em 15/12/2026** ("ok" na página de andamento).
- **H1.** O pedido online fica com o autor técnico "Loja online (sistema)", que nunca entra no sistema.
- **H2.** Pedido online = `tipo` retirada + `canal` delivery; entrega ou retirada em `loja_pedido`.
- **H3.** A reserva vale a validade do Pix (15 minutos, a mesma da 0043) mais 5 minutos de folga para a confirmação.
- **H4.** Pagou e não dá para fazer: estorno (parte 2) e aviso claro. O pedido não é feito "do jeito que der".
- **H5.** O total que o cliente viu é conferido; diferente, recusa sem cobrar.
- **H6.** O dinheiro online não entra no fechamento do caixa; o lançamento dele no financeiro é pendência.
- **H7.** "Aceitar pagamento online" fica na Loja online (Configurações), desligado por padrão, com a mesma ação das
  outras regras da loja (`delivery.configurar`: sócios, administrador e gerente).
- **H8.** Na parte 1, o desconto de convênio no pedido online fica desligado (a revisão avisa), até a parte 3 trazer o
  limite e a fatura da empresa. O desconto de funcionário vale. **Substituída pela decisão 0059:** o convênio vale no
  pedido online, com o limite sob trava e a parte da empresa na fatura.
- **H9.** Os tetos contra segurar o estoque sem pagar ficam na Loja online:
  - 2 pedidos esperando o pagamento por telefone, conta ou IP;
  - 30 unidades por pedido;
  - 50% do livre de cada item por pedido.
- **H10.** O pedido online não muda pela equipe até a parte 2 trazer o estorno pelo provedor: nem cancelar, nem mexer na
  conta. **Substituída pela decisão 0058:** a gerência cancela o pedido online pago (com devolução pela porta); o resto
  continua fechado para a equipe.
- **H11.** Na homologação, simular o pagamento pede o código de teste do servidor. No treino, não pede.

## Pendências
- ~~Parte 2: cartão (porta e simulador) e o estorno automático pela porta.~~ Feito na decisão 0058 (migração 0076).
- ~~Parte 3: convênio (limite e fatura) e o papel restrito do banco para a loja pública, o gatilho da rodada enviada só com
  o pagamento pago e o teto geral do que os pedidos online reservam juntos.~~ Feito na decisão 0059 (migração 0077).
- O recebido online no financeiro (E21): conciliação com o extrato do provedor.
- ~~A exclusão da conta (0053) e o contato dos pedidos online: por quanto tempo o nome, o telefone e o endereço do
  pedido ficam depois da entrega.~~ Decidido pelo responsável em 25/12/2026 (migração 0137, seção nova da decisão 0053).
- O acompanhamento completo (E28) e a entrega (E29).
- **O pedido online pago ainda não fecha** (Pago e Entregue, decisão 0031). Falta o "Entregue", que vem com a entrega e a
  retirada do delivery (E28 e E29).
- O QR do Pix na tela do pedido (para pagar com outro aparelho), desenhado no próprio navegador.
- **Portão 3 (revisão do PR 468, BAIXO, para um PR futuro):** um teste da corrida entre o "Pagar" do totem e o da loja
  online com a mesma chave (hoje os dois travam pelo mesmo resumo e o totem é recusado no "Pagar" online, mas a corrida
  em si não tem teste).
- **Portão 3 (revisão do PR 468, BAIXO, para um PR futuro):** com dois workers de provedores diferentes, um limpa as
  conferências pedidas do provedor que ele não tem antes de o outro consultar. Hoje roda um worker só, com todos os
  provedores do ambiente; com mais de um, a limpeza deve deixar o pedido para o worker que tem o provedor.

## Alternativas descartadas
- **Confirmar o pedido pelo retorno da tela do cliente:** proibido (regra inegociável).
- **Cobrar antes de reservar:** o cliente pagaria por algo que já não temos.
- **Usar `pix_cobranca` com uma sessão de caixa falsa:** mentiria no fechamento do caixa e no relatório.
- **Pedido online sem autor:** quebraria o "tudo com autor e hora" e os gatilhos que exigem um autor.

## Critério de aceite e evidência
Parte 1:
- `packages/dominio/testes/loja-pagamento.teste.ts` (PostgreSQL real, Pix de simulação que assina o aviso como um
  banco), com os números do RC-01 (F, R, L):
  - **o fluxo inteiro:**
    - o "Pagar" reserva (o L dos outros cai, o F não);
    - ver o link não libera;
    - o aviso autêntico libera com uma baixa, um ticket, o Pago sem caixa nem pessoa, o "quitada" e o evento;
    - o autor é o usuário técnico desligado e sem senha;
  - o **aviso repetido 5 vezes**, em sequência e ao mesmo tempo (duas conexões): um pago e o resto "repetido";
  - **dois "Pagar" do mesmo carrinho ao mesmo tempo** e o recarregar: um pedido, uma reserva, uma cobrança no provedor;
  - **a última porção disputada:** só um reserva; o outro é avisado antes de pagar, sem número;
  - **o estoque disputado entre o caixa e a loja:** o caixa não leva o reservado;
  - **valor adulterado:** o total visto diferente é recusado; preço vindo da tela nem entra;
  - **entrega com taxa e a nota fiscal ligada:** o "quitada", a conta e a nota com o mesmo total; a nota pedida uma vez;
  - **a loja pausou** entre o pagamento e a confirmação: a devolver, a reserva solta, o pedido cancelado, um alerta; a
    **confirmação depois** de um pagamento a devolver não faz nada;
  - **valor diferente:** a devolver;
  - **a reserva que venceu e o caixa levou o insumo:** a confirmação não baixa (o ponto de retorno desfaz o envio) e fica
    a devolver;
  - **a conferência do worker:**
    - encerra o vencido;
    - a **confirmação depois de expirar** fica a devolver;
    - o carrinho paga de novo com uma chave nova;
    - acha o pagamento cujo aviso se perdeu;
  - **o provedor falhou** (ou não respondeu a tempo): nada cobrado, a reserva solta, o pedido cancelado; o "gerando"
    preso é encerrado pelo worker;
  - **o simulador nunca em produção.**
- `packages/dominio/testes/loja-online.teste.ts`: com o pagamento desligado, nada é gravado; pagar na entrega continua
  travado.
- `apps/loja/testes/loja-online-api.teste.ts`:
  - o "Pagar" pela API sem nada interno na resposta;
  - repetir devolve o mesmo;
  - o link só lê (segredo errado: 404);
  - simular exige o Origin e só existe com o simulador;
  - sem provedor, o pagamento fica indisponível;
  - valor adulterado: 409.
- `apps/gestao/testes-tela/loja-pagamento.spec.ts`:
  - a gestão liga "Aceitar pagamento online";
  - o cliente paga no celular (claro) e no computador (escuro);
  - o pedido só vai para a cozinha depois do "Simular pagamento (teste)";
  - o carrinho é limpo;
  - o segredo errado não mostra nada.
- O que **não** é desta parte: o estorno automático pela porta e o cartão (parte 2); o convênio e o papel restrito
  (parte 3).

## Atualização de 26/12/2026 (faxina, defeitos 8 e 9; PR 515, migração 0139)
A conferência do worker também pergunta pelo Pix online (e do totem) já encerrado, por 30 minutos contados da validade ou do encerramento, o que
vier por último. Achou pago: uma devolução, pelo caminho que já existe; o pedido não reabre. Se o provedor ficar mudo até o fim, a gerência
recebe um alerta por cobrança ("Pix não conferido: confira no banco"). O alerta é regra nova, decidida pela coordenação com a autorização dada
pelo responsável em 26/12/2026 ("Pode aprovar tudo que julgar necessário").

## Atualização de 29/12/2026 (revisão das filas, PR 461, pendências 3 e 4; migração 0195; revisão do PR 719)
- **"Paga" inválido seguido:** a conferência do worker conta, por pagamento em aberto, as respostas SEGUIDAS em que o provedor
  disse "paga" com dados que o sistema não aceita, na tabela `loja_pagamento_erro`. Uma resposta válida, mesmo "ainda não pago",
  zera a conta (o total fica, como histórico; nada se apaga). **Sem resposta não soma nem zera** (2ª revisão do PR 719, B2): segue
  o caminho de sempre (o Pix vencido encerra e solta a reserva; o cartão vai para "incerto"); contar o "sem resposta" cancelava,
  num banco fora do ar por 5 minutos ou com a credencial vencida, todos os Pix online em aberto, inclusive o de quem pagaria logo
  depois. Erro nosso (banco, código) não conta: vai só ao registro. Dois workers que consultam a mesma cobrança na mesma volta
  contam uma vez só: uma segunda contagem dentro de 20 segundos é ignorada (N4). Antes, o pagamento com "paga" inválida ficava "aguardando" para sempre, segurando a reserva e o telefone do cliente.
  O "paga" inválido nunca confirma nem encerra nada (nem vencido): pode estar pago. Decisões do coordenador (revisão do PR 719).
- **No 10º "paga" inválido seguido** (`ERROS_ATE_DESISTIR`, cerca de 5 minutos; hipótese reversível) a conferência desiste, uma vez só, numa
  transação com a cobrança travada:
  - **Pix da loja online:** "falhou" com o motivo "sem_confirmacao" (o cliente lê "Não conseguimos confirmar o pagamento e o pedido
    não foi feito"), reserva solta, pedido cancelado (nada vai para a cozinha nem baixa estoque) e o alerta "Pagamento online não
    conferido" para a gerência conferir no banco. Ele continua na janela das encerradas (30 minutos depois da validade): se o banco
    disser "paga" com dados certos, ou o aviso assinado chegar, vai para a devolução sozinho (motivo "Pix confirmado depois de o
    sistema desistir de conferir"). O "Pix não conferido" não sai de novo.
  - **Cartão online:** vai para "incerto" (o caminho de sempre do cartão sem confirmação): pedido não feito, reserva solta, e
    continua consultado até o prazo da dúvida (60 minutos). Cobrado com dados certos: devolução sozinho. Acabou o prazo: "falhou"
    com o alerta "Cartão online sem confirmação", como antes.
  - **Pix do totem: a desistência NÃO vale.** Ele fica "aguardando" de propósito (decisão 0066, H270): o totem espera na tela do
    Pix para não cobrar duas vezes, e o aviso ao salão diz "não cobre de novo". Antes desta revisão, o totem mostraria "Nada foi
    cobrado" e "Gerar novo Pix" a quem já tinha pago.
- **Ordem dos presos em "gerando":** pela hora da última conferência (o mais antigo primeiro), não mais pelo número.
- **Pix de um provedor trocado** (conhecido do sistema, `PROVEDORES_PIX_CONHECIDOS`, e diferente do ligado no worker): ninguém mais
  perguntava por ele. Agora segue a regra do Pix sem resposta: vencido (com a margem), encerra e solta a reserva; encerrado sem a
  resposta de "não pago", um alerta "Pix não conferido" (que marca o `sem_resposta_em`; daí os 30 dias da 0177). O Pix do totem que
  o banco já disse pago fica como está (H270). **Sem o Pix ligado no worker** (sem configuração, ou um nome desconhecido em
  `ERP_PIX_PROVEDOR`, como um erro de digitação): nada é encerrado; o registro diz quantos Pix ficam sem conferência, no máximo uma
  vez por hora, e a gerência de cada loja recebe UM alerta "Pix online sem conferência" por episódio (N2). Só liga um provedor que
  está na lista `PROVEDORES_PIX_CONHECIDOS` (um teste liga a lista a `provedorPixDoAmbiente`; N1).
- **Anonimização (0177):** o pedido do Pix online desistido segura o contato por 30 dias depois do alerta "Pagamento online não
  conferido" (como o cartão sem confirmação); a função mudou na 0195, com a volta exata para a da 0177.
- **Pix do totem que o banco já disse pago (H270; PR das pendências, 30/12/2026):**
  - nunca encerra como vencido por uma consulta sem resposta (ou que não confirma): ficava "expirado" e o totem dizia "nada foi
    cobrado" e oferecia "Gerar novo Pix" a quem já tinha pago (R3). Fica "aguardando" **só por 30 minutos depois do fato**
    (`PRAZO_DO_PAGO_VISTO_MINUTOS`, o mesmo prazo do aviso à gerência; revisão do PR 744, decisão do coordenador de 30/12/2026).
    Passado o prazo, encerra **sem confirmação** ("falhou", motivo "sem_confirmacao"): o pedido é cancelado (nada na cozinha,
    nenhuma baixa, a reserva solta), a vaga de "Pix aberto neste totem" volta (o cartão funciona de novo) e o totem mostra "Não
    conseguimos confirmar o pagamento" (como o cartão sem confirmação), nunca "Nada foi cobrado" nem "Gerar novo Pix"; a tela
    volta ao início pela inatividade. O pagamento que o banco confirmar depois vai para a devolução, pelo caminho que já existe.
    Sem o prazo, o banco que voltasse horas depois mandaria o pedido à cozinha, e o "expirada" depois do "paga" travava o totem
    para sempre;
  - o aviso ao salão diz o prazo: "Se confirmar nos próximos minutos, o pedido vai sozinho para a cozinha; senão, o valor volta ao
    cliente." (o texto citado na 0066 é o de antes);
  - se continua sem confirmar 30 minutos depois do fato (o salão é avisado aos 2), a gerência também recebe um alerta, uma vez
    por cobrança ("Pix do totem sem confirmação há 30 minutos"; hipótese reversível), resolvido sozinho quando o Pix confirma ou
    vai para a devolução, como o do salão (N3). O texto: ver abaixo ("Restos do pago visto").
- **Restos do pago visto (PR seguinte ao 744, decisões do coordenador de 30/12/2026; migração 0207):**
  - o "Cancelar pedido" do totem com o pago visto encerra **sem confirmação** (o totem mostra "Não conseguimos confirmar o
    pagamento"), nunca "cancelado" ("nada foi cobrado"). O papel do totem pergunta pela função estreita
    `totem_cobranca_pago_visto` (só sim ou não, só da cobrança do próprio totem; ele continua sem ler a tabela);
  - o prazo de 30 minutos vale também na hora de confirmar: o pago visto que confirma depois dele vai para a devolução, sem cozinha
    e sem baixa, mesmo na primeira consulta do worker; e vale para o Pix de provedor trocado já pago visto (encerra sem confirmação);
  - o encerramento sem confirmação resolve sozinho o aviso ao salão; o da gerência continua aberto. O texto dele termina com "O pedido
    foi cancelado." (se já foi) ou "O pedido não vai mais para a cozinha; se o banco confirmar, o valor volta ao cliente." (se ainda
    aguarda), e depois "Confira no banco: se foi pago, veja em Devoluções online se já voltou; se não, devolva pelo banco.";
  - o cancelar do totem lê o pago visto dentro da transação que encerra, com a cobrança travada (o fato gravado no meio do caminho
    também é visto); e o Pix de provedor trocado cujo fato chegou depois da busca, ainda no prazo, fica aguardando;
  - a página do totem que reabre antes de saber do encerramento marca o pedido "sem confirmação", como o cartão.
- **Pix desligado:** o alerta "Pix online sem conferência" também se repete uma vez por dia enquanto a situação durar (um Pix que
  nunca se resolve deixava o alerta mudo); um episódio novo continua tendo o seu alerta na hora (R1 e R2).
