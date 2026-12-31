# 31/12/2026: "Sua conta" sem "Carregando…" para sempre (`fix/loja-conta-sem-carregando-infinito`)

Pedido do coordenador, depois da revisão do PR 806.

- **O teste que travou** (`loja-acompanhar.spec.ts`, "a sessão termina por fora"): o palpite do revisor era que o `page.route`
  ligado DEPOIS do `goto` liga a interceptação do navegador com a leitura da conta (`/api/loja/conta`) ainda no ar.
  - **Tentei reproduzir, sem conseguir.** Rodei o teste 20 vezes na main: 20 passaram. Rodei também um teste à parte (não entrou
    no PR) que liga a rota com a leitura da conta comprovadamente no ar, com latência de 0, 50, 150 e 400 ms: 40 vezes, 40
    passaram.
  - Mesmo assim a rota passou para ANTES do `goto`: tira a hipótese de vez e não muda o que o teste confere.
- **A loja** (`apps/loja/app/entrar/chamar.ts`): a LEITURA (GET) tem agora um tempo limite de 15 segundos
  (`LIMITE_DA_LEITURA_MS`). Passado o limite, a resposta é "Não conseguimos carregar. Tente de novo." (motivo `sem_resposta`).
  - "Sua conta" mostra o aviso e o botão "Tentar de novo", que lê a conta de novo.
  - A AÇÃO (POST) continua sem limite: pagar, entrar ou apagar pode já ter chegado ao servidor, e desistir no meio diria "não
    deu" para o que talvez tenha dado.
  - Quem mais usa a leitura ganha o limite junto: o cardápio cai no caminho "sem resposta" que já existia; o totem mostra o
    aviso, mas sem o botão.
  - "Meu pedido" lia a conta por um `fetch` próprio, também sem limite: agora tem o mesmo limite e, sem resposta, mostra os
    pedidos deste aparelho.
- **Teste de tela novo** (`loja-conta-sem-resposta.spec.ts`), com a rede travada só na leitura da conta e o relógio do
  Playwright (sem esperar os 15 segundos de verdade):
  - "Sua conta" no claro e no escuro, em 360 de largura: "Carregando…" até 1 segundo antes do limite; depois, o aviso e o
    botão; com a rede de volta, "Tentar de novo" pelo teclado mostra o "Entrar";
  - "Meu pedido": passado o limite, "Nenhum pedido recente neste aparelho".
- **Sabotagens**, desfeitas por cópia, todas vermelhas:
  1. o limite mil vezes maior em `chamar` e em "Meu pedido": os 3 testes falham;
  2. o botão "Tentar de novo" sem ler a conta: os 2 testes de "Sua conta" falham.
- **Rodadas:**
  - testes de tela `loja-conta-sem-resposta`, `loja-acompanhar`, `loja-conta`, `botoes-da-conta`, `loja-clube` e
    `loja-online`: 52 passaram;
  - lint verde;
  - tipos verdes. A primeira rodada morreu com 137 (falta de memória: a máquina estava cheia de outros agentes); sozinha, com
    10 GB livres, passou.
