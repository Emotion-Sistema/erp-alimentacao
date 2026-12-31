# 2026-12-31: o estoque conferido pela diferença desta transação (Segurança S11d)

- Assunto: a 3ª rodada da revisão do PR 812. Branch `fix/seg-s11d-baixa-pela-diferenca`, migração 0244.

## O que foi feito
- `estoque_diferenca`: as anotações da transação, gravadas por gatilhos (worker e loja). No fim, cada anotação fecha em zero
  (o saldo com as linhas, o total do item com os saldos e, no worker, o item do movimento com as linhas dele) e sai.
- As regras da 0242 (worker) e da 0208 (loja) sem as somas do histórico. Na loja, as mesmas mensagens e a mesma ordem de
  recusa (a conferência da ficha antes).
- L2: `worker_xid8_do_xmin`, a diferença com sinal nos 32 bits (a volta do contador e o ponto de volta da transação).
- Medida (40 ingredientes; a baixa do worker): antes, 752 ms com 30 mil movimentos e 1468 ms com 60 mil por ingrediente;
  depois, de 42 a 63 ms com 30, 60 ou 90 mil (sem os gatilhos, de 6 a 10 ms).

## Testes
- `worker-linhas.teste.ts` (os novos da S11d) e `migracao-0244.teste.ts`. Bateria do worker e da loja: 126 arquivos, 2300
  testes, verdes; nenhuma anotação sobrou no banco depois dela. 7 sabotagens vermelhas.
