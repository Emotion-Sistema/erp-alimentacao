# 0079: Financeiro completo (E30): contas, plano de contas e o que vem depois

- Data: 29/12/2026
- Status: aceita em parte. O plano da E30 (`cerebro/frentes/plano-e30-financeiro.md`, hipóteses H1 a H26 do plano) teve o
  "ok para construir" do responsável em 29/12/2026, com as respostas R1 a R9 (seção "Respostas do responsável (29/12)" do
  plano). A D1 foi decidida pelo responsável em 29/12/2026; as hipóteses D2 a D8 abaixo, deste PR, aguardam o "ok" dele.
- Assunto da sessão: E30, PR 1 (base: contas e plano de contas). Os próximos PRs da E30 acrescentam adendos aqui, cada um
  com o seu cabeçalho.

## Contexto
**Fato:** o financeiro de hoje (E21, decisão 0044) só lança o que vem sozinho dos fechamentos de caixa conferidos e do dia
da sorveteria (`fin_lancamento`). Não há onde dizer em que conta o dinheiro está, nem em que categoria uma despesa entra.

**Fato (respostas de 29/12):** as contas da empresa são as que o responsável já passou: Itaú, Mercado Pago e Unicred (todas
recebem Pix), o cartão de crédito da empresa e o de débito (R1, R9), além do cofre da loja (decisões 0042 e 0069). O
financeiro começa quando o sistema oficial for lançado, e o saldo de cada conta ainda não é conhecido (R7, nas palavras dele:
"Financeiro começa quando lançar o sistema oficial, sobre saldo não sei ainda. Deixe manual se possível"). As despesas fixas
e o rateio são lançados à mão pelos sócios e pelo administrador (R5); as taxas, num cadastro manual que os sócios preenchem
depois (R4). A R7 não diz quem lança o saldo inicial (ver a D1). Só os
sócios aprovam contas (R3) e só os sócios veem as retiradas (R6). Compra paga com dinheiro do sócio investidor entra como
aporte; a fatura do cartão de crédito da empresa vira conta a pagar (R9).

**Pergunta aberta (plano, P3):** o banco de cada cartão da empresa.

## Decisão (PR 1: base)
### 1. Contas onde o dinheiro fica (H9 do plano, ajustada por R1, R7 e R9)
- Migração **0185**: `fin_conta`, da loja, com três tipos: **conta no banco** (conta corrente ou de pagamento: Itaú, Unicred,
  Mercado Pago), **cartão de crédito da empresa** (com o dia de fechamento e o de vencimento da fatura, opcionais até a P3)
  e **cofre da loja** (um por loja; sem banco).
- O tipo nunca muda; o nome, o banco, os dias do cartão e o "ativa" mudam com autor e hora, e a auditoria guarda o antes e
  o depois. Conta nunca se apaga (o banco recusa): só se desativa.
- **Saldo inicial** (`fin_conta_saldo_inicial`): lançamento manual com o dia, o valor em centavos (pode ser negativo), o
  motivo, o autor e a hora. Só inserção; corrigir é lançar outro, e vale o último. O dia é hoje ou um dia que já passou (no
  dia da loja, pelo fuso dela); só em conta ativa. O banco confere as duas coisas no gatilho, além do domínio.

### 2. Plano de contas gerencial em dois níveis (H1 do plano)
- `fin_categoria`: grupo (primeiro nível) e categoria (segundo nível), da empresa (como o cadastro de fornecedores). O tipo
  do grupo (receita, custo, despesa, investimento, sócios) diz onde a linha entra no resultado do mês (PR 18); a categoria
  tem o tipo do grupo. Nunca um terceiro nível.
- O plano inicial vem na migração: os 12 grupos da H1 (Receitas, Custo das vendas, Pessoal, Ocupação, Taxas e tarifas,
  Manutenção e materiais, Marketing, Serviços, Impostos, Financeiras, Investimentos, Sócios) e 37 categorias.
- O nome muda; o grupo, o tipo e a chave, não. Nada se apaga (o banco recusa): só se desativa. Grupo com categoria ativa não
  se desativa; categoria não fica ativa em grupo desativado. O banco confere as mesmas regras, com uma trava só para o
  plano (duas mudanças ao mesmo tempo entram uma depois da outra) e só em READ COMMITTED: em REPEATABLE READ ou
  SERIALIZABLE a consulta depois da trava veria a foto do começo da transação, então o gatilho recusa (como as migrações
  0079, 0080 e 0175).

### 3. Permissões (ação nova `financeiro.contas_gerenciar`, pela D1; ajusta a H26 do plano)
- Ver as contas, os saldos e o plano: `financeiro.ver`. Cadastrar e mudar as contas e lançar o saldo inicial:
  `financeiro.contas_gerenciar` (os dois sócios, o administrador e o programador; D1). Mexer no plano de contas:
  `financeiro.gerenciar` (os sócios, o administrador, o financeiro e o programador).
- Gerente que não é sócio, caixa, supervisor, atendente, cozinha, motoboy e contador: recusados, com a recusa na auditoria
  (RC-12, decisão 0041). Rotas novas: `GET/POST /api/financeiro/contas`, `POST /api/financeiro/contas/saldo-inicial`,
  `GET/POST /api/financeiro/plano-de-contas` (no `matriz-api.teste.ts`).
- **Auditoria (revisão do PR 700, B1):** todo registro cujo alvo começa com `fin_` (contas, saldo inicial, plano de contas e o
  que os próximos PRs gravarem) é dado do financeiro. Quem vê a auditoria sem `financeiro.ver` (pela matriz de hoje, só o
  gerente que não é sócio) vê quem, o quê e quando, sem os detalhes: sem valor, motivo, a frase com o valor, o nome e o banco
  da conta (`consultarAuditoria`, regra `ehDoFinanceiro`, uma só para a E30 inteira).
- **Regra para os próximos PRs da E30 (revisão do PR 700, N3):** todo registro da auditoria que leva valor ou dado do
  financeiro tem de ter o alvo começando por `fin_` (ex.: `fin_conta_pagar`, `fin_baixa`, `fin_extrato`). Alvo com outro
  nome passa pela auditoria com os detalhes à vista do gerente que não é sócio.
- O worker só lê as três tabelas (`papeis-regras.ts`); quem grava é a gestão.
- Fornecedores: os da E07 (`fornecedor`), sem tabela nova; o financeiro já os lê (`cadastros.ver`).
- Sem tela neste PR: a tela das contas entra no PR 12 do plano (Valores a receber, taxas e contas bancárias).

## Decidido pelo responsável neste PR
- **D1. Decidida pelo responsável em 29/12/2026: "Administrador e sócios".** Cadastrar e mudar as contas (bancos, cartão e
  cofre) e lançar o saldo inicial: ação própria `financeiro.contas_gerenciar`, dos sócios, do administrador e do programador
  (decisão 0011: "Programador pode tudo"). O cargo Financeiro vê as contas e os saldos (`financeiro.ver`), mas não cadastra
  nem lança. O plano de contas continua com `financeiro.gerenciar` (H1 do plano: "editável pelos sócios e pelo financeiro").

## Hipóteses deste PR (aguardam o "ok" do responsável)
- **D2.** O cartão de débito não é uma conta própria: o débito sai da conta do banco do cartão. Quando a P3 for respondida,
  o cartão de débito aponta para a conta do banco dele (no PR da compra recebida).
- **D3.** Categorias "fixas": as que o sistema vai usar sozinho nos próximos PRs não se desativam (o nome muda): Vendas da
  casa, Delivery, Convênio e Sorveteria (receitas); Comida e ingredientes (compra recebida, PR 6); Taxas de cartão (PR 11);
  Motoboys (PR 8); Materiais (H do plano, "Fica de fora"); Guias de impostos; Juros, Multas e Descontos obtidos (H20, PR 4);
  Pró-labore, Retiradas e Aportes (H19, PR 9).
- **D4.** Entraram no plano inicial, além da lista da H1: "Materiais" (em Manutenção e materiais, para a compra de
  materiais que o plano já põe nesta categoria), "Descontos obtidos" (em Financeiras, H20), "Divulgação" (o único item de
  Marketing), "Outras receitas", "Outros serviços" e "Equipamentos" (o item de Investimentos).
- **D5.** Nome único: a conta, na loja; a categoria, dentro do grupo (e o grupo, entre os grupos); ativa ou desativada (a
  desativada se reativa; não se cadastra outra igual).
- **D6.** O mesmo saldo inicial (mesmo dia, valor e motivo do que já vale) mandado de novo não grava outra linha (clique
  duplo); a trava da conta põe dois envios iguais em fila. Motivo diferente é outro lançamento: grava, e passa a valer.
  Pendência para o PR da tela (revisão do PR 700, L5): um reenvio atrasado do envio antigo ainda pode chegar depois de um
  novo e passar a valer; a tela manda uma chave por envio (como o caixa) e o servidor recusa a chave repetida.
- **D7.** Desativar uma conta não confere saldo nem movimento por enquanto (não há movimento ainda). Quando as baixas e as
  transferências existirem (PRs 4 e 14), desativar conta com movimento em aberto passa a pedir confirmação.
- **D8.** O plano de contas é da empresa (sem loja); as contas são da loja (o cofre é da loja). Várias lojas ficam fora da
  E30.

## Alternativas descartadas
- **Versões em tabela à parte para a conta e a categoria** (como o convênio, 0047): o pedido guarda a versão do convênio,
  mas nada aponta para a versão de uma conta ou de uma categoria; o antes e o depois na auditoria bastam, com o histórico
  do saldo inicial só por inserção.
- **Plano de contas por loja:** a loja só existe depois do primeiro acesso, e a migração precisa gravar o plano inicial; o
  plano é da empresa, como os fornecedores.
- **Saldo inicial como linha do `fin_lancamento`:** o lançamento tem origem automática e versão por diferença; o saldo
  inicial é manual, por conta, e vale o último.

## Consequências
- Os próximos PRs apontam para `fin_conta` (de onde saiu o dinheiro, extrato) e para `fin_categoria` (pela chave estável,
  nunca pelo nome).
- A volta da 0185 (só em desenvolvimento) é **recusada** quando há conta, saldo inicial ou categoria criada ou mudada por
  alguém (o histórico não se apaga, RC-17), como a 0181. Sem nada disso, ela tira as tabelas e o plano inicial sai junto
  (o plano inicial nasce com chave e com a hora da criação igual à da mudança; o gatilho troca a hora a cada mudança; uma
  categoria sem chave, mesmo sem autor, segura a volta). A volta trava as três tabelas antes de conferir: uma conta gravada
  ao mesmo tempo (transação aberta) faz a volta esperar e ser recusada, em vez de ser apagada.

## Critério de aceite e evidência
- `packages/dominio/testes/financeiro-contas.teste.ts` (PostgreSQL real): permissões cargo por cargo com a recusa na
  auditoria; os três tipos de conta, um cofre por loja, tipo que não muda (no domínio e no banco), campos conferidos, antes
  e depois na auditoria, desativar sem apagar; saldo inicial (vale o último, histórico, nada muda nem se apaga no banco,
  três envios iguais ao mesmo tempo gravam um, recusas); plano inicial, criar, mudar, desativar e reativar, terceiro nível,
  fixa e apagar recusados (no domínio e no banco), e desativar o grupo ao mesmo tempo em que se cria uma categoria nele; o
  mesmo saldo com motivo novo grava; a auditoria sem os detalhes do financeiro para todo cargo com `auditoria.ver` e sem
  `financeiro.ver`.
- `packages/banco/testes/migracao-0185.teste.ts`: ida e volta sem dados; as regras por SQL direto como `erp_app` (dois
  níveis, tipo do grupo, grupo com categoria ativa, grupo desativado, fixa, apagar, só READ COMMITTED, a trava do plano
  com duas conexões, um cofre, dias só no cartão, saldo de amanhã e em conta desativada); o worker só lê; a volta recusada
  com dados e com o plano inicial mudado, e aceita num banco sem dados.
- `apps/gestao/testes/matriz-api.teste.ts`: as 5 rotas novas, cargo por cargo.

## Adendo do PR 2 (29/12/2026): contas a pagar, lançar
### Decisão
- Migração **0197**: `fin_conta_pagar` (a conta, da loja, com a origem: hoje só `manual`), `fin_conta_pagar_versao` (a
  conta inteira em cada versão: fornecedor do cadastro da E07, opcional; categoria do plano; descrição; mês de competência;
  valor = soma das parcelas; motivo a partir da 2; a chave do envio), `fin_conta_pagar_parcela` (número, vencimento, valor,
  linha do boleto), `fin_conta_pagar_cancelamento` (uma vez por conta, com motivo) e `fin_conta_pagar_anexo`. Tudo só por
  inserção (gatilhos recusam mudar e apagar).
- **Mudar** grava a versão seguinte, inteira, com motivo; a pessoa diz qual versão estava vendo e, se outra mudou antes, é
  recusada ("abra de novo"). Conteúdo igual ao atual não grava. **Cancelar** grava o cancelamento, uma vez só; depois a conta
  não muda nem recebe anexo. A aprovação (PR 3) e o pagamento (PR 4) vêm depois.
- **Chave por envio** (revisão do PR 700, L5): cada envio leva uma chave sorteada pela tela, única no banco; o mesmo envio
  repetido (clique duplo, reenvio atrasado) devolve o que já foi gravado. Uma trava pela chave põe envios iguais em fila.
- **Banco confere:** soma e números das parcelas no fim da transação; parcela só junto da sua versão; versões em ordem;
  categoria de segundo nível, ativa, de custo, despesa ou investimento; fornecedor ativo; conta cancelada não muda; até 5
  anexos; PDF pelo começo do arquivo; só READ COMMITTED; a conta travada em cada mudança.
- **Boleto (H6):** a linha digitável é conferida pelo padrão público (FEBRABAN): boleto de banco (47 números: três campos pelo
  módulo 10, dígito geral pelo módulo 11, fator de vencimento e valor) e arrecadação (48, começa com 8: blocos pelo módulo
  10 ou 11). Valor e vencimento que a linha traz têm de bater com a parcela. Grava só os números. Não paga nada.
- **Anexos (H5):** foto refeita em WebP pelo servidor (sem dados escondidos) ou PDF guardado como veio, até 5 MB; outro
  arquivo é recusado; só para baixar (`content-disposition: attachment`, sem o navegador adivinhar o tipo); até 5 por conta;
  o mesmo arquivo não duplica.
- **Permissões (H3 do plano):** ver, listar e baixar o anexo com `financeiro.ver`; lançar, mudar, cancelar, anexar e conferir
  o boleto com `financeiro.gerenciar` (sócios, administrador, financeiro e programador). A D1 (contas e saldo inicial só dos
  sócios e do administrador) não muda as contas a pagar. Auditoria com o alvo `fin_conta_pagar` e `fin_conta_pagar_anexo`
  (regra `fin_`). O worker só lê as cinco tabelas.
- Rotas: `GET/POST /api/financeiro/contas-a-pagar`, `GET .../conta`, `POST .../mudar`, `POST .../cancelar`, `POST .../boleto`,
  `GET/POST .../anexo`. Sem tela (a tela é o PR 5).

### Hipóteses deste PR (aguardam o "ok" do responsável)
- **D9.** O fornecedor é opcional (conta de energia, guia de imposto, aluguel de pessoa física nem sempre estão no cadastro); a
  descrição é obrigatória.
- **D10.** Conta a pagar só em categoria de custo, despesa ou investimento. Receita não é conta a pagar; o pró-labore, as
  retiradas e os aportes ficam no movimento dos sócios (PR 9), que só os sócios veem (R6).
- **D11.** Até 60 parcelas, em ordem de vencimento; competência e vencimento de 2020 até 10 anos à frente.
- **D12.** O fator de vencimento do boleto recomeçou em 1000 em 22/02/2025: vale a data mais perto de hoje entre as duas
  contagens. A arrecadação (48 números) não tem vencimento em lugar padrão: fica sem leitura.
- **D13.** Mudar a conta é mandar a conta inteira de novo (a tela manda o formulário todo); mudar depois de aprovada ou paga
  é regra dos PRs 3 e 4.

### Revisão do PR 727 (aprovado com leves; decisões do coordenador)
- **H-C1 (hipótese do coordenador, L6):** o mesmo boleto (a linha digitável) não entra numa parcela ainda aberta de outra conta
  da loja que não esteja cancelada, nem duas vezes na mesma conta: "Este boleto já está lançado na conta X. Confira antes de
  lançar de novo." O gatilho da parcela confere com uma trava por loja e boleto (dois lançamentos ao mesmo tempo: só um entra).
  Hoje toda parcela está aberta; quando o pagamento existir (PR 4), "aberta" passa a ser "não paga".
- **H-C2 (decisão do coordenador, L5):** a mesma chave de envio com outros dados é recusada (409): "Este lançamento já foi
  gravado com outros dados. Abra a conta de novo." Vale para lançar e mudar. A tela troca a chave só depois de uma resposta 2xx
  (regra do PR 711).
- **L9:** mudar a conta aceita a categoria e o fornecedor que já estavam na versão anterior, mesmo desativados depois (adiar o
  vencimento não obriga a reclassificar); uma escolha nova continua exigindo item ativo.
- **L1 e L7:** a soma das parcelas é conferida também por um gatilho adiado na parcela (antecipar as conferências com
  `SET CONSTRAINTS ALL IMMEDIATE` não deixa acrescentar parcela fora da soma); a conta não nasce sem versão (gatilho adiado na
  conta); a lista e a tela da conta toleram uma conta sem versão (fica de fora).
- **L4:** o nome do anexo termina sempre com a extensão do que foi guardado (`.pdf` ou `.webp`). **L8:** a gestão grava por
  coluna, sem o número nem a hora do registro (fecha o `OVERRIDING SYSTEM VALUE`). **L10:** metade de caractere (meio emoji)
  na descrição, no motivo ou no nome do arquivo vira recusa clara.
- **Para os PRs 6 a 8 (compra recebida, despesas fixas, motoboys):** uma versão gravada dentro de um SAVEPOINT faz as
  parcelas serem recusadas (a regra "parcela junto da versão" compara com a transação de agora, e o SAVEPOINT tem outra).
  Grave a versão e as parcelas no mesmo nível, sem SAVEPOINT entre elas.
- As duas linhas públicas de arrecadação conferidas na revisão (módulo 10, R$ 143,59; módulo 11, R$ 46.052,46) entraram no
  teste do boleto.

### Pergunta ao responsável
- Um boleto de banco e uma conta de consumo de verdade (pode ser antigo, já pago), para conferir a leitura. O boleto de banco
  foi conferido com o exemplo público da documentação; a conta de consumo, com duas linhas públicas (módulo 10 e 11).

### Evidência
- `packages/dominio/testes/financeiro-contas-a-pagar.teste.ts` (PostgreSQL real): permissões cargo por cargo, com a recusa na
  auditoria; lançar com parcelas; recusas (grupo, receita, sócios, categoria e fornecedor desativados, datas, ordem,
  centavos); boleto batendo e não batendo; o mesmo envio de novo e três ao mesmo tempo (uma conta só); mudar com versão,
  motivo e reenvio; duas mudanças ao mesmo tempo (uma passa); cancelar; outra loja; anexos; a auditoria sem os detalhes para
  quem não vê o financeiro.
- `packages/dominio/testes/boleto.teste.ts`: o exemplo da documentação, cada número trocado recusado, fator de vencimento e
  arrecadação.
- `packages/banco/testes/migracao-0197.teste.ts`: ida e volta sem dados; as regras por SQL direto como `erp_app`; o worker só
  lê; a volta recusada com dados e com uma conta gravada ao mesmo tempo.

## Adendo do PR 3 (29/12/2026): contas a pagar, aprovar
### Decisão
- **Quem aprova:** os dois sócios e o programador, numa ação nova e exclusiva, `financeiro.contas_pagar_aprovar`. Respostas do
  responsável: R3 ("Só Sócios") e **P1, decidida pelo responsável em 29/12/2026: "Programador aprova"**. O administrador, o
  financeiro e o gerente (não sócio) não aprovam.
- Migração **0200**: `fin_conta_pagar_aprovacao` (conta, versão aprovada, autor, hora), só por inserção, uma por conta e versão;
  a função `fin_pode_aprovar_conta` (a mesma lista de cargos do aplicativo; o teste confere as duas); o gatilho confere, com a
  conta travada e só em READ COMMITTED, que a versão é a que vale, que a conta não está cancelada, que quem aprova tem o cargo
  e que não criou a conta nem gravou a versão. A gestão grava por coluna; o worker só lê.
- **Situação** da conta: "a aprovar", "aprovada" ou "cancelada"; a lista filtra por elas. Aprovada = há aprovação da versão
  que vale.
- **Índice parcial** `fin_conta_pagar_parcela_boleto` (só as parcelas com boleto) para a busca do boleto repetido (conferência
  do PR 727, N3), criado com `lock_timeout`.
- Rota `POST /api/financeiro/contas-a-pagar/aprovar`; auditoria no alvo `fin_conta_pagar` (regra `fin_`).
- Leves da conferência do PR 727: o corte do nome do anexo conta caracteres inteiros (N1); a ordem das travas dos boletos tem
  teste (N2).

### Hipóteses deste PR (aprovadas como hipótese pelo coordenador; aguardam o "ok" do responsável)
- **D14. (decisão do coordenador na revisão do PR 736, L2)** Quem criou a conta ou gravou QUALQUER versão dela não a aprova
  (o sócio que mudou o valor não aprova o valor que ele mesmo pôs, mesmo que outra pessoa mexa depois só na descrição).
  Conferido no domínio e no banco.
- **D15.** A aprovação vale para uma versão: qualquer mudança pede aprovação de novo; cancelar não.
- **D16.** Sem "desfazer aprovação" neste PR: quem quiser reavaliar muda a conta (com motivo) ou cancela.
- **D17.** O banco confere de novo o cargo de quem aprova.
- **D18.** A exceção da despesa fixa cujo modelo um sócio aprovou (H13) fica para o PR 7.

### Revisão do PR 736 (aprovado com leves; escolhas do coordenador)
- **L1:** a lista e o detalhe mostram "aprovada" só quando a versão MOSTRADA foi aprovada (as versões e as aprovações vêm
  de leituras separadas; se a conta mudou entre elas, aparece "a aprovar"). **Para o PR 4:** o pagamento confere a aprovação
  no banco, com a conta travada, nunca pela lista.
- **L3:** a trava da conta tem teste nos dois caminhos (o domínio e o gatilho), com a mudança aberta noutra conexão.
- **L5:** na auditoria, a aprovação da conta a pagar aparece inteira para quem tem `financeiro.ver` (o administrador), porque
  os mesmos dados já estão no detalhe da conta (`ACOES_FINANCEIRAS_A_QUEM_VE` em `consultas.ts`); as outras ações financeiras
  continuam pedindo a própria ação (a regra do motoboy), e o gerente que não é sócio continua sem ver.

### Evidência
- `packages/dominio/testes/financeiro-contas-a-pagar-aprovar.teste.ts`: quem aprova e quem é recusado (com a recusa na
  auditoria); D14, D15; versão vista desatualizada, cancelada, outra conta, repetida; mudar e aprovar ao mesmo tempo; N1; N2
  (dois lançamentos com os boletos A,B e B,A terminam sem se travar).
- `packages/banco/testes/migracao-0200.teste.ts`: ida e volta sem dados (com o índice); a lista do banco igual à do
  aplicativo; as regras por SQL direto como `erp_app`; o worker só lê; a volta recusada com aprovação.


## Adendo do PR 4 (29/12/2026): contas a pagar, pagar (baixa)
### Decisão
- O pagamento continua no aplicativo do banco; aqui ele é **registrado** (a baixa). Migração **0202**: `fin_conta_pagar_baixa`
  (a parcela da versão paga, a conta de onde saiu o dinheiro, o dia, o valor da parcela coberto e, à parte, juros, multa e
  desconto, H20; a chave do envio; autor e hora), `fin_conta_pagar_baixa_comprovante` (foto refeita em WebP ou PDF, um por
  baixa, só junto dela) e `fin_conta_pagar_baixa_estorno` (uma vez por baixa, com motivo). Tudo só por inserção.
- **Só conta aprovada é paga**: o domínio e o gatilho conferem a aprovação da versão que vale, com a conta travada, nunca pela
  lista (revisão do PR 736, L1). Pagamento parcial: o que falta fica em aberto; nunca passa do que falta da parcela (também
  com dois pagamentos ao mesmo tempo). O total pago = coberto + juros + multa − desconto. Juros, multa e desconto entram nas
  categorias fixas Juros, Multas e Descontos obtidos (grupo Financeiras) quando o resultado do mês as ler (PR 18).
- **Situação** da conta: "a aprovar", "aprovada", "paga em parte", "paga" ou "cancelada" (pelo que está pago em cada parcela
  da versão mostrada, sem os estornados). O detalhe mostra os pagamentos, o que está pago e o que falta de cada parcela.
- **Estorno**: com motivo, uma vez; a parcela volta a ficar em aberto.
- Rotas `POST /api/financeiro/contas-a-pagar/pagar`, `POST .../estornar-pagamento` e `GET .../comprovante`; `financeiro.gerenciar`
  para pagar e estornar, `financeiro.ver` para baixar o comprovante. Auditoria no alvo `fin_conta_pagar_baixa` (regra `fin_`).
- Leve do PR 736: a frase da recusa da aprovação passa a ser "Só os sócios e o programador aprovam contas a pagar." (0202
  recria a função da 0200; a volta devolve a antiga).

### Hipóteses deste PR (D19 a D22 e D24 aprovadas como hipótese pelo coordenador, aguardam o "ok" do responsável; D23 e D25 decididas pelo responsável em 30/12/2026, a D23 com a leitura do coordenador; D26 hipótese da revisão)
- **D19 (H4).** Registra o pagamento quem tem `financeiro.gerenciar`, sempre depois da aprovação; quem lançou a conta pode
  registrar, desde que outra pessoa tenha aprovado.
- **D20.** Conta com pagamento em vigor não muda nem é cancelada: estorne o pagamento antes (o banco confere).
- **D21.** O dia do pagamento é hoje ou um dia que já passou (no dia da loja; o banco confere).
- **D22.** O desconto não passa do valor coberto da parcela.
- **D23. Decidido pelo responsável em 30/12/2026 ("Quem registrou"), com a leitura do coordenador (revisão do PR 740, B1).**
  Estorna **quem registrou aquele pagamento OU os sócios e o programador** (os mesmos da aprovação, `fin_pode_aprovar_conta`):
  se quem registrou sair da empresa, um sócio resolve. Os outros com `financeiro.gerenciar` (administrador, financeiro) são
  recusados, com a recusa na auditoria. Sempre com motivo e autor. A regra está no domínio (`estornarPagamentoDaConta`) e no
  gatilho do estorno (`fin_conta_pagar_baixa_estorno_regra`, 0202). O registro do estorno na auditoria traz a parcela, o valor
  (principal, juros, multa, desconto e total) e quem tinha registrado o pagamento (L3).
