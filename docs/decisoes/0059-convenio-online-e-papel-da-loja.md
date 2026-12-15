# 0059: convênio no pedido online, papel restrito da loja e gatilhos do pagamento online (E27 parte 3)

- Data: 15/12/2026
- Status: proposta. Está na branch `feat/e27-pagamento-parte3` (migração 0077). As hipóteses H1 a H12 aguardam o "ok".
- Assunto da sessão: E27, pagamento online parte 3, a última da E27 (RC-08; RC-01; RC-09; continua as decisões 0047, 0051,
  0053, 0057 e 0058)

## Contexto
Fatos:
- A parte 1 (decisão 0057) e a parte 2 (decisão 0058) já estão na main: o Pix e o cartão pela porta do provedor, a reserva
  no "Pagar", a liberação só pela confirmação autenticada, a devolução automática e o cancelamento pela gerência.
- A H8 da 0057 deixou o desconto de convênio **desligado** no pedido online, até existirem o limite e a fatura da empresa.
- O convênio (decisão 0047) tem tudo no acordo de cada empresa: desconto, categorias, dias e horário, canais, limite (dia ou
  mês, valor ou quantidade, por pessoa) e quem paga (a pessoa, ou a empresa na fatura do mês). No caixa, a parte da
  empresa é um Pago "fatura da empresa" (`pedido_pagamento`, forma `fatura_empresa`), e a fatura mensal soma esses Pagos
  menos os estornos.
- Pela loja, o vínculo da conta com o convênio nasce **pendente** e só vale depois de a gestão aprovar com o código que a
  pessoa informa (decisão 0053).
- Pendências registradas para esta parte:
  - a loja pública usava o papel `erp_app` (o mesmo da gestão): um papel restrito (0051);
  - um gatilho que só deixa a rodada de um pedido online ir para a cozinha com o pagamento pago (0057);
  - um teto geral do que os pedidos online juntos reservam (0057);
  - um UPDATE direto conseguia marcar uma devolução como confirmada com qualquer identificador (0058, ajuste 5).
- Números livres conferidos na main: a migração **0077** e esta decisão **0059**.

## Decisão
### 1. O convênio no pedido online
1. **Vale o acordo da empresa, como no caixa.** A revisão e o "Pagar" usam a mesma regra do caixa (`foraDaRegra` com o
   canal delivery): vigência, dia, horário, canal, categorias. Só com o vínculo **aprovado** (0053). Continua "não acumula,
   vale o maior" entre funcionário e convênio (0053, item 8).
2. **O limite é conferido sob trava no "Pagar".** Antes de recalcular, o "Pagar" pega as travas dos convênios aprovados da
   conta: a do convênio (compartilhada, como no caixa) e a da **pessoa** (exclusiva, a mesma chave `convenio_pessoa:<id>`
   do caixa). Dentro dela lê o que a pessoa já usou no dia ou no mês (`usadoNoPeriodo`, que agora conta o caixa e a loja
   juntos). Dois "Pagar" da mesma pessoa, ou um "Pagar" e o caixa, nunca passam juntos do limite. Passou do limite: o
   convênio não vale nesta compra (a pessoa paga o preço normal, como no caixa) e a revisão avisa por quê.
3. **O pedido guarda o convênio** como o caixa guarda: um `pedido_desconto` do tipo convênio, com a versão do acordo, a
   pessoa, os itens dela e o valor que conta no limite; e o convênio, a pessoa e a parte da empresa em `loja_pedido`.
4. **A parte da empresa** (quando a empresa paga) são os itens do convênio com o desconto, como no caixa (H4 da 0047).
   - Ela entra na fatura do mês **já no "Pagar"**, como um Pago "fatura da empresa" sem caixa, ligado ao pedido online
     (`pedido_pagamento.loja_pedido_id`), e **não é cobrada no provedor**.
   - O cliente paga online só o resto (o total menos a parte da empresa). A tela mostra os dois números, e o "Pagar"
     confere também o que o cliente viu que vai pagar (`aPagarVistoCentavos`): diferente, recusa sem cobrar.
   - O banco só aceita esse Pago no "Pagar" (antes de ir para a cozinha), no próprio pedido online, com o convênio, a pessoa
     e o valor gravados nele. Um só por pedido.
