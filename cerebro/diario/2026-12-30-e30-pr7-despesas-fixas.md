# 30/12/2026: E30 PR 7, despesas fixas e rateio (migração 0214)

- Modelo da despesa fixa (lançado e mudado à mão pelos sócios, pelo administrador e pelo programador: ação nova
  `financeiro.despesas_fixas`, resposta R5), versões com motivo, rateio por frente em centésimos de ponto (soma 100%; sem
  rateio, "comum"), aprovação do modelo (sócios e programador, nunca quem lançou).
- A conta de cada mês uma vez só (modelo e mês): à mão (valor e vencimento do mês) ou pelo "repetir" (worker de hora em hora,
  dia 1 ou 10 dias antes do vencimento); a do modelo aprovado nasce aprovada (exceção da H3).
- Mês que não foi gerado: um aviso por modelo e mês, sem o erro técnico, que sai sozinho quando a conta nasce.
- Hipóteses D46 a D51 na 0079. Tela das despesas fixas: proposta como PR 7b.
- Testes: migração (5), domínio (8), matriz das rotas e das ações.

## Leves da 3ª rodada do PR 768 (commit à parte neste PR)
- L1: compra com valor há mais de 24 horas sem conta avisa o financeiro uma vez, seja qual for o erro; no worker, registro como
  alerta. Testes: 40001 permanente e as 24 horas antes da 3ª falha; sabotagens vermelhas.
- L2 e L3: escritos na 0079 (a compra fora da fila depois de 3 falhas não volta; D41 em destaque: sem custo, nem conta nem aviso).

## Revisão do PR 771 (reprovado; decisões do coordenador)
- B1: o aviso das 24 horas da compra virou outro ("continua tentando: não lance à mão"), com marca própria, some quando a conta
  nasce, e conta de quando a compra passou a ter valor. A compra continua na fila. Testes: nunca uma 2ª conta; o aviso some;
  a entrada antiga com custo novo não avisa na hora.
- L1 a L4 na 0214 e no domínio (mês do "repetir" limitado; o worker longe da conta à mão; 24 horas do dia de gerar; o reenvio
  comparado com o que foi mandado). L5: D52 na 0079. Sabotagens vermelhas.

## PR 7b: tela das despesas fixas
- `/financeiro/despesas-fixas` na lista padrão com gaveta (visões, colunas, formulário com o rateio em % e a soma à vista,
  aprovar, lançar a conta de um mês, contas e histórico); a gaveta da conta a pagar mostra a origem "despesa fixa" e o rateio.
- Teste de tela com 7 casos; menu, aplicativo do financeiro e inventário (linha 76) atualizados.
