# 29/12/2026: totem, cartão, L13 e L14 (antes de ligar o cartão real)

Branch `fix/totem-cartao-l13-l14`, sem migração, sem hipótese nova (só ajustes da H305 e da L12 na 0066).

- **L13:** na janela de 60 s da H305 (o "Pagar com cartão" sem resposta, ex.: 504 do proxy), o Pix e o Recomeçar dizem "Estamos
  conferindo o pagamento no cartão. Espere 1 minuto e tente de novo, ou chame o atendente. Faltam N s." Fora da janela, o texto é o
  de antes. Erro novo `ConferindoOCartao` em `apps/totem/fonte/servidor.ts` (continua `sem_resposta`, status 0); o Recomeçar
  (`app/partes/pix.ts`) usa a frase dele.
- **L14:** a marca de "sem confirmação" é por pedido: `vezDoPedido` (o `novoPedido` aumenta), o número guardado em cada "Pagar" e
  o dono de cada cobrança (`donos`; a tela assume a que a retomada mostrou). Saiu o contador `naRetomada`.
- Testes: unidade (L13; L14 com a retomada de A segurada no cancelar enquanto B paga; Pagar que acaba depois de zerar o pedido) e
  tela (L13). Sabotagens: o código da `main` com os testes novos (3 vermelhos, o de B na linha da marca), a marca sem conferir o
  número (vermelho), a porta sem conferir o número (L12 e L14 vermelhos), a janela com o texto antigo (tela vermelha).
