# 2026-12-29: boas-vindas do Clube no Pago do caixa do pagar na entrega (migração 0201)

## Pedido
- Decidido pelo responsável (29/12): o Pago do caixa no pagar na entrega também dá o presente de boas-vindas, como o online.
- Coordenador (29/12): sem retroativo (H209); "primeiro pedido" = o primeiro enviado à cozinha (H210). Registrado na 0072.

## Feito (branch `feat/clube-boas-vindas-na-entrega`, migração 0201, nada publicado)
- `clube_boas_vindas_outro_antes(conta, pedido, desde)`: a regra comum do "primeiro enviado" (nenhum outro pedido da conta
  enviado ANTES deste; sem cancelados e totem em serviço). Usada no online (`loja_pagamento_presente_boas_vindas`), no gatilho
  novo `pedido_conta_evento_boas_vindas_na_entrega` (no "quitada", com o Pago do caixa de pé; autor o caixa) e na conferência
  do extrato (que aceita as boas-vindas pelo Pago do caixa).
- Testes em `entregas-na-entrega.teste.ts` (5) e `migracao-0201.teste.ts`. Sabotagens: "antes" vira "qualquer outro"
  (vermelho no caso em aberto + online); a conferência sem o Pago do caixa (4 vermelhos).

## Lição
- A regra antiga era "nenhum outro pedido enviado", que no online é igual a "nenhum antes"; no pagar na entrega (enviado no
  "Pagar", pago depois) não é: um pedido feito no meio tempo tirava o presente do primeiro. Por isso a regra comum.
- Testes pesados (membro pela loja, motoboy, caixa) com a máquina em carga 37: 14 s cada; ganharam 90 s de limite.

## Aberto
- Número: a 0198 era do PR 715 (segurança da loja); o coordenador trocou para a 0201.
