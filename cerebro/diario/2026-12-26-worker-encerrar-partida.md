# 2026-12-26: falha solta do encerrar.teste.ts do worker (partida a frio)

- Assunto: na suíte inteira local, com a máquina carregada, 2 testes de `apps/worker/testes/encerrar.teste.ts` falharam: o
  worker não disse "worker no ar" em 30 s (35 e 47 s). Branch `fix/worker-encerrar-partida`, worktree `/home/user/wt-encerrar`,
  banco `erp_encerrar_teste`. Só testes e cérebro.

## Causa (medida)
- Quase todo o tempo da partida é carregar os módulos (o worker importa o `@erp/dominio` inteiro pelo tsx), antes de tocar
  no banco: o pg-boss, a unidade e os agendamentos levam menos de 1 s.
- O tsx guarda o compilado em disco por caminho e conteúdo: pasta nova (worktree) ou arquivo mudado compila de novo.
  Medidas (4 núcleos), do começo do processo até "worker no ar":
  - frio 3,6 a 5,5 s e quente 0,9 a 2,4 s com a máquina leve (carga 4 a 9);
  - frio 6,6 a 7,7 s e quente 3,1 a 3,7 s com 12 processos de CPU a mais;
  - frio 21 s e quente 8,7 s com 32 processos de CPU a mais;
  - frio 25 a 33 s e quente 13 a 14 s com 16 de CPU e 4 gravando no disco;
  - frio 35 s com a carga real de outras sessões (carga ~12).
- A falha reproduzida no código da main (cache frio, 64 processos de CPU a mais): "Passou de 30000 ms esperando: worker no ar"
  no 1º teste e "expected undefined to be +0" nos outros três: o `expect` do `finally` de `encerrarComOProvedorParado`
  tomava o lugar do erro de verdade (o `ligarWorker` lança antes de devolver o worker, que fica `undefined`).

## O que foi feito
- `apps/worker/testes/apoio.ts`: `aquecerWorker` (compila o worker e o domínio pelo tsx, uma vez, sem ligar nada), chamado
  num `beforeAll` de cada arquivo com prazo próprio (`PRAZO_PARA_AQUECER_MS`, 180 s, justificado no código) e também pelo
  `ligarWorker`; os 30 s do "worker no ar" (`PRAZO_DO_WORKER_NO_AR_MS`) passam a medir só a partida quente. A mensagem do
  prazo estourado traz o tempo, as últimas linhas do registro e o fim do stderr.
- `comWorker`: roda o teste e encerra o worker no fim; o erro do teste sai como é (com o código de saída do worker junto),
  em vez de ser trocado pelo `expect` do encerramento. Usado no encerrar e nos outros testes do worker com o mesmo `finally`.
- Conferido: os 7 arquivos do worker verdes; com 16 de CPU e 4 de disco, o 1º teste do encerrar caiu de 46,9 s (main) para
  27,8 s; com carga 90 (64 de CPU mais outras sessões), até a partida quente passa de 30 s, e agora o erro aparece como
  "worker no ar" (antes, "expected undefined to be +0").

## Limite conhecido
- Com a máquina mais de ~20 vezes acima da capacidade, até a partida quente passa de 30 s. Não foi aumentado: a falha
  relatada era a partida a frio; acima disso, a mensagem agora diz o que aconteceu.

## 👉 Ficou para o responsável
- Nada desta vez.
