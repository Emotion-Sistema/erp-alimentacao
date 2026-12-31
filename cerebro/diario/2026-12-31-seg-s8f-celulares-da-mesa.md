# 2026-12-31: a loja grava um celular novo na mesa por vez (Segurança S8f)

- Assunto: o L3 da revisão do PR 781. A loja enchia a mesa de celulares falsos direto em `mesa_sessao`, sem os limites do código
  (que ficam numa tabela que ela mesma grava).
- Branch: `fix/seg-s8f-celulares-da-mesa`. Migração 0228 (livre).

## O que foi feito
- Migração 0228: `mesa_sessao_um_celular_por_vez` (só `erp_loja`): um por transação, 12 por minuto, 30 ativos, o próximo
  número. Sem mudança de código.

## Testes
- `loja-mesa-um-celular-por-vez.teste.ts` (6) e `migracao-0228.teste.ts`. 5 sabotagens vermelhas. Mesa: 8 arquivos, 174 testes.

## Revisão do PR 810 (reprovado; corrigido na própria 0228)
- B1: o nome de outro cliente da mesa, "Mesa" e "Cliente N" recusados (a mesma comparação de nomeLivreNaComanda).
- B2: saiu a regra de um celular por transação (falhava com SAVEPOINT); os limites seguram. Na virada do minuto a mesa pode
  encher em cerca de 1 minuto; o atendente libera com "Tirar da mesa".
- L1: o código conta o minuto pelos celulares gravados, como o banco; a recusa do banco vira "Espere um minuto". L2: o teste
  dos 30 com 1 tirado. L3: comanda fechada e QR de outra mesa recusados. L5: a linha em branco antes do adendo.
- 9 sabotagens vermelhas.

## Pendências
- Bateria ampla e PR na vez dele (fila: S8e, S8f, S10a, S10b, S7b, S7c, S7d).