- **D26 (hipótese, revisão do PR 740, L4).** Desconto igual ao valor coberto (desconto de 100%, total pago zero) é aceito: a
  parcela fica paga sem dinheiro saindo (ex.: um fornecedor que perdoa a parcela). O "não passa do valor" da D22 continua.
- **D24.** O comprovante é opcional e não se troca depois (o banco recusa comprovante fora da transação da baixa): para trocar,
  estorne e pague de novo.
- **D25. Decidido pelo responsável em 30/12/2026 ("Paga no dia"; resposta R9).** Pago no cartão de crédito da empresa, a conta
  fica "paga" no dia; a fatura do cartão vira uma conta a pagar própria. De onde o dinheiro pode sair está numa lista só, `fin_conta_pagar_pode_sair_de` (banco,
  cofre e cartão de crédito): tirar o cartão é tirá-lo de lá.

### Ajustes da revisão do PR 740
- **L1.** A lista calcula a situação na própria consulta, antes do limite: o corte de N contas não esconde a conta da situação
  pedida. Nova situação de filtro `em_aberto` (a aprovar, aprovada e paga em parte), para a agenda da tela.
- **L5.** O reenvio de um pagamento já estornado (mesma chave) devolve a situação de agora com o aviso "Este pagamento foi
  estornado por ..."; a tela mostra a situação de agora, nunca "pago".
- **L6.** `fin_conta_pagar_sem_pagamento` também trava a conta: a regra não depende da ordem dos nomes dos gatilhos.

### Limite conhecido (L7)
- O reenvio do mesmo pagamento com comprovante em foto compara o arquivo já refeito (o sistema refaz a foto ao gravar). Se a
  biblioteca de imagem mudar entre o envio e o reenvio (uma atualização do sistema no meio), a mesma foto gera outro arquivo e o
  reenvio é recusado com "já foi gravado com outros dados". É raro, só recusa (nunca grava em dobro) e a pessoa abre a conta de
  novo e vê o pagamento já gravado.

### Evidência
- `packages/dominio/testes/financeiro-contas-a-pagar-pagar.teste.ts`: permissões; quem estorna (B1); a lista com limite pequeno
  (L1); outra loja não paga, não estorna e não baixa o comprovante (L2); a auditoria do estorno (L3); desconto de 100% (D26);
  o reenvio de pagamento estornado (L5); só aprovada; parcial, quitação, o que falta,
  juros, multa e desconto; recusas (desconto, centavos, dia futuro, conta desativada ou de outra loja); cartão da empresa (D25);
  a chave do envio; dois pagamentos ao mesmo tempo (só um entra); D20 e o estorno (D23); cancelada; comprovante; auditoria.
- `packages/banco/testes/migracao-0202.teste.ts`: ida e volta (com a frase da aprovação); as regras por SQL direto como
  `erp_app`; dois pagamentos ao mesmo tempo pelo gatilho; o worker só lê; a volta recusada com pagamento.

## Adendo do PR 5 (30/12/2026): tela das contas a pagar
### Decisão
- Tela `/financeiro/contas-a-pagar` ("Contas a pagar", menu do Financeiro e menu agrupado, `financeiro.ver`), na lista padrão
  com gaveta (decisão 0042; linha 75 do inventário). Lista, formulário de lançar e mudar, aprovar, registrar e estornar o
  pagamento, anexos e histórico, todos pelas rotas dos PRs 2 a 4 (nenhuma regra nova de dinheiro na tela; o servidor confere).
- A tela lê, ao abrir, tudo que falta pagar (`situacao=em_aberto`, até 500, a situação separada antes do limite: L1 do PR 740);
  com mais de 500, o corte fica com as MAIS ANTIGAS (as mais atrasadas) e a tela avisa (revisão do PR 748, L2). Pagas e
  Canceladas fazem a própria leitura (as 200 mais novas) quando a pessoa abre a visão. 50 linhas por página (L7).
- A lista ganhou `faltaCentavos`, `proximoVencimento` (a primeira parcela que ainda falta pagar) e `emAberto` (as parcelas que
  faltam pagar, com o que falta de cada uma); o detalhe ganhou `podeEstornar` em cada pagamento (a mesma regra da D23: quem
  registrou, os sócios e o programador).
- **O envio que pode ter entrado (revisão do PR 748, B1; a regra do caixa, PR 732):** lançar, mudar e pagar são guardados na
  aba (`sessionStorage`) ANTES de ir ao servidor, com a chave e o que foi preenchido (nada sensível; o arquivo do comprovante
  não). Uma pendência por ação e alvo: lançar (por aba), mudar (por conta), pagar (por conta e parcela), e por pessoa. Se a
  resposta se perde e a pessoa fecha a gaveta ou toca em Voltar, a tela avisa ("pode ter entrado") e, ao abrir de novo, volta
  com o mesmo conteúdo e a mesma chave: tocar de novo confere sem gravar de novo. Só 2xx ou 409 apagam a pendência (um 401, um
  5xx ou a falta de resposta, não); depois de qualquer falha, a conta e a lista são lidas de novo. Limite conhecido: outra aba e
  outro aparelho não veem a pendência.
- **Segunda rodada da revisão do PR 748 (aprovado; decisões do coordenador, padrão do caixa):**
  - L1: o 409 traz o código em `dados.codigo` (`ja_gravado`: a chave já entrou com outros dados; `versao_mudou`: a conta mudou
    enquanto a pessoa olhava). A tela só diz "o envio anterior já entrou" com `ja_gravado`; com `versao_mudou`, manda abrir a
    conta de novo.
  - L2: uma recusa clara (4xx que não é 401, inclusive o 409 `versao_mudou`) apaga a pendência quando a chave foi enviada uma
    vez só (a contagem do caixa, #754). Não contam: o 409 sem código, o 401, o 5xx e a falta de resposta. "Descartar este
    envio", com confirmação, tira o aviso.
  - L3: com a chave da gaveta já enviada, o reenvio vai direto ao servidor (sem a conferência "passa do que falta").
  - L4: a resposta que chega com a gaveta de lançar já fechada (ou o pagamento depois de Voltar) só relê a lista e a conta;
    não abre nem troca a gaveta.
- **Para depois (L5 da segunda rodada):** a busca de Pagas e Canceladas é feita na tela, nas 200 mais novas lidas; buscar no
  servidor (para achar uma conta paga mais antiga) fica para um próximo PR.
- O formulário só oferece as categorias de custo, despesa e investimento (D10; L3). A gaveta mostra o número da conta e a
  busca aceita o número (L5). Com uma gaveta aberta, "Lançar conta" vira o botão secundário (L6). Os botões do pagamento ficam
  no rodapé da gaveta (L8).
- O alerta de vencimento (H23, um por conta por dia, pelo worker) fica para o PR 5b: precisa de uma tabela para não repetir
  o aviso, ou seja, de uma migração (número a pedir ao coordenador).

### Hipóteses deste PR (escolhas pela recomendação, autorizadas para a noite; aguardam o "ok" do responsável)
- **D27. As visões da agenda (corrigida na revisão do PR 748, B2, decisão do coordenador).** A pagar (padrão), Atrasadas, Vence
  hoje, Próximos 7 dias (de hoje até daqui a 6 dias), A aprovar, Pagas e Canceladas, pelo dia da loja. A classificação é POR
  PARCELA EM ABERTO: a conta aparece em toda visão em que tiver alguma parcela (uma conta com parcelas de ontem, de hoje e de
  daqui a 20 dias está em Atrasadas, Vence hoje e Próximos 7 dias), e o número de cada visão soma só as parcelas daquela visão
  (`parcelasDaVisao` e `faltaNaVisao`). Os números do topo: atrasado, vence hoje, próximos 7 dias (em reais) e quantas esperam
  a aprovação; cada um abre a visão dele.
- **D28. A ordem.** Sem ordem escolhida, a agenda vai pelo vencimento (o mais antigo primeiro); Pagas e Canceladas, a mais
  nova primeiro.
- **D29. A linha do boleto preenche e trava (texto corrigido na revisão do PR 748, L4).** Ao colar a linha digitável na
  parcela, o vencimento e o valor que ela traz entram sozinhos e não podem ser diferentes dela (o servidor recusa): na tela os
  dois ficam travados, com o aviso; para mudar, apague a linha. A conferência é a mesma do servidor (`lerLinhaDigitavel`).
- **D30. Mais uma parcela.** O botão copia o valor da última e põe o vencimento um mês depois; quando o dia não existe no mês
  seguinte, o último dia dele (31/01 vira 28/02; L1; `vencimentoDoMesSeguinte`).
- **D31. Registrar pagamento** sugere a primeira parcela em aberto, o que falta dela e o dia de hoje; a origem é escolhida
  (sem padrão), só entre as contas ativas de banco, cofre e cartão da empresa (D25).
- **D32. Anexos.** A conta cancelada não recebe anexo pela tela; a conta paga ainda recebe (a nota que chega depois).

## Adendo do PR 5b (30/12/2026): aviso de vencimento das contas a pagar (H23)
### Decisão
- O worker, de hora em hora (fila `financeiro-contas-a-pagar-vencimento`, minuto 20, também ao subir), avisa a conta
  **atrasada**, a que **vence hoje** e a que **vence amanhã**, no dia da loja (fuso da unidade), **uma vez por conta por dia** (H23). A marca é a
  tabela `fin_conta_pagar_aviso` (migração 0205; chave conta e dia), gravada na mesma transação do aviso, sob uma trava da conta
  e do dia: dois workers ao mesmo tempo dão um aviso só. Só se acrescenta (RC-17); só o worker grava, por coluna; a gestão lê.
- "Falta pagar" é o da versão que vale, sem os pagamentos estornados (a mesma conta da lista). A cancelada e a paga não avisam;
  o pagamento estornado volta a avisar.
- O aviso traz a descrição, a parcela, o vencimento e o que falta (sem fornecedor nem categoria), com a prioridade urgente na
  atrasada e na de hoje e normal na de amanhã, e vale 24 horas (no dia seguinte sai outro, se ainda faltar pagar).

### Hipóteses deste PR (escolhas pela recomendação, autorizadas para a noite; aguardam o "ok" do responsável)
- **D33. Quem recebe (com a decisão do coordenador na revisão do PR 765):** os sócios (dono e gerente geral), o
  administrador, o financeiro e o programador (que também aprova as contas), escritos por extenso em
  `CARGOS_DO_AVISO_DE_VENCIMENTO`. O H23 fala em "financeiro e sócios"; o administrador entrou porque também cuida das contas
  (D1). O gerente que não é sócio não recebe (teste).
- **D34. A conta a aprovar também avisa**, com "Ainda falta a aprovação de um sócio." no texto.
- **D35. A ordem é atrasada, vence hoje, vence amanhã:** com uma parcela atrasada e outra vencendo hoje ou amanhã, sai o aviso
  da atrasada; com uma vencendo hoje e outra amanhã, o de hoje (um por conta por dia).
- **D36. "Vence hoje" também avisa** (decisão do coordenador de 30/12/2026, pela autorização do responsável para a noite: é o
  aviso mais útil para quem paga), uma vez por conta no dia, urgente. A hipótese inicial (não avisar no dia) foi trocada.

### Revisão do PR 765 (aprovado; decisões do coordenador)
- L1: o sistema resolve o aviso sozinho (`fin_conta_pagar_aviso_resolvido_em`, lido por `RESOLVIDO_PELO_SISTEMA_EM`) quando a
  parcela avisada recebe pagamento (inteiro ou em parte: o aviso do dia seguinte vem com o valor novo), a conta é cancelada
  ou mudada (versão nova). A marca guarda a versão da conta.
- L3: os três tipos estão no catálogo da central de alertas, com título, ícone e o destino `/financeiro/contas-a-pagar`
  (exige `financeiro.ver`). L4: `lock_timeout` de 5 s na ida da 0205. L5: o aviso vale até o fim do dia da loja.
- L6 (fica como está): um aviso por conta, como pede o H23; o coordenador pergunta ao responsável se ele prefere um resumo.
  **Respondido pelo responsável em 31/12/2026: "Um aviso para cada e um aviso com resumo."** O aviso de cada conta continua e
  entra o resumo do dia (adendo do resumo das contas a pagar, D86 a D89, migração 0230).
- Terceira rodada (N1 a N5): a versão nova só resolve o aviso se a parcela avisada mudou de vencimento ou de valor (mudar só
  o texto não resolve); o pagamento resolve por comparação de valores (o que falta agora na parcela, na versão avisada, menor
  que o `falta_centavos` da marca), não por horário: o pagamento gravado no mesmo instante do aviso conta, e o estorno faz o
  aviso voltar; o aviso da atrasada cita também a parcela que vence hoje; uma marca por aviso (`UNIQUE (aviso_id)`).

### Evidência
- `packages/dominio/testes/financeiro-contas-a-pagar-aviso.teste.ts`: atrasada, vence hoje e vence amanhã avisam; depois de
  amanhã, paga e cancelada, não; um por dia (de novo no mesmo dia: nada; no dia seguinte: de novo); a ordem atrasada, hoje,
  amanhã; o que falta sem o pago; estornado volta a avisar; quatro voltas ao mesmo tempo dão um aviso por conta; a marca não muda.
- `packages/banco/testes/migracao-0205.teste.ts`: ida e volta; um por conta por dia; os CHECK; só o worker grava (por coluna,
  sem a hora); a gestão só lê; nada muda nem se apaga; a volta recusada com aviso.
- `apps/worker/testes/agendadas.teste.ts`: a tarefa nova agendada no fuso da loja e rodando ao subir.
- Sabotagens: 11, todas vermelhas (sem a marca do dia, sem a trava, cancelada entra, estornado conta como pago, vence hoje
  não avisa, vence hoje marcado como amanhã, amanhã antes de hoje, amanhã antes da atrasada, o banco sem o tipo vence_hoje,
  chave por tipo, a gestão grava).

## Adendo do PR 6 (30/12/2026): a compra recebida vira conta a pagar (critério 1; H11 e H12)
### Decisão
- O worker, de 5 em 5 minutos (e ao subir; fila `financeiro-compras-recebidas`), transforma a entrada de mercadoria (E09) com
  fornecedor e custo informado em UMA conta a pagar de origem "compra" (migração 0212): a entrada é a chave (ligação UNIQUE
  `fin_conta_pagar_compra`, a chave da versão e uma trava por entrada; dois workers ao mesmo tempo dão uma conta só). A conta
  nasce "a aprovar", com uma parcela, o valor informado dos itens (ou o da correção de custo mais nova), o fornecedor
  (se ainda ativo), a competência do mês da nota (ou da entrada) e "quem lançou" = quem deu a entrada.
- Na entrada, quem dá a entrada (o gerente, que não vê o financeiro: H12) pode informar **"Vence em"** (opcional,
  `estoque_entrada_vencimento`, gravado junto da entrada pela gestão).
- **Acertos, um por movimento** (`fin_conta_pagar_compra_acerto`): a entrada desfeita cancela a conta sem pagamento (o motivo diz
  que a entrada foi desfeita; o autor é quem desfez) e avisa o financeiro se a conta já tem pagamento; o custo corrigido dá a
  versão nova à conta ou avisa (D39).
- O worker passa a gravar a conta da compra, por coluna (sem o número nem a hora), e tem o UPDATE em `fin_conta_pagar` só para
  as travas dos gatilhos (o de "nada muda" recusa qualquer mudança). A gestão só lê a ligação e os acertos.
- A gaveta da conta mostra a origem ("Compra recebida, entrada de mercadoria nº X").

### Hipóteses deste PR (escolhas pela recomendação, autorizadas para a noite; aguardam o "ok" do responsável)
- **D37. Sem "Vence em"** (decisão do coordenador na revisão do PR 768; a confirmar com o responsável), a conta nasce vencendo
  **30 dias depois da entrada**: não nasce atrasada nem com aviso urgente, e aparece na agenda a tempo de o financeiro conferir
  a data certa (Mudar). Sem uma situação nova "a completar".
  **Atualizada pela resposta do responsável de 31/12/2026 ("É possível isso ser manual? Daí combina direto com cada
  fornecedor."), com a decisão do coordenador (migração 0231; adendo do prazo do fornecedor, abaixo):** o cadastro de cada
  fornecedor ganha o campo manual "Prazo de pagamento (dias)". Sem "Vence em", a conta vence esse prazo depois da entrada. O
  fornecedor sem prazo cadastrado continua com os 30 dias, e a conta nasce com o aviso ao financeiro "Confira o vencimento da
  conta nº N (compra de <fornecedor> em <data>): o fornecedor não tem prazo cadastrado. Mude o vencimento desta conta, se
  precisar, e cadastre o prazo no fornecedor para as próximas." (texto da revisão do PR 789, L3). O "Vence em" digitado na
  entrada continua valendo acima de tudo.
- **D38. A categoria** é "Comida e ingredientes" (`custo.comida`); o financeiro muda na conta se for outra (bebidas,
  embalagens).
- **D39. Custo corrigido:** a conta que está como nasceu (só versões da compra, uma parcela, sem pagamento) ganha a versão com o
  valor novo e volta a "a aprovar"; a que alguém mudou à mão (ex.: dividida em parcelas) ou que já tem pagamento fica como está
  e o financeiro é avisado. O mesmo valor não muda nada. Quem corrige o custo é o autor da versão nova: se for um sócio, ele
  não aprova aquela conta (D14); outro sócio ou o programador aprova (revisão do PR 768, L8).
- **D40. Desde quando:** só as entradas dadas depois da 0212 (`fin_compra_inicio`) viram conta (R7: o financeiro começa quando
  o sistema oficial for lançado); as de antes ficam como estavam.
- **D41. O que não vira conta, e o valor incompleto (decisão do coordenador na revisão do PR 768, L1):** entrada sem fornecedor
  (doação, troca) e entrada sem nenhum custo informado não viram conta (se depois o custo for corrigido para um valor, a conta
  nasce na volta seguinte). Com custo só em parte das linhas, a conta nasce com a soma do que foi informado e o financeiro
  recebe o aviso "valor incompleto: X de Y linhas sem custo". O mesmo item em duas linhas, com valor numa só, leva o valor
  dessa linha (nunca zera): o custo informado de cada item fica à parte (`estoque_entrada_item_informado`), porque o estoque
  guarda o item já com o estimado das linhas sem valor.
  **⚠ A confirmar com o responsável (3ª rodada da revisão do PR 768, L3): a compra COM fornecedor e SEM nenhum custo informado
  (só o custo estimado) NÃO gera conta a pagar NEM aviso ao financeiro.** Ela só vira conta se o custo for corrigido depois.
  **Respondido pelo responsável em 31/12/2026: "Pode gerar aviso."** (migração 0231; adendo do prazo do fornecedor, abaixo): a
  compra com fornecedor e sem nenhum custo continua sem virar conta, e passa a gerar um aviso ao financeiro e ao gerente, um por
  entrada: "A compra de <fornecedor> em <data> entrou sem valor e não virou conta a pagar. Peça ao gerente ou ao administrador
  para informar o custo na entrada. Não lance a conta à mão: ela nasce sozinha quando o custo for informado." (texto da revisão
  do PR 789, L1). O aviso some sozinho quando o custo é informado e a conta nasce. O custo informado como R$ 0,00 não avisa nem
  vira conta (D105).
- **D42. "Já pago" na entrada (H11, R9) fica para o PR 6b:** a forma (Pix, cartão da empresa com a fatura, débito, cofre ou o
  dinheiro do sócio investidor como aporte, que depende do PR 9) precisa da escolha da conta de onde saiu o dinheiro e da
  aprovação; até lá, o financeiro registra o pagamento na conta. **Feito no PR 6b** (adendo abaixo, D149 a D152): três formas, e a
  conta nasce paga sem aprovação.
- **D43. A conta da compra nasce "a aprovar"** e "quem lançou" é quem deu a entrada: se for um sócio, ele não aprova a própria
  compra (D14); outro sócio ou o programador aprova.
- **D44. A loja da conta** é a primeira unidade: o estoque é de uma loja só (como os avisos do estoque).
- **D45. O aviso** da compra desfeita (com pagamento) e do custo corrigido (em conta mudada ou paga) vai aos sócios, ao
  administrador, ao financeiro e ao programador (como o D33).

### Revisão do PR 768 (reprovado; decisões do coordenador)
- B1: o dado que o estoque aceita e a conta recusaria não trava mais a compra: o motivo de desfazer tem as quebras de linha e
  as tabulações trocadas por espaço; a nota com data antes de 2020 (ou além de 10 anos) usa o mês da entrada; a compra que falha
  ao virar conta registra a tentativa (`fin_compra_tentativa`), vai para o fim da fila e, na 3ª, sai da fila com um aviso ao
  financeiro (um por entrada, `fin_compra_falha_aviso`); as outras seguem.
- L2: um gatilho recusa o worker numa conta que não é da compra (conta, versão, parcela ou cancelamento). L3: `lock_timeout` de
  5 s na ida da 0212. L4: os quatro tipos de aviso da compra no catálogo da central (destino Contas a pagar, `financeiro.ver`).
  L5: a conta da compra gera a auditoria da manual (lançar, mudar, cancelar; alvo `fin_conta_pagar`). L6: os textos cortados por
  caractere inteiro.

### 2ª rodada da revisão do PR 768 (reprovado no head 6795360a; decisões do coordenador)
- B1: a fila só leva a entrada com algum dinheiro informado (na entrada ou numa correção de custo, pela mesma conta do valor da
  compra): as compras só com custo estimado não ocupam mais o lugar das outras; a que recebe custo depois entra na fila.
- L1: o erro passageiro (deadlock 40P01, serialização 40001, trava ocupada ou `lock_timeout` 55P03, o banco parando 57P01 a
  57P03, a conexão, classe 08 ou caída do lado do Node) não conta como tentativa. No máximo uma falha contada por movimento a
  cada volta; a 2ª tentativa só 30 minutos depois da 1ª falha, a 3ª só 2 horas depois da 2ª.
- L2: antes de contar a falha, confere se a conta já existe, se a entrada foi desfeita ou se o acerto já entrou (outro worker
  chegou antes): aí não conta nem avisa.
- L3: o aviso diz só "A compra de <fornecedor> em <data> não virou conta a pagar. Lance à mão em Contas a pagar." (a data é a
  da entrada, no fuso da loja); o erro técnico fica só em `fin_compra_tentativa`.
- L4: o acerto que falha (a entrada desfeita que não cancelou a conta, o custo corrigido que não mudou a conta) tem a mesma
  proteção: tentativas, espera e aviso (o texto diz o que houve e "Acerte à mão em Contas a pagar."). As tentativas e o aviso
  usam as mesmas tabelas, pelo movimento que desfez ou corrigiu.
- L5: os comentários sobre o vencimento sem "Vence em" (0212, `estoque.ts`, `EntradaDeMercadoria.tsx`) dizem 30 dias (D37).
- L6: o aviso "valor incompleto" se resolve sozinho quando todo item que tinha linha sem custo recebe a correção de custo (ou
  quando a conta é cancelada): `fin_compra_incompleta_resolvida_em` na 0212, no `RESOLVIDO_PELO_SISTEMA_EM`.

### 3ª rodada da revisão do PR 768 (aprovado e juntado; os leves no PR 7, decisões do coordenador)
- L1: a compra com valor que passa de 24 horas sem virar conta avisa o financeiro, seja qual for o erro (inclusive o
  passageiro que não para, como um 40001 permanente), uma vez por entrada. No registro do worker, a volta que avisou entra
  como alerta ("aviso"), não como linha comum. **Corrigido na revisão do PR 771 (B1), abaixo:** o aviso é outro e a compra
  continua na fila.
- L2: **a compra que saiu da fila depois de 3 falhas não volta, mesmo se o custo for corrigido depois:** tem de ser lançada à
  mão em Contas a pagar, como o aviso pede.
- L3: a regra da compra com fornecedor e sem nenhum custo (nem conta, nem aviso) ficou em destaque na D41, para o coordenador
  levar ao responsável.

### Evidência
- `packages/dominio/testes/financeiro-compras.teste.ts` (a gestão e o worker nos papéis de verdade, `erp_app` e `erp_worker`):
  uma conta por entrada (de novo e com quatro voltas ao mesmo tempo); o vencimento informado e o dia da entrada; a competência
  da nota; sem fornecedor e só estimado, nada; o vencimento só na compra e dentro do permitido; o gerente não vê a conta;
  entrada desfeita cancela (uma vez) ou avisa; custo corrigido dá a versão nova ou avisa; o mesmo valor não muda nada.
- `packages/banco/testes/migracao-0212.teste.ts`: ida e volta; o vencimento só junto da entrada; a conta da compra nasce com a
  entrada; uma por entrada; o acerto só de um movimento daquela entrada, um por movimento; quem grava o quê; nada muda nem se
  apaga; a volta recusada com dados.

## Adendo do PR 6b (31/12/2026): o "já pago" na entrada, o pagamento pelo sócio e a fatura do cartão (H11, H12; D42, D58)
### Decisão
- **Resposta do responsável (31/12/2026):** a empresa tem **um cartão de crédito em cada banco** (Itaú, Mercado Pago e Unicred:
  responde a P3 do plano), e o sócio põe dinheiro normalmente para o fluxo de caixa e para pagar gastos.
- Migração **0243** (conferida livre na main, nos PRs abertos, nos branches e nos worktrees; o PR 14 usa a 0239).
- **"Já pago" na entrada de mercadoria (D42):** quem dá a entrada (o gerente, que não vê o financeiro: H12) pode marcar "Já pago"
  e escolher uma de três formas: **débito ou Pix de uma conta do banco**, **um cartão de crédito da empresa** ou **o dinheiro de
  um sócio** (`estoque_entrada_pago`, gravado junto da entrada; o banco confere a conta do banco ativa, o cartão ativo com os dias
  da fatura e o sócio da loja). As escolhas vêm de `GET /api/estoque/entradas/pago` (`custos.ver`: só o número e o nome das contas,
  dos cartões e dos sócios, sem saldo).
- **A conta da compra nasce paga:** o worker grava o pagamento NA MESMA transação em que a conta da compra nasce (PR 6), pela
  função `fin_compra_pagar_na_entrada` (SECURITY DEFINER; o worker não ganhou escrita em tabela nenhuma): a baixa do débito, do Pix
  ou do cartão, ou o aporte do sócio. Ninguém vê a conta em aberto; quatro workers ao mesmo tempo dão uma conta e um pagamento.
- **O pagamento pelo sócio na própria conta (D58 fechada):** todo aporte que paga uma conta (pela tela do PR 9b ou pela entrada)
  grava uma baixa por parcela da versão que vale, sem conta do financeiro (`fin_conta_pagar_baixa.socio_movimento_id`). A conta
  aparece **paga** ("Paga pelo sócio Fulano em dd/mm/aaaa (aporte do sócio)"). O pagamento pelo sócio não se estorna sozinho: um
  sócio estorna o aporte em Movimento dos sócios e o pagamento sai junto (com o motivo do estorno). Os aportes de antes da 0243
  ganharam o pagamento na ida da migração.
- **A fatura do cartão (D25, R9):** todo pagamento registrado num cartão de crédito da empresa (a conta fica paga no dia) e toda
  retirada ou pró-labore de sócio no cartão entram na fatura daquele cartão (`fin_cartao_fatura` e os itens), pelos dias de
  fechamento e de vencimento cadastrados no cartão (cadastro manual; nenhuma data inventada). Quando a fatura fecha, o worker
  (fila `financeiro-faturas-do-cartao`, de hora em hora e ao subir) cria UMA conta a pagar de origem **"fatura"** com o total, a
  aprovar, com a aprovação e o pagamento de sempre. Pagar a fatura não paga de novo as compras dela. Aviso ao financeiro e aos
  sócios: "As compras dela já estão pagas no cartão: confira com a fatura do banco e pague só esta conta."
- **Corrida:** a ordem de trava que já existe: a conta primeiro (o pagamento, o aporte e o estorno), depois o cartão (uma trava
  por cartão para pôr na fatura e para fechá-la). Duas pessoas não pagam a mesma compra duas vezes (cartão, banco e aporte ao mesmo
  tempo: só um entra, 15 rodadas sem impasse no teste).
- **Permissões:** nenhuma ação nova. O gerente (não sócio) informa o "já pago" e não vê a conta, a lista nem as faturas (H12). As
  faturas: `GET /api/financeiro/faturas-do-cartao` (`financeiro.ver`) e a gaveta da conta a pagar da fatura (com o que entrou
  nela). A fatura, os itens e o fechamento ninguém grava direto: só os gatilhos e as funções da 0243. O worker executa só
  `fin_cartao_fatura_fechar` e `fin_compra_pagar_na_entrada` (FUNCOES_DO_WORKER) e não lê os itens da fatura.

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
Os números até a D148 já estão usados (na main, pelo PR 14, a conciliação): este adendo segue da D149.
- **D149. A compra paga na entrada nasce paga SEM aprovação:** o dinheiro já saiu (a aprovação autoriza um pagamento; aqui não há
  o que autorizar). O pagamento fica registrado por quem deu a entrada, no dia da entrada (no fuso da loja), e a conta vence nesse
  dia. O banco só aceita esse pagamento sem aprovação quando ele é exatamente o informado, na conta que nasceu agora. O que passa
  pela aprovação é a **fatura** do cartão (o dinheiro que ainda vai sair).
- **D150. As três formas do "já pago"** são as da tarefa: débito ou Pix de uma conta do banco, cartão de crédito da empresa e
  dinheiro de um sócio. O cofre fica de fora (a H11 o citava): a compra paga com dinheiro do cofre é registrada pelo financeiro na
  conta. O "já pago" pede o fornecedor e o valor de todas as linhas (o pagamento cobre a compra inteira) e não vai junto do "Vence
  em".
- **D151. O sócio informado na entrada:** o worker lança o aporte em nome de quem deu a entrada (é quem informou; fica com autor e
  hora, RC-17), para o sócio escolhido na lista (o sócio investidor ou o sócio gerente). Os sócios e o programador recebem um aviso
  ("Se não foi assim, estorne o aporte em Movimento dos sócios."); estornado, a conta volta a ficar em aberto e o financeiro paga.
- **D152. O informado que não pôde ser registrado** (a conta ou o cartão desativados, o cartão sem os dias ou a pessoa que deixou
  de ser sócia entre a entrada e a conta): a conta nasce a aprovar, sem pagamento, e o financeiro recebe um aviso: "registre nela o
  pagamento como foi feito. Não pague o fornecedor de novo e não lance outra conta." Os avisos de demora e das 3 falhas da compra
  já paga dizem que ela já foi paga (nunca "pagamento urgente").
- **D153. O pagamento pelo sócio (D58 fechada):** uma baixa por parcela, sem juros, multa nem desconto, no dia do aporte e com o
  autor dele; não pede aprovação (o dinheiro é do sócio); não se estorna sozinho (só com o aporte). A conta paga pelo sócio fica
  "paga" (não mais "aguardando o registro"): sai de "a pagar" e entra em "pagas".
- **D154. O resultado do mês (D118 ajustada):** o pagamento pelo sócio é lido da baixa (no caixa, no dia do aporte, na categoria da
  conta), uma vez só; o aporte deixou de ser lido. A fatura do cartão **não soma**, nem na competência (a conta dela) nem no caixa
  (o pagamento dela): as compras dela já entraram, cada uma na sua categoria, no dia em que foram pagas no cartão (D25). Os juros,
  a multa e o desconto do pagamento da fatura entram (H20).
- **D155. O dia de fechamento e o de vencimento:** as compras até a VÉSPERA do dia de fechamento entram na fatura; as do dia do
  fechamento em diante, na seguinte. No mês sem o dia (31 em abril, 30 em fevereiro), o último dia do mês (como a D48). O
  vencimento é o primeiro dia de vencimento depois do fechamento. A fatura fecha no dia do fechamento, no dia da loja (o worker, de
  hora em hora).
- **D156. O estorno no cartão:** o estorno de um pagamento no cartão (ou de uma retirada no cartão) entra como crédito na mesma
  fatura, se ela ainda não fechou; senão, na fatura aberta do dia do estorno (como o banco faz). A fatura que fecha com total zero
  ou negativo não vira conta. **Corrigida na revisão do PR 813 (L1):** o crédito da fatura que fecha negativa passa para a fatura
  seguinte, como um item, e a conta dela já sai com o desconto.
- **D157. O pagamento registrado com data antiga:** entra na fatura do dia dele; se ela já fechou, ou se nem existe e o vencimento
  dela já passou, vai para a próxima fatura aberta (não nasce uma fatura já vencida).
- **D158. O cartão sem os dois dias cadastrados não é usado** (o pagamento de uma conta, o "já pago" e a retirada do sócio): o
  banco recusa com "cadastre os dois antes". Antes (PR 4) o cartão sem os dias pagava; agora todo pagamento no cartão vai para uma
  fatura. Os pagamentos no cartão registrados antes da 0243 não entram em fatura (o financeiro ainda não está no ar).
- **D159. A fatura do cartão se paga pelo banco ou pelo cofre**, nunca com um cartão.
- **D160. A conta da fatura:** "quem lançou" é quem registrou o primeiro valor dela (pela D14, essa pessoa não aprova; outro sócio
  ou o programador aprova); a categoria é a nova categoria fixa "Fatura do cartão de crédito" (grupo Financeiras), fora do
  resultado; a competência é o mês do fechamento; a descrição, "Fatura do cartão X (fechou em dd/mm/aaaa)". O financeiro pode mudar
  a conta da fatura (com motivo) para o valor da fatura do banco. **Revisão do PR 813 (B2):** a categoria só na conta da fatura, e
  a fatura não se cancela.
- **D161. O aporte não entra no cartão de crédito** (só no banco ou no cofre): a decisão do coordenador no PR 9b, que estava só na
  tela, agora também no banco.
- **D162. A retirada e o pró-labore do sócio no cartão** entram na fatura; quem não tem `financeiro.socios` vê o item como
  "Item restrito aos sócios", com o valor (o total da fatura precisa dele), sem o nome, a descrição nem quem registrou (R6;
  ajustada pela revisão do PR 813, L2, abaixo).
- **D163. A tela das faturas** (a lista das faturas abertas e fechadas de cada cartão) fica para um PR seguinte: este entrega a rota,
  a fatura na gaveta da conta a pagar (com o que entrou nela), o aviso e, na gaveta de cada pagamento no cartão, em que fatura ele
  entra. O campo "Já pago" na entrada de mercadoria entra neste PR.

### Limites conhecidos
- **A fatura do sistema soma só o que foi registrado no cartão.** A anuidade, o IOF e os juros do banco que não foram lançados não
  estão nela: o aviso pede para conferir com a fatura do banco antes de pagar; o que faltar se lança como conta paga no cartão
  antes do fechamento (entra na fatura e no resultado) ou, depois do fechamento, muda-se o valor da conta da fatura (com motivo;
  essa diferença não entra no resultado do mês).
- **A fatura que falha ao fechar** (um erro que não é passageiro) fica no registro do worker e é tentada de novo na volta seguinte,
  sem o aviso das 3 falhas da compra (o fechamento só grava a conta e a marca; um erro aí é defeito, não dado).
- **Até o código novo entrar no ar junto da migração**, o código antigo lê o resultado pelo aporte e pela baixa (contaria duas vezes
  a conta paga pelo sócio): a 0243 e o código vão juntos na mesma implantação.
- **A compra parcelada no cartão entra inteira na primeira fatura** (revisão do PR 813, L3): o sistema não divide a compra pelas
  parcelas do cartão. O coordenador vai perguntar ao responsável se eles parcelam no cartão.
- **A conciliação (PR 14, 0239) e o pagamento pelo sócio:** a baixa pelo sócio não tem conta do financeiro (`conta_financeira_id`
  nulo), e a comparação `b.conta_financeira_id <> l.conta_id` da 0239 deixaria passar o nulo. O domínio já recusava (a conta do
  pagamento tem de ser a da linha); a 0243 acrescenta a recusa no banco (`fin_conciliacao_item_sem_socio`): o pagamento pelo
  sócio não passou pelo banco e não se concilia com o extrato.

### Evidência
- `packages/banco/testes/migracao-0243.teste.ts` (7 testes): ida e volta sem dados com a volta exata (o retrato do banco); o aporte
  que já tinha pago uma conta ganha o pagamento na ida (o estornado não) e a volta é recusada; os dias da fatura nas viradas do mês e
  do ano; as regras por SQL direto como a gestão (o cartão sem os dias, a fatura do dia, o estorno como crédito na mesma fatura, sem
  aprovação nada se paga, as colunas do pagamento pelo sócio e da entrada não são da gestão, o aporte fora do cartão, a retirada no
  cartão na fatura, o pagamento pelo sócio que só sai com o aporte); o fechamento uma vez só e não antes do dia, a fatura não se paga
  com cartão, ninguém grava a fatura direto nem chama as funções dela, o worker não lê os itens; o "já pago" só junto da entrada e
  como o banco confere.
- `packages/dominio/testes/financeiro-compras-pago.teste.ts` (9 testes, num banco só do arquivo, a gestão como `erp_app` e o worker
  com o login dele): as três formas e as recusas; quatro workers e uma conta; o gerente informa e não vê (H12); o informado que não
  pôde ser registrado; os textos dos avisos; a fatura que fecha no dia do fechamento no fuso da loja (não antes; três workers, uma
  conta); pagar a fatura não paga de novo as compras e o resultado não a soma; a virada do dia (23:59:59,999 e 00:00 no fuso da loja)
  e a do mês; a retirada no cartão; o sócio; a corrida (cartão, banco e aporte ao mesmo tempo, 15 rodadas).
- Depois da revisão do PR 813: `migracao-0243.teste.ts` passou a 9 testes (B2 e L1) e `financeiro-compras-pago.teste.ts` a 12
  (B1 nas três formas com o login do worker, B2, L2 e a entrada desfeita), com uma sabotagem para cada bloqueante.
- Testes ajustados: `financeiro-socios.teste.ts` (a conta paga pelo sócio aparece paga), `financeiro-resultado.teste.ts` (a conta à
  parte lê o pagamento pelo sócio pelo aporte e prova que entra uma vez só), `financeiro-contas-a-pagar-pagar.teste.ts` (o cartão
  com os dias), `financeiro-contas.teste.ts` (a categoria fixa nova), `agendadas.teste.ts` (a fila nova) e `matriz-api.teste.ts`
  (as 2 rotas novas).

### Revisão do PR 813 (reprovado; nenhum pagamento em dobro; decisões do coordenador)
- **B1: o valor do pagamento sem aprovação é o da compra na entrada.** `fin_compra_pagar_na_entrada` (e as exceções da baixa e do
  aporte) comparam o valor da conta com o da compra calculado pela entrada, com as correções de custo (`fin_compra_valor_da_entrada`,
  a mesma conta do worker); diferente, recusa. Antes, o worker invadido gravava uma conta de R$ 999.999,00 para uma entrada de
  R$ 10,00 e o pagamento entrava sem aprovação. Teste com o login do worker nas três formas (banco, cartão e sócio).
- **B2: a fatura lançada à mão ou cancelada.** A categoria "Fatura do cartão de crédito" é recusada em toda conta que não seja de
  origem "fatura": ao lançar, na despesa fixa e ao mudar a conta, no domínio e no banco; ela saiu das listas de lançamento à mão
  (contas a pagar e despesas fixas). A conta da fatura não se cancela: "A fatura não se cancela; corrija o valor (desconto ou
  acréscimo) ao pagar" (o botão Cancelar some na gaveta dela).
