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
