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
