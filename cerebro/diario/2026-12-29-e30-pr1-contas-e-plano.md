# 29/12/2026: E30 PR 1, base do financeiro (contas e plano de contas)

- Assunto da sessão: E30 (Financeiro completo), PR 1 do plano `cerebro/frentes/plano-e30-financeiro.md`.
- Branch / PR: `feat/e30-pr1-contas-e-plano`. Migração **0180**. Decisão nova **0079** (`docs/decisoes/0079-financeiro-completo.md`).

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