- **Uma falha de CI, já corrigida.** A primeira rodada caiu na conferência das áreas (`scripts/ci/areas.teste.sh`, "destinos
  dos imports das suítes de tela").
  - Causa: o teste novo importava o limite do código da loja, e as suítes de tela não importam de `apps/loja`.
  - Correção: o limite ficou repetido no teste, com um comentário. Se o da loja mudar, o teste fica vermelho dos dois lados.
  - A conferência e o teste novo passaram de novo aqui.
  - Lição: rodar `bash scripts/ci/areas.teste.sh` antes do push quando um teste de tela importar algo novo.

## Rodada 2 (o 814 foi reprovado: B1, B2 e leves)
- **B1, "Sua conta":** quando a ação deu certo e só a releitura da conta falhou, a tela mostra "Deu certo, mas não conseguimos
  atualizar a tela", com a mensagem do que deu certo e o botão "Atualizar".
  - O resto da tela some: depois de Entrar, o formulário do código; depois de Apagar, o botão de apagar.
  - O erro da releitura não diz "tente de novo", porque a pessoa repetiria o que já foi feito.
  - Ficam com a tela de antes (`telaContinua` em `agir`): o código enviado e o "Entrar" que ainda pede o cadastro, porque ali
    a conta na tela não mudou e o formulário ainda é necessário.
- **B2, "Meu pedido":** se a leitura da conta falhou, aparece "Não conseguimos carregar os pedidos da sua conta. Tente de
  novo.", com o botão e o aviso "não pague outro antes de conferir aqui". Os pedidos de convidado continuam embaixo.
  "Nenhum pedido" só aparece com a resposta do servidor.
- **`/totem`:** ganhou o botão "Tentar de novo" neste PR, a pedido do coordenador.
- **L1:** depois de "Tentar de novo" ou "Atualizar", o foco vai para o aviso (se falhou de novo) ou para o título da tela
  nova. Em "Meu pedido", para o aviso, o primeiro título ou o "Nenhum pedido"; no totem, para o aviso ou a primeira seção.
- **L2:** `role="status"` no "Carregando…" de "Meu pedido" e no do totem.
- **Testes de tela:** 6 no `loja-conta-sem-resposta.spec.ts`:
  1. e 2. a conta com a rede travada, no claro e no escuro, com o foco;
  3. B1 depois de entrar;
  4. B1 depois de apagar;
  5. B2 com a pessoa logada e um pedido de convidado (fictício) no aparelho;
  6. o totem.
- **Sabotagens** numa só montagem, uma por teste, desfeitas por cópia, todas vermelhas no ponto certo:
  - sem levar o foco: 1 e 2;
  - sem "Deu certo, mas…": 3 e 4;
  - "Nenhum pedido" sem a resposta: 5;
  - o botão do totem sem ler: 6.
- **Fica para depois, anotado no PR:**
  - o `chamar` da mesa (`Mesa.tsx`, função própria) também não tem limite de tempo; vai num PR depois;
  - no cardápio, quem está logado e passa dos 15 s na leitura da conta é tratado como convidado até recarregar;
  - do 811 sobraram dois leves para um PR pequeno: `loja_conta_esta_apagada` olhar também `clube_entrada_conferencia_dados`,
    e a nota sobre a lista "com condição".
- **Rodadas:** os testes de tela `loja-conta-sem-resposta`, `loja-acompanhar`, `loja-conta`, `botoes-da-conta`,
  `loja-online`, `loja-aplicativo`, `loja-pagamento` e `publico`, mais o `loja-clube`, passaram.
  - Na primeira rodada, o `loja-clube` caiu com "Target crashed".
  - Causa: o registro do sistema mostra o Chrome morto por falta de memória ("Memory cgroup out of memory: Killed process
    (chrome)"), com a máquina cheia de outros agentes (carga 18). O código não tinha relação.
  - Sozinho, o `loja-clube` passou inteiro: 10 de 10.

## Rodada 3 (o 814 foi reprovado na 2ª rodada)
- **B1:** em `agir`, o "ocupado" agora dura até a releitura terminar, com "Carregando…" na tela durante a espera.
  - Uma marca (`emAcao`) deixa uma só ação por vez. Ela cobre também o toque duplo rápido, antes de a tela se redesenhar.
  - O cartão "Deu certo" mostra só o erro do próprio "Atualizar", nunca o de outra ação.
  - Sem o segundo toque, não há mais "Código vencido" depois de "Criar", nem "Entre de novo" depois de "Apagar", nem um
    "Receber o código" repetido gastando o limite.
- **B2:** "Mostrar meu código do Clube" ficou em `telaContinua`, porque o código não muda a conta.
- **L1:** o pedido de convênio também ficou em `telaContinua`, e a cópia dos dados também, porque não muda a conta.
- **L2:** em "Meu pedido", o botão fica desligado durante a nova tentativa, com "Carregando…".
- **L3:** o texto agora é "Não conseguimos carregar os seus pedidos. Tente de novo."
- **L4, testes novos:**
  - segundo toque no "Criar a conta" durante a releitura: o botão desligado, "Carregando…", um segundo envio do
    formulário (`requestSubmit`) não sai e o cartão aparece sem erro;
  - segundo toque no "Apagar a minha conta": o botão desligado e um só envio;
  - o código do Clube com a releitura travada (em `loja-clube.spec.ts`): o código fica na tela e não aparece o cartão.
- **Sabotagens**, todas vermelhas no ponto certo:
  - o "ocupado" solto antes da releitura: os dois do segundo toque;
  - a marca de uma ação por vez desligada: o do "Criar";
  - o código do Clube sem `telaContinua`: o do Clube;
  - o botão de "Meu pedido" sempre ligado: o do B2.
- **Rodadas:** os testes de tela `loja-conta-sem-resposta`, `loja-acompanhar`, `loja-conta`, `botoes-da-conta`, `loja-clube`,
  `loja-online`, `loja-aplicativo`, `loja-pagamento`, `publico` e `ligar-conta-da-loja` deram 102 de 102.
