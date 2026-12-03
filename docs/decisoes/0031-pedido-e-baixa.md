# 0031: pedido e baixa única (E11, RC-01)

- Data: 03/12/2026
- Status: aceita (ok do responsável para iniciar a E11 e respostas em 03/12/2026)
- Assunto da sessão: E11 pedido e baixa

## Contexto
O RC-01 é a condição de aceite da primeira versão: todo pedido chega sozinho à produção e baixa o
estoque pela ficha técnica, uma única vez, na mesma transação do pedido e do evento outbox. Já existe:
`consumirNaTransacao` (E09, sai do em uso e traz do guardado sozinho, com chave contra repetição),
`consumoDaFicha` (E08, fração exata por unidade vendida; ficha com pendência não baixa),
`calcularPrecoDoItem` (decisão 0021, o servidor relê preço, tamanho, adicionais e combo) e os tipos
de produção (decisão 0017, cada produto vai para a tela do seu tipo; combo não tem tipo, cada opção
vai para a tela da sua). O RC-20 (ideia nº 11) pede que o pedido já nasça com comanda e rodada.
As telas (atendente, produção) são da E13 e da E14; a E11 é a regra no servidor, testada contra
PostgreSQL real.

## Decisão
A E11 sai em partes, cada uma com revisor:

**Parte 1, enviar para a produção (migração 0031):**
1. **Pedido = a comanda** (mesa, balcão, retirada; delivery próprio vem na E26 com pagamento
   online). Nasce aberto, com unidade, tipo, mesa (código do mapa de mesas) e quem abriu. Uma mesa
   tem no máximo um pedido aberto (garantido no "abrir", sob a trava da mesa); a mesa tem de
   existir no mapa da loja.
2. **Rodada** = um envio para a produção. Estados do RC-20: aberta -> cliente encerrou -> em
   conferência -> enviada (ou volta para aberta). Só a rodada aberta recebe ou perde itens. Um pedido
   tem no máximo uma rodada aberta.
3. **Item**: produto, quantidade, escolhas (tamanho, adicionais, opções do combo), observação,
   origem (atendente ou cliente pelo QR, com o rótulo do cliente) e quem lançou. Na rodada aberta é
   rascunho: não reserva nem baixa.
4. **Enviar a rodada** (`enviarRodada`, ação `pedidos.lancar`) é a única passagem para a produção,
   numa transação só: trava a rodada; relê preço de cada item no servidor e grava o preço aplicado;
   monta o consumo (ficha do tamanho ou do produto, mais a de cada adicional; no combo, a do produto
   de cada opção) e multiplica pela quantidade em fração exata; chama `consumirNaTransacao` uma vez,
   com a chave `pedido_rodada:<id>`; grava o detalhamento por item e a versão da ficha usada; cria um
   ticket por tipo de produção; grava um evento na outbox por ticket; marca a rodada como enviada.
   Se qualquer passo falha, nada é gravado.
5. **Repetição:** enviar de novo a rodada já enviada devolve o mesmo resultado (mesmo pedido, mesmos
   tickets), sem nova baixa nem novo ticket, venha de quem vier (dois toques, dois aparelhos).
6. **Item sem ficha ou com ficha pendente** (confirmado pelo responsável em 03/12/2026): vai para a produção e não baixa
   estoque; o detalhamento registra "sem baixa: ficha pendente" para o relatório de teórico x contado.
   Motivo: as fichas reais entraram com pendências (decisão 0025) e a cozinha não pode parar por isso.
7. **Falta de saldo:** como manda o RC-01, não envia; diz quais ingredientes faltam (sem dizer quanto
   há a quem não é da gestão, regra da contagem cega). **Vender sem saldo** (responsável, 03/12/2026):
   o supervisor ou o gerente libera na hora, com a senha dele; o sistema baixa o que há e registra o
   que faltou (aparece na contagem). Entra na parte 3.

8. **Detalhes (revisão de 03/12/2026):** o consumo soma por ingrediente/preparo e área antes da baixa
   (mesa grande cabe num lançamento); o que arredonda para zero fica só no detalhamento; adicional sem
   ficha também é registrado ("sem ficha"); a recusa por falta de saldo vai para a auditoria; toda
   rodada enviada gera o evento `pedido.rodada_enviada` (mesmo sem ticket); o banco recusa item, ticket
   ou detalhamento numa rodada já enviada; a mesa tem de existir no mapa da loja.
9. **Hipóteses (reversíveis):** o servidor aceita enviar a rodada em qualquer estado não enviado (a
   conferência com o cliente do RC-20 é exigida pela tela na E13); a mensagem de falta diz quanto o
   pedido precisa (variando o pedido daria para aproximar o saldo: aceito, cada recusa fica na auditoria).

**Parte 2, entrega à produção:** o worker lê a outbox e entrega os tickets; repete com o mesmo
identificador; alerta o supervisor se o terminal não confirma; recuperação depois de queda (critério 5).

**Parte 3, alterar e cancelar:** nova revisão com movimentos só pela diferença; cancelamento antes e
depois do preparo (compensatório; perda física separada do estorno); vender sem saldo autorizado.

**Parte 4, reserva** (pedido aguardando pagamento online, com prazo): L = F - B - R, com os
exemplos numéricos do RC-01 como testes.

## Alternativas descartadas
- Baixa no início do preparo: o RC-01 pede na liberação (pendência 6 só se o responsável decidir).
- Pedido e comanda separados: o RC-20 trata a mesa como uma conta com várias rodadas; um pedido por
  comanda simplifica a conta dividida (E17).
- Recusar item com ficha pendente: travaria a venda enquanto as fichas reais não estão completas.

## Consequências
- A E13 liga as telas já prontas (Mesas, Novo pedido) nestas funções; a E14 lê os tickets.
- O relatório de teórico x contado passa a ter a lista do que saiu sem baixa.
- Disponibilidade (o que pode ser vendido) é da E12; até lá o envio confere só o saldo.

## Critério de aceite e evidência
Testes contra PostgreSQL real dos critérios 1 a 7 do RC-01, por parte: pedido com itens de três
setores (tickets certos, baixa pela versão da ficha); exemplos numéricos do RC-01; última porção
disputada por envios simultâneos; o mesmo envio repetido gera uma baixa e um ticket; preparo
intermediário, adicionais e passagem do guardado com unidades e custo certos.
