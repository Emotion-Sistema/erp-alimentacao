# 2026-12-29: ficha dos membros, o rótulo do pagar na entrega

## Pedido
- Revisão do PR 733 (coordenador): na ficha do membro, o pedido para pagar na entrega aparecia como "Na fatura do convênio"
  (não tem cobrança online), antes e depois do Pago. E o comentário dos pontos ganhos não valia com pontos já vencidos.

## Feito (branch `fix/clube-membros-rotulo-na-entrega`, sem migração, nada publicado)
- `clube-membros.ts`: a situação do pedido para pagar na entrega é "A pagar na entrega" ou, com o Pago do caixa de pé
  (`loja_na_entrega_pago_do_caixa`, migração 0190), "Pago na entrega". O comentário: o cancelado depois do ganho mostra 0 se
  nada tinha vencido; com parte vencida, mostra o que venceu (o estorno tira só o que não tinha vencido, H40). O mesmo
  esclarecimento no comentário de `cliente-copia.ts`.
- Teste em `entregas-na-entrega.teste.ts`: antes do Pago, entregue sem Pago e depois do Pago; nunca o rótulo do convênio.
  Sabotagem (o rótulo antigo): vermelho.
