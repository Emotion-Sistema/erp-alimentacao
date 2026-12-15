# 0060: o banco confere o preço do cardápio na fatura do convênio online e no resto zero (E27, condição antes do "Publique tudo")

- Data: 15/12/2026
- Status: proposta. Está na branch `fix/e27-preco-fatura-convenio` (migração **0078**; sem PR, por instrução). As hipóteses
  H1 a H5 aguardam o "ok" do responsável.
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
   preço guardada no item diz o mesmo preço e o canal delivery.
3. **No lançamento da fatura** (`loja_fatura_online_confere`, chamada pelo gatilho do Pago "fatura da empresa"): cada item
   do desconto de convênio precisa ter o preço do cardápio. Fora dele, o banco recusa com a mensagem própria **"O preço de
   um item do convênio não é o do cardápio do delivery: a fatura da empresa não foi lançada."** Nada é gravado (a
   transação inteira do "Pagar" é desfeita): nem pedido, nem reserva, nem fatura.
4. **No resto zero** (a empresa paga tudo e o pedido vai para a cozinha no próprio "Pagar", sem provedor; gatilho
   `loja_rodada_so_com_pagamento`, conferido no fim da transação): como não há provedor conferindo valor nenhum, ao ir
   para a cozinha:
   - **todo** item do pedido precisa ter o preço do cardápio (também os que não são do convênio), senão: **"O preço de um
     item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha."**;
   - o pedido online precisa somar os itens (subtotal = soma dos itens; total = subtotal + taxa - desconto; e, como já era,
     total = fatura), senão: **"O total do pedido online não é a soma dos itens: o pedido sem cobrança online não vai para
     a cozinha."**
   Assim nada vai de graça para a cozinha "por fora" da conta da fatura (um suco de R$ 10,00 gravado a zero, ou o total
   declarado menor que os itens).
5. **Itens sem convênio, com cobrança online:** continuam com o preço que o cliente viu e são pagos online. Lá quem
   confere o valor cobrado é o provedor, e a loja já confere o total visto (`totalVistoCentavos` e `aPagarVistoCentavos`).
   A confirmação pelo provedor (minutos depois) não reconfere o preço do cardápio: o pedido segue com o preço aplicado.
6. **A versão do preço continua no pedido** (RC: "receita e preço aplicados na venda ficam versionados no pedido"). A
   conferência é feita uma vez, no lançamento e na ida para a cozinha, contra o cardápio daquele instante. Depois, o pedido
   não muda se o cardápio mudar: a confirmação do Pix, o cancelamento e o estorno da fatura não recalculam nada.
7. **O cardápio mudado no meio do "Pagar"** (entre o recálculo do código e o lançamento, milissegundos): o banco recusa e o
   "Pagar" traduz para o cliente a frase de sempre, "O preço mudou agora. Confira o pedido e toque em Pagar de novo."
   (`precoForaDoCardapio`, em `loja-pagamento.ts`). Nada é gravado nem cobrado.
8. **A loja não chama as funções novas.** Elas rodam dentro da conferência da fatura e do gatilho (a), com as permissões do
   dono; não entram na lista `FUNCOES_DA_LOJA`. Nenhuma é SECURITY DEFINER; as duas têm `search_path` fixo
   (`pg_catalog, public, pg_temp`), nenhuma é de PUBLIC, e o aplicativo e o worker as executam (como todas, decisão 0053).
9. **A migração 0078 volta** (`.down.sql` repõe a conferência e o gatilho como estavam na 0077 e apaga as duas funções),
   mas **recusa** se houver pedido online com convênio ou fatura da empresa lançada pela loja: essas faturas foram aceitas
   sob a conferência do preço, e um banco com dinheiro de convênio não volta para a regra mais fraca.
10. **Uma regra em dois lugares, presa por teste.** O preço passa a ser calculado no código (TypeScript) e no banco (SQL). O
    teste `loja-preco.teste.ts` confere, escolha por escolha (válidas e recusadas, com tamanho, adicionais e combo), que os
    dois dizem o mesmo. Quem mudar a regra do preço no código e esquecer o banco vê esse teste falhar; se passasse para a
    homologação assim, o efeito é recusar a fatura (nunca cobrar a mais).

## Hipóteses para o "ok" do responsável
- **H1.** Preço exato do cardápio (e não um teto por produto): qualquer centavo diferente recusa a fatura.
- **H2.** No resto zero, todo item do pedido (também o que não é do convênio) tem de estar no preço do cardápio, e o pedido
  tem de somar os itens; senão nada vai para a cozinha.
- **H3.** O pedido pago online (com cobrança no provedor) não reconfere o preço do cardápio na confirmação: vale o preço
  aplicado no "Pagar" (que o cliente viu e pagou), mesmo que o cardápio mude nos minutos seguintes.
- **H4.** Se o cardápio mudar no meio do "Pagar", o cliente lê "O preço mudou agora. Confira o pedido e toque em Pagar de
  novo." e nada é gravado.
- **H5.** A volta da migração 0078 é recusada em banco com fatura online de convênio (só serve ao desenvolvimento).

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
  do cardápio, no preço de verdade, até as unidades por pedido online e o limite do acordo (o mesmo que a pessoa faria
  pela loja). É o risco que já estava aceito na 0059 ("quem controla o processo da loja ainda pode inserir pedidos"), agora
  sem inflar o valor.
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
    pago, não o cardápio). A loja comprometida pode gravar um item barato e cobrar pouco: é o risco já aceito na 0059
    (inserir pedidos e tickets é o trabalho dela), sem a fatura da empresa;
  - o restante dos riscos da 0059 continua lá (o resumo da senha até o código de uso único da 0061, os códigos curtos do
    convênio, a confirmação da devolução sem identificador gravado).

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
- a tradução da recusa do banco no "Pagar" (`precoForaDoCardapio`).
- Migração 0078: ida, volta e ida num banco vazio; volta recusada com fatura online gravada.
- Os testes da 0059 (`loja-convenio.teste.ts`, `loja-papel.teste.ts`, `loja-pagamento.teste.ts`) e as telas
  `loja-pagamento`, `loja-conta` e `convenios` seguem passando.
