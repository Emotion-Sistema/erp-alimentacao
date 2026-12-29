# 0079: Financeiro completo (E30): contas, plano de contas e o que vem depois

- Data: 29/12/2026
- Status: aceita em parte. O plano da E30 (`cerebro/frentes/plano-e30-financeiro.md`, hipóteses H1 a H26 do plano) teve o
  "ok para construir" do responsável em 29/12/2026, com as respostas R1 a R9 (seção "Respostas do responsável (29/12)" do
  plano). As hipóteses D1 a D8 abaixo, deste PR, aguardam o "ok" dele.
- Assunto da sessão: E30, PR 1 (base: contas e plano de contas). Os próximos PRs da E30 acrescentam adendos aqui, cada um
  com o seu cabeçalho.

## Contexto
**Fato:** o financeiro de hoje (E21, decisão 0044) só lança o que vem sozinho dos fechamentos de caixa conferidos e do dia
da sorveteria (`fin_lancamento`). Não há onde dizer em que conta o dinheiro está, nem em que categoria uma despesa entra.

**Fato (respostas de 29/12):** as contas da empresa são as que o responsável já passou: Itaú, Mercado Pago e Unicred (todas
recebem Pix), o cartão de crédito da empresa e o de débito (R1, R9), além do cofre da loja (decisões 0042 e 0069). O
financeiro começa quando o sistema oficial for lançado; o saldo de cada conta ainda não é conhecido: "deixe manual" (R7).
Despesas fixas, rateio, taxas e saldo inicial são lançados à mão pelos sócios e pelo administrador (R4, R5, R7). Só os
sócios aprovam contas (R3) e só os sócios veem as retiradas (R6). Compra paga com dinheiro do sócio investidor entra como
aporte; a fatura do cartão de crédito da empresa vira conta a pagar (R9).

**Pergunta aberta (plano, P3):** o banco de cada cartão da empresa.

## Decisão (PR 1: base)
### 1. Contas onde o dinheiro fica (H9 do plano, ajustada por R1, R7 e R9)
- Migração **0180**: `fin_conta`, da loja, com três tipos: **conta no banco** (conta corrente ou de pagamento: Itaú, Unicred,
  Mercado Pago), **cartão de crédito da empresa** (com o dia de fechamento e o de vencimento da fatura, opcionais até a P3)
  e **cofre da loja** (um por loja; sem banco).
- O tipo nunca muda; o nome, o banco, os dias do cartão e o "ativa" mudam com autor e hora, e a auditoria guarda o antes e
  o depois. Conta nunca se apaga (o banco recusa): só se desativa.
- **Saldo inicial** (`fin_conta_saldo_inicial`): lançamento manual com o dia, o valor em centavos (pode ser negativo), o
  motivo, o autor e a hora. Só inserção; corrigir é lançar outro, e vale o último. O dia é hoje ou um dia que já passou; só
  em conta ativa (o banco também confere).

### 2. Plano de contas gerencial em dois níveis (H1 do plano)
- `fin_categoria`: grupo (primeiro nível) e categoria (segundo nível), da empresa (como o cadastro de fornecedores). O tipo
  do grupo (receita, custo, despesa, investimento, sócios) diz onde a linha entra no resultado do mês (PR 18); a categoria
  tem o tipo do grupo. Nunca um terceiro nível.
- O plano inicial vem na migração: os 12 grupos da H1 (Receitas, Custo das vendas, Pessoal, Ocupação, Taxas e tarifas,
  Manutenção e materiais, Marketing, Serviços, Impostos, Financeiras, Investimentos, Sócios) e 37 categorias.
- O nome muda; o grupo, o tipo e a chave, não. Nada se apaga (o banco recusa): só se desativa. Grupo com categoria ativa não
  se desativa; categoria não fica ativa em grupo desativado. O banco confere as mesmas regras, com uma trava só para o
  plano (duas mudanças ao mesmo tempo entram uma depois da outra).

### 3. Permissões (sem ação nova; H26 do plano)
- Ver as contas, os saldos e o plano: `financeiro.ver`. Cadastrar, mudar e lançar o saldo inicial: `financeiro.gerenciar`
  (os dois sócios, o administrador, o financeiro e o programador).
- Gerente que não é sócio, caixa, supervisor, atendente, cozinha, motoboy e contador: recusados, com a recusa na auditoria
  (RC-12, decisão 0041). Rotas novas: `GET/POST /api/financeiro/contas`, `POST /api/financeiro/contas/saldo-inicial`,
  `GET/POST /api/financeiro/plano-de-contas` (no `matriz-api.teste.ts`).
- Fornecedores: os da E07 (`fornecedor`), sem tabela nova; o financeiro já os lê (`cadastros.ver`).
- Sem tela neste PR: a tela das contas entra no PR 12 do plano (Valores a receber, taxas e contas bancárias).

## Hipóteses deste PR (aguardam o "ok" do responsável)
- **D1.** Quem lança o saldo inicial e mexe nas contas e no plano: `financeiro.gerenciar` (sócios, administrador,
  financeiro e programador), como o plano diz para o PR 1. A resposta R7 fala em "sócios e ADM"; se o cargo Financeiro não
  deve lançar o saldo inicial, entra uma ação própria só para isso.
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
- **D6.** O mesmo saldo inicial (mesmo dia e mesmo valor do que já vale) mandado de novo não grava outra linha (clique
  duplo); a trava da conta põe dois envios iguais em fila.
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
- A volta da 0180 guarda tudo em tabelas de arquivo; a ida depois de uma volta traz tudo de volta, com os mesmos números.

## Critério de aceite e evidência
- `packages/dominio/testes/financeiro-contas.teste.ts` (PostgreSQL real): permissões cargo por cargo com a recusa na
  auditoria; os três tipos de conta, um cofre por loja, tipo que não muda (no domínio e no banco), campos conferidos, antes
  e depois na auditoria, desativar sem apagar; saldo inicial (vale o último, histórico, nada muda nem se apaga no banco,
  três envios iguais ao mesmo tempo gravam um, recusas); plano inicial, criar, mudar, desativar e reativar, terceiro nível,
  fixa e apagar recusados (no domínio e no banco), e desativar o grupo ao mesmo tempo em que se cria uma categoria nele.
- `packages/banco/testes/migracao-0180.teste.ts`: ida, volta e ida, duas vezes, sem perder nada.
- `apps/gestao/testes/matriz-api.teste.ts`: as 5 rotas novas, cargo por cargo.
