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

## Revisão do PR 752 (reprovado: B1; decisão do coordenador)
- B1: outra ordem invertida, a conta do Clube contra a fatura do convênio (o revisor mediu 12 impasses em 25 rodadas, com o
  material que não serve). Ordem única de todos os caminhos: **a cobrança, o pedido, o estoque, a fatura do convênio e, por
  último, a conta do Clube** (comentário "ORDEM DAS TRAVAS" em `loja-estorno.ts` e no "Pagar" de `loja-pagamento.ts`).
- Corrigidos os três caminhos que travavam a conta antes da fatura:
  - o cancelamento: `travarFaturaDoPedidoOnline` antes do cancelamento gravado, também com o material que não serve;
  - o "Pagar" com troca de pontos e convênio: a fatura (`travarMesDoConvenio`) antes do pedido gravado (que trava a conta
    pela troca), não mais depois;
  - o pedido com troca que vence, falha, fica sem confirmação ou vai para a devolução: a fatura antes de mudar a cobrança (a
    troca desfeita pelo gatilho trava a conta), nos quatro lugares (`encerrarSemPagamento`, `desistirDaConferencia` duas vezes
    e o "a devolver" de `tratarPagamentoOnlineNaTrx`).
- Teste novo `loja-convenio-travas.teste.ts`: um por caminho, com uma pausa forçada no banco entre as duas travas da ordem
  antiga (a disputa acontece sempre), com o material que serve e o que não serve, com o mesmo ingrediente e com ingredientes
  diferentes. Com a correção: nenhum impasse. Sabotagens (cada caminho na ordem antiga): impasses em 3, 2 e 4 das 4 rodadas.
- Lição: a corrida sem pausa quase nunca pegava o impasse da fatura (o cancelamento vai da conta à fatura muito rápido); a
  pausa forçada tornou o teste determinista.
- Próximo (depois de aprovado): L1, a rotina dos presentes uma conta por transação, no branch `fix/presentes-uma-conta-por-vez`.
