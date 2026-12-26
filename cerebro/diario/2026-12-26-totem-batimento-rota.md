# 26/12/2026: a rota da batida do totem (tarefa A2, `tot-a2`)

Branch `feat/totem-batimento-rota`, sem migração. A batida do T1b chega ao servidor.
- Rota `POST /api/totem/batimento` em `apps/totem/servidor/rotas-batimento.ts` (arquivo próprio, limites ali): origem, corpo até
  256 bytes, limite por IP antes do banco para quem o servidor não conhece, limite por totem para o conhecido, fusível geral,
  `registrarBatimentoDoTotem` (exigirTotem + `totem_batimento`). Resposta só `{ proximaEmSegundos, agora }`.
- Fonte real (`apps/totem/fonte/servidor.ts`): o corpo do método `batimento` agora chama a rota; o relógio já existia.
- Servidor imitado das telas responde a batida (antes cairia no tratamento do pagamento e quebraria).
- Testes: `apps/totem/testes/rotas-batimento.teste.ts` (PostgreSQL real: sem pareamento, inventado, revogado depois de bater,
  outra unidade, origem, corpo, limites por IP e por totem, batida repetida, "Última conexão" e "voltou"), unidade em
  `batimento.teste.ts` (a fonte real chama a rota a cada 30 s; recusado, 1 por minuto) e tela em `testes-tela/batimento.spec.ts`.
- Sabotagens (todas ficaram vermelhas e foram desfeitas): sem limite por IP; conhecido contando no IP; sem limite por totem; o
  revogado continuando "conhecido".
- Hipóteses H205 a H209 na 0066. PR não aberto: o coordenador pediu para esperar a faxina em `apps/totem`.
