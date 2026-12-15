# 0060: o banco confere o preço do cardápio na fatura do convênio online e no resto zero (E27, condição antes do "Publique tudo")

- Data: 15/12/2026
- Status: proposta. Está na branch `fix/e27-preco-fatura-convenio` (PR 315, migração **0078**). O revisor deu "aprovado com
  ajustes" (veja "Revisão (15/12/2026)"); os ajustes estão feitos. As hipóteses H1 a H7 aguardam o "ok" do responsável.
- Assunto da sessão: E27, convênio no pedido online (continua a decisão 0059, "Riscos que ficam" e a terceira revisão;
  RC-08; RC-01; decisões 0021 e 0047)

## Contexto
Fatos:
- A 0059 (migração 0077) fez o banco refazer a conta da fatura da empresa pelos itens reais do pedido, pelo acordo e pelo
  limite (`loja_fatura_online_confere`). Mas o preço de cada item era o que a loja grava no item.
- A terceira revisão (15/12/2026) provou o risco: no papel da loja (`erp_loja`), um prato de R$ 25,00 gravado a
  R$ 50.000,00 lançou **R$ 40.000,00** na fatura de uma empresa, mesmo com o limite de 1 compra por dia (o limite em
  quantidade só conta compras, não valor).
- A 0059 deixou isso como **condição antes do "Publique tudo"**: um teto por unidade no banco, ou a conferência do preço do
  item contra o cardápio.
- O preço de um item é calculado pelo código numa regra única (`precoDoItem`, `packages/dominio/src/produtos-comum.ts`,
  decisão 0021): o preço do produto no canal, o acréscimo do tamanho no canal, os adicionais escolhidos (preço no canal x
  quantidade) e o acréscimo de cada opção do combo no canal. Só valem coisas ativas: o produto, o tamanho, o grupo ligado
  ao produto e o adicional; cada adicional até o máximo por item; cada grupo entre o mínimo e o máximo de escolhas; o
  combo com uma opção ativa em cada parte ativa, e o produto da opção à venda.
- No pedido online o "Pagar" grava, numa transação só, cada item com as escolhas (`escolha`), o preço de uma unidade
  (`unitario_centavos`), o total e a versão do preço aplicado (`preco`, o resultado inteiro de `precoDoItem`), e só depois
  lança a fatura. Antes de gravar, ele recalcula o preço e recusa se mudou desde a revisão ("O preço mudou agora").
- A rodada enviada para a cozinha não muda mais (gatilho `pedido_rodada_enviada_nao_muda`, migração 0031), nem os itens
  dela.
- Números livres conferidos na main: a migração **0078** e esta decisão **0060** (a 0079 e a 0061 são do código de uso
  único, em paralelo).

## Decisão
1. **O preço exato, não um teto.** O banco recalcula o preço de uma unidade do item a partir do cardápio do delivery de
   agora, com a mesma regra do código (função `loja_preco_do_item(produto, escolha)`): o preço do produto no delivery, o
   acréscimo do tamanho, os adicionais e o acréscimo de cada opção do combo. Escolha que o código recusaria (produto fora
   de venda, tamanho que falta ou é de outro produto, adicional de grupo não ligado ou desligado, máximo por item ou do
   grupo estourado, mínimo do grupo não atingido, parte do combo faltando ou repetida, opção de outra parte, número em
   texto, quantidade zero ou quebrada) **não tem preço**, e é recusada.
   - O teto (o maior preço possível do produto) foi descartado porque deixa passar um preço inflado até o teto (num combo
     ou num lanche com muitos adicionais, o teto passa bem do preço de um prato simples) e não era mais simples de manter.
2. **O item tem o preço do cardápio** (`loja_item_no_preco_do_cardapio(item)`) quando: o pedido é do canal delivery; o
   preço gravado é exatamente o calculado pelas escolhas gravadas no item; o total é o preço x a quantidade; e a versão do
   preço guardada no item diz o mesmo, parte por parte (revisão): o canal delivery, o preço da unidade, o preço base do
   produto, o tamanho escolhido e o acréscimo dele, cada adicional escolhido (mesma quantidade, preço de agora e total) e
   cada opção do combo escolhida (mesmo acréscimo de agora). Os nomes guardados na versão não são conferidos (só textos).
3. **No lançamento da fatura** (`loja_fatura_online_confere`, chamada pelo gatilho do Pago "fatura da empresa"): cada item
   do desconto de convênio precisa ter o preço do cardápio. Fora dele, o banco recusa com a mensagem própria **"O preço de
   um item do convênio não é o do cardápio do delivery: a fatura da empresa não foi lançada."** Nada é gravado (a
   transação inteira do "Pagar" é desfeita): nem pedido, nem reserva, nem fatura.
