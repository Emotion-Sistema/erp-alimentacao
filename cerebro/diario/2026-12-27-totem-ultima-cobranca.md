# 27/12/2026: o servidor informa a última cobrança do totem (tot-a1, item 1 da lista T3a)

Branch `feat/totem-ultima-cobranca`. Hipóteses H270 a H274 no adendo da 0066 (números escolhidos por mim: 200 a 259 já estavam
em uso em outras branches; renumerar se colidir).
- **Rota:** `GET /api/totem/ultima` em `apps/totem/servidor/rotas-ultima-cobranca.ts`, com porta própria (sem cookie:
  `limitarSemTotem`; depois `exigirTotem` e limite por totem de 20/min). `limitarSemTotem` entrou em `rotas.ts` com o MESMO texto
  da branch `feat/totem-batimento-rota` (para juntar sem conflito); `banco()` de `rotas.ts` passou a ser exportado.
- **Domínio:** `packages/dominio/src/totem-ultima-cobranca.ts` (`ultimaCobrancaDoTotem`): só lê; sem migração nem permissão nova.
- **Fonte:** marca `erp_totem_aparelho` no armazenamento; sem ela, pergunta ao abrir e antes do Pagar (porta única).
- **Testes:** `fonte-servidor-pix.teste.ts` (6 novos, PostgreSQL real), `servidor-apagado.spec.ts` (3 telas), `telas.teste.ts`
  (lista fechada `ROTAS_PROPRIAS`). Sabotagens vermelhas e desfeitas.
- **Limite aceito (H271):** a senha já vista pode voltar uma vez se o armazenamento for apagado nos 30 min seguintes.
