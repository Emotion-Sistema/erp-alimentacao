# 2026-12-31: a loja grava um celular novo na mesa por vez (Segurança S8f)

- Assunto: o L3 da revisão do PR 781. A loja enchia a mesa de celulares falsos direto em `mesa_sessao`, sem os limites do código
  (que ficam numa tabela que ela mesma grava).
- Branch: `fix/seg-s8f-celulares-da-mesa`. Migração 0228 (livre).

## O que foi feito
- Migração 0228: `mesa_sessao_um_celular_por_vez` (só `erp_loja`): um por transação, 12 por minuto, 30 ativos, o próximo
  número. Sem mudança de código.

## Testes
- `loja-mesa-um-celular-por-vez.teste.ts` (6) e `migracao-0228.teste.ts`. 5 sabotagens vermelhas. Mesa: 8 arquivos, 174 testes.

## Pendências
- Bateria ampla e PR na vez dele (fila: S8e, S8f, S10a, S10b, S7b, S7c, S7d).
