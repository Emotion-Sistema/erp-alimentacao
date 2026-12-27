# 26 e 27/12/2026: o totem da homologação com a fonte real (tot-a1, PR 639)

Branch `feat/totem-homologacao-fonte-real`. Hipóteses H200 a H204 no adendo da 0066 (para o "ok"). Estado no fim de 27/12 (a última
palavra vale sobre as anteriores; os passos ficam no histórico do PR).

- **Montagem:** `infra/homologacao/Dockerfile` com `ARG TOTEM_FONTE=servidor` e `RUN NEXT_PUBLIC_TOTEM_FONTE="$TOTEM_FONTE" pnpm build`.
  O `compose.yml` não define a variável (o Next a fixa no build). `fonte/montagem.ts` (`fonteDaMontagem`) escolhe a fonte do totem e
  da TV; o cabeçalho leva `<meta name="erp-totem-fonte">`. Na montagem `servidor`, nenhum `?fonte=` volta para a de exemplo (teste
  `apps/totem/testes/montagem.teste.ts`, com sabotagem). Com `ERP_AMBIENTE` homologação ou produção, o servidor do totem não sobe
  com a montagem de exemplo (`conferirMontagem`, na partida).
- **Ensaio da homologação:** exige a meta `servidor`, o 401 na rota real sem o cookie do aparelho e o 404 no "Acompanhe" de exemplo.
- **TV (L5 da 0077):** segue a mesma montagem; na homologação é a TV real ("TV desligada do sistema" até ser pareada). H202.
- **"Acompanhe" de exemplo deste app:** 404 na montagem real, até a A7 ligar o Acompanhe real ao QR do totem.
- **Tela final (H200):** na fonte real, sem imagem do servidor não há QR (nunca o desenho de exemplo) e somem WhatsApp, e-mail e
  imprimir. A fictícia segue igual.
- **A fonte real usa tudo o que entrou na main** (vitrine, batida, chamar atendente, conta e repetir, Combina com, `/ultima` só de
  Pix, TV ligada); `formasDePagar` só Pix (cartão na tela é a T5-2c). Sem `ERP_CARTAO_PRESENCIAL_PROVEDOR` na homologação: a seção
  "Maquininhas dos totens" diz que não está ligado; certo até a T5-2c.
- **Lista "Para o T3a, da faxina": toda cumprida** (1 = PR 645, 2 = PR 643, 3 a 5 já garantidos); tabela na 0066 com o teste de cada
  item e das 5 regras do adendo "quando a internet cai ou o preço muda". Teste novo em sequência: "Sair e depois Pagar".
- **Limite (M1 da revisão):** na homologação ainda não dá para pagar o Pix do totem (o simular da loja acha pelo link, que o totem
  não tem; o da gestão só trata o Pix do caixa). Vem no PR `feat/totem-pix-simulado-homologacao`.
- **Não testado na sessão:** `docker build` (o CI faz o ensaio). Banco de teste próprio, apagado pelo nome.
