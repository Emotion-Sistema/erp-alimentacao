# 2026-12-30: a reposição da loja pela conta do banco (Segurança S7b)

- Assunto: o limite L4 da S4. A loja gravava o estado e os eventos da reposição sem conferência (um "esgotado" falso, um
  evento falso, a situação de qualquer item com números coerentes). Aprovado: refazer a conta no banco; só valem a baixa da
  loja desta transação e os itens que ela tocou; os eventos certos são obrigatórios.
- Branch: `fix/seg-s7b-reposicao`. Migração 0216 (livre). Parado no meio para a série S8 (prioridade) e retomado.

## O que foi feito
- Migração 0216: três gatilhos só para `erp_loja` (o evento, o estado e o fim da baixa), com a conta de `avaliarReposicao`
  refeita em SQL (`loja_reposicao_da_conta`).
- Sem mudança de código nem de permissão.

## Testes
- `loja-reposicao-pela-baixa.teste.ts` (16) e `migracao-0216.teste.ts`.
- 15 sabotagens vermelhas. Três ficaram verdes na primeira rodada: duas ganharam teste (o evento fora da baixa; a área que o
  código não avalia) e a terceira (os números de novo no fim da transação) saiu, por não ter caminho.

## Pendências
- PR depois do S8c (fila: S8b, S8c, S7b, S7c, S7d).
