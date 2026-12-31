# 2026-12-31: o worker grava só onde as tarefas dele gravam (Segurança S11b)

- Assunto: o limite do S11a e os pontos da revisão do PR 796. Branch `fix/seg-s11b-worker-escritas`, migração 0238.

## O que foi feito
- `ESCRITAS_DO_WORKER` (papeis-regras.ts): a lista exata (123 tabelas). No fim das permissões sai do worker toda escrita fora
  dela; tabela nova nasce sem escrita para ele (L3). Saíram 328 escritas sem uso de 197 tabelas (130 sem escrita nenhuma).
- O caminho do código saiu de uma análise pelos símbolos do TypeScript a partir de `apps/worker/src` (com os métodos dos
  provedores), mais o SQL das funções comuns e dos gatilhos; a bateria-sonda achou o `FOR UPDATE OF e` da fila das notas.
- Migração 0238: o gatilho dos contadores de tentativa (só os de mais de 2 dias) e `loja_estorno_confirmar` pelo worker só com
  a origem dele e o autor técnico da loja online.
- Furo do S11a achado (na main): a conferência do Pix do caixa pelo worker caía em "permission denied for table caixa_sessao"
  (o FOR SHARE pede UPDATE). Agora o worker tem UPDATE só na coluna id (só para travar) e um gatilho recusa qualquer mudança.
- Adendo S11b na decisão 0011; o ensaio confere a lista nova e os dois pontos com o login do worker.

## Testes
- `worker-escritas.teste.ts` (8) e `migracao-0238.teste.ts`. 9 sabotagens vermelhas.

## Pendências
- Uma tarefa nova do worker que grave numa tabela entra na lista (e no ensaio). Os PRs abertos que criam tabela para o worker
  precisam disso ao juntar com este.
