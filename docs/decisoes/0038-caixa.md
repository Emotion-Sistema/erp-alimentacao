# 0038: caixa (E17)

- Data: 04/12/2026
- Status: aceita (pedido do responsável: "Faça toda a E17", 04/12/2026)
- Assunto da sessão: E17, caixa (RC-13; RC-20 §5b; desconto de funcionário RC-13 §3a)

## Contexto
O caixa recebe tudo da loja. Regras inegociáveis: só o caixa marca Pago (desde 19/12/2026, também o Programador: decisão do responsável, 0011); dinheiro em centavos inteiros;
nada se apaga (RC-17); pedido só é concluído com Entregue e Pago. Hoje a casa usa maquininha avulsa
(baixa manual) e o Pix integrado é a E19; o fechamento completo (comparação, maquininha, aprovação,
relatório) é a E18.

A E17 sai em partes, cada uma num PR:
1. **Sessão de caixa:** abrir, lista do início do turno, fundo de troco, sangria, suprimento, gaveta
   cheia e fechar às cegas (este registro, itens 1 a 9).
2. **Conta e recebimento:** pagamento misto, troco, Pago, fechar o pedido, desconto, cortesia e
   estorno autorizados.
3. **Dividir a conta** (RC-20 §5b) e tirar os celulares da mesa quando a conta é paga.
4. **Desconto de funcionário e conta do funcionário** (RC-13 §3a).

## Decisão: parte 1, sessão de caixa (migração 0044, `caixa.ts`, `caixa-comum.ts`)
1. **Terminal** = o computador do caixa ("Caixa 1"). O primeiro de cada loja nasce sozinho (autor: quem
   abriu a tela, auditado); o gerente cria outros em Gestão → Ajustes do caixa e desativa o que não usa
   (some da abertura, o histórico fica; com caixa aberto não desativa; "Desfazer" e "Reativar" trazem de volta). Nome não repete na loja.
2. **Uma sessão por operador e uma por terminal**, garantido no banco (índices únicos enquanto
   aberta), também com dois abrindo ao mesmo tempo.
3. **Abrir:** a pessoa confere a lista do início do turno (todos os itens; se a lista mudar no meio,
   confere de novo) e conta o fundo de troco por cédula e moeda (R$ 200 a R$ 0,01). O servidor soma.
   Se o fundo for diferente do que o último fechamento daquele terminal deixou na gaveta, a abertura
   aponta "faltam/sobram R$ X" e exige o motivo, que fica gravado.
4. **Sangria e suprimento:** valor, motivo e autorização de um **supervisor ou gerente geral da loja**,
   com o login e a senha dele (mesmo controle de tentativas do login), e **nunca o próprio operador**.
   Toda tentativa recusada fica na auditoria. Sangria maior do que o dinheiro que deveria haver na
   gaveta é recusada, sem dizer quanto há.
5. **Gaveta cheia:** acima do limite da casa, a tela do caixa pede sangria. Mostra o limite, nunca o
   valor esperado. **"Às cegas" na E17:** o operador vê o que ele mesmo contou e lançou (o fundo e cada
   sangria e suprimento, que são o comprovante digital deles), mas nunca o total que deveria haver na
   gaveta nem a soma do dinheiro recebido (parte 2). Sangria maior do que a gaveta é recusada e a
   recusa vai para a auditoria (sinal de desvio, RC-13 §6). Dinheiro esperado = fundo + suprimentos − sangrias (+ o
   recebido em dinheiro, parte 2).
6. **Fechar (E17):** o operador conta o dinheiro por cédula e diz o que fica de troco (nunca mais do
   que contou, cédula por cédula). A resposta não traz o esperado nem a diferença. O que fica de troco
   é o "anterior" da próxima abertura do terminal. A comparação, a maquininha por bandeira, a
   justificativa da diferença, a aprovação do gerente e o relatório são da **E18**.
