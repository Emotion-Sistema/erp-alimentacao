# 2026-12-30: a ordem das travas no cancelamento do pedido online pago (e a 0206)

## Pedido
- Revisão do PR 737 (o revisor mediu 4 impasses 40P01 em 12 rodadas, com três operações ao mesmo tempo): o cancelamento do
  pedido online pago travava a conta do Clube antes do estoque; a confirmação do pagamento, o estoque antes da conta.
- L1 da 3ª revisão do PR 737: o gatilho da marca de convênio das boas-vindas não conferia o Clube ligado (migração 0206).

## Feito (branch `fix/cancelamento-ordem-das-travas`, nada publicado)
- `loja-estorno.ts`: antes do cancelamento gravado (que trava a conta pelo gatilho dos pontos), `travarEstoqueDaDevolucao`
  trava de uma vez, em ordem de id, os itens do estoque que a devolução do material vai mexer. Ordem de todos os caminhos: a
  cobrança, o pedido, o estoque, a conta do Clube (comentário "ORDEM DAS TRAVAS"). Sem repetição automática (a ordem basta).
- Conferidos os outros caminhos que travam a conta: o "Pagar" com troca (estoque e depois conta), o Pago do caixa e o pagar
  na entrega (sem estoque), o vencimento e os presentes (só a conta), soltar a reserva (não trava os itens do estoque).
- Teste novo `loja-cancelamento-travas.teste.ts`: 12 rodadas de cancelar um pedido pago e confirmar outros dois da mesma
  conta, juntos. Na main: 7 impasses em 12. Com a correção: nenhum (3 execuções). Sabotagem (sem a trava antes): 7 impasses.
- Migração 0206: `pedido_conta_evento_boas_vindas_convenio` com o Clube ligado e o presente em pontos com o valor. Teste e
  sabotagem.
