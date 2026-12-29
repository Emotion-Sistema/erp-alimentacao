# 0044: financeiro básico, parte 1 (faturamento vindo do fechamento e contas a receber dos funcionários)

- Data: 08/12/2026
- Status: proposta (construída na branch `feat/e21-financeiro`; H6 e H7 decididas pelo responsável em 08/12/2026; as
  outras hipóteses esperam o "ok")
- Assunto da sessão: E21 parte 1, financeiro básico (RC-15 critérios 2, 3 e 5; RC-13 §3a)

## Contexto
Fatos:
- O roteiro (E21) pede "lançamentos vindos do fechamento" e "conta do funcionário a receber (RC-13 3a)". Pronto quando:
  **o fechamento aparece no financeiro sem digitação** (RC-15 critério 2).
- A E18 (decisão 0039, item 7) já grava um evento único `caixa.fechamento_conferido` na outbox quando o fechamento fica
  conferido (pelo sistema, dentro da tolerância, ou pelo gerente). Depois de fechada, a sessão do caixa não recebe mais
  nada (travas da E17 no banco): o que ela recebeu não muda.
- A conta do funcionário (E17, decisão 0038) já tem compras, quitações e estornos, com o saldo calculado na hora
  (`saldoDoFuncionario`). Não existia aviso de valor nem visão para o financeiro.
- Decisão 0041: os sócios (investidor e gerente) e o administrador veem tudo; o gerente que não é sócio, o caixa e o
  supervisor não acessam nada do financeiro (RC-15 critério 5).
- Decisão 0042: Faturamento no modelo Painel e Contas na lista padrão, as duas "em construção" até agora.

Hipóteses (numeradas; reversíveis, para o responsável confirmar):
- **H1. Só entra depois de conferido.** Fechamento que espera o gerente não entra no faturamento; a tela mostra
  "espera a conferência do gerente" com o caminho para Fechamentos do caixa. O banco também recusa.
- **H2. Competência = o dia da loja em que o dinheiro entrou ou saiu.** Cada pagamento no dia em que foi recebido; o
  estorno no dia e no caixa em que foi feito (com valor negativo), mesmo que o pagamento seja de outro dia ou outro caixa
  (a mesma regra do relatório do fechamento, decisão 0039 item 9). Assim o que já foi lançado nunca muda; a diferença do
  caixa entra no dia do fechamento.
- **H3. A conta do funcionário entra no faturamento** (é venda), mas não no "recebido nos caixas": o dinheiro vem depois,
  quando ele paga (a quitação entra no recebido). Recebido = faturamento − conta do funcionário + contas pagas + diferença.
- **H4. Canal** = o do Histórico e do Relatório de vendas (Mesa, Balcão, Retirada, Delivery).
- **H5. O mês da conta do funcionário fecha no último dia** (no fuso da loja, o mesmo do Faturamento; o relatório de consumo da E17 ainda usa o de São Paulo, que é o da loja hoje): para
  cada pessoa, saldo no início, o que comprou, o que pagou e o que ficou em aberto. Estorno conta no mês em que foi feito.
- **H6. Aviso acima de R$ 200,00** (valor inicial, hipótese). O alerta vai uma vez por funcionário até a próxima
  quitação (se pagar uma parte e continuar acima, avisa de novo). Não há limite de compra: é só o aviso (RC-13 §3a).
  **Decidido pelo responsável (08/12/2026):** "A conta do funcionário é dado do financeiro. O gerente (não sócio) não
  vê nada de financeiro de funcionários." O aviso vai aos sócios, ao administrador e ao financeiro (o gerente não); o
  gerente perdeu `funcionarios.consumo` (Consumo dos funcionários, extrato e saldo de outros; ver o adendo da 0041).
- **H7. Quem define o valor do aviso.** **Decidido pelo responsável (08/12/2026):** "quem define o limite do aviso são
  os sócios". Ação nova `funcionarios.aviso_conta`, exclusiva de `dono` e `gerente_geral`. Quem tem a seção Caixa das
  Configurações (administrador, gerente) vê o valor só para ler; a rota recusa no servidor. Mudar o valor manda um
  alerta aos sócios e ao administrador (como a tolerância do caixa, decisão 0041 item 5).
- **H8. Desligado com saldo:** aparece em destaque para o financeiro (aviso no alto, selo e visão própria). O acerto
  (desconto em folha ou outro) é com o contador; o sistema não decide (RC-13 §3a).
- **H9. Estorno na conta do funcionário sem o valor para quem não tem o financeiro** (29/12/2026, para o "ok" do
  responsável): o pedido de autorização desse estorno aparece ao supervisor e ao gerente (não sócio) sem o valor, e eles
  continuam aprovando (item 10). Se o responsável preferir que quem aprova veja o valor, volta a ser só a Auditoria.