7. **Nada se apaga:** terminal, ajustes, sangria, suprimento e fechamento só por inserção; a sessão só
   muda uma vez, ao fechar, e só com a contagem gravada (trava no banco); sangria, suprimento e
   fechamento só em sessão aberta, e o fechamento só pelo próprio operador (travas no banco). Toque duplo e reenvio não duplicam (chave em cada ação).
8. **Ação nova `caixa.configurar`** (terminais, limite da gaveta e lista): dono, administrador e
   gerente geral. Operar o caixa continua exclusivo do cargo de caixa.
9. **Telas:** Caixa → Início do turno (`/caixa`) e Gestão → Ajustes do caixa (`/ajustes-do-caixa`).

### Hipóteses (a casa confirma ou muda pela tela)
- Limite da gaveta: **R$ 500,00**.
- Lista do início do turno: conferir os horários do dia (loja, delivery e categorias); maquininha
  ligada, com bateria e papel; troco contado e guardado na gaveta.
- Sangria e suprimento pedem autorização; quem autoriza é supervisor ou gerente geral (como a venda
  sem saldo, decisão 0031).
- A lista do supervisor no início do turno (RC-13 §1) fica para depois; hoje só o caixa confere.
- Autorizar só com a senha (como a venda sem saldo, decisão 0031) não pede o segundo fator do gerente;
  errar 5 vezes bloqueia o login dele por 15 minutos (o mesmo controle do login), e a mensagem diz se
  quem digitou não é supervisor nem gerente. Aceito para a operação; reavaliar na E18 (segurança).

### Fica para a E18 (fechamento e segurança)
Comparação do contado com o esperado, conferência da maquininha por bandeira, diferença com
justificativa e aprovação, relatório, comprovante impresso da sangria e do suprimento (hoje é o registro na tela), passagem de
caixa entre operadores, tela que bloqueia por
inatividade, alertas ao gerente (RC-13 §6), conta aberta impedindo o fechamento e a contingência
sem internet.


## Decisão: parte 2, conta e recebimento (migração 0045, `caixa-conta.ts`)
10. **A conta é do servidor, em centavos:** itens enviados (menos os cancelados) pelo preço gravado no
    envio, menos o desconto, mais a taxa de serviço do pedido sobre o que sobra (arredondamento: metade
    para cima). Item marcado e não enviado não entra.
11. **Receber:** só o caixa, com o caixa aberto (trava no banco: na sessão aberta do próprio operador).
    Dinheiro (o cliente deu; o troco é a diferença; na gaveta entra só o valor da conta), Pix, débito,
    crédito, vale-refeição e vale-alimentação (maquininha avulsa: bandeira e número do comprovante
    digitados). **Pagamento misto:** vários pagamentos, nunca mais do que falta. Toque duplo e dois
    caixas ao mesmo tempo não cobram duas vezes (chave e trava do pedido).
12. **Pago:** o pagamento que zera o saldo grava "quitada" (`pedido_conta_evento`). Para quitar, nada
    pode estar marcado sem ir para a cozinha. Conta zerada (tudo em cortesia, tudo cancelado depois de
   enviado, ou desconto que zerou o que faltava): "Marcar Pago (conta zerada)", que grava o total real.
13. **Conta paga não muda:** lançar, enviar, alterar/cancelar item e os celulares da mesa (QR) param na
    hora (RC-21: "derrubar o celular ao pagar"; o celular mostra "Conta paga. Obrigado pela visita!");
    entrar na mesa pelo QR também é recusado. **Pagamento parcial:** tirar ou cancelar item não pode
    deixar o total abaixo do já pago (o caixa estorna antes), como o desconto.
14. **O pedido fecha com Pago e Entregue** (regra inegociável), tentando depois de cada pagamento e de
    cada Entregue, cada um com o pedido travado: em qualquer ordem, o último fecha. Fechado libera a
    mesa. Pago e não entregue continua aberto ("Pago, aguardando entrega"). O reenvio de um pagamento
    e o painel do caixa tentam fechar de novo o que ficou pago e entregue (queda no meio). Na auditoria,
    o fechamento fica com a ação de quem completou (Pago ou Entregue).