5. **Resto zero (a empresa paga tudo).** Não há dinheiro online, então não há provedor nem "confirmação autenticada" a
   esperar. O pedido é confirmado **no próprio "Pagar"**, numa transação só, depois de conferir de novo, sob as travas:
   a conta logada, o vínculo aprovado, a regra e o limite do convênio, a loja aberta, o preço e a reserva do estoque. Na
   mesma transação: a reserva vira consumo (**uma baixa**, RC-01), os tickets e a outbox (o envio da rodada de sempre), a
   fatura da empresa do valor inteiro e a conta quitada (que pede a nota fiscal, como o Pago de sempre). O link mostra
   "Pedido confirmado. A empresa do seu convênio paga na fatura do mês". A regra "pedido pago online só vai para a cozinha
   com a confirmação do provedor" continua valendo para todo pedido em que entra dinheiro online; aqui o que autoriza é o
   vínculo aprovado pela gestão, como a identificação no caixa (H2).
6. **Desfeito por movimento compensatório.** Se o pedido não for feito, a parte da empresa sai da fatura por um **estorno**
   do Pago "fatura da empresa" (nada se apaga; o estorno entra no mês em que acontece, H8 da 0047), e o limite volta (o
   pedido cancelado não conta):
   - o provedor não gerou a cobrança (falhou);
   - venceu sem pagar;
   - o cartão ficou incerto (o pedido não é feito; se depois for cobrado, só o dinheiro do cartão volta: a fatura já saiu);
   - pagou e não dá para fazer (fica a devolver);
   - a gerência cancelou o pedido pago (parte 2), inclusive o de resto zero (aí não há o que devolver ao cliente: só a
     fatura sai, e a gaveta "Cancelar pedido online" diz "Cancelar e tirar da fatura").
   O banco só aceita esse estorno sem caixa com o pedido online cancelado, pelo autor técnico da loja ou por quem cancelou.
7. **O convênio do canal delivery vale para a entrega e para a retirada** do pedido online (a loja online é o canal
   delivery, H2 da 0057; H3 abaixo).

### 2. O papel restrito da loja pública (`erp_loja`)
1. A loja online e a comanda pela mesa (QR) passam a usar o papel **`erp_loja`** no lugar de `erp_app`.
2. **Só o que elas usam**, tabela por tabela (`TABELAS_DA_LOJA` e `FUNCOES_DA_LOJA` em `packages/banco/src/papeis-regras.ts`):
   - **ler**: o cardápio, a disponibilidade, os horários, as regras da loja e do convênio, a estimativa;
   - **inserir** (histórico): o pedido online, a conta do cliente, a baixa, os tickets;
   - **mudar**: só onde a loja muda ou trava a linha (o pedido, a rodada, os itens, o saldo, a cobrança online, os
     contadores);
   - **só inserir, sem ler**: a auditoria (a tentativa de ligar o funcionário pela loja, decisão 0053), os avisos e
     alertas internos, a outbox e os históricos que a loja só acrescenta;
   - **apagar**: só os contadores de limite e a exclusão a pedido da conta (LGPD, decisão 0053), como o `erp_app`;
   - **colunas**: do usuário, só id, nome, login, ativo e a senha cifrada (para ligar o funcionário, 0053), nunca o segundo
     fator; do aviso, só o que o "chamar o atendente" da mesa confere; da devolução e da nota, só as colunas que os
     gatilhos das tabelas da loja leem (o PostgreSQL confere a permissão de toda tabela da consulta do gatilho quando o
     plano é o genérico, mesmo que a condição já seja falsa: a suíte inteira achou isso; os testes da loja agora rodam no
     plano genérico, para uma tabela faltando aparecer no primeiro teste).
   - Nada do caixa, do financeiro, das sessões da gestão, das notas, das faturas, das devoluções; a auditoria, só
     registrar (nunca ler). Sem TRUNCATE, sem DDL.
   - Funções: só `fim_do_aviso`, `hoje_na_loja`, `situacao_de_venda` e `turno_em`. Nenhuma SECURITY DEFINER (a
     confirmação da devolução, não).
