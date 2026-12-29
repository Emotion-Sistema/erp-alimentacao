# 2026-12-29: a loja só manda para a cozinha o próprio pedido online (sondagem, parte a, S1)

- Assunto da sessão: correção de segurança S1 (RC-01, ALTA), da sondagem dos papéis `erp_loja`/`erp_totem` de 29/12/2026.
- Branch / PR: `fix/seg-loja-envio-cozinha` (migração 0182).

## O que foi pedido
Fechar com gatilhos para `current_user = 'erp_loja'` os ataques A1 (marcar rodada como enviada em balcão, mesa e totem;
inserir rodada já enviada), A3 (mudar quantidade e preço de item de balcão) e A4 (plantar ticket, item do ticket e consumo),
no molde da 0120 e da 0132. Sem mexer em loja-pagamento.ts, `pedido_conta_evento` (PR 691), `outbox_evento` e `aviso` (S2).

## O que foi feito
- Migração 0182 (`loja_so_envia_o_proprio`): gatilho na hora (a loja só abre rodada e só muda rodada para mandar para a
  cozinha) e gatilho de restrição no fim da transação, com `WHEN (current_user = 'erp_loja')`, na rodada, no item, no ticket,
  no item do ticket e no consumo (o detalhe está no adendo S1 da decisão 0059).
- `producao-telas.ts` (`itensDaUnidade`): só ticket de rodada enviada (defesa extra).
- Testes: `loja-so-envia-o-proprio.teste.ts` (11, papel real da loja), `migracao-0182.teste.ts` (ida, volta, ida). O teste
  do rótulo do cartão em `producao-telas.teste.ts` gravava ticket em rodada aberta: agora marca a rodada enviada (sem os
  gatilhos do envio, só no banco de teste).
- Sabotagens (cada uma ficou vermelha e foi desfeita): S1 o "só abre rodada" (insere enviada); S2 a rodada mandada para a
  cozinha fora dos dois casos; S3 o item fora do online e da mesa; S4 o ticket sozinho; S5 o consumo sozinho; S6 a baixa
  (movimento) da rodada enviada; S8 o "só muda para enviar"; S7 o filtro das telas. Depois da revisão (B1 e L2): B1a o
  "online da própria loja" (ponto, canal, autor técnico); B1b a sessão e o QR da mesma mesa; B1c a rodada enviada no ticket
  com consumo; L2 a rodada com pelo menos um item.
- Revisão do PR 709 (reprovado só por falta de teste): a primeira leva de sabotagens não era "uma por regra" (três regras
  podiam ser apagadas com os 11 testes verdes). Entraram 3 testes (B1a, B1b, L2) e um caso novo (B1c); a regra nova L2 (rodada
  sem item não vai para a cozinha). L1, L3 e L4 viraram limites conhecidos no adendo S1, para o conserto definitivo (S3).
  Testes num PostgreSQL só meu (porta 5791), como pede a regra nova do ambiente.
- Rodados verdes: o arquivo novo, loja-preco, loja-preco-revisao, loja-convenio (fatura inteira pela loja), entregas-na-entrega,
  loja-papel, loja-pagamento, loja-pago-so-provedor, clube-pontos, clube-mesa, clube-mesa-presente, clube-premios, mesa-qr,
  mesa-api e loja-online-api (loja), senha-do-balcao, totem-pedido, producao-telas, estimativa-telas, painel-fila,
  producao-entrega e migracao-0182 (22 arquivos, 454 testes).

## O que foi decidido (e por quê)
- O gatilho do fim fica com nome depois de `loja_rodada_so_com_pagamento` (a recusa do pagamento continua a primeira; os
  testes e a tradução da loja leem aquela mensagem). O evento da INSERÇÃO da rodada só confere "próprio online ou mesa": a
  conferência do envio fica no evento da mudança, que roda depois do gatilho do pagamento.
- Hipótese S1-H1: o QR da mesa continua (o celular marca e muda o PRÓPRIO item, sem preço). Sem isso, o QR pararia.
- Hipótese S1-H2: os dois casos de envio pela loja são os de hoje ("na entrega" e "fatura inteira").

## O que ficou pendente
- Da sondagem: A5 e A6 (estoque gravado direto pela loja), o definitivo (envio por função estreita ou pelo worker) e o S2
  (outbox e aviso).
- O ramo "item do ticket de outra rodada" do gatilho é defesa a mais: o gatilho da 0031 e o do ticket recusam antes; não há
  sabotagem que o deixe sozinho vermelho.

## O que deu errado ou surpreendeu
- Na primeira versão, o evento da inserção da rodada conferia o envio e passou na frente do gatilho do pagamento
  (loja-preco.teste.ts pegou: mensagem trocada). Corrigido como acima.
- O CI (parte 1) pegou o inventário dos gatilhos adiados de `senha-do-dia.teste.ts` (a senha do balcão tem de ser a última e
  todos os adiados da rodada no mesmo evento): o da rodada passou a `INSERT OR UPDATE OF estado` e o inventário ganhou os
  dois da 0182 (só leem, só para a loja). Esse arquivo não estava na minha lista local; rodado depois, verde.
- A primeira sabotagem S1 estava errada (deixava uma condição de pé) e ficou verde; refeita, ficou vermelha.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
teste-idempotencia-estoque, migracao-segura, checklist-pr.