15. **Estorno:** motivo e senha do supervisor ou gerente; o registro do pagamento fica; conta paga volta
    a ficar aberta ("reaberta"); dinheiro estornado sai da gaveta de quem estorna (precisa haver; senão,
    suprimento antes). Pedido já fechado não estorna por aqui (reabrir a conta: E18).
16. **Desconto e cortesia:** um por conta (o novo substitui; "tirar" também fica registrado), em
    porcentagem inteira, em valor ou cortesia de itens; motivo e senha do supervisor ou gerente. Não
    muda conta paga, não passa da conta e o novo total não fica abaixo do já pago.
17. **Painel de contas (Caixa → Receber):** pedidos abertos da loja; primeiro os que esperam pagamento
    (conta pedida ou entregue), há mais tempo no topo, com cor (hipótese: amarelo com 10 min, vermelho
    com 20); depois em atendimento; por último os pagos aguardando entrega. Atualiza a cada 15 s.
18. **"Pedir a conta"** no aparelho do atendente (comanda com algo enviado): destaca no caixa; repetir
    não duplica. **Mapa de mesas do caixa:** a mesa ocupada abre "Ver a conta e receber".

### Fica para depois (parte 2)
Caixa lançar pedido de balcão e retirada direto no caixa (RC-13 §2) e pedidos online (delivery);
recibo e espelho da conta para o cliente (sugestões 2 e 3 do RC-13); alertas de padrão de desconto e
estorno (E18); painel de contas mais leve (hoje recalcula cada conta a cada 15 s; medir com a loja
cheia); "Conta pedida" lembrada na tela do atendente depois de recarregar (o servidor já não duplica).

## Decisão: parte 3, dividir a conta (migração 0046; RC-20 §5b)
19. **Quem paga:** sem divisão, cada item é de quem o pediu (o nome do cliente no item: o do QR ou o que
    o atendente marcou); item sem dono é da "Mesa" (nome reservado). Nomes iguais sem diferença de
    maiúsculas ("ana" e "Ana") são a mesma pessoa. Por enquanto só o caixa divide (a resposta traz os
    pagamentos); o atendente divide quando tiver a tela dele, com resposta só de "quem paga quanto".
20. **Como divide:** cada item entre quem for escolhido, em partes iguais, por porcentagem ou por valor; e
    a conta inteira (o que nenhuma regra de item cobre) em partes iguais. Uma divisão nova substitui a
    anterior (versões; nada se apaga). Na tela do caixa: "A conta em partes iguais" e "Cada item entre
    quem consumiu" (partes iguais); porcentagem e valor o servidor já aceita (tela depois).
21. **A conta exata:** os centavos de cada parte são calculados na hora: o piso de cada fração e o que
    sobra, um centavo de cada vez, para os primeiros da lista (R$ 29,99 por 2 = 15,00 + 14,99; R$ 10,00
    por 3 = 3,34 + 3,33 + 3,33). Desconto e serviço são repartidos na proporção dos itens de cada um.
    A soma das partes é sempre o item e a soma das contas é sempre o total (testado com milhares de
    combinações aleatórias). O banco recusa porcentagem que não soma 100%, valor que não fecha o item,
    pessoa repetida e item de outro pedido.
22. **Receber de cada um:** com a conta dividida, o pagamento diz de quem é (obrigatório) e não passa do
    que falta para aquela pessoa; pago sem dono (antes de dividir) aparece em destaque na tela.
    **Parte paga não diminui:** nenhuma ação (nova divisão, cancelar item, desconto) pode deixar quem já
    pagou com parte menor do que pagou; quem pagou continua na lista mesmo se a parte dele sumir. O
    arredondamento do serviço e do desconto (repartidos de novo a cada mudança) não mexe na parte de quem
    já pagou: até 2 centavos de diferença vão para quem ainda deve mais (aceito: quem pagou até 2
    centavos a menos que a parte fica quitado). Para
    mudar, o caixa estorna o pagamento antes. A tela mostra cada parte antes de confirmar. Item cancelado depois de uma divisão por valor: vale em partes iguais e a tela pede para
    dividir de novo. Conta paga não se divide.
