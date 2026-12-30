# 30/12/2026: preço do cartão com a escolha obrigatória (`menorPrecoAVenda`)

Branch `feat/cartao-menor-preco`, sem migração. Pedido do coordenador (fila "depois do 696").

- A conta do vídeo do pendrive (`precoParaOPendrive`) virou `menorPrecoAVenda` em `packages/dominio/src/cardapio-comum.ts` (sem
  banco, serve ao navegador). O pendrive chama ela; teste compara com a conta de antes congelada em 2.000 itens gerados.
- `precoDoCartao`: o preço do cartão. Sem escolha à venda: o preço base e "a partir de" (hipótese do coordenador, adendo na 0021).
- Usado nos cartões da loja online (`Loja.tsx`), da mesa (`Mesa.tsx`) e do totem (cardápio, atalhos, "Combina com", folha e fotos
  do descanso). No totem o servidor calcula e manda `cartao` em cada item do cardápio (as telas e a fonte do totem não importam o
  domínio, regra de `telas.teste.ts`); a tela ganhou `precoNoCartaoCentavos` (o `precoCentavos` segue o base, de onde a tela do
  produto soma). O servidor imitado dos testes de tela usa a mesma conta.
- Saiu `aPartirDeNoServidor` (totem), que só olhava tamanho e combo. O servidor de antes, sem `cartao`, ainda mostra "a partir de"
  para tamanho e combo (L2 da revisão).
- Revisão do PR 751 (B1): nas telas do público cada adicional obrigatório conta uma vez (`precoDoCartao` com `menorPreco` de
  vezes 1); o pendrive segue com o `maximoPorItem`. Teste de força bruta (4.000 produtos sorteados: o cartão é o mínimo que a
  tela deixa montar) e sabotagem vermelha. L1 (disponibilidade com mínimo maior que as opções à venda) vai no PR seguinte.
- Testes: unidade (dominio), tela do totem (servidor imitado) e tela da loja (grupo obrigatório de exemplo na Coxinha, desativado
  no fim). Sabotagem: o cartão com o preço base fica vermelho.
