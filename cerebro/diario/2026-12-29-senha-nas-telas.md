# 2026-12-29: senha do balcão nas telas da gestão (plano da senha para todos, PR 2)

- Assunto: item 10 da lista do dia; PR 2 do `cerebro/frentes/plano-senha-para-todos.md`. Branch `feat/g8-senha-nas-telas`, sem migração.
- Domínio: a senha do dia (`pedido_senha`, pela chave) entra na MESMA consulta da lista em `listarPedidosAbertos` (Meus pedidos)
  e em `painelDeContas` (Receber do caixa), pelo `SENHA_DO_PEDIDO` de `pedido-origem.ts` (o mesmo do Histórico). Campo novo
  `senha` (texto "047" ou nulo) em `PedidoAbertoDaLista` e `ContaNoPainel`. A comanda da gestão (`verPedido`) virou
  `ComandaDaGestao` (= `ComandaDoPedido` + `senha`), lida depois da conferência de quem pede; a página da mesa (RC-20,
  `montarComanda` sem ator) continua sem a senha.
- Telas: coluna "Senha" (algarismos, "—" sem senha) em Meus pedidos e no Receber, como no Histórico; no celular, ", senha 047"
  no cartão de Meus pedidos e "Senha 047, total ..." no cartão do caixa; a busca acha pela senha. No Novo pedido, depois do
  envio, o bloco "Senha 047" com o botão "Imprimir senha" ao lado (um só, como na janela da conta do caixa); o botão agora
  aparece só quando o servidor diz que há senha (antes, pelo envio; o balcão de antes da 0155 mostrava o botão e o papel recusava).
- Testes: `packages/dominio/testes/senha-nas-listas.teste.ts` (PostgreSQL real; 2 sabotagens vermelhas: senha nula na lista;
  consulta por conta no painel) e `caixa-painel-lote` com a senha na referência; tela `senha-nas-telas.spec.ts` nos 3 tamanhos.
