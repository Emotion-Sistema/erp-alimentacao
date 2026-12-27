# 27/12/2026: teste do batimento perto da meia-noite (tot-a9)

Branch `fix/teste-batimento-meia-noite`. Só teste; nenhuma regra mudou.

- **Causa:** `totens-batimento.teste.ts`, "o worker roda a vigia sem instante". A vigia sem instante usa a hora do banco e o teste põe o
  pareamento 5 minutos antes. Nos 5 primeiros minutos depois da meia-noite da loja, o pareamento cai no dia anterior e o texto do alerta
  diz, certo, "ontem às 23:59" (`quandoNaLoja`); o teste esperava "às ". Falhou no CI do PR 651 às 03h04 UTC (00h04 em São Paulo).
- **Reproduzido:** com o pareamento empurrado para antes da meia-noite da loja, o teste antigo fica vermelho com "ontem às 23:59".
- **Correção (como o PR 648 no carrinho):** só neste teste, a unidade vai para um fuso de verdade em que agora é entre 6h e 18h, e volta no
  fim. O teste agora exige o texto exato "às HH:MM." com a hora do pareamento nesse fuso (mais forte que antes). Sabotagem (o mesmo dia dizendo
  "ontem às"): vermelha.
- **Outros testes:** procurei "há N minutos" + hora formatada. `potes-de-sorvete` sempre escreve "às HH:MM" (sem "ontem"); os de
  `caixa-resumo-atrasado`, `relatorio-vendas` e o resto do batimento usam instantes fixos; `acessos-revisao` (fim do turno daqui a 3 h)
  confere a diferença em minutos, não o texto. Nenhum outro com o mesmo risco.
