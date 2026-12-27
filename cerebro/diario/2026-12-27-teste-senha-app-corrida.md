# 27/12/2026: teste da senha do app com corrida escondida (tot-a9)

Branch `fix/teste-senha-app-corrida`. Só teste; nenhuma regra mudou.

- **Causa:** em `senha-do-app.teste.ts`, o teste de concorrência "15 do totem, 15 do app..." aceitava `"pago"` ou `"cobranca_ja_paga"`.
  Mas `"cobranca_ja_paga"` é o MOTIVO gravado no `loja_pagamento` (`MOTIVO_DO_DESFECHO`), nunca um resultado do aviso. Quando o worker
  (`conferirPagamentosOnline` → `tratarPagamentoPix`, origem "conferencia") trata o pagamento antes do aviso, o aviso acha o efeito pelo
  identificador do pagamento e devolve `"repetido"`. Rara (o worker e os avisos correm juntos), mas real: o teste falharia de vez em quando.
- **Reproduzido:** com o worker rodando antes dos avisos, o teste ficou vermelho, e os avisos voltaram todos `"repetido"`.
- **Correção:** aceita `"pago"` ou `"repetido"` (nada mais) e passa a provar "uma vez só" no banco: um efeito `pago` no `pix_aviso` por
  pagamento e uma rodada enviada com baixa por pedido. Um caso novo força a corrida (worker antes): avisos todos `"repetido"`, uma baixa,
  35 senhas seguidas. Sabotagem (tirar a idempotência do `tratarPagamentoPix`): vermelha.
- **Outros testes:** nenhum outro espera `cobranca_ja_paga`; os `["pago", "repetido"]` e `["conta_ja_paga", "pago"]` de `pix.teste.ts`,
  `pix-concorrencia.teste.ts`, `clube-pontos.teste.ts` e `loja-estorno.teste.ts` são em sequência ou ordenados, e estão certos.
