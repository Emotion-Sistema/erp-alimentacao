# 26/12/2026: totem, "Chamar atendente" de verdade (tarefa A5)

- Branch `feat/totem-chamar-atendente`, migração **0159** (`totem_chamado` e a função `totem_chamado_abrir`, só do `erp_totem`).
- Rota própria `apps/totem/servidor/rotas-chamado.ts` (`POST /api/totem/chamar`); regra em `packages/dominio/src/totem-chamado.ts`.
- O aviso vai ao atendente e ao supervisor da unidade do totem (avisos da E05); "Resolver" no sino marca o chamado como atendido
  (quem e quando). Tela: "Já avisamos a equipe" e, com o chamado aberto, "A equipe já foi chamada".
- Hipóteses **H220 a H226** na 0066 (para o "ok" do responsável).
- PR **não aberto**: o coordenador pediu para esperar a faxina do `apps/totem` e fazer o merge da main antes.
- Defeito achado no próprio teste (corrigido): ordenar pelo número convertido em texto ("10" antes de "9").
