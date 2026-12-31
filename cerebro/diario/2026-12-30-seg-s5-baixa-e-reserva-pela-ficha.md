# 2026-12-30: a baixa e a reserva da loja conferidas pela ficha técnica (Segurança S5)

- Assunto: fechar os limites L1 e L2 da S4 (revisão do PR 760). A loja (`erp_loja`) só mexia no estoque do próprio pedido
  online, mas podia reservar a mais (o balcão parava de vender o item por até 1 hora), baixar zero (o pedido ia para a cozinha
  sem baixar) ou baixar a mais. RC-01 e RC-09.
- Branch / PR: `fix/seg-s5-baixa-e-reserva-pela-ficha`, da main com o PR 760 (0208). Migração 0211 (reservada; livre: as mais
  altas em outros branches são a 0209 e a 0210; não depende delas, só da 0078 e da 0208).

## O que foi feito
- Migração 0211:
  - `loja_consumo_da_rodada` faz no banco a mesma conta da baixa do código (montarConsumo, consumosDasFichas, analisarFichas):
    as partes e o combo, os adicionais, a ficha do tamanho ou a do produto, a ficha pendente, o consumo direto dividido pelo
    rendimento, as áreas, a fração exata e o arredondamento meio para cima;
  - dois gatilhos adiados só para a loja: a reserva tem de ser exatamente a conta; a rodada que a loja manda para a cozinha tem
    de ter exatamente essa saída na baixa (sem nada a baixar, sem baixa).
- `senha-do-dia.teste.ts`: o inventário dos adiados da rodada com o novo (mesmo evento, antes da senha).
- Adendo S5 na 0059 (com as hipóteses S5-H1 e S5-H2 e os limites).

## Testes
- Novos: `loja-baixa-e-reserva-pela-ficha.teste.ts` (20) e `migracao-0211.teste.ts`.
- A "loja invadida" é uma conexão do próprio papel da loja que reescreve o texto do que o código lê das fichas. Assim o
  "Pagar" de verdade grava, consistente, a reserva ou a baixa errada (x50, zero, x2, x0,5, ou a ficha pendente lida como
  completa). Tudo foi recusado. Sem reescrever, a mesma conexão passa.
- Caminhos da loja: 131 arquivos e 2192 testes verdes na base antiga; 135 arquivos e 2203 testes verdes na main com o 760. Cobrem cartão, convênio com combo e tamanhos, Clube com a
  troca de pontos, mesa, entregas e totem.
- Sabotagens: 16, todas vermelhas no fim. Três precisaram de reforço no teste: a soma das frações (entrou 1/3 + 1/2) e a
  conferência nos dois sentidos (entrou o item que a ficha não pede).

## Decisões (e por quê)
- A conta no banco (e não um resumo gravado pela loja): o que a loja grava não vale como prova. Segui o molde da 0078, que já
  refaz o preço no banco, e usei a própria `loja_preco_do_item` para conferir a escolha.
- A ficha de AGORA (S5-H1): salvar uma ficha no meio de um "Pagar" pode recusá-lo (raro, visível, sem gravar nada).

## Revisão do PR 764 (aprovado; ajustes antes de juntar)
- **L3:** o arredondamento ficou numa função só, com `div` e vezes 0,0001. O `floor(x / y)` errava com denominador enorme e o
  `/ 10000` cortava as casas. Achei o segundo pelo teste das 500 frações.
- **L1:** `montarConsumo` foi exportada, e entrou o teste sorteado de 200 rodadas (semente fixa). Com o combo sem tipo de
  produção (o cadastro exige), o caso "pela área do item" é o do adicional no combo, pela área da parte.
- **L2 e S5-H1:** o "Pagar" tenta mais uma vez sozinho. Se falhar de novo, o cliente recebe a frase, a gerência recebe o alerta
  (tipo novo nos avisos da loja) e nada é gravado.
- 9 sabotagens novas, todas vermelhas.
- Caminhos da loja na main de agora: 141 arquivos e 2264 testes, verdes, menos um, que não é da S5. O
  `pedidos-historico` "mesa: pelo número da mesa" procurava mesa livre esperando erro, mas o abrir devolve o pedido que já está
  aberto (`jaAberto`). Com um pedido de mesa deixado aberto por outro arquivo (no banco: pedido aberto 2 minutos antes, com
  outra "Lia"), a linha do tempo trazia os celulares dele. Consertado no teste: a mesa já aberta fica de fora.

## Pendências
- O totem reserva pelo código no papel dele, sem a 0211.
- O detalhamento do consumo (`pedido_item_consumo`) da loja sem conferência contra a ficha (o cancelamento usa).
- Mudar a regra da baixa no código pede mudar a função do banco numa migração nova (S5-H2).
