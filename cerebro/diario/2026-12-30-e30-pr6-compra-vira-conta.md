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

## Revisão do PR 768 (reprovado no head 32fa1ad7; decisões do coordenador)
- B1: motivo com quebra de linha vira espaço; nota antes de 2020 usa o mês da entrada; a compra que falha vai para o fim da
  fila e, na 3ª tentativa, sai com um aviso ao financeiro (teste com uma compra de R$ 110 milhões, que o estoque aceita e a
  conta recusa); as outras seguem.
- L1: custo informado por item à parte (`estoque_entrada_item_informado`); valor incompleto avisa; o mesmo item em duas linhas
  leva a linha com valor. D37: sem "Vence em", 30 dias depois da entrada. L2: gatilho recusa o worker em conta que não é da
  compra. L3 a L6 e L8 feitos; a main juntada (as permissões da 0205 e da 0212; 11 tarefas no worker; a junção tinha perdido um
  END IF nas permissões, achado pelos testes).

## 2ª rodada da revisão do PR 768 (reprovado no head 6795360a; decisões do coordenador)
- B1: a fila só leva a entrada com dinheiro informado (entrada ou correção de custo). Teste: 250 compras só estimadas e a com
  custo no fim vira conta na 1ª volta; a que recebe custo depois entra na fila.
- L1: erro passageiro (deadlock, serialização, trava, conexão) não gasta tentativa (teste com o erro simulado por gatilho de
  teste); uma falha por volta; espera de 30 min e 2 h (as voltas do teste dizem o "agora"). L2: não conta se a conta já existe,
  a entrada foi desfeita ou o acerto já entrou. L3: aviso sem o erro técnico. L4: o acerto com a mesma proteção. L5: comentários
  do vencimento (30 dias). L6: o aviso de valor incompleto se resolve sozinho.
- 11 sabotagens novas, todas vermelhas e desfeitas por cópia.
