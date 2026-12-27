# 2026-12-26: falha solta do loja-acompanhar.spec.ts ("conta entra em OUTRA aba")

- Assunto: no CI do PR 636 (head e101fb81, "Testes de tela (3)"), `page.evaluate: Execution context was destroyed` em
  `perguntar-de-novo.ts:15`, chamado do teste "conta entra em OUTRA aba e esta paga". Branch `fix/teste-acompanhar-outra-aba`,
  worktree `/home/user/wt-outraaba`, banco `erp_outraaba_teste`. Só teste e cérebro.

## Causa (confirmada)
- O "Sair" na aba 2 sobe a geração do aparelho duas vezes (`limparDadosDaConta` antes e depois do servidor, `Conta.tsx`),
  e a aba 1 recarrega uma ou duas vezes (`vigiarAparelho`, `guardados.ts`). O teste seguia logo depois de "Você saiu..." e
  lia a aba 1 (`guardados(page)` e o `perguntarDeNovo`) no meio da segunda recarga.
- Medido com marcas de tempo: depois do clique, a aba 1 navegou duas vezes (aos 87 e 119 ms; o `guardados(page)` terminou
  aos 119 ms, no mesmo instante da 2ª navegação).
- Reproduzido: o teste de antes, 30 vezes com 8 processos de CPU a mais: 1 falha, com o mesmo erro e a mesma linha do CI.

## Correção (só o teste)
- As conferências do que está guardado no aparelho leem pela aba 2 (o mesmo armazenamento das duas abas; ela não recarrega).
- O `perguntarDeNovo` da aba 1 vai dentro de `expect(...).toPass(...)`: se uma recarga interromper as duas leituras, elas
  são feitas de novo, inteiras, no documento novo; um erro de verdade (status diferente de 200) falha sempre.
- Com a correção: 30 de 30 nas mesmas condições; o arquivo inteiro, 17 de 17.
- Tentado e descartado: esperar um documento "que começou com a geração de agora" (marcada por `addInitScript`). Não serve:
  a recarga explícita às vezes falha ("Not attached to an active page") e o documento novo pode ler o `localStorage` ainda com
  a geração antiga (a sincronização entre abas leva um instante), então às vezes nunca chegava.
- `perguntarDeNovo` não mudou: nos outros usos (entregas, loja-avisos, mesa-qr, retiradas) não há recarga esperada no meio.

## 👉 Ficou para o responsável
- Nada desta vez.