3. **Por que a loja ainda escreve no estoque e na produção:** a confirmação do cartão é feita pela própria loja logo depois
   de cobrar (decisão 0058) e o "Simular pagamento" da homologação também; e o resto zero do convênio vai para a cozinha
   no "Pagar". Por isso ela insere a baixa, os tickets e a outbox, e muda o saldo. A devolução que nasce junto com o "a
   devolver" passou a rodar com as permissões do dono (`loja_pagamento_cria_estorno` virou SECURITY DEFINER): a loja não
   grava nas tabelas da devolução.
4. **A senha** segue o caminho do `ERP_SENHA_SITE`:
   - no servidor: `ERP_SENHA_LOJA` em `segredos/erp.env` (o `preparar-servidor.sh` gera; o `atualizar.sh` gera num servidor
     antigo); o `papeis.ts` cria o papel com ela, aplica as permissões, o limite de 20 conexões, consulta de até 15 s,
     transação parada de até 30 s e o erro curto no registro (a loja grava dado pessoal);
   - no treino: `ERP_TREINO_SENHA_LOJA` (o `treino.sh` gera, também num treino.env antigo);
   - no desenvolvimento e nos testes: sorteada uma vez em `.env.site` (fora do Git), ou `ERP_SENHA_LOJA`; o `pnpm dev`, o
     `pnpm treino`, os testes de tela e os do treino ligam o login e aplicam as permissões no banco (que é recriado);
   - o ensaio da homologação sorteia uma de mentira.
5. **Os testes da loja rodam no papel dela**: os testes da API da loja e da mesa (`apps/loja/testes`) e os do convênio
   online (`loja-convenio.teste.ts`) usam uma conexão `erp_loja` com as mesmas permissões da implantação; os testes de tela
   sobem a loja com o `erp_loja`. Assim, uma tabela nova que a loja precise e falte na lista quebra o teste, não a
   homologação.

### 3. Os gatilhos do pagamento online (migração 0077)
1. **(a) A rodada do pedido online só vai para a cozinha com o pagamento** (`loja_rodada_so_com_pagamento`): gatilho de
   restrição **adiado** (`DEFERRABLE INITIALLY DEFERRED`), conferido no fim da transação. A rodada de um pedido online só
   fica "enviada" com a cobrança online **paga**; sem cobrança online (resto zero), só com a fatura da empresa do valor
   inteiro lançada e não estornada. A confirmação envia e depois marca o pago na mesma transação; se o envio for desfeito
   pelo ponto de retorno, a conferência some junto.
2. **(b) A devolução só fica confirmada pela função do sistema** (`loja_estorno_confirmar`, SECURITY DEFINER, do dono):
   - o worker, a rota do aviso e o "Tentar de novo" chamam a função com a resposta do provedor (o identificador da
     devolução, o valor e a rodada pedida); ela grava o passo "devolvido", marca a devolução e o pagamento;
   - a função recusa a origem que não é do provedor, o valor diferente do pago e a rodada que não foi pedida;
   - o banco recusa marcar a devolução como confirmada, ou gravar o passo "devolvido", fora dela (um UPDATE direto, até do
     papel do aplicativo);
   - o pagamento só fica "estornado" com a devolução confirmada ou o "resolvido à mão" (já era assim, 0058), e o passo
     "resolvido à mão" agora só pode ser de uma pessoa da equipe ativa (nunca do autor técnico da loja).

### 4. O teto geral do que os pedidos online reservam
- Na Loja online (Configurações), "Parte do estoque livre que todos os pedidos online juntos podem reservar (%)", **80%**
  por padrão (H6).
- Somados, os pedidos online esperando o pagamento nunca reservam mais do que essa parte do livre de cada item (o livre
  contado como se nenhum pedido online estivesse reservando, menos a margem do delivery). O resto fica para o balcão e as
  mesas.
