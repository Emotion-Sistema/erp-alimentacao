# 0059: convênio no pedido online, papel restrito da loja e gatilhos do pagamento online (E27 parte 3)

- Data: 15/12/2026
- Status: proposta. Está na branch `feat/e27-pagamento-parte3` (PR 311, migração 0077). Hipóteses H1 a H14 aprovadas
  pelo responsável ("ok", 15/12/2026, na página de andamento); a H15 (da segunda revisão) foi **revista pelo responsável
  em 15/12/2026: todos os funcionários** (decisão 0061) e, no mesmo dia, **trocada pela chave do cadastro** (decisão 0062:
  a gerência escolhe quem tem). O revisor bloqueou a primeira e a segunda versões (veja "Revisão
  (15/12/2026)" e "Segunda revisão (15/12/2026)"). **A condição antes do "Publique tudo" (o código de uso único no lugar
  da senha) está na decisão 0061** (migração 0079).
  A terceira revisão provou a fatura com o preço do item inflado; a correção está na **decisão 0060** (migração 0078).
  16/12/2026: a loja cancelava pedido do convênio já enviado e zerava o uso do mês. A correção (migração 0083, PR 335) e a
  da 0080 (decisão 0062) são, **juntas, condição antes do "Publique tudo" da loja online** (veja "A loja não cancela pedido
  enviado").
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
8. **Só a compra da própria pessoa (H13, revisão).** No caixa o atendente marca os itens da pessoa; pela loja ninguém
   marca. Por isso o acordo ganhou o campo **"Unidades com convênio por pedido da loja online"** (padrão 1, de 1 a 20,
   na aba "Caixa e pagamento" de Convênios). O convênio vale só para essa quantidade de unidades dos itens que valem, as de
   **maior preço** primeiro (no empate, a linha que vem antes no carrinho). O resto do carrinho vai com o preço normal e é
   pago online. Com 10 pratos e 1 unidade, a empresa paga 1 prato (com o desconto) e o cliente paga os outros 9.
9. **A empresa só paga pela loja com limite (H14, revisão).** Se o acordo diz "a empresa paga" e não tem limite (compras ou
   valor por dia ou mês), o pedido online não usa o convênio (no caixa continua valendo). A revisão avisa o cliente ("o
   acordo da empresa não tem limite") e a tela de Convênios explica o porquê ao marcar o delivery. O banco também recusa a
   fatura online de acordo sem limite.
10. **A trava do mês da fatura (revisão).** O lançamento e o estorno da fatura online pegam a mesma trava do caixa e do
    fechamento (`travarMesDoConvenio`): o fechamento do mês e o "Pagar" nunca se cruzam. O lançamento e o estorno sempre
    entram no mês de agora, que nunca está fechado (a fatura só fecha depois do último dia); o estorno de um pedido de mês
    já fechado vira crédito no mês de agora, como no caixa (H8 da 0047). Se o mês de agora estivesse fechado, recusa como
    no caixa.
11. **Total zero (revisão).** Se o desconto cobre o pedido inteiro, a revisão mostra "O desconto cobre o pedido inteiro, e
    um pedido online precisa de algum valor" e o "Pagar" recusa com a mesma frase (antes, dava erro interno).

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
   - **colunas**: do usuário, só id, nome e ativo (nem o login, nem o resumo da senha, nem o segundo fator); do convênio, só a
     unidade (nunca o sal); da fatura do convênio, só o convênio e o mês (o lançamento confere se o mês está fechado); do
     aviso, só o que o "chamar o atendente" da mesa confere; da devolução e da nota, só as colunas que os
     gatilhos das tabelas da loja leem (o PostgreSQL confere a permissão de toda tabela da consulta do gatilho quando o
     plano é o genérico, mesmo que a condição já seja falsa: a suíte inteira achou isso; os testes da loja agora rodam no
     plano genérico, para uma tabela faltando aparecer no primeiro teste).
   - Nada do caixa, do financeiro, das sessões da gestão, das notas, das devoluções, da lista de pessoas do convênio; das
     faturas, só o mês (acima); a auditoria, só registrar (nunca ler). Sem TRUNCATE, sem DDL.
   - Funções: `fim_do_aviso`, `hoje_na_loja`, `situacao_de_venda` e `turno_em`, e seis **funções estreitas** (SECURITY
     DEFINER, `search_path` fixo `pg_catalog, public, pg_temp`), que devolvem só o necessário (revisões):
     - `loja_autor_tecnico()`: o id e o nome do autor técnico da loja (a loja não lê o login da equipe);
     - `loja_funcionario_para_ligar(login)`: o resumo da senha de **um** login, e só de quem podia ligar o desconto pela
       loja (H15 de antes). **Apagada pela migração 0079 (decisão 0061):** no lugar dela, o código de uso único gerado na
       gestão (`loja_codigo_tentar` e `loja_codigo_usar`); a loja não recebe mais nenhum dado de senha;
     - `loja_fatura_online_confere(...)`: sim ou não para a fatura da empresa lançada pela loja (seção 3, item 3);
     - `loja_convenio_para_conferir(convenio, tipo)`: o sal e os parâmetros do resumo, só de convênio que vale no delivery
       por aquele documento (o sal sozinho não revela ninguém);
     - `loja_convenio_pessoa_do_resumo(convenio, tipo, parametros, resumo)`: o id da pessoa ativa com aquele resumo, ou nada;
     - `loja_convenio_pessoa_ativa(convenio, pessoa)`: sim ou não.
     A confirmação da devolução, nunca.
   - A loja só encerra pedido da loja online (revisão): o banco recusa o fim de um pedido do salão, do balcão ou da mesa
     gravado pelo papel da loja ou com o autor técnico dela.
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
   fica "enviada" com a cobrança online **paga e o Pago online gravado** (o do provedor, do valor pago, sem estorno); sem
   cobrança online (resto zero), só com a fatura da empresa do valor inteiro lançada e não estornada. E, nos dois casos,
   com a **baixa da rodada** (todo item com o consumo gravado e o movimento de estoque quando a ficha baixa algo; revisão).
   A confirmação envia e depois marca o pago na mesma transação; se o envio for desfeito pelo ponto de retorno, a
   conferência some junto. **Até onde vai:** protege contra erro de código (um caminho novo que envie sem passar pela
   confirmação), não contra o papel da loja comprometido: quem controla a loja pode gravar o "pago", o Pago online e a baixa
   do jeito que a confirmação grava, porque a loja confirma o cartão logo depois de cobrar (0058). A proteção contra o
   papel comprometido é o resto: a assinatura do provedor conferida no código e a conciliação com o extrato (pendência).
2. **(b) A devolução só fica confirmada pela função do sistema** (`loja_estorno_confirmar`, SECURITY DEFINER, do dono):
   - o worker, a rota do aviso e o "Tentar de novo" chamam a função com a resposta do provedor (o identificador da
     devolução, o valor e a rodada pedida); ela grava o passo "devolvido", marca a devolução e o pagamento;
   - a função recusa a origem que não é do provedor, o valor diferente do pago e a rodada que não foi pedida;
   - o identificador tem de ser **o que o provedor deu quando a devolução foi pedida naquela rodada** (gravado no passo "em
     processamento"); sem identificador gravado (o provedor devolveu na hora), só a resposta direta ao pedido confirma (o
     worker ou o "Tentar de novo", com a devolução ocupada por eles naquele momento). O aviso que chega antes do pedido fica
     no histórico como "desconhecida" e o worker confirma pela mesma chave (revisão);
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
H1 a H14: **aprovadas pelo responsável em 15/12/2026** ("ok" na página de andamento). H15 (segunda revisão, mesma data):
**revista pelo responsável em 15/12/2026: todos os funcionários** (decisão 0061, item 7).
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
- **H13 (revisão).** Pela loja online, o convênio cobre só "a compra da própria pessoa": um campo novo no acordo,
  "Unidades com convênio por pedido da loja online", padrão 1, ajustável em Convênios. Valem as unidades de maior preço
  (empate: a que vem antes no carrinho); o resto vai com o preço normal e é pago online.
- **H14 (revisão).** "A empresa paga" pela loja online só com limite no acordo (compras ou valor por dia ou mês). Sem
  limite, o pedido online não usa o convênio e a tela de Convênios explica por quê.
- **H15 (segunda revisão) — REVISTA em 15/12/2026 pelo responsável: todos os funcionários.** Era: o desconto de
  funcionário pela loja (ligar e usar) só para atendente, caixa, supervisor, cozinheira, auxiliar de cozinha e motoboy.
  Agora, com o código de uso único (decisão 0061), a loja não recebe nenhum dado de senha e o motivo da restrição deixou
  de existir: todo cargo ativo liga e usa (fora só o autor técnico da loja e quem não tem cargo ativo). No caixa nada
  mudou (ele não usava esta lista; veja a 0061, item 7).
  **Substituída pela decisão 0062 (responsável, 15/12/2026; migração 0080):** não há mais lista por cargo. Quem tem o
  desconto (pela loja e no caixa) é quem está com a chave "Desconto de funcionário" em "sim" no cadastro, escolhida pelos
  sócios e pelo administrador; o contador externo começa com "não". A loja confere pela função estreita
  `loja_funcionario_da_conta`, e o banco recusa gravar o pedido online com o desconto de quem está com "não".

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
    convênio vai para a cozinha sem dinheiro online;
  - **a fatura da empresa conferida no banco (segunda revisão):** o banco confere que o valor da fatura sai dos itens reais
    do pedido (o preço gravado em cada item × a quantidade, no máximo as unidades por pedido online do acordo, com o
    percentual ou o valor fixo do acordo) e que o limite do período cabe (a mesma conta de `usadoNoPeriodo`, sob a trava
    da pessoa). O que o banco NÃO confere: que o preço gravado no item é o preço do cardápio no delivery (o preço é
    calculado pelo aplicativo, com tamanho, adicionais e combo; a loja grava o preço que o cliente viu). Um papel da loja
    comprometido pode gravar um item com preço alto e lançar na fatura, para uma pessoa com o vínculo aprovado, até
    `unidades por pedido online × preço gravado × (100% − desconto)` por pedido, dentro do limite do acordo no período (em
    valor, o limite segura o total; em quantidade, só o número de compras). A conferência da fatura pela empresa no fim do
    mês (o extrato por pessoa e por pedido, com os itens) é onde isso aparece. A 3ª revisão (15/12/2026) provou o caso
    (prato de R$ 25,00 gravado a R$ 50.000,00 lançou R$ 40.000,00 com limite de 1 compra por dia). Aceito na homologação
    (dados fictícios); **condição antes do "Publique tudo"**: teto no banco por unidade (o maior preço possível do produto
    no delivery, com tamanho e adicionais) ou conferência do preço do item contra o cardápio. **Tratado na decisão 0060
    (migração 0078, branch `fix/e27-preco-fatura-convenio`):** o banco recalcula o preço exato de cada item do convênio
    pelo cardápio do delivery (tamanho, adicionais e combo) e recusa a fatura fora dele; no resto zero, todo item do pedido
    e a soma do pedido também. O que fica de fora está nos riscos da 0060;
  - a função que confirma a devolução continua chamável pelo aplicativo e pelo worker (são eles que falam com o provedor):
    o banco garante o caminho, os valores e o identificador da rodada, não a assinatura do provedor, que é conferida no
    código;
  - **o resumo da senha de quem pode ligar o desconto de funcionário:** a senha é Argon2id, e o PostgreSQL não confere
    Argon2id; por isso a loja ainda recebe o resumo de **um** login por vez, e só de quem tem todos os cargos na lista do
    desconto pela loja (atendente, caixa, supervisor, cozinheira, auxiliar de cozinha, motoboy; nunca sócios,
    administrador, gerente, financeiro nem contador). Os logins da casa são previsíveis (o padrão da semente é o cargo,
    como `atendente`), então um papel da loja comprometido consegue pedir, login por login, os resumos dessas pessoas
    (antes, lia os de toda a equipe de uma vez). **Condição antes do "Publique tudo":** trocar a ligação pela senha por um
    código de uso único gerado na gestão (pendência da 0053), para que a loja deixe de receber resumo de senha da equipe.
    **Feito na decisão 0061 (migração 0079):** a função que entregava o resumo foi apagada e a loja liga o funcionário
    só pelo código;
  - **os códigos curtos do convênio** (modo "código ou crachá"): a função `loja_convenio_pessoa_do_resumo` não tem limite
    de tentativas no banco; um papel da loja comprometido pode tentar os códigos um a um (cada tentativa custa o resumo
    lento) e descobrir quais existem. Ela devolve só o id da pessoa (nunca o nome nem o código), e o código curto já era
    fraco por natureza (H6 da 0047: serve para identificar, não como segredo). Pela loja de verdade, as tentativas têm o
    limite por conta e por IP (0053);
  - **a confirmação da devolução sem identificador gravado (segunda revisão, item E):** quando o provedor devolve na hora,
    a função aceita a resposta direta ao pedido, conferida pela devolução estar "ocupada" (`ocupado_ate`) naquele momento;
    o papel do aplicativo pode marcar isso por UPDATE e depois chamar a função com qualquer identificador. Não dá para
    fechar barato: quem confirma (o aplicativo e o worker) é o mesmo que pede, então uma função "pedir" chamável por eles
    teria a mesma força. Fica: o valor é sempre o pago, a rodada tem de ser uma pedida, e o identificador fica gravado no
    histórico para a conciliação com o extrato do provedor;
  - **o sal do convênio** chega à loja (o resumo lento do CPF é scrypt, que o PostgreSQL também não calcula); sem os
    resumos da lista, que não saem do banco, o sal não revela ninguém, e cada tentativa pela função custa o resumo lento;
  - o papel da loja muda itens da comanda da mesa (é o trabalho da mesa pelo QR); o envio para a cozinha, o fim e o Pago
    desses pedidos continuam com a equipe.
- Pendências:
  - o recebido e o devolvido online no financeiro (conciliação com o extrato do provedor; vale também para a parte da
    empresa dos pedidos online, que entra na fatura do convênio, mas não passa pelo fechamento de caixa nenhum) e a fatura
    da empresa na nota fiscal (com o contador);
  - o adaptador real do cartão e do Pix (o responsável escolhe o provedor);
  - o acompanhamento completo e a entrega (E28 e E29), com o "Entregue" que fecha o pedido online pago.

## Revisão (15/12/2026)
O revisor bloqueou a primeira versão (commit a9eebe0, PR 311; o CI estava verde). Corrigido no mesmo branch, cada achado
com teste de projeto contra PostgreSQL real que falhava no a9eebe0 e passa agora:
1. **(alta, dinheiro)** O convênio online pagava o carrinho inteiro e o limite contava por pedido (10 pratos, R$ 200 na
   fatura, uma "compra"). Agora: H13 (só as unidades da pessoa) e H14 (a empresa só paga pela loja com limite). Testes:
   10 pratos com 1 unidade; as unidades de maior preço; sem limite não vale; **caixa e loja disputando o mesmo limite ao
   mesmo tempo**, em duas conexões, três rodadas.
2. **(média)** O papel da loja lançava fatura de qualquer valor para qualquer empresa. O gatilho agora confere a pessoa do
   convênio, o vínculo aprovado da conta, o desconto de convênio da mesma pessoa no pedido (com valor maior ou igual ao da
   fatura e dentro do total) e o acordo com limite. Teste: a prova do revisor, no papel da loja, recusada.
3. **(média)** O gatilho (a) era contornável marcando a cobrança como paga por UPDATE. Agora exige também o Pago online e a
   baixa da rodada; o texto diz até onde vai a proteção. Teste: a prova do revisor, no papel da loja, recusada.
4. **(média, dados pessoais)** O papel da loja lia o resumo da senha da equipe, o sal, os resumos de CPF e os nomes da lista
   do convênio. Agora só pelas quatro funções estreitas; o que fica está em "Riscos que ficam". Teste: as leituras
   recusadas e as funções devolvendo só o necessário.
5. **(baixa)** A loja encerrava pedido que não era dela. Gatilho novo `pedido_fim_da_loja`. Teste: a prova do revisor.
6. **(baixa)** Corrida com o fechamento do mês: a trava `convenio_fatura:<id>` no lançamento e no estorno. Teste: o
   "Pagar" espera quem segura a trava do mês.
7. **(baixa)** Total zero dava erro interno: impedimento na revisão com mensagem clara. Teste.
8. **(baixa)** A confirmação da devolução aceitava qualquer identificador: agora só o gravado no pedido daquela rodada
   (ou a resposta direta). Teste.
9. **(documentação)** O texto dizia "nada das faturas", mas a loja lê o mês da fatura: corrigido, com a conferência em
   `loja-papel.teste.ts` (só o convênio e o mês; o valor, não).
10. **(informativo)** `pg_temp` no fim do `search_path` de todas as SECURITY DEFINER novas (o teste confere).

## Segunda revisão (15/12/2026)
O revisor bloqueou de novo (a6fd7e9): os 10 achados da primeira revisão foram dados como fechados, com uma regressão.
Corrigido, cada item com teste contra PostgreSQL real que falhava no a6fd7e9 e passa agora:
- **A (alta, regressão).** A trava do caixa (`caixa_recebimento_na_sessao`) tinha virado SECURITY DEFINER para conferir a
  fatura; como ela confere todo Pago e todo estorno, o papel da loja passou a gravar Pago em dinheiro no caixa em nome do
  operador e a estornar um Pago real (prova do revisor). Voltou a SECURITY INVOKER, com a recusa explícita do papel da loja
  no caminho do caixa; a conferência da fatura online foi para uma função separada e estreita
  (`loja_fatura_online_confere`, SECURITY DEFINER, sim ou não). Teste: as duas gravações do revisor, no papel da loja,
  recusadas; a trava do caixa sem SECURITY DEFINER.
- **B (média).** A fatura ainda podia ser forjada para quem tem vínculo aprovado (o banco comparava com o valor que a
  própria loja grava). Agora o banco refaz a conta pelos itens reais do pedido e confere o limite do período sob a trava;
  o que ficou de fora está em "Riscos que ficam" (o preço gravado no item). Testes: a fatura forjada de R$ 49.999,99 com o
  vínculo aprovado, recusada; o limite contado no banco (outra compra do dia faz recusar; cancelada, volta a caber); o
  valor diferente dos itens, recusado.
- **C (média).** O teste "a loja não encerra pedido que não é dela" dependia de outro arquivo. Agora cria o próprio pedido;
  o arquivo roda sozinho (antes, sozinho, falhava).
- **D (média).** A loja não lê mais o login da equipe (o autor técnico vem de `loja_autor_tecnico`); o resumo da senha só
  de quem pode ligar o desconto pela loja (H15), com a lista no código (`CARGOS_COM_DESCONTO_PELA_LOJA`) e um teste que
  obriga a função do banco e o código a dizerem o mesmo, cargo por cargo. A condição antes do "Publique tudo" e o risco
  dos códigos curtos estão em "Riscos que ficam".
- **E (baixa).** Não deu para fechar barato; o caso está em "Riscos que ficam".
- Achado no caminho (CI do 05c37cc): ajudantes de teste gravavam autoria com "o primeiro usuário", que num banco novo é o
  autor técnico da loja; agora usam uma pessoa da equipe.
- Achado no caminho (CI do a5dd658, treino): ao ligar, a loja do treino contava as pessoas do banco pelo login (que ela
  não lê mais) e parava. A contagem só decide ao zerar um banco sem a marca; ao ligar, a gestão, a loja e o worker só
  olham a marca (teste: a loja no papel erp_loja liga no banco de treino marcado). Nos testes do treino, a loja agora só
  sobe depois da gestão (banco zerado e senha do erp_loja posta); a linha "has no password assigned" no registro do banco
  é a conferência do `papel-da-loja`, que tenta entrar antes de pôr a senha num banco novo.

## A loja não cancela pedido enviado (16/12/2026, migração 0083)
**Condição antes do "Publique tudo" da loja online: as migrações 0080 e 0083, as duas aplicadas.** Uma só não basta,
porque há dois jeitos de a loja zerar o uso do mês de quem tem convênio:
- **sem a 0080** (decisão 0062, PR 328): a loja gravava em `pedido_desconto` um desconto do tipo 'nenhum' por cima do
  convênio de um pedido já na cozinha. O limite conta só o último desconto do pedido, então o pedido saía da conta e a
  fatura ficava (prova A1 do revisor). A 0080 só deixa a loja gravar o desconto do convênio, no próprio pedido, antes do
  Pago e do envio para a cozinha;
- **sem a 0083**: a loja gravava o fim "cancelado" (abaixo).

Achado do revisor (gravidade média, dinheiro; existe desde a 0077, não é regressão). O gatilho `pedido_fim_da_loja` só
conferia se o pedido era da loja online. O papel da loja (`erp_loja`) conseguia gravar o fim "cancelado" num pedido do
convênio já pago na fatura e já enviado para a cozinha:
- nenhum gatilho de `pedido_fim` desfaz a fatura, então o lançamento continuava;
- o limite da pessoa (conferência da 0078) não conta pedido cancelado, então o uso do mês caía de R$ 20,00 para R$ 0,00.

Repetindo "Pagar" e "cancelar", a empresa era cobrada sem limite. A prova no código desta obra, sem a 0083, deu três
voltas de R$ 20,00 com limite de R$ 30,00 no mês: R$ 60,00 na fatura, uso do mês em R$ 0,00 e os três pedidos feitos
pela cozinha. O limite é o que segura o total (H14), então o furo anulava a H14. O código nunca cancela pedido enviado
(`soltarEEncerrarPedido` em `loja-pagamento.ts`); só o banco deixava.

O que muda (migração 0083, reversível). "Quem grava é a loja" quer dizer o papel `erp_loja`, ou o autor técnico da loja
por qualquer papel (o worker encerra o pedido vencido com ele):
- **Fim "cancelado" pela loja: conferido no fim da transação** (gatilho adiado, `pedido_fim_cancelado_pela_loja`). O
  código grava o fim primeiro e o estorno da fatura depois, porque o banco só aceita esse estorno com o pedido já
  cancelado. A gravação é recusada se alguma rodada do pedido foi enviada para a cozinha, ou se algum Pago do pedido ficou
  sem estorno. Na prática, a fatura da empresa tem de sair na mesma transação; o Pix e o cartão online só existem com a
  rodada enviada.
- **Fim "fechado" pela loja: recusado sempre.** O código da loja nunca fecha pedido: quem fecha é o Pago com o Entregue,
  na gestão. Um "fechado" falso não baixa o uso do mês (não tem o mesmo efeito), mas travaria o estorno da fatura do
  pedido que vence sem pagar. Por isso foi fechado junto.
- **A gerência não muda:** ela é uma pessoa, pelo aplicativo, e continua cancelando o pedido enviado, com a devolução e
  a fatura desfeita.
- Os fluxos da loja que cancelam continuam iguais: o provedor não gerou, venceu, cartão incerto e pagou mas não dá para
  fazer (a devolver).

Testes (`loja-convenio.teste.ts`, PostgreSQL real, no papel `erp_loja`). Os três falhavam sem a 0083:
- pedido do convênio já na cozinha: a loja tenta cancelar (sem estorno, com outra pessoa como autor, com o estorno junto,
  e o autor técnico pelo papel do aplicativo), três voltas de "cancelar" e "Pagar". Tudo recusado. O uso do mês fica em
  R$ 20,00, o próximo "Pagar" fica sem convênio e a fatura não muda. Depois disso a gerência cancela, e a fatura e o limite
  voltam;
- pedido que não foi para a cozinha: sem o estorno, recusado; o caminho de verdade (venceu, no papel da loja) é aceito e
  o limite volta;
- a loja não grava "fechado" (pelo papel dela ou com o autor técnico).

Mutações (cada parte tirada de propósito; algum teste falhou em todas): sem a conferência da rodada enviada; sem a
conferência do Pago sem estorno; a loja reconhecida só pelo autor ou só pelo papel; a conferência na hora em vez de no
fim da transação (aí falham os fluxos de verdade: falhou, venceu, a devolver, incerto); sem a recusa do "fechado".

O que fica: quem entra no banco como superusuário ou dono e troca de papel antes do fim da transação passa por fora. Esse
já pode tudo, e a loja não tem como sair do papel dela.

### Segunda rodada do revisor (16/12/2026): tabelas temporárias com o mesmo nome
O revisor aprovou com ajustes. O principal (gravidade média): entrando como `erp_loja`, ele criou tabelas **temporárias**
chamadas `pedido_rodada` e `pedido_pagamento`, vazias, e gravou o fim "cancelado". O banco aceitou (prova A2). O motivo: uma
função sem caminho de busca fixo procura cada nome primeiro nas tabelas temporárias de quem está gravando; o gatilho
olhava a tabela falsa, vazia, e não via a rodada enviada. O mesmo truque fazia passar um estorno falso da fatura da
empresa pela `caixa_recebimento_na_sessao` (prova A4; existia desde a 0077). Na homologação o `papeis.ts` já tirava o
TEMP de todos, o que barrava o ataque, mas nada conferia isso, e nos testes e no desenvolvimento a loja podia.

O que muda (na própria 0083, reversível):
- **Caminho de busca fixo** (`pg_catalog, public, pg_temp`: as temporárias por último) nas duas funções da 0083, que
  continuam sem SECURITY DEFINER, e em todas as funções que a loja alcança e estavam sem ele. A lista saiu de um
  levantamento no banco (os gatilhos das tabelas que a loja grava e das que esses gatilhos e as funções estreitas gravam,
  os gatilhos adiados e as funções que a loja executa). São 25:
  - da 0083: `pedido_fim_cancelado_pela_loja`, `pedido_fim_da_loja`;
  - gatilhos das tabelas que a loja grava: `caixa_recebimento_na_sessao`, `convenio_mes_aberto`,
    `estoque_correcao_de_custo_certa`, `estoque_historico_imutavel`, `estoque_item_de_preparo`, `estoque_reserva_confere`,
    `estoque_saldo_nao_some`, `estoque_saldo_so_quantidade`, `fiscal_pedir_nota_no_pago`, `loja_pagamento_so_avanca`,
    `pedido_item_trava`, `pedido_rodada_trava`, `pedido_so_no_envio`, `recusar_alteracao`, `recusar_alteracao_salvo_exclusao`;
  - gatilhos das tabelas que as funções estreitas da loja gravam (já herdavam o caminho fixo delas; fixos também, para
    não depender disso): `loja_codigo_funcionario_so_encerra`, `loja_codigo_tentativa_so_avalia`, `loja_estorno_confere`,
    `loja_estorno_evento_confere`;
  - funções que a loja executa: `fim_do_aviso`, `hoje_na_loja`, `situacao_de_venda`, `turno_em`. Custo medido: a
    `turno_em` deixa de ser embutida na consulta (cerca de 10 microssegundos a mais por linha); só pesa no cálculo dos
    tempos do worker, que roda no máximo a cada 6 horas.
- **A loja não cria tabela temporária**: `permissoesDaLoja()` (`papeis-regras.ts`) tira o TEMP do PUBLIC e da loja no banco
  em que roda. O PostgreSQL dá TEMP a todos (PUBLIC) em todo banco novo, por isso tirar só da loja não bastava. Vale na
  homologação, no treino, no desenvolvimento e nos testes.
- Uma linha nova no `ensaio-local.sh` confere as duas coisas na imagem da homologação.

Testes novos (PostgreSQL real; cada um falhou com a sua parte da correção tirada de propósito):
- `loja-papel.teste.ts`: a loja não cria tabela temporária, nem com o TEMP devolvido ao PUBLIC como num banco novo; e
  nenhuma função que a loja alcança fica sem o caminho fixo (uma função nova sem ele aparece aqui);
- `loja-convenio.teste.ts`: as provas A2 e A4 repetidas no papel `erp_loja` **com o TEMP devolvido de propósito** (os
  gatilhos recusam mesmo assim); a prova A1 (o 'nenhum' da 0080); e o worker no papel `erp_worker`, que encerra o pedido
  vencido com o estorno da fatura, mas não cancela o enviado.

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

## Revisão do Portão 3, achado M1 (LGPD): os dados pessoais só pela sessão do aparelho (migração 0133, 25/12/2026)

**Problema.** O papel `erp_loja` (o único processo exposto à internet) lia, mudava e apagava os dados pessoais de TODAS as
contas: `cliente_dados` (nome, e-mail, telefone, endereço, carrinho), `clube_membro_dados` (CPF cifrado, nascimento, endereço)
e `clube_membro_alergia` (dado de saúde, LGPD art. 11). Também criava sessão de conta e podia apontar a sua sessão para outra
conta (`cliente_sessao` sem trava). Uma falha que desse SQL na loja levava tudo e deixava entrar em qualquer conta.

**Decisão.** A loja não tem mais NENHUM acesso direto a essas três tabelas. Ela chega aos dados só por funções estreitas
(`FUNCOES_DA_SESSAO_DA_LOJA` em `packages/banco/src/papeis-regras.ts`): SECURITY DEFINER, caminho de busca fixo, nenhuma para
PUBLIC, nem para a gestão nem para o worker. Cada função recebe o **segredo** da sessão do aparelho (o cookie), calcula o
resumo dentro do banco e mexe só na conta daquela sessão. Um segredo inventado, o resumo lido da tabela de sessões ou uma
sessão encerrada não acham nada.
- Entrar: a conta, os dados, o aceite e a sessão nascem só por `loja_conta_entrar`. A loja não insere mais conta nem sessão,
  e sem saber o e-mail não chega a conta nenhuma. A função também confere que o código é do mesmo e-mail, vale e não foi
  usado. **Essa conferência protege contra erro de programação, não contra uma loja comprometida**: a loja tem INSERT e UPDATE
  em `cliente_codigo` (é ela quem sorteia o código), então pode gravar ou reabrir um código para o e-mail que conhecer
  (revisão do PR 470; ver M1 da revisão, abaixo).
- A sessão: a loja só grava o fim (permissão só na coluna `encerrada_em`); um gatilho recusa, para qualquer papel, trocar a
  conta, o resumo ou o prazo de uma sessão, ou reabrir uma encerrada.
- `clube_membro_ativo` passou a SECURITY DEFINER (só devolve o número do membro).
- Pagar na entrega: `loja_na_entrega_da_conta(conta)` devolve só dois sim ou não (pedido aberto, suspensa), sem o telefone.
- A gestão (`erp_app`) e o worker ficam como estavam.

**Por que funções, e não RLS (segurança por linha).** As duas exigem o segredo da sessão. Ficamos com as funções porque:
(1) com RLS a conta da sessão viveria num ajuste da conexão; com o banco de conexões reaproveitadas da loja, um ajuste
esquecido passaria a conta de um cliente para o pedido seguinte de outra pessoa (vazamento silencioso), e cada consulta
teria de rodar numa transação própria; (2) a função devolve só as colunas que o caminho usa (com RLS a linha inteira fica
legível para a própria conta, e uma tabela nova sem política fica aberta); (3) é o mesmo desenho que já existia
(`clube_entrada_da_sessao`, `totem_conta_*`) e cada função se testa sozinha.

**A chave do CPF (`ERP_CHAVE_CLUBE`) continua na loja.** Ela ainda é necessária: cifrar o CPF e calcular o resumo na
entrada do Clube, mostrar o CPF mascarado e a cópia dos dados (H24) do titular. O risco que ela trazia (decifrar o CPF de
todos) caiu: a loja não lê mais os CPFs cifrados de ninguém, só o da própria sessão. Levar a cifra para dentro do banco
(pgcrypto) poria a chave junto do dado cifrado (e dos backups), o que é pior. Fica como próximo passo só se o projeto ganhar
um cofre que só o banco alcance.

**O que fica para depois (próximos PRs, com o risco).** Os três MÉDIOS da revisão do PR 470 e um BAIXO:
- **M1 da revisão (entrar com um e-mail conhecido).** A loja cria e reabre código de entrada para qualquer e-mail que
  conheça (INSERT e UPDATE em `cliente_codigo`; é ela quem sorteia e manda o código) e com isso entra na conta. Junto:
  - o oráculo `precisa_cadastro`: `loja_conta_entrar` responde se o e-mail já tem conta (a loja descobre quem é cliente);
  - o `email_resumo` sem sal: o resumo do e-mail em `cliente_codigo` é um SHA-256 simples, que a loja lê; uma lista de
    e-mails conhecidos se confere contra ele.
  Sem a lista de e-mails, não há mais como varrer as contas. A solução é o worker sortear e enviar o código (a loja só pede
  e confere pela função, sem ver o código nem gravar a tabela), com o resumo do e-mail com sal.
- **M2 da revisão (os dados de contato dos pedidos).** A loja ainda LÊ, de todos os pedidos: `loja_pedido_contato` (nome,
  telefone e endereço, também de convidado), `pedido.nome`, `mesa_sessao.nome`, `pedido_item_para_quem.para`,
  `pix_cobranca.pagador`, `pedido_pagamento.pagador` e `pedido_divisao_regra.pagadores`. O "Pagar", o link do pedido, a mesa
  e o teto de pedidos abertos por telefone usam. Risco: uma loja comprometida lista nomes, telefones e endereços dos pedidos.
  Mexe no "Pagar" (`loja-pagamento.ts`), que está em outros PRs: depois deles.
- **M3 da revisão (funções pelo número da conta, não pelo segredo).** A loja ainda chama pelo número da conta:
  - `clube_entrada_conferir`: inscreve qualquer conta no Clube, com aceites falsos, e serve de oráculo de CPF (a resposta
    "para conferir" diz se o CPF já está no Clube);
  - `clube_cortesia_pedir`: pede a cortesia de aniversário de outra conta;
  - `clube_carrinho_guardar`: grava o carrinho do Clube de outra conta;
  - `loja_codigo_tentar`: tenta o código de funcionário em nome de outra conta.
  A solução é a mesma desta 0133: receber o segredo da sessão e achar a conta dentro do banco.
- A loja ainda insere `cliente_conta_fim` e `clube_membro_fim` de qualquer conta e encerra sessões de qualquer conta (só
  estraga, não lê dado pessoal).

**Testes.** `packages/dominio/testes/loja-dados-pessoais.teste.ts` (com os papéis reais): a loja não lê, não muda nem apaga
direto (a sonda S1 da revisão), não cria nem desvia sessão; a sessão de A só alcança A; segredo forjado, vazio, fora do
formato, o resumo lido da tabela e a sessão encerrada não alcançam nada; mudar A não mexe em B; o código vencido é recusado
direto no banco; apagar a conta, sair do Clube e a cópia dos dados continuam, só da própria conta; a gestão e o worker não
executam as funções. `clube-alergias.teste.ts` (revisão do PR 470, BAIXO 2): `loja_clube_tem_alergia` sem sessão válida
devolve nulo (não falso), e a sessão que termina no meio do "Pagar" o recusa ("sua sessão terminou"), sem pedido nem cobrança.
`packages/banco/testes/migracao-0133.teste.ts`: ida, volta (devolve à loja exatamente as permissões de antes, sem apagar
dado) e ida. `infra/homologacao/ensaio-local.sh` e `loja-papel.teste.ts`: as listas novas.

## A loja não marca a conta paga sozinha (29/12/2026, migração 0175)

**O furo (recomendação pendente desde a 0132).** A "conta paga" de um pedido é o último evento dele em `pedido_conta_evento`
ser `quitada`: o caixa tira o pedido de "a receber", a mesa fecha, o Clube dá os pontos da comanda, a nota fiscal é pedida
(`fiscal_pedir_nota_no_pago`) e o pedido pode ser concluído. Desde esta decisão (parte 3) o `erp_loja` inseria nessa tabela
sem nenhuma conferência, só por causa do resto zero do convênio. Com o processo da loja comprometido, ele gravava `quitada`
em qualquer pedido (balcão, mesa, totem, o próprio pedido online esperando o Pix) e `reaberta` em pedido já pago (os pontos do
Clube saíam e o caixa voltava a cobrar). A 0132 tinha fechado o "pago" da cobrança online (`loja_pagamento`); faltava este.

**Agora.** O `erp_loja` só lê `pedido_conta_evento` (`TABELAS_DA_LOJA.ler`). A conta paga do resto zero passa pela função
estreita `loja_conta_quitada_na_fatura(pedido)` (SECURITY DEFINER, só da loja; a gestão e o worker não executam), que confere
no banco: pedido online (não do totem), sem cobrança online e sem pagar na entrega, a fatura da empresa do valor inteiro sem
estorno (e nada além dela pago), a rodada já enviada, sem fim e sem nenhuma conta paga ou reaberta antes. Grava com o total do
pedido online e o sistema da loja (`loja_autor_tecnico`): de quem chama, só o número do pedido. O Pago com dinheiro continua só
do caixa (`erp_app`) e o Pago online só do provedor (o worker pela consulta, a gestão pelo aviso assinado), sem mudança.

**Testes.** `loja-pago-so-provedor.teste.ts` (papéis reais): a loja não insere `quitada` nem `reaberta` em pedido nenhum, e a
função recusa balcão, online esperando e online pago; a gestão e o worker não executam a função; o aviso do provedor três vezes
em paralelo e mais uma, e a consulta do worker depois, dão um só pago, uma baixa, um ticket e uma conta paga (RC-01).
`loja-convenio.teste.ts`: o resto zero continua, com a conta paga do sistema da loja, e a segunda chamada é recusada.
`migracao-0175.teste.ts`: ida, volta exata das permissões e ida. `ensaio-local.sh` e `loja-papel.teste.ts`: as listas novas.
Sabotagem (a tabela de volta na lista de inserção da loja; a função sem a regra "uma vez") deixou os testes vermelhos; desfeita.

**Revisão do PR 691 (29/12/2026).** B1: a função travava o pedido e só depois conferia, o que só vale em READ COMMITTED; uma
loja comprometida que abrisse a transação em REPEATABLE READ conferia a foto antiga (o revisor gravou `quitada,quitada` numa
entrega e a conta paga de um pedido cancelado). Agora a função recusa fora de READ COMMITTED, como as da 0079 e da 0080. L3:
confere também a unidade (o pedido é da unidade da loja online, `site_unidade`, e o convênio da fatura é dessa unidade).
Testes novos em `loja-convenio.teste.ts`: os 3 cenários do revisor em REPEATABLE READ (e SERIALIZABLE) recusados; duas
chamadas sobrepostas em READ COMMITTED, duas conexões: uma aceita, a outra espera a trava e é recusada; recusas da mesa, do
balcão, do convênio parcial (esperando e pago), do cancelado, de outra unidade (pedido e convênio) e do totem. Sabotagens (sem
a regra do isolamento; sem a trava do pedido; sem a unidade) deixaram os testes vermelhos; desfeitas. Na 2ª rodada (aprovada, L2), casos para as condições
que faltavam: rodada não enviada, pedido encerrado sem estorno, cobrança online aberta e pagar na entrega, cada um com a sua
sabotagem (a linha tirada deixou o caso vermelho; desfeita).

**Ordem da publicação (L4).** Na ida, a 0175 entra junto com a loja nova. Com a loja antiga e o banco novo (a janela da troca,
ou a volta automática da homologação, `infra/homologacao/atualizar.sh`, função `voltar`, que troca o código e não desfaz o
banco), o "Pagar" do resto zero falha inteiro sem gravar nada (nem cobra). Na homologação é risco aceito; na produção, loja
e 0175 na mesma implantação, conferência de um resto zero em modo de teste logo depois e conserto para a frente (a volta
manual da 0175 reabre o furo). Registrado na skill `publicar`.

## Adendo S1 (29/12/2026, migração 0182): a loja só manda para a cozinha o próprio pedido online (RC-01)

**Origem.** Sondagem de segurança dos papéis `erp_loja` e `erp_totem` (29/12/2026, parte (a)). Condição: alguém executa SQL
como a loja (processo da loja invadido ou injeção). Achados fechados aqui (prioridade ALTA, RC-01):
- **A1.** A loja marcava "enviada" em rodada de balcão ou mesa (o gatilho `loja_rodada_so_com_pagamento`, 0077/0110, sai
  sem conferir quando o pedido não tem `loja_pedido`): sem baixa e sem ticket, e o envio verdadeiro depois respondia
  "repetido" sem fazer nada. Também inseria rodada já enviada em pedido alheio.
- **A3.** Antes do envio, a loja mudava quantidade e preço (1 centavo) de item de balcão (o envio só grava o preço vazio).
- **A4.** A loja inseria ticket, item do ticket e consumo em balcão (e no pedido do totem com o Pix aguardando): o worker
  oferecia às telas sem baixa, e o envio verdadeiro depois falhava (`producao_ticket_um_por_tipo`).

**Decisão (curto prazo da sondagem, no molde da 0120 e da 0132).** Gatilhos só para `current_user = 'erp_loja'`, sem
SECURITY DEFINER (o usuário corrente é o de quem grava) e sem EXECUTE para ninguém:
1. Na hora (`loja_rodada_so_aberta_ou_envio`, BEFORE na rodada): a loja só insere rodada **aberta** e só muda rodada para
   mandá-la para a cozinha.
2. No fim da transação (`loja_so_o_proprio`, gatilho de restrição DEFERRABLE INITIALLY DEFERRED na rodada, no item, no
   ticket, no item do ticket e no consumo, com `WHEN (current_user = 'erp_loja')`). O WHEN é avaliado na hora da gravação,
   então só entra na fila o que a loja gravou diretamente: o que as funções do sistema (SECURITY DEFINER, ex.: a troca do
   Clube na mesa) gravam roda como o dono e não entra. Fica para o fim porque o "Pagar" grava o `loja_pedido` depois dos itens.
   - Rodada aberta e item: só no pedido **online da própria loja** ou, no pedido de **mesa**, o item do **próprio celular**
     (origem cliente, sessão da mesa daquele pedido, QR da mesma mesa e unidade), sem preço e sem "tirado por funcionário".
   - Rodada enviada, ticket, item do ticket e consumo: só no pedido online da própria loja **"na entrega"** ou com a
     **"fatura inteira"** da empresa (sem cobrança online), com a rodada **enviada** no fim, com **pelo menos um item vivo**
     (revisão do PR 709, L2: a rodada vazia não vai para a cozinha, nem com ticket sem item) e **com a baixa**: todo item vivo
     com o consumo e, quando a ficha baixa algo, o movimento de consumo daquele pedido. O item do ticket é da rodada do ticket.
   - "Online da própria loja": `loja_pedido` com ponto de venda `online`, pedido do canal `delivery` aberto pelo autor técnico
     da loja (um `loja_pedido` que a loja insira num pedido de balcão ou num delivery lançado pela equipe não vale).
   - O nome do gatilho vem depois de `loja_rodada_so_com_pagamento` na ordem alfabética: no evento da rodada, a recusa do
     pagamento (a mensagem que a loja traduz) continua aparecendo primeiro; e antes da senha do balcão
     (`ultima_trava_senha_do_balcao`), no mesmo evento dos outros adiados da rodada (INSERT ou UPDATE da coluna estado).
     Só lê (nenhuma trava). O inventário de `senha-do-dia.teste.ts` foi atualizado com ele.
3. Defesa extra nas telas de produção (`producao-telas.ts`, `itensDaUnidade`): só ticket de rodada **enviada**.

**Hipóteses (explícitas, reversíveis).**
- **S1-H1.** O pedido dizia "a loja não grava nem muda preço, quantidade nem item em pedido que não seja online da própria
  loja". O QR da mesa roda no papel da loja e o celular marca, muda a quantidade e tira o PRÓPRIO item (mesa-qr.ts). Isso
  continua valendo, só para o item do próprio celular e sem preço (o preço é gravado no envio, pelo atendente, na gestão).
  Sem essa exceção o QR da mesa pararia.
- **S1-H2.** Os dois casos em que a loja manda para a cozinha são os de hoje (loja-pagamento.ts: "na entrega" e "fatura
  inteira"). Um caso novo pela loja precisa de outro adendo.

**Limites conhecidos (revisão do PR 709; ficam para o conserto definitivo, S3).**
- **L1.** "Com a baixa" não confere que o consumo segue a ficha: a loja grava um consumo `sem_ficha` inventado para um
  produto que tem ficha (sem ticket), ou um consumo de 0,0001 com um movimento sem linhas, e passa. É o mesmo nível da
  conferência da 0110 e vai junto de A5 e A6 (estoque gravado direto pela loja).
- **L3.** Um `loja_pedido` plantado pela loja num delivery lançado pela equipe não vira "online da própria loja" (a 0182
  recusa), mas trava o envio daquele pedido (um pedido online por pedido). O gatilho do PR 694 (0177) fecha balcão e mesa,
  não esse caso.
- **L4.** O banco não distingue um celular de outro da mesma mesa (a sessão é conferida pelo pedido e pelo QR da mesa, não
  pelo segredo do celular), e a loja muda a quantidade do item do celular depois do "Confirmar com o atendente" ou com a
  rodada em conferência (na revisão, 1 virou 8 e foi enviado pelo atendente). É o limite da S1-H1.

**Fora daqui (continua aberto na sondagem).** A5 e A6 (saldo e movimento de estoque gravados direto pela loja), a outbox e
o aviso (S2, em paralelo), o `pedido_conta_evento` (PR 691) e o definitivo: o envio desses dois casos por função estreita
(SECURITY DEFINER) ou pelo worker, tirando da loja o INSERT direto em ticket, consumo e estoque.

**Testes.** `packages/dominio/testes/loja-so-envia-o-proprio.teste.ts`, com o papel real da loja: cada ataque A1, A3 e A4
recusado (balcão, mesa, totem com o Pix aguardando, online com o Pix aguardando; ticket, item e consumo juntos e sozinhos;
rodada enviada sem a baixa); os caminhos legítimos (o "na entrega" pela loja, o QR da mesa, o envio da gestão) com UMA baixa
e UM ticket; a defesa das telas. `loja-convenio.teste.ts` (a "fatura inteira" pela loja) e `totem-pedido.teste.ts` (o totem)
continuam verdes sem mudança. `packages/banco/testes/migracao-0182.teste.ts`: ida, volta e ida. Revisão do PR 709 (B1): o
revisor apagou três regras e os testes continuaram verdes ("online da própria loja", a sessão e o QR da mesma mesa, e a rodada
enviada no ticket com consumo); entraram os testes do `loja_pedido` plantado num balcão e num delivery da equipe, do item na
mesa B com a sessão da mesa A, do ticket com consumo sem enviar e da rodada vazia (L2). Sabotagens, cada uma vermelha e
desfeita: as 11 do diário de 29/12/2026 (`seg-loja-envio-cozinha`), uma por regra do gatilho; o ramo "item do ticket de
outra rodada" é defesa a mais, sem teste que o deixe vermelho sozinho.
Permissões dos papéis: nenhuma muda (`papeis-regras.ts` e `ensaio-local.sh` iguais).

## Sondagem do papel da loja, parte (b): a fila interna e os avisos (migração 0198, 29/12/2026)

**O furo.** Condição: alguém executar SQL como `erp_loja` (o processo da loja invadido ou uma injeção). A loja tinha INSERT
livre em `outbox_evento` e em `aviso`. Como a outbox tem um evento por fato (`outbox_evento_um_por_fato`), um evento plantado
ANTES do fato verdadeiro derrubava a transação verdadeira (B1): a rodada não ia para a cozinha, o ticket seguinte falhava, o
caixa não marcava Pago com a nota ligada (o gatilho da 0065 grava `fiscal.emissao_pedida` no "quitada") e o Pix pago ficava
"aguardando". Além disso: `caixa.fechamento_conferido` plantado com o caixa aberto fazia o financeiro desistir e o fechamento
verdadeiro nunca entrava (B2); `fiscal.emissao_pedida` forjado criava nota de pedido pago antes de ligar a emissão (B3); o
mesmo ticket com outro agregado voltava às telas (B5); e qualquer aviso (por exemplo `entrega.saida_nova`) chegava ao
celular do motoboy (B6). O B4 (a conta paga pela loja) é o PR 691.

**A correção.**
1. `fiscal_pedir_nota_no_pago` (0065) virou SECURITY DEFINER (o caminho de busca fixo já vinha da 0083): o pedido de nota do
   Pago nasce como o dono, qualquer que seja o papel que grava o "quitada". Feito ANTES de proibir `fiscal.*` à loja, para a
   nota da fatura inteira do convênio continuar nascendo.
2. Gatilho `outbox_evento_a_loja_confere` (BEFORE INSERT, só quando o `current_user` é o `erp_loja`): lista fechada com os 4
   eventos que a loja grava hoje (conferido no código, `pedidos.ts` e `loja-pagamento.ts`, e com um registro temporário nos 73
   arquivos de teste que rodam no papel da loja): `producao.ticket_criado`, `pedido.rodada_enviada`, `loja_online.na_entrega`
   e `loja_online.na_fatura`. Cada um com o agregado fixo, o número no formato, o fato já existente e os dados (as chaves e os
   valores) iguais aos do fato, e só de um pedido ONLINE (`ponto_de_venda = 'online'`) que a PRÓPRIA LOJA manda à cozinha no
   "Pagar": o pagar na entrega (o registro dele existe) ou a fatura do valor inteiro na fatura da empresa, sem cobrança
   online. Nem totem, nem balcão, nem mesa, nem o pedido online que espera o Pix ou o cartão (esse vai pelo worker). O ticket e
   a rodada ainda não podem estar enviados (o envio grava os eventos antes de a rodada virar enviada); o movimento do evento da
   rodada, se houver, é do pedido; o pagar na entrega e a fatura pedem a rodada enviada.
3. Por que não dá para plantar antes: esses pedidos só ficam visíveis depois que o "Pagar" foi gravado, e o "Pagar" grava os
   eventos verdadeiros na mesma transação; o plantado bate na chave única e é recusado. Por isso não há gatilho adiado (a
   primeira versão tinha um, que conferia "enviada" no COMMIT; saiu porque o teste da senha do dia, 0123, recusa gatilho adiado
   novo na outbox, que vem depois da confirmação do pagamento, e a regra de cima já basta).
4. Gatilho `aviso_a_loja_confere`: a loja só grava os avisos dela (a mesa pelo QR Code, o preço que o banco recusou no
   "Pagar", o fusível do código de entrada e a reposição do estoque que a baixa do pedido online cruza, RC-09). Tipo novo que a
   loja precise gravar entra numa migração nova.
5. Os consumidores (defesa a mais, no código): o fiscal confere que o `agregado_id` é o "quitada" (ou o "reaberta") daquele
   pedido, na loja dele (senão conta tentativa e, na 5ª, alerta quem cuida do fiscal); a produção só lê
   `agregado = 'producao_ticket'` (e a saúde do banco também); o financeiro (`financeiro-fila.ts`, o mesmo filtro na fila e na
   saúde do banco) deixa o evento de um caixa que existe e ainda não foi conferido ESPERANDO, sem contar tentativa, e lança
   quando a conferência existir; o evento que o worker já tinha desistido antes da conferência (de antes desta regra, ou de um
   caixa que ainda não existia) volta UMA vez quando a conferência chega depois da desistência.

**Por que esperar a conferência (e não lançar pela conferência).** Lançar na transação da conferência poria o financeiro no
caminho do caixa (um erro do lançamento derrubaria o fechamento) e mudaria quem grava `fin_lancamento`. Esperar é uma
condição a mais na consulta do worker: nada muda para o evento verdadeiro (que só nasce na conferência), o evento plantado
deixa de "queimar" as 5 tentativas, e o lançamento acontece com o evento que estiver lá (é um por caixa). O número inválido e
o caixa que não existe continuam no caminho do erro, com o alerta de sempre. A volta única do desistido evita repetir para
sempre um erro de verdade (o alerta já saiu na primeira desistência).

**O que fica para depois.** A coluna `fiscal_documento.pedido_id` da loja (só o gatilho da nota lia) não é mais necessária:
sai na limpeza das permissões da loja. O S1 (o envio à cozinha, a rodada, o ticket e o consumo) está em outro PR.

**Testes.** `loja-outbox-aviso.teste.ts` (papéis reais `erp_loja` e `erp_worker`): B1 nos 4 casos (o evento da rodada do
balcão, do pedido online esperando o Pix e do número que ainda não existe; o próximo ticket, o ticket do balcão; o pedido de
nota dos próximos Pagos; o Pix recebido e o pago online), recusados, e o caminho verdadeiro igual (o envio do balcão, o Pix
pago confirmado pelo worker com uma baixa, um ticket e um evento, o Pago do caixa com a nota ligada pedindo a nota); B2 (a
loja não grava; o evento que já estava lá espera e é lançado; o desistido antes da conferência volta e é lançado); B3 (a loja
não grava `fiscal.*`; o Pago de outro pedido e o "quitada" como "reaberta" não criam nota); B5 (a loja não grava; o evento de
outro agregado não reoferece o ticket); B6 (o aviso da saída do motoboy e outros tipos recusados; os 10 da loja passam; o
worker grava qualquer um). `loja-convenio.teste.ts`: a fatura inteira com a nota ligada pede a nota e a nota sai.
`falha-da-fila.teste.ts` e `evento-invalido.teste.ts`: o evento fiscal com o Pago de verdade do pedido. `migracao-0198.teste.ts`:
ida, volta exata e ida. `ensaio-local.sh`: a loja não grava o evento do caixa nem o aviso da saída. Sabotagens (sem a recusa dos
outros tipos: 4 vermelhos; sem a regra do pedido que a loja manda à cozinha; o aviso da saída na lista; o gatilho da nota sem
SECURITY DEFINER: a fatura inteira falha no "Pagar"; o financeiro sem a espera da conferência) deixaram os testes vermelhos;
desfeitas.

### Revisão do PR 715 (29/12/2026): o número, os dados dos avisos e a volta do financeiro

- **B1 (o número escolhido).** Com o INSERT na tabela inteira, a loja escolhia o `id` (`OVERRIDING SYSTEM VALUE`) dos próximos
  avisos e eventos sem a sequência andar: o envio verdadeiro caía na chave primária (`23505 aviso_pkey`). Agora a loja insere em
  `outbox_evento` e `aviso` só pelas colunas do código, sem o `id` e sem a hora (`TABELAS_DA_LOJA.inserirColunas` em
  `papeis-regras.ts`; a 0198 troca o GRANT quando o papel existe). O `RETURNING id` continua. Nenhum código da loja insere com o
  número. Escolher o número nas outras tabelas em que a loja insere fica para a S3.
- **B2 (dados ruins num tipo permitido).** O gatilho dos avisos confere, POR TIPO, o que o código grava: os cargos de destino, a
  prioridade, a natureza, a validade (a do turno, `fim_do_aviso`, ou os 7 dias do alerta), a hora (a da transação), sem pessoa de
  destino, as chaves e os tipos dos dados (com os números de fatos que existem) e o texto (o mesmo que o código monta; o nome da
  mesa, pelo formato). Os da reposição pedem o movimento da baixa do PRÓPRIO pedido online, com o item do aviso; os da mesa, o
  evento do celular na mesma transação; o do fusível, um a cada 10 minutos; o do Clube da mesa, um por dia. E a subida dos urgentes
  (`estoque-avisos-subir.ts`) converte o número do item com proteção: um aviso antigo com o número ruim fica sem estado e não sobe,
  sem derrubar a rotina.
- **L1.** `mesa.chamado` só aos atendentes e supervisores, urgente, do turno, com o texto do código (o motivo e o cliente dos
  dados; com o celular, a sessão daquele pedido e daquela mesa).
- **L2.** O evento desistido antes da conferência volta com as tentativas normais (contadas desde a conferência, com a mesma
  espera) e, na 5ª, alerta de novo (`anotarFalhaDoEvento` com `desde`). Um erro passageiro não perde o fechamento.
- **L3.** Testes para cada condição do evento do envio (o movimento do pedido, as chaves e os valores do ticket, o ponto de venda).
- **L4.** O pedido do evento tem de ser do canal delivery e aberto pelo autor técnico da loja (como a 0182): um `loja_pedido` colado
  num pedido da equipe não conta.

- **A ordem das chaves e dos cargos** é a dos bytes (`COLLATE "C"`): no banco em en_US (o do CI) "emergencia" vem antes de
  "emUso" (em bytes, o contrário), e o aviso de emergência verdadeiro da loja era recusado. Conferido num banco ICU en-US: sem o
  `COLLATE` fica vermelho; com ele, verde.
**Testes.** `loja-outbox-aviso.teste.ts`: o número e a hora recusados pela permissão (e o `RETURNING id` sem eles); o fusível e o
preço divergente certos passam e 8 variações de cada são recusadas; o chamado inventado da mesa (L1) e variações; o aviso do
estoque com `{"itemId":"abc"}` e validade de 10 anos recusado, e o mesmo aviso gravado antes não derruba a subida; as listas do
gatilho iguais às do código (cargos por área, PARA_A_GERENCIA, o Clube, os nomes das áreas e dos motivos); L3 e L4 com um pedido
online montado direto; L2 num banco só do teste (um erro passageiro e depois o lançamento; 5 erros e o alerta de novo).
`migracao-0198.teste.ts`: as permissões da loja nas duas tabelas, ida, volta exata e ida. `ensaio-local.sh`: a loja sem o id e
sem a hora. Sabotagens, uma por regra, todas vermelhas e desfeitas: sem a conferência do movimento; sem as chaves do ticket; sem o
ponto de venda; sem o canal e o autor; a outbox e os avisos de volta na inserção da tabela inteira; sem as regras do chamado da
mesa; a conversão sem proteção na subida; a volta sem contar desde a conferência.

### Revisão do PR 715, 2ª rodada (30/12/2026): os leves antes de juntar

- **A migração** fica na 0198 (por um momento passou para a 0203 e voltou): o executor aplica as que faltam pelo conjunto, não
  só as acima da última (a 0195 entrou depois da 0200); a 0198 não depende de nada acima dela; a 0203 é do S3; e a 0199 do PR 735
  roda depois desta e recria `aviso_confere_loja` na ordem certa.
- **L1.** O aviso da reposição pede a baixa DESTA transação (o `criado_em` do movimento entre o começo da transação e agora): o
  `estoque.emergencia` repetido de uma baixa antiga, com a quantidade inventada ou igual, é recusado.
- **L2.** O teste do chamado da mesa cria o QR e tem o caso certo que passa (o texto do código); mudar só a prioridade, só os
  cargos, só o texto, a natureza, os motivos ou a mesa é recusado.
- **L3.** Os 5 avisos da reposição nascem num pagar na entrega de verdade, gravados pelo `erp_loja` (repor, emergência,
  esgotado, usando o guardado e abastecer), com a baixa do pedido.
- **L4.** Os textos saem do código: a mesa e a reposição pelos caminhos de verdade (`chamarPelaMesa`, `encerrarPelaMesa`, o
  "Pagar"); o Clube da mesa, o preço divergente e o fusível por funções exportadas (`textoDoClubeDaMesaFuncionario`,
  `textoDoPrecoDivergente`, `TEXTO_DO_FUSIVEL_DO_CODIGO`). Mudar uma frase no código sem migração nova deixa um teste
  vermelho (e, no ar, o gatilho recusaria o aviso: o "Pagar" da loja falharia inteiro). Sabotagens: as 7 frases trocadas, uma
  por vez, e as 3 regras (a baixa desta transação, a prioridade e os cargos do chamado) tiradas: todas vermelhas; desfeitas.

## Adendo S3 (30/12/2026, migração 0203): os papéis públicos não escolhem o id nem a hora em tabela nenhuma

**O furo.** Condição: alguém executar SQL como a loja (`erp_loja`) ou o totem (`erp_totem`), com o processo invadido. A loja
tinha INSERT na tabela inteira em 49 tabelas (todas as de `inserir`, `mudar` e `soInserir`; a outbox e os avisos já iam por
coluna desde a revisão do PR 715). Com isso, `OVERRIDING SYSTEM VALUE` gravava o PRÓXIMO id de uma tabela sem a sequência
andar, e o INSERT verdadeiro seguinte caía na chave primária (23505). O revisor provou na `auditoria` e no `estoque_movimento`:
a baixa do balcão e toda ação auditada paravam. O mesmo valia para o pedido, a rodada, o item, o ticket, o pagamento, a reserva
e as outras. Além disso: a loja gravava a hora que quisesse no histórico (`criado_em`, `em`, `lancado_em`, `ocorrido_em`;
RC-17); a loja tinha USAGE em TODAS as sequências e o totem nas das tabelas dele, e com `nextval()` em laço uma sequência
integer (pedido, rodada, item, ticket) chegava ao fim (2.147.483.647) e nada mais nascia. UPDATE nas sequências (`setval`)
nenhum papel público tinha. O site (`erp_site`, `erp_site_orcamento`) já não inseria em tabela nem usava sequência.

**Como a lista foi feita.** Pelo banco migrado (todas as tabelas em que cada papel público tem INSERT na tabela inteira, ou
INSERT em coluna de identidade ou de hora preenchida pelo banco, e as permissões nas sequências) e pelo que o código grava de
verdade: um registro temporário de todos os INSERT dos papéis da loja e do totem nos 187 arquivos de teste que rodam neles
(separando os que deram certo dos ataques recusados), conferido com uma busca de todo INSERT no código fora dos testes
(`packages/dominio/src`, `apps/loja`, `apps/totem`, `apps/site`). Duas tabelas que os testes não exercitam no papel da loja
entraram pelo código: `estoque_item` (o item que falta nasce vazio, como no totem) e `cliente_funcionario_fim` (desligar o
desconto de funcionário).

**A correção.**
1. `TABELAS_DA_LOJA.inserirColunas` (papeis-regras.ts) tem TODAS as tabelas em que a loja insere, cada uma só com as colunas que
   o código grava, sem o id e sem a hora do banco. `permissoesDaLoja` não dá mais INSERT na tabela inteira e recusa (erro) uma
   tabela de `inserir`, `mudar` ou `soInserir` que não esteja em `inserirColunas`. O `RETURNING id` continua (a leitura não muda).
2. O totem: a única tabela que ele inseria inteira (`estoque_reserva_linha`, sem id nem hora) passa a ser por coluna;
   `permissoesDoTotem` recusa a inserção sem as colunas.
3. Nenhuma permissão em sequência para a loja e o totem (a identidade GENERATED ALWAYS não pede permissão na sequência a quem
   insere sem o id; nenhuma tabela deles tem `serial`, e nenhuma função que eles alcançam sem SECURITY DEFINER usa sequência).
   Isso **dificulta**, mas não impede, gastar a sequência (revisão do PR 750, L1): o INSERT permitido também gasta um número a
   cada linha, e um INSERT que falha (recusado por um gatilho ou desfeito) gasta o número do mesmo jeito; na revisão, cerca de
   1 milhão de números em 12 s. Uma sequência integer (pedido, rodada, item, ticket) ainda chega ao fim, só mais devagar.
   **Pendência (não feita):** passar essas colunas para `bigint` ou criar um alarme de sequência alta (por exemplo, acima de
   metade do máximo, aviso urgente à gerência).
4. Uma linha de código: a avaliação da reposição (`estoque-reposicao-estado.ts`, que a baixa do pedido online chama no papel da
   loja) não grava mais `atualizado_em` na inserção (o padrão da coluna) e põe `clock_timestamp()` na mudança, como antes.
5. A migração 0203 troca os GRANTs quando o papel existe, com `lock_timeout`; a volta devolve exatamente os de antes (as tabelas
   inteiras, o USAGE em todas as sequências menos a da matrícula, e o do totem nas das tabelas dele).

**Se a implantação falhar depois de migrar (revisão do PR 750, L2).** A volta automática do atualizador
(`infra/homologacao/atualizar.sh`, função `voltar`) troca o código e NÃO desfaz o banco nem roda o `migrar` da versão antiga. A
loja antiga grava `atualizado_em` na inserção da avaliação da reposição (`estoque_reposicao_estado`), coluna que a loja deixou de
poder inserir: a baixa do pedido online pela loja (o pagar na entrega e a fatura inteira) falha inteira, sem gravar nada. O
conserto é rodar o `migrar` da versão ANTIGA (`compose <versão antiga> run --rm migrar`): o `papeis.ts` dela reaplica as
permissões daquela versão e devolve o INSERT da coluna; a 0203 não precisa ser revertida. Registrado na skill `publicar`.

**O que ficou com hora escrita pelo código** (não é a hora que o banco preenche; o próprio código calcula): os prazos
(`expira_em` do código de entrada, da reserva, da cobrança e do Pix simulado), a janela dos contadores de limite (`janela`, que a
loja também apaga), o dia da avaliação da reposição e do convênio (`dia`, `convenio_dia`), a data da nota no movimento
(`nota_data`, sempre nula na loja) e o `pago_em` do simulador do cartão (só homologação).

**Limite conhecido (fica para depois).** Nas tabelas de `mudar` (`pedido`, `pedido_item`, `pedido_rodada`, `loja_pagamento`,
`estoque_saldo`, `estoque_item`, `estoque_reposicao_estado`, `estoque_reserva`, `cliente_codigo`, `limite_publico`,
`limite_tentativa`, `pix_simulador_cobranca`) a loja ainda tem UPDATE na tabela inteira. O id não muda (identidade GENERATED
ALWAYS só aceita DEFAULT), mas uma coluna de hora sem gatilho que a proteja poderia ser reescrita. Os gatilhos de várias delas
recusam a mudança (o pedido, a reserva, o Pix simulado, a cobrança da loja); o UPDATE por coluna, no molde do totem, é o passo
seguinte.

**Testes.** `packages/dominio/testes/papeis-publicos-sem-id.teste.ts` (papéis reais): pelo catálogo, nenhum dos 4 papéis
públicos insere em tabela inteira, na identidade ou na hora do banco, nem tem permissão em sequência; as listas do código cobrem
toda tabela de inserção e não têm id nem hora; em CADA tabela em que a loja e o totem inserem, o id com `OVERRIDING SYSTEM
VALUE` e a hora informada dão "permission denied", e `nextval`/`setval` de toda sequência também; o ataque do revisor na
auditoria e no estoque_movimento recusado, a auditoria pela loja e a baixa do balcão continuam; o "Pagar" da loja pelo Pix (pedido,
rodada, item, cobrança) com as horas do banco. `packages/banco/testes/migracao-0203.teste.ts`: antes como a implantação deixava,
a ida igual ao que o papeis.ts aplica hoje (nem mais nem menos), o resto das permissões igual, a volta exata e a ida de novo.
Os testes de ataque que inseriam com uma coluna que a loja não tem mais (o estado e o envio da rodada, o recebido do pagamento,
o funcionário do desconto, o ponto de venda, a anonimização do contato, o estado da cobrança) agora esperam "permission denied" e,
onde o gatilho continua alcançável, o mesmo ataque só com as colunas da loja ainda bate no gatilho. `loja-papel.teste.ts` e
`ensaio-local.sh`: as funções alcançadas contam também a inserção e a mudança por coluna; o ensaio confere os 4 papéis públicos
(tabela inteira, id, hora e sequências) e a loja tentando o próximo id da auditoria e do movimento e um número de pedido.

## Adendo S4 (30/12/2026, migração 0208): a loja só mexe no estoque na baixa e na reserva do próprio pedido online (RC-01)

**O furo.** Condição: alguém executar SQL como a loja (`erp_loja`), com o processo invadido. A loja tinha INSERT em
`estoque_movimento` com as colunas `chave` e `assinatura` (papeis-regras.ts) e lia a rodada aberta do balcão. A chave da baixa
de uma rodada é `pedido_rodada:<id>:<criada_em em microssegundos>` (pedidos.ts). O revisor provou, e a reprodução em PostgreSQL
real com o papel da loja confirmou:
- **Com a assinatura errada:** a loja grava o movimento com a chave da rodada aberta do balcão; quando o atendente toca em
  enviar, recebe "Este lançamento já foi gravado com outros dados" (duas vezes seguidas, igual). O movimento não se apaga: a
  rodada fica presa. Dá para repetir em cada rodada aberta.
- **Com a assinatura CERTA (o cenário que faltava testar):** a assinatura é um resumo da ficha técnica e do número do pedido
  (estoque.ts, `assinar`), e dá para calcular. O envio do atendente responde normalmente (`repetido: false`), cria o ticket e a
  rodada vai para a cozinha ENVIADA, ligada ao movimento plantado, que não tem linha nenhuma: o estoque NÃO baixa (na
  reprodução, a carne ficou em 500000 g antes e depois). Sem erro, sem aviso: o pior dos dois. Fere o RC-01.
- **O resto do estoque (A5 e A6 da sondagem):** a loja gravava uma entrada inventada inteira (movimento, linha, item do
  movimento, saldo e total do item batendo entre si: estoque que não existe, invisível para `conferirEstoque`) e mudava o saldo
  direto.
- **A reserva ("algo parecido"):** a loja reservava a rodada aberta do balcão (o atendente não lançava nem tirava mais item: "A
  rodada está reservada aguardando o pagamento", até a reserva vencer, e de novo) e soltava a reserva do Pix de outro cliente
  ainda esperando o pagamento.

**A correção (no molde da 0182).** Gatilhos só para `current_user = 'erp_loja'` (o WHEN é avaliado na gravação: o que as
funções do sistema gravam roda como o dono e não entra), funções SECURITY DEFINER com o caminho de busca fixo, só leitura, sem
EXECUTE para ninguém:
1. **Na hora** (`loja_estoque_na_hora`, BEFORE):
   - `estoque_movimento`: só a baixa de consumo (motivo venda, origem o pedido) com a chave EXATA de uma rodada ainda ABERTA de
     um pedido online da loja (canal delivery, aberto pelo autor técnico), a origem sendo o pedido daquela rodada, o autor
     técnico da loja, com assinatura e nada mais preenchido (observação, estorno, correção, fornecedor, nota, ficha, previsto,
     contagem, recebido por).
   - `estoque_movimento_linha` e `estoque_movimento_item`: só da baixa da loja gravada NESTA transação (`xmin` igual ao
     `pg_current_xact_id()`: uma baixa de antes, de outro pedido ou do worker, não recebe linha). A linha só sai do em uso, ou
     é a passagem automática do guardado para o em uso; nunca de lote bloqueado nem de lote de outro item. O item do movimento
     só sai (quantidade e valor nunca sobem), sem valor informado nem custo estimado.
   - `estoque_item`: nasce vazio; muda só o total (quantidade e valor), e só pelo item do movimento da baixa desta transação
     (o antes mais a diferença dá o depois gravado nele); o último custo e o resto não mudam.
   - `estoque_reserva`: só a rodada ABERTA criada nesta transação (o "Pagar"), de um pedido online da loja, pelo autor técnico.
     `estoque_reserva_linha`: só da reserva feita nesta transação.
   - `estoque_reserva_fim`: só a reserva de um pedido online da loja (com o `loja_pedido` online), pelo autor técnico; solta,
     ou convertida na baixa desta transação da MESMA rodada (ou sem baixa, quando nada da rodada tem ficha que baixe).
2. **No fim da transação** (`loja_estoque_no_fim`, gatilho de restrição adiado; só lê): a baixa terminou ligada à rodada da
   chave, ENVIADA (estava aberta na gravação do movimento: o envio foi nesta transação) e com o `loja_pedido` online; cada
   passagem automática fecha em zero no lote e na área; o pedaço do saldo que a loja mexeu é igual à soma das linhas dele; a
   reserva só é convertida no envio desta transação (a rodada mudou agora para enviada, com a baixa dela) e só é solta com a
   cobrança do pedido encerrada (nenhuma "criando" nem "aguardando").

Com isso a loja só consegue BAIXAR estoque, e só dentro do envio do próprio pedido online ("na entrega" ou "fatura inteira";
as outras condições do envio continuam na 0182). O envio verdadeiro do balcão e o do worker (Pix e cartão) não passam por esses
gatilhos (outro papel). Os gatilhos adiados são de tabelas do estoque, gravadas antes de a rodada virar enviada: disparam antes
do da senha do balcão (o inventário de `senha-do-dia.teste.ts` não muda).

**Hipóteses (explícitas, reversíveis).**
- **S4-H1.** "Nesta transação" pelo `xmin`. A loja não usa SAVEPOINT nesses caminhos; uma linha gravada dentro de um SAVEPOINT
  teria outro `xmin` e seria recusada (falha alta, nunca silenciosa: um caminho novo assim fica vermelho nos testes).
- **S4-H2.** A loja só reserva no "Pagar" (a rodada nasce na mesma transação). Reservar de novo uma rodada antiga pela loja
  precisaria de outro adendo.

**Limites conhecidos (ficam para depois).**
- **L1.** Dentro do envio do próprio pedido online, a quantidade e o valor da baixa não são conferidos contra a ficha (o mesmo
  limite L1 da S1): a loja pode baixar a mais, ou com o valor zerado (o custo médio do que sobra sobe). E a baixa pode ser
  ZERO (revisão do PR 760, L2): a loja grava a baixa sem nenhuma linha (ou não baixa o item) e o pedido dela vai para a cozinha
  sem baixar o estoque. Nunca cria estoque. Fecha na S5 (a baixa e a reserva conferidas pela ficha).
- **L2.** A reserva do próprio "Pagar" pode ter linhas maiores do que a ficha pede (revisão do PR 760, L1): uma reserva gigante
  segura o livre para venda daquele item por até 1 hora (o teto da reserva), e o balcão para de vender o item nesse tempo (o
  supervisor pode liberar a venda sem saldo, como em qualquer falta). O pedido aparece na gestão. Fecha na S5.
- **L3.** A loja ainda muda o estado da cobrança de outro cliente (UPDATE em `loja_pagamento`; os gatilhos só recusam o "pago"):
  encerrando a cobrança, a reserva dele pode ser solta. É outra regra (a cobrança), fora daqui.
- **L4.** `estoque_reposicao_estado` e `estoque_reposicao_evento` (a avaliação da reposição que a baixa chama) continuam sem
  gatilho para a loja: ela poderia gravar uma situação falsa (um aviso de repor a menos ou a mais). Fica para a limpeza do UPDATE
  por coluna (limite da S3).
- O definitivo continua o mesmo da S1: o envio desses dois casos por função estreita (SECURITY DEFINER) ou pelo worker, tirando
  da loja o INSERT direto no estoque.
- **Risco (revisão do PR 760, L4).** O saldo de cada pedaço que a baixa da loja toca tem de ser igual à soma das linhas dele, e o
  total do item igual à soma dos saldos. Se um lote ficar diferente da soma por OUTRO motivo (um erro antigo, um conserto à mão
  no banco), toda baixa da loja que tocar aquele pedaço é recusada: a loja para de vender aquele item (o "Pagar" falha inteiro,
  sem gravar nem cobrar) até o estoque ser acertado. `conferirEstoque` mostra o pedaço diferente; o balcão continua vendendo.

**Revisão do PR 760 (30/12/2026), L3: a linha a mais.** O revisor provou que uma linha a mais de carne (-7 g) na baixa da
própria loja passava: o saldo só era conferido quando a loja o mudava. Agora, no fim da transação, para CADA linha gravada pela
loja: o pedaço do saldo dela é a soma das linhas dele, o item do movimento existe e é a soma das linhas do item no movimento, e o
total do item é a soma dos saldos dele. Teste: a linha de -7 g sozinha, só com o item do movimento, com o saldo e o item errado,
e com o saldo e o item certos mas sem o total, todas recusadas. Sabotagens: sem o saldo da linha e sem o total do item ficam
vermelhas; as duas do item do movimento (existir e ser a soma) ficam verdes sozinhas, porque o total do item só muda pelo item
do movimento (o gatilho da hora) e tem de bater com os saldos: são defesa a mais, sem teste que as deixe vermelhas sozinhas.

**Testes.** `packages/dominio/testes/loja-estoque-so-da-propria-baixa.teste.ts` (papéis reais `erp_loja` e `erp_worker`): os dois
cenários do revisor recusados e o envio do atendente depois baixa UMA vez pela ficha (repetir não baixa de novo); a chave certa
no próprio pedido online esperando o Pix recusada no fim e o worker baixa uma vez; a chave com o instante errado, a origem de
outro pedido, o motivo, o autor, a observação, sem assinatura e sem chave; a entrada inventada, o saldo (mais, menos, pedaço
novo) e o total do item (quantidade, valor, último custo) mudados direto; linha e item numa baixa já gravada (a do balcão, e a
do Pix confirmado pelo worker, com o MESMO autor técnico da loja: só o `xmin` recusa); dentro da baixa
montada à mão pela loja, a linha que entra no em uso, a do guardado positiva, o lote bloqueado, o lote de outro item, o item
do movimento que sobe e a passagem que não fecha em zero; a reserva do balcão (o atendente continua lançando), a de um pedido
online de antes, a linha numa reserva alheia; soltar, converter com um movimento qualquer, converter sem baixa e soltar com
outro autor a reserva do Pix de outro cliente, e a reserva do balcão; e os caminhos verdadeiros: o pagar na entrega pela loja
(do em uso e usando o guardado, com a passagem automática), a reserva convertida pela loja, o Pix confirmado pelo worker com a
reserva convertida, o Pix encerrado sem pagamento pela loja com a reserva solta. `packages/banco/testes/migracao-0208.teste.ts`:
ida (os 12 gatilhos, as 5 funções SECURITY DEFINER com o caminho fixo, sem EXECUTE para ninguém, todos com o WHEN da loja), volta
EXATA (todos os gatilhos e funções do esquema iguais aos de antes) e ida de novo. `ensaio-local.sh`: a loja tentando a baixa de
uma rodada que não é dela e soltando uma reserva que não é dela. Permissões dos papéis: nenhuma muda. Sabotagens, por cópia de
segurança, cada uma desfeita: 21 regras tiradas uma por vez (sem gatilho nenhum, a chave exata, a rodada aberta do pedido da loja,
o canal e o autor, as colunas a mais, o fim do movimento, o `xmin`, o formato da linha, o lote do mesmo item, o item do movimento,
o total do item, a passagem em zero, o saldo igual às linhas, a reserva da rodada criada agora, a linha da reserva, o pedido e o
autor no fim da reserva, a conversão pela baixa da mesma rodada e no envio, a cobrança encerrada para soltar): todas vermelhas,
menos uma condição repetida (a chave nula, que o EXISTS da rodada já recusava), que saiu do código.
Na primeira rodada dos testes da loja caiu a fatura inteira com combo (`loja-preco.teste.ts`): a reserva convertida sem baixa
(nada da rodada com ficha que baixe) era recusada; a regra foi corrigida (convertida sem movimento vale, conferida no fim).

## Adendo S5 (30/12/2026, migração 0211): a baixa e a reserva da loja conferidas pela ficha técnica (RC-01, RC-09)

**O furo (limites L1 e L2 da S4).** Condição: alguém executar SQL como a loja (`erp_loja`). Depois da 0208 a loja só mexe no
estoque na baixa e na reserva do PRÓPRIO pedido online, mas a quantidade não era conferida contra a ficha técnica:
- a reserva do "Pagar" podia ser gigante (segura o livre para venda do item por até 1 hora; o balcão para de vender o item, e
  o supervisor pode liberar a venda sem saldo);
- a baixa do envio podia ser ZERO (o pedido vai para a cozinha sem baixar o estoque) ou maior ou menor que a ficha.

**A correção.** O banco faz a conta da ficha, como o código faz, e confere no fim da transação (gatilhos de restrição adiados,
só para `current_user = 'erp_loja'`, funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém):
1. `loja_consumo_da_rodada(rodada)`: o que a ficha técnica da rodada pede do estoque, a mesma conta de `montarConsumo`
   (pedidos.ts), `consumosDasFichas` (fichas.ts) e `analisarFichas` (fichas-comum.ts), item vivo a item vivo:
   - as partes (no combo, o produto e o tamanho de cada opção escolhida; senão, o produto e o tamanho escolhido), vezes a
     quantidade do item, na área do tipo de produção do produto da parte; os adicionais escolhidos (a quantidade dele vezes a
     do item), na área do tipo do produto do item (no combo, nenhuma);
   - a ficha de cada parte (a do tamanho, se ele tem ficha ativa; senão, a do produto) e a do adicional. Sem ficha, ou com a
     "ficha pendente" do código (desligada, sem versão, com pendência anotada, sem itens, sem rendimento, item sem quantidade,
     ingrediente ou preparo desligado, preparo incompleto, circular ou com mais de 8 níveis, ou o que ela descreve fora do
     cardápio): sem baixa;
   - o consumo direto da versão atual (cada ingrediente ou preparo somado e dividido pelo rendimento) vezes as vezes do alvo, em
     fração EXATA; a área, sem a do alvo, é a do ingrediente (ou a do preparo no estoque, ou cozinha);
   - somado por item do estoque e área em fração exata e arredondado UMA vez em 4 casas, meio para cima (`q4DaFracao`); fica
     só o positivo. A escolha do item tem de ter preço no cardápio do delivery (`loja_preco_do_item`, 0078), como o código pede.
2. `loja_reserva_pela_ficha` (na reserva que a loja grava): as linhas são EXATAMENTE a conta (item, área e quantidade; nem a
   mais, nem a menos, nem zero).
3. `loja_so_o_proprio_baixa_pela_ficha` (na rodada que a loja manda para a cozinha, o mesmo evento dos outros adiados da rodada,
   antes da senha do balcão): as linhas de saída da baixa (sem a passagem automática, que fecha em zero pela 0208) são
   EXATAMENTE a conta; sem nada a baixar, sem baixa (e com algo a baixar, a baixa é obrigatória).

Vale para os caminhos em que a loja grava: o pagar na entrega (reserva e baixa), a fatura inteira do convênio (reserva e
baixa), o Pix e o cartão (a reserva; a baixa é do worker, outro papel), o combo e a troca de pontos do Clube (os prêmios são
itens comuns da rodada).

**Hipóteses (explícitas, reversíveis).**
- **S5-H1.** A conta usa a ficha de AGORA (a do fim da transação). Se a gestão salvar uma versão nova da ficha bem no meio de
  um "Pagar", o banco pode achar uma conta diferente da do código e recusar. Desde a revisão do PR 764 (L2), o "Pagar" tenta
  mais uma vez sozinho, numa transação nova, e a segunda tentativa já lê a ficha nova. Recusado de novo, nada é gravado nem
  cobrado, o cliente recebe "O cardápio mudou agora. Confira e toque em Pagar de novo." (409, nunca 500) e a gerência recebe o
  alerta `loja_online.ficha_divergente`, como o do preço divergente, só com os números dos produtos (nenhum dado do cliente).
  Nunca baixa errado em silêncio.
- **S5-H2.** O banco e o código têm de fazer a MESMA conta. Mudar a regra da baixa no código (pedidos.ts, fichas.ts,
  fichas-comum.ts) sem mudar a função do banco numa migração nova deixa os testes vermelhos (e, no ar, a loja pararia de
  vender o que muda). Registrado aqui e no cabeçalho da 0211.

**Limites conhecidos.**
- O totem (`erp_totem`) também reserva pelo código no papel dele; a 0211 vale só para a loja. Fica para a sondagem do totem.
- O detalhamento do consumo (`pedido_item_consumo`, que o cancelamento usa para devolver ao estoque) continua gravado pela loja
  sem conferência contra a ficha.
- "Fora do cardápio" e a escolha sem preço são defesa a mais: o preço do item (0078) já recusa o pedido nesses casos, então
  não há teste que os deixe vermelhos sozinhos.

**Testes.** `packages/dominio/testes/loja-baixa-e-reserva-pela-ficha.teste.ts` (papéis reais `erp_loja` e `erp_worker`):
1. **A conta do banco igual à do código.** Em cada caso, a reserva do Pix pela loja, a baixa do worker e a reserva e a baixa do
   pagar na entrega pela loja são iguais à conta do banco, com o número esperado escrito no teste. Os casos:
   - produto simples (2 unidades);
   - rendimentos 3 e 2 somados (1/3 + 1/3 + 1/2 da farinha = 116,6667, com denominadores diferentes);
   - tamanho com ficha própria e sem (cai na do produto);
   - adicional com ficha (2 x 3) e sem;
   - combo (a ficha do tamanho da opção e o suco na área do ingrediente);
   - preparo na ficha (o molho é o item do estoque); preparo incompleto, ficha com pendência e produto sem ficha (sem baixa);
   - a área do tipo de produção;
   - o meio exato (0,0001/3 + 0,0001/6 = 0,00005, que vira 0,0001).
2. **A loja invadida.** Uma conexão do próprio papel da loja reescreve o que o código lê das fichas, e o "Pagar" de verdade
   grava, consistente, a reserva ou a baixa errada. São recusados:
   - reservar x50 (no Pix e no pagar na entrega);
   - reservar zero;
   - reservar e baixar o que a ficha pendente não pede (a pendência some da leitura);
   - baixar zero;
   - baixar x2 e x0,5 no envio.
   Sem reescrever, a mesma conexão passa (o controle).

Sabotagens, por cópia de segurança, cada uma desfeita: 16 regras tiradas uma por vez. Ficaram vermelhas:
- sem a conferência da reserva; sem a da baixa;
- a conta sem dividir pelo rendimento, arredondando para baixo, ou somando frações sem o denominador comum;
- sem a ficha do tamanho; o adicional sem a quantidade do item; sem os adicionais; sem as partes do combo;
- sem a área do tipo; a área padrão sempre cozinha;
- sem a pendência anotada; sem conferir o preparo de dentro;
- a baixa obrigatória; a baixa e a reserva conferidas só num sentido.

Três ficaram verdes na primeira vez, e os testes foram reforçados:
- a soma sem o denominador comum dava certo no caso do meio exato: entrou a torta mais a meia (1/3 + 1/2);
- a baixa e a reserva conferidas só num sentido: o valor errado já caía no outro sentido, e faltava o item a mais. Entrou a
  ficha pendente lida como completa.

**Revisão do PR 764 (30/12/2026).**
- **L3:** o arredondamento ficou numa função só, `loja_fracao_em_q4`, com divisão INTEIRA (`div`) e vezes 0,0001. Antes era
  `floor(x / y)` e `/ 10000`: com denominador enorme (a soma de muitas frações), a divisão do numeric arredonda o quociente
  antes do floor e erra. Num caso logo abaixo do meio, `floor` dava 0,0004 e o certo é 0,0003. E com um quociente grande o
  `/ 10000` cortava as casas.
- **L1:** `montarConsumo` (pedidos.ts) foi exportada. `loja-ficha-conta-sorteada.teste.ts` compara a conta do código com a do
  banco em 200 rodadas sorteadas (semente fixa 20261230). O cardápio tem de tudo: rendimentos que não dividem exato, item
  opcional na ficha, preparo completo e incompleto, tamanho com e sem ficha, adicionais com e sem ficha, adicional de
  ingrediente de outra área, combo com adicionais, produto sem tipo, ficha pendente e produto sem ficha. Também compara o
  arredondamento com o do código em 500 frações sorteadas, de pequenas a enormes, positivas e negativas.
- **L2 e S5-H1:** a segunda tentativa do "Pagar", a frase ao cliente e o alerta da gerência (acima). O alerta é um tipo novo de
  aviso da loja: a conferência dos avisos da loja (`aviso_confere_loja`, 0198 e 0199) passa a aceitá-lo com o texto do código
  (`textoDaFichaDivergente`), os cargos da gerência, os produtos sem repetir e existindo. O resto da função fica letra por letra;
  a volta devolve a da 0199.
- **Testes:** a ficha errada só na primeira tentativa passa na segunda (o pagar na entrega com UMA reserva e UMA baixa, e o Pix),
  sem alerta. Os ataques da loja invadida, recusados nas duas tentativas, levam a frase, o motivo no registro (reserva ou
  baixa), o alerta com os produtos e nada gravado. O gatilho dos avisos recusa outro texto, produto repetido, inexistente ou
  nenhum.
- **Sabotagens, todas vermelhas:**
  - sem a segunda tentativa;
  - sem o alerta;
  - sem a frase (o erro do banco sobe);
  - o gatilho dos avisos sem o tipo novo;
  - o arredondamento com `floor(x / y)`, ou dividindo por 10000;
  - o ingrediente opcional que deixa de baixar;
  - o adicional sempre pela área do ingrediente;
  - no combo, o adicional pela área da parte (o item), e não pela do ingrediente.

`packages/banco/testes/migracao-0211.teste.ts`: ida, volta EXATA (todos os gatilhos e funções do esquema) e ida de novo.
`senha-do-dia.teste.ts`: o inventário dos adiados da rodada com o novo, no mesmo evento, antes da senha. Os caminhos da loja
(cartão, convênio com combo e tamanhos, Clube, mesa, entregas, totem) passam sem mudança. Permissões dos papéis: nenhuma muda.

## Adendo S6 (30/12/2026, migração 0213): a reserva do totem e o detalhamento do consumo da loja pela ficha técnica

**A sondagem do cancelamento (pedida antes de corrigir).** Pergunta: a loja invadida consegue fazer o cancelamento criar estoque?
Testado em PostgreSQL real, com o papel `erp_loja`, num pagar na entrega de 2 burgers de 150 g:
1. Gravar um consumo a mais (150 kg) no item, numa transação depois do envio: já era recusado ("A rodada já foi enviada: nada
   novo entra nela.", 23514).
2. A equipe não cancela item a item um pedido online: `cancelarItemEnviado` recusa ("a equipe não muda os itens nem o pagamento
   dele").
3. Gravar o detalhamento falso DENTRO do envio passava: exata 150000/1 no primeiro item e 150/1 no segundo. A S5 confere a baixa
   e a reserva, não o detalhamento. Mesmo assim, cancelando o pedido inteiro (`cancelarPedidoOnlinePago`, com o material
   servindo), a carne voltou exatamente ao que era antes do pedido (9400 → 9700 g). A devolução nunca passa do que a rodada
   tirou de cada lote; o detalhamento só reparte isso entre os itens da rodada.
**Resposta: não cria estoque.** Mas o detalhamento falso tinha dois efeitos:
- deixava errados a divisão entre os itens e os relatórios que leem `pedido_item_consumo` (custo por produto);
- uma fração com denominador zero ("x/0") impedia o cancelamento do pedido: a devolução parava em "Divisão por zero" e o pedido
  não era cancelado (revisão do PR 769).
A 0213 fecha os dois: o detalhamento só passa se for exatamente o da ficha, e a ficha nunca dá denominador zero (o rendimento é
maior que zero).

**Os furos fechados aqui.**
- **Totem:** ele reserva no "Pagar" pelo código, no papel dele (`erp_totem`), e a 0211 só conferia a reserva da loja. Invadido, o
  totem reservava a mais (o balcão parava de vender o item por até 25 minutos) ou zero.
- **Detalhamento do consumo:** gravado pela loja no envio sem conferência. O totem não grava o detalhamento (não tem a
  permissão); o worker e a gestão gravam pelo código, em outro papel.

**A correção.**
1. `loja_consumo_do_item(item)`: o detalhamento que a ficha pede para UM item, linha por linha, como o código grava
   (montarConsumo):
   - cada alvo (a parte, a parte do combo, o adicional) com a ficha e a versão dele;
   - ou "sem_ficha", quando ele não tem ficha;
   - ou "ficha_pendente", com a ficha e sem a versão;
   - cada ingrediente ou preparo do consumo direto, com a área, a fração exata reduzida (`exata`) e a quantidade arredondada.
2. `loja_consumo_da_rodada` (0211) passa a somar desse detalhamento. É uma conta só para a baixa, a reserva e o detalhamento.
3. `loja_so_o_proprio_consumo_pela_ficha` (gatilho adiado no `pedido_item_consumo`, só para a loja): as linhas que a loja grava para o
   item são EXATAMENTE as da ficha, com `EXCEPT ALL` nos dois sentidos (nem linha a menos, nem a mais, nem repetida). O motivo da
   ficha pendente fica de fora, porque é o texto da pendência.
4. `totem_reserva_pela_ficha` (gatilho adiado na `estoque_reserva`, só para o totem): a mesma conferência da reserva da loja.
5. A recusa do detalhamento e a do totem entram no `fichaNaoConferiu`. O "Pagar" da loja e o do totem tentam mais uma vez
   sozinhos, numa transação nova. Recusados de novo:
   - o cliente recebe "O cardápio mudou agora. Confira e toque em Pagar de novo." (409);
   - a loja grava o alerta da gerência; o totem não grava avisos (nem tem a permissão), fica o registro, sem dado do cliente;
   - nada é gravado.

**Ordem no fim da transação.** O detalhamento é gravado antes da baixa. Por isso, com a ficha lida errada no envio, a primeira
recusa passa a ser a do consumo. A conferência da baixa (0211) continua testada pelo ataque que grava o detalhamento certo e a
baixa sem linhas.

**Limites.**
- A conta continua a do código (S5-H2): mudar `montarConsumo` pede mudar `loja_consumo_do_item` numa migração nova. O teste
  sorteado compara as duas, agora também linha por linha do detalhamento.
- **O motivo da "ficha pendente" não é conferido** (revisão do PR 769, L3). É texto livre de até 500 caracteres (a pendência que o
  código escreve), fica fora da comparação e não afeta o estoque: a linha pendente não baixa, não reserva e não devolve nada.

**Revisão do PR 769 (30/12/2026).** A revisão sorteou 3550 rodadas, sem nenhuma diferença.
- **L1 (desempenho):** a conferência do detalhamento sai logo quando a linha não é a de maior número do item. Assim ela roda uma vez
  por item, e uma linha a mais gravada depois na mesma transação vira a de maior número e confere tudo de novo. Na revisão, um
  carrinho de 30 linhas caiu de 1248 ms para 682 ms.
- **L2 (alerta do totem):** a função estreita `totem_ficha_divergente_avisar(token, produtos)`, no modelo de
  `totem_chamado_abrir`:
  - grava em nome do totem o aviso `totem.ficha_divergente` para a gerência;
  - recebe só os números dos produtos (de 1 a 100, sem repetir, existindo), nenhum dado do cliente;
  - grava no máximo um aviso por hora por unidade;
  - é SECURITY DEFINER, com o caminho fixo, e só `erp_totem` executa (`papeis-regras.ts` e `ensaio-local.sh`).
  O "Pagar" do totem chama essa função quando a segunda tentativa falha.
- **L3:** o motivo da ficha pendente (acima).
- **Conferência do PR 769:**
  - `totem_ficha_divergente_avisar` só grava em READ COMMITTED; fora dele devolve `false` e não grava. Em REPEATABLE READ, 5
    transações ao mesmo tempo gravaram 5 avisos, porque cada uma não via o aviso das outras depois da trava.
  - A saída antecipada da conferência do consumo depende do `FOR SHARE` na rodada em `pedido_so_no_envio` (0031). Quem tirar
    essa trava abre o furo de duas transações ao mesmo tempo gravarem consumo no mesmo item, cada conferência passando sozinha.
    Isso está escrito também no comentário da 0213.
  - Teste: em REPEATABLE READ e em SERIALIZABLE devolve `false` e não grava nada. Sabotagem (sem a condição do isolamento):
    vermelha.
- **Testes:**
  - o alerta do totem no ataque x50;
  - um por hora (o segundo, também de outro totem da unidade, não grava; passada a hora, grava);
  - token inválido, produto repetido, inexistente ou nenhum não gravam;
  - a loja, a gestão e o worker recebem "permission denied";
  - o "x/0" da loja é recusado e nada é gravado.
- **Sabotagens, vermelhas:** a conferência do consumo saindo na linha de maior número (o contrário do certo); sem o limite por
  hora; sem a chamada do alerta no totem.

**Testes.**
- `packages/dominio/testes/loja-consumo-e-totem-pela-ficha.teste.ts` (papéis reais da loja e do totem):
  - o detalhamento do pagar na entrega de verdade passa;
  - o x1000 no primeiro item é recusado nas duas tentativas, com a frase, o alerta e nada gravado;
  - cada linha gravada duas vezes é recusada;
  - gravar depois do envio já era recusado;
  - o consumo inventado numa transação montada à mão é recusado;
  - o cancelamento do pedido inteiro devolve exatamente a baixa;
  - a reserva de verdade do totem passa; a x50 é recusada nas duas tentativas, com a frase e nada gravado; errada só na
    primeira tentativa, passa na segunda.
- `loja-baixa-e-reserva-pela-ficha.teste.ts`: os ataques que leem a ficha errada no envio agora caem no consumo; entrou o da
  baixa sem linhas com o detalhamento certo (cai na baixa).
- `loja-ficha-conta-sorteada.teste.ts`: as 200 rodadas também comparam o detalhamento linha a linha.
- `packages/banco/testes/migracao-0213.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 10, todas vermelhas:
- sem a conferência do consumo;
- o consumo conferido só num sentido;
- `EXCEPT` sem o `ALL`;
- sem a reserva do totem;
- a fração sem reduzir;
- sem a linha sem ficha;
- sem a linha da ficha pendente;
- o totem sem a segunda tentativa;
- a recusa do totem fora do `fichaNaoConferiu`;
- o consumo fora do `fichaNaoConferiu`.

## Adendo S7a (30/12/2026, migração 0215): a loja só muda a cobrança do próprio cliente (o limite L3 da S4)

**O furo, reproduzido em PostgreSQL real com o papel `erp_loja`.** A loja encerrava a cobrança online de OUTRO cliente com
`UPDATE loja_pagamento SET estado = 'falhou'`, no Pix dele ainda esperando o pagamento. O gatilho da 0175 só recusava "pago",
"a devolver" e "devolvido". Com a cobrança encerrada:
- a S4 deixava soltar a reserva;
- o fim 'cancelado' do pedido também passava;
- quando o cliente pagava, o pedido não ia para a cozinha.
O worker cria a devolução quando confere a cobrança encerrada (veja abaixo), mas o cliente ficava sem o pedido.

**A correção.** A loja só muda a cobrança de um pedido cujo link ela tem NESTA transação. Isso vale para o estado, o motivo, o
fim, o txid, o copia e cola e a validade.
- Todo encerramento que a loja faz acontece dentro do "Pagar": o Pix que o provedor não gerou, o cartão recusado, o cartão
  incerto e a passagem a "aguardando". Ali o código tem o segredo do link que acabou de criar.
- O código põe o segredo na transação (`comOLinkDoCliente`, que faz `set_config('erp.loja_link', segredo, true)` e vale só até o
  fim dela).
- O gatilho `loja_pagamento_so_do_proprio_link` (BEFORE UPDATE, só para `erp_loja`, SECURITY DEFINER com o caminho fixo) confere
  que o sha256 de `loja-acompanhar:` mais o segredo, o mesmo `resumoDoSegredo` de loja-acompanhar.ts, é um link daquele pedido.
- O banco só guarda o resumo. A loja invadida não tem o segredo dos outros clientes; só um processo da loja invadido em memória
  veria os pedidos que estão sendo feitos naquele instante.
- O que o worker faz (o vencido, o sem confirmação, a conferência) e o que o totem faz gravam em outro papel e não mudam.
- O pedido da conferência (`conferir_pedido_em`) continua livre: ele só pede ao worker que consulte o provedor.
- O nome do gatilho vem depois dos outros da cobrança: as recusas deles (o "pago" pela loja, a transição que não existe, o txid
  já gravado) continuam aparecendo primeiro.

**O link também só nasce do próprio pedido (achado ao montar os testes).** A loja inseria um link seu (o resumo de um segredo
que ela escolhia) em QUALQUER pedido online e, com esse link, passava pela regra acima. Agora o gatilho
`loja_pedido_link_so_para_o_proprio` (BEFORE INSERT, só para `erp_loja`) só aceita o link:
- do pedido que a loja grava nesta transação (o "Pagar");
- do pedido da chave do carrinho que a loja tem nesta transação (o "Pagar" repetido, com a mesma chave e o mesmo corpo; o código
  põe `erp.loja_chave`, e o banco confere por `loja_chave_resumo`);
- de um pedido da conta da sessão que a loja tem nesta transação (o "Acompanhar" da lista da conta; o código põe
  `erp.loja_sessao`, e o banco confere por `loja_sessao_da_conta`).
A chave do carrinho e a sessão ficam só no aparelho do cliente; o banco guarda o resumo.

**O cliente nunca fica sem o pedido e sem a devolução (conferido).** Para a cobrança já encerrada (um caso de antes da 0215, ou
uma corrida) que o banco disser paga, já havia dois caminhos:
- o worker confere as encerradas do Pix (a janela de `encerradasMinutos`, e enquanto o banco não responder depois da validade)
  e leva a cobrança a "a devolver", com a devolução criada;
- o aviso assinado do banco faz o mesmo.
Os dois estão testados. Nada novo foi preciso.

**Testes.** `packages/dominio/testes/loja-cobranca-so-do-proprio.teste.ts` (papéis reais `erp_loja` e `erp_worker`):
- **O ataque:** encerrar o Pix de outro cliente é recusado sem link, com o link de outro pedido, com um segredo inventado, com
  o segredo vazio e com o link posto numa transação anterior. O vencido, o motivo e o fim também são recusados. A reserva não é
  solta. O cliente paga e o pedido vai para a cozinha.
- **O encerramento pela loja sem o link** (o código de antes): recusado.
- **Os caminhos de verdade:** o Pix gerado (aguardando, com o txid); o pedido da conferência sem link; o Pix que o provedor não
  gerou (falhou pela loja com o link, a reserva solta e o pedido cancelado); o vencido pelo worker.
- **A devolução:** a cobrança encerrada que o banco diz paga vira devolução, pelo worker e pelo aviso assinado.
- **O link:** a loja não cria um link dela no pedido de outro cliente: sem nada, com uma chave de carrinho que não é a do pedido
  ou com uma sessão que não existe, recusado. Sem o link, não muda a cobrança. Com a chave de verdade, o link nasce.
- `loja-pago-so-provedor.teste.ts` (a saída sem dinheiro com o link) e `loja-preco-revisao.teste.ts` (o ataque monta o próprio
  pedido e o link dele, para medir a recusa do "pago") foram ajustados.
- `loja-estoque-so-da-propria-baixa.teste.ts` e `loja-convenio.teste.ts` passam o link no encerramento pela loja.
- `packages/banco/testes/migracao-0215.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 9, todas vermelhas:
- sem a conferência do link;
- o link de qualquer pedido valendo na cobrança;
- só o estado conferido;
- o Pix gerado sem o link;
- o Pix não gerado sem o link;
- o link de qualquer pedido aceito na inserção;
- qualquer chave de carrinho valendo;
- o "Pagar" repetido sem a chave;
- o link da conta sem a sessão.

**Limites.**
- O processo da loja invadido em memória vê os segredos dos pedidos em andamento naquele instante; isso é inerente a quem
  atende o cliente.
- **Entrar na conta da vítima** (revisão do PR 773, L2; corrigido na revisão da 2ª rodada): a própria loja invadida, sabendo
  só o e-mail do cliente, gera o código de entrada (ela sorteia e grava o código em `cliente_codigo`), entra na conta dele e
  ganha uma sessão de verdade. Com ela, pela regra do "Acompanhar" da lista da conta, cria um link dos pedidos daquela conta e,
  com o link, encerra a cobrança deles. Para o banco, quem entrou é o próprio cliente. É um limite do papel da loja, AINDA
  ABERTO: o M1 da revisão do PR 470 (acima, "entrar com um e-mail conhecido"), cuja solução é o worker sortear e enviar o
  código. Vale só para quem tem conta (o convidado não tem sessão) e só com o e-mail dele. A 0215 não muda isso.
- Os passos seguintes da S7 estão em PRs separados (uma regra crítica por PR): a reposição (S7b, 0216), o UPDATE por coluna
  da loja (S7c, 0217) e o alarme de sequência (S7d).

### Revisão do PR 773 (30/12/2026): o fim do pedido, a implantação e o limite da conta

**B1, a outra porta: o fim do pedido.** Com a cobrança travada, o mesmo ataque ainda passava por `pedido_fim`: como `erp_loja`,
`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (<pedido de outro cliente>, 'cancelado', <autor da loja>)` era aceito
com a cobrança ainda "aguardando" (um INSERT só cancelava vários pedidos). O cliente pagava e não recebia o pedido.
- **Correção (na própria 0215):** o gatilho `loja_pedido_fim_sem_cobranca_aberta` (BEFORE INSERT em `pedido_fim`, só para
  `erp_loja`, SECURITY DEFINER com o caminho fixo) recusa o fim de um pedido com cobrança em "criando" ou "aguardando", linha
  por linha. O encerramento de verdade muda a cobrança antes (com o link) e continua passando.
- **Testes** (em `loja-cobranca-so-do-proprio.teste.ts`): o Pix esperando (recusado; o cliente paga e o pedido vai para a
  cozinha); o cartão esperando a operadora (recusado); dois Pix e um cartão num INSERT só (recusado, nenhum termina, e de novo
  depois de encerrar um deles de verdade); o encerramento de verdade continua cancelando.
- **Sabotagens, vermelhas:** sem a conferência (os 3 testes do ataque caem: era o furo); só "criando" conferido (idem).

**A procura de outros caminhos parecidos** (sondagem com o papel `erp_loja`, cada ataque numa transação com
`SET CONSTRAINTS ALL IMMEDIATE`, desfeita no fim; um Pix de outro cliente esperando, um Pix pago e um cartão esperando):
- **Já recusados:** soltar a reserva; o pagar na entrega no Pix de outro; o Pago (Pix ou fatura) no pedido de outro; o estorno
  do Pago de outro; o ticket, a rodada enviada ou cancelada e o item zerado; o pedido mudado; um contato ou uma cobrança nova no
  pedido de outro (a chave única); o valor, o provedor, a consulta e o pagamento da cobrança; o pedido online mudado.
- **Aceito e sem efeito no destino:** o pedido da conferência (`conferir_pedido_em`) do pedido de outro: só pede ao worker que
  consulte o provedor agora.
- **Aceitos, para decidir (fora deste PR, uma regra por PR):**
  - `pedido_item_para_quem`: a loja grava "outra" (para outra pessoa) no item do pedido de outro cliente. É a marcação de
    para quem é o item quando a conta tem alergia: muda o que a cozinha lê sobre aquele item.
  - `cliente_conta_fim`: a loja encerra (apaga) a conta de outro cliente; os gatilhos da exclusão rodam (os carrinhos do
    Clube e os códigos).
  - `cliente_funcionario_fim`: a loja desliga o vínculo de funcionário de outro cliente (ele perde o desconto).
  - `mesa_sessao_evento`: a loja grava "encerrou" e "removida" na sessão da mesa de outro cliente (ele sai da comanda), sem o
    segredo daquela sessão.
  - `clube_membro_fim` e `cliente_convenio_fim`: o mesmo formato (só inserção, sem gatilho da loja); não deu para provar na
    sondagem (sem membro nem pedido de convênio de teste), mas nada no banco segura.

**L1, implantação.** Com a 0215 no banco, a loja antiga para de gerar Pix e cartão (e o "Pagar" repetido e o "Acompanhar" da
lista da conta falham). A loja nova sobe junto com a migração; se a loja voltar para a versão antiga, rode a volta da 0215 (o
`migrar` antigo não desfaz migração). Escrito na skill `publicar`, com a 0211 e a 0213, que não têm esse efeito (a loja e o
totem antigos gravam o mesmo que o banco confere).

**L2:** o limite de entrar na conta da vítima, acima. **L3:** o comentário de `pedirConferencia` voltou para cima dela.
## Adendo S8a (30/12/2026, migração 0221): a loja só marca "para quem" no item do próprio pedido (alergia)

**O furo, achado na sondagem da revisão do PR 773 e reproduzido em PostgreSQL real com o papel `erp_loja`.** A loja gravava
`pedido_item_para_quem` 'outra' no item do pedido online de OUTRO cliente enquanto a rodada dele esperava (o Pix sem pagar).
- A 0102 só recusava depois do envio à cozinha; a 0112 só conferia que o item é de um pedido da loja online, de qualquer cliente.
- 'outra' diz à cozinha que o item é para outra pessoa: o alerta de alergia do membro do Clube não vai com ele.
- O item fica sem a escolha quando a conta não tinha alergia no "Pagar" (ou é convidado) e o membro registra a alergia antes de
  pagar. Com a escolha "titular" já gravada, a chave única do item segura.
Mexe com a segurança de quem come: por isso a S8 começa por aqui.

**A correção.** O gatilho `pedido_item_para_quem_so_do_proprio` (BEFORE INSERT, só para `erp_loja`, função
`loja_para_quem_so_do_proprio`, SECURITY DEFINER com o caminho fixo) só aceita a escolha do item de um pedido online que a loja
grava NESTA transação (o `loja_pedido` com o `xmin` da transação; a loja não muda `loja_pedido`, então é a linha inserida agora).
- O "Pagar" grava o `loja_pedido` e logo depois as escolhas, na mesma transação: continua passando.
- A escolha pela mesa continua pelas funções do banco (`clube_mesa_para_outra`, com o segredo da mesa e o da conta), que gravam
  no papel do dono e não passam por este gatilho.
- O nome vem depois dos gatilhos da 0102 e da 0112: as recusas de antes (depois do envio, fora da loja online) continuam
  aparecendo primeiro.

**Testes** (`packages/dominio/testes/clube-alergias.teste.ts`, papéis reais da loja e da gestão):
- o ataque: um membro sem alergia no "Pagar" registra a alergia antes de pagar; 'outra' no item dele é recusado; pago, a
  cozinha mostra "ALERGIA: glúten" no item;
- vários itens de dois clientes (convidado e conta) num INSERT só: recusado, nenhum marcado; os dois pagam normalmente;
- os caminhos de verdade (o "para outra pessoa" no "Pagar", o alerta na cozinha, a escolha pela mesa) seguem nos testes que já
  existiam (clube-alergias, clube-mesa).
- `packages/banco/testes/migracao-0221.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 2, vermelhas: sem o "desta transação" (a regra da 0112 sozinha: os 2
testes do ataque caem, era o furo); sem a conferência.

**Implantação.** Só gatilho novo, sem mudar permissão nem código: a loja antiga e a nova gravam a escolha do mesmo jeito,
entram em qualquer ordem. A volta reabre o furo: só com a confirmação do responsável.

## Adendo S8b (30/12/2026, migração 0222): a loja só encerra vínculo do próprio cliente

**O furo, achado na sondagem da revisão do PR 773 e reproduzido em PostgreSQL real com o papel `erp_loja`.** A loja gravava o
fim de um vínculo de QUALQUER cliente, só pelo número. As quatro tabelas são só de inserção e não tinham regra para a loja:
- `cliente_conta_fim`: a conta de outro cliente encerrada (os gatilhos da exclusão rodam: os carrinhos do Clube e os códigos);
- `cliente_funcionario_fim`: o desconto de funcionário de outro desligado;
- `clube_membro_fim`: outro cliente fora do Clube. **Afeta a alergia** (achado A1 da revisão do PR 777, provado): o alerta de
  alergia da cozinha é lido na hora, do membro ativo; com o fim gravado, o alerta daquele cliente some na hora, até no pedido
  que já está na cozinha. Um comando só (`INSERT ... SELECT` de todos os membros com motivo 'cliente') tirava o alerta de
  todos;
- `cliente_convenio_fim`: o convênio de outro desligado.

**A correção, uma regra só para as quatro** (função `loja_vinculo_so_do_proprio`, SECURITY DEFINER com o caminho fixo; um
gatilho BEFORE INSERT em cada tabela, só para `erp_loja`): a loja só encerra vínculo do cliente da sessão da conta que ela tem
NESTA transação.
- O código põe o segredo da sessão na transação (`comASessaoDaConta`, `set_config('erp.loja_sessao', segredo, true)`, o mesmo
  nome da 0215), e o banco confere pelo resumo (sha256, como `loja_sessao_da_conta`) que a sessão é da conta dona do vínculo e
  ainda vale.
- Na exclusão da conta (LGPD), o código apaga os dados e encerra as sessões antes de gravar o fim: por isso vale também a sessão
  encerrada NESTA transação, conferida pela hora (`encerrada_em = now()`, a hora da transação, que a exclusão grava). A
  encerrada em outra transação não vale. Não pelo `xmin` (revisão do PR 778, L1): um `UPDATE cliente_sessao SET encerrada_em =
  encerrada_em` renovava o `xmin` de uma sessão encerrada antes e a fazia valer de novo.
- Os caminhos que passaram a pôr a sessão: a exclusão da conta, desligar o funcionário, desligar o convênio (os dois agora numa
  transação) e sair do Clube.
- As funções do banco que encerram vínculo (o código de funcionário usado em outra conta, a troca do Clube, a exclusão dos
  vínculos e do Clube na conta apagada) gravam no papel do dono e não passam por esta regra. A gestão (`erp_app`) também não.

**Testes** (`packages/dominio/testes/loja-vinculo-so-do-proprio.teste.ts`, papel real da loja; a conta com os quatro vínculos:
o Clube e o pedido de convênio pelos caminhos de verdade, o funcionário como dado de teste):
- os quatro fins de outro cliente: recusados sem sessão, com a sessão de OUTRA conta, com um segredo inventado e com o vazio;
- duas contas num INSERT só (com a sessão de uma delas): recusado, nenhuma termina;
- a sessão da vítima encerrada em outra transação: recusada; e "renovada" nesta transação com `SET encerrada_em = encerrada_em`
  (o ataque da revisão do PR 778): recusada;
- o A1 (em `clube-alergias.teste.ts`): com um pedido de um membro com glúten já na cozinha, o fim de TODOS os membros num
  comando só, sem sessão e com a sessão de outra conta, é recusado, e o cartão da cozinha continua com "ALERGIA: glúten";
- o próprio cliente desliga o funcionário e o convênio e sai do Clube: os três fins gravados;
- a exclusão da conta pelo próprio cliente (LGPD) continua: a conta termina, o Clube sai junto e os vínculos são apagados.
- Clube, cliente, LGPD, convênio e papéis da loja: verdes.
- `packages/banco/testes/migracao-0222.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 7, vermelhas: sem a conferência; sem a conta dona (qualquer sessão
válida); a sessão encerrada a qualquer hora; a sessão encerrada "nesta transação" pelo `xmin` (o L1); a exclusão sem a sessão na transação; sair do Clube sem a sessão; sem o gatilho no
`clube_membro_fim` (o A1: o alerta de glúten some do pedido na cozinha).

**Implantação.** Muda o código da loja junto: com a 0222 no banco, a loja antiga não consegue desligar o funcionário, o
convênio, sair do Clube nem apagar a conta (o banco recusa; nada é gravado). A loja nova sobe junto com a migração (como a
0215). Se a loja voltar para a versão antiga, rode a volta da 0222.

## Adendo S8c (30/12/2026, migração 0223): na mesa, a loja só grava o evento do próprio celular

**O furo, achado na sondagem da revisão do PR 773 e reproduzido em PostgreSQL real com o papel `erp_loja`.** A loja gravava em
`mesa_sessao_evento` qualquer evento na sessão do celular de OUTRO cliente na mesa, só pelo número da sessão, sem o segredo dele:
- 'encerrou': a parte dele travava, como se tivesse pedido para confirmar com o atendente;
- 'removida' (com um `por` qualquer da equipe): ele saía da comanda e não pedia mais.
A tabela é só de inserção e não tinha regra para a loja.

**A correção.** O gatilho `mesa_sessao_evento_so_do_celular` (BEFORE INSERT, só para `erp_loja`, função
`loja_mesa_so_com_o_segredo`, SECURITY DEFINER com o caminho fixo):
- direto, a loja só grava os eventos que o celular grava: 'encerrou' ("Confirmar com o atendente") e 'chamou' ("Chamar o
  atendente"), sem `por`;
- só na sessão cujo segredo ela tem NESTA transação. O código põe o segredo do celular na transação (`comOSegredoDoCelular`,
  `set_config('erp.loja_mesa', segredo, true)`), e o banco confere pelo resumo (o mesmo sha256 de mesa-qr.ts) que é o daquela
  sessão.
- 'removida', 'voltou', 'enviado' e 'atendido' são da equipe, na gestão (outro papel), e não mudam. O chamado sem ter entrado na
  mesa não grava evento e continua.

**O item da mesa (achado A2 da revisão do PR 777).** A loja também mudava o item do celular de OUTRO cliente na rodada aberta:
apagava a observação ("alergia a amendoim") antes do envio, mudava a quantidade e a escolha (os adicionais vão nela), tirava o
item e lançava item em nome dele. A 0182 só conferia que a sessão é daquela mesa. O gatilho `pedido_item_vem_do_proprio_celular`
(BEFORE INSERT OR UPDATE em `pedido_item`, só para `erp_loja`, função `loja_mesa_item_so_do_dono`): no pedido da mesa, a loja só
lança, muda ou tira o item da sessão cujo segredo ela tem nesta transação (na mudança, o dono de antes; o item do atendente, sem
celular, nunca). O código põe o segredo uma vez, em `travarDoCelular` (tudo o que o celular grava passa por ela). A gestão (o
atendente) grava em outro papel; as funções do Clube na mesa, no papel do dono. O nome vem depois de `pedido_item_trava`: "a
rodada já foi enviada" continua aparecendo primeiro.

**Testes** (`packages/dominio/testes/loja-mesa-so-com-o-segredo.teste.ts`, papel real da loja, a mesa aberta pelo atendente e
dois celulares):
- 'encerrou' e 'chamou' na sessão do outro, sem o segredo, com o do outro celular, inventado ou vazio: recusados; a vítima
  continua pedindo;
- os eventos da equipe nunca pela loja, nem com o segredo certo; 'encerrou' com um `por` também não;
- duas sessões num INSERT só (com o segredo de uma): recusado, nenhum evento;
- o A2, um teste para cada: a observação "alergia a amendoim" apagada, a quantidade, a escolha (com os adicionais) e o item
  tirado no item do outro celular, sem o segredo e com o do outro: recusados, nada muda; um item lançado em nome do outro:
  recusado;
- os caminhos de verdade: chamar e confirmar com o atendente pelo próprio celular, chamar sem ter entrado, a equipe tira o
  celular da mesa; o dono muda e tira o próprio item.
- `loja-so-envia-o-proprio.teste.ts`: os ataques da 0182 na mesa (o preço, a sessão de outra mesa) rodam com o segredo do
  próprio celular, para continuar medindo a 0182; o item do atendente agora para antes, na 0223.
- Mesa, Clube na mesa e os avisos da loja: verdes.
- `packages/banco/testes/migracao-0223.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 15, vermelhas.
- O evento: sem a conferência; sem o segredo (só o tipo); o segredo de qualquer sessão; qualquer tipo; confirmar sem o
  segredo; chamar sem o segredo.
- O item (A2): sem a conferência; só na inserção (a mudança livre); só na mudança (a inserção livre); o segredo de qualquer
  sessão; a mudança sem conferir a observação, a quantidade, a escolha ou o item tirado (uma de cada vez, cada uma derruba só
  o teste dela); o celular sem o segredo na transação.

**Revisão do PR 781 (aprovado; L1 e L2 antes de juntar, na própria 0223).**
- **L1:** o nome do item (`cliente`) tem de ser o do próprio celular (o nome dele ou "Cliente N", como o código grava). Antes,
  com o próprio segredo, a loja lançava 5 pratos em nome de "Vítima Fictícia". Teste e sabotagem (qualquer nome: vermelho).
- **L2:** o celular tirado da mesa (evento 'removida') e a mesa fechada (o fim do pedido) não lançam nem mudam item, nem o
  próprio. Teste e sabotagens (sem a conferência do 'removida', sem a da mesa fechada: vermelhas).
- O comentário da volta diz agora os dois gatilhos e as duas funções.
- O L3 (celulares falsos em `mesa_sessao`, que enchem a mesa até o limite) vira a S8f (migração 0228).

**Implantação.** Muda o código da loja junto: com a 0223 no banco, a loja antiga não grava o "Confirmar com o atendente" nem o
"Chamar o atendente" de quem está na mesa, nem lança, muda ou tira item pelo celular (o banco recusa; nada é gravado). A loja nova sobe junto com a migração (como a 0215 e
a 0222); se a loja voltar para a versão antiga, desfaça só a 0223 à mão, com a receita da 0215 na skill `publicar`.

## Adendo S8d (31/12/2026, migração 0226): a loja só encerra a sessão da conta do próprio cliente

**O furo, achado na revisão do PR 778 e reproduzido em PostgreSQL real com o papel `erp_loja`.** A loja encerrava a sessão da
conta de OUTRO cliente (`UPDATE cliente_sessao SET encerrada_em = ...`, só pelo número) e escolhia a hora, até no passado; a
0133 só deixava gravar o fim uma vez. Com a sessão encerrada, o Clube do celular dele na mesa deixa de valer, e o alerta de
alergia daquele cliente some do item da mesa, mesmo já na cozinha (provado: com a regra desligada, o "ALERGIA: glúten" do
cartão some).

**A correção.** O gatilho `cliente_sessao_so_encerra_com_o_segredo` (BEFORE UPDATE em `cliente_sessao`, só para `erp_loja`,
função `loja_sessao_so_com_o_segredo`, SECURITY DEFINER com o caminho fixo; o nome vem depois do `cliente_sessao_so_encerra` da
0133, cuja recusa continua a primeira):
- a loja só muda a sessão de uma conta cuja sessão ela tem NESTA transação: o código põe o segredo da sessão do aparelho
  (`comASessaoDaConta`, `erp.loja_sessao`, o mesmo da 0215 e da 0222), e o banco confere pelo resumo que é da mesma conta e
  ainda vale, ou terminou nesta transação (`encerrada_em = now()`);
- a hora do fim é a do banco (`now()`, a da transação), nunca a que a loja mandou.
- Os caminhos de verdade põem o segredo: sair deste aparelho e sair de todos (agora numa transação), a sessão anterior do
  aparelho ao entrar de novo, e a exclusão da conta (já pela S8b).

**Testes.**
- `packages/dominio/testes/loja-sessao-so-com-o-segredo.teste.ts` (papel real da loja):
  - encerrar a sessão de outro cliente sem segredo, com o de outra conta, inventado ou vazio: recusado;
  - várias contas num comando só: recusado;
  - a hora no passado, com o segredo certo: grava a hora da transação;
  - os caminhos de verdade: sair deste aparelho, sair de todos, entrar em outra conta no mesmo aparelho, apagar a conta.
- `clube-mesa.teste.ts`: o prato da Ana (glúten) já na cozinha; encerrar a sessão dela com a hora no passado, sem o segredo
  dela e com o de outra conta, é recusado, e o alerta continua.
- `packages/banco/testes/migracao-0226.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 7, vermelhas:
- sem a conferência (o alerta da mesa some);
- o segredo de qualquer conta;
- a hora que a loja mandar;
- sair deste aparelho sem o segredo;
- sair de todos sem o segredo;
- entrar de novo sem o segredo da sessão anterior;
- a mesma sem a conferência, no teste da mesa.

**Implantação.** Muda o código da loja junto: com a 0226 no banco, a loja antiga não consegue sair da conta nem entrar em outra
conta no mesmo aparelho (o banco recusa; nada é gravado). A loja nova sobe junto com a migração; se a loja voltar para a versão
antiga, desfaça só a 0226 à mão, com a receita da 0215 na skill `publicar`.

## Adendo S8e (31/12/2026, migração 0227): a loja só grava em nome do próprio cliente

**O furo, achado na revisão do PR 778 e provado em PostgreSQL real com o papel `erp_loja`** (cada um aceito antes; o teste do
ataque fica vermelho com a regra desligada). A loja gravava, só pelo número, em nome de OUTRO cliente:
- `cliente_aceite`: um consentimento (LGPD) que ele não deu (as alergias, as ofertas);
- `cliente_evento`: um registro da conta dele que ele não fez;
- `cliente_convenio_pedido`: um pedido de vínculo com convênio em nome dele;
- `clube_ofertas_inscricao_fim`: o fim das ofertas no celular dele;
- `loja_aviso_inscricao_fim`: o fim dos avisos do pedido dele.

**A correção, a mesma regra da S8b** (função `loja_em_nome_do_proprio_cliente`, SECURITY DEFINER com o caminho fixo; um gatilho
BEFORE INSERT em cada tabela, só para `erp_loja`):
- a loja só grava estas linhas para a conta da sessão cujo segredo ela tem NESTA transação (`erp.loja_sessao`; a sessão vale,
  ou terminou nesta transação, `encerrada_em = now()`);
- o aviso do pedido tem dono pelo pedido: também vale o segredo do link dele nesta transação (`erp.loja_link`, da 0215). É assim
  que o "Parar os avisos" da página do pedido funciona, também para o convidado.
- As funções do banco que gravam essas linhas rodam no papel do dono, e o gatilho não as vê. Por isso cada uma confere o segredo
  por conta própria: o entrar recebe o segredo da sessão; o descadastro das ofertas (`clube_ofertas_descadastrar`) recebe o
  código do aviso (o do link "não quero mais", não a sessão); e a entrada no Clube (`clube_entrada_conferir`) exige a sessão da
  conta nesta transação (revisão do PR 797, B1). O worker e a gestão gravam em outro papel. (Corrigido na revisão do PR 797,
  L2: o comentário da 0227, que já entrou, ainda diz que o descadastro recebe a sessão.)
- **Código:** o registro da conta (`evento`) e o aceite do Clube põem a sessão; sair deste aparelho e sair de todos fazem o fim
  da sessão, o dos avisos e o registro numa transação só; o pedido de convênio, a cópia dos dados e parar as ofertas põem a
  sessão; o "Parar os avisos" põe o link.

**Testes** (`packages/dominio/testes/loja-em-nome-do-proprio-cliente.teste.ts`, papel real da loja):
- o aceite (alergias, ofertas), o registro e o pedido de convênio de outra conta: recusados sem sessão e com a sessão de outra
  conta;
- o fim das ofertas de outro membro: recusado sem sessão e com a de outra conta;
- o fim dos avisos do pedido de outro: recusado sem link, com o link de outro pedido, inventado e com uma sessão qualquer;
- os caminhos de verdade: parar os avisos pelo link (convidado), parar as ofertas, mudar as alergias, pedir o convênio, baixar
  a cópia, sair da conta.
- `clube-membro.teste.ts`: o aceite de quem não é membro, gravado como dado de teste (o dono), não mais pela loja.
- `packages/banco/testes/migracao-0227.teste.ts`: ida, volta EXATA e ida.

**O leve L1 da revisão do PR 788 (aqui, porque mexe no mesmo caminho):** no "Sair de todos", se o "Sair" de outra aba
terminasse esta sessão no meio, a recusa do banco virava um erro genérico (e os outros aparelhos continuavam na conta). Agora ela
vira "Entre na sua conta de novo"; nada é gravado, e entrando de novo a pessoa sai de todos. Teste com a corrida (a outra aba sai
entre a conferência da sessão e o fim de todas) e sabotagem (sem a tradução: vermelho).

**Sabotagens** (cópia de segurança, cada uma desfeita): 9, vermelhas: sem a conferência; a sessão de qualquer conta; o link de
qualquer pedido; o registro sem a sessão; o aceite do Clube sem a sessão; parar os avisos sem o link; parar as ofertas sem a
sessão; o pedido de convênio sem a sessão; a cópia sem a sessão.

**Revisão do PR 797 (na própria 0227).**
- **B1, o mesmo furo por função ou gatilho de dono:**
  - `clube_entrada_conferir(<conta da vítima>, ...)`, chamada direto pela loja sem segredo, gravava os 3 aceites, o evento e as
    alergias e punha a vítima no Clube. Agora a função exige a sessão da conta nesta transação, e o `entrarNoClube` põe o
    segredo.
  - Na inscrição das ofertas, a loja lia o `endpoint_resumo` da vítima e inseria uma inscrição com esse resumo, e o gatilho do
    dono encerrava a da vítima (`outra_conta`). Agora um gatilho para `erp_loja` no INSERT, que dispara antes do gatilho do dono,
    exige a sessão da conta (a da própria linha) e confere que o resumo é o do `endpoint` enviado.
  - A sessão desta transação ficou numa função só (`loja_sessao_da_conta_nesta_transacao`), usada pelo gatilho e pela entrada
    no Clube.
- **B2, regressão no Sair:** dois "Sair" ao mesmo tempo davam erro 42501 (8 de 8). Agora o segundo acha a sessão já terminada e
  responde que saiu: não grava o evento, mas o cookie sai e os dados da conta somem do aparelho. Teste com 8 pares ao mesmo
  tempo e com a corrida forçada.
- **L1:** pedir o convênio, parar as ofertas, baixar a cópia, entrar no Clube e ligar as ofertas, com a sessão terminada no
  meio, dizem "Entre na sua conta de novo" em vez do erro cru do banco.
- **L2:** desligar o funcionário e o convênio gravam o fim e o registro na mesma transação. Ligar o funcionário grava o uso do
  código e o registro juntos; a tentativa continua na transação dela.
- **L3:** testes da sessão encerrada em outra hora, da sessão vencida e de várias linhas num comando só (cada linha conferida).
- **Sabotagens da revisão:** 8, todas vermelhas:
  - a entrada no Clube sem a sessão;
  - as ofertas sem conferir o resumo;
  - as ofertas sem conferir a sessão;
  - a sessão encerrada em qualquer hora;
  - a sessão vencida;
  - o segundo Sair gravando de novo;
  - o convênio sem a tradução;
  - o desligar com o registro fora da transação.

**Implantação.** Muda o código da loja junto: com a 0227 no banco, a loja antiga não grava o registro da conta, os aceites do
Clube, a entrada no Clube, a inscrição das ofertas nem o fim dos avisos e das ofertas (o banco recusa). A loja nova sobe junto com a migração; se a loja voltar para a
versão antiga, desfaça só a 0227 à mão, com a receita da 0215 na skill `publicar`.

## Adendo S8g (31/12/2026, migração 0237): o pedido, os avisos e o Clube só da própria conta (revisão do PR 797)

**O furo, achado na revisão do PR 797 e provado em PostgreSQL real com o papel `erp_loja`.** A loja agia em nome de OUTRO
cliente só pelo número da conta. Mexe com pontos e dinheiro:
- `loja_pedido` com o `conta_id` da vítima, sem o segredo dela. Os pontos, a troca por prêmio e o presente do Clube só conferem
  a conta da linha, então o pedido gastava os pontos e o presente da vítima.
- `loja_aviso_inscricao`: no pedido de uma conta, o gatilho pedia só o NÚMERO de uma sessão da conta. No pedido de convidado,
  nada: a loja ligava os avisos do pedido de qualquer pessoa num aparelho dela.
- As funções que recebem só o número da conta:
  - `clube_carrinho_guardar` (o carrinho do Clube);
  - `loja_codigo_tentar` e `loja_codigo_usar` (o desconto de funcionário, gastando as tentativas da vítima);
  - `clube_cortesia_pedir` (a cortesia de aniversário).

**A correção.** É a mesma regra da S8e: a sessão da conta cujo segredo a loja pôs NESTA transação (`erp.loja_sessao`, pela
`loja_sessao_da_conta_nesta_transacao` da 0227).
- O pedido com conta só nasce com a sessão dessa conta nesta transação. O de convidado continua sem conta.
- A inscrição dos avisos só nasce com o link do pedido nesta transação (`erp.loja_link`). No pedido de uma conta, também com a
  sessão da conta nesta transação, que tem de ser a mesma da linha.
- As quatro funções, quando quem chama é a loja (`loja_e_quem_chama`: o `session_user` da loja, ou o papel posto na conexão
  nos testes), exigem a sessão da conta nesta transação. A gestão chama a da cortesia por dentro da cortesia da comanda e não
  passa por isto.
- **Código:** o "Pagar" põe o segredo da conta antes do pedido. "Avisar no celular" põe o link e, no pedido da conta, o segredo
  da sessão; a rota passa o cookie. Guardar o carrinho, o código de funcionário (as duas etapas, cada uma na transação dela) e
  a cortesia põem o segredo da sessão.

**Testes** (`packages/dominio/testes/loja-pedido-da-propria-conta.teste.ts`, papel real da loja):
- o pedido com a conta de outro: a loja invadida grava o mesmo pedido sem o segredo dela (nenhum, ou o do atacante), e o banco
  recusa. O da própria conta é gravado.
- os avisos: no convidado, sem o link ou com o link de outro pedido; no pedido da conta, só com o número da sessão ou com o
  segredo de outra conta. Todos recusados. A dona, com o link e o segredo dela, liga.
- as quatro funções: recusadas sem segredo e com o de outra conta. Nada gravado, nem a tentativa do código. Com o segredo da
  própria conta, a função responde.
- o L1 da revisão do PR 797: sem sessão nesta transação e sem a sessão na linha, nas ofertas e nos avisos da conta.
- os testes das outras conferências (o preço, o convênio, o desconto do Clube, o código de funcionário, os avisos) passaram a
  pôr o segredo da conta do teste: a loja comprometida deles tem o segredo do cliente e mede só a outra regra.
- `packages/banco/testes/migracao-0237.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 9, todas vermelhas:
- o L1 da revisão do PR 797, nas ofertas e nos avisos da conta (a sessão nula de novo aceita pela regra da loja);
- o pedido sem a sessão;
- os avisos sem o link;
- os avisos da conta sem a sessão;
- o carrinho sem a sessão;
- o código sem a sessão, na tentativa e no uso;
- a cortesia sem a sessão.

**L1 da revisão do PR 797 (na 0237).** Na inscrição das ofertas (regra da 0227), a sessão nula na linha é recusada logo na
entrada; antes, "nula com nula" passava pela regra da loja e só o gatilho do dono recusava. A mesma coisa na inscrição dos avisos
do pedido de uma conta. A 0237 troca a função da 0227 (`CREATE OR REPLACE`), e a volta devolve a da 0227.

**Revisão do PR 806 (aprovado com ajustes).**
- **L1:** um teste entra com o login de verdade da loja (`erp_loja` com senha, como no compose da homologação, sem papel posto
  na conexão) e chama as quatro funções sem o segredo: todas recusadas. Sabotagem: sem o `session_user` em
  `loja_e_quem_chama`, vermelho.
- **L2 e L3:** guardar o carrinho e ligar os avisos, com a sessão terminada no meio, dizem "Entre na sua conta de novo". Teste
  com a corrida e uma sabotagem para cada um.
- **L4:** comentários corrigidos. O "a gestão chega aqui" fica só na `clube_cortesia_pedir`, e saiu o comentário repetido de
  `QuemPedeOsAvisos`.

**Fora daqui.**
- Os códigos de entrada da conta (`cliente_codigo`) são da S10a (0233).
- Os contadores (`limite_tentativa`, `limite_publico`) ficam para a S8h. A loja grava e apaga qualquer contador e pode zerar
  os limites ou travar a entrada de um cliente.
- As funções que só leem, mas respondem sobre qualquer conta, ficam para a S8i (privacidade).

**Implantação.** A loja nova sobe junto com a migração. Com a 0237 no banco, a loja antiga não grava o pedido da conta, não liga
os avisos e não usa as quatro funções, porque ela não põe o segredo e o banco recusa. Se a loja voltar para a versão antiga,
desfaça só a 0237 à mão, com a receita da 0215 na skill `publicar`.

## Adendo S8f (31/12/2026, migração 0228): os celulares novos na mesa, dentro dos limites e com nome próprio (L3 da revisão do PR 781; revisão do PR 810)

**O furo, reproduzido em PostgreSQL real com o papel `erp_loja`.**
- A loja gravava direto em `mesa_sessao` quantos celulares quisesse numa comanda, de uma vez (um `INSERT ... SELECT` de 25),
  sem passar pelos limites do código (30 ativos, 12 entradas por minuto). Esses limites ficavam em `limite_publico`, que a
  própria loja grava. Com a mesa cheia de celulares falsos, quem chega de verdade não entra ("Muitos celulares nesta mesa") e
  os números "Cliente N" andam.
- **B1 da revisão do PR 810 (dinheiro):** um celular falso com o nome de outro cliente da mesa punha pratos na conta dele, porque
  o caixa junta pelo nome de quem paga cada item.

**A correção, no banco** (gatilho `mesa_sessao_um_celular_por_vez`, BEFORE INSERT, só para `erp_loja`, função
`loja_mesa_um_celular_por_vez`, SECURITY DEFINER com o caminho fixo):
- por comanda, no máximo 12 entradas no minuto do relógio e 30 celulares ativos (sem os tirados pela equipe), os mesmos números
  de mesa-qr.ts (`ENTRADAS_POR_MINUTO_NA_COMANDA` e `CELULARES_POR_COMANDA`; o teste compara);
- o número é sempre o próximo da comanda (o código usa o total + 1);
- o nome não pode ser "Mesa", nem "Cliente N", nem um que já está na comanda (outro celular, um item, a divisão ou um
  pagamento). A comparação é a mesma de `nomeLivreNaComanda` (`loja_mesa_nome_para_comparar`): sem maiúsculas, sem acentos e
  com um espaço só entre as palavras;
- o nome não pode ter caractere invisível (`loja_mesa_tem_invisivel`, 2ª revisão do PR 810), quase igual ao `semInvisiveis`
  do código: controle, formato (direção, largura zero, U+FEFF, hífen invisível), U+2028, U+2029, os preenchimentos do coreano, o
  braile vazio e mais de 4 marcas de acento seguidas. Como no código, o "junta" e o "não junta" passam fora do alfabeto latino,
  do grego e do cirílico (entre emojis e nas escritas que os usam), e as letras-etiqueta, dentro da bandeira de região. Sem
  isto, "Ana Paula" com U+FEFF na ponta passava: o `trim` do JavaScript tira esse caractere, e o `btrim` do PostgreSQL não;
- a comparação depende do banco em UTF-8, o padrão da imagem `postgres:16`. O ensaio confere o UTF-8 e o `lower` de "Ø".
  **Limites:** letras de outro alfabeto parecidas com as latinas (o "а" cirílico) passam, como no código. E o código aceita o
  "junta" só entre emojis e nas escritas árabe e indianas; o banco aceita ao lado de qualquer letra fora do latino, do grego e
  do cirílico, porque o PostgreSQL não tem as classes Unicode de emoji e de escrita;
- **os leves da revisão do PR 810 (migração 0236):** o "junta" e o "não junta" ao lado de marca de acento (o junta-grafema
  U+034F e o bloco U+0300 a U+036F) ou de espaço largo (U+1680, U+2000 a U+200A, U+202F, U+205F, U+3000) contam como
  invisíveis. A comparação tira os seletores de variação (U+FE00 a U+FE0F, U+180B a U+180D, U+180F, U+E0100 a U+E01EF), como
  o código, que tira as marcas: "Ana" com U+FE0F é "Ana". Teste, migração (ida, volta exata e ida) e 3 sabotagens, todas
  vermelhas;
- a comanda tem de estar aberta (sem fim e sem a conta quitada), e o QR tem de ser da mesma mesa e da mesma loja (L3).
- **Sem a regra de "um celular por transação"** (B2 da revisão do PR 810): ela falhava com `SAVEPOINT`. Os limites de 12 por
  minuto e de 30 ativos já seguram. Na virada do minuto, a mesa pode encher em cerca de 1 minuto (12 + 12 + 6); o atendente
  libera vaga com "Tirar da mesa".
- **O minuto, pela hora da linha** (L1): o código conta as entradas do minuto pelos próprios celulares gravados
  (`criada_em`), como o banco, e não mais por um contador em `limite_publico`. Se o banco recusar (a virada do minuto entre a
  conta e a gravação), a pessoa vê "Espere um minuto e tente de novo", nunca o erro cru.
- A trava da mesa que o código já pega deixa as entradas ao mesmo tempo em fila.

**Testes** (`packages/dominio/testes/loja-mesa-um-celular-por-vez.teste.ts`, papel real da loja):
- 25 num `INSERT` só: o 13º do minuto recusa o comando inteiro, e nenhum fica. Dois numa transação, dentro dos limites,
  entram.
- o número fora da ordem, o 13º celular no mesmo minuto e o 31º ativo: recusados;
- B1, o roteiro do revisor: a vítima entra com o nome dela, e o celular falso com o mesmo nome (com maiúsculas, acentos ou
  espaços diferentes) é recusado. Com U+FEFF no começo, no fim, em "Mesa", em "Cliente 1" ou só U+FEFF, e com largura zero, o
  "junta" entre letras, o hífen invisível ou a direção invertida, também; a conta no caixa continua só com a vítima. Acento e
  o emoji de família entram. "Mesa" e "Cliente N" também são recusados, e um nome novo entra. Pelo caminho de verdade, o
  mesmo nome vira "Ana Paula 2";
- L3: o QR de outra mesa e a comanda fechada: recusados;
- L2: 30 celulares, 1 tirado da mesa pelo atendente: a loja entra em seguida;
- L1: com os 12 do minuto, o código recusa antes de gravar, com a mensagem dele. Com o código contando outro minuto (o relógio
  dos testes), o banco recusa e a resposta é a mesma;
- os limites do banco são os do código.
- `apps/loja/testes/mesa-api.teste.ts`: cada teste usa uma comanda só dele, e o B2 espera o minuto do banco virar (o banco conta
  pelo relógio de verdade).
- `packages/banco/testes/migracao-0228.teste.ts`: ida, volta EXATA e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita, rodadas de novo depois da revisão): 10, todas vermelhas:
- da primeira rodada: sem a conferência, sem o limite por minuto, sem o limite de ativos, qualquer número (a de "vários por
  transação" saiu com a regra);
- da revisão do PR 810:
  - sem conferir o nome;
  - o nome sem tirar os acentos;
  - sem conferir a comanda e o QR;
  - a recusa do banco crua;
  - o código contando outro minuto.
- da 2ª revisão do PR 810: sem conferir os caracteres invisíveis.

**Implantação.** A loja nova sobe junto com a migração ou depois, em qualquer ordem: a loja antiga grava o celular do mesmo
jeito, só com outra conta do minuto. A volta reabre o furo: só com a confirmação do responsável.

## Adendo S10a (31/12/2026, migração 0233): o banco confere o código de entrada da conta (M1 da revisão do PR 470)

**O furo, provado em PostgreSQL real com o papel `erp_loja`.** A loja gravava (`INSERT`) e reabria (`UPDATE`) as linhas de
`cliente_codigo` e conferia o código em TypeScript. O banco (`loja_conta_entrar`) recebia só o número da linha do código. A loja
invadida gravava um código para o e-mail de qualquer cliente e entrava na conta dele sem código nenhum. Por essa conta chegaria
também ao Clube e às alergias.

**A correção, primeira parte** (opção 1 aprovada pelo coordenador, em 2 PRs; a S10b tira o sorteio e o envio da loja).
**Atenção:** enquanto a loja sorteia o código (`loja_codigo_gravar`), a loja invadida ainda entra em qualquer conta. O M1
continua aberto até o S10b.
- O "Entrar" tem duas etapas, no desenho da 0079 (decisão 0061; revisão do PR 815, B2):
  1. `loja_conta_tentar(email, codigo, aparelho)` recebe o código em TEXTO, grava a tentativa (`cliente_codigo_tentativa`) e
     conta o erro, sem dizer o resultado. Só em READ COMMITTED e uma tentativa por transação;
  2. `loja_conta_entrar(tentativa, email, segredo, dias, nome, telefone, versao)`, em OUTRA transação, só responde pela
     tentativa já gravada de vez por uma transação anterior (`criada_xid` e `pg_xact_status`). Desfazer a transação não apaga
     a tentativa nem o erro. Antes, o revisor achou o código em 54 mil tentativas, em 18 s, sem nenhum erro gravado.
- O banco:
  - calcula o resumo;
  - compara com os 2 últimos códigos que saíram para o e-mail (só os do aparelho, se ele pediu um que ainda vale);
  - conta cada erro no próprio código, separado por lado (revisão do PR 815, B1; decisão 0053, item 12 e H22):
    `erros_de_fora` (de outro aparelho ou sem aparelho) e `erros_do_aparelho` (do aparelho que pediu), cada um com teto de 5.
    Com 5 erros de fora, o código não vale mais para quem está fora, mas continua valendo no aparelho em que foi pedido: um
    estranho que só erra não impede a dona de entrar;
  - certo, cria a conta, marca o código como usado e cria a sessão.

  Responde `entrou`, `precisa_cadastro`, `codigo_errado` ou `codigo_vencido`. A função antiga, pelo número da linha, saiu. O
  nulo e o formato errado são recusados antes da tabela, sem os resumos no detalhe do erro (L6).
- A loja não lê, não grava e não apaga mais `cliente_codigo`. Ela usa só as funções estreitas (SECURITY DEFINER, caminho fixo,
  só da loja), e o resumo é calculado no banco:
  - `loja_codigo_gravar`: o código novo, apagando os de mais de um dia;
  - `loja_codigo_nao_saiu`: o código cujo e-mail não saiu vence na hora;
  - `loja_codigo_do_aparelho`: só sim ou não, para o limite de tentativas;
  - `loja_codigos_da_conta_apagada`: só quando o e-mail já não tem conta.
- Os limites de tentativa por e-mail e por aparelho continuam no código da loja, como antes.

**Limite conhecido (decisão do coordenador, opção b).** Com um código válido, o "Entrar" ainda diz se o e-mail precisa de
cadastro. Enquanto a loja sorteia o código, ela sabe o código que acabou de gravar. Fecha na S10b, quando o worker sorteia e
envia e a loja deixa de ver qualquer código. A S10b traz um teste que prova que a loja não consegue mais perguntar. **O e-mail
real não pode ser ligado antes da S10b.**

**Exigências da S10b** (revisão do PR 815):
- **L2:** a loja consegue descobrir quem tem conta (pela exclusão da conta e pelo "precisa cadastro"). A S10b traz a prova
  da exclusão feita naquela transação (a loja só apaga os códigos do e-mail da conta que ela mesma apagou ali), sem zerar o
  teto de quem não tem conta;
- **L3:** `loja_codigo_nao_saiu` sai na S10b (quem envia é o worker), com o teste de que a função não existe mais.

**Testes.**
- `packages/dominio/testes/loja-codigo-conferido-no-banco.teste.ts` (9):
  - o que a loja não faz mais direto (gravar, reabrir, ler e apagar códigos; o número da linha);
  - B1: o roteiro do revisor (5 erros do IP 203.0.113.9, sem aparelho e sem pedir código; depois a dona entra pelo aparelho
    dela) e o teto dos erros do próprio aparelho;
  - B2: na mesma transação, a resposta não sai e a segunda tentativa é recusada; a resposta desfeita não apaga o erro; o bloco
    DO do revisor não acha o código e os chutes param no 5º erro; fora de READ COMMITTED, recusado; o nulo (L6);
  - L5: com o login de verdade `erp_loja`, 20 chutes em paralelo dão exatamente 5 erros;
  - os 5 erros no próprio código;
  - as 2 vagas e o código que não saiu;
  - o limite da opção b;
  - a exclusão da conta;
  - os números do banco iguais aos do código.
- `loja-dados-pessoais.teste.ts`: o teste do "Entrar" agora usa o código em texto.
- `loja-papel.teste.ts`, `migracao-0133` e `migracao-0203`: as listas e o retrato de antes, com a 0233.
- `packages/banco/testes/migracao-0233.teste.ts`: com o retrato do banco inteiro, a ida desistindo em 5 s com a tabela presa
  (`lock_timeout`), ninguém (nem a loja) executa as funções nem toca nas tentativas pela migração, volta EXATA (o código
  gravado fica) e ida.

**Sabotagens** (cópia de segurança, cada uma desfeita): 6, todas vermelhas:
- os erros não contam;
- sem o limite de 5 erros;
- qualquer texto entra;
- a loja volta a inserir códigos;
- 3 vagas;
- apagar os códigos de quem ainda tem conta.

Na revisão do PR 815, mais 6, todas vermelhas: um teto só para os dois lados; o erro do aparelho que não conta; a resposta na
mesma transação; várias tentativas por transação; fora de READ COMMITTED; o nulo que passa.

**Implantação.** A loja nova sobe junto com a migração. Com a 0233 no banco, a loja antiga não pede código nem entra: ela grava
`cliente_codigo` direto e chama a função antiga, e o banco recusa as duas. Se a loja voltar para a versão antiga, desfaça só a
0233 à mão, com a receita da 0215 na skill `publicar`.
