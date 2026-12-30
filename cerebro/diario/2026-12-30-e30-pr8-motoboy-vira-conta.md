# 30/12/2026: E30 PR 8, a prestação do motoboy vira conta a pagar (migração 0219)

- O worker lança a conta da prestação fechada com valor (uma por prestação; vence em 7 dias; categoria Motoboys; "a aprovar").
  A diferença depois dá a versão nova, cancela a zerada ou avisa. "A definir" nunca vira conta.
- Tentativas e avisos em tabelas gerais (`fin_automatico_tentativa`, `fin_automatico_aviso`), com as regras da compra recebida
  (passageiro, espera, 3 falhas com a trava, 24 horas "não lance à mão").
- Hipóteses D53 a D56 na 0079. Testes: migração (3) e 9 no arquivo da prestação, pelo fluxo de verdade; 8 sabotagens.
