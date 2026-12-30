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
