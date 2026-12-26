# 2026-12-26: caso 8 da fila do envio sem relógio

- Assunto: o caso "8. a auditoria da recusa por falta de saldo vai pela fila geral" (`packages/dominio/testes/fila-do-envio.teste.ts`,
  PR 559) falhou no CI do PR 574 (`expected 11110.308377 to be less than or equal to 11107.516761`). Branch
  `fix/teste-fila-envio-caso8`, worktree `/home/user/wt-caso8`, banco `erp_caso8_teste`.

## Causa
O caso comparava dois `performance.now()`: quando o "ocupar" tomava a conexão da fila do envio e quando o envio
terminava. Os dois caminhos correm juntos: o "ocupar" faz um `SELECT 1` (uma ida ao banco) antes de marcar, e o envio
grava a auditoria (outra ida) e responde. Qualquer um pode chegar antes por milissegundos.

## O que foi feito
- Sinal de ordem pelo banco: outra conexão segura a tabela da auditoria (`LOCK TABLE auditoria IN SHARE MODE`); com o
  INSERT da recusa parado nela (`pg_stat_activity`), a fila do envio tem de estar tomada e o envio sem resposta; solta a
  tabela, a auditoria fica gravada. Prova o mesmo de antes (auditoria pela fila geral, com a fila do envio cheia no
  instante dela, e antes da resposta), sem relógio.
- Sabotagens (vermelhas, desfeitas): a auditoria pela fila do envio ("a auditoria da recusa não chegou ao banco"); a
  auditoria sem `await` (o envio responde antes).
- Estabilidade: o arquivo inteiro 30 vezes seguidas, 30 verdes (com outras suítes rodando na máquina ao mesmo tempo).

## 👉 Ficou para o responsável
- Nada desta vez.
