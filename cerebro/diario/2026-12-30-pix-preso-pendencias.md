# 30/12/2026: pendências do Pix preso (depois do PR 719)

Branch `fix/pix-preso-pendencias`, sem migração.

- R1/R2: o alerta "Pix online sem conferência" (Pix desligado) repete uma vez por dia enquanto durar; episódio novo tem o seu.
- R3: o Pix do totem que o banco já disse pago (totem_pago_visto) não encerra como vencido por consulta sem resposta: fica
  aguardando (H270), sem "nada foi cobrado" nem "Gerar novo Pix".
- N3: o Pix do totem sem confirmar 30 minutos depois do fato avisa também a gerência, uma vez por cobrança, e o alerta se
  resolve sozinho quando confirma (como o do salão).
- Testes contra PostgreSQL próprio (5797); 4 sabotagens vermelhas.

## Revisão do PR 744 (reprovado: B1 e B2, os dois do R3)
- O R3 vale só por 30 min depois do pago visto; depois encerra sem confirmação (pedido cancelado, sem cozinha nem baixa, reserva
  solta, vaga do totem livre). Pagamento depois vai para a devolução. O totem mostra "Não conseguimos confirmar o pagamento".
- L1: texto da gerência (Devoluções online; cancelar no totem antes de refazer). L2: aviso ao salão diz o prazo.
- 4 sabotagens novas vermelhas (nunca encerra, encerra como vencido, sem o prazo curto, tela mapeando para vencido).
