# 2026-12-26: "totem sem sinal" do worker perto da meia-noite da loja

- Assunto: no CI do PR 650 (02:58 UTC = 23:58 na loja), `packages/dominio/testes/totens-batimento.teste.ts`, "o worker (papel
  erp_worker) roda a vigia sem instante", falhou: o texto veio com "desde o pareamento, ontem às 23:57" e o teste esperava
  "desde o pareamento, às ". Branch `fix/teste-totem-sem-sinal-meia-noite`, worktree `/home/user/wt-totemsinal`, banco
  `erp_totemsinal_teste`. Só teste e cérebro.

## Causa
- O teste usa o relógio de verdade: pareado "há 5 minutos". Logo depois da meia-noite da loja, o pareamento foi ontem e o
  texto diz, certo, "ontem às 23:5x" (a conta de hoje/ontem/data tem teste próprio, `quandoNaLoja`).
- Reproduzido sem depender da hora: com o pareamento às 23:57 de ontem (no fuso da loja), o teste antigo falha com o mesmo
  texto do CI; com a correção, passa.

## Correção
- A conferência aceita "às HH:MM." e "ontem às HH:MM." (o resto do texto igual). O arquivo inteiro: 22 de 22.

## Na mesma rodada do CI do PR 650 (não corrigido aqui)
- `acompanhe.teste.ts` ("sem senha do dia..."): a main ficou vermelha com o PR 624 (senha do dia no balcão) junto do 627; o
  PR 649 (`fix/acompanhe-com-senha-do-balcao`) corrige.

## 👉 Ficou para o responsável
- Nada desta vez.