- Conferido no "Pagar", sob a trava dos itens do estoque (a mesma da reserva): dois "Pagar" ao mesmo tempo nunca passam do
  teto. Vale junto com o teto por pedido (50%, 0057).

## Hipóteses para o "ok" do responsável
- **H1.** A parte da empresa entra na fatura **no "Pagar"** (e não na confirmação), para o limite e a fatura andarem
  juntos; se o pedido não for feito, sai por estorno no mesmo instante.
- **H2.** Resto zero: o pedido é confirmado no "Pagar", sem provedor, com o vínculo aprovado pela gestão, a conta logada e o
  limite conferidos na mesma transação. Ele vai para a cozinha na hora (não espera ninguém da equipe).
- **H3.** O convênio com o canal delivery vale também para a retirada pela loja online.
- **H4.** Vale o maior desconto entre funcionário e convênio (0053), mesmo quando o convênio é pago pela empresa e o desconto
  de funcionário é um pouco maior.
- **H5.** Passou do limite do convênio: o pedido online fica com o preço normal (como no caixa); a revisão avisa.
- **H6.** Teto geral de 80% do livre para todos os pedidos online juntos, configurável na Loja online.
- **H7.** A loja pública usa o papel `erp_loja` também no treino e no desenvolvimento.
- **H8.** A loja continua confirmando o cartão logo depois de cobrar (0058); por isso o `erp_loja` insere a baixa, os
  tickets e a outbox e muda o saldo.
- **H9.** Limites do `erp_loja`: 20 conexões, consulta de até 15 s, transação parada de até 30 s.
- **H10.** O estorno da fatura pela falha, vencimento ou incerteza fica com o autor técnico "Loja online (sistema)"; pelo
  cancelamento da gerência, com quem cancelou e o motivo dele.
- **H11.** O "resolvido à mão" da devolução só por uma pessoa da equipe ativa (não mais por qualquer usuário).
- **H12.** No link do pedido de resto zero, a situação "Pedido confirmado" com a frase da fatura; cancelado pela gerência,
  "Pedido cancelado" (nada foi cobrado do cliente).

## Alternativas descartadas
- **Lançar a fatura só na confirmação:** o limite seria conferido no "Pagar" e a fatura gravada depois, em outra
  transação; dois caminhos para a mesma regra. Lançar no "Pagar" e estornar quando não dá certo usa o caminho de sempre.
- **Uma cobrança online de zero reais no resto zero:** o provedor não cobra zero, e um "pago" sem dinheiro confundiria a
  devolução e a conciliação. O pedido sem cobrança é confirmado pelo próprio "Pagar".
- **Esperar alguém da equipe confirmar o resto zero:** atrasaria o almoço de quem tem convênio sem ganhar segurança (o
  vínculo já foi aprovado pela gestão com o código da pessoa).
- **Funções SECURITY DEFINER para tudo que a loja faz:** reescreveria o pedido, a reserva e a baixa em SQL, longe das regras
  testadas do domínio. As permissões por tabela, com teste, fecham o resto do banco.
- **Dar à loja a mesma lista do `erp_app`:** era o que havia; a loja pública lia a auditoria, o financeiro e as sessões.
- **Confiar só no código para a devolução confirmada:** um UPDATE direto passava (a pendência da 0058).

## Consequências
- O convênio funciona no delivery do mesmo jeito do caixa (desconto, limite, fatura), com o limite somado entre os dois.
- A loja pública não alcança o resto do banco: um invasor da loja não lê a auditoria, o financeiro, o caixa, as sessões da
  gestão, as notas nem as devoluções, e não apaga histórico.
- Toda tabela nova que a loja passar a usar precisa entrar na lista do `erp_loja` (o teste da loja quebra antes).
- **Riscos que ficam:**
  - quem controla o processo da loja ainda pode inserir pedidos, baixas e tickets (é o trabalho dela), e o resto zero do
    convênio vai para a cozinha sem dinheiro online (o limite do convênio é o teto);
  - a função que confirma a devolução continua chamável pelo aplicativo e pelo worker (são eles que falam com o provedor):
    o banco garante o caminho e os valores, não a assinatura do provedor, que é conferida no código.
