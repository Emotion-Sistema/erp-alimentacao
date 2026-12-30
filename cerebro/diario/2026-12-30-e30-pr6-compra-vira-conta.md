# 30/12/2026: E30 PR 6, a compra recebida vira conta a pagar (critério 1; H11 e H12)

- Migração **0212** (reservada pelo coordenador; conferida livre): a origem "compra" na conta a pagar; `fin_compra_inicio`
  (desde quando a compra vira conta); `estoque_entrada_vencimento` ("Vence em" da entrada, gravado junto da entrada pela
  gestão); `fin_conta_pagar_compra` (uma conta por entrada, nasce junto da conta; gatilho adiado: a conta da compra nasce com a
  entrada); `fin_conta_pagar_compra_acerto` (entrada desfeita ou custo corrigido, um por movimento). Volta recusada com dados.
- `lancarComprasRecebidas` (domínio, `financeiro-compras.ts`) no worker de 5 em 5 minutos (fila `financeiro-compras-recebidas`).
  O worker passa a gravar a conta da compra (por coluna) e ganhou o UPDATE em `fin_conta_pagar` só para as travas dos gatilhos.
- Tela: "Vence em (opcional)" na entrada de mercadoria; a gaveta da conta mostra a origem e o histórico "Nasceu da compra".
- Hipóteses D37 a D45 na 0079. **"Já pago" na entrada (H11, R9) ficou para o PR 6b** (D42): precisa da conta de onde saiu o
  dinheiro, da fatura do cartão e do aporte do sócio (PR 9).
- Testes: domínio com a gestão e o worker nos papéis de verdade (6), migração (3), tela (entrada com vencimento; origem na
  gaveta). 13 sabotagens, todas vermelhas.