- **L1: o crédito da fatura** que fecha negativa passa para a fatura seguinte do cartão (a primeira que ainda não fechou), como um
  item "Crédito da fatura que fechou em dd/mm/aaaa"; a conta dela já sai com o desconto (R$ 50 de crédito numa fatura de R$ 100: a
  conta sai com R$ 50). O aviso diz em que fatura o crédito entrou.
- **L2 (hipótese, aguarda o "ok" do responsável): a retirada do sócio no cartão.** Para quem não tem `financeiro.socios`, o item
  aparece como "Item restrito aos sócios", sem autor e sem descrição; quando o primeiro valor da conta da fatura é de um sócio,
  "quem lançou" (e o autor da versão 1) aparece como "Restrito aos sócios". **O valor continua à vista:** o total da fatura já o
  revela, e o financeiro precisa pagar a fatura.
- **L3:** o limite da compra parcelada no cartão (acima).
- **A entrada com "já pago" desfeita antes de a conta nascer:** o financeiro recebe, uma vez por entrada, "A entrada nº X foi
  desfeita; ela tinha pagamento informado (forma). Confira se o dinheiro saiu." (marca `fin_compra_pago_desfeita_aviso`, que só o
  worker grava).

### 2ª rodada da revisão do PR 813 (reprovado; decisões do coordenador; o PR 812, S11c, 0242, entrou antes)
- **B3:** a fatura que fechava negativa nunca fechava pelo worker (ele lia os itens da fatura, que não lê). A função
  `fin_cartao_fatura_fechar` devolve a fatura seguinte que recebeu o crédito (o número e o dia do fechamento); teste do
  `fecharFaturasDoCartao` com o login real do worker, com uma fatura negativa, e uma sabotagem.