- Pendências:
  - o recebido e o devolvido online no financeiro (conciliação com o extrato do provedor; vale também para a parte da
    empresa dos pedidos online, que entra na fatura do convênio, mas não passa pelo fechamento de caixa nenhum) e a fatura
    da empresa na nota fiscal (com o contador);
  - o adaptador real do cartão e do Pix (o responsável escolhe o provedor);
  - o acompanhamento completo e a entrega (E28 e E29), com o "Entregue" que fecha o pedido online pago.

## Critério de aceite e evidência
- `packages/dominio/testes/loja-convenio.teste.ts` (PostgreSQL real; o "Pagar" no papel `erp_loja`, em duas conexões):
  - pendente não dá desconto; aprovado, a empresa paga a parte do convênio na fatura e o cliente paga só o resto; o total e
    o "a pagar" vistos são conferidos; o mesmo desconto de convênio do caixa fica gravado; o Pix do resto mais a fatura
    quitam a conta com **uma baixa** e um ticket;
  - resto zero confirmado no "Pagar" sem chamar o provedor: uma baixa, um ticket, a fatura do valor inteiro; o mesmo
    carrinho de novo não faz outro pedido;
  - a baixa da loja usa o guardado e cruza as linhas do estoque: os avisos nascem;
  - a pessoa paga: só o desconto; o convênio sem o delivery não vale;
  - **limite disputado**: quatro "Pagar" da mesma pessoa ao mesmo tempo com limite de 1 compra por dia, só um leva o
    convênio; limite em valor por mês, só uma das duas compras leva; o pedido vencido devolve o limite;
  - **fatura desfeita** quando o provedor não gera o Pix, quando vence, quando a loja pausa antes de o banco confirmar
    (pagou e não dá para fazer), quando o cartão fica incerto (e depois é cobrado) e quando a gerência cancela (com
    cobrança online e de resto zero, com o material voltando ao estoque);
  - **teto geral**: 60% de 10 porções, o segundo pedido não passa de 6 no total; cinco "Pagar" ao mesmo tempo, só um
    reserva;
  - **gatilhos**: o UPDATE direto da rodada do pedido online sem pagamento é recusado no fim da transação (como o papel do
    aplicativo, o da loja e o dono); a fatura online fora do "Pagar", de outro valor ou depois da cozinha é recusada; o
    estorno da fatura com o pedido vivo é recusado; a devolução marcada por UPDATE direto, o passo "devolvido" falso e o
    "resolvido à mão" do autor técnico são recusados; a função recusa a origem, o valor e a rodada errados; o worker (como
    o papel do aplicativo) confirma uma vez.
- `packages/dominio/testes/loja-papel.teste.ts`: as listas só têm tabelas e funções que existem; a loja não lê a auditoria,
  as sessões, o financeiro, o caixa, a fatura, as notas nem o segundo fator; não apaga, não trunca, não muda preço, regra,
  usuário nem pagamento; não executa função SECURITY DEFINER; executa só as quatro da lista.
- `apps/loja/testes/*.teste.ts`: a API da loja online, da conta e da mesa (agora com o "chamar o atendente" e o "encerrei")
  rodando no papel `erp_loja`.
- `apps/gestao/testes-tela/loja-pagamento.spec.ts`: o teto geral na Loja online; o cliente com convênio pago pela empresa vê
  a parte da empresa, confirma sem pagar e o pedido vai para a cozinha uma vez, sem cobrança online. Os testes de tela da
  loja sobem a loja no papel `erp_loja`.
- `infra/homologacao/ensaio-local.sh`: o `erp_loja` lê o cardápio, não lê as tabelas internas nem o segundo fator, não
  apaga, não trunca, não muda preço; executa só as suas quatro funções e nenhuma SECURITY DEFINER; a loja responde o
  cardápio pelo papel dela.
