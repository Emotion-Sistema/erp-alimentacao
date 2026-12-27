# 2026-12-26: aviso do Pix do totem pago e sem confirmação

- Assunto da sessão: decisão 0066, "Para o T3a, da faxina", item 2.
- Branch / PR: `feat/totem-aviso-pago-sem-confirmacao` (migração 0167).

## O que foi pedido
Avisar a equipe quando o totem fica preso no Pix com uma cobrança que o banco disse paga e o sistema não confirmou.

## O que foi feito
- Migração 0167: `totem_pago_visto` (o fato "o banco disse pago e a confirmação falhou", gravado fora da transação desfeita; só Pix do
  totem; nada se apaga). O caminho normal não grava nada.
- `packages/dominio/src/totem-pago-sem-confirmacao.ts`: `marcarPagoVistoNoTotem` (chamada por `tratarPagamentoPix`) e a vigia
  `avisarPagoSemConfirmacaoNoTotem` (worker, junto da conferência). Aviso `totem.pago_sem_confirmacao`, resolvido pelo sistema.
- Testes contra PostgreSQL real com a falha de verdade (trava curta no worker) e a corrida forçada das duas vigias; sabotagens.

## O que foi decidido (e por quê)
Gravar o fato só quando a confirmação falha, fora da transação desfeita. A 1ª versão gravava antes de toda confirmação: a gravação a
mais atrasava o aviso do provedor e o teste de concorrência das senhas (senha-do-app) passou a perder a corrida para o worker no CI
(o resultado "repetido", que aquele teste não aceita). Gravando só na falha, o caminho normal ficou igual ao de antes. Hipóteses H270 a H274 no adendo da 0066.

## Revisão (aprovado, com leves feitos antes de juntar)
L1: a confirmação PRESA (sem erro) não gerava aviso. Agora a conferência grava o fato antes de confirmar, a vigia tem ciclo próprio e
espera a confirmação em andamento só 2 s, a marca "conferida" não espera a trava da cobrança e o fato não tem chave estrangeira para a
cobrança. Sem `lock_timeout` na confirmação (G3: a confirmação espera como sempre). L2 a L10: dados inválidos também gravam; a gravação
que falha não muda a confirmação; vencer ou cancelar não resolve; erro por cobrança no log; a hora do pagamento no texto; o worker lê
exatamente `id,nome` do totem (ensaio). Uma sabotagem por correção, todas vermelhas.

## O que ficou pendente
O "cliente diz que pagou" no totem (não existe botão). O cartão fica com os avisos do PR 633.

## 👉 Ficou para o responsável
Confirmar as hipóteses H270 a H274 (registradas pelo coordenador).

## Skills usadas
migracao-segura, checklist-pr, teste-idempotencia-estoque (só a parte de concorrência e idempotência).
