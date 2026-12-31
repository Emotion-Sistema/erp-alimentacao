# 31/12/2026: a política do download (sandbox) nos arquivos enviados

- Assunto da sessão: o achado do revisor do PR 787. A política `sandbox` que a rota manda não chegava aos downloads de anexo e
  de comprovante da conta a pagar, porque a regra geral do `next.config.ts` se sobrepunha.
- Branch / PR: `fix/download-anexos-sandbox`.

## O que foi achado (conferido com next build, next start e curl, com login do financeiro e segundo fator)
- Antes: o anexo, o comprovante e a foto do produto respondiam 200 com a política das páginas
  (`default-src 'self'; script-src ...`), e não com o `sandbox` que a rota manda.
- Outras rotas de arquivo enviado com o mesmo problema:
  - na gestão: foto da nota da entrada de mercadoria, foto do pendrive das TVs, foto da biblioteca do site e foto da equipe;
  - na loja e no totem: a foto do cardápio;
  - no site: as fotos do cardápio, do site, da equipe e da prévia. Estas nem mandavam o `sandbox`.
- O Caddy da homologação não põe CSP: não muda nada.

## O que foi feito
- Em cada `next.config.ts` (gestão, loja, totem e site), uma lista das rotas de arquivo enviado. Cada rota ganha a política
  `default-src 'none'; sandbox; frame-ancestors 'none'`, numa regra depois da geral (no Next, a última que bate vence).
- Juntei a main com o 787: o extrato do banco entrou na mesma lista da gestão (a regra que o 787 tinha posto só para ele).
- Depois: as rotas de arquivo respondem com a política do download (o anexo e o comprovante 200, o extrato 404). A página, a
  `/api/saude`, a `/api/eu` e a `/api/financeiro/extratos` continuam com a política geral.
- Testes:
  - `apps/gestao/testes/politica-dos-downloads.teste.ts`, sem banco: a regra de cada aplicativo e a ordem. Também acha rota de
    arquivo esquecida: na gestão, as que usam `respostaDeFoto`, `respostaDeArquivo` ou o `sandbox` à mão; no site, as que
    devolvem `image/webp`.
  - `apps/gestao/testes-tela/downloads-sandbox.spec.ts`: respostas 200 de verdade com login, com os dados de
    `downloads-dados.ts`.
- Sabotagens, desfeitas por cópia, todas vermelhas:
  - sem a regra na gestão: o teste da configuração e o de tela;
  - uma rota esquecida na lista: o teste da configuração.

## O que ficou pendente
- O modelo de planilha para baixar (`/api/importar/...`) não é arquivo enviado pela pessoa (o sistema gera): ficou com a geral.
- O extrato só foi conferido com 404 (a regra do next.config vale para qualquer resposta da rota); o 200 dele não foi conferido aqui.

## Leves da revisão do PR 801 (aprovado e juntado)
- **L1 e L2:** o teste que acha rota esquecida agora procura respostas binárias em geral, e não mais 3 padrões de texto. Conta
  como binária qualquer `new Response(...)` cujo corpo não é JSON, texto fixo ou vazio.
  - Onde procura: no servidor de cada aplicativo (`apps/gestao/src`, `apps/loja/src/servidor`, `apps/totem/servidor`) e nas
    rotas. Segue as funções que chamam outras que montam a resposta e as rotas que importam qualquer uma delas.
  - Cada rota achada precisa estar na lista do `next.config.ts` ou numa exceção curta, com o motivo: o modelo de planilha e o
    ícone do aplicativo (gestão), o service worker (loja) e o kit para empresas (site), todos gerados pelo sistema.
  - Nada sobra: rota da lista ou exceção que não devolve arquivo também acusa.
  - Sabotagens (uma rota binária nova na gestão, e a foto da loja e a do totem fora da lista): vermelho.
- **L3:** saiu a linha em branco que sobrava no `next.config.ts` da gestão e no da loja.