4. **Na ida do pedido online para a cozinha** (gatilho `loja_rodada_so_com_pagamento`, conferido no fim da transação; a
   rodada enviada não muda mais, então confere uma vez):
   - **em todo pedido online** (com ou sem cobrança; revisão, achado 3): o pedido online precisa somar os itens vivos
     (subtotal = soma dos itens; o total = subtotal + taxa - desconto já é regra da tabela), senão: **"O total do pedido
     online não é a soma dos itens: o pedido não vai para a cozinha."**;
   - **com cobrança online** (revisão, achado 3): a cobrança paga tem de ser exatamente o total menos a fatura da empresa,
     senão: **"A cobrança online não é o total do pedido menos a fatura da empresa: o pedido não vai para a cozinha."**
     (antes, nenhuma regra do banco ligava o valor da cobrança ao total; só o código). Os itens fora do convênio ficam com o
     preço que o cliente viu e pagou (H3);
   - **sem cobrança online (resto zero):** como não há provedor conferindo valor nenhum, **todo** item do pedido precisa ter
     o preço do cardápio de agora (também os que não são do convênio; é a mesma transação do "Pagar"), senão: **"O preço de
     um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha."**; e, como já era, a
     fatura do valor inteiro;
   - **com fatura da empresa** (revisão, achado 1): a fatura continua conferindo com os itens do pedido
     (`loja_fatura_confere_no_envio`): o Pago da fatura do valor gravado, sem estorno; o último desconto do pedido é o de
     convênio da mesma pessoa, com o percentual ou valor da versão do acordo que ele guarda, de empresa que paga; os itens
     dele são itens vivos do pedido, das categorias do acordo, até a quantidade de cada um e as unidades por pedido online;
     e o valor refeito pelos preços gravados é o da fatura e o do desconto. Senão: **"A fatura da empresa não confere mais
     com os itens do pedido: o pedido não vai para a cozinha."** Esta conferência não depende do relógio nem do cardápio de
     agora (a confirmação do Pix chega minutos depois): o dia, o limite, a versão atual do acordo e o preço do cardápio são
     conferidos no lançamento (item 3), e os itens não mudam depois (item 4b).
   Assim nada vai para a cozinha "por fora" da conta (um suco de R$ 10,00 gravado a zero, o total declarado menor que os
   itens, ou uma cobrança de 1 centavo para fugir do resto zero).

4b. **Os itens do pedido online não mudam depois que o pedido online existe** (revisão, achado 1; gatilho
   `pedido_item_do_pedido_online`). O "Pagar" grava os itens e o preço deles antes do pedido online (`loja_pedido`), da
   fatura e da cobrança, e o envio não mexe nos itens que já têm preço. Depois disso, ninguém tira, põe, troca ou muda a
   quantidade de um item desse pedido: **"Os itens do pedido online não mudam depois de o pedido ser gravado (o preço, a
   fatura e a cobrança já foram conferidos com eles)."** Um UPDATE que não muda nada passa.
5. **Itens sem convênio, com cobrança online:** continuam com o preço que o cliente viu e são pagos online. Lá quem
   confere o valor cobrado é o provedor, e a loja já confere o total visto (`totalVistoCentavos` e `aPagarVistoCentavos`).
   A confirmação pelo provedor (minutos depois) não reconfere o preço do cardápio: o pedido segue com o preço aplicado.
6. **A versão do preço continua no pedido** (RC: "receita e preço aplicados na venda ficam versionados no pedido"). A
   conferência é feita uma vez, no lançamento e na ida para a cozinha, contra o cardápio daquele instante. Depois, o pedido
   não muda se o cardápio mudar: a confirmação do Pix, o cancelamento e o estorno da fatura não recalculam nada.
7. **O cardápio mudado no meio do "Pagar"** (entre o recálculo do código e o lançamento, milissegundos): o banco recusa e o
   "Pagar" traduz para o cliente a frase de sempre, "O preço mudou agora. Confira o pedido e toque em Pagar de novo."
   (`precoForaDoCardapio`, em `loja-pagamento.ts`). Nada é gravado nem cobrado.
   - **Se o cardápio NÃO mudou** (revisão, achado 5): o "Pagar" recalcula o preço de cada item pelo código; se tudo deu
     igual, o código e o banco divergem. Aí o registro de erros ganha uma linha (só os produtos e os preços calculados,
     nenhum dado pessoal), a gerência recebe o alerta **"Preço da loja online não conferiu"** (`loja_online.preco_divergente`,
     para sócios, gerente e administrador) e o cliente lê **"Não conseguimos conferir o preço deste pedido agora. Nada foi
     cobrado e a loja foi avisada. Tente de novo mais tarde."** Nada é gravado nem cobrado.
