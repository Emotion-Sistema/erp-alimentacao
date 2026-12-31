# 31/12/2026: E30 PR 18, o Resultado do mês (servidor e tela, sem migração)

- `/financeiro/resultado` (Painel, inventário 79): por competência ou por caixa (H2), por frente (cozinha, cafeteria, delivery
  e comum; H14), com o custo da baixa e as perdas (H15), as despesas pelo plano de contas, o rateio da despesa fixa, as taxas do
  cartão, o pró-labore abaixo da operação (H19) e a sorveteria à parte. Aportes e retiradas fora. Todo número abre a origem.
- Só leitura (`financeiro-resultado.ts`): cada número é a soma de registros de origem; a mesma função dá a lista da origem.
  Regra do arredondamento entre as frentes: o maior resto (D112). Hipóteses D111 a D128 no adendo do PR 18 da decisão 0079.
- Permissão `financeiro.ver`; o nome dos sócios no pró-labore e a origem dele só com `financeiro.socios`.
- Testes: força bruta com semente fixa (três meses, dois regimes, cada linha e frente contra a soma à parte das tabelas de
  origem), virada do mês no fuso, mês sem dados, rateio e comum, devolução em outro mês, permissões; tela e matriz da API.
