# 26/12/2026: totem, "repetir o último pedido" (T3b parte 2c, tarefa A9)

Branch `feat/totem-repetir-ultimo`, migração **0160**, hipóteses **H230 a H236** (adendo no fim da 0066). PR ainda NÃO aberto:
o coordenador pediu para esperar a faxina em `apps/totem` e fazer o merge da main antes de abrir.

- Depois do "Sou eu", o cardápio mostra "Ana, repetir seu último pedido?" (protótipo). Tocar põe no carrinho o que está à venda
  e diz o que não entrou; o "Revisar" normal dá o preço de hoje.
- Banco: `totem_conta_ultimo_pedido(token)`, só do `erp_totem`, só para a conexão confirmada daquele totem; devolve produto,
  nome, quantidade e escolha (sem preço, observação, prêmio, conta, pedido ou data).
- Domínio: `packages/dominio/src/totem-repetir.ts` usa `conferirItensDoCarrinho` (ponto "totem"): quando o PR 622 (regra das 3)
  entrar, o repetir já respeita a regra sem mudança. Conferir depois do merge.
- Rota em arquivo próprio `apps/totem/servidor/rotas-repetir.ts`; `rotas.ts` só ganhou `totemDoCookie` e `banco` exportados.
  O teste de estrutura (`telas.teste.ts`) agora confere também as `rotas-<assunto>.ts`.
- Testes: `totem-repetir.teste.ts` (6, PostgreSQL real, papéis reais), `rotas-repetir.teste.ts` (4), `fonte-servidor-repetir`
  (2), `migracao-0160` (1), `repetir.spec.ts` (3, tela 1080x1920). Sabotagens vermelhas: sem conferir a conexão, sem exigir o
  pagamento, observação na resposta do banco, sem conferir o que está à venda, sem o limite da rota.
- Ajuste antes do revisor (pedido do coordenador): a H230 passou a valer só para o pedido que a pessoa fez com a conta (app e
  totem); a comanda de mesa com a conta do Clube saiu da função da 0160. Teste: a comanda mais recente não é repetida.
- 2ª rodada (revisão reprovou só por falta de testes): testes novos de estorno do caixa, loja_pagamento estornado, pedido
  cancelado, item cancelado em parte e por inteiro, pedido com tudo cancelado (pulado, L2), prêmio do Clube, envio por partes,
  pedido do app com a conta e produto fora do cardápio sem nome (L1). Sabotagem de cada linha da 0160: 8 de 8 vermelhas.
  L3 (pagamento parcial conta) na H231; L4 (`vezDaConta` no contexto); L5 (adicional sem grupo não entra); L6 (comentários da
  regra das 3: "quando o 622 entrar"); L7 (tela: depois de Sair e da inatividade a lista some).
- `telas.teste.ts` no PADRÃO ÚNICO (cópia da referência da vitrine, só a linha `rotas-repetir.ts`, porta `exigirTotem(`).
  `rotas.ts` voltou a ser igual ao da main: a rota do repetir confere o totem sozinha (como a da vitrine).
- `infra/homologacao/ensaio-local.sh`: as duas funções novas nas listas exatas (totem; gestão e worker sem elas).
- 3ª rodada: o limite "sem cookie" é o mesmo das outras rotas (`limitarSemTotem`, exportada de `rotas.ts` igual à branch
  `feat/totem-chamar-atendente` b2a78885); teste: o cardápio e o repetir somam no mesmo limite por IP (sabotagem vermelha).
- Aprovado no 116f51e3; depois, o teste do L1 para a escolha antiga inválida ("tortos") no produto desativado (sabotagem do
  filtro `p.ativo AND c.ativo` de `nomesDoCardapio`: vermelha).
- 27/12, depois da faxina: merge da main. O `vezDaConta`, o `repetido` e o `repetirItens` foram para `app/partes/conta.ts`
  (Totem.tsx só dá a chave das linhas e zera o `repetido` no pedido novo); a resposta da rota tem tipo em `servidor/formato.ts`
  (`RepeticaoNaResposta`), lido pela fonte real. O servidor imitado dos testes de tela ganhou `conta/repetir` (sem ele, a
  conta conectada quebrava 13 testes do desconto). Teste de tela novo: o total cobrado é o que a pessoa viu depois de repetir.