23. **Celular (QR):** com a conta dividida, "minha conta" mostra a parte da pessoa na divisão mais o que
    ela marcou e não enviou (quem não está na divisão continua vendo os próprios itens). Sem divisão, uma
    consulta só a mais.

### Fica para depois (parte 3)
Dividir pelo celular do cliente com o aceite dos outros (RC-20 §5b, critério 3; hoje o atendente e o
caixa dividem); porcentagem e valor na tela; "juntar" clientes numa conta só é feito escolhendo a mesma
pessoa nos itens; com desconto em valor ou cortesia, a parte de quem já pagou ainda pode mudar mais de
2 centavos quando outro pede mais ou cancela (o total fecha; o certo é fixar por inteiro a parte de quem
quitou e repartir a diferença entre quem ainda deve; revisão da parte 3, rodada 4); desconto de
cortesia de um item fica repartido na proporção de todos (não só de quem
consumiu o item); escolher quem paga pela lista de clientes da mesa (hoje é por nome; dois clientes
do QR com o mesmo nome viram uma pessoa só); o resto dos centavos vai para os primeiros da lista na
ordem em que o caixa os lista (não gira entre itens). Produto: a rota `/api/estacao/tickets` (fila das
telas, 200 por vez, mais antigos primeiro) não filtra pelos tipos da tela; a tela real usa outra rota (a de cima saiu em
26/12/2026, faxina, item 52).

## Decisão: parte 4, desconto e conta do funcionário (migração 0047; RC-13 §3a)
24. **Desconto de funcionário (15%, regra real da casa):** o caixa escolhe "Funcionário" no desconto e o
    próprio funcionário digita o usuário e a senha dele (mesmo controle de tentativas do login). Só vale
    para quem está ativo e com cargo; ninguém aplica na própria compra (outro caixa ou o supervisor
    lança). O servidor calcula em centavos sobre os itens e grava o percentual aplicado, o funcionário,
    quem lançou e a hora.
25. **Vale o maior:** um desconto por conta. Se a conta já tem desconto maior ou igual, fica o atual; se
    menor, o de funcionário entra no lugar e o motivo registra qual venceu (ex.: promoção de 10% perde
    para os 15%: R$ 40,00 fica R$ 34,00). A comparação é pela conta inteira (hipótese do RC-13).
26. **Percentual:** só dono e administrador mudam (Ajustes do caixa), com histórico; mudar não muda pedido
    antigo.
27. **Conta do funcionário:** forma de pagamento "Conta do funcionário"; o funcionário confirma com
    usuário e senha; o pedido fica pago para a loja e o valor vai para o saldo dele. Ninguém lança na
    própria conta.
28. **Quitar:** Caixa → Conta do funcionário: o caixa digita o usuário, vê o nome e quanto ele deve (os
    itens de cada compra são do funcionário, do gestor e do financeiro; a consulta fica na auditoria) e
    recebe (dinheiro com troco, Pix, débito, crédito), inteiro ou em partes, nunca mais do que deve; o
    dinheiro entra na gaveta. Ninguém quita a própria conta.
29. **Extrato e relatório:** cada pessoa vê a própria conta em Minha conta (compras com itens e desconto,
    pagamentos, quanto deve). Gestão → Consumo dos funcionários (e no aplicativo Financeiro): por mês,
    compras com desconto de funcionário, consumo, desconto, o que foi para a conta, o que foi quitado e o
    saldo de hoje. Ação nova `funcionarios.consumo`: dono, administrador, gerente geral e financeiro.

