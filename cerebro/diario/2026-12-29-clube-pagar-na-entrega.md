# 2026-12-29: pontos do Clube no pagar na entrega (item 8 do levantamento; migração 0190)

## Pedido
- Item 8 das pendências: o pedido "pagar na entrega" de um membro do Clube passa a ganhar os pontos no Pago do caixa
  (pendência H71 da decisão 0073). PR próprio, dinheiro + migração, vai ao revisor.

## Conferido antes de construir
- O ganho NÃO acontecia: o "Pagar" gravava 0 pontos no pedido para pagar na entrega (H75, `loja-pagamento.ts`); o ganho do
  online só sai da cobrança online paga (`loja_pagamento_ganha_pontos`), que o pagar na entrega não tem; o da comanda só vale
  para pedidos do canal `loja`.

## Feito (branch `fix/clube-pagar-na-entrega`, nada publicado)
- Regra = a de todo pedido online (0072 H36/H37): pontos e versão gravados no "Pagar"; entram no Pago do caixa, com o caixa
  como autor, uma vez só por pedido (chave única da 0094). Sai o "0 aceito" (H75 substituída).
- Migração 0190: `loja_pedido_confere_pontos_clube` exata para todo pedido online; sai o adiado
  `loja_pedido_pontos_zero_so_na_entrega`; novas `loja_na_entrega_pago_do_caixa` e o gatilho `pedido_conta_evento_pontos_na_entrega`;
  `clube_ponto_movimento_confere` aceita o ganho do pagar na entrega só com o Pago do caixa de pé e pelo mesmo caixa.
- Loja: saiu o texto "os pontos do Clube, por enquanto, só entram no pagamento online".
- Estorno: o caminho de sempre (cancelamento gravado tira os pontos). Depois do Pago o pedido já fechou e não cancela (H70).

## Lição
- O teste do ganho forjado pegou um NULL: `NULL = por` deixava passar a conferência. Usar `IS NOT DISTINCT FROM`.

## Aberto
- Presente de boas-vindas no pagar na entrega (hoje só no pagamento online): pergunta para o coordenador/responsável.
- Item 9 (painel do caixa chamar a função do Clube só para quem tem Clube): outro PR.

## Revisão do PR 714 (aprovado sem bloqueador; L1 a L6 feitos no mesmo branch)
- L1: ordem da publicação na skill `publicar` e na 0073 2j (banco e loja juntos, banco primeiro; a janela do "O total mudou
  agora"; se voltar sozinho, desligar a chave do pagar na entrega ou consertar para a frente; loja nova com banco antigo: Pago
  sem pontos).
- L2: texto da gestão ("Pontos ligados...") e comentário de `clube-pontos.ts` com o Pago do caixa no pagar na entrega.
- L3: testes do ganho forjado com o Pago estornado e com a conta reaberta; sabotagem de cada condição (cada uma vermelha no
  seu caso).
- L4: na 2j, estorno ou reabertura sem cancelamento não tiram os pontos (hoje só por banco direto).
- L5: a cópia dos dados (`cliente-copia.ts`, LGPD) lê "pontos ganhos" do extrato (ganho menos o estorno dele); versão da cópia
  2026-12-29. Sabotagem (o previsto do pedido): vermelho.
- L6: `migracao-0190.teste.ts` compara a definição inteira dos gatilhos e o texto das funções na ida e na volta.
- Servidor PostgreSQL próprio com senha (scram, porta 5742).