## Decisão
1. **Lançamento com origem e versão (migração 0062, `packages/dominio/src/financeiro.ts`).**
   - `fin_lancamento` (cabeçalho: loja, **origem** `caixa_fechamento` ou `sorveteria_dia`, id da origem, **versão**,
     natureza, evento da outbox, motivo) e `fin_lancamento_linha` (dia de competência, tipo, forma, bandeira, canal,
     quantidade e valor em centavos, com sinal). Tipos: venda, estorno de venda, quitação da conta do funcionário, estorno
     da quitação e diferença do caixa. Só inserção (gatilhos recusam mudar, apagar e truncar).
   - **Chave única (origem, versão)**: um lançamento só por versão, também com dois workers. A versão 1 é o original.
   - **Idempotente por diferença:** quem lança compara o que a origem diz com o que já está lançado e grava só a
     diferença. Primeira vez: o original. Sem diferença: nada (evento repetido, reprocessado ou dois ao mesmo tempo dão um
     lançamento só). Com diferença: **compensação** (versão seguinte, com motivo), nunca apagar. Uma origem por vez (trava
     consultiva) e versões em ordem (o banco recusa pular).
   - O banco recusa lançar fechamento sem conferência (H1).
2. **Worker** (`lancarFechamentosConferidos`, a cada 10 s e ao subir, temporizador próprio fora da entrega à produção):
   lê os eventos `caixa.fechamento_conferido` sem lançamento (de qualquer data: inclusive os da migração 0048), um por
   transação, com `SKIP LOCKED`. Erro: tenta de novo depois de 2, 4, 8, 16 s; no 5º, desiste daquele evento e alerta
   sócios, administrador e financeiro, sem travar os outros. Marca o evento como tratado pelo consumidor `financeiro`.
3. **As linhas do fechamento** são a mesma conta do relatório do fechamento: o recebido bruto da sessão (por forma,
   bandeira e canal), os estornos feitos nela, as quitações e os estornos delas e a diferença apurada. O dinheiro
   registrado mais a diferença é o dinheiro contado (menos o fundo, suprimentos e sangrias). O teste confere a soma.
4. **Faturamento** (`/financeiro/faturamento`, modelo Painel; `faturamento.ver`): Este mês, Mês passado, 7 dias e Outro
   período (até 366 dias, desde 01/01/2020). Números: Faturamento, Recebido nos caixas, Na conta dos funcionários, Contas
   pagas e Diferença dos caixas. Por forma de pagamento (crédito e débito por bandeira), por canal, por dia e por
   fechamento. **Todo número abre a origem** na gaveta (rota `/api/financeiro/faturamento/origem`): os pagamentos,
   estornos, quitações e diferenças, com o pedido (link para o Histórico para quem pode ver pedidos) e o fechamento (link
   para o relatório em Fechamentos do caixa, que passou a abrir pelo endereço `?sessao=`). A soma da origem é o número.
   À parte: fechamentos do período esperando conferência, os que entram em instantes e os caixas abertos.
5. **Contas** (`/financeiro`, lista padrão com gaveta; `financeiro.ver`): as contas a receber dos funcionários, **lidas da
   conta da E17** (mesma fonte, nenhuma tabela nova de saldo). Visões Devem, Desligados com saldo, Acima do aviso e Todos;
   chip Mês (fechamento do mês: início, comprou, pagou, ficou em aberto); a linha abre o extrato (o mesmo de Minha conta).
   O total a receber, o que ficou em aberto no mês e os desligados com saldo no alto. As contas a pagar ficam para depois.
6. **Aviso da conta** (H6 e H7): tabela de histórico do limite (`funcionario_conta_aviso_config`) e de avisos dados
   (`funcionario_conta_aviso`, chave primária = funcionário + última quitação). Bloco novo em Configurações › Caixa
   (rota `/api/caixa/conta-funcionario/aviso`). O worker confere a cada 5 minutos, lendo o saldo e a última quitação
   de novo depois da mesma trava da quitação (sem corrida). As regras de venda e quitação da E17 não mudaram.
7. **Permissões:** faturamento e a origem com `faturamento.ver`; contas a receber e o extrato com `financeiro.ver` (o
   extrato vem da própria função da E17, que confere `funcionarios.consumo` e grava a leitura na auditoria; nenhuma
   função sem permissão fica exportada); ler o limite com `caixa.configurar` e mudar com `funcionarios.aviso_conta`
   (só os sócios). Gerente (não sócio), caixa, supervisor, atendente e contador: recusados no menu, na tela e na API,
   com a recusa na auditoria. `funcionarios.consumo` passou a ser ação do financeiro (o gerente perdeu; adendo da 0041).
