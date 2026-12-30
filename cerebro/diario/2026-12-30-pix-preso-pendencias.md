# 30/12/2026: pendências do Pix preso (depois do PR 719)

Branch `fix/pix-preso-pendencias`, sem migração.

- R1/R2: o alerta "Pix online sem conferência" (Pix desligado) repete uma vez por dia enquanto durar; episódio novo tem o seu.
- R3: o Pix do totem que o banco já disse pago (totem_pago_visto) não encerra como vencido por consulta sem resposta: fica
  aguardando (H270), sem "nada foi cobrado" nem "Gerar novo Pix".
- N3: o Pix do totem sem confirmar 30 minutos depois do fato avisa também a gerência, uma vez por cobrança, e o alerta se
  resolve sozinho quando confirma (como o do salão).
- Testes contra PostgreSQL próprio (5797); 4 sabotagens vermelhas.
