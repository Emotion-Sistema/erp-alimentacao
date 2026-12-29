# 2026-12-29: ficha dos membros, pontos ganhos pelo extrato

## Pedido
- Revisão do PR 714 (coordenador): a ficha do membro na gestão (`clube-membros.ts`) somava só o ganho de cada compra; o pedido
  cancelado depois do ganho aparecia com os pontos. Mostrar o mesmo do extrato: o ganho menos o estorno dele, como a cópia
  dos dados (`cliente-copia.ts`, PR 714).

## Feito (branch `fix/clube-membros-ganho-menos-estorno`, sem migração, nada publicado)
- `clube-membros.ts`: "pontosGanhos" de cada compra = soma do ganho do pedido e do estorno desse ganho.
- Teste em `clube-membros.teste.ts`: duas compras pagas, uma cancelada pela gerência (devolução pelo provedor); a cancelada
  mostra 0 e "Cancelado", a outra o ganho; a soma das compras bate com o saldo. Sabotagem (sem o estorno): vermelho.
- Pasta do Clube inteira (domínio e gestão): 376 testes passaram (PostgreSQL próprio com senha, porta 5743).

## Anotado (não mexido)
- A ficha conta como compra o pedido para pagar na entrega ainda não pago (não tem cobrança online) e o mostra como
  "Na fatura do convênio". Vale um ajuste do texto da situação num PR próprio.