- **L1:** a compra já paga com o custo corrigido para zero antes de a conta nascer dá o mesmo aviso da entrada desfeita ("teve o custo
  corrigido para zero; ela tinha pagamento informado (...). Confira se o dinheiro saiu."), uma vez só.
- **L2:** o item de crédito é do sistema, sem autor (não leva o autor de um item da fatura anterior).
- **A regra de auditoria do worker da 0242** (`worker_auditoria_tecnica`) foi refeita na 0243 com os três casos do 6b, com o mesmo
  rigor (a linha gravada nesta transação e a pessoa certa na origem): o pagamento informado na entrada (`custos.ver`, no pagamento),
  o aporte informado na entrada (`financeiro.socios`, no movimento) e a conta da fatura (`financeiro.gerenciar`, lançar, em nome de
  quem registrou o primeiro valor positivo). A volta da 0243 devolve a versão da 0242. Os gatilhos de estoque da 0242 não alcançam o
  6b: o worker não grava em `estoque_*` (o "já pago" é gravado pela gestão, junto da entrada; o pagamento e a fatura, pelas funções
  do banco). Teste da correção de custo falsa de R$ 999.999,00 gravada pelo worker: recusada pela 0242, e a conta nasce com o valor
  da entrada.

## Adendo do PR 7 (30/12/2026): despesas fixas e rateio (H13 ajustada pela resposta R5; a exceção da H3)
### Decisão
- **A despesa fixa é um modelo** (aluguel, energia, internet...): descrição, categoria do plano de contas, fornecedor
  (opcional), valor de cada mês, dia do vencimento, o rateio por frente e o "repetir todo mês". Lançado e mudado à mão pelos
  sócios, pelo administrador e pelo programador, numa ação nova, **`financeiro.despesas_fixas`** (resposta R5: "deixe de forma
  manual para os sócios e ADM colocarem"); o cargo Financeiro vê e não lança; o gerente (não sócio) nem vê. Mudar é uma versão
  nova, inteira, com motivo (nada se apaga, RC-17); quem muda diz a versão que estava vendo (mudou antes: 409 `versao_mudou`).
- **Rateio (H13):** o percentual de cozinha, cafeteria e delivery, digitado pela pessoa, em centésimos de ponto (100% = 10000;
  33,33% = 3333; inteiro, nunca número quebrado), somando 100% (conferido no domínio e no banco, no fim da transação). Sem
  rateio, a despesa é "comum" no resultado. O rateio fica na versão do modelo; a conta do mês aponta para a versão que a gerou
  (o Resultado do mês, PR 18, lê dali).
- **Aprovar o modelo (H3):** os sócios e o programador (`financeiro.contas_pagar_aprovar`), nunca quem criou o modelo ou gravou
  versão dele. Mudou depois, volta a "a aprovar".
- **A conta de cada mês, uma vez só (a chave é o modelo e o mês):** origem nova `despesa_fixa` na conta a pagar, com a
  ligação `fin_conta_pagar_despesa_fixa` (UNIQUE modelo e mês, uma trava por modelo e mês). A conta tem a categoria, o
  fornecedor e a descrição do modelo e o mês como competência (o banco confere).
  - **À mão** ("lançar a conta do mês"; `financeiro.despesas_fixas`): com o valor e o vencimento do mês (a energia muda todo
    mês), até 12 meses para trás ou para a frente; segue a aprovação de sempre.
  - **Pelo "repetir"** (o worker, de hora em hora e ao subir, fila `financeiro-despesas-fixas`): no dia 1 ou 10 dias antes do
    vencimento, o que vier primeiro (H13), com o valor e o vencimento do modelo (o banco confere que é igual). Olha o mês
    anterior (a volta perdida na virada), o de hoje e o seguinte, nunca antes do "desde".
  - **A exceção da H3:** a conta gerada pelo "repetir" de um modelo cuja versão que vale está aprovada já nasce aprovada, pela
    pessoa que aprovou o modelo (com a auditoria `aprovar_conta_a_pagar` marcada `pelaDespesaFixa`). O worker só grava essa
    aprovação (gatilho `fin_conta_pagar_aprovacao_do_worker`); a conta lançada à mão nunca herda.
- **O mês que o worker não gerou** (categoria ou fornecedor desativados, por exemplo): um aviso por modelo e mês aos sócios, ao
  administrador, ao financeiro e ao programador ("Despesa fixa sem a conta do mês", destino Contas a pagar), sem o erro técnico
  (que fica em `fin_despesa_fixa_falha`); o aviso sai sozinho quando a conta daquele mês nasce. O erro passageiro (deadlock,
  serialização, trava, conexão) não avisa: a volta seguinte, uma hora depois, tenta de novo.

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D46. Rateio só na despesa fixa.** A conta avulsa (lançada à mão em Contas a pagar) fica "comum" no resultado; ratear uma
  conta avulsa fica para quando o responsável pedir.
- **D47. "Repetir todo mês" começa num mês escolhido** ("a partir de"), deste mês até 2 anos à frente. Ligar de novo (ou mudar o
  começo) pede um começo deste mês em diante: os meses que passaram desligados nunca são gerados (evita pagar em dobro a conta
  que já foi lançada à mão).
- **D48. Dia do vencimento de 1 a 31;** no mês sem esse dia (31 em abril, 30 em fevereiro), o último dia do mês.
- **D49. O modelo mudado sem aprovação ainda gera a conta do mês** (para não faltar a conta), que nasce "a aprovar"; a
  aprovação herdada só vem da versão que vale aprovada. Se quem aprovou perdeu o cargo, a conta nasce "a aprovar".
- **D50. Um mês por modelo:** o mês que já tem conta (mesmo cancelada) não ganha outra pela despesa fixa; para uma segunda
  despesa no mesmo mês, uma conta avulsa.
- **D52. O cargo Financeiro pode mudar e cancelar a conta gerada pela despesa fixa** (como qualquer conta a pagar,
  `financeiro.gerenciar`; revisão do PR 771, L5). Se ele mudar, a conta volta para "a aprovar" (a aprovação herdada do modelo
  vale só para a versão que nasceu). O modelo da despesa fixa continua só dos sócios e do administrador.
- **D51. A tela das despesas fixas fica para o PR 7b** (visual Balcão, dentro do Financeiro): este PR entrega o servidor, as
  rotas (na matriz de permissões) e o rateio no detalhe da conta a pagar.

### Revisão do PR 771 (reprovado no head 23aadcf8; decisões do coordenador)
- **B1: o aviso das 24 horas não pode fazer a compra entrar em dobro.** A compra com valor há mais de 24 horas sem conta
  continua na fila; o aviso é outro (`fin.conta_pagar.compra_demorando`, marca própria `fin_compra_demora_aviso` na 0214): "A
  compra de <fornecedor> em <data> ainda não virou conta a pagar. O sistema continua tentando: não lance à mão. Se o pagamento
  for urgente, avise o programador." Ele sai sozinho quando a conta nasce (ou a entrada é desfeita;
  `fin_compra_demora_resolvida_em`). As 24 horas contam de quando a compra passou a ter valor (a entrada com custo, ou a
  primeira correção de custo com valor), não da entrada. O aviso das 3 falhas ("Lance à mão") fica como estava: a compra sai
  da fila; depois dele, o das 24 horas não vem.
- L1: o banco só aceita a conta do "repetir" do mês anterior até o mês seguinte (o mês da loja).
- L2: o worker só grava a conta da despesa fixa do "repetir"; na lançada à mão, não grava versão, parcela nem cancelamento.
- L3: o mês que passa 24 horas do dia de gerar sem a conta nascer avisa, seja qual for o erro (o passageiro também); o aviso
  sai sozinho quando a conta nasce.
- L4: o reenvio da conta do mês é comparado com o que foi mandado na 1ª vez (o valor e o vencimento enviados, guardados na
  ligação), nunca com o modelo de agora.
- L5: D52 acima.

### 2ª rodada da revisão do PR 771 (reprovado no head fe92e582; decisões do coordenador)
- B1: o aviso do mês da despesa fixa que não foi gerado não pede mais lançamento à mão: "A despesa fixa "<nome>" ainda não
  gerou a conta de <mês>. O sistema continua tentando: não lance conta avulsa. Confira a categoria e o fornecedor da despesa
  fixa ou avise um sócio ou o administrador." (o nome da despesa vai na frente para a pessoa saber qual é).
- L1: o aviso de demora da compra também se resolve sozinho quando vem o aviso das 3 falhas daquela entrada.
- L2: dentro da trava, a conta da compra não nasce se já houver o aviso das 3 falhas daquela entrada (também com dois workers).
- L3: as 24 horas do mês da despesa fixa contam do mais tarde entre o dia de gerar, o momento em que o "repetir" foi ligado e
  a aprovação da versão que vale.
- Conferência dos textos dos avisos novos (nenhum leva a lançar em dobro): "valor incompleto" (corrigir o custo ou mudar a
  conta), entrada desfeita com pagamento (estornar e cancelar a mesma conta), custo corrigido (conferir a conta), compra
  demorando (não lançar à mão), 3 falhas (lançar à mão: a compra saiu da fila e a conta não nasce mais, L2), acerto que falhou
  (acertar a mesma conta à mão; o cancelamento e a versão automáticos não repetem o que a pessoa fez) e o mês da despesa fixa
  (não lançar avulsa; a conta do mês à mão pela despesa fixa é a mesma chave, nunca em dobro).

### Evidência
- Migração **0214** (reservada pelo coordenador; conferida livre): `fin_despesa_fixa`, `_versao`, `_rateio`, `_aprovacao`,
  `fin_conta_pagar_despesa_fixa`, `fin_despesa_fixa_falha`; a origem `despesa_fixa`; o worker passa a gravar também a conta
  da despesa fixa (e só ela, além da compra). Volta recusada com dados.
- `packages/banco/testes/migracao-0214.teste.ts` (5 testes) e `packages/dominio/testes/financeiro-despesas-fixas.teste.ts`
  (8 testes, com a gestão e o worker nos papéis de verdade); rotas em `matriz-api.teste.ts`; a ação nova em `matriz.teste.ts`
  e na 0011.

## Adendo do PR 7b (30/12/2026): tela das despesas fixas
- Tela nova `/financeiro/despesas-fixas` (Financeiro, no menu agrupado e no aplicativo do financeiro), na lista padrão com
  gaveta (decisão 0042, protótipo A): visões Todas, Repetem todo mês, A aprovar e Lançadas à mão; colunas despesa (com a
  situação em palavra), categoria, fornecedor (escondida), rateio, dia do vencimento, valor por mês e o último mês lançado.
- A gaveta da despesa: abas Despesa (os dados, o rateio, o "repetir todo mês" com o dia em que a conta do mês seguinte sai,
  a aprovação; Aprovar, Lançar a conta de um mês e Mudar, cada uma só quando o servidor diz que pode), Contas (a conta de cada
  mês) e Histórico (versões e aprovações). O formulário: descrição, categoria, fornecedor, valor, dia, o rateio em % nas três
  frentes (com a soma à vista; tudo vazio é "comum") e o "repetir todo mês" com o mês de começo; mudar pede o motivo.
- O envio que pode ter entrado (lançar, mudar e a conta do mês) usa o mesmo cuidado das contas a pagar (a pendência guardada
  antes de enviar e a mesma chave no reenvio; revisão do PR 748, B1). Nenhum texto da tela leva a lançar em dobro: a conta do
  mês é lançada pela própria despesa fixa (uma por mês).
- A gaveta da conta a pagar mostra a origem "despesa fixa" (o modelo, o mês, se foi lançada à mão ou pelo "repetir", e se
  já nasceu aprovada) e o rateio; o histórico diz "Gerada pela despesa fixa" na conta do "repetir".
- Evidência: `testes-tela/despesas-fixas.spec.ts` (7 testes: lançar com a soma do rateio conferida, o sócio aprova e quem
  lançou não, a conta do mês com a origem e o rateio na gaveta da conta, o financeiro só vê, gerente e caixa recusados na tela
  e na API, celular sem estouro); `contas-a-pagar.spec.ts`, `menu-agrupado.spec.ts` e `cascas.spec.ts` passando; os testes do
  menu e do inventário (linha 76 na 0042) e os de unidade do percentual e das visões.
- **Meses sem conta (pedido do coordenador ao abrir o PR 7b, L1):** a aba Contas mostra os meses do "repetir" que ficaram sem
  conta, do mês do "a partir de" (até 12 meses para trás) até o mês de hoje, e o seguinte se já passou o dia de gerar dele, e
  não só os 3 meses que o worker olha (`mesesSemConta` no detalhe, `mesesSemContaDoRepetir`). Cada um tem "Lançar a conta deste
  mês", que abre o lançamento da própria despesa fixa com o mês escolhido (um mês, uma conta; nunca em dobro).
- O teste do prazo de 24 horas pela aprovação (L3 do PR 771) entrou: "repetir" ligado há 3 dias e o modelo aprovado agora não
  avisa em 0 h nem em 23 h, e avisa em 25 h.

### Revisão do PR 772 (reprovado no head 0749f259; decisões do coordenador)
- B1: a pendência da conta do mês é guardada por despesa E mês: o botão de janeiro sempre abre janeiro, e a pendência de outro
  mês não aparece nele. O 409 "este envio já foi usado em outro lançamento" vem com o código `chave_outra` (a tela gera uma
  chave nova). "Descartar este envio" com confirmação, como nas contas a pagar (no formulário e na gaveta).
- L1: o 409 do mês que já tem conta vem com o código `mes_ja_lancado`: a tela apaga a pendência (a mesma regra de "recusa
  clara" das contas a pagar) e diz "A conta deste mês já foi lançada".
- L2: a resposta atrasada não fecha nem troca outro formulário (a regra do L4 do PR 748).
- L3: o texto do "Repetir todo mês" usa o "a partir de" e a data de gerar que ainda não passou.
- L4: a gaveta mostra o envio pendente (a conta de um mês ou a mudança) fora do formulário, com Conferir e Descartar.
- L5: testes de tela: o financeiro não vê o botão da aba Contas; duplo toque; resposta perdida no "Mudar"; e o roteiro do
  revisor (o mês com a resposta perdida, recarregar e lançar o seguinte: o seguinte entra, o primeiro continua uma conta só).

### 2ª rodada da revisão do PR 772 (aprovado com leves; decisões do coordenador)
- L1: a resposta atrasada da conta do mês também desliga o "enviando" do botão, mas só se não houver um envio mais novo (um
  número por envio, na gaveta): a resposta velha nunca religa nem desliga o botão de um envio novo.
- L2: ao trocar o mês, sem pendência no mês novo, o valor digitado fica.
- L3: fica como está (a mesma regra das contas a pagar).
- L4: testes: os códigos `chave_outra` e `mes_ja_lancado` no domínio; a resposta atrasada; a troca de mês com dois envios
  pendentes; o texto do "repetir".

## Adendo do PR 8 (30/12/2026): a prestação do motoboy vira conta a pagar (H35 da 0073)
### Decisão
- A prestação de contas fechada no caixa (E29 parte 3) com valor (nenhuma entrega "a definir" e o devido acima de zero: o
  valor pela regra, as diárias e as diferenças do financeiro) gera, pelo worker (fila `financeiro-motoboys`, de 5 em 5 minutos e
  ao subir), UMA conta a pagar ao motoboy, origem nova `motoboy` (migração 0219): a prestação é a chave (UNIQUE na ligação
  `fin_conta_pagar_motoboy`, a chave da versão e uma trava por prestação). A conta nasce "a aprovar"; a baixa é a do PR 4.
- A diferença registrada depois pelo financeiro (um acerto por diferença, `fin_conta_pagar_motoboy_acerto`): a conta que está
  como nasceu (só versões do sistema, uma parcela, sem pagamento) ganha a versão nova com o devido de agora (volta a "a
  aprovar"); zerada, é cancelada; a que alguém mudou ou que já tem pagamento gera o aviso "Confira e acerte esta mesma conta".
- O que falha tem o mesmo cuidado da compra recebida (revisões dos PRs 768 e 771), em tabelas gerais
  (`fin_automatico_tentativa` e `fin_automatico_aviso`, por origem e alvo): o erro passageiro não conta; espera de 30 minutos e
  2 horas; uma falha por volta; depois de 3, sai da fila com o aviso de lançar (ou acertar) à mão, e a trava confere o aviso
  (nunca lança depois dele); a prestação com valor há mais de 24 horas sem conta avisa "o sistema continua tentando: não lance
  à mão", e o aviso sai sozinho quando a conta nasce ou quando vem o das 3 falhas. Nenhum aviso leva a lançar em dobro.
- O worker passa a ler a prestação (só ler; gravar continua só da gestão) para saber o devido.
- A gaveta da conta a pagar mostra a origem "Prestação de contas nº N do motoboy Fulano".

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D53. Vencimento:** 7 dias depois do fechamento da prestação (o financeiro muda na conta, se o combinado for outro).
- **D54. "A definir" não vira conta:** a prestação fechada com a regra "a definir" nunca tem valor (a diferença é recusada nela,
  0105). O financeiro paga por fora ou lança uma conta avulsa; como o sistema nunca gera conta para ela, não há dobro.
- **D55. Só as prestações fechadas depois da 0219** viram conta (`fin_motoboy_inicio`): as de antes foram pagas por fora (H35).
- **D56. A conta:** categoria "Motoboys" (`taxas.motoboys`, fixa pela D3), sem fornecedor (o motoboy é da equipe), descrição
  "Motoboy Fulano: prestação nº N de dd/mm/aaaa", competência no mês do fechamento; "quem lançou" é quem fechou a prestação (o
  caixa, que não vê o financeiro nem aprova). A diferença que muda a conta tem o autor da diferença (ele não aprova a versão).

### Evidência
- `packages/banco/testes/migracao-0219.teste.ts` (3 testes) e, em `entregas-prestacao.teste.ts`, 9 testes da conta do motoboy
  pelo fluxo de verdade (a saída, as entregas e o fechamento no caixa; o worker no papel `erp_worker`): uma conta por
  prestação (também com 4 voltas ao mesmo tempo); "a definir" e as de antes, nada; a diferença (versão, cancelada, aviso); o
  valor zero que ganha valor; o passageiro, as 3 falhas e a trava; a falha da diferença; as 24 horas; o catálogo dos avisos.
- 8 sabotagens, todas vermelhas e desfeitas por cópia.

### Revisão do PR 774 (reprovado no head 04921706; decisões do coordenador)
- **B1:** a conta cancelada pelo próprio sistema (o devido zerou) e o devido de volta acima de zero: nasce uma conta nova (a
  ligação ganhou a geração; uma conta não cancelada por prestação, e a geração seguinte só depois do cancelamento pelo
  sistema; o histórico não muda). A conta cancelada por uma pessoa e depois uma diferença: o sistema não cria conta e avisa
  "A conta da prestação nº N de <motoboy> foi cancelada por <pessoa>, mas agora o devido é R$ X. Confira se já foi pago por
  fora. Se não foi, lance uma conta à mão uma vez. O sistema não vai criar outra." Nunca "nada" em silêncio com devido acima de
  zero.
- **B2:** a tela "A pagar aos motoboys" diz "O pagamento é feito pela conta em Contas a pagar. Não pague por fora." e mostra,
  em cada prestação, a conta (o número, com o link que abre a conta em Contas a pagar, e se está a pagar, paga ou cancelada)
  ou por que ainda não tem conta (valor a definir; de antes do financeiro). Os dois comentários corrigidos.
- **L1:** o aviso da conta já paga diz "Estorne o pagamento em Contas a pagar, depois acerte o valor desta mesma conta. Não
  lance outra." **L2:** a diferença que chega depois do aviso das 3 falhas gera um aviso novo com o devido atualizado ("se já
  lançou à mão, acerte o valor dessa conta"). **L3:** o aviso "Lance à mão" diz o número da prestação e o devido. **L4:** o
  comentário das permissões da prestação voltou ao lugar.

### 2ª rodada da revisão do PR 774 (aprovado com leves; decisões do coordenador)
- L1: a diferença depois das 3 falhas usa "sem conta em aberto" (não "nunca teve conta"): a 1ª conta cancelada pelo sistema,
  3 falhas na 2ª e depois +R$ 6,00 dão o aviso. L2 (0219): o aviso de demora só se resolve pela conta criada depois dele (a
  de uma geração anterior não conta). L3: a tela mostra "Não virou conta: lance à mão em Contas a pagar (devido R$ X)" depois
  das 3 falhas. L4: "Valor a definir: defina o valor da entrega para virar conta"; "De antes do financeiro: confira se já foi
  paga"; o topo: "Pague pela conta em Contas a pagar. As de antes do financeiro e as "a definir" não viram conta sozinhas."
  L5: o motivo longo quebra em mais de uma linha (1280 e celular sem estouro). L6: com o devido zerado numa conta mudada ou
  paga, o aviso diz para cancelar a conta (estornando antes, se já foi paga); os comentários de `papeis-regras.ts` e do
  catálogo dos avisos corrigidos.

## Adendo do PR 9 (30/12/2026): o movimento dos sócios (H19 ajustada pelas respostas R6 e R9; H26)
### Decisão
- Aporte, retirada e pró-labore, sempre com o nome do sócio (o sócio investidor ou o sócio gerente da loja), o valor em
  centavos, o dia (hoje ou antes), uma descrição e a conta do financeiro por onde o dinheiro entrou (aporte) ou saiu (retirada
  e pró-labore) (migração 0220, `fin_socio_movimento`). Aporte e retirada ficam fora do resultado (só no fluxo de caixa); o
  pró-labore, em linha própria abaixo do resultado da operação (H19; o fluxo e o resultado, PRs 17 e 18, leem daqui).
- **Só os sócios veem e lançam** (resposta R6), numa ação nova e exclusiva, **`financeiro.socios`**: os dois sócios e, como
  toda ação, o programador; nem o administrador nem o financeiro (que têm `financeiro.ver`). O banco confere a mesma lista
  (`fin_pode_ver_socios`); a auditoria (alvo `fin_socio_movimento`) só mostra os detalhes a quem tem a ação; o worker lê só as colunas que os avisos usam (abaixo).
- Nada muda nem se apaga: desfazer é um estorno, com motivo, uma vez só. O mesmo envio (a chave) de novo devolve o já
  lançado; com outros dados, 409 `ja_gravado`. Os totais por sócio e tipo somam o período inteiro, sem os estornados.
- **O aporte que pagou uma conta a pagar** (a compra paga com o dinheiro do sócio investidor, resposta R9): leva a conta a
  pagar e nunca conta do financeiro (o dinheiro não passou pela empresa; os dois juntos, recusado com mensagem clara). Nunca em
  dobro: um aporte em vigor por conta (a conta travada primeiro, como no pagamento; o estorno libera), **igual** ao valor que vale
  agora para a conta (nem menos, nem mais), nunca numa conta que já tem pagamento em vigor. **O aporte em vigor conta como
  pagamento em todas as regras** (revisão do PR 775): a conta paga pelo sócio não recebe pagamento pela empresa, não muda (versão
  nova) e não é cancelada até o aporte ser estornado, pela pessoa ou pelo worker (gatilhos no pagamento, na versão e no
  cancelamento, com a mesma trava). As rotinas automáticas (motoboy e compra) tratam o aporte como "já tem pagamento": não
  cancelam nem mudam, só avisam: "Esta conta foi paga pelo sócio <nome>. Peça a um sócio para estornar o aporte e depois acerte
  esta mesma conta. Não lance outra." Na gaveta, Pagar e Mudar somem.

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D57. P2 (quem lança o movimento dos sócios):** os próprios sócios (e o programador), os mesmos que veem (R6).
- **D58. O aporte que pagou uma conta a pagar não registra o pagamento da conta:** a conta continua em aberto em Contas a pagar
  (e não recebe outro pagamento) até o PR 6b, que registra o pagamento "pelo sócio" na própria conta, junto do "já pago" da
  entrada de mercadoria (D42). Até lá, a pessoa vê a conta em aberto com o motivo na recusa do pagamento. **Fechada pelo PR 6b**
  (D153): o aporte grava o pagamento pelo sócio na conta, e ela aparece paga.
- **D59. A tela do movimento dos sócios fica para um PR 9b** (só os sócios abrem): este PR entrega o servidor e as rotas, na
  matriz de permissões.

### Evidência
- `packages/banco/testes/migracao-0220.teste.ts` (4 testes) e `packages/dominio/testes/financeiro-socios.teste.ts` (7 testes,
  com a gestão no papel `erp_app`): quem vê e lança; o mesmo envio; por onde o dinheiro passou; o dia; o sócio é sócio; o
  estorno e os totais; a auditoria; o aporte que paga uma conta nunca em dobro (de novo, ao mesmo tempo, acima do valor, com
  a conta já paga, e o pagamento recusado na conta paga pelo sócio até o estorno). Rotas em `matriz-api.teste.ts`; a ação nova
  em `matriz.teste.ts` e na 0011. 6 sabotagens, todas vermelhas e desfeitas por cópia.
- **D58 ajustada pelo coordenador (a conta paga pelo sócio não pode parecer devida):** o aviso de vencimento (0205) não avisa
  a conta com aporte de sócio em vigor, e o aviso que já estava aberto se resolve sozinho quando o aporte entra
  (`fin_conta_pagar_aviso_pelo_socio_em`; estornado o aporte, volta a contar). A lista e a gaveta de Contas a pagar mostram
  "Paga pelo sócio <nome> em <data>. Aguardando o registro na conta." e nunca "Atrasada"; a conta fica fora das visões
  atrasadas, hoje e semana (e dos números do topo). O worker lê só qual conta o sócio pagou (por coluna: o movimento, a conta,
  o sócio, para o nome no aviso das rotinas automáticas, a hora em que o aporte foi lançado, `em`, para resolver o aviso de
  vencimento, e o estorno), nunca o valor, o dia do movimento nem a descrição. Testes e 3 sabotagens (o aviso, as visões e o
  aviso resolvido).
- **Revisão do PR 775 (B1, B2, L1 a L6):** testes do aporte igual ao valor (menor e maior recusados), dos dois caminhos juntos
  recusados, da conta paga pelo sócio que não muda nem é cancelada (podePagar e podeMudar falsos) e volta a mudar depois do
  estorno, do roteiro do motoboy (14 → aporte → -14 → +14: a conta fica, um aviso só, nenhuma conta nova) e da compra desfeita
  com aporte (a conta fica, só o aviso); a corrida do aporte com o pagamento da mesma conta, 40 rodadas, um só entra e zero
  impasses. O ensaio da homologação passou a falhar quando a consulta da loja dá erro por outro motivo que não a permissão
  (o nome errado `aparelho_porta` passava em silêncio). `SET LOCAL lock_timeout` na 0220.
- **2ª rodada da revisão do PR 775:** no aporte, toda conferência do estado da conta (da loja, não cancelada, sem outro aporte,
  sem pagamento, o valor) acontece DEPOIS da trava da conta; testes de corrida com pausa forçada no meio (o aporte enquanto a
  conta é cancelada à mão e enquanto o worker cancela a conta do motoboy zerado: o aporte é recusado) e uma sabotagem. Os
  avisos dizem "Peça a um sócio para estornar o aporte" e, quando a conta deixou de ser devida (o devido zerado, a compra
  desfeita), "e depois cancele esta mesma conta". **Não publicar sem o PR 9b** (a tela): sem ela, ninguém estorna o aporte.

## Adendo do PR 9b (31/12/2026): a tela do movimento dos sócios (D59)
### Decisão
- A tela `/financeiro/socios` ("Movimento dos sócios", grupo Vendas e caixa do menu agrupado e aplicativo Financeiro), na lista
  padrão com gaveta (decisão 0042, inventário nº 77). Só quem tem `financeiro.socios` (os dois sócios e o programador) vê o item
  e a tela; o administrador, o financeiro e o gerente não veem, e a API recusa (403). Sem migração e sem mudança no servidor: as
  rotas do PR 9. Os nomes, as visões e a soma por tipo ficam em `@erp/dominio/socios` (`financeiro-socios-comum.ts`).
- Cada movimento mostra o tipo, o sócio, o valor, o dia e por onde o dinheiro passou (a conta do financeiro, ou a conta a pagar
  que o sócio pagou, com o link para ela). No alto, os totais por sócio e a linha "Total" por tipo, do período, sem os
  estornados (somados pelo servidor).
- Lançar: o tipo, o sócio, o valor, o dia (hoje ou antes) e um caminho só. No aporte, "Entrou numa conta do financeiro" OU
  "Pagou uma conta a pagar"; na conta a pagar, o valor vem da conta e não muda (o servidor recusa outro valor e os dois juntos).
- Estornar: com motivo, uma vez só. A gaveta aberta antes de outro estornar diz "já tinha sido estornado por X: nada mudou".
- A proteção do envio é a das contas a pagar e das despesas fixas (`pendencias-das-contas.ts`): a pendência fica salva antes de
  enviar, por operador e por tipo (`socios:lancar:<tipo>`); a lista avisa cada envio que pode ter entrado, com Conferir; o 409
  `ja_gravado` e o `chave_outra` como nas outras telas; "Descartar este envio" pede confirmação; a resposta atrasada só relê a
  lista (não fecha nem troca outro formulário); o duplo toque grava um só.
- Na gaveta da conta a pagar paga pelo sócio, o link "Ver o aporte do sócio" aparece só para quem tem `financeiro.socios`.

### Escolhas da tela (reversíveis; aguardam o "ok" do responsável)
- O período em pílulas: este mês (o padrão, como o servidor), mês passado, este ano, últimos 12 meses e tudo (sem datas livres).
- As visões: todos, aportes, retiradas, pró-labore (as três só com os em vigor, como os totais) e estornados.
- A conta a pagar que o sócio pode pagar, na lista do formulário: a aprovar ou aprovada, sem pagamento e sem aporte em vigor
  (o servidor confere de novo, depois da trava). A descrição vem sugerida ("Pagou a conta nº N: ...") e pode ser mudada.
- **Decidido pelo coordenador (31/12/2026): o aporte entra só no banco ou no cofre.** No aporte, "Entrou numa conta do
  financeiro" mostra só as contas ativas de banco e de cofre; o cartão de crédito da empresa fica de fora (se estava escolhido
  numa retirada e a pessoa troca para aporte, a escolha é limpa) e a ajuda do campo diz "banco ou cofre". Na retirada e no
  pró-labore o cartão continua, com as outras contas ativas: o sócio pode fazer uma compra pessoal no cartão da empresa.
  **Hoje a trava está só na tela: o servidor (0220) ainda aceita aporte no cartão.** A recusa no banco fica para uma migração
  depois.
- O link da conta a pagar para o movimento vai por `?conta=N&dia=AAAA-MM-DD` (a conta não traz o número do movimento); a tela
  abre o período que tem o dia e a gaveta do aporte em vigor daquela conta.
- O estorno não guarda pendência: a rota não tem chave e repetir é seguro (o servidor devolve o movimento como está).

### Limite conhecido
- O formulário lê as contas a pagar em aberto com o limite da lista (`limite=500`, as mais novas cortadas pelo servidor): com
  mais de 500 contas em aberto, uma conta pode não aparecer para o sócio pagar. Fica assim por enquanto (coordenador,
  31/12/2026). Quando o servidor devolve `maisContas`, o formulário avisa: "Mostrando as 500 contas que vencem primeiro." (a lista
  em aberto vem pela parcela mais antiga em aberto).

### Revisão do PR 782 (aprovado com leves; decisões do coordenador)
- L1: enquanto o envio sai, todos os campos do formulário ficam travados (tipo, sócio, caminho, conta, valor, dia e descrição):
  trocar o tipo no meio do envio trocaria a pendência e a chave. Teste com o roteiro do revisor (aporte lento, os campos
  travados, a resposta perdida, a pendência do mesmo tipo, um só lançamento) e uma sabotagem (o tipo sem trava: vermelho).
- L2: o estorno com a resposta perdida: quando a releitura mostra o movimento já estornado, a gaveta sai do modo de estornar e
  limpa o erro. Teste.
- L3: o aviso do corte da lista das contas a pagar (acima). Teste com a resposta do servidor marcada `maisContas`.
- L4: a ajuda da conta no aporte diz "banco ou cofre". Teste.

### Evidência
- `apps/gestao/testes-tela/socios.spec.ts` (17 testes): lançar cada tipo e os totais por sócio e por tipo; o aporte que paga
  uma conta (o valor travado, os dois links, a conta que some da lista); estornar com motivo, uma vez só, fora dos totais, e a
  conta que volta a ficar em aberto; o duplo toque; a resposta perdida (o aviso por tipo, Conferir, trocar o tipo, o 409
  `ja_gravado`, Descartar com confirmação); a resposta atrasada; o financeiro sem o link; administrador, financeiro e gerente sem
  o item, sem a tela e com 403 na API; o programador vê; o celular (390) sem estouro. As visões e a soma por tipo contra o banco
  em `financeiro-socios.teste.ts`; o item no catálogo em `menu-da-gestao.teste.ts`; os campos com ajuda em
  `ajuda-nos-campos.spec.ts`; o cartão fora do aporte (e de volta na retirada e no pró-labore) em `socios.spec.ts`. 4 sabotagens, todas vermelhas e desfeitas por cópia: a pendência não guardada antes de enviar; a
  resposta atrasada tratada como se o formulário estivesse aberto; o link do aporte para quem não tem `financeiro.socios`; e a
  página pedindo `financeiro.ver` (o teste do menu e o do administrador ficam vermelhos).

## Adendo do PR 10 (30/12/2026): os pagamentos sem caixa no financeiro (T6a; H17)
### Decisão
- Migração **0224** (reservada pelo coordenador; conferida livre na main, nos PRs abertos e nas branches): uma origem nova no
  `fin_lancamento`, o **dia sem caixa** (`sem_caixa_dia`): o que a loja online e o totem receberam pelo provedor, sem passar por
  nenhum caixa (o Pix online, o cartão online, o cartão presencial do totem e o convênio online na fatura da empresa), e as
  devoluções desses pagamentos, por **loja, dia da loja (no fuso dela) e canal** (online ou totem). A chave do lançamento é
  `loja-AAAA-MM-DD-canal`.
- **A chave no próprio fato:** cada pagamento e cada devolução entra UMA vez (`fin_lancamento_sem_caixa`, chave primária no
  fato), ligado ao lançamento que o levou, com a forma, o canal e o valor que ele levou. O worker (fila `financeiro-sem-caixa`, de
  5 em 5 minutos e ao subir) lança o dia **depois que ele termina** (versão 1, com tudo o que havia), sob a trava do dia e do
  canal (a mesma de `lancarOrigemNa`): dois workers lançam uma vez. O que aparecer depois (o pagamento gravado na virada, a
  devolução confirmada depois) entra numa **versão nova só com ele** (compensação, com motivo), nunca relançando o dia inteiro.
- **O banco confere** (gatilhos da 0224): o fato é mesmo sem caixa, da loja, do dia e do canal do lançamento, com o valor dele; o
  lançamento nasce com os fatos dele e **as linhas batem com os fatos** (por dia, tipo, forma, bandeira e canal, a quantidade e o
  valor), conferido no fim da transação ao nascer o lançamento, a cada linha e a cada fato (antecipar com SET CONSTRAINTS ALL
  IMMEDIATE não deixa acrescentar nada fora da soma depois, a lição do PR 727); linhas e fatos só na transação que criou o
  lançamento; a chave é uma loja, um dia de verdade que não está no futuro e o canal.
- **Quem grava:** o dia sem caixa só o worker (a gestão é recusada por um gatilho); o worker só o fechamento do caixa (E21) e o
  dia sem caixa (recusado na sorveteria e em qualquer outro). O lançamento e as linhas por coluna, sem o número nem a hora, para
  os dois; os fatos, só o worker, por coluna. A gestão lê.
- **O que falha** usa as tabelas gerais da 0219 (`fin_automatico_tentativa` e `fin_automatico_aviso`, CHECK ampliado com
  `sem_caixa_dia`; o número do dia é `fin_sem_caixa_alvo`): o erro passageiro (40P01, 40001, 55P03, 57P0x, classe 08, a conexão
  caída) não conta; espera de 30 minutos e de 2 horas; uma falha contada por volta; na 3ª, o aviso "Os pagamentos do totem de
  29/12/2026 não entraram no Faturamento (3 tentativas com erro; N pagamentos e devoluções, R$ X). O sistema continua tentando a
  cada 2 horas e lança o dia uma vez só: não lance nada à mão. Avise o programador."; o dia com algo pendente há mais de 24 horas
  depois do fim avisa "... ainda não entraram no Faturamento (...). O sistema continua tentando e lança o dia uma vez só: não lance
  nada à mão. Se precisar do número agora, avise o programador.". Os dois saem sozinhos quando o lançamento daquele dia nasce
  (`fin_sem_caixa_aviso_resolvido_em`, no `RESOLVIDO_PELO_SISTEMA_EM`); o de demora sai também quando vem o das 3 falhas. Os dois
  no catálogo da central, com o destino Faturamento (`faturamento.ver`).
- **No Faturamento:** as linhas do dia sem caixa entram nos totais, por forma, por canal (o **totem vira canal próprio** da linha,
  o mesmo do Histórico) e por dia. O número "Recebido nos caixas" passa a ser só dos caixas (`nosCaixasCentavos`, grupo
  `caixas`); dois números novos, "Recebido na loja online" e "Recebido no totem" (só com valor no período); o bloco **"Loja online
  e totem (sem caixa)"** mostra o "dia do online" e o "dia do totem" como origens próprias, ao lado dos fechamentos (pagamentos,
  faturamento, devoluções, recebido, correções). O totem não entra no fechamento cego do operador (nunca entrou: ele não paga
  pelo caixa). Todo número abre a origem: os pagamentos e as devoluções que entraram, com o pedido e o canal ("Totem (sem
  caixa)"); a soma é a do número. Os avisos da tela dizem quando o de hoje entra ("depois que o dia termina") e quando um dia
  está entrando ("O sistema lança sozinho, uma vez só: não lance nada à mão").
- Rotas: nenhuma nova (`GET /api/financeiro/faturamento` e `.../origem`, com `faturamento.ver`, ganharam os grupos `caixas`,
  `online` e `totem` e o filtro `semCaixa`).

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D60. O dia da devolução (H17):** a devolução do Pix ou do cartão entra no dia em que o provedor confirmou (`estornado_em`); a
  resolvida à mão pela gerência ("Já devolvido à mão" ou "Resolvido no painel do provedor"), no dia em que foi resolvida; a da
  fatura do convênio online (sem provedor), no dia do estorno. A devolução pedida e ainda não confirmada não entra: até a
  confirmação, a venda continua no faturamento daquele dia.
- **D61. Cobrança paga que não virou pedido** (pagou e não deu para fazer: a loja fechou, faltou estoque, o valor veio diferente)
  não entra no Faturamento: não houve venda, o dinheiro entra e volta pelo provedor. A conferência com o extrato (PR 16) vê as
  duas pontas.
- **D62. O dia é o dia do calendário da loja** (no fuso dela, como o Faturamento da E21), não o turno (que vira às 00:30). O dia
  entra **10 minutos depois de terminar** (o que estava sendo gravado na virada entra junto); o que chegar depois vira compensação.
- **D63. O dia sem caixa nunca sai da fila:** não existe lançamento à mão no Faturamento, então, depois das 3 falhas, o worker
  continua tentando de 2 em 2 horas (no motoboy e na compra, o item sai da fila porque a pessoa lança a conta à mão). Os textos
  dizem "não lance nada à mão". Limite conhecido: um aviso de cada tipo (falha, demora) por dia e canal; uma compensação que
  falhe depois de o aviso daquele dia já ter saído não ganha aviso novo (conta a tentativa e continua tentando).
- **D64. Todos os dias entram**, desde o primeiro pagamento sem caixa (como os fechamentos de caixa: o financeiro não perde nenhum),
  sem um "desde". As 24 horas do aviso contam do começo do financeiro (`fin_sem_caixa_inicio`, a 0224) para os dias de antes:
  o primeiro lançamento dos dias velhos não chega como aviso.
- **D65. As formas:** o Pix como `pix`; o cartão online e o cartão presencial do totem como crédito (H3 da 0058 e H246 da 0066),
  até a T6b separar crédito, débito e vale pelo relatório da maquininha; o convênio online como `fatura_empresa` (vai para "Na
  fatura das empresas", não para o recebido).
- **D66. O canal da linha** é o mesmo do Histórico (`delivery`, `totem`, ou o tipo do pedido); a frente do resultado (PR 18) lê
  dele (H14: o totem é venda da loja).
- **D67. Quem grava (ajusta o pedido do coordenador):** o pedido era "o worker só a origem nova"; o worker já lança o fechamento do
  caixa desde a E21, então ele fica com o fechamento e o dia sem caixa, e o gatilho o recusa em qualquer outro (a sorveteria
  continua da gestão).
- **D68. Quem recebe os avisos:** os mesmos das contas automáticas (os sócios, o administrador, o financeiro e o programador), todos
  com `faturamento.ver`; o gerente que não é sócio não recebe nem abre.
- **D69. O banco não confere que o dia terminou** (só que não está no futuro): quem espera o fim do dia é o worker; o que entrar
  depois do lançamento vira compensação, sempre com a soma certa (a conferência das linhas com os fatos é do banco).
- **D70. O dia do pagamento (decisão do coordenador na revisão do PR 780, L1):** é o dia em que o Pago foi gravado no sistema
  (`pedido_pagamento.em`, no fuso da loja), como no caixa, e não a hora que o provedor informa (`pago_em`). Exemplo: um Pix pago
  às 23:58 e confirmado às 00:05 entra no dia seguinte. A conferência com o extrato (T6b, PR 16) vai mostrar essa diferença ao
  comparar o dia do sistema com o dia do extrato. A 0224 não muda.
- **Faturamento (revisão do PR 780, L4):** o cartão "Recebido no total" soma os caixas, a loja online e o totem; uma frase na
  tela diz que "Recebido nos caixas" agora conta só os caixas.
- **Para depois (L3 da revisão do PR 780):** o limite de um aviso de cada tipo por dia e canal, declarado na D63.

### Evidência
- `packages/banco/testes/migracao-0224.teste.ts` (6 testes): ida e volta com o retrato do banco inteiro igual ao de antes; a chave
  e o número do dia; as regras por SQL direto como `erp_worker` e `erp_app` (sem fatos, linhas que não batem, fato de outro dia,
  canal ou loja, valor errado, devolução não confirmada, a chave inválida ou no futuro, SET CONSTRAINTS ALL IMMEDIATE com linha e
  fato depois, o mesmo fato de novo, linha e fato noutra transação, por coluna, quem grava o quê, nada muda nem se apaga); os
  avisos que saem sozinhos; a volta recusada com dados e com uma tentativa gravada ao mesmo tempo.
- `packages/dominio/testes/financeiro-sem-caixa.teste.ts` (8 testes, num banco só do arquivo, a gestão e o worker nos papéis de
  verdade): o critério da T6 pelo caminho de verdade (Pix e cartão online pagos, o cancelamento com a devolução confirmada; a soma
  do lançado = a soma dos pagamentos e devoluções; o que chega depois só pela diferença); perto da meia-noite no fuso da loja
  (23:59:59,999, 00:00, a folga de 10 minutos, a devolução no dia da confirmação); o convênio online; dois workers ao mesmo tempo;
  o passageiro, as 3 falhas, a fila que continua e o aviso que sai sozinho; as 24 horas; o Faturamento e a origem de cada número;
  quem vê; o catálogo.
- `apps/gestao/testes-tela/financeiro.spec.ts`: o dia do totem ao lado dos fechamentos, a origem com a mesma soma, o totem como
  canal, 390 sem estouro; `apps/worker/testes/agendadas.teste.ts`: a tarefa nova.

## Adendo do PR 11 (31/12/2026): taxas do cartão e valores a receber (H16 ajustada pela resposta R4; H25)
### Decisão
- Migração **0229** (reservada pelo coordenador; conferida livre na main, nos PRs abertos e nas branches). Depende da 0224 (o dia
  sem caixa e as tabelas gerais de tentativas e avisos).
- **As taxas, só por cadastro manual, em versões (H16; R4: "Ainda não sei"):** `fin_taxa` (uma regra por loja, maquininha, forma e
  bandeira; sem bandeira = todas as bandeiras da forma) e `fin_taxa_versao` (a empresa, a taxa em milésimos de ponto percentual,
  o prazo em dias corridos e o dia em que passa a valer; da 2 em diante, com motivo). **Nenhum número de taxa no código nem na
  migração.** Sem cadastro, o valor a receber fica **"taxa não cadastrada"**: a taxa, o líquido e a data ficam nulos, nunca zero.
  Mudar é uma versão nova, inteira, com a versão vista (409 `versao_mudou`) e a chave do envio (o mesmo envio devolve o gravado;
  com outros dados, 409 `ja_gravado`); a mesma regra de novo, 409 `ja_cadastrada`. Nada se apaga.
- **O valor a receber de cada venda no cartão, uma vez só, com a chave no próprio fato** (`fin_recebivel`, UNIQUE fato e número):
  a venda, a devolução dela, o funcionário pagando a conta no cartão e o estorno disso, no caixa e sem caixa, quando entram no
  financeiro (o fechamento conferido, a versão 1, ou o dia sem caixa da 0224). Uma definição só para o banco e o worker
  (`fin_recebivel_fato`). A soma do bruto de um lançamento é a soma das linhas de cartão dele (teste).
- **O previsto** (`fin_recebivel_previsto`): a versão da taxa que vale no dia da venda, a taxa em centavos, o líquido (bruto −
  taxa) e a data em que cai (o dia da venda + o prazo). Quando o cadastro muda o que vale para uma venda (a taxa que chega depois,
  a correção), o worker grava o previsto seguinte, inteiro, com o motivo "A taxa cadastrada mudou: o valor a receber foi
  calculado de novo."; o anterior fica (o ajuste vira uma versão nova, nunca uma mudança).
- **O banco confere** (0229): o valor a receber é o do fato; nasce com o previsto (no fim da transação; com SET CONSTRAINTS ALL
  IMMEDIATE, a recusa só vem antes); o previsto é o que vale AGORA pelo cadastro, em ordem e sem repetir a mesma taxa; a taxa em
  versões, em ordem, até um ano à frente; só em READ COMMITTED. **A trava da regra** (loja, maquininha e forma) fica entre o
  cadastro de uma versão e o cálculo: o worker trava as regras antes de calcular (em ordem, para não se travarem dois workers), o
  gatilho trava de novo; quem calculou antes de uma versão nova tem a hora do cálculo antes da dela e é calculado de novo.
- **O worker** (fila `financeiro-valores-a-receber`, de 5 em 5 minutos e ao subir), por lançamento, sob a trava dele: dois
  workers gravam uma vez. **O que falha** usa as tabelas gerais (`fin_automatico_tentativa` e `fin_automatico_aviso`, CHECK com
  `recebivel`; o alvo é o lançamento): o erro passageiro não conta; espera de 30 minutos e 2 horas; uma falha por volta; na 3ª, o
  aviso "As vendas no cartão do fechamento do caixa nº N (ou da loja online / do totem de dd/mm/aaaa) não entraram em Valores a
  receber (3 tentativas com erro; N vendas e devoluções, R$ X). O sistema continua tentando a cada 2 horas e calcula cada venda
  uma vez só: não lance nada à mão. Avise o programador." (ou, quando só falta calcular de novo, "... ainda não foram calculadas
  com a taxa cadastrada por último ...: não lance nada à mão nem cadastre a taxa de novo."); a venda que passa 24 horas no
  financeiro sem virar valor a receber avisa "... ainda não entraram em Valores a receber (...). O sistema continua tentando e
  calcula cada venda uma vez só: não lance nada à mão. Se precisar do número agora, avise o programador.". Os dois saem
  sozinhos quando nada mais falta daquele lançamento (`fin_recebivel_aviso_resolvido_em`); o de demora também quando vem o das 3
  falhas. Não há valor a receber lançado à mão: o lançamento nunca sai da fila.
- **A leitura** (`valoresAReceber`, `financeiro.ver`): pela data em que cai, o bruto, a taxa e o líquido por dia e por maquininha,
  forma e bandeira, e cada valor a receber com a taxa usada; à parte, o que está sem taxa cadastrada (de qualquer dia), por
  maquininha, forma e bandeira, com a primeira e a última venda (o que cadastrar); quantas vendas o sistema ainda está
  calculando; e, lidos da fonte (H25), as faturas fechadas das empresas ainda em aberto e o que os funcionários devem hoje.
- **Permissões:** ver com `financeiro.ver`; cadastrar e mudar a taxa com `financeiro.gerenciar` (os sócios, o administrador, o
  financeiro e o programador). Sem ação nova (H26). O gerente que não é sócio, o caixa, o supervisor e o contador são recusados,
  com a recusa na auditoria (alvo `fin_taxa`, regra `fin_`). Por coluna, sem o número nem a hora: as taxas só a gestão grava; o
  valor a receber e o previsto só o worker. Rotas: `GET /api/financeiro/valores-a-receber`, `GET/POST /api/financeiro/taxas`,
  `POST /api/financeiro/taxas/mudar` (no `matriz-api.teste.ts`). Sem tela: a tela é o PR 12.

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D71. A maquininha da regra é onde o cartão passou:** a do caixa, a loja online (pelo provedor) e o totem. O caixa não grava
  qual maquininha usou (é avulsa, sem integração), então a empresa é só o nome escrito no cadastro. O pagamento na entrega (o
  motoboy com a maquininha, registrado pelo caixa) usa a regra da maquininha do caixa. **Pergunta ao responsável:** há mais de uma
  maquininha no caixa, com taxas diferentes? Se houver, o caixa precisa passar a dizer qual (um PR próprio).
- **D72. Na loja online e no totem, só "crédito sem bandeira"** (D65): a taxa do crédito vale para todos os cartões dali até a
  T6b separar crédito, débito e vale pelo relatório da maquininha (o banco recusa outra regra ali).
- **D73. A regra da bandeira vale antes da de todas as bandeiras,** quando tem uma versão que já valia no dia da venda; senão,
  vale a de todas.
- **D74. A vigência:** cada versão vale a partir de um dia da loja (pode ser no passado, porque as taxas chegam depois, R4, e até
  um ano à frente). Para uma venda vale a versão com o "vale a partir de" mais recente que não passa do dia da venda (no fuso da
  loja); no mesmo dia, a mais nova (a correção). A versão que muda o passado faz o worker calcular de novo as vendas atingidas.
- **D75. A taxa em milésimos de ponto percentual** (1,375% = 1375), de 0 a 100%; 0% é taxa cadastrada (zero de verdade, diferente
  de "não cadastrada"). Só o percentual (H16): tarifa fixa por venda, se o contrato tiver, fica para quando aparecer.
- **D76. O arredondamento é por venda,** ao centavo mais próximo, com o meio centavo para longe do zero (o mesmo no TypeScript,
  `taxaDoValor`, e no banco, `fin_taxa_centavos`, conferidos lado a lado); o líquido é o bruto menos a taxa. A soma das taxas por
  venda pode diferir em centavos da taxa sobre o total do dia; a conciliação (PR 14) mostra.
- **D77. O prazo é em dias corridos** depois do dia da venda (0 = no mesmo dia), até 365. Dia útil e feriado não entram (não
  inventamos calendário); a conciliação tem a folga de 2 dias no cartão (H8).
- **D78. Crédito parcelado e antecipação ficam de fora:** o caixa não registra parcelas e a H16 deixa a antecipação de fora; a venda
  parcelada aparece como se fosse à vista.
- **D79. A devolução tira a venda inteira:** um valor a receber negativo igual ao da venda (bruto, taxa e líquido com o sinal
  trocado), calculado pelo dia da venda devolvida, na mesma data em que ela ia cair; o dia da devolução fica à parte. **Pergunta ao
  responsável:** a empresa da maquininha devolve a taxa na devolução? Se não, a conciliação mostra a diferença.
- **D80. O que vira valor a receber:** débito, crédito, vale-refeição e vale-alimentação que entraram no financeiro, a devolução
  deles e o funcionário pagando a conta no cartão (e o estorno). Fora: o Pix (também o do provedor), o dinheiro, a conta do
  funcionário, a fatura das empresas e a quitação da fatura do convênio no "cartão" (registrada pelo financeiro, fora da
  maquininha do caixa). Todas as vendas desde a primeira entram (como a D64); as 24 horas contam da 0229 para as de antes.
- **D81. Quem cadastra:** `financeiro.gerenciar` (H16: "cadastrada pelos sócios e pelo financeiro"; o administrador e o programador
  já têm a ação). Sem ação nova.
- **D82. A leitura sem período:** de hoje até daqui a 45 dias (cobre o crédito em 30); no máximo 366 dias. O que está sem taxa vem
  à parte, de qualquer dia (sem taxa não há data).
- **D83. Os avisos** (3 falhas e 24 horas) vão aos mesmos das rotinas automáticas (D68) e levam ao Faturamento até a tela de Valores
  a receber existir (PR 12 troca o destino). Não há aviso de "taxa não cadastrada": a leitura mostra o que falta cadastrar (a
  tela do PR 12).
- **D84. As faturas das empresas:** só as fechadas com valor em aberto (o mês aberto continua na tela das faturas); a conta dos
  funcionários: o que devem hoje (o mesmo número da E17). Nenhuma das duas tem vencimento no cadastro: vêm sem data.
- **D85. A regra não se apaga nem se desativa:** para mudar o que vale, uma versão nova.
- **Limites conhecidos:** (1) o aviso resolvido volta a aparecer aberto se o mesmo lançamento ficar pendente de novo (uma taxa
  nova) enquanto o aviso ainda vale; (2) o aviso das 24 horas cobre só a venda sem valor a receber: o cálculo de novo que demora
  por erro passageiro sem fim não avisa (o de 3 falhas cobre o erro de verdade); (3) um aviso de cada tipo por lançamento (como a
  D63).

### Revisão do PR 785 (reprovado só por desempenho no head 10f1ecb2; o dinheiro conferido em 55.213 registros sem erro)
- **B1: a conta cara só para o que o cadastro mudou.** O PostgreSQL rodava `fin_recebivel_calculo` para cada venda guardada a
  cada volta e a cada leitura (12,5 s com um ano de vendas). Agora a conferência barata vem antes e um `CASE` obriga a ordem (o
  PostgreSQL não garante a ordem de um AND): uma versão do cadastro que GANHA da taxa usada (vale no dia da venda e o previsto
  está sem taxa, ou é de uma regra da bandeira e a usada é a de todas, ou é da mesma regra com o "vale a partir de" mais recente
  ou, no mesmo dia, mais nova). Como as versões só se acrescentam, isso pega exatamente o que mudou (sem depender da hora do
  cálculo); a conta cara só confirma. O mesmo no worker e na leitura (`desatualizado`) e em `fin_recebivel_pendentes` (0229).
  Duas coisas que a medição achou: (1) a busca do previsto mais novo linha por linha fazia a estimativa passar do limite do JIT
  do PostgreSQL (1,2 s só para compilar a consulta): a leitura de todos passou a ser por junção, e `fin_taxa_do_dia` e
  `fin_recebivel_calculo` dizem ao banco que devolvem uma linha (`ROWS 1`); (2) o filtro era conferido também nas versões antigas
  de cada previsto (a nova sempre ganha delas) antes de descartá-las: a escolha da versão mais nova ficou separada (`OFFSET 0`).
  O índice da hora das versões (`fin_taxa_versao_em`) saiu: não é mais usado.
- **Medido com um ano de vendas** (54.750 vendas no cartão fictícias, 365 dias, a taxa cadastrada; PostgreSQL 16 com JIT ligado):
  volta do worker sem nada a fazer, de 10,3 a 11,1 s antes, 0,24 a 0,25 s depois; leitura dos valores a receber (45 dias), de
  9,5 a 11,4 s antes, 0,21 a 0,31 s depois (1 ano: 8,9 s antes, 0,29 s depois); uma taxa que muda a última semana (900 vendas):
  0,9 s numa volta.
- **L1:** as 9 consultas da leitura rodam uma depois da outra (não ocupam várias conexões da gestão ao mesmo tempo).
- **L2 (para a tela do PR 12):** a tela tem de DESTACAR o número `calculando` ("o sistema está calculando N vendas com a taxa
  nova"): mudar a taxa do ano inteiro refaz cerca de 15 mil vendas por volta do worker (de 6 a 19 s cada, medido), e as voltas
  são de 5 em 5 minutos: o ano inteiro leva cerca de 20 minutos para ficar todo com a taxa nova. Até lá, a leitura mostra o
  previsto de antes para as que faltam.

### Evidência
- `packages/banco/testes/migracao-0229.teste.ts` (6 testes): ida e volta com o retrato do banco inteiro igual ao de antes (e nenhuma
  taxa na migração); a conta da taxa no banco; as regras por SQL direto como `erp_app` e `erp_worker` (a taxa em versões, em
  ordem, com motivo, uma por chave, online e totem só no crédito, um ano à frente, READ COMMITTED; o valor a receber igual ao fato,
  de outra loja não, uma vez só, com o previsto também com SET CONSTRAINTS ALL IMMEDIATE; o previsto errado, fora de ordem, repetido;
  a trava da regra entre duas conexões; a bandeira antes da de todas; por coluna; quem grava o quê; nada muda nem se apaga); os
  avisos que saem sozinhos; a volta recusada com dados e com uma taxa gravada ao mesmo tempo.
- `packages/dominio/testes/financeiro-valores-a-receber.teste.ts` (13 testes, num banco só do arquivo; o 13º conta quantas vezes a
  conta cara roda: zero na volta sem nada a fazer, na leitura e no que falta de cada lançamento; no máximo 3 por venda mudada, a gestão e o worker nos papéis
  de verdade): o caminho de verdade do caixa (crédito, débito, vale, a devolução, a quitação no cartão e o estorno dela; antes do
  fechamento conferido, nada; depois, uma vez, com a soma igual à do lançamento); sem taxa, nulos; a taxa cadastrada depois
  calcula de novo, com motivo, e a regra da bandeira; o arredondamento (TypeScript e banco); a vigência perto da meia-noite no
  fuso da loja, a correção no mesmo dia e a devolução; dois workers e o cadastro ao mesmo tempo; a taxa numa transação aberta; o
  passageiro, as 3 falhas (o lançamento continua na fila), o recálculo que falha, as 24 horas e os textos (nenhum leva a lançar à
  mão); o cadastro; as faturas e a conta dos funcionários; quem vê e quem cadastra; o catálogo.
- `apps/gestao/testes/matriz-api.teste.ts` (as 4 rotas), `financeiro-rotas.teste.ts` (o worker sem rota),
  `apps/worker/testes/agendadas.teste.ts` (a tarefa nova).

## Adendo do resumo das contas a pagar (31/12/2026; resposta do responsável à L6 da revisão do PR 765)
### Decisão
- O responsável respondeu em 31/12/2026: **"Um aviso para cada e um aviso com resumo."** O aviso de cada conta (adendo do PR 5b)
  continua igual. Entra, na mesma volta do worker (fila `financeiro-contas-a-pagar-vencimento`, de hora em hora), **um aviso de
  resumo por dia, por loja**, aos mesmos cargos (D33), com quantas contas estão atrasadas, quantas vencem hoje e o total que falta
  pagar nelas. Sem fornecedor, sem categoria e sem descrição. Sem nenhuma conta atrasada nem vencendo hoje, ele não sai.
- A marca é a tabela `fin_conta_pagar_resumo` (migração 0230; chave loja e dia; um por aviso), gravada na mesma transação do
  aviso, sob uma trava da loja e do dia: dois workers ao mesmo tempo dão um resumo só. Só se acrescenta (RC-17); só o worker
  grava, por coluna (sem a hora); a gestão só lê.
- As contas saem de `fin_conta_pagar_pendencias(loja, dia)`, com as mesmas regras do aviso de cada conta: a versão que vale, sem os
  pagamentos estornados; a cancelada e a paga pelo sócio (aporte em vigor, D58) não contam.
- O texto: "Às 00:20: 3 contas atrasadas e 1 vence hoje, falta pagar R$ 100,00. Cada conta tem o seu aviso. Veja os
  valores atualizados em Contas a pagar." (a hora em que saiu, no fuso da loja: os números são daquela hora; revisão do PR 786, L1) Não manda lançar nada (o resumo não é uma conta; a frase "Cada conta tem o seu aviso" evita somar o
  resumo aos avisos de cada conta).
- O sistema resolve o resumo sozinho (`fin_conta_pagar_resumo_resolvido_em`, lido por `RESOLVIDO_PELO_SISTEMA_EM`) **no fim do dia
  da loja** (a meia-noite seguinte, no fuso dela) ou **quando não resta, naquele dia, nenhuma conta atrasada nem vencendo hoje**
  (pagas, canceladas, mudadas para depois ou pagas pelo sócio). O pagamento estornado faz o resumo voltar a ficar em aberto. O
  aviso vale até o fim do dia (como o de cada conta).
- No catálogo da central de alertas: "Resumo das contas a pagar", ícone de dinheiro, destino `/financeiro/contas-a-pagar` (exige
  `financeiro.ver`; o gerente que não é sócio não vê).

### Hipóteses deste adendo (escolhas do construtor; aguardam o "ok" do coordenador e do responsável)
As D71 a D85 são do PR 11 (taxas e valores a receber, PR 785, aberto ao mesmo tempo); este adendo segue da D86.
- **D86. Como conta:** a conta com uma parcela atrasada e outra vencendo hoje conta UMA vez, como atrasada (a ordem da D35). O
  total que falta leva só as parcelas atrasadas e as que vencem hoje (as que ainda vão vencer, inclusive amanhã, ficam de fora).
  A conta a aprovar conta igual (o aviso dela já diz que falta a aprovação; o resumo não repete).
- **D87. Quando sai:** na primeira volta do dia em que houver alguma atrasada ou vencendo hoje (normalmente à 0h20, a primeira volta
  do dia da loja). Se nessa hora não houver nenhuma e aparecer uma depois (uma conta lançada já atrasada), o resumo sai na volta
  seguinte; depois, não sai outro naquele dia, nem com uma conta a mais (a conta nova tem o seu próprio aviso).
- **D88. Prioridade urgente**, como os avisos das contas atrasadas e de hoje que ele resume (fica entre os primeiros da central).
- **D89. "Não resta nenhuma"** é conferido na hora em que a central é lida (não é uma foto): uma conta que fica atrasada no mesmo dia
  depois do resumo também o mantém em aberto. A hora mostrada como "resolvido" é a do último pagamento, cancelamento, versão nova
  ou aporte da loja (ou a do resumo, se for depois).

### Revisão do PR 786 (aprovado; os leves antes de juntar, decisões do coordenador)
- L1: o texto diz a hora em que o resumo saiu (no fuso da loja) e manda ver os valores atualizados: "Às 00:20: 3 contas atrasadas
  e 1 vence hoje, falta pagar R$ 100,00. Cada conta tem o seu aviso. Veja os valores atualizados em Contas a pagar.".
- L2: o resumo de um dia que já terminou devolve o fim do dia sem recalcular as pendências (com 1.500 contas e 61 resumos na
  central, recalcular levava 371 ms). Assim, o resumo cujas contas acabaram antes da meia-noite aparece resolvido à meia-noite
  depois que o dia termina (antes disso, na hora em que a última saiu).

### Evidência
- `packages/dominio/testes/financeiro-contas-a-pagar-resumo.teste.ts` (6 testes, cada caso num banco só dele, o worker e a gestão
  nos papéis de verdade): as contas e o total (paga em parte, a aprovar, a de atrasada e hoje uma vez, a futura fora, paga,
  cancelada e paga pelo sócio fora); sem nenhuma, não sai; um por loja por dia (e o que sai mais tarde no dia); o texto exato,
  sem fornecedor, categoria ou descrição e sem "lance"; quem recebe, a prioridade, a validade; a central (o financeiro vê, o
  gerente não); os textos no singular e no plural; o sistema resolve quando não resta nenhuma (o pagamento em parte não; a conta
  mudada para depois, sim) e o estorno faz voltar; a virada do dia no fuso da loja (23h59 e 0h01); o resumo de um dia que
  passou resolvido no fim daquele dia; dois workers ao mesmo tempo (quatro voltas) dão um resumo só; a marca não muda nem se apaga.
- `packages/banco/testes/migracao-0230.teste.ts` (6 testes): ida e volta com o retrato do banco igual ao de antes; as pendências do
  dia; a chave da loja e do dia, um por aviso, os CHECK; só o worker grava (por coluna, sem a hora), a gestão só lê; nada muda nem
  se apaga; o resolvido no fim do dia; a volta recusada com resumo registrado e com um gravado ao mesmo tempo.
- Sabotagens: 15, todas vermelhas (sem a marca do dia, sem a trava, cancelada entra, paga pelo sócio entra, estornado conta como
  pago, a conta com atrasada e hoje conta duas vezes, a parcela futura no total, sai sem nenhuma, o dia em UTC e não no fuso da
  loja, sem o fim do dia, resolve com uma sobrando, a gestão grava, a volta sem recusa, fora do catálogo, a central não resolve).

## Adendo do PR 12 (31/12/2026): a tela dos Valores a receber e o cadastro das taxas (sem migração)
### Decisão
- A tela `/financeiro/valores-a-receber` ("Valores a receber", grupo Vendas e caixa do menu agrupado e aplicativo Financeiro;
  inventário nº 78 da 0042), com duas abas no visual Balcão:
  - **Agenda** (painel): pela data em que o dinheiro cai, o bruto, a taxa e o líquido do período, por dia (o dia abre a gaveta
    com cada valor a receber e a taxa usada) e por maquininha, forma e bandeira. O que está **sem taxa** fica à parte e em
    destaque, com o selo "Taxa não cadastrada" e o botão "Cadastrar a taxa" (ou "Abrir a taxa", quando a regra existe mas a
    versão começa depois das vendas): nunca como zero e fora dos totais. O número **calculando** em destaque ("Calculando N
    vendas no cartão (vendas novas ou a taxa que mudou). Os totais podem mudar nos próximos minutos: mudar a taxa de um ano
    inteiro leva cerca de 20 minutos.", com "Ler de novo"; L2 da revisão do PR 785). Também as faturas fechadas das empresas em
    aberto e o que os funcionários devem hoje (sem data, D84).
  - **Taxas do cartão** (lista padrão com gaveta): as regras com a taxa que vale hoje, o prazo e a situação ("Vale hoje" ou
    "Começa em dd/mm"); a gaveta com a aba Versões (o histórico inteiro, da mais nova à mais antiga, com quem e o motivo; D85) e
    "Mudar a taxa" (uma versão nova, com motivo). O formulário: maquininha, forma, bandeira (ou todas), empresa, taxa em %
    (até 3 casas, em milésimos sem número quebrado: `milesimosDoTexto`), prazo em dias e "vale a partir de". Na loja online e no
    totem, a forma e a bandeira ficam travadas em crédito e todas (D72). A ajuda dos campos não traz nenhum número de taxa que
    pareça de verdade (o exemplo é "9,999 (número só de exemplo, não é uma taxa de verdade)"; o teste de tela confere).
- A proteção do envio é a das contas a pagar, das despesas fixas e do movimento dos sócios (`pendencias-das-contas.ts`): a
  pendência salva antes de enviar, por operador e por alvo (`taxas:cadastrar` e `taxas:mudar:<id>`); o aviso na lista e na
  gaveta, com "Conferir"; o 409 `ja_gravado`, `versao_mudou` e `ja_cadastrada` (este, com o botão "Abrir a taxa que já existe";
  a pendência sai, porque nada entrou); "Descartar este envio" com confirmação; a resposta atrasada só relê a tela; os campos
  travados enquanto o envio sai; o duplo toque grava um só.
- **Permissões:** a tela e o item com `financeiro.ver` (os sócios, o administrador, o financeiro e o programador); cadastrar e
  mudar com `financeiro.gerenciar` (`podeGerenciar` do servidor; sem ele, sem os botões). O caixa e o gerente que não é sócio
  não veem o item nem a tela, e a API recusa (403).
- **D83 trocado:** os avisos das 3 falhas e das 24 horas (`fin.recebivel.*`) levam a esta tela ("Ver os valores a receber",
  `financeiro.ver`), não mais ao Faturamento.

### Ajustes do servidor (leves da revisão do PR 785)
- **L1:** o teste por força bruta `packages/dominio/testes/financeiro-taxas-forca-bruta.teste.ts`: com a semente fixa, sorteia
  30 mudanças no cadastro (regra, "vale a partir de", taxa e prazo; cadastrar ou mudar) sobre vendas do caixa (crédito e débito
  em várias bandeiras) e do totem e da loja online em vários dias, e a cada uma compara venda por venda a conferência barata
  do worker e da leitura (`taxaNovaGanha`, exportada só para isto) com a conta completa (`fin_taxa_do_dia`), e os pendentes do
  banco (`fin_recebivel_pendentes`) com o número que a conta completa dá. O teste exige os três caminhos da regra (o previsto
  sem taxa, a regra da bandeira que ganha da de todas e outra versão da mesma regra). Sabotagem: sem o ramo da bandeira em
  `taxaNovaGanha`, o teste ficou vermelho na 1ª rodada; desfeita por cópia.
- **L2:** a leitura soma o período uma vez só (o total, por dia e por forma numa consulta com `GROUPING SETS`), e não três; o
  teste por força bruta confere que o total, a soma por dia e a soma por forma batem.

### Escolhas da tela (reversíveis; aguardam o "ok" do responsável)
- O "Cadastrar a taxa" do que está sem taxa já vem com a maquininha e a forma, e **todas as bandeiras** (uma regra só resolve
  todas as bandeiras da forma; a pessoa pode trocar para uma bandeira).
- Os períodos da agenda: próximos 7 dias, próximos 45 dias (o padrão, como o servidor), últimos 30 dias e últimos 12 meses.
- A aba da lista das taxas tem as visões por maquininha (todas, a do caixa, a loja online e o totem).

### Revisão do PR 792 (aprovado com médios e leves; decisões do coordenador)
- **M1:** na linha do que está sem taxa, quando a regra existe, a tela compara o "vale a partir de" das versões com a última venda
  da linha: com uma versão que já vale, "A taxa já foi cadastrada. Calculando: os valores aparecem em alguns minutos." (o worker
  ainda não passou); sem nenhuma, "A taxa existe, mas a versão cadastrada começa depois dessas vendas: mude o "vale a partir
  de"." Teste de tela com o roteiro do revisor (a taxa valendo desde 10 dias antes, antes do worker) e com a taxa que começa um
  dia depois das vendas; sabotagem (a situação "calculando" nunca): vermelha, desfeita por cópia.
- **M2:** a leitura que falha com números já na tela mostra o erro com "Tentar de novo" e diz que os números são da leitura
  anterior (com a hora dela). Teste de tela com a rede cortada.
- **L1:** o campo da taxa e o do prazo aceitam mais caracteres (20 e 10): a conferência recusa em vez de cortar em silêncio
  ("   12,345" vale; "1000" dias é recusado). **L2:** com ponto, "Use vírgula, não ponto (exemplo: 2,5)." **L3:** o "2%" digitado
  não vira "2%%". **L4:** a leitura das taxas descarta a resposta atrasada, como a dos valores. Teste de tela de L1 a L3.

### Evidência
- `apps/gestao/testes-tela/valores-a-receber.spec.ts` (8 testes): o sem taxa à parte, em destaque e nunca como zero; cadastrar
  pela linha do sem taxa (a regra já escolhida, a ajuda sem número de taxa que pareça real), o "calculando" em destaque até o
  worker e depois o dia com bruto, taxa e líquido (a taxa por venda) e a gaveta do dia; mudar a taxa (o motivo, a versão 2 e o
  histórico das duas); a resposta perdida no cadastro (a pendência, Conferir, o duplo toque, uma regra só) e a regra já
  cadastrada; quem vê e não cadastra; o caixa e o gerente sem o item, sem a tela e com 403 na API; o celular (390) sem estouro.
  A tela também em `ajuda-nos-campos.spec.ts`. Fotos conferidas a 1280 e a 390, no claro e no escuro.
- Sabotagens de tela, vermelhas e desfeitas por cópia: o "calculando" escondido; o sem taxa mostrado como R$ 0,00.
- `packages/dominio/testes/financeiro-taxas-forca-bruta.teste.ts` (L1 e L2, acima); o destino dos avisos em
  `financeiro-valores-a-receber.teste.ts`; a recusa `ja_cadastrada` em `contas-a-pagar-pendencias.teste.ts`; o item no catálogo em
  `menu-da-gestao.teste.ts` e `aplicativos.teste.ts`.

## Adendo do prazo do fornecedor e da compra sem valor (31/12/2026; D37 e D41 atualizadas pelas respostas do responsável)
### Decisão
- O responsável respondeu em 31/12/2026: sobre o vencimento da compra sem "Vence em", **"É possível isso ser manual? Daí combina
  direto com cada fornecedor."**; sobre a compra com fornecedor e sem custo, **"Pode gerar aviso."** A decisão do coordenador:
  - **o prazo do fornecedor:** o cadastro de cada fornecedor ganha o campo manual "Prazo de pagamento (dias)"
    (`fornecedor.prazo_pagamento_dias`, migração 0231, de 0 a 180, opcional), na gaveta do fornecedor, no visual Balcão, com
    explicação e exemplo. A entrada sem "Vence em" vira conta vencendo esse prazo depois da entrada (o dia da loja). O "Vence
    em" digitado vale acima de tudo. O fornecedor sem prazo continua com 30 dias, e a conta nasce com o aviso ao financeiro
    "Confira o vencimento da conta nº N (compra de <fornecedor> em <data>): o fornecedor não tem prazo cadastrado. Mude o
    vencimento desta conta, se precisar, e cadastre o prazo no fornecedor para as próximas.", um por conta
    (`fin_compra_sem_prazo_aviso`);
  - **a compra sem valor:** a entrada com fornecedor e sem nenhum custo continua sem virar conta e gera o aviso ao financeiro e
    ao gerente, um por entrada (`fin_compra_sem_valor_aviso`): "A compra de <fornecedor> em <data> entrou sem valor e não virou
    conta a pagar. Peça ao gerente ou ao administrador para informar o custo na entrada. Não lance a conta à mão: ela nasce
    sozinha quando o custo for informado." Some sozinho quando o custo é informado e a conta nasce.
- As duas marcas só se acrescentam (RC-17), são gravadas pelo worker na mesma transação do aviso (a do sem prazo, na mesma da
  conta), por coluna e sem a hora; a gestão só lê. O aviso da compra sem valor sai sob a mesma trava da entrada que a conta usa.
- Os dois tipos estão no catálogo da central ("Confira o vencimento da compra" e "Compra sem valor"), com o destino Contas a
  pagar (`financeiro.ver`), para os mesmos cargos dos outros avisos da compra (D45); o da compra sem valor vai também ao
  gerente, com o botão para as compras do estoque (`compras.gerenciar` e `custos.ver`), onde ele informa o custo.
- A auditoria da conta da compra guarda de onde veio o vencimento (`vencimentoDe`: entrada, fornecedor ou padrão) e o prazo do
  fornecedor usado.

### Hipóteses deste adendo (escolhas do construtor; aguardam o "ok" do coordenador e do responsável)
As D71 a D85 são do PR 11 (PR 785), as D86 a D89 do resumo das contas a pagar (PR 786) e as D90 a D99 do PR 13 (importar o
extrato, PR 787, aberto ao mesmo tempo); este adendo segue da D100.
- **D100. O prazo:** de 0 (paga no dia da entrada) a 180 dias, contado do dia da entrada no fuso da loja, como os 30 dias. Vale
  o prazo cadastrado quando a conta nasce (o worker passa de 5 em 5 minutos): mudar o prazo depois não muda as contas que já
  nasceram. O fornecedor desativado continua com o prazo dele.
- **D101. O aviso "confira o vencimento"** é de prioridade normal (a conta vence em 30 dias; o resumo e os avisos de vencimento
  cuidam do resto) e some sozinho quando o financeiro muda a conta à mão (uma versão nova que não é a da compra), a cancela, ou
  quando a conta é paga inteira ou paga pelo sócio (revisão do PR 789, L2; o estorno faz voltar). A correção de custo, que dá
  uma versão nova pela compra, não o resolve.
- **D102. O aviso da compra sem valor** é de prioridade normal (decisão do coordenador na revisão do PR 789, L1), vai também ao
  gerente (L5), um por entrada, só para as entradas
  dadas desde que o financeiro começou (`fin_compra_inicio`, D40), e some sozinho também quando a entrada é desfeita (ou quando
  vem o aviso das 3 falhas daquela entrada). A entrada sem fornecedor (doação, troca) continua sem conta e sem aviso.
- **D103. Quem cadastra o prazo** é quem já cuida dos fornecedores (`cadastros.gerenciar`, o gerente também); quem só vê os
  cadastros vê o prazo (não é dado pessoal). Quem salva o fornecedor sem mandar o campo deixa o prazo como estava.
- **D104. Na lista dos fornecedores**, a coluna "Prazo de pagamento" começa escondida (o botão Colunas mostra); o cartão do
  celular mostra o prazo quando há.

- **D105. O custo informado como R$ 0,00 (decisão do coordenador na revisão do PR 789, L4):** é bonificação ou brinde: não vira
  conta e não gera o aviso da compra sem valor (o aviso é só da entrada sem NENHUMA linha com custo informado, nem na entrada
  nem numa correção de custo). Com uma linha a zero e outra sem custo, também não avisa.

### Revisão do PR 789 (aprovado; os leves antes de juntar, decisões do coordenador)
- L1 e L5: o aviso da compra sem valor vai também ao gerente da loja (que informa o custo; o botão dele leva às compras do
  estoque), com prioridade normal e o texto "... Peça ao gerente ou ao administrador para informar o custo na entrada. Não lance
  a conta à mão: ela nasce sozinha quando o custo for informado." Sem valor nenhum no texto.
- L2: o aviso "confira o vencimento" se resolve sozinho também quando a conta é paga inteira ou paga pelo sócio.
- L3: o texto do "confira o vencimento" cita a conta e a compra ("Confira o vencimento da conta nº N (compra de <fornecedor> em
  <data>): ...").
- L4: o custo informado como R$ 0,00 não gera o aviso (D105).

### Evidência
- `packages/dominio/testes/financeiro-compras-prazo.teste.ts` (8 testes, num banco só do arquivo, a gestão e o worker nos papéis
  de verdade): o "Vence em" acima de tudo; o prazo de 28 e de 0 dias; sem prazo, 30 dias e o aviso (texto exato, sem "lance",
  normal, os cargos, um por conta); a auditoria; o aviso sai com a conta mudada à mão ou cancelada e não com a correção de custo;
  o cadastro (0 a 180, inteiro, sem o campo fica, vazio tira, quem só vê vê, quem não gerencia não salva); a compra sem valor
  (sem conta, o aviso exato sem "lance", um por entrada; sem fornecedor ou com custo, nada; a central; o custo informado faz a
  conta nascer e o aviso sair; a desfeita resolve, e a desfeita antes nem avisa); dois workers ao mesmo tempo; a virada do dia
  no fuso da loja (23h59 e 0h01 contam o prazo de dias diferentes); o catálogo.
- `packages/banco/testes/migracao-0231.teste.ts` (6 testes): ida e volta com o retrato do banco igual ao de antes; o prazo de 0 a
  180; as chaves; quem grava o quê; nada muda nem se apaga; os resolvidos; a volta recusada com prazo cadastrado, com marca e com
  um prazo gravado ao mesmo tempo.
- Telas: `cadastros.spec.ts` (o prazo recusado fora do limite e salvo) e `ajuda-nos-campos.spec.ts` (9 campos com ajuda na gaveta).

## Adendo do PR 13 (31/12/2026): importar o extrato do banco (OFX e CSV; H7 ajustada pela resposta R2)
### Decisão
- Migração **0232** (reservada pelo coordenador; conferida livre na main, nos PRs abertos e nas branches): `fin_extrato_modelo`
  (o modelo de colunas do CSV), `fin_extrato_importacao` (o arquivo como veio, até 5 MB, com o resumo SHA-256 calculado pelo
  banco, a conta no banco que o OFX diz, o período, o saldo que o banco informa e os contadores) e `fin_extrato_linha` (dia,
  valor em centavos, negativo = saída, descrição, identificador do banco, ordem, tipo do OFX e a chave calculada pelo banco).
  Tudo só por inserção (gatilhos recusam mudar, apagar e truncar). A volta é exata e recusada com qualquer dado.
- **Envio:** o financeiro escolhe a conta (de banco) e envia o arquivo; OFX é reconhecido pelo conteúdo; CSV só com o modelo de
  colunas escolhido. **O mesmo arquivo de novo** devolve a importação que já existe (nada novo, resposta 200). **Um arquivo que se
  sobrepõe** grava só as linhas novas: a chave é o identificador do banco (FITID); sem ele, a D90. O mesmo identificador já
  gravado com outro dia ou valor **não entra** (nada se troca, RC-17): fica listado na importação como divergência (D95).
- **OFX:** leitor próprio, pequeno, sem biblioteca nova (OFX 1.x em SGML e 2.x em XML): só entende as marcas do OFX; a marca
  desconhecida é um campo ignorado; DOCTYPE, ENTITY, CDATA e comentário recusam o arquivo (nada de XML externo nem entidade);
  marca agregada fora de ordem ou não fechada recusa (arquivo cortado); mais de 32 níveis, recusa. Lê o extrato de UMA conta
  corrente (`STMTRS`): conta no banco (BANKID/BRANCHID/ACCTID), lançamentos (DTPOSTED, TRNAMT, FITID, TRNTYPE, NAME, MEMO) e o
  saldo (LEDGERBAL). O de cartão de crédito, o de investimentos, o de duas contas e o de outra moeda são recusados.
- **CSV:** nenhum modelo de banco está escrito no código (pergunta R2: o de cada banco só depois de ver um exemplo de verdade).
  O modelo diz o separador (; , tabulação ou |), a codificação (UTF-8 ou Windows-1252), quantas linhas pular antes do
  cabeçalho, o formato da data (dd/mm/aaaa, aaaa-mm-dd, dd-mm-aaaa; a hora depois da data não conta), o separador dos centavos
  (vírgula ou ponto; aceita "R$", o sinal e o milhar) e o NOME de cada coluna no cabeçalho: data, descrição, valor (uma coluna,
  negativo = saída) OU entrada e saída, e o identificador (opcional). Os testes usam um modelo **fictício**, declarado como tal.
- **Segurança do arquivo:** até 5 MB (o corpo do envio é limitado antes de ler) e 20 mil lançamentos; lido como texto, nunca
  executado nem aberto dentro da gestão (baixar só como anexo, sem o navegador adivinhar o tipo, com `sandbox` na política de
  conteúdo, que chega de verdade ao download pela regra própria do `next.config.ts`, L2 da revisão do PR 787); recusados: PDF,
  imagem, zip/planilha, outra extensão (só .ofx, .qfx, .csv e .txt), a extensão que não bate com o conteúdo, UTF-16, byte zero,
  caractere de controle, byte que o Windows-1252 não define, datas absurdas e valor inválido (com o número da linha). As mensagens
  são para a pessoa e não mostram caminho interno, tabela nem código. O nome do arquivo termina com a extensão do que foi lido
  (como nos anexos, L4 da revisão do PR 727).
- **O banco confere:** a conta é de banco, ativa e da loja; o modelo é da loja e só no CSV; o mesmo arquivo não entra em outra
  conta da loja; a mesma conta no banco não entra em duas contas (D93); as datas (D92); a linha só junto da importação (na mesma
  transação), da conta dela e dentro do período dela; as linhas gravadas são exatamente as "novas" (no fim da transação e a cada
  comando, também com SET CONSTRAINTS ALL IMMEDIATE, a lição do PR 727); a mesma chave não entra duas vezes na conta; só READ
  COMMITTED; **uma importação por vez na loja** (trava no gatilho e no domínio: duas ao mesmo tempo entram uma depois da outra, e a
  segunda vê a primeira).
- **Permissões (H26 do plano, sem ação nova):** ver as importações, as linhas e baixar o arquivo com `financeiro.ver`; importar e
  cadastrar o modelo com `financeiro.gerenciar` (sócios, administrador, financeiro e programador). Caixa, gerente que não é sócio,
  supervisor e os outros não veem nada (decisão 0041), com a recusa na auditoria. Auditoria com os alvos `fin_extrato_importacao`
  e `fin_extrato_modelo` (regra `fin_`). A gestão grava por coluna (sem o número, a hora, o resumo do arquivo nem a chave da
  linha); o worker não lê nem grava (L6 da revisão do PR 787); a loja, o totem e o site não leem (as três listas do
  `ensaio-local.sh`).
- **Não concilia nada:** a conciliação é o PR 14; a tela de importar entra com a da conciliação (PR 15).
- Rotas: `GET/POST /api/financeiro/extratos` (ver; importar), `GET .../linhas` (as que valem, por conta, período ou importação,
  até 500 por vez), `GET .../arquivo` (o original), `POST .../modelos` (cadastrar o modelo de colunas) e `POST .../estornar`
  (desfazer uma importação, revisão do PR 787). Sem tela.

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D90. A chave sem identificador do banco:** conta + dia + valor + descrição + a **ordem entre as linhas iguais daquele dia no
  arquivo** (a 1ª, a 2ª tarifa igual do mesmo dia). Assim, baixar de novo um dia que já estava completo não duplica, e a terceira
  tarifa igual que só apareceu no segundo download entra. Limite: se o banco mudar a descrição da mesma linha entre dois
  downloads, ela entra duas vezes (a conciliação, PR 14, mostra a sobra). Com identificador, vale só ele (o FITID é único por
  conta, pelo padrão OFX).
- **D91. Só conta de banco, ativa:** o cofre não tem extrato; o extrato do cartão de crédito da empresa fica para quando a
  conciliação do cartão existir (hoje a fatura é uma conta a pagar); a conta desativada é reativada antes de importar.
- **D92. Os limites:** 5 MB e 20 mil lançamentos por arquivo (um mês de uma conta movimentada fica bem abaixo; o relatório do
  Mercado Pago, que lista cada venda, é o maior que se espera); dia de 01/01/2020 até amanhã no dia da loja; valor até 2 casas (mais
  casas só se forem zeros) e até R$ 1 bilhão.
- **D93. A conta no banco do OFX** (banco/agência/conta) fica gravada: um extrato de outra conta no banco não entra numa conta que
  já recebeu outro, e a mesma conta no banco não entra em duas contas do financeiro. O mesmo arquivo não entra em duas contas.
  Protege contra escolher a conta errada na hora de enviar.
- **D94. Fórmula de planilha:** descrição e identificador que começam com = + - @ são guardados com um apóstrofo na frente (o
  padrão contra fórmula em planilha), para que o pacote do contador (E31) ou uma planilha aberta depois não rode nada. No valor,
  a fórmula é recusada (não é número).
- **D95. O mesmo identificador:** já gravado com outro dia ou valor, a linha nova não entra e aparece como divergência (até 50
  listadas, o total no contador); repetido DENTRO do arquivo com os mesmos dia e valor, conta uma vez; com dados diferentes, o
  arquivo inteiro é recusado ("baixe de novo do banco"). Se o exemplo real (R2) mostrar um banco que repete o FITID, revemos.
  **Ajustada pela revisão do PR 787 (M3):** repetido no arquivo, só conta uma vez se o dia, o valor E a descrição são iguais;
  com qualquer diferença, o arquivo é recusado com as linhas em conflito.
- **D96. O que não é lançamento:** valor zero e linha do CSV sem data (o "saldo do dia", um rodapé) são ignorados e contados. O
  arquivo sem nenhum lançamento é recusado. Limite: um CSV que traga o saldo numa linha COM data e na coluna do valor seria lido
  como lançamento; o modelo de cada banco, quando o exemplo chegar, diz se precisa de mais uma regra.
- **D97. O sinal e a descrição do OFX:** vale o sinal do TRNAMT como veio (negativo = saída, o padrão), sem olhar o TRNTYPE; a
  descrição é NAME e MEMO juntos ("NAME - MEMO", sem repetir), até 300 letras. Ponto ou vírgula nos centavos (alguns bancos mandam
  vírgula). O dia é a data escrita no DTPOSTED (sem converter fuso). A codificação Windows-1252 só quando o cabeçalho diz (CHARSET
  1252 ou ISO-8859-1); sem dizer, só UTF-8.
- **D98. O modelo de colunas** é da loja, não muda (quem errou cadastra outro, com outro nome) e acha as colunas pelo NOME do
  cabeçalho (sem diferença de maiúscula e de espaço), não pela posição. Cadastra quem tem `financeiro.gerenciar`.
- **D99. Sem tela neste PR:** o plano não tem tela própria para o PR 13; a tela de importar entra na tela da conciliação (PR 15),
  que é onde o extrato é usado.

### Revisão do PR 787 (reprovado no head d60f3a7a; decisões do coordenador)
- **B1 (bloqueante):** coluna a mais ou a menos no CSV gravava o valor errado ou perdia o lançamento sem avisar. Agora recusa o
  arquivo inteiro, com o número da linha: célula preenchida além do cabeçalho (em qualquer linha; células vazias sobrando no fim
  não contam), a linha com data sem a coluna do valor (menos colunas que o cabeçalho) e a linha com data e sem valor (no modelo de
  duas colunas, entrada e saída vazias). Valor zero escrito continua ignorado (D96). Hipótese D110.
- **M1:** OFX e CSV (ou dois modelos de CSV) do mesmo período entravam em dobro (as chaves são diferentes). O banco recusa a
  importação quando a conta já tem uma importação que vale, de outro formato ou de outro modelo, num período que se cruza: "Esta
  conta já tem extrato de dd/mm a dd/mm em OFX. Importe no mesmo formato." (ou `em CSV (modelo "X")`). Hipótese D107.
- **M2:** desfazer uma importação errada: o **estorno** (`fin_extrato_estorno`, uma vez por importação, com motivo, quem e quando,
  `financeiro.gerenciar`, rota `POST /api/financeiro/extratos/estornar`, na matriz). Nada se apaga. Hipótese D106.
- **M3:** o mesmo identificador com o mesmo dia e valor e outra descrição dentro do arquivo recusa o arquivo, listando as linhas
  em conflito (até 10, e quantas mais). A D95 fica ajustada.
- **L1:** a main juntada com cuidado (as três listas do `ensaio-local.sh` com as tabelas do PR 11, do resumo e do extrato);
  `bash -n` e o script rodados.
- **L2:** a política do `next.config.ts` (que vale para tudo) cobria a do download: agora a rota `/api/financeiro/extratos/arquivo`
  tem regra própria, depois da geral, com `default-src 'none'; sandbox; frame-ancestors 'none'`; as outras rotas não mudam.
  Conferido com o `next start`: o cabeçalho chega. Limite conhecido: o anexo e o comprovante das contas a pagar (PR 2 e 4) têm o
  mesmo caso e continuam com a política geral (fica para um PR próprio).
- **L3 (para a tela, PR 15):** o arquivo CSV original é guardado como veio e pode ter fórmula de planilha (`=CMD...`); só as linhas
  gravadas são neutralizadas (D94). A tela tem de avisar, perto do botão de baixar o original, que ele não deve ser aberto numa
  planilha sem cuidado (abrir como texto ou importar sem fórmulas).
- **L4:** no OFX, os campos são lidos só dentro de cada `STMTTRN`, na profundidade certa: o caminho tem de ser OFX >
  BANKMSGSRSV1 > STMTTRNRS > STMTRS > BANKTRANLIST > STMTTRN; uma segunda `BANKTRANLIST`, um lançamento fora da lista, o mesmo
  campo duas vezes no lançamento ou o extrato fora do lugar recusam o arquivo. Uma marca própria do banco que se fecha passa a
  agregar o que veio depois dela (os campos de dentro dela não viram campos do lançamento); o fechamento sem a marca aberta antes
  recusa o arquivo.
- **L5:** a conta no banco do OFX é comparada só pelos números, sem os zeros da frente. Hipótese D108.
- **L6:** o worker não lê nem grava as tabelas do extrato (`REVOKE ALL`); a conciliação (PR 14) decide se ele precisa.
- **L7:** até 20 importações de extrato por dia na loja (as estornadas contam; o mesmo arquivo de novo, que devolve a importação
  que já existe, não conta). Hipótese D109.

### Hipóteses da revisão do PR 787 (decisões do coordenador; aguardam o "ok" do responsável)
- **D106. O estorno da importação e a geração na chave:** o estorno é um registro novo (motivo, quem, quando), uma vez por
  importação. As linhas da importação estornada continuam gravadas (RC-17), mas deixam de valer para tudo: a vista
  `fin_extrato_linha_valida` (que a tela e a conciliação do PR 14 leem) não as mostra, e elas não contam como "já importadas" nem
  como divergência. Para não ocuparem mais o identificador sem depender de outra tabela na chave única, cada linha tem uma
  **geração**: a chave única é (conta, chave, geração), e o banco põe a geração = quantas linhas com a mesma chave a conta já
  tinha. O gatilho (sob a trava da loja, que o estorno também pega) só deixa entrar a chave se todas as de antes são de
  importações estornadas. O mesmo vale para o arquivo (conta, resumo, geração): o mesmo arquivo pode entrar de novo depois de
  estornado. A importação estornada não impede outro formato no mesmo período (D107), nem a conta no banco em outra conta (D93).
  Para o PR 14: estornar uma importação com linha conciliada vai precisar de regra (desfazer a conciliação antes).
  **Reenviar completa (decisão do coordenador na 2ª rodada do PR 787):** o mesmo arquivo (pelo resumo) ou um que se sobrepõe, com
  linhas cuja chave não tem mais nenhuma linha que vale (a importação dela foi estornada), cria uma importação nova só com essas
  linhas, na geração seguinte. "Já importado" só quando TODAS as linhas do arquivo já têm uma linha que vale; o banco recusa, no
  fim da transação, o mesmo arquivo sem nenhuma linha nova. A divergência funciona igual: estornada a importação da linha errada,
  o arquivo certo reenviado faz a certa entrar. O estorno lê de novo os arquivos das outras importações da conta que se cruzam com
  ela e tinham linhas "já importadas" ou divergentes, e avisa as que ficaram incompletas: "As importações X e Y tinham linhas
  desta. Envie de novo esses arquivos para completar."
- **D107. Um formato por período:** numa conta, as importações que valem e se cruzam no período têm o mesmo formato e, no CSV, o
  mesmo modelo. O período é o da importação (do primeiro ao último lançamento do arquivo). Para trocar o formato de um período,
  estorne as importações dele.
- **D108. A conta no banco só pelos números:** BANKID, BRANCHID e ACCTID sem nada que não seja número e sem os zeros da frente
  ("0001/00123-4" = "1/1234"); é assim que fica gravada. Limite aceito pelo coordenador (2ª rodada do PR 787, L3): só pelos
  números, duas contas diferentes podem ficar iguais (12345-6 e 1234-56); o erro é para o lado seguro (a segunda é recusada em
  outra conta do financeiro, nunca entra calada na conta errada).
- **D109. 20 importações por dia na loja:** contadas no dia da loja, pelo banco, sob a trava da importação.
- **D110. CSV deslocado:** linha com mais células que o cabeçalho (contando as vazias; 2ª rodada), célula preenchida além do
  cabeçalho, linha com data com menos colunas que as do modelo e linha com data
  sem valor recusam o arquivo inteiro, com o número da linha. Nunca grava um valor que pode ser de outra coluna.

### 2ª rodada da revisão do PR 787 (reprovado no head cb4dbe05; decisões do coordenador)
- **B1 (resto):** a linha com mais células que o cabeçalho, contando as vazias, recusa o arquivo (ex.: `01/12/2026;PIX MARIA;5;-1000,00;`
  e `;01/12/2026;PIX;-10,00;`). O cabeçalho que termina em ";" continua aceito, e a linha igual a ele também. Entra na D110.
- **M1 (decisão):** reenviar completa as linhas que faltam, na geração seguinte; o estorno avisa as importações que ficaram
  incompletas (D106).
- **L1:** a profundidade das marcas é contada por laço (sem `Math.max(...)` de uma lista): 200 mil marcas dentro de uma não estouram.
- **L2:** quebra de linha dentro de aspas no CSV recusa o arquivo, com a linha onde as aspas abriram.
- **L3:** a conta no banco só pelos números fica como está (D108).
- **L4:** o fechamento de uma marca do banco vai para a última de mesmo nome ainda não fechada, sem valor e sem nada dentro: uma de
  mesmo nome dentro dela, já fechada, não rouba o fechamento, e nenhum campo escapa para o lançamento.

### Pergunta ao responsável (continua a R2)
- Para cada banco (Itaú, Unicred e o relatório do Mercado Pago), **um arquivo de exemplo de verdade**, de um dia, com os valores
  trocados se preferir: só para conferir o OFX e cadastrar o modelo de colunas do CSV. Nenhum arquivo real entra no repositório.

### Evidência
- `packages/dominio/testes/financeiro-extrato-ler.teste.ts` (17 testes, sem banco): OFX 1 e 2 com crédito e débito, centavos por
  texto, Windows-1252 pelo cabeçalho, a ordem das iguais, o mesmo identificador no arquivo; recusas (cartão, duas contas, moeda,
  cortado, fora de ordem, texto solto, conteúdo depois do fim); malicioso (marca estranha, script, DOCTYPE/ENTITY, CDATA, comentário,
  profundidade, fórmula); codificação (UTF-16, controle, byte indefinido, byte zero); datas absurdas e valores inválidos; 20 mil
  lançamentos; o CSV no modelo fictício (milhar, aspas, linhas antes do cabeçalho, sem data, zero, entrada e saída, ponto, hora
  na data, fórmula, colunas que faltam ou se repetem, aspas abertas, UTF-8 que não é).
- `packages/dominio/testes/financeiro-extrato.teste.ts` (19 testes, PostgreSQL real, cada teste numa loja nova, a gestão no papel `erp_app`): permissões cargo
  por cargo com a recusa na auditoria; OFX importado, baixado igual; o mesmo arquivo de novo; o sobreposto com a divergência; sem
  identificador; CSV no modelo fictício; o modelo; 20 mil lançamentos de uma vez (e o mesmo período de novo, nada novo); grande
  demais e malicioso sem gravar nada e sem caminho interno; a conta (cartão,
  desativada, outra loja, o mesmo arquivo e a mesma conta no banco em outra conta); duas importações ao mesmo tempo (o mesmo
  arquivo; dois que se sobrepõem); a auditoria sem os detalhes para quem não vê o financeiro.
- `packages/banco/testes/migracao-0232.teste.ts` (5 testes): ida e volta com o retrato do banco inteiro igual; a chave; as regras
  por SQL direto como `erp_app` e `erp_worker` (também antecipar a conferência depois das linhas certas e pôr mais uma); a volta
  recusada com dados e com uma importação gravada ao mesmo tempo.
- 24 sabotagens (uma por regra, num worktree separado, desfeitas por cópia): todas deixaram algum teste vermelho.
- `apps/gestao/testes/matriz-api.teste.ts`: as cinco rotas, cargo por cargo.

## Adendo do PR 14 (31/12/2026): a conciliação do extrato (H8 e H21 do plano)
### Decisão
- Migração **0239** (conferida livre na main, nos PRs abertos, nas branches e nos worktrees): `fin_conciliacao` (o par: o tipo,
  quantos itens, o valor do extrato, o valor do sistema, a diferença calculada pelo banco, a observação, a origem, quem e quando),
  `fin_conciliacao_linha` (as linhas do extrato do par, **pelo ID da linha**, não pela chave), `fin_conciliacao_item` (os pagamentos
  ou os valores a receber; o valor de cada um e a versão do previsto usada são do banco), `fin_conciliacao_desfeita` (desfazer, com
  motivo) e a vista `fin_conciliacao_vigente`. Tudo só por inserção (gatilhos recusam mudar, apagar e truncar). A volta é exata (as
  regras de antes voltam como estavam) e recusada com qualquer conciliação gravada.
- **Os pares:** `baixa` (a saída da conta e um ou mais pagamentos de contas a pagar que saíram DESTA conta; o valor do sistema é o
  total pago, principal + juros + multa − desconto, com o sinal de saída); `recebivel` (a entrada e um ou mais valores a receber do
  cartão e do vale; o líquido previsto que vale na hora, ou o bruto quando a taxa não está cadastrada); `deposito_cofre` (a entrada
  que é o dinheiro do cofre depositado, D130); `transferencia` (a saída de uma conta e a entrada noutra conta da loja: o repasse do
  Mercado Pago para o banco, D131).
- **A sugestão (H8):** valor exato e dia perto: até 3 dias úteis no pagamento e na transferência, até 2 dias úteis da data
  prevista no cartão (D133). Os grupos (D129): os pagamentos do mesmo dia da conta; os valores a receber da mesma data prevista
  (todos do dia, os da mesma maquininha e forma, e os da mesma bandeira). **Nada concilia sozinho:** a pessoa confirma um par, ou
  "confirmar os exatos" (valor e dia iguais, a única sugestão da linha, e nenhum item disputado por outra sugestão; D137).
- **As divergências (D135):** sem par no sistema (a linha sem conciliação há mais de 5 dias úteis, até hoje no dia da loja); sem
  par no extrato (o pagamento ou o valor a receber sem conciliação com mais de 5 dias úteis antes do último dia de extrato
  importado da conta); valor diferente (a conciliação em vigor com diferença, D134).
- **Desfazer (H21):** um registro novo, com motivo, uma vez por conciliação; a linha e os itens ficam livres para outra (na
  "geração" seguinte, como a chave da 0232). Nada se apaga.
- **O banco confere:** a linha é uma que vale (`fin_extrato_linha_valida`) e da loja; o cabeçalho, as linhas e os itens entram na
  mesma transação; a linha `par` só na transferência, de outra conta; o pagamento é da loja, não estornado, e saiu da conta da
  linha; o valor a receber é da loja; os valores e a quantidade de itens batem (no fim da transação, e a cada comando para os itens,
  também com SET CONSTRAINTS ALL IMMEDIATE); a diferença só no pagamento e no valor a receber, com observação, e nunca no "exatos";
  **uma linha, um pagamento ou um valor a receber em uma só conciliação em vigor**; só READ COMMITTED.
- **A trava:** conciliar, desfazer, importar e estornar uma importação pegam a MESMA trava `pg_advisory_xact_lock(hashtext('fin_extrato:'
  || unidade))` (no domínio e nos gatilhos) e entram um depois do outro; o segundo vê o primeiro. **Estornar a importação com linha
  conciliada em vigor é recusado** ("desfaça as conciliações antes"), dentro da mesma trava. **Estornar o pagamento conciliado também
  é recusado** (D136), com a conta a pagar travada (a conciliação do pagamento trava a conta a pagar para ler, o estorno para mudar).
- **Permissões (H26 do plano, sem ação nova):** ver com `financeiro.ver`; conciliar, confirmar os exatos e desfazer com
  `financeiro.gerenciar` (sócios, administrador, financeiro e programador). Caixa, gerente que não é sócio, supervisor e os outros não
  veem nada (decisão 0041), com a recusa na auditoria. Auditoria com o alvo `fin_conciliacao` (regra `fin_`). A gestão grava por
  coluna (sem o número, a hora, a diferença, o valor do item, a versão do previsto nem a geração); **nada roda no worker**, que não lê
  nem grava a conciliação; a loja, o totem e o site não leem (as três listas do `ensaio-local.sh`).
- Rotas: `GET /api/financeiro/conciliacao` (a visão de uma conta num período), `POST /api/financeiro/conciliacao` (conciliar um par;
  201, ou 200 no clique repetido), `POST .../exatos` (confirmar os exatos) e `POST .../desfazer`. **Sem tela** (a tela é o PR 15).
- **Leves do PR 787** (em `incompletasDepoisDoEstorno`): L1, a importação com divergência entra no aviso mesmo sem o período cruzar
  (a linha divergente tem outro dia); L2, o arquivo de cada candidata vem à parte, uma de cada vez (nunca todos juntos na memória);
  L3, a que não dá para ler de novo não pula em silêncio: vem em `naoConferidas` e no aviso ("confira se ela ficou incompleta").

### Hipóteses deste PR (escolhas pela recomendação, autorizadas pelo coordenador; aguardam o "ok" do responsável)
- **D129. N para 1:** uma linha do extrato com vários itens do mesmo tipo (o repasse que junta as vendas de um dia; um débito que
  pagou várias contas), até 500. Nunca o contrário (um item em várias linhas): o pagamento em partes já são pagamentos separados
  (PR 4). Pagamento e valor a receber misturados na mesma linha, não.
- **D130. O depósito do cofre:** o sistema ainda não registra o depósito antes do extrato (a H10 fala de uma transferência lançada
  pelo financeiro, que ainda não existe). Aqui a própria conciliação é o registro: a linha de entrada é marcada como o dinheiro do
  cofre (o fluxo de caixa, PR 17, lê). Por isso não há sugestão automática (não há valor do sistema para comparar) e nunca entra no
  "confirmar os exatos". Só entrada; o saque do banco para o cofre fica de fora. Quando o depósito for lançado antes (PR próprio),
  ele vira um item e ganha a sugestão.
- **D131. O repasse do Mercado Pago e as transferências entre contas:** um par de duas linhas de extrato (a saída numa conta e a
  entrada noutra da loja), com o mesmo valor e o sinal trocado, até 3 dias úteis; as duas linhas ficam ocupadas. Precisa do extrato
  das duas contas importado. As vendas no cartão que caem na conta do Mercado Pago são valores a receber (o par `recebivel`), não
  transferência.
- **D132. O valor a receber não tem conta de destino** (a taxa diz só a empresa, PR 11): concilia com a linha de qualquer conta de
  banco da loja; o "sem par no extrato" dele aparece na visão de cada conta que tem extrato importado depois da data prevista.
- **D133. Dia útil** é de segunda a sexta, sem feriado (não inventamos calendário, como a D77); a folga cobre o feriado. "Exata" é
  valor e dia iguais; um dia útil de distância já não é exata (a pessoa confirma o par sozinho).
- **D134. Valor diferente:** só no pagamento e no valor a receber, sempre com observação (3 a 300 letras), e fica na divergência
  "valor diferente" enquanto a conciliação valer. Na transferência e no depósito do cofre, nunca. Sem taxa cadastrada, o valor do
  sistema é o bruto (a diferença aparece e pede observação).
- **D135. Quando vira divergência:** a linha, depois de 5 dias úteis até hoje (no dia da loja); o pagamento e o valor a receber,
  depois de 5 dias úteis antes do último dia de extrato que vale da conta (sem extrato importado, nada do sistema é divergência
  ainda: não dá para saber).
- **D136. O pagamento conciliado não se estorna** (desfaça a conciliação antes), como a importação; o estornado não se concilia.
- **D137. "Confirmar os exatos"** recebe os pares que a tela mostrou (até 200) e confere cada um de novo sob a trava: o que outra
  pessoa conciliou, o que a importação estornou e o que não é mais exato é pulado, com o motivo; o mesmo par já conciliado volta
  em `jaConciliadas`; o resto entra junto, com a origem "exatos".
- **D138. O clique repetido:** o mesmo par (a mesma linha, o mesmo tipo, os mesmos itens) já conciliado devolve a conciliação que
  existe (200, `repetida`); outro par na mesma linha é recusado (409).
- **D139. A leitura:** uma conta de banco por vez, um período de até 93 dias (sem período: os últimos 30 dias, no dia da loja), até
  5.000 linhas e 20.000 itens (passando disso, `cortada`: escolha um período menor). A sugestão procura o par até 7 dias corridos
  antes e depois do período.
- **D140. Quem desfaz:** quem tem `financeiro.gerenciar`, não só quem conciliou (o pedido do coordenador; diferente do estorno do
  pagamento, D23). Se o responsável quiser como a D23, é uma linha a mais no domínio.

### Revisão do PR 802 (reprovado no head 943233ce; decisões do coordenador)
- **B1 (bloqueante), o sinal:** a linha do extrato e o valor do sistema têm o **mesmo sinal** (no domínio e no banco, a regra
  `fin_conciliacao_mesmo_sinal`): o pagamento com uma entrada, ou o valor a receber com uma saída, eram aceitos com a diferença
  explicada. A devolução do cartão (valor a receber negativo) casa com a saída. Hipótese D141.
- **B2 (bloqueante), o limite da sugestão:** até 5 sugestões por linha (as melhores) e 2.000 ao todo, com o aviso "Há mais
  sugestões do que as mostradas: filtre o período ou a conta."; o "confirmável" conta todas, também as cortadas. A procura é por
  valor e por dia (nunca todas contra todas). Medido: um mês com 110 vendas por dia e uma linha por venda, com só 5 preços (o pior
  caso: 3.410 linhas x 3.410 valores a receber, 491.260 pares possíveis) leva de 0,6 a 0,9 s na função; com valores todos diferentes,
  18 ms. Hipótese D142.
- **D130 (ajustada pela D143):** o depósito do cofre pede **observação** (no domínio e no banco, `fin_conciliacao_deposito_explica`); a leitura
  traz a lista e o total dos depósitos do cofre do período, em todas as contas de banco da loja. O coordenador pergunta ao
  responsável se o depósito deve ser lançado antes (então ele vira item e ganha a sugestão). Hipótese D143.
- **L1, o buraco no extrato:** "sem par no extrato" só vale num dia coberto pela união dos períodos das importações que valem da
  conta, e com mais de 5 dias úteis cobertos depois dele, sem buraco. Hipótese D144.
- **Par novo, o aporte do sócio** (`aporte_socio`): a entrada do extrato e o aporte (0220) que entrou NAQUELA conta. Mesmo sinal,
  mesma trava, um por conciliação em vigor, sem diferença. Hipótese D145.
- **L2:** "confirmar os exatos" confere de novo se apareceu outro candidato igual (o mesmo valor e o mesmo dia); se apareceu, o par
  não entra e volta em `ambiguas`. Hipótese D146.
- **L3 (para a tela, PR 15):** quando a taxa do cartão muda depois da conciliação (o previsto ganha versão nova), a tela sugere
  desfazer e refazer a conciliação do valor a receber (a conciliação guarda a versão do previsto que usou).

### Hipóteses da revisão do PR 802 (decisões do coordenador; aguardam o "ok" do responsável)
- **D141. O mesmo sinal:** a saída da conta só casa com o que saiu (o pagamento, a devolução do cartão, a transferência que saiu); a
  entrada, com o que entrou (o valor a receber, o aporte, o depósito, a transferência que entrou). Vale também para a soma dos itens
  (o repasse com vendas e devoluções tem de dar o mesmo sinal da linha).
- **D142. O limite da sugestão:** 5 por linha, na ordem: exata, a mais perto, o menor grupo; 2.000 ao todo, ficando primeiro as
  confirmáveis, depois as exatas, depois as mais perto. Passou de um ou de outro: o aviso.
- **D143. O depósito do cofre** pede observação (3 a 300 letras, como as outras): de onde veio o dinheiro. A lista dos depósitos do
  período é da loja inteira (o cofre é um só), com a conta de cada um.
- **D144. Os dias cobertos:** os períodos das importações que valem se juntam quando se cruzam ou se tocam (o dia seguinte). O
  item fica em "sem par no extrato" só se o dia dele está num trecho coberto e o trecho continua por mais de 5 dias úteis depois.
- **D145. O aporte do sócio:** só os sócios e o programador (`financeiro.socios`, R6) veem os aportes na leitura, as sugestões de
  aporte e os itens da conciliação de aporte (para o financeiro e o administrador, a conciliação aparece com o tipo e a linha, sem os
  itens: `oculto`), e conciliam ou desfazem; o banco confere o cargo (como o movimento dos sócios, 0220). Só o aporte que entrou numa
  conta do financeiro (o que pagou uma conta a pagar direto não passou pelo banco); a retirada e o pró-labore ficam de fora por ora.
  Sem diferença. O estorno do aporte conciliado é recusado (desfaça antes), sob a mesma trava do extrato da loja. A auditoria usa a
  ação `financeiro.socios` (só quem vê o movimento dos sócios vê os detalhes).
- **D146. O ambíguo no "confirmar os exatos":** outra linha sem par da mesma conta com o mesmo dia e valor, ou outro item livre do
  mesmo tipo com o mesmo dia e valor (o pagamento desta conta, o valor a receber com essa data prevista, o aporte desta conta, a outra
  ponta noutra conta). O par volta com o motivo "Apareceu outro par igual"; a pessoa confirma um a um.

### 2ª rodada da revisão do PR 802 (reprovado no head 11062dc1; decisões do coordenador)
- **B3 (bloqueante), o aporte vazava:** para quem não tem `financeiro.socios`, a conciliação do aporte voltava com o tipo, a
  observação, quem conciliou e o motivo e quem desfez. Agora volta com o tipo neutro **"restrita"** ("Conciliada; só os sócios
  veem."), sem a observação, os itens, o autor, o motivo nem quem desfez; o valor e a descrição da linha do extrato continuam.
  Hipótese D147.
- **B4 (bloqueante), o buraco escondia divergência:** os trechos de extrato importado a até 5 dias úteis um do outro contam como
  um só (a virada do mês com fim de semana); num buraco maior, ou no fim de um trecho sem continuação, ou sem nenhum extrato, o item
  sem par não some: vai para **"sem extrato para conferir"**, com a janela de dias sem extrato (`de`, `ate`; nulo = sem limite) e o
  aviso "Há itens sem extrato importado para conferir: importe o extrato dos dias indicados.". Hipótese D148 (ajusta a D144).
- **L4:** o financeiro que estorna uma importação com aporte conciliado lê "um sócio precisa desfazer a conciliação antes de
  estornar", sem dizer o que é.
- **L5:** o "confirmar os exatos" reconfere os candidatos de **todos** os tipos (D146 ajustada). Para quem não vê o movimento dos
  sócios, quando o único outro candidato é um aporte, o motivo é só "Par ambíguo: peça a um sócio para conferir.".
- A falha do teste de tela da loja (`loja-acompanhar`) foi para outro construtor (é da loja).

### Hipóteses da 2ª rodada (decisões do coordenador; aguardam o "ok" do responsável)
- **D147. A conciliação restrita:** o tipo `restrita`, o aviso, a linha do extrato (dia, valor, descrição e conta), a hora e se
  foi desfeita (com a hora); nada do aporte, nem quem conciliou ou desfez, nem a observação ou o motivo.
- **D148. A cobertura do extrato:** dois trechos se juntam quando a distância entre o fim de um e o começo do outro é de até 5
  dias úteis (contados como na D133). O item é divergência quando o dia dele está num trecho e o trecho continua por mais de 5
  dias úteis depois; senão, fica em "sem extrato para conferir", na janela onde a linha dele cairia (o buraco em que o dia está, ou
  o que vem depois do fim do trecho), agrupado por janela.

### Limites conhecidos
- **A auditoria mostra ao administrador quem conciliou o aporte do sócio** (L8 da 3ª rodada da revisão do PR 802): é a regra geral da
  auditoria (quem fez, o quê e quando ficam à vista de quem vê a auditoria); os detalhes (o aporte, os valores, a observação, o
  motivo) ficam escondidos pela ação `financeiro.socios`. A tela da conciliação não mostra o autor da conciliação restrita (D147).
- O **saldo do extrato x o saldo calculado** (o PR 15 fala nele) não está neste PR: o saldo calculado depende de todos os movimentos
  da conta, que é o fluxo de caixa (PR 17).
- A sugestão por grupo junta os itens do mesmo dia (ou da mesma maquininha, forma e bandeira); um repasse que junte dias diferentes
  não aparece como sugestão (a pessoa escolhe os itens e confirma).

### Evidência
- `packages/dominio/testes/financeiro-conciliacao.teste.ts` (30 testes; 6 da 2ª rodada: a restrita procurada no texto inteiro como
  financeiro e como administrador, a virada do mês, a conta de poucos lançamentos, os trechos sem banco, o L4 e o L5; 8 da revisão do PR 802: o sinal e a devolução, os limites da
  sugestão com a medida de 110 vendas por dia, o aviso no servidor, o depósito com observação e a lista, o aporte do sócio e a corrida
  dele com o estorno, o buraco no extrato, o ambíguo no "confirmar os exatos"; PostgreSQL real, banco só do arquivo, a gestão e o worker nos
  papéis de verdade, as pessoas pelo login): os dias úteis e a sugestão (a ambígua não é confirmável); permissões cargo por cargo com
  a recusa na auditoria; o pagamento (exato, o clique repetido, uma conciliação por linha e por pagamento, o de outra conta, N para 1,
  valor diferente só com observação); o estorno do pagamento conciliado; os valores a receber (um a um, o repasse do dia, a folga de 2
  dias úteis, o sem taxa); o depósito do cofre e a transferência; confirmar os exatos; desfazer e a geração; o estorno da importação
  conciliada; as divergências; a virada do dia no fuso da loja (UTC+14 e UTC−12); e as corridas (duas pessoas na mesma linha, a
  conciliação e o estorno da importação nos dois sentidos, desfazer e conciliar, a conciliação e o estorno do pagamento).
- `packages/banco/testes/migracao-0239.teste.ts` (7 testes; o da revisão do PR 802 por SQL direto: o sinal, a observação do depósito e
  o aporte, e as corridas do aporte com o estorno dele): ida e volta com o retrato do banco inteiro igual (e, por fora, nada da
  0239 sobrando e a regra do estorno da importação igual ao texto da 0232: o "antes" pode vir do molde desfeito pela mesma volta, e
  a sabotagem da volta ficou verde sem isto); dados gravados antes da ida; as regras por SQL direto como `erp_app` e `erp_worker`; as corridas por SQL direto; a volta recusada com dados e com uma
  conciliação gravada ao mesmo tempo.
- `packages/dominio/testes/financeiro-extrato.teste.ts`: as leves L1 e L3 do PR 787.
- `apps/gestao/testes/matriz-api.teste.ts`: as quatro rotas, cargo por cargo.
- Revisão do PR 802: 62 sabotagens no head 6c6add4f (as 38 de antes, refeitas sobre o código novo, e 24 das regras novas: o sinal no
  banco e no domínio, a observação do depósito, o aporte em cada gatilho, na trava e no domínio, os limites e o aviso da sugestão, o
  ambíguo do "confirmar os exatos", os itens ocultos, a ação da auditoria, a lista dos depósitos), num worktree separado, com outro
  banco, desfeitas por cópia: todas vermelhas; o mesmo worktree sem sabotagem, verde (83/83).
- CI do head 6c6add4f: o `auditoria-sem-financeiro.teste.ts` ficou vermelho por acaso: o registro da auditoria tinha o número 731 e o
  teste procurava "731" (o valor escondido, R$ 7,31) no registro inteiro, número e hora incluídos. Corrigido no teste: a procura é
  no registro sem os números da própria linha (o mesmo nos dois outros casos do arquivo, 1987 e 777).
- 38 sabotagens (uma por regra: os gatilhos, a trava, os valores, a volta, as permissões por coluna e do worker, o domínio, a
  sugestão, os dias úteis, as divergências e as leves L1 e L3), num worktree separado, com outro banco, desfeitas por cópia: todas
  deixaram algum teste vermelho (a da volta, só depois do reforço acima).

## Adendo do PR 15 (31/12/2026): a tela da conciliação (sem migração, sem regra nova no servidor)
### Decisão
- Tela **Conciliação do extrato** em `/financeiro/conciliacao` (inventário da decisão 0042, nº 80: painel com gavetas), no menu
  agrupado (grupo Vendas e caixa, depois de Valores a receber) e no aplicativo Financeiro, com o curto "Conciliação" e o ícone do
  escudo. Vê com `financeiro.ver`; concilia, confirma os exatos, desfaz, importa, cadastra o modelo e estorna com
  `financeiro.gerenciar` (o servidor diz em `podeConciliar` e `podeImportar`; a tela só esconde). Caixa, gerente que não é sócio e
  supervisor não veem o item nem a tela (decisão 0041). Uma conta de banco por vez, com os períodos "Últimos 30 dias" (o padrão),
  "Este mês", "Mês passado" e "Últimos 90 dias" (o servidor aceita até 93, D139).
- **Os números** (linhas sem par, exatos para confirmar, divergências, conciliadas) levam à aba. **Aba Conciliar:** as duas colunas,
  o extrato (as linhas que valem) e o sistema (os pagamentos, os valores a receber, os aportes só para quem tem `financeiro.socios`,
  as outras pontas das transferências e os depósitos do cofre do período, com o total, `depositosDoCofre`), e o **saldo que o
  banco informou** no arquivo (a comparação com o saldo calculado entra com o fluxo de caixa, PR 17; a tela diz isso). A linha abre
  a gaveta: as sugestões (até 5), "Escolher à mão" (N para 1), a soma e a diferença, a observação obrigatória quando o valor é
  diferente ou é o depósito do cofre (D134, D143) e "Conciliar". Conciliada: o par, o aviso da taxa que mudou depois (L3 da revisão
  do PR 802) e "Desfazer" com motivo. **"Confirmar os exatos (N)"** é o botão forte da tela: a gaveta mostra os pares antes, e o
  resultado diz os conciliados, os que já estavam e os que ficaram de fora (`ambiguas` e `puladas`, com "Abrir a linha").
- **Aba Divergências:** sem par no sistema, sem par no extrato, valor diferente (com a observação e o "Desfazer") e **sem extrato
  para conferir**, por janela, com o `avisoDeExtrato`; a janela que começa depois de hoje diz "Aguardando o próximo extrato" e não
  "importe" (L7 da revisão do PR 802). **Aba Conciliadas:** as do período, as desfeitas também, com "Desfazer" à mão (D136).
- **Conciliação restrita** (o aporte do sócio, para quem não é sócio; D147): só "Conciliada; só os sócios veem.", sem o aporte, sem
  quem conciliou e sem "Desfazer".
- **Aba Extratos importados** (D99): importar o OFX ou o CSV (com o modelo), cadastrar o modelo de colunas do CSV, e a gaveta da
  importação com o resumo, as divergências, "Baixar o original" com o aviso do L3 da revisão do PR 787 ao lado ("O CSV original pode
  ter fórmulas: abra com cuidado numa planilha") e "Estornar esta importação" com motivo. Com linha conciliada, o servidor recusa e a
  tela mostra a mensagem dele; depois do estorno, o aviso das importações que ficaram incompletas (`aviso`).
- **Proteção do envio:** a das outras telas do financeiro (`pendencias-das-contas.ts`): a pendência fica salva antes de enviar, por
  operador e por alvo (a linha, a conciliação a desfazer, os exatos da conta, o envio do extrato da conta, o modelo, a importação a
  estornar); "Descartar este envio" com confirmação; a resposta que chega depois de a gaveta fechar só relê a tela; os campos ficam
  travados durante o envio (o duplo toque não envia duas vezes).
- Sem migração e sem regra nova no servidor. Só uma entrada nova no `package.json` do domínio (`@erp/dominio/conciliacao`, o arquivo
  comum do PR 14, sem banco), para a tela usar os tipos e os textos do servidor.

### Escolhas da tela (reversíveis; aguardam o "ok" do coordenador e do responsável)
- **D164. O 409 apaga a pendência nesta tela.** As rotas do extrato e da conciliação não levam chave de repetição nem código no 409
  (o PR 14 e o PR 13 não pediram). O mesmo par ou o mesmo arquivo de novo voltam 200 sem gravar outra vez; desfazer, estornar e
  cadastrar o modelo repetidos voltam 409 ("já foi desfeita", "já foi estornada", "já existe um modelo com este nome"), isto é, o
  anterior entrou; os outros 409 daqui ("a linha já tem outro par", "a importação tem linha conciliada") são recusas que não mudam
  com outro envio. Em todos, não há o que reenviar: a pendência sai. A falta de resposta, o 401 e o 5xx continuam guardando, e a
  recusa clara (4xx) com mais de um envio também (a regra comum). Se o coordenador preferir o código no 409, é um PR do servidor.
- **D165. O envio do extrato guarda a conta, o modelo e o nome do arquivo, nunca o arquivo** (até 5 MB não cabe na aba). Para
  conferir, a pessoa envia o mesmo arquivo de novo: o servidor devolve a importação que já existe ("nada novo entrou").
- **D166. A leitura confirma o envio:** a pendência do par sai quando a tela lida de novo mostra aquele par em vigor; a do desfazer,
  quando mostra a conciliação desfeita; a do estorno, quando mostra a importação estornada.
- **D167. "Aguardando o próximo extrato"** só quando a janela começa depois de hoje (no dia da loja), como pedido no L7; o aviso geral
  "importe o extrato" só aparece se alguma janela precisa de importação, e o botão "Importar extrato" do bloco também.
- **D168. A taxa que mudou depois (L3):** o aviso aparece quando algum valor a receber da conciliação tem o previsto em versão nova e
  o valor previsto de agora é diferente do que a conciliação usou. A tela não desfaz nada sozinha. Limite: só para o valor a receber
  que a leitura traz (data prevista no período, com a folga de 7 dias).
- **D169. Escolher à mão:** os itens livres do mesmo sinal da linha (D141), os 60 de valor mais perto (depois o dia mais perto). Na
  transferência, só as outras pontas que a leitura traz.
- **D170. O saldo** é o da importação em vigor da conta com o saldo do dia mais recente, como veio no arquivo.

### Revisão do PR 818 (aprovado com leves; decisões do coordenador)
- **L1, o aviso da taxa:** "desfaça e concilie de novo" só quando o valor previsto de agora bate com o extrato; nos outros casos, "O
  valor previsto mudou depois da conciliação; confira a taxa cadastrada." (D168 ajustada).
- **L2:** para quem não é sócio, a ajuda do tipo de uma entrada não fala do aporte: "Se não reconhecer esta entrada, peça a um sócio
  para conferir."
- **L3 (num PR à parte, no arquivo comum das pendências):** ao entrar, apagam-se as pendências de outro operador na aba.
- **L4:** o aviso do "confirmar os exatos" que pode ter entrado sai quando a leitura não mostra mais nenhum par daquele lote livre e
  exato (os que entraram ficam em vigor; os que o servidor pulou deixam de ser confirmáveis).
- **L5:** os itens que só aguardam o próximo extrato ficam fora do número de Divergências (o do topo e o da aba); continuam
  listados no bloco "Sem extrato para conferir".
- **L6:** quando a tela foi lida depois do envio e o par não está em vigor, o aviso diz que o envio não entrou ("toque em Conciliar
  para enviar de novo"), e não mais "confere sem gravar de novo".

### Limites conhecidos
- **A transferência à mão** só oferece a outra ponta que a leitura do PR 14 manda (`outrasLinhas` traz só as linhas que alguma
  sugestão usa: o mesmo valor trocado, até 3 dias úteis). Uma transferência com a outra ponta mais longe que isso não dá para
  conciliar pela tela até a leitura mandar as outras linhas sem par (um ajuste pequeno no servidor, para outro PR).
- O modelo de colunas de cada banco continua dependendo do arquivo de exemplo de verdade (pergunta R2).

### Evidência
- `apps/gestao/testes-tela/conciliacao.spec.ts` (Playwright, dados fictícios de `conciliacao-dados.ts` pelo caminho de verdade):
  as duas colunas e o saldo; a restrita para o financeiro e o aporte para o sócio; confirmar os exatos com o par que ficou ambíguo
  depois da leitura (um pagamento igual gravado no meio); a sugestão N para 1; à mão com valor diferente (a observação obrigatória),
  a divergência "valor diferente" e desfazer com motivo; o depósito do cofre com observação, o duplo toque (um envio só) e o total; a
  resposta perdida (o aviso fica sem leitura; tocar de novo volta "já estava conciliado"); as divergências, com o "importe" e o
  "aguardando"; importar o OFX com a resposta perdida, o mesmo arquivo de novo sem duplicar e o "Descartar"; o original com o aviso e
  o download como anexo; o estorno recusado com linha conciliada e o estorno com o aviso das incompletas; o modelo do CSV e o CSV
  recusado no período do OFX; caixa e gerente sem o item, sem a tela e com a API recusando; a leitura que falha; o celular.
- `apps/gestao/testes/conciliacao-tela.teste.ts` (sem banco): a janela "aguardando", a taxa que mudou depois, o par em vigor, o corpo
  do envio e a resposta que apaga ou guarda a pendência.
- `ajuda-nos-campos.spec.ts`: os campos da conta, do importar, do modelo, do conciliar à mão, do desfazer e do estorno.

## Adendo do PR 18 (31/12/2026): o Resultado do mês (H2, H14, H15 e H19 do plano)
### Decisão
- **Só leitura, sem migração** (nenhuma tabela, vista ou índice novo; a 0236 não foi usada). Um resultado **gerencial**: não é
  demonstração contábil nem fiscal (o contador continua com o pacote da E31; as perguntas C2, C3 e C4 seguem abertas e só mudam
  onde uma linha aparece, não a conta).
- **Cada número sai de registros de origem** (`financeiro-resultado.ts`): cada registro tem a linha, o dia, o valor em centavos
  com sinal (entra +, sai −) e a parte de cada frente, que soma exatamente o valor. A linha é a soma dos registros dela; a
  origem é a lista deles. A mesma função monta os dois, então **todo número abre a origem** e a soma da lista é o número (a tela
  confere e, se mudou, avisa e atualiza).
- **As fontes, todas já gravadas:** as vendas e devoluções dos fechamentos de caixa **já lançados** no Faturamento e dos dias sem
  caixa lançados (E21, PR 10); as taxas do previsto de cada venda no cartão (PR 11); o custo gravado na baixa por ficha técnica
  e as perdas do estoque (E09, E11); as contas a pagar, os pagamentos e os estornos (PRs 2 a 6); o rateio da despesa fixa da
  versão que gerou a conta (PR 7); a conta da prestação do motoboy (PR 8); o pró-labore e o aporte que pagou uma conta (PR 9);
  a sorveteria (E21).
- **Seções:** Receitas (vendas menos devoluções; no caixa, também o recebido da conta dos funcionários e das faturas das
  empresas; a sobra ou falta dos caixas) · Custo das vendas (na competência, o custo da baixa e as perdas; nos dois, as contas do
  grupo Custo das vendas) · Despesas da operação (as taxas do cartão e as contas pelo plano de contas, por grupo e categoria) =
  **Resultado da operação** · abaixo dele, o **pró-labore** e os **investimentos** = **Resultado do mês**. Aportes e retiradas
  ficam fora (H19). A **sorveteria** vem à parte, fora de todos os números (decisão 0046). As compras do estoque do mês aparecem
  só como informação, fora da soma (D114).
- **Permissões:** `financeiro.ver` para o resultado e a origem (os sócios, o administrador, o financeiro e o programador); o
  gerente que não é sócio, o caixa, o supervisor, o atendente, a cozinha, o motoboy e o contador são recusados, com a recusa na
  auditoria (decisão 0041), antes de qualquer leitura (o pedido inválido também é 403). As linhas abaixo da operação (o
  pró-labore, com o nome de cada sócio, e os investimentos) e o resultado do mês só para quem tem `financeiro.socios` (R6, D119);
  para os outros a resposta para no resultado da operação, e a origem dessas linhas é recusada (403 na auditoria). Sem ação nova (H26). Rotas: `GET /api/financeiro/resultado` e `GET /api/financeiro/resultado/origem` (no
  `matriz-api.teste.ts`).
- **Tela** `/financeiro/resultado` (modelo Painel, decisão 0042, inventário 79; no menu agrupado e no aplicativo Financeiro):
  competência ou caixa, o mês anterior e o seguinte (até o de hoje), os números do mês, as pendências, a tabela por frente
  (cozinha, cafeteria, delivery, comum e total) com o total de cada seção, o resultado da operação e (só para os sócios) o do mês; cada valor abre a
  gaveta da origem (a linha inteira ou só a parte de uma frente).

### Hipóteses deste PR (escolhas pela recomendação; aguardam o "ok" do coordenador e do responsável)
Os números até a D110 já estão usados (na main e no PR 13, importar o extrato, PR 787, aberto ao mesmo tempo): este adendo
segue da D111.
- **D111. O que entra em cada regime (H2).** **Competência:** a venda no dia em que o Pago foi gravado (D70) e a devolução no dia
  dela; a taxa do cartão no dia da venda (na devolução, a taxa volta no dia da devolução); o custo no dia da baixa; a conta a
  pagar no mês de competência da versão que vale (sem as canceladas); juros, multa e desconto no dia do pagamento; o pró-labore
  no dia dele. **Caixa:** o dinheiro e o Pix no dia; o cartão e o vale no dia em que caem (o previsto que vale, PR 11), com a
  taxa no mesmo dia (a devolução cai junto, D79); a conta do funcionário quando ele paga (no dia, ou quando o cartão cai); a
  fatura da empresa no dia do recebimento; a conta a pagar no dia do pagamento registrado; a conta paga pelo sócio no dia do
  aporte (D118); o pró-labore no dia. A baixa do estoque e as perdas não entram no caixa (não é dinheiro saindo): no caixa
  conta o pagamento das compras.
- **D112. O arredondamento entre as frentes (o maior resto):** cada frente recebe a parte inteira, para baixo, de |valor| × peso
  ÷ soma dos pesos; os centavos que sobram (sempre menos que o número de frentes com peso) vão, um a um, para as de maior resto;
  empate no resto, na ordem cozinha, cafeteria, delivery, comum; valor negativo é o espelho do positivo (a devolução desfaz
  exatamente a venda). Conta em inteiros grandes (sem perder precisão). O rateio da despesa fixa usa os centésimos de ponto
  como peso (somam 10000); a venda usa o valor dos itens. A soma das frentes é sempre o total, sem sobrar nem faltar centavo.
- **D113. A frente da venda (H14; ajustada pela revisão do PR 798, B1 e L2):** o pedido do canal delivery vai inteiro para o
  delivery; o da loja (mesa, balcão, retirada, totem), pelo valor dos itens de cada área, como a conta do caixa: os itens enviados,
  com o preço gravado no envio, vezes a quantidade que **não foi cancelada** (`pedido_item_cancelamento`). O pedido todo cancelado
  usa todos os itens, e a devolução dele desfaz exatamente a venda, com os mesmos pesos, em qualquer mês e regime. A área do item é
  a do tipo de produção do **ticket** em que ele foi para a produção (o tipo da época da venda, mesmo que o produto mude de tipo
  depois). O item sem ticket (a bebida da geladeira) ou com tickets de áreas diferentes (o combo) segue o resto do pedido; o pedido
  sem nenhum item com área vai para a cozinha. A taxa do cartão e o custo da baixa do pedido vão na mesma proporção da venda dele
  (H14: "descontos e taxas repartidos pelo valor dos itens").
- **D114. As compras recebidas no estoque (PR 6) ficam fora da competência, qualquer que seja a categoria da conta** (decisão do
  coordenador na 2ª revisão do PR 798, que desfez a exceção da 1ª): o que entrou no estoque só entra no resultado **pela saída
  dele**, a baixa por ficha técnica ou a perda (H15); somar a conta também seria contar duas vezes (o detergente lançado como perda
  dava -R$ 60,00 em vez de -R$ 30,00). A tela mostra o total delas à parte ("fora da soma"), com o aviso de que o item fora de ficha
  técnica só entra no resultado por competência quando é lançado como perda no estoque. No caixa entra o pagamento delas, na categoria. As outras contas do
  grupo Custo das vendas (lançadas à mão, sem entrada no estoque) entram nos dois.
- **D115. As perdas do estoque** em linha própria (H15), no dia da perda, sem as desfeitas; a frente é a área do estoque quando
  o movimento é todo da cozinha ou da cafeteria; senão, comum. O consumo sem pedido não existe hoje (só o pedido baixa por
  ficha); se um dia existir, entra no PR que o criar.
- **D116. A conta da prestação do motoboy (PR 8) vai inteira para o delivery** (é custo da entrega). As outras contas sem rateio,
  "comum" (D46).
- **D117. Juros, multa e desconto do pagamento** entram no dia do pagamento nos dois regimes, nas categorias fixas Juros, Multas e
  Descontos obtidos (H20; o desconto soma), na frente da conta (o rateio da despesa fixa, o delivery do motoboy ou comum).
- **D118. A conta paga com o dinheiro do sócio** (o aporte em vigor que pagou a conta, R9, D58): no caixa, sai no dia do aporte, na
  categoria da conta; o aporte em si fica fora (H19). Quem não tem `financeiro.socios` lê "paga com o dinheiro de um sócio", sem o
  nome. Quando o PR 6b gravar o pagamento "pelo sócio" na própria conta, o resultado passa a ler dali (para não contar duas vezes).
  **Feito no PR 6b (D154):** o resultado lê só o pagamento pelo sócio (a baixa), no dia do aporte; o aporte deixou de ser lido.
- **D119. As linhas dos sócios (corrigida pela revisão do PR 798, B2; R6 "Somente sócios" e decisão 0011):** o pró-labore fica
  comum, em linha própria abaixo do resultado da operação (H19), com os investimentos. **Só quem tem `financeiro.socios`** (os
  sócios e o programador) recebe essas linhas, o total delas, o **Resultado do mês** e o nome de cada sócio. Para os outros (o
  administrador e o financeiro), a resposta para no **Resultado da operação**: as linhas de baixo, os valores delas e o resultado
  do mês nem vêm (nem como total, nem na origem, que é recusada com a recusa na auditoria), e a tela diz "As linhas dos sócios
  aparecem só para os sócios." Nenhum número da resposta deles permite calcular o pró-labore (teste).
- **D120. A sobra ou a falta dos caixas** entra em Receitas, comum, no dia do fechamento (a linha "Diferença do caixa" do
  Faturamento).
- **D121. A venda no cartão sem taxa cadastrada (R4):** a taxa dela não entra (nunca vira zero) e, no caixa, a venda também não
  (sem taxa não há o dia em que o dinheiro cai). A tela avisa quantas são e o bruto (as vendas do mês, pelo dia da venda). A que
  o sistema ainda está calculando em Valores a receber também é avisada.
- **D122. A conta do funcionário e a fatura das empresas:** na competência já estão em Vendas, no dia da venda; no caixa entram
  quando são pagas, como comum (o pagamento não volta aos itens das vendas).
- **D123. Os investimentos** (o grupo Investimentos, Equipamentos) ficam abaixo do resultado da operação, ao lado do pró-labore,
  até o contador responder a C2 (só muda onde a linha aparece).
- **D124. O mês é o da loja** (no fuso dela, como o Faturamento): de 2020 até o de hoje (o futuro é recusado); o de hoje mostra "o
  mês ainda não terminou". A tela abre no mês de hoje, por competência.
- **D125. O custo da baixa entra no dia da baixa** (a liberação para a produção), mesmo que o fechamento do caixa daquela venda
  ainda não tenha entrado no Faturamento: a tela avisa os fechamentos que esperam. O cancelamento devolve o custo (a volta ao
  estoque) no dia dele.
- **D126. O que não valeu não conta em mês nenhum:** o pagamento estornado, a perda desfeita, o pró-labore e o aporte estornados
  e a conta cancelada saem dos números (como no Faturamento e em Contas a pagar), em vez de virarem um movimento contrário no mês
  do estorno.
- **D127. Só o que já está no financeiro:** a venda entra quando o fechamento conferido é lançado (como no Faturamento); o
  fechamento que espera aparece como pendência.
- **D128. As linhas fixas do regime aparecem sempre** (mesmo zeradas); as do plano de contas, só com algum registro. A origem traz
  até 500 registros; o total vem sempre inteiro.

### Revisão do PR 798 (reprovado; os totais certos, a divisão por frente e o sigilo não; decisões do coordenador)
- **B1:** o peso de cada frente conta só os itens não cancelados; o pedido todo cancelado usa todos os itens; a devolução desfaz
  exatamente a venda (D113). Testes: 1 prato e 4 cafés cancelados (tudo da cozinha, a venda e o custo) e a venda paga e cancelada
  depois, com a devolução no mês seguinte (frente por frente, nos dois regimes). A força bruta passou a cancelar itens e a conferir
  a frente por uma conta independente: o teste anota o que pôs em cada pedido (produto, área, preço, quantidade e cancelamentos), em
  vez de ler o banco com a mesma regra.
- **B2:** as linhas abaixo da operação e o resultado do mês só para quem tem `financeiro.socios` (D119). Teste: o financeiro e o
  administrador recebem a mesma resposta antes e depois de um pró-labore e de um investimento novos, sem nenhum valor deles nem o
  nome dos sócios, e a origem dessas linhas recusada.
- **B3:** testes do aporte estornado que pagou uma conta (sai do caixa), do nome do sócio na origem da conta paga por ele (só para os
  sócios) e do estorno do pagamento da fatura da empresa (com o valor, no dia do estorno no fuso da loja).
- **L1:** a main juntada (o adendo do PR 13 antes deste). **L2:** a frente fixada pelo ticket da produção (D113; limite acima).
  **L3:** fica (D113; o coordenador avisa o responsável). **L4 e D126:** ficam, como gerencial (limite acima). **L5:** no mês de hoje,
  por caixa, a tela avisa que inclui o que ainda vai cair dos cartões até o fim do mês. **L6:** todas as leituras numa transação só,
  `REPEATABLE READ READ ONLY` (a permissão e a recusa na auditoria antes dela). **L7:** com conta lançada à mão na categoria Taxas de
  cartão no mês, a tela avisa que ela pode somar com a taxa calculada (`contaNaTaxaDeCartao`).
- **D114:** a compra com a categoria mudada para uma que não é de custo entra como despesa na competência (desfeito na 2ª rodada, abaixo).

### 2ª rodada da revisão do PR 798 (reprovado só pela D114; decisões do coordenador)
- **B1:** a compra com a categoria mudada entrava como despesa e de novo pela baixa ou pela perda. A D114 voltou ao original: toda
  compra que entrou no estoque entra só pela saída dele, qualquer que seja a categoria (limite registrado). Testes dos dois roteiros
  do revisor (o detergente lançado como perda: -R$ 30,00, uma vez só; o queijo vendido no misto: só o custo da baixa) e sabotagens
  que voltam a somar a conta. Na tela, o aviso perto de "fora da soma".
- Teste e sabotagem novos para a regra do combo (o item com tickets de áreas diferentes segue o resto do pedido, D113), que não
  tinha teste.
- **L1:** a frente com a situação de hoje do pedido, registrada nos limites com a D126 (o corte no fim do mês não foi feito: quebraria
  a devolução com os mesmos pesos da venda). **L2:** desempenho medido de novo com a consulta nova (limites).

### Limites conhecidos
- O estoque não tem loja (um só estoque; várias lojas ficam fora da E30): as perdas são as do estoque inteiro.
- **Desempenho** (L2 da 2ª revisão do PR 798): a leitura soma o mês inteiro a cada abertura, sem índice novo. Medido com 109.500
  pedidos fictícios (um ano, 300 por dia, 2 itens e 2 tickets cada, 10% com item cancelado, um terço no crédito com o previsto, a
  baixa de cada pedido), um mês de 9.000 vendas: por competência 0,45 a 0,51 s, por caixa 0,35 a 0,41 s, a origem das vendas 0,30 a
  0,34 s. A medição achou um erro da 1ª correção: a área pelo ticket era buscada item por item, e o item do ticket não tem índice
  (mais de 10 minutos); a consulta passou a ir pelas rodadas e pelos tickets, que têm índice. **Medido pelo revisor** (L3 da 3ª
  revisão do PR 798), com o mesmo volume: de 0,42 a 0,86 s com as estatísticas do banco atualizadas e até 1,35 s sem elas; 2,2 s
  com 5 aberturas ao mesmo tempo.
- **A área do tipo de produção** (cozinha ou cafeteria) pode ser mudada no cadastro do tipo, e o sistema não guarda a área de antes:
  a frente usa o tipo da época (o ticket), com a área de hoje desse tipo (L2 da revisão do PR 798).
- **As diferenças de contagem do estoque** (o CMV real) ficam para a E32; aqui só a baixa por ficha técnica e as perdas.
- **Item fora de ficha técnica (limpeza, embalagem) só entra no resultado por competência quando é lançado como perda no estoque**
  (D114; L1 da 3ª revisão do PR 798: o consumo sem pedido não existe hoje, D115): a conta da compra nunca soma na competência.
- **Um mês que já passou pode mudar** (D126): o estorno de um pagamento, a perda desfeita ou a conta cancelada depois tiram o registro
  do mês em que ele estava. Também a **frente** usa a situação de hoje do pedido (L1 da 2ª revisão do PR 798): um item cancelado
  depois muda a divisão da venda de um mês passado (o total não muda). Usar só os cancelamentos até o fim do mês faria a devolução
  feita no mês seguinte ser dividida com outros pesos que a venda (quebra a B1 da 1ª revisão), então não foi feito. Fica assim
  (gerencial) até existir o fechamento do mês (PR 19).

### Evidência
- `packages/dominio/testes/financeiro-resultado.teste.ts` (20 testes, com os das duas rodadas da revisão do PR 798, num banco só do arquivo, a gestão e o worker nos papéis de
  verdade): a regra do arredondamento (exemplos e 20.000 sorteios com semente fixa contra uma conta escrita à parte); quem vê,
  cargo por cargo, com a recusa na auditoria; o pró-labore com e sem nome, o estornado fora, a origem recusada para o
  administrador e o financeiro; aportes e retiradas fora; o mês sem dados; a virada do mês no fuso da loja (23:59:59,999 e 00:00,
  venda e custo) e o fechamento que espera; a venda devolvida em outro mês (competência, caixa, dinheiro e crédito com a taxa);
  a despesa fixa rateada (33,33% + 33,33% + 33,34% de R$ 10.000,01), a sem rateio, a avulsa e o motoboy; juros, multa e
  desconto; a compra do estoque fora da competência e dentro do caixa; a sorveteria à parte; e a **força bruta** (semente fixa:
  4 caixas e 36 vendas pelo caminho de verdade espalhadas por três meses, delivery, devoluções, quitações, totem e loja online,
  perdas, compras, 18 contas avulsas com mudanças, 3 despesas fixas com rateio sorteado, pagamentos parciais com juros, multa e
  desconto, estornos, cancelamentos, aportes pagando contas, pró-labore, aportes e retiradas): os três meses, nos dois regimes,
  cada linha e cada frente iguais à soma calculada à parte das tabelas de origem; as vendas iguais às linhas do Faturamento e o
  delivery igual ao canal delivery delas; a soma das frentes igual ao total; a origem de cada número (inteira e por frente) igual
  ao número.
- `apps/gestao/testes/matriz-api.teste.ts` (as 2 rotas, cargo por cargo); `apps/gestao/testes-tela/resultado-do-mes.spec.ts` (o
  financeiro, o sócio, o caixa, o administrador, o gerente e o celular).
