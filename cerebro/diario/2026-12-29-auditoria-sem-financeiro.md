# 29/12/2026: auditoria sem o financeiro (branch `fix/auditoria-sem-financeiro`)

Uma sondagem achou dinheiro da empresa que o gerente (tem `auditoria.ver`, não tem `financeiro.ver`) lia pela Auditoria.
O que mudou:
- **Regra pela ação** (`consultas.ts`): registro permitido de ação em `ACOES_FINANCEIRAS` sai sem os detalhes para quem
  não tem `financeiro.ver` e a própria ação. Cobre a regra de pagamento do motoboy (o administrador também não lê: a regra
  é só dos sócios e do programador) e o ajuste da prestação (`diferencaCentavos`). Recusa continua com cargo e motivo.
- **Clube:** `clube_ponto_referencia` escondido pela mesma regra da tela (`veDinheiroDoClube`, em `clube-premios.ts`).
- **Autorizações:** a forma do pagamento estornado vai no registro do pedido e da resposta; a Auditoria esconde por ela
  (e pelos resumos antigos "Estorno de Conta do funcionário" e "Estorno de Fatura da empresa"). Na tela, no Hoje e no
  alerta, quem não tem `financeiro.ver` lê "Estorno de conta do funcionário da comanda N (valor só para o financeiro)" e
  aprova como antes. Hipóteses novas: 0044 H9 e 0047 H13 (esperam o "ok").
- **Guarda:** `packages/dominio/testes/guarda-auditoria.ts`, rodada no fim de cada parte da suíte
  (`scripts/testes-preparar.ts`, a saída do vitest vira 1) e no `auditoria-sem-financeiro.teste.ts`. Lista aprovada
  documentada na 0011, seção 7.
- Fica como está (anotado na 0047): `faturaCentavos` no cancelamento online com convênio (a tela de cancelar já mostra).
