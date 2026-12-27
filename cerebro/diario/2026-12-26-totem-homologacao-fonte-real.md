# 26/12/2026: totem da homologação com a fonte real (tot-a1)

Branch `feat/totem-homologacao-fonte-real`. Hipóteses H200 a H204 no adendo da 0066 (para o "ok").
- **Montagem:** `infra/homologacao/Dockerfile` ganhou `ARG TOTEM_FONTE=servidor` e `RUN NEXT_PUBLIC_TOTEM_FONTE="$TOTEM_FONTE" pnpm build`.
  O `compose.yml` não define a variável de propósito (o Next a fixa no build; só o comentário mudou). Só o totem lê a variável.
- **Conferência:** `<meta name="erp-totem-fonte">` no cabeçalho do totem (`fonte/montagem.ts`); o `ensaio-local.sh` exige `servidor`
  e confere que `/api/totem/cardapio` sem aparelho dá 401.
- **TV e Acompanhe:** não leem a chave (sempre de exemplo) até o PR da TV (H202). Não mexi.
- **Tela final (H200):** na fonte real, sem imagem do servidor não há QR (nunca o desenho de exemplo) e somem WhatsApp, e-mail e
  imprimir. A fictícia segue igual.
- **Testado na sessão:** `next build` do totem com `NEXT_PUBLIC_TOTEM_FONTE=servidor` (cabeçalho `servidor`; a página sem `?fonte=`
  chama `/api/totem/cardapio` e mostra "fora do ar" sem banco); testes de tela 1080 x 1920 (`servidor-pronto.spec.ts` novo, com
  sabotagem vermelha). **Não testado:** `docker build` e o `ensaio-local.sh` (proibidos na sessão; o CI roda).
- **27/12, depois da faxina:** merge da main (sem rebase). Só o adendo da 0066 teve conflito (os dois no fim; ficaram os dois). O
  `Pronto.tsx` não foi mexido pela faxina (as partes novas são de conta, desconto, pix, revisão, rede, inatividade e tempos).
- **Lista "Para o T3a, da faxina"** (tabela no adendo H200-H204): 3, 4 e 5 garantidos com testes; **1 (quiosque/última cobrança no
  servidor) e 2 (aviso de pago sem confirmação) faltam** e ficam para PRs próprios com revisor. Este PR liga a real só na homologação,
  com o Pix do simulador.
- **27/12, main cec3bf7d (645 e 643 dentro):** merge sem rebase; conflitos no README, no `fonte/index.ts` e no fim da 0066 (os adendos
  da main antes do meu). A lista "Para o T3a, da faxina" está toda cumprida (1 = PR 645, 2 = PR 643); a tabela da 0066 e o PR dizem
  onde, item por item, e também as 5 regras do adendo "quando a internet cai ou o preço muda".
- **TV (L5 da 0077):** `escolherFonteDoPainel` usa `fonteDaMontagem()`; a homologação passa a ter a TV real ("TV desligada do
  sistema" até ser pareada). H202 e H204 atualizadas. O "Acompanhe" deste app continua de exemplo.
- **Maquininha:** sem `ERP_CARTAO_PRESENCIAL_PROVEDOR` na homologação, a seção "Maquininhas dos totens" diz que não está ligado; certo
  até a T5-2c (`formasDePagar` só Pix).
