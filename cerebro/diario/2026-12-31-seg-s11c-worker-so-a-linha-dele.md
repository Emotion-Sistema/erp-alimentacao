# 2026-12-31: o worker grava só a linha que a tarefa dele grava (Segurança S11c)

- Assunto: a sonda da revisão do PR 807. Branch `fix/seg-s11c-worker-linhas`, migração 0242.

## O que foi feito
- Migração 0242: gatilhos só para o `erp_worker`:
  - Pago só do provedor, e estorno só sem caixa;
  - o cardápio, só para travar;
  - fim do pedido e auditoria com o autor técnico (fora as duas tarefas em nome de uma pessoa, e só do que gravaram agora);
  - estoque, só a baixa do pedido.
- `bancoDoPapel(db, "erp_worker")` e os testes com `-c role=erp_worker` entram com o login real do worker.
- Adendo S11c na decisão 0011; o ensaio confere a lista exata dos 14 gatilhos do worker e os ataques com o login dele.

## Testes
- `worker-linhas.teste.ts` (7) e `migracao-0242.teste.ts`. 8 sabotagens vermelhas.
- A sonda (log do servidor, fora do Git) mostrou o que cada tarefa grava hoje.

## Revisão do PR 812
- M1: a auditoria em nome de uma pessoa confere a ação e a operação, quem fez o ato de origem e a linha gravada agora por ela;
  o código vencido, uma vez só.
- M2: o estoque do worker segue o molde da loja (0208): só pela baixa desta transação, e o saldo fecha com as linhas no fim.
- L1: o fechado só com a cobrança paga. L2: a baixa só de pedido que existe. L3: o conferente dos testes de tela com o login.
