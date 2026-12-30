# 2026-12-29: a falha solta do "sem buraco" da senha do dia (senha-do-balcao x senha-do-dia)

- Assunto: em rodadas longas, os testes "sem buraco" de `senha-do-balcao.teste.ts` e `senha-do-dia.teste.ts` caíam em
  cascata; no banco, uma senha de hoje (a 70) aparecia gravada no dia 28/12, com o contador do dia 28 em 1. Branch
  `fix/senha-do-dia-um-calculo`. Nada publicado.

## O que foi achado
- Defeito do TESTE, não do sistema. A rodada que falhou tinha o `acompanhe-avisos.teste.ts` de antes do PR 716 (entrou no
  PR 684, 09h26, e foi corrigido no PR 716, 14h54): ele empurrava a senha de um pedido para ontem por fora dos gatilhos
  (`session_replication_role = replica`, que desliga também a chave estrangeira da senha para o contador). Ficava um buraco
  na sequência de hoje e uma senha solta em ontem, sem contador. O teste da meia-noite do balcão cria depois o contador de
  ontem (em 1): daí a "senha 70 no dia 28 com o contador em 1".
- Reproduzido sem sorte: ordem fixa acompanhe-avisos (o de antes do 716), senha-do-balcao, senha-do-dia: 6 testes vermelhos
  nos dois arquivos, `[1, 13]` no dia de ontem e buraco `{13}` no de hoje. Com o arquivo de hoje da `main`, a mesma ordem
  passa (44 de 44).
- A hipótese "o dia é contado duas vezes" não se confirma: o miolo `pedido_senha_dar` (0123, 0155) lê o fuso da unidade uma
  vez, conta o dia uma vez a partir de `enviada_em` (gravado com `clock_timestamp()` do banco) e usa esse dia no contador e na
  linha; a chave estrangeira (unidade, dia) recusa os dois em dias diferentes. Na loja não há senha repetida nem buraco por
  isso, nem na meia-noite, nem com o fuso trocado no meio.

## O que foi feito
- Dois testes novos em `senha-do-dia.teste.ts` (unidades só deles): envio às 23h59 com o COMMIT depois da meia-noite da loja
  (a senha fica no dia do envio) e o fuso trocado por outra conexão entre o envio e o COMMIT (lido uma vez). Sabotagem: o dia
  da linha contado de novo pelo relógio do COMMIT derruba o primeiro (chave estrangeira `pedido_senha_do_contador`).
- Guarda nova para todos os arquivos (`scripts/testes-senha-sem-buraco.ts`, `setupFiles` do vitest): depois de cada arquivo,
  a senha do dia do banco de teste tem de estar inteira; se não está, cai o PRÓPRIO arquivo que a quebrou (o que já chegou
  quebrado não leva a culpa). Sabotagem: com o acompanhe-avisos de antes do 716, cai o acompanhe-avisos com a mensagem certa.

## Pendências
- Nenhuma.