8. **Ponto de encaixe da sorveteria (outra parte da E21):** a origem `sorveteria_dia` e o canal `sorveteria` já são
   aceitos, e `lancarOrigem` lança qualquer origem com as mesmas regras (versão, compensação, chave única). A parte da
   sorveteria só precisa montar as linhas do dia e chamar `lancarOrigem`.
   **`lancarOrigem`, `lancarFechamento` e `lancarFechamentosConferidos` são de uso interno, sem permissão** (worker e a
   parte da sorveteria). Nenhuma rota pode chamá-las: `apps/gestao/testes/financeiro-rotas.teste.ts` lê o código das
   rotas e das páginas e quebra se aparecerem.
9. **Pix integrado (E19):** o Pago que o banco confirma (autor = o provedor, no caixa em que a cobrança foi gerada) é um
   pagamento da sessão como os outros e entra no lançamento do fechamento como forma Pix (teste).
10. **O gerente (não sócio) não lê a conta do funcionário em lugar nenhum** (decisão A do responsável). Sem
   `funcionarios.consumo`:
   - **Auditoria:** os registros da conta (compras e estornos na forma "conta do funcionário", quitações e estornos
     delas, desconto de funcionário, leituras de extrato) continuam na lista (quem, o quê, quando), mas sem os detalhes
     (valores, saldo, forma, pessoa) e sem o alvo quando o alvo é a pessoa; no lugar, "Conta do funcionário: só o
     financeiro e os sócios veem os detalhes". Esconder a linha quebraria a auditoria (RC-17); o registro fica.
   - **Alertas** `funcionario.conta_*`: não chegam nem aparecem (sino, caixa de avisos e central), também os antigos.
   - **Relatório do fechamento:** o gerente confere o caixa e vê o valor do estorno de quitação (mexe na gaveta), mas
     não de quem era ("Funcionário").
   - **Autorização pelo celular do estorno de quitação** (Atendimento › Autorizações, o alerta `caixa.autorizacao` no
     sino e na central, e a Auditoria): o resumo gravado e o do alerta dizem só "Estorno da quitação da conta de um
     funcionário, R$ X" (quem aprova precisa do valor: é dinheiro saindo da gaveta). Na lista, quem tem
     `funcionarios.consumo` (os sócios) vê de quem é e a forma, montado na hora. Alertas antigos com o nome não aparecem
     para quem não tem a ação; na Auditoria, o pedido e a resposta dessas autorizações ficam sem o resumo e o contexto.
     A tentativa de identificação errada na compra na conta (operação `conta_funcionario`) também fica sem os detalhes.
   - **Autorização pelo celular do estorno de um pagamento na conta do funcionário** (29/12/2026, achado da sondagem da
     auditoria; **hipótese H9, espera o "ok"**): o resumo gravado é "Estorno de Conta do funcionário R$ X da comanda N" e
     ia igual ao gerente e ao supervisor. Agora a forma do pagamento vai junto no registro (`forma` no pedido e na
     resposta da autorização) e a Auditoria esconde por ela (os resumos antigos, sem a forma, pelo próprio texto). Na
     tela Autorizações, no Hoje e no alerta `caixa.autorizacao`, quem não tem `financeiro.ver` (o supervisor e o gerente
     que não é sócio) lê "Estorno de conta do funcionário da comanda N (valor só para o financeiro)" e **continua
     aprovando ou recusando como hoje** (nada sai da gaveta: a conta é paga depois); os sócios e o programador veem com o
     valor. O caixa que pediu acompanha o próprio pedido com o valor (é o pagamento que ele tem na tela). O alerta é um só
     para os cargos que aprovam: leva o texto pronto sem o valor (`dados.textoSemValor`) e cada um lê o seu.
   - Na tabela "Pode / Não pode" dos cargos, a nota dessa ação é "Só os sócios" (não "só quem faz o trabalho").
   - Alterações, Histórico, busca e Hoje não mostram nada da conta (conferido no código: nenhum lê pagamentos na conta,
     quitações nem saldo).
11. **A origem que a tela abre é recalculada das tabelas do caixa** (pagamentos, estornos, quitações e apuração),
   não das linhas lançadas. Hoje as duas somas são iguais (o teste confere), porque o fechamento conferido não muda.
   Quando houver compensação (correção da origem), o lançamento tem as versões e a origem mostra o caixa como está
   agora: elas continuam batendo, mas o "antes" fica só nas versões do lançamento.

