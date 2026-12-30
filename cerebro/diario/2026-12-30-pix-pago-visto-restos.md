# 30/12/2026: restos do Pix pago visto (depois do PR 744)

Branch `fix/pix-pago-visto-restos`, migração 0207 (função estreita `totem_cobranca_pago_visto`).

- L1: o cancelar do totem com o pago visto encerra sem confirmação ("Não conseguimos confirmar").
- L2: texto novo do alerta à gerência. L3: o prazo de 30 min vale na confirmação (depois dele, devolução). L4: o prazo vale para o
  Pix de provedor trocado. L5: teste de tela do Pix sem confirmação (texto e volta ao início). L6: a página reaberta marca o pedido.
- O encerramento sem confirmação resolve o aviso ao salão (o da gerência fica). A H272 da 0066 aponta para a 0057.
- 6 sabotagens vermelhas (L1, L3, L4, salão, L6, L5 na tela).
