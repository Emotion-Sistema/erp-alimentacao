# 30/12/2026: grupo obrigatório com mínimo maior que as opções à venda esgota o produto (RC-09)

Branch `fix/disponibilidade-minimo-do-grupo`, sem migração (L1 da revisão do PR 751).

- `disponibilidade.ts` (`dosGrupos`): grupo obrigatório com mínimo N e menos de N opções à venda (com estoque ou sem ficha que
  limite) deixa o produto esgotado em todos os canais. Antes ele ficava "disponível" e ninguém conseguia montar.
- Frase "o selo de esgotado diz o resto" trocada na 0021 e no comentário do `precoDoCartao`.
- Teste novo em `disponibilidade.teste.ts` (mínimo 2 com 1 opção à venda: esgotado na loja e no delivery; com 2, volta). O teste
  do pendrive "sem escolha" mudou: o produto agora esgota e não conta mais como "sem escolha". Sabotagem vermelha e desfeita.
