# 29/12/2026: E30 PR 1, base do financeiro (contas e plano de contas)

- Assunto da sessão: E30 (Financeiro completo), PR 1 do plano `cerebro/frentes/plano-e30-financeiro.md`.
- Branch / PR: `feat/e30-pr1-contas-e-plano`. Migração **0185** (era 0180; renumerada na revisão). Decisão nova **0079** (`docs/decisoes/0079-financeiro-completo.md`).

## O que foi feito
- Contas onde o dinheiro fica (`fin_conta`): banco, cartão de crédito da empresa (dias da fatura opcionais) e cofre (um por
  loja). Tipo nunca muda; nada se apaga, só se desativa; antes e depois na auditoria.
- Saldo inicial manual (`fin_conta_saldo_inicial`, resposta R7): só inserção, vale o último; o mesmo envio duas vezes grava
  um (trava da conta).
- Plano de contas em dois níveis (`fin_categoria`, H1): 12 grupos e 37 categorias na migração; 15 "fixas" (o sistema vai
  usar sozinho) não se desativam; o banco confere as regras sob uma trava só.
- Rotas `GET/POST /api/financeiro/contas`, `POST /api/financeiro/contas/saldo-inicial`, `GET/POST /api/financeiro/plano-de-contas`:
  ver com `financeiro.ver`, mudar com `financeiro.gerenciar`. Sem ação nova; sem tela (a tela das contas é o PR 12).
- Testes contra PostgreSQL real (domínio, migração com ida-volta-ida duas vezes, matriz da API) e 3 sabotagens vermelhas
  (sem a trava da conta: 3 saldos em vez de 1; gerente com o financeiro: o teste de permissão cai; gatilho sem a regra da
  fixa: o banco aceita desativar Juros).

## O que ficou pendente
- Hipóteses D1 a D8 da 0079 para o "ok" do responsável (a principal: D1, o cargo Financeiro também lança o saldo inicial).
- P3 do plano (banco de cada cartão da empresa) continua aberta.

## Revisão do PR 700 (29/12, tarde)
- B1: a auditoria esconde os detalhes de todo alvo `fin_` de quem não tem `financeiro.ver` (regra única `ehDoFinanceiro`).
- B2: a volta da 0185 é recusada com dados (modelo da 0181), sem tabelas de arquivo.
- L1, L6, L7: regras do gatilho testadas por SQL direto como `erp_app` (inclusive a trava com duas conexões); dia futuro
  recusado no banco; plano só em READ COMMITTED. L3: o worker só lê. L4: motivo novo grava outra linha. L2: textos da R7
  corrigidos na 0079. L5 anotado na D6 para o PR da tela.
- 9 sabotagens vermelhas (uma por item) e desfeitas; testes rodados num PostgreSQL só desta obra, em outra porta.

## Revisão do PR 700, 3ª rodada (aprovado com ajustes N1 a N4)
- N1: a volta da 0185 trava as três tabelas antes de conferir (conta gravada ao mesmo tempo: a volta espera e é recusada).
- N2: categoria sem chave (criada por SQL direto, sem autor) também segura a volta.
- N3: regra no plano e na 0079: alvo da auditoria com valor do financeiro começa por `fin_`.
- N4: pela matriz, só o gerente (não sócio) vê a auditoria sem o financeiro; textos corrigidos.
- 2 sabotagens vermelhas (sem a trava; sem a checagem da chave) e desfeitas.

## D1 decidida (29/12, noite): contas do financeiro só dos sócios e do administrador
- Responsável: "Administrador e sócios". Ação nova `financeiro.contas_gerenciar` (sócios, administrador, programador; o cargo
  Financeiro só vê) para cadastrar e mudar as contas e lançar o saldo inicial. O plano de contas segue com
  `financeiro.gerenciar` (H1 do plano: "editável pelos sócios e pelo financeiro"). Sem migração.
- Sabotagem: dar a ação ao Financeiro deixa vermelhos o teste da D1 e a matriz.
