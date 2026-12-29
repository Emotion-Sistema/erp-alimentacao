# 0047: convênio de almoço para empresas (sugestão S9)

- Data: 09/12/2026
- Status: aceita ("ok" do responsável às hipóteses em 09/12/2026; juntada na main)
- Assunto da sessão: E21 parte 4, convênio de almoço para empresas (S9; RC-13 §3a "a mesma regra de desconto por grupo
  serve depois ao convênio"; RC-15 contas a receber)

## Contexto
Fatos (definição do responsável, 09/12/2026):
- Todas as regras são escolhidas em cada acordo com cada empresa, no fechamento do acordo. Por isso há um **cadastro de
  convênio por empresa**, com vigência e histórico (cada mudança versionada; pedido antigo guarda a regra que valeu), com
  6 escolhas: (1) desconto percentual ou valor fixo; (2) o que vale: todos os produtos ou categorias, dias da semana e
  horários; (3) identificação no caixa: CPF, código/crachá ou nome numa lista de funcionários da empresa, com dados
  pessoais mínimos e protegidos (LGPD); (4) quem paga: a pessoa na hora ou a empresa no fim do mês, numa fatura mensal
  (conta a receber, extrato por pessoa e por pedido, fecha no mês, quitação registrada, nada apagado); (5) limite por dia
  ou por mês, em valor ou quantidade, ou sem limite; (6) canais: salão, balcão, retirada e delivery (o delivery só quando
  a loja online existir, E26).
- O desconto de funcionário da E17 (decisão 0038) já tem: cálculo no servidor em centavos, gravado no pedido com o
  percentual, "vale o maior" sem acumular (um desconto por conta, o pedido guarda qual venceu e por quê) e a forma de
  pagamento "conta do funcionário" (o pedido fica pago para a loja e o valor vai para um saldo a receber).
- O financeiro básico (decisão 0044) lança o fechamento do caixa por forma de pagamento; o "recebido nos caixas" tira o
  que foi vendido para pagar depois (conta do funcionário).
- O cadastro Empresas (`/empresas`, E25.3) guarda os **pedidos de orçamento do site** (leads), com prazo de guarda dos dados
  de contato (RC-07) e situação Novo, Em conversa, Proposta, Fechado, Perdido.

## Decisão
1. **Cadastro próprio do convênio, separado de Empresas (`/empresas`).** O orçamento do site é um contato com prazo de
   guarda (LGPD) e o convênio é um contrato com regras, pessoas e dinheiro; misturar faria o lead herdar regras de
   contrato. Pendência: quando um orçamento "Fechado" virar convênio, um botão pode abrir o convênio já com o nome da
   empresa (sem ligar as tabelas).
2. **Migração 0064** (só adiciona; reversível sem apagar: a volta guarda tudo em tabelas `_arquivo_0064`):
   `convenio` (identidade e o sal do resumo dos documentos), `convenio_versao` (as 6 escolhas, empresa, CNPJ, contato,
   ativo, vigência; uma linha por mudança, versão em ordem, motivo obrigatório a partir da 2), `convenio_pessoa` e
   `convenio_pessoa_versao` (nome, nome para a busca, resumo e final do CPF e do código, os parâmetros do resumo, ativa), o desconto `convenio`
   em `pedido_desconto` (itens que valem, versão, pessoa, valor no convênio e o dia da loja), a forma `fatura_empresa`
   em `pedido_pagamento` (com o convênio e a pessoa), a forma nova aceita no financeiro, `convenio_fatura` (fechamento do
   mês, único por convênio e mês), `convenio_fatura_quitacao` e o estorno dela. Tudo só por inserção (gatilhos recusam
   mudar, apagar e truncar).
3. **No caixa** (`caixa.operar`): o caixa escolhe "Convênio" em Desconto ou cortesia, escolhe a empresa (só as vigentes;
   o caixa vê o motivo quando hoje ou agora não vale), a pessoa se identifica pelo modo do convênio e o caixa marca os
   itens da comanda que são dela (H11). O servidor confere vigência, ativo, dia, horário, canal, categorias e limite (a
   versão e a pessoa lidas de novo dentro da transação, com a trava compartilhada do convênio: uma suspensão gravada no
   mesmo instante vale); calcula o desconto em centavos sobre os itens marcados
   (percentual com meio centavo para cima, a mesma conta da E17; valor fixo nunca passa dos itens) e aplica "vale o maior"
   com os outros descontos: um desconto menor ou igual não entra, um maior substitui, e o motivo gravado diz qual era o
   anterior. O pedido guarda a versão do convênio: mudar o convênio depois não muda o pedido. O **motivo gravado é neutro**
   ("Convênio de empresa", e "maior que o desconto anterior de R$ X" quando venceu outro): ele aparece no relatório do
   fechamento e em outras telas que o gerente vê. A empresa, a pessoa e a versão ficam nas colunas do convênio; o uso do
   limite só aparece para o caixa na hora (não fica gravado no texto). No relatório do fechamento, quem não tem o
   financeiro nem o cadastro dos convênios lê só "Convênio de empresa". O vigia do caixa conta os convênios à parte (alerta
   com 20 no dia do mesmo operador, hipótese), sem a empresa nem a pessoa no texto.
4. **Pagamento**: "a pessoa paga" = recebe como sempre, com o desconto. "A empresa paga" = a forma **Fatura da empresa**
   aparece na conta (já escolhida, no valor que cabe nela: os itens marcados com o desconto) e **só o caixa marca Pago** (ou o Programador, 19/12/2026, decisão 0011)
   (regra do CLAUDE.md; nem o dono). O pedido fica pago para a loja e o valor vai para a fatura do mês. Com pagamento na
   fatura, o desconto da conta não muda (estorne antes). Conta com convênio não se divide (tire o convênio antes) e a
   fatura recusa conta dividida. Tirar um item da pessoa depois de pagar na fatura (cancelar o item enviado, inteiro ou
   parte da quantidade) é recusado se o que está na fatura passaria da compra dela no convênio ("estorne o pagamento na
   fatura da empresa antes de cancelar este item"): uma conferência só (`conferirFaturaDaConta`, em `caixa-conta.ts`).
   Os outros caminhos que mexem na conta já não chegam a isso: mudar item só vale para o que não foi enviado, o desconto
   não muda com pagamento na fatura, a conta com convênio não se divide e a reabertura é o estorno do pagamento. O estorno
   usa o estorno de sempre (motivo e autorização).
5. **Fatura mensal** (`/financeiro/faturas`, aplicativo Financeiro; ver: `financeiro.ver`; fechar e quitar:
   `financeiro.gerenciar`): origem própria (pagamentos na fatura e os estornos deles, cada um no mês da loja em que
   aconteceu). Fechar o mês só depois do último dia; grava o total e o número de pedidos (chave única convênio + mês:
   fechar de novo, ou dois ao mesmo tempo, devolve a mesma fatura). Mês fechado não recebe mais pagamento nem estorno na
   fatura (o domínio, com a mesma trava do caixa, e o banco recusam). Quitação em partes, nunca mais do que falta (o banco
   confere com a fatura travada), chave contra toque duplo; estorno da quitação com motivo, uma vez. Extrato por pessoa e
   por pedido (os itens da pessoa, com a quantidade de agora: o cancelado sai, como na conta; e o desconto), com a leitura
   na auditoria. Total, pedidos, pessoas e o "por pessoa" são somados no banco, sem corte; só a lista de movimentos na
   tela vem em páginas de 500. O fechamento nunca depende da página.
6. **Financeiro (0044)**: o fechamento do caixa lança a forma `fatura_empresa` como venda; o Faturamento ganha o número
   "Na fatura das empresas" (só aparece quando há valor; abre a origem) e o "Recebido nos caixas" não conta a fatura (o
   dinheiro vem quando a empresa paga). O Resumo do dia do caixa também tira a fatura do "recebido".
7. **Permissões**: ação nova `convenios.gerenciar` (sócios e administrador; entra nas ações financeiras: o gerente que não
   é sócio, o caixa e o supervisor não têm). Na Auditoria, quem não tem `financeiro.ver` nem `convenios.gerenciar` (o
   gerente não sócio) vê que o registro existe, sem os detalhes. Tela e API conferem no servidor; as 12 rotas novas estão
   na matriz da API.
   **Estorno na fatura da empresa pelo celular** (29/12/2026, achado da sondagem da auditoria; **hipótese H13, espera o
   "ok"**): o pedido de autorização desse estorno ("Estorno de Fatura da empresa R$ X da comanda N") ia com o valor ao
   gerente e ao supervisor, na tela Autorizações, no alerta `caixa.autorizacao` e na Auditoria. Agora a forma vai junto no
   registro da autorização e a Auditoria esconde por ela (os resumos antigos, pelo texto); na tela, no Hoje e no alerta,
   quem não tem `financeiro.ver` lê "Estorno de fatura da empresa da comanda N (valor só para o financeiro)" e continua
   aprovando ou recusando; os sócios e o programador veem com o valor (como a conta do funcionário, decisão 0044, item 10).
   **Incoerência conhecida (fica como está):** no cancelamento de um pedido online com convênio, a Auditoria guarda a
   parte da fatura (`faturaCentavos`, `loja-estorno.ts`) e o gerente a lê, porque a tela de cancelar já mostra esse
   valor a ele (cancelar pedido online é dele). Esconder só na Auditoria não protege nada; se o valor da fatura deve
   sumir para o gerente, a mudança é na tela de cancelar (PR próprio, com o "ok" do responsável).
8. **Telas** (visual Balcão, layout novo, decisão 0042): Convênios de empresas (`/convenios`, lista padrão + gaveta com as
   abas Acordo, Regras, Caixa e pagamento, Pessoas e Histórico, e "Revisar e salvar"), a conta no caixa (Convênio em
   Desconto ou cortesia; Fatura da empresa no Receber) e Faturas das empresas (`/financeiro/faturas`, lista padrão +
   gaveta). Inventário da 0042: linhas 56 e 57. Ícone novo "crachá".

Hipóteses (numeradas; reversíveis, para o responsável confirmar):
- **H1. Quem cadastra e muda convênio:** sócios e administrador (`convenios.gerenciar`). O financeiro só vê e fecha as
  faturas; o gerente (não sócio) não vê nada do convênio.
- **H2. Valor fixo** é por compra (pedido), sobre os itens que valem.
- **H3. Limite** é por pessoa. Em **valor**, conta o valor da compra no convênio (itens que valem menos o desconto), no
  momento em que o convênio entra no pedido (só os itens marcados da pessoa, H11); em **quantidade**, cada pedido com o convênio conta um. Passou do limite =
  sem desconto do convênio nesta compra (a pessoa pode pagar normal). Tirar o convênio do pedido (ou cancelar o pedido)
  devolve o limite; item cancelado depois não devolve.
- **H4. Fatura cobre os itens do convênio com o desconto.** Itens fora do convênio e a taxa de serviço a pessoa paga na
  hora. Conta dividida não usa convênio (é a compra de uma pessoa).
- **H5. A categoria** que vale é a do produto no momento em que o convênio entra no pedido.
- **H6. Identificação:** CPF e código guardados só como resumo **lento** (scrypt com o sal do convênio, N=32768, r=8, p=1:
  perto de 80 ms por cálculo; os parâmetros ficam gravados em cada linha para subir o custo depois) e os 2 últimos
  caracteres. Com o banco inteiro na mão, tentar todos os CPFs (cerca de 1 bilhão) custa anos de processamento por
  convênio, e não horas como seria com um resumo rápido. **O código ou crachá curto continua mais fraco** (poucas
  combinações: quem tem o banco descobre); por isso ele vale para identificar no caixa, não como segredo. O nome é
  procurado inteiro (sem acento e sem diferença de maiúsculas), sem o caixa ver a lista. Identificação errada é recusada
  e registrada na auditoria **sem o que foi digitado**; depois de 5 erros em 10 minutos, aquele caixa espera. Uma
  identificação por vez por caixa (trava na transação em volta da contagem, da conferência e do registro): tentativas em
  paralelo não passam das 5. Um cálculo do resumo por identificação.
- **H7. Guarda dos dados das pessoas:** enquanto o acordo existir; quem sai da lista fica registrado (nada se apaga,
  RC-17). A exclusão definitiva depois do fim do acordo (prazo legal) fica para o responsável decidir com o contador.
- **H8. Competência da fatura** = o mês da loja em que o pagamento na fatura ou o estorno aconteceu (como a 0044 H2).
  Estorno de um pedido de mês já fechado entra como crédito (negativo) na fatura do mês do estorno.
- **H9. Convênio por loja (unidade)**, no fuso dela.
- **H10.** A empresa paga fora do caixa (Pix, transferência, boleto...): a quitação é registrada no Financeiro, com a
  data do recebimento (não no futuro).
- **H11. Só a compra da pessoa identificada** (revisão de 09/12/2026, para o "ok" do responsável): ao aplicar o convênio, o
  caixa marca quais itens da comanda são da pessoa (com quantidade, quando o mesmo prato foi pedido por mais de um). A
  tela já vem com o item marcado quando só um item (uma unidade) vale; com mais, o caixa escolhe, e o servidor recusa
  sem a escolha. Desconto, limite e fatura valem só sobre esses itens; o resto da comanda paga na hora.
- **H12. Lista de até 2000 pessoas ativas** por convênio (o lote cola até 500 de uma vez).
- **H13. Estorno na fatura da empresa sem o valor para quem não tem o financeiro** (29/12/2026, para o "ok" do
  responsável): ver o item 7. Se o responsável preferir que quem aprova veja o valor, volta a ser só a Auditoria.

## Alternativas descartadas
- **Ligar o convênio ao cadastro Empresas (orçamentos do site):** misturaria lead com prazo de guarda e contrato.
- **Guardar o CPF em texto (ou cifrado com chave no servidor):** quem vê a lista não precisa do CPF inteiro; o resumo com
  sal basta para conferir no caixa e o final basta para conferir na tela.
- **Desconto do convênio somado ao de funcionário ou à promoção:** a regra da casa é "não acumula, vale o maior" (RC-13).
- **Lançar a fatura como outra origem no `fin_lancamento`:** a venda já entra pelo fechamento do caixa (forma
  `fatura_empresa`); lançar de novo contaria duas vezes. A fatura é a conta a receber, com a chave própria.
- **Limite cortando o desconto pela metade (só o que cabe):** mais difícil de explicar no balcão; recusar e avisar é claro.

## Consequências
- A forma `fatura_empresa` aparece no relatório do fechamento (o gerente que confere o caixa vê o total da forma, sem a
  empresa nem a pessoa).
- Desconto por grupo (RC-13 §3a) fica reaproveitável: `descontoDoConvenio`, `foraDaRegra` (ponto de encaixe do delivery
  na E26: já responde pelo canal "delivery") e `canalDoPedido` em `convenios-comum.ts`.
- Reverter a 0064 com convênios já usados e reaplicar pede restaurar o arquivo antes (escrito na volta).

## Fica para depois (pendências)
- ~~Delivery com convênio (E26): a loja online chama `foraDaRegra(..., "delivery")` e grava o desconto pelo mesmo
  caminho.~~ Feito nas decisões 0053 (vínculo pela loja) e 0059 (desconto, limite somado ao do caixa e a parte da empresa
  na fatura, no pedido online).
- **Crédito que sobra no mês (H8):** quando os estornos de um mês passam do consumo, a fatura do mês fica negativa ("sem
  valor a receber"), mas o crédito NÃO passa sozinho para o mês seguinte. Falta decidir com o responsável e o contador
  se ele abate a próxima fatura ou vira devolução à empresa.
- Como o desconto e a fatura aparecem na nota fiscal (E20, com o contador).
- Vencimento da fatura e aviso de fatura atrasada; envio da fatura à empresa (mensagem a cliente pede confirmação).
- Relatório de consumo do convênio por pessoa ao longo de meses; exclusão definitiva dos dados (H7).
- Botão "virar convênio" no orçamento Fechado de Empresas.

## Critério de aceite e evidência
- `packages/dominio/testes/convenios.teste.ts` (PostgreSQL real): comanda com 3 almoços (marcar os itens da pessoa;
  sem marcar, item fora do convênio e quantidade a mais recusados; desconto, limite e fatura só sobre os itens dela;
  dividir depois do convênio recusado; cancelar item marcado, inteiro ou só uma unidade, depois de pagar na fatura
  recusado, e o item de outra pessoa sai); o gerente lê o fechamento e a Auditoria sem a empresa, a pessoa e o limite; 24
  identificações erradas em paralelo, em conexões separadas, com só 5 conferidas; o limite de 2000 pessoas; estorno pelo
  caixa do pagamento na fatura de um mês já fechado (vira crédito no mês de agora; o fechado não muda); percentual (meio
  centavo) e fixo em centavos; fora do
  dia, do horário, da categoria, do canal e suspenso = sem desconto; limite por dia em valor e por mês em quantidade, e
  duas compras ao mesmo tempo em conexões separadas que não passam do limite; "vale o maior" com funcionário e promoção
  (o motivo diz qual venceu); mudar o convênio não muda pedido antigo; identificação errada recusada e registrada sem o
  documento, modo errado, pessoa fora da lista e bloqueio depois de 5 erros; nenhum CPF em texto no banco nem na
  auditoria; fatura: só com o convênio pago pela empresa, até o que cabe, só o caixa; soma do mês = consumo, estorno sai
  da fatura; fechamento idempotente (também ao mesmo tempo), mês fechado recusado pelo banco, quitação em partes que não
  passa (domínio e banco), estorno da quitação; permissões no servidor e a auditoria sem detalhes para o gerente.
- `apps/gestao/testes/matriz-api.teste.ts`: as 12 rotas novas, cargo por cargo. `packages/dominio/testes/matriz.teste.ts`.
- `apps/gestao/testes-tela/convenios.spec.ts`: cadastro, caixa, faturas, estados, tamanhos e temas, quem pode.