## Fica para depois
- Contas a pagar, conciliação bancária, fluxo de caixa, resultado do mês e movimentação dos sócios (RC-15).
- Taxas de cartão e o previsto x recebido das maquininhas e do Pix (com as integrações da E19 e da maquininha). O Pix
  integrado da E19 (migração 0059, em outra branch) precisa conferir que o pagamento dele tem sessão de caixa; se não
  tiver, entra como outra origem.
- O pacote contábil (E31) usa estes lançamentos.
- A sorveteria como linha própria (outra parte da E21): **feita na E21 parte 3, decisão 0046** (origem `sorveteria_dia`,
  fora dos números da casa no Faturamento).
- Correção de um fechamento já conferido (reabrir ou reconferir) não existe hoje (decisão 0039: "conferido não muda
  mais"). Quando existir, a compensação já está pronta: basta lançar de novo a origem.
- Período do Faturamento: o filtro por dia de competência usa o índice novo; medir com a loja cheia.

## Alternativas descartadas
- **Somar direto das tabelas do caixa na hora da tela, sem lançamento:** não daria para provar "uma vez só", nem guardar
  a correção como compensação, nem receber outras origens (sorveteria) no mesmo lugar.
- **Usar só a marca de "tratado" da outbox como garantia:** a marca não impede dois lançamentos se ela se perder (ex.:
  reverter a migração); a chave única do próprio lançamento impede.
- **Lançar a conta do funcionário como "a receber" separado do faturamento:** duplicaria a fonte da E17. As contas a
  receber são lidas da conta do funcionário; no faturamento ela aparece como forma de pagamento.
- **Limite do aviso só para o financeiro:** o RC-13 diz que é o gerente que define (H7).

## Consequências
- O financeiro passa a ter números que não dependem de digitação e que abrem a origem.
- A outbox ganha o segundo consumidor (`financeiro`), com a mesma marca de tratado e as mesmas tentativas.
- Novas tabelas só de inserção; reverter a 0062 guarda tudo em tabelas de arquivo e, reaplicada, o worker lança de novo.
- A tela Fechamentos do caixa abre o relatório pelo endereço `?sessao=` (sem mudar permissão).

## Critério de aceite e evidência
- `packages/dominio/testes/financeiro.teste.ts` (PostgreSQL real): linhas por dia, forma, bandeira e canal; a soma bate
  com o relatório do fechamento e o dinheiro contado; evento repetido 2 e 10 vezes, reprocessado e ao mesmo tempo dá um
  lançamento só; dois workers em conexões separadas; compensação (versão 2 e 3) e nada se apaga; versão fora de ordem e
  fechamento não conferido recusados pelo banco; o não conferido "espera" e entra depois de conferido; totais = por dia =
  por fechamento, por forma e por canal = faturamento, a origem de cada número soma o número; período inválido; evento com
  erro volta depois e desiste no 5º sem travar os outros; permissões (financeiro, sócios e administrador; gerente, caixa,
  supervisor, atendente e contador recusados, com auditoria); contas a receber com o saldo igual ao da E17 para todos,
  fechamento do mês que fecha a conta, mês passado, aviso uma vez por quitação (também com duas conexões) e o desligado.
- `apps/gestao/testes/matriz-api.teste.ts`: as 6 rotas novas, cargo por cargo.
- Mais no `financeiro.teste.ts` (revisão): Pix confirmado pelo banco; estorno feito em outro caixa (fica no caixa que
  estornou; o lançamento do outro não muda); estorno de quitação; estorno de compra na conta do funcionário; pagamento
  misto no mesmo pedido; fechamento que passa da meia-noite (cada pagamento no dia dele; simulado no banco de teste);
  só os sócios mudam o valor do aviso (gerente e administrador leem; recusa na auditoria) e a mudança avisa sócios e
  administrador; o gerente não vê consumo, saldo nem extrato de ninguém, só a própria conta; o arquivo encerra os
  pedidos que criou (não pesa nos outros arquivos).
- Teste de tela `financeiro.spec.ts`: o fechamento conferido aparece sem digitação e o não conferido espera; cada número
  abre a origem com a mesma soma; do fechamento ao relatório; carregando, erro com "Tentar de novo" e vazio; Contas com o
  desligado, a busca, o extrato pelo teclado e o mês passado; 390, 1280 e 1440 no claro e no escuro; sócios e
  administrador veem; gerente, caixa e supervisor recusados na tela e na API (403); o bloco do aviso em Configurações.
- Migração 0062 aplicada, revertida (tabelas de arquivo) e aplicada de novo.
