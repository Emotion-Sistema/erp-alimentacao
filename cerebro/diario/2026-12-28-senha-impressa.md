# 2026-12-28: o papel da senha do balcão em 80 mm (plano da senha para todos, PR 9)

- Branch `feat/senha-impressa-balcao` (worktree `/home/user/wt-senha-impressa`), sem migração. Adendo na 0077 (H17 a H20).
- Feito: `senhaParaImprimir` (domínio, só lê; auditoria por impressão), rota `GET /api/pedidos/senha`, página sem casca
  `/imprimir-senha` (80 mm, abre a impressão sozinha uma vez), botão "Imprimir senha" no Novo pedido (balcão ou retirada já
  enviado) e na conta do caixa (a `verConta` traz a `senha`). Linha 72 no inventário da 0042.
- Testes: `packages/dominio/testes/senha-impressa.teste.ts` (5, PostgreSQL real; reimpressão em sequência e 6 juntas sem ticket,
  baixa, rodada, outbox nem senha a mais; sabotagens: tirar a guarda do pedido fechado e trocar a chave do link, vermelhas e
  desfeitas); matriz da API e inventário das telas; tela `senha-impressa.spec.ts` (foto e PDF de 80 mm; a cozinha recebe 403).
- Limite: testado só pela impressão do Chrome em PDF de 80 mm; a impressora térmica da loja precisa ser conferida pelo
  responsável (passo a passo do Chrome no adendo da 0077).
- Fica para depois: impressão automática (H18); a senha visível nas outras telas do balcão (PR 2 do plano).
