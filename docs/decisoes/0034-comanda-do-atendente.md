# 0034: comanda no aparelho do atendente (E13)

- Data: 03/12/2026
- Status: aceita (ok do responsável em 03/12/2026: "Faça E13 completa agora mesmo")
- Assunto da sessão: E13 aplicativo do atendente

## Contexto
A E11 deixou pronta no servidor a regra do pedido (abrir, lançar, tirar, enviar com baixa única,
reserva, venda sem saldo liberada, cancelar item enviado), sem nenhuma tela. A E12 deixou o cardápio
com a situação de venda. A E13 liga isso no aparelho do atendente (roteiro: "Mesas, comanda virtual,
lançar pedido, tudo junto ou por partes, alterar pedido"; pronto quando "pedido lançado no aparelho
chega ao servidor uma única vez"), mais os critérios do RC-20 (comanda pelo QR da mesa) e da decisão
0011 (alterar com motivo e aviso). Dividida em 3 partes: (1) comanda gravada pelo atendente;
(2) alterar pedido; (3) comanda pelo QR da mesa.

## Decisão: parte 1, comanda gravada (migração 0037)
1. **Grava a cada toque.** O pedido nasce no primeiro item (mesa, balcão ou retirada); cada item vai
   para a rodada aberta no servidor. Não existe "comanda só na tela": o que está na comanda e não foi
   enviado fica guardado (é o "guardar sem enviar"), e qualquer aparelho da loja vê a mesma comanda.
2. **Uma vez só, mesmo com internet ruim.** Abrir e lançar levam uma chave criada uma vez por ação;
   sem resposta, o aparelho repete a MESMA chamada (até 3 vezes) e o servidor devolve o que já gravou.
   Mudar quantidade e observação manda o valor final (`mudarItem`), então repetir não soma; a tela manda
   junto de quanto partiu (`de`) e, se outro aparelho mudou no meio, o servidor recusa para conferir
   (o "–" do último não apaga o que outro aparelho aumentou). Limite conhecido: dois aparelhos que viam
   a mesma quantidade e tocam "+" ao mesmo tempo pedem o mesmo valor final, e isso conta como um toque
   só (é o que torna a repetição pela internet segura); a comanda atualiza e a pessoa vê. Aumentar a quantidade passa pela mesma conferência de venda
   do lançamento (horário, "acabou"). Enviar é
   seguro de repetir pela própria rodada (já era, E11). Testado com chamadas simultâneas.
3. **Produto simples soma na mesma linha**; produto com tamanho, adicionais ou combo abre a janela de
   escolher (o obrigatório trava o botão; o preço mostrado é estimativa, o servidor confere e grava o
   dele no envio). O cardápio (`GET /api/cardapio`) passa a trazer as escolhas: nomes, preços da loja e
   o que está esgotado; nada de delivery, ficha ou custo.
4. **Observação por item** (vai para o ticket da cozinha). A observação geral do pedido saiu.
5. **Enviar tudo ou por partes.** Cada item da comanda aberta tem "Enviar agora" (marcado). Desmarcado,
   ele fica para depois: na transação do envio o item sai da rodada enviada e volta, igual (mesmo autor,
   hora, cliente, escolha e observação), na rodada seguinte, como cópia que aponta para o original
   (`pedido_item.veio_de`). A rodada enviada guarda só o que foi. Falhou o envio, nada muda.
   A tela sempre manda a lista do que mostra: item lançado por outro aparelho depois da última
   atualização não vai sem ser visto. Se a rodada já foi enviada, o servidor só responde "enviado" se
   tudo o que foi pedido agora foi junto; senão responde "a comanda mudou, confira" (dois aparelhos
   enviando partes diferentes ao mesmo tempo nunca ouvem "enviado" por um item que ficou para trás).
   Mexer (mudar ou tirar) pelo id antigo do item que ficou para depois mexe na cópia. Para relatório:
   o original tem `removido_por` de quem enviou; o que tem cópia (`veio_de`) não foi "tirado".
6. **Falta de saldo:** a tela mostra o motivo e, na loja, pede login e senha do supervisor ou do
   gerente para liberar (regra da E11, decisão 0031).
7. **Balcão e retirada:** "Nome para chamar" (obrigatório na retirada, opcional no balcão; mesa não leva
   nome). Título do pedido: "Mesa 5", "Balcão: Ana", "Retirada: João", "Balcão 123".
8. **Quem vê:** quem lança (pedidos.lancar) vê qualquer comanda ABERTA da sua loja (qualquer atendente
   atende qualquer mesa); quem vê todos (supervisor, caixa) vê também as fechadas. "Meus pedidos" traz,
   para o atendente, os pedidos que ele abriu ou em que lançou; para quem vê todos, todos (a aba pede
   `pedidos.lancar`, para o supervisor entrar; os totais descontam o que foi cancelado). Outra
   unidade responde "não encontrado".
9. **Mesas:** o mapa mostra Ocupada quando a mesa tem comanda aberta, com o tempo desde que abriu, e se
   atualiza a cada 15 s; o popup diz quantos itens estão na cozinha e quantos sem enviar e leva à
   comanda. "Pedindo a conta" chega com o caixa (E17).
10. **Taxa de serviço** (resposta de 25/11/2026: a casa não cobra, mas o sistema deixa ligar):
    configuração por loja (`pedido_servico_config`, histórico; vale a última), de 0 a 20%, só na mesa.
    O pedido grava a taxa de quando abriu (`pedido.servico_porcento`); mudar a taxa não mexe em pedido
    aberto. Hipótese: só dono e administrador mudam (`configuracao.gerenciar`), em Atendimento, Meus
    pedidos. O valor do serviço é arredondado ao centavo sobre o total dos itens.
11. **Atualização:** comanda a cada 10 s, cardápio a cada 30 s, mapa e lista a cada 15 s. O tempo real
    de verdade (2 s, RC-20) vem com a parte 3.

## Decisão: parte 2, alterar pedido (migração 0038; decisão 0011)
1. **Alterar = tirar o que já foi para a cozinha.** Botão "Alterar" no item enviado: quantas unidades,
   o motivo (Lançado errado, Cliente trocou ou Outro motivo, que pede o texto), se a cozinha já começou
   (não: volta ao estoque; sim: vira perda) e um detalhe opcional. Para trocar, tira e lança o novo. A
   regra de estoque e o histórico são os da E11 (`cancelarItemEnviado`, compensatório, nada apagado);
   o tipo do motivo fica em `pedido_item_cancelamento.motivo_tipo`.
2. **Atendente só altera o próprio:** o pedido que abriu ou o item que lançou. Supervisor, gerente,
   dono e administrador alteram qualquer um. A recusa fica na auditoria.
3. **Aviso aos supervisores** a cada alteração: quem, qual pedido, o quê, estoque ou perda e o motivo.
4. **Aba "Alterações de pedidos"** em Gestão (quem vê a auditoria: dono, administrador, gerente geral):
   cada item tirado nos últimos 7, 30 ou 90 dias, com chips pelo motivo, busca, valor e quanto virou perda.
5. **Desistir da comanda:** só quando nada foi para a cozinha (não há baixa nem conta), só na loja e só
   quem abriu a comanda (ou quem vê todos: supervisor, gerente); fecha o pedido como cancelado, com
   autor e hora. Depois de enviar, só o caixa fecha. O motivo do alterar é obrigatório no servidor.
6. **Pedido fechado no meio:** toda ação trava o pedido e só DEPOIS confere se ele tem fim, em outra
   consulta; assim um envio que esperava a trava enquanto outro aparelho desistia vê o pedido fechado e
   recusa (nunca vai para a cozinha um pedido cancelado). Testado com desistir, enviar e lançar juntos.

## Consequências
- A tela Produção ainda não mostra os pedidos enviados: isso é a E14 (o ticket e a outbox já nascem).
- Testes de tela que lançam abrem a loja o dia todo durante o arquivo (o horário volta no fim) e fecham
  os pedidos abertos antes de cada teste.
- Rotas novas: `GET/POST /api/pedidos`, `GET /api/pedidos/comanda`, `/mesa`, `/mesas`,
  `POST /api/pedidos/itens`, `/itens/mudar`, `/itens/tirar`, `/enviar`, `GET/POST /api/pedidos/servico`,
  todas na matriz de cargos pela API. Parte 2: `POST /api/pedidos/itens/alterar`, `/desistir` e
  `GET /api/pedidos/alteracoes`.
