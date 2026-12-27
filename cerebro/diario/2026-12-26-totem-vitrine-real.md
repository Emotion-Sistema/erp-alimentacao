# 26/12/2026: totem, a vitrine com dados reais (PR A3, branch `feat/totem-vitrine-real`)

- Construtor `tot-a3`. Sem migração. Hipóteses **H210 a H219** no adendo da 0066 (para o "ok").
- **Fotos**: o cardápio do totem leva `vitrine.fotos` (a versão da visão `loja_foto`, só produto "vende no totem"); a rota
  `GET /api/totem/foto/<produto>?v=<versão>` (`apps/totem/servidor/rotas-vitrine.ts`) no molde do `verFoto` da loja, com
  `exigirTotem`, limites próprios (600/min por aparelho, 12.000 todos, 60/min por IP sem cookie), WebP conferido nos bytes
  (`formatoPelosBytes`), cache privado e imutável. O `erp_totem` ganhou só `loja_foto` e `site_slug(text)` (papeis-regras.ts).
- **Cozinha cheia**: `cozinhaCheiaAgora` (loja-online.ts) virou a regra única da loja online e do totem; "Demora mais agora" com
  a cozinha cheia nos produtos de preparo de 15 min ou mais.
- **Atalhos do almoço** e **fotos do descanso**: regras puras em `packages/dominio/src/totem-vitrine.ts`.
- Fonte real: só o corpo de `situacao`, `descanso`, `cardapio` e `revisar` em `fonte/servidor.ts`; tradução em `fonte/vitrine.ts`.
  O comentário do topo do `servidor.ts` ainda lista "fotos, atalhos, cozinha cheia" como pendentes: não mexi (pedido de mexer só
  nos corpos dos métodos); o README do totem foi atualizado.
- Testes: `packages/dominio/testes/totem-vitrine.teste.ts` (papel real, foto inativa/tirada/de outro produto/fora do totem,
  cheia igual à da loja num banco só do teste), `apps/totem/testes/rotas-vitrine.teste.ts` (401, 308, 304, 404, não-WebP,
  limites), `apps/totem/testes/fonte-servidor-vitrine.teste.ts`, `apps/totem/testes-tela/vitrine-real.spec.ts` (1080x1920 com
  foto). Sabotagens (sem o filtro do totem, sem a visão no papel, cheia fixa, sem o limite): todas ficaram vermelhas.
- `telas.teste.ts` no PADRÃO ÚNICO dos 4 PRs de rota do totem: lista FECHADA `ROTAS_DO_SERVIDOR` (entrada `"rotas-vitrine.ts":
  { rotas: ["foto"], porta: "exigirTotem(" }`), rotas exatamente as da lista, origem antes da porta, porta antes de ler corpo ou
  banco (exceção escrita: o pareamento), limite em cada rota. Sabotagens (arquivo novo sem entrada, rota sem a porta, leitura do
  banco antes da porta, rota a mais fora da lista, POST sem conferirOrigem): todas vermelhas.
- PR **não aberto** (pedido do coordenador: faxina em andamento em `apps/totem`); antes de abrir, juntar a `main` com a faxina.
- **27/12, depois da faxina:** juntei a `main` (merge, sem rebase). Conflito só na 0066 (os adendos novos da main ficaram antes do
  meu). O `telas.teste.ts` foi refeito a partir do da `main` (com o teste do `formato.ts`, a porta única do Pix e os relógios) mais
  o bloco do padrão único da referência `feat/totem-batimento-rota` (1e3bbe8a: `EXCECOES_DA_PORTA` com `semPorta`/`permitidoAntes`),
  só com a minha linha (`rotas-vitrine.ts`). O `rotas.ts` tem o `limitarSemTotem` igual ao do PR do chamar atendente. A fonte real
  continua lendo a `vitrine` com cuidado (o tipo do cardápio no `formato.ts` já a inclui, pelo `CardapioDoTotemNoServidor`). Corrigi
  o comentário do começo do `papeis-regras.ts` (citava um teste que não existe). Lista de funções do ensaio conferida de novo.
