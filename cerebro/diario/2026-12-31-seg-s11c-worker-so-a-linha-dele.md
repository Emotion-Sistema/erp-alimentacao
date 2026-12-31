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

## Pendências
- `apps/gestao/testes-tela/conferente.ts` ainda troca de papel (testes de tela).
