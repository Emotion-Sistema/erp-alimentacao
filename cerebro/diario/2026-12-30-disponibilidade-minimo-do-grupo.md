# 30/12/2026: grupo obrigatório com mínimo maior que as opções à venda esgota o produto (RC-09)

Branch `fix/disponibilidade-minimo-do-grupo`, sem migração (L1 da revisão do PR 751).

- `disponibilidade.ts` (`dosGrupos`): grupo obrigatório com mínimo N e menos de N opções à venda (com estoque ou sem ficha que
  limite) deixa o produto esgotado em todos os canais. Antes ele ficava "disponível" e ninguém conseguia montar.
- Frase "o selo de esgotado diz o resto" trocada na 0021 e no comentário do `precoDoCartao`.
- Teste novo em `disponibilidade.teste.ts` (mínimo 2 com 1 opção à venda: esgotado na loja e no delivery; com 2, volta). O teste
  do pendrive "sem escolha" mudou: o produto agora esgota e não conta mais como "sem escolha". Sabotagem vermelha e desfeita.

## Revisão do PR 758 (reprovado; corrigido no mesmo PR, decisões do coordenador)
- B1: o balcão perdia a venda de 2x o Arroz. Agora a regra é por canal: `calcularDisponibilidade(..., { cadaAdicionalUmaVez })` e
  `cardapioDaUnidade(..., { cadaAdicionalUmaVez })`. Uma vez: loja online, delivery, mesa (as duas chamadas: domínio e servidor da
  loja), totem, site, prêmios do Clube, carrinho. Repete: balcão (Novo pedido), pendrive, painel da produção e a lista de produtos no
  canal loja.
- L1: `porcoesDoGrupo` (a N-ésima melhor "vez"): últimas unidades e regra das 3 certas.
- Testes: os 2 casos (caso 1: só o A "até 2 vezes"; caso 2: A 10 e B 3 porções) em cada canal, pelas funções de cada um
  (`cardapioParaLancar`, `cardapioOnline`, `cardapioDoTotem`, `verMesaPublica`, `produtosParaOPendrive`, `atualizarVitrine`), e a
  conta pura. Três sabotagens, vermelhas e desfeitas.

## 2ª revisão do PR 758 (reprovado; corrigido no mesmo PR)
- B1: a opção do combo usava a situação do lanche sozinho (com os grupos dele). Agora `situacaoNoCombo` (só a ficha, o "acabou" e o
  horário), no cardápio (`cardapio.ts`) e no carrinho (`carrinho-itens.ts`: a conferência do Pagar da loja online e do totem).
  Testes do lanche dos 2 molhos dentro de um combo no balcão, na loja online (com a revisão), no totem (podePagar) e na mesa; duas
  sabotagens. L1: comentário no lugar. L2: anotado na 0021 que a conta é cautelosa. Merge da main.
- 3ª revisão (aprovado; L1 no mesmo branch): teste em `regra-das-3.teste.ts` com o combo (3 coxinhas, N = 3, o combo em outra
  categoria: a avulsa esgota no app e no totem; o combo e a opção vendem; o Pagar de 3 combos no totem passa e esgota o combo) e
  sabotagem vermelha. Na 0021 e na H162 da 0066: a opção do combo vende abaixo de N e só para no estoque zero.