### Fica para depois (parte 4)
Delivery próprio com os 15% sobre produtos + frete (o delivery ainda não existe); aviso ao gerente
acima de um valor de saldo; o saldo de quem é desligado aparecer para o financeiro; desconto em folha
(só depois do contador); fechamento da conta no fim do mês; estorno de quitação (E18); como o desconto
aparece na nota fiscal (E20); dono e administrador no desconto e na conta (hoje recusados: só a senha
não basta para eles); limite de tentativas próprio da identificação (hoje o mesmo do login: 5 erros
bloqueiam 15 minutos); o fechamento da E18 somar as quitações por forma. Regras: o estorno de uma compra
na conta do funcionário não deixa o saldo negativo (estorne a quitação antes); um desconto comum menor
não substitui o de funcionário (vale o maior nas duas direções). Hipóteses a confirmar: vale para o consumo do próprio funcionário, sem
limite por dia, e a comparação "vale o maior" é pela conta inteira.

## Alternativas descartadas
- Fechamento só na E18 (sessão sem fechar na E17): o caixa não poderia abrir no dia seguinte e a
  diferença de fundo (RC-13 §1) não teria com o que comparar.
- Terminal pelo aparelho (como as estações da cozinha): o computador do caixa é usado com login
  pessoal; escolher o terminal pelo nome é mais simples e o índice único já impede dois no mesmo.

## Consequências
O caixa já abre e fecha o turno de verdade, com registro de quem, quando e quanto. A parte 2 liga o
recebimento à sessão aberta (não se recebe sem caixa aberto) e soma o dinheiro recebido ao esperado.

## Critério de aceite e evidência
`packages/dominio/testes/caixa.teste.ts` (PostgreSQL real): soma por cédula, uma sessão por operador
e por terminal também ao mesmo tempo, toque duplo, lista mudada, motivo da diferença, sangria e
suprimento autorizados (senha errada, atendente, o próprio operador recusados), sangria maior que a
gaveta, gaveta cheia sem revelar o valor, fechamento às cegas, nada apagado, ajustes só do gerente.
`apps/gestao/testes-tela/caixa.spec.ts`: abrir, sangria e fechar pela tela; ajustes do gerente.

## Adendo (31/12/2026): sangria e suprimento sem resposta, os 409 com código e o turno da tela
Decisão 12 da noite de 30/12 (registro autorizado pelo responsável em 31/12) e decisões do coordenador na revisão do PR 784
(B1, L1, L2 e L3), todas pela mesma regra: a aba antiga não mexe no caixa errado. Vale junto com o que os PRs 732 (a pendência
guardada na aba, a mesma chave ao reabrir) e 754 (outra aba do mesmo navegador não apaga a pendência de outro operador) fizeram.
- Os 409 do movimento com código em `dados.codigo` (`caixa-comum.ts`):
  - `ja_lancado`: a chave já lançou o movimento para este operador, neste turno, com outro valor, motivo ou envelope. A tela diz
    "o anterior já entrou", leva a fechar e conferir a lista e apaga a pendência; a chave fica.
  - `ja_lancado_outro_turno` (B1): a chave lançou num turno passado deste operador, e nada entrou no de agora. A tela apaga a
    pendência, troca a chave e diz "A tentativa anterior entrou no turno passado. Confira o valor e lance de novo, se precisar."
    Antes, a mesma chave voltava a cada toque e o operador ficava preso.
  - `envelope_repetido` (L1, sangria e fechamento): recusa clara, nada entrou. A tela diz "Este envelope já foi usado. Confira a
    lista de sangrias; se for outra, use outro envelope." (L-c, parte 2) e, se a chave foi enviada uma vez só, apaga a pendência.
  - `turno_outro` (L2 e L3): veja abaixo.
  - Os outros 409 (sem código) e o 401 não apagam a pendência; outra recusa clara (4xx), só se a chave foi enviada uma vez só. É a
    mesma ideia das contas a pagar (`ja_gravado`).
