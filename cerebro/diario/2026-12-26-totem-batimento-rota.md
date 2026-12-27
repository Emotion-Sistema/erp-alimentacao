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

## 2ª rodada (revisão do head d3a47ce6)
- B1: fusíveis separados (o comum de quem não é totem; um só dos conhecidos, 6.000): o conhecido nunca gasta nem é barrado pelo dos
  desconhecidos. Teste com enxurrada de 100 IPs; sabotagem (conhecido no fusível dos desconhecidos) ficou vermelha.
- B2: `telas.teste.ts` no padrão único (cópia da referência da vitrine, head 750c96d0; só a linha do batimento e a exceção H208).
  Sabotagens: arquivo `rotas-xyz.ts` sem entrada, rota de rotas.ts sem a porta, texto da exceção tirado do arquivo: vermelhas.
- Limite dos desconhecidos: o MESMO `semTotem` de rotas.ts (exportado como `limitarSemTotem`; pedido da revisão de outro PR do
  totem). Saiu a cota à parte para o token no formato (L2): o risco depois de reiniciar ficou só registrado na H206. Teste: o
  cardápio sem cookie gasta o limite e a batida desconhecida leva 429; o conhecido, não. Sabotagens (contador próprio; conhecido
  gastando o comum): vermelhas.
- L3: testes do teto de conhecidos (teto ajustável só no teste) e do conhecido que leva 403. L4: batidas numa lista à parte no
  servidor imitado (o "uma pergunta por minuto" do revogado conta as duas listas).

## 3ª rodada (aprovado em 6570350a; L1 do revisor)
- `EXCECOES_DA_PORTA` diz só o que pode vir antes da porta (`permitidoAntes`); o pareamento fica `semPorta`, exigindo
  `conferirOrigem(`. Sabotagens vermelhas: batida sem `registrarBatimentoDoTotem(`, banco antes da porta, sem origem, pareamento
  sem origem. Esta forma da exceção vira a referência para as outras branches. O "doTotem marca conhecido" (L2) não foi feito; o
  risco fica na H206.

## 4ª rodada (27/12, depois da faxina)
- Juntada a `main` (merge, sem rebase). Conflitos: o servidor imitado das telas (a batida e a confirmação no celular, as duas
  ficam) e o fim da 0066 (o adendo da batida fica por último). O `limitarSemTotem` e o padrão do `telas.teste.ts` não estavam na
  `main`: seguem os desta branch.
- Adaptação à faxina: a resposta da batida tem o tipo `BatimentoNaResposta` em `apps/totem/servidor/formato.ts`, usado na rota
  (com o mesmo `json` tipado de rotas.ts) e na fonte real. O `Totem.tsx` dividido não muda nada aqui (o relógio da batida continua
  ligado no `Totem.tsx`).

## 5ª rodada (27/12, depois do PR 638, vitrine, e do 637, TV)
- Juntada a `main` (cf7723e6). `telas.teste.ts`: fica o padrão da main (com o campo `porta` na exceção e as rotas da TV na linha do
  `rotas.ts`); entraram só a linha do `rotas-batimento.ts` e a exceção `permitidoAntes` da batida. `rotas.ts` igual ao da main (um só
  `limitarSemTotem`). `formato.ts`: os tipos da TV e o da batida. Sabotagens repetidas: vermelhas.
