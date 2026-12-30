# 30/12/2026: E30 PR 5b, aviso de vencimento das contas a pagar (H23)

- Migração **0205** (reservada pelo coordenador; conferida livre em todas as branches): `fin_conta_pagar_aviso` (chave conta
  e dia; só se acrescenta; só o worker grava, por coluna). Volta recusada com aviso registrado.
- `avisarVencimentosDasContasAPagar` (domínio, arquivo próprio), no worker de hora em hora (minuto 20, também ao subir).
- Hipóteses D33 a D35 na 0079 (quem recebe, a aprovar também avisa, a ordem atrasada, hoje, amanhã). D36 trocada pelo
  coordenador: "vence hoje" também avisa, uma vez por conta no dia, urgente.
- Testes: 4 do domínio, 3 da migração, o das tarefas do worker; 10 sabotagens, todas vermelhas.
- O branch parte do PR 5 (748); o PR 5b só abre depois que o 748 entrar.