8. **A loja não chama as funções novas.** Elas rodam dentro da conferência da fatura e dos gatilhos, com as permissões do
   dono; não entram na lista `FUNCOES_DA_LOJA`. Só a do gatilho que trava os itens é SECURITY DEFINER (ela só lê o pedido
   online, que a loja não precisa ler para isso); todas têm `search_path` fixo (`pg_catalog, public, pg_temp`), nenhuma é
   de PUBLIC, e o aplicativo e o worker as executam (como todas, decisão 0053).
9. **A migração 0078 volta** (`.down.sql` repõe a conferência e o gatilho como estavam na 0077, tira a trava dos itens e
   apaga as funções novas),
   mas **recusa** se houver pedido online com convênio ou fatura da empresa lançada pela loja: essas faturas foram aceitas
   sob a conferência do preço, e um banco com dinheiro de convênio não volta para a regra mais fraca.
10. **Uma regra em dois lugares, presa por teste.** O preço passa a ser calculado no código (TypeScript) e no banco (SQL). O
    teste `loja-preco.teste.ts` confere, escolha por escolha (válidas e recusadas, com tamanho, adicionais e combo), que os
    dois dizem o mesmo. Quem mudar a regra do preço no código e esquecer o banco vê esse teste falhar; se passasse para a
    homologação assim, o efeito é recusar a fatura (nunca cobrar a mais) e avisar a gerência (item 7).

## Hipóteses para o "ok" do responsável
- **H1.** Preço exato do cardápio (e não um teto por produto): qualquer centavo diferente recusa a fatura.
- **H2.** No resto zero, todo item do pedido (também o que não é do convênio) tem de estar no preço do cardápio, e o pedido
  tem de somar os itens; senão nada vai para a cozinha.
- **H3.** O pedido pago online (com cobrança no provedor) não reconfere o preço do cardápio na confirmação: vale o preço
  aplicado no "Pagar" (que o cliente viu e pagou), mesmo que o cardápio mude nos minutos seguintes.
- **H4.** Se o cardápio mudar no meio do "Pagar", o cliente lê "O preço mudou agora. Confira o pedido e toque em Pagar de
  novo." e nada é gravado.
- **H5.** A volta da migração 0078 é recusada em banco com fatura online de convênio (só serve ao desenvolvimento).
- **H6 (revisão).** Depois do "Pagar", os itens de um pedido online não mudam mais (nem pela loja, nem pela equipe): para
  mudar, o pedido é cancelado e feito de novo.
- **H7 (revisão).** Se o banco recusar o preço com o cardápio parado, o cliente lê "Não conseguimos conferir o preço deste
  pedido agora. Nada foi cobrado e a loja foi avisada. Tente de novo mais tarde." e a gerência recebe o alerta.

## Alternativas descartadas
- **Teto por unidade (o maior preço possível do produto no delivery):** mais fraco (deixa inflar até o teto, e com
  adicionais e combo o teto é alto) e tão trabalhoso quanto o preço exato, porque também precisa percorrer tamanhos,
  adicionais e combos.
- **O banco gravar o preço (função SECURITY DEFINER que insere o item):** tiraria da loja o poder de gravar o preço, mas
  reescreveria o lançamento do item e a reserva em SQL, longe das regras testadas do domínio (o mesmo motivo da 0059).
- **Conferir o preço em todo pedido online (também o pago online):** a confirmação chega minutos depois; um ajuste de
  cardápio nesse meio-tempo recusaria um pedido já pago. O valor pago já é conferido pelo provedor.
- **Comparar com o preço do item gravado na versão (`preco`):** é a própria loja que grava a versão; não prova nada sozinho.

## Consequências
- A prova da terceira revisão deixa de passar: o preço gravado acima (ou abaixo) do cardápio recusa a fatura.
- O que a loja comprometida ainda pode fazer com a fatura: pedir, para uma pessoa com o vínculo aprovado, itens de verdade
  do cardápio, das categorias do acordo, no preço de verdade, até as unidades por pedido online e o limite do acordo (o
  mesmo que a pessoa faria pela loja); e a mesma lista de itens vai para a cozinha (os itens não mudam depois do pedido
  online gravado, e a fatura é conferida de novo na ida para a cozinha; revisão). É o risco que já estava aceito na 0059
  ("quem controla o processo da loja ainda pode inserir pedidos"), agora sem inflar o valor nem trocar os itens.