- O turno da tela (L2 e L3): a tela do caixa manda o número do turno (a sessão do caixa que ela mostrava) na sangria, no
  suprimento, no fechar o caixa, no receber, no gerar Pix (também o "gerar outro"), no estorno, no marcar Pago da conta zerada,
  na quitação da conta do funcionário e no Pago do dinheiro do motoboy (estes dois na parte 2, L-a; no Pago do motoboy, como no
  receber, na quitação e no fechar, o turno é conferido depois da repetição: o mesmo toque cuja resposta se perdeu devolve o que
  já entrou, mesmo depois de o turno trocar; revisão do PR 795, L2). As telas só leem o caixa para quem tem `caixa.operar` (o
  gerente em Motoboys não grava recusa na auditoria; L1). O servidor recusa com `turno_outro` quando o
  número não é o do turno aberto de quem está logado agora: outra pessoa entrou em outra aba do mesmo navegador (o pedido sai com
  o login dela) ou o turno mudou. Isso fecha a brecha entre a conferência da tela e o envio, e impede fechar o caixa de B com a
  contagem de A. Com `turno_outro`, a aba fica bloqueada até a página ser atualizada (aviso "O caixa mudou desde que esta tela
  abriu..."). O fechar confere o turno depois da repetição: o toque duplo do fechamento que já entrou devolve o mesmo. Com outro
  turno, o fechar também não pergunta ao banco pelos Pix. Pela API o turno é obrigatório (decisão do coordenador, 31/12): a
  aba antiga, com o JavaScript de antes em cache, não o manda e recebe o mesmo `turno_outro` (sem caixa aberto, a recusa de
  sempre, "Abra o caixa antes."). A permissão e os dados são conferidos antes. Dentro do servidor (testes de domínio, semente,
  treino) as funções aceitam sem ele (`exigirTurno` só nas rotas).
- Antes de cada lançamento a tela relê a situação: outro operador bloqueia a aba ("Outra pessoa entrou neste navegador..."); o
  mesmo operador com outro turno não envia nada e pede para tocar de novo, já no turno de agora.
- "Abrir o caixa" (parte 2, L-b): ainda não há turno, então a tela manda o operador que viu ao abrir a página. O servidor recusa
  com `operador_outro` (409) quando quem está logado é outro (ou, pela API, quando o operador não vem: a aba com o JavaScript de
  antes). A tela bloqueia como aba antiga ("Outra pessoa entrou neste navegador desde que esta tela abriu. Atualize a página para
  continuar."). Nada abre no nome de outra pessoa.
- Ficam FORA do turno da tela, de propósito: o desconto, a cortesia e o convênio, o dividir a conta e o cancelar Pix (não mexem
  no dinheiro da gaveta); o estorno da quitação do funcionário (o servidor só estorna no mesmo caixa em que a quitação foi lançada, então
  a aba antiga não mexe no caixa de outra pessoa) e o registro de falta do motoboy (não mexe na gaveta); pedir autorização ao
  gerente (o pedido não lança nada: quem lança é a sangria, o suprimento ou o estorno que usam a autorização, e esses conferem o
  turno); desbloquear o caixa (só confere a senha de quem está logado); simular Pix (só na homologação e nos testes, com o
  provedor de simulação); fechar a prestação do motoboy (fecha o turno do motoboy, não mexe na gaveta: o dinheiro dele entra
  pelo Pago de cada pedido, que confere o turno); e as ações do gerente (fechamentos, conferência, cofre, contagem surpresa,
  ajustes, terminais), que não são do turno de um operador.
- Evidência: `packages/dominio/testes/caixa.teste.ts` (os códigos, o turno no movimento e no fechar, o L2),
  `packages/dominio/testes/caixa-conta.teste.ts` (receber, estorno e conta zerada com o turno de outro caixa),
  `apps/gestao/testes/pix-api.teste.ts` (as rotas sem o turno ou o operador: Pix, receber, fechar, estorno, conta zerada,
  quitação do funcionário, Pago do motoboy e abrir o caixa), `apps-caixa-12a.spec.ts` e `entregas-na-entrega.spec.ts` (a aba
  com o JavaScript antigo na quitação e no Pago do motoboy) e
  `apps/gestao/testes-tela/caixa-resposta-perdida.spec.ts` (B1 com o 2º toque e o F5, L1, L2 no fechar e no Receber, a brecha do
  L3, a aba antiga e o L-b no "Abrir o caixa").
