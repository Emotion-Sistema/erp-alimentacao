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
- **PR não aberto:** pedido do coordenador (faxina em `apps/totem`); antes de abrir, fazer merge da main.