- **Riscos que ficam:**
  - **o preço em dois lugares:** a regra do preço vive no código e no banco; o teste de igualdade segura, mas uma regra
    nova de preço (por exemplo, preço por horário ou promoção) precisa entrar nos dois e no teste. Enquanto não entrar, o
    banco recusa a fatura dos itens afetados (falha segura: ninguém paga a mais);
  - **o cardápio de agora, não o de quando o cliente olhou:** o banco confere com o cardápio no instante do lançamento. Um
    cardápio alterado no meio do "Pagar" recusa (H4); um cardápio alterado antes do "Pagar" já é pego pelo código ("O
    total mudou");
  - **horário de venda e "acabou" não entram nesta conferência:** o banco confere o preço, não se o produto podia ser
    vendido naquela hora. O código confere isso no lançamento do item (decisão 0033); a loja comprometida poderia pôr na
    fatura um item fora do horário, no preço certo;
  - **pedido pago online:** o banco não confere o preço dos itens que o cliente paga online (o provedor confere o valor
    pago, não o cardápio; H3). A loja comprometida pode gravar um item barato (até 1 centavo) e cobrar pouco: o pedido tem
    de somar e a cobrança tem de ser o total menos a fatura, mas o preço de cada item fora do convênio é o que a loja
    gravou. É o risco já aceito na 0059 (inserir pedidos e tickets é o trabalho dela), sem mexer na fatura da empresa;
  - **`op.id <> pr.id` (a opção do combo não pode ser o próprio combo) não tem teste que a prenda sozinha:** nesse ponto o
    produto é sempre um combo, e `NOT op.combo` já recusa a opção que é ele mesmo; fica para ficar igual ao código;
  - o restante dos riscos da 0059 continua lá (o resumo da senha até o código de uso único da 0061, os códigos curtos do
    convênio, a confirmação da devolução sem identificador gravado).

## Revisão (15/12/2026)
O revisor deu **aprovado com ajustes** ao PR 315 (commit 5d57bb9; CI verde). Os ajustes, cada um com teste contra
PostgreSQL real que falhava no 5d57bb9 e passa agora:
1. **(média) A loja trocava os itens depois da fatura conferida.** Prova: a fatura conferida com um prato de R$ 25,00
   (R$ 20,00 na fatura); na mesma transação a loja tirou o prato, pôs 2 cervejas de R$ 12,50 (fora das categorias do
   acordo) e o pedido foi para a cozinha; o mesmo entre o "Pagar" e a confirmação do Pix. Agora as duas coisas: os itens
   do pedido online ficam travados assim que o pedido online existe (item 4b) e a fatura é conferida de novo na ida para a
   cozinha, nos dois caminhos (item 4). Testes (`loja-preco-revisao.teste.ts`): a prova do revisor recusada; pôr um item a
   mais recusado; entre o "Pagar" e o Pix, tirar, mudar a quantidade e pôr item recusados, e o Pix confirma o pedido como
   foi pago; um segundo desconto gravado depois da fatura faz o pedido não ir para a cozinha.
2. **(média) O teste de igualdade não prendia metade das condições.** Casos novos: grupo desligado (com e sem mínimo),
   ligação desligada (com e sem mínimo), parte do combo desligada (escolhida no lugar da ativa e junto), opção desligada,
   opção que é outro combo, opção que é o próprio combo, opção com o tamanho desligado, opção cujo produto só tem tamanho
   desligado, e acréscimo da opção sem valor no delivery. Prova por mutação: tirada do SQL, uma por vez, cada condição
   (`a.ativo`, `l.ativo` e `g.ativo` na escolha e no mínimo/máximo, `cp.ativo` na escolha e na contagem, `o.ativo`,
   `op.ativo`, `NOT op.combo`, `z.ativo` do tamanho da opção e da opção sem tamanho, o acréscimo da loja quando o do
   delivery é vazio) faz um teste falhar; só `op.id <> pr.id` sozinha não (redundante, veja "Riscos que ficam").
3. **(baixa) O resto zero se contornava com uma cobrança falsa de 1 centavo.** Agora todo pedido online tem de somar os
   itens, e a cobrança paga tem de ser o total menos a fatura (item 4; essa conferência não existia no banco). Testes: a
   prova do revisor (9 sucos de graça e 1 centavo) recusada pela soma; com a soma certa e a cobrança de 1 centavo em vez de
   9, recusada pela cobrança.
4. **(baixa) A versão do preço só era conferida em dois campos.** Agora parte por parte (item 2). Teste: o preço da unidade
   certo, mas a versão com outro preço base, outro tamanho, sem tamanho, outro canal, outra quantidade ou outro preço de
   adicional, adicional a menos, outro acréscimo do combo ou opção a menos: recusados; a versão certa, aceita.
   - **A conferência "a conta tem de bater com o pago" (B2 da 0057) continua.** Ela é do código, na confirmação: depois do
     envio, a conta (itens enviados, menos os cancelamentos de item, menos o desconto e mais a taxa gravados no pedido
     online, mais a taxa de serviço do pedido) tem de ser o cobrado mais a fatura. Com a trava, a conta não muda mais entre
     o "Pagar" e a confirmação: os itens ficam travados; o pedido online e o pedido não mudam depois de gravados; o
     cancelamento de item só é aceito com o item já enviado, e a conferência roda na mesma transação do envio. O único
     caminho que sobra é um "Pagar" gravar valores incoerentes com os itens, e isso o banco também recusa agora (a soma dos
     itens e a cobrança igual ao total menos a fatura, item 4). O teste da B2 (`loja-pagamento.teste.ts`, "a conta mudou
     entre o Pagar e a confirmação") agora prova as duas coisas: o banco recusa o item a mais e, com a trava desligada só
     naquele passo, o código ainda manda a conta que não bate para a devolução, sem nada na cozinha.
5. **(baixa) Toda recusa de preço virava "O preço mudou agora".** Agora, com o cardápio parado, o registro de erros e o
   alerta à gerência (item 7). Teste: com o banco divergindo do código (simulado: a função do preço dizendo 1 centavo a
   mais), o cliente lê a frase de "nada foi cobrado", nada é gravado, o registro tem os produtos e preços (sem dado
   pessoal) e o alerta nasce uma vez.

## Critério de aceite e evidência
`packages/dominio/testes/loja-preco.teste.ts` (PostgreSQL real; a loja no papel `erp_loja`). Cada teste falha sem a
migração 0078 (conferido: 6 de 7 falham com a 0078 retirada; o sétimo é a tradução da mensagem no código, que não existe
sem a mudança em `loja-pagamento.ts`):
- **igualdade:** 36 escolhas (9 válidas, 27 recusadas, com tamanho, adicionais, grupo obrigatório, combo, desligados e
  formatos errados) e a opção de combo com o produto fora de venda: o código e o banco dizem o mesmo preço ou a mesma
  recusa;
- **a prova do revisor:** prato de R$ 25,00 gravado a R$ 50.000,00, limite de 1 compra por dia, no papel da loja: recusado
  com a mensagem do preço, nada na fatura; um centavo acima ou abaixo também; o mesmo pedido forjado com o preço certo
  seria aceito (controle);
- **o preço certo passa:** o "Pagar" de verdade com um lanche G + 2 bacon + ponto (R$ 33,00) e um combo (lanche G e suco,
  R$ 42,00), resto zero: vai para a cozinha, a fatura é de R$ 60,00 e cada item guarda o preço e a versão; as mesmas
  escolhas gravadas à mão com 1 centavo a mais, ou com 3 bacons (acima do máximo), são recusadas;
- **o preço mudou depois do carrinho:** o "Pagar" com o total velho é recusado sem gravar; com o novo, grava R$ 30,00 no
  item e na versão e R$ 24,00 na fatura; o preço velho gravado à mão é recusado; o cardápio muda de novo, o Pix confirma,
  a rodada vai para a cozinha e o pedido e a fatura ficam como foram feitos;
- **resto zero:** inflado, recusado já no lançamento; um suco fora do convênio gravado a zero, ou o total declarado menor
  que os itens, recusados na ida para a cozinha; nada na cozinha nem na fatura;
- a tradução da recusa do banco no "Pagar" (`precoForaDoCardapio`);
- revisão: as condições do preço presas por casos (achado 2), a versão do preço parte por parte (achado 4) e o aviso de
  divergência (achado 5), em `loja-preco.teste.ts`; os itens travados, a fatura conferida no envio e a cobrança falsa
  (achados 1 e 3), em `loja-preco-revisao.teste.ts`.
- Migração 0078: ida, volta e ida num banco vazio; volta recusada com fatura online gravada.
- Os testes da 0059 (`loja-convenio.teste.ts`, `loja-papel.teste.ts`, `loja-pagamento.teste.ts`) e as telas
  `loja-pagamento`, `loja-conta` e `convenios` seguem passando.
