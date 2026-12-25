# 0058: cartão pela porta e devolução automática do pagamento online (E27 parte 2)

- Data: 10/12/2026
- Status: proposta. Está na branch `feat/e27-pagamento-parte2` (migração 0076). As hipóteses H1 a H9 aguardam o "ok".
- Assunto da sessão: E27, pagamento online parte 2 (RC-08; RC-01; continua a decisão 0057 e a 0043)

## Contexto
Fatos:
- A parte 1 (decisão 0057, migração 0074) já tem a porta do Pix com o simulador, a reserva no "Pagar", a liberação para
  a cozinha só pela confirmação autenticada (uma baixa) e o estado `estorno_pendente`: o dinheiro entrou, mas o pedido não
  pôde ser feito. Até aqui, a equipe devolvia pelo banco, com o alerta.
- A H10 da 0057 deixava a equipe fora do pedido online (nem cancelar), até existir a devolução pelo provedor.
- Nenhum provedor de cartão foi escolhido. Nenhuma API de provedor pode ser inventada: só a porta genérica e o simulador.
- O número da migração: a 0075 ficou com a medição do site (E25.7); esta parte usa a **0076**.

## Decisão
### 1. A porta do cartão (`ProvedorCartao`) e o simulador
- **Tokenização pelo provedor.** O número do cartão vai do aparelho do cliente direto para o provedor e nunca passa nem
  fica no nosso servidor: aqui chega só o token. Um "token" que é só um número de 12 a 19 dígitos (com ou sem espaços e
  traços) é recusado antes de tudo, sem gravar e sem escrever em log. Cada adaptador confere o formato do seu token.
- **A nossa referência.** No "Pagar", a cobrança de cartão nasce com uma referência sorteada por nós (`txid`), gravada
  antes de falar com o provedor. Se a resposta do provedor se perder, a consulta pela referência acha a cobrança: o
  dinheiro nunca fica sem dono.
- **A confirmação é sempre autenticada.** Depois de cobrar, o servidor **consulta** o provedor (servidor a servidor; desde o
  Portão 3, M2, quem consulta é o WORKER, a pedido da loja, e a loja só espera a resposta: decisão 0057); só a
  consulta ou o aviso assinado confirmam. A tela nunca confirma. A confirmação usa o mesmo caminho do Pix
  (`tratarPagamentoPix`, idempotente pelo identificador do pagamento): uma baixa, um ticket, o Pago sem caixa.
- **Recusado pela operadora:** nada cobrado, a reserva é solta, o pedido é cancelado e o cliente fica no carrinho, com
  uma chave nova, para tentar outro cartão ou o Pix.
- **Sem resposta ao cobrar (revisão, bloqueador 1):** pergunta pela referência. Se o provedor não confirma nem nega
  (referência ainda desconhecida, consulta sem resposta), o pagamento fica **incerto**: o pedido não é feito (a reserva é
  solta) e o cliente lê "Não conseguimos confirmar o pagamento. Se for cobrado, o valor volta automaticamente." Nunca
  "nada foi cobrado" sem o provedor dizer. O worker continua consultando o incerto por **60 minutos** (H10): cobrado,
  vai para a devolução (pago tardio); o provedor diz que recusou, vira falha; o prazo acaba sem resposta, vira falha com
  alerta (`loja_online.cartao_sem_confirmacao`) para a gerência conferir no painel do provedor. O mesmo vale para o cartão
  preso em "gerando" (o servidor caiu) e para o cartão vencido que a operadora não confirmou (vira incerto, não
  "expirado").
  A recusa da operadora sobre um incerto fica gravada como **recusa** (o cliente lê "cartão recusado, nada foi cobrado").
  O cartão cobrado **depois** do prazo de conferência (já encerrado como falha) vai para a devolução com o motivo próprio
  `cobrado_apos_conferencia` e um alerta para a gerência ("cobrado depois do prazo de conferência; o valor será
  devolvido").
  Se o aviso assinado pagar o pedido no meio do "sem resposta", o cliente vê o pedido como está (pago), sem a frase de
  "não conseguimos confirmar".
- **O aviso antes da resposta do "cobrar" (revisão, bloqueador 2):** a validade do cartão é nossa e fica gravada no
  "Pagar". O aviso (ou a consulta) que chega com o pagamento ainda em "gerando" passa para "aguardando" com a cobrança
  travada e confirma como sempre: pago, uma baixa, um ticket.
- **O simulador** (`simulador_cartao`): o "cartão de teste" é um formulário fictício **sem campo de número**, com
  "aprovado" ou "recusado"; o navegador sorteia um token falso (`SIMTOK` + A ou R + 24 letras). Nunca em produção (a
  mesma trava do Pix: `ambientePermiteSimulador`, `ERP_AMBIENTE=producao` e `infra/conferir-sem-simulador.sh`, que agora
  recusa também `ERP_CARTAO_PROVEDOR=simulador`). Na homologação, o cartão de teste pede o **código de teste** do servidor
  (o mesmo `ERP_PIX_SIMULADOR_CODIGO`); no treino, não. O aviso assinado usa o mesmo segredo do simulador, com outro
  rótulo: a assinatura de um nunca vale no outro.
- **Sem adaptador real:** qualquer outro nome em `ERP_CARTAO_PROVEDOR` deixa o cartão indisponível; a loja oferece só o
  Pix. O adaptador entra quando o responsável escolher o provedor.

### 2. A devolução automática pela porta (Pix e cartão)
- **Uma devolução por pagamento a devolver** (`loja_estorno`), criada pelo banco na mesma transação em que o pagamento vai
  para "a devolver". O valor é sempre o **valor pago** (o banco confere na criação e nunca deixa mudar). Os pagamentos que
  já estavam "a devolver" antes da migração ficam "a conferir" (abaixo), sem entrar sozinhos na fila.
- **O worker devolve** a cada 30 s (no máximo 20 por volta, uma de cada vez):
  - pega a devolução (`ocupado_ate`): dois workers e o botão ao mesmo tempo nunca falam com o provedor sobre a mesma
    devolução;
  - pede ao provedor com a **chave de idempotência** `DEV<id>R<rodada>`. A mesma chave nunca devolve duas vezes no
    provedor. Falha de rede ou de tempo repete a **mesma** chave; a rodada (outra chave) só muda depois de uma **recusa**
    do provedor (nada voltou);
  - "em processamento": consulta a cada 60 s até a confirmação.
- **Falha e nova tentativa** com espera crescente (1, 2, 4, 8 minutos). Na 5ª falha seguida, a devolução **para** e um
  alerta vai para a gerência ("Tentar de novo" na tela, ou devolver pelo provedor à mão).
- **Encerrar à mão (revisão, ajuste 6):** a devolução parada (falha ou valor diferente) tem a saída "Resolvido no painel
  do provedor", com motivo, autor e hora; o sistema não mexe no dinheiro, só encerra o caso (`resolvido_a_mao`) e o
  pagamento fica devolvido. O banco só aceita com o passo da pessoa gravado antes.
  **Risco assumido:** encerrar à mão uma devolução parada por falta de resposta pode coincidir com o provedor processar o
  último pedido de devolução (a mesma chave). A proteção fica com o provedor, que nunca devolve mais do que o pago. A tela
  mostra esse aviso antes de confirmar.
- **O que já estava "a devolver" antes da migração (revisão, ajuste 4):** NÃO entra sozinho na fila (pode já ter sido
  devolvido à mão pelo banco, como a parte 1 mandava). Fica **"a conferir"**: a gerência escolhe "Devolver pelo provedor"
  (entra na fila) ou "Já devolvido à mão" (com motivo). Ninguém recebe duas vezes.
- **Log sem a mensagem do provedor (revisão, ajuste 7):** o log grava só o código do erro (`tempo_esgotado` ou
  `erro_do_provedor`), nunca a mensagem crua, que poderia trazer token ou dado do cartão.
- **Resposta que não é desta devolução (revisão, ajuste 8):** sem efeito, mas fica no histórico (`desconhecida`).
  Complemento de 26/12/2026 (PR 448, a fila não pode travar):
  - Resposta sem efeito ao worker ou ao botão (de uma rodada antiga): a devolução vai para o **fim da fila** (próxima
    consulta em 60 s), nunca fica na frente com a hora marcada antiga. Antes, 20 delas travavam todas as outras.
  - **O provedor informa OUTRA devolução** para a nossa chave (o identificador não é o que ele deu quando pedimos): é
    **falha** (`outra_devolucao`), com a mesma espera crescente; na 5ª seguida, para com o alerta "o provedor informou
    outra devolução; confira no painel antes de tentar de novo". A rodada e a chave **nunca** mudam (o "Tentar de novo"
    pede com a mesma), e o aviso assinado com a devolução pedida ainda confirma, mesmo com ela parada.
  - **Erro ao gravar** a resposta do provedor (a transação voltou, nada mudou): conta como falha (`erro_ao_gravar`), em
    outra transação, com a espera crescente e sem mudar rodada nem chave; na 5ª seguida, para com o alerta do erro ao
    gravar.
  - Só quem pegou a devolução a solta: a resposta atrasada de um worker cujo tempo de ocupado venceu não solta a
    devolução que outro worker pegou depois.
- **"Estornado" só com a confirmação do provedor:** a resposta dele ao pedido ou à consulta, ou o aviso assinado. O banco
  recusa marcar o pagamento como devolvido sem a devolução confirmada. Valor confirmado diferente do pago: não marca,
  para e alerta.
- **O aviso de devolução** chega pela mesma rota do aviso do provedor (com assinatura); repetido, em sequência ou ao mesmo
  tempo, tem efeito uma vez (a linha travada decide).
- **Nunca mexe no estoque.** A reserva já foi solta quando o pagamento foi para "a devolver"; o que volta da cozinha é do
  cancelamento (movimento compensatório), nunca da devolução.
- **RC-17:** cada passo (`loja_estorno_evento`) com autor e hora: o autor técnico da loja nos passos automáticos, a pessoa
  no "Tentar de novo". Nada se apaga.
- O cliente vê no link: "a devolver" e depois "Pagamento devolvido".

### 3. Fim da H10: a gerência cancela o pedido online pago
- **Quem:** sócios, administrador e gerente (`pagamento_online.devolver`). O caixa, o supervisor e o atendente não. O
  caixa continua sem estornar pagamento online pelo caixa.
- **Como** (uma transação, com as travas na ordem da confirmação: a cobrança online e depois o pedido, então a
  confirmação e o cancelamento ao mesmo tempo nunca se cruzam):
  - o cancelamento fica gravado (`loja_pedido_cancelamento`: quem, por quê, se o material serve e se a cozinha já tinha
    começado). O banco só deixa um pagamento **pago** ir para "a devolver" com esse registro;
  - o Pago é estornado **sem caixa** (o dinheiro não passou por gaveta nenhuma) e a conta reabre; a nota fiscal segue a
    regra da conta reaberta (decisão 0048);
  - cada item enviado é cancelado pela **regra de sempre** (decisão 0031): o material que serve volta ao estoque num
    movimento compensatório; o que não serve vira perda. A cozinha recebe o cancelamento pela outbox;
  - o pedido fica cancelado, e a devolução é pedida ao provedor na hora (falhou: o worker tenta de novo).
- "Antes da produção" (nenhum item em preparo) o material já vem marcado como "serve"; depois, quem cancela diz.
- O pedido que ainda **espera o pagamento** não se cancela: ele vence sozinho e nada é cobrado.
- A mesma chave de novo devolve o mesmo cancelamento (dois toques).

### 4. Na gestão: "Devoluções online" (`/devolucoes-online`, lista padrão + gaveta)
- Visões Para devolver, Com falha, Devolvidas e Todas; busca pelo pedido; filtro por forma e período.
- A gaveta mostra a situação, o porquê, o cancelamento (se houve) e cada passo com quem e quando; "Tentar de novo" para
  quem tem `pagamento_online.devolver`.
- "Cancelar pedido online": o número do pedido, a conferência (itens, valor, se a cozinha começou), o motivo e o
  material; revisar antes de confirmar.
- No menu: Vendas e caixa; no aplicativo Financeiro (só ver). Alertas: `loja_online.a_devolver` e
  `loja_online.devolucao_falhou` levam à tela.

### O banco (migração 0076)
- `loja_pagamento`: forma `cartao`; estados `incerto` (só cartão) e `estornado`; motivos `cartao_recusado`,
  `cancelado_pela_equipe` e `sem_confirmacao`; o estado anda de `criando` ou `aguardando` para `incerto`, de `incerto`
  para "a devolver" ou `falhou`, de `pago` para "a devolver" (só com o cancelamento) e de "a devolver" para `estornado`
  (só com a devolução confirmada ou resolvida à mão). A passagem direta de `criando` para "a devolver" saiu na revisão
  (o aviso adiantado agora confirma normalmente).
- `loja_estorno`: estados `pendente`, `enviado`, `falhou`, `estornado`, `a_conferir` e `resolvido_a_mao`.
- `loja_estorno`, `loja_estorno_evento` e `loja_pedido_cancelamento` (só inserção, salvo o estado da devolução, que só
  anda com as regras do gatilho).
- `pedido_pagamento`: o cartão online entra como `credito`, sem bandeira nem comprovante. `pedido_pagamento_estorno` aceita
  o estorno sem caixa só do pagamento online cancelado pela gerência, por quem cancelou.
- Simulador: `cartao_simulador_cobranca` e `simulador_devolucao` (Pix e cartão).
- A reversão é **recusada** se houver qualquer devolução, passo de devolução, cancelamento da gerência, pagamento de
  cartão ou estorno sem caixa gravados (revisão, ajuste 3: o histórico do dinheiro não se apaga).

## Hipóteses para o "ok" do responsável

**Aprovadas pelo responsável em 15/12/2026** ("ok" na página de andamento).
- **H1.** Na homologação o cartão de teste pede o mesmo código de teste do "Simular pagamento" do Pix; no treino, não.
- **H2.** Cartão recusado: o cliente fica no carrinho (com uma chave nova) e pode tentar outro cartão ou o Pix.
- **H3.** O cartão online entra no Pago como **crédito**, sem bandeira nem comprovante (débito online fica para quando o
  provedor disser).
- **H4.** A devolução é sempre do valor inteiro pago (sem devolução parcial). O segundo pagamento da mesma cobrança (raro)
  continua com alerta e devolução à mão.
- **H5.** Falhas: espera de 1, 2, 4 e 8 minutos; na 5ª falha seguida, para e avisa a gerência.
- **H6.** O pedido online que ainda espera o pagamento não se cancela pela gerência (vence sozinho, nada cobrado).
- **H7.** Quem: ver a lista, sócios, administrador, gerente e financeiro (`pagamento_online.ver_devolucoes`); tentar de
  novo e cancelar, sócios, administrador e gerente (`pagamento_online.devolver`).
- **H8.** Antes de a cozinha começar, o material vem marcado como "serve"; depois, quem cancela escolhe.
- **H9.** O aviso do provedor de cartão chega pelo mesmo endereço do aviso do Pix, com o nome do provedor
  (`/api/pix/aviso/<provedor>`).
- **H10.** O cartão incerto é consultado por 60 minutos; depois, falha com alerta para conferir no painel do provedor.
  Cobrado depois de incerto, o dinheiro volta (o pedido não é feito: o cliente já foi avisado).
- **H11.** O que já estava "a devolver" antes da parte 2 fica "a conferir" (não entra sozinho na fila).

## Alternativas descartadas
- **Formulário de cartão de mentira com número digitado:** o número passaria pelo nosso servidor (mesmo de mentira) e
  ensinaria o caminho errado. O formulário fictício não tem campo de número.
- **Confiar no retorno do "cobrar" como aprovação:** a aprovação só vale pela consulta ou pelo aviso assinado.
- **Nova chave a cada tentativa:** com a resposta perdida, devolveria duas vezes. A chave só muda depois de uma recusa.
- **Devolver na mesma transação do cancelamento:** o provedor pode demorar 10 s com a linha travada; a devolução fica
  fora, com a fila do worker garantindo que acontece.
- **Deixar o caixa estornar o pagamento online:** o dinheiro voltaria pelo caixa sem voltar no provedor.

## Consequências
- O dinheiro do pedido que não pôde ser feito volta sozinho, com histórico; a equipe só age na falha.
- O cartão já tem o fluxo completo contra o simulador; o adaptador real é só a tradução da porta.
- Risco: se o provedor confirmar a devolução fora do sistema (devolução à mão pelo painel do provedor), o worker ainda
  tenta pela porta; o provedor recusa (nada a devolver) e a devolução para com alerta para a gerência conferir.
- Pendências: o adaptador real do cartão (com a tela do provedor para tokenizar); a devolução parcial; o recebido e o
  devolvido online no financeiro (conciliação com o extrato do provedor); a parte 3 (convênio e papel restrito do banco).
- ~~**Pendência da parte 3 (revisão, ajuste 5):** hoje um UPDATE direto no banco consegue marcar uma devolução como
  confirmada (`estornado`) com qualquer identificador de devolução.~~ Feito na decisão 0059 (migração 0077): só a função do
  sistema (`loja_estorno_confirmar`) confirma, com a resposta do provedor; o UPDATE direto e o passo "devolvido" falso são
  recusados pelo banco.

## Revisão (10/12/2026)
O revisor bloqueou a primeira versão (dois bloqueadores e seis ajustes). Corrigido no mesmo branch:
- **B1.** Cartão sem confirmação nem recusa: `incerto`, vigiado pelo worker até o prazo; nunca "nada foi cobrado" sem o
  provedor; cobrado depois, devolve; prazo acabado, alerta para conferir no painel. Também o "gerando" preso e o vencido.
- **B2.** Aviso antes da resposta do "cobrar": confirma normalmente (validade gravada no "Pagar"; passagem para
  "aguardando" sob a trava). Teste com duas conexões, nas duas ordens.
- **Ajustes:** a volta da 0076 recusa com histórico; os antigos "a devolver" ficam "a conferir"; a pendência do UPDATE
  direto registrada para a parte 3; "Resolvido no painel do provedor" para a valor diferente e a falha; log só com o
  código do erro; a resposta "desconhecida" fica no histórico.
- Os ataques do revisor (A1 a A8) passam; o A4 e o A8 viraram testes do projeto (`loja-estorno.teste.ts`).

## Critério de aceite e evidência
- `packages/dominio/testes/loja-estorno.teste.ts` (PostgreSQL real, duas conexões):
  - cartão aprovado só pela consulta, com uma baixa e o Pago como crédito sem caixa, e sem o token gravado; recusado sem
    cobrar; número de cartão recusado sem gravar; resposta perdida achada pela referência; aviso assinado (outro segredo e
    a assinatura do Pix recusados; três avisos juntos, um efeito); a homologação pedindo o código; nunca em produção;
  - a devolução pela porta com o valor pago, "estornado" só com a confirmação, nada no estoque, autor e hora;
  - **disparada ao mesmo tempo** (dois workers em duas conexões e o "Tentar de novo"): uma devolução no provedor;
  - **resposta perdida:** a mesma chave, sem devolver duas vezes;
  - falhas com espera crescente, rodada nova só depois de recusa, alerta na 5ª, "Tentar de novo" da gerência; caixa,
    atendente, supervisor e financeiro recusados;
  - **aviso de devolução repetido** 5 vezes ao mesmo tempo e 3 em sequência: um efeito; valor diferente para e alerta;
  - cancelamento antes da produção (material volta, Pago estornado sem caixa, conta reaberta, devolução) e depois (perda,
    cartão); quem pode; o banco recusando os atalhos;
  - **a confirmação do pagamento ao mesmo tempo que o cancelamento**, nas duas ordens: nunca dois desfechos.
- `apps/loja/testes/loja-online-api.teste.ts`: o cartão pela API, sem nada interno; número de cartão recusado (400) sem
  gravar nem ir ao log; sem provedor de cartão, só Pix.
- `apps/gestao/testes/matriz-api.teste.ts`: as rotas novas, cargo por cargo.
- `apps/gestao/testes-tela/devolucoes-online.spec.ts`: o cartão de teste recusado e aprovado no celular; a gerência
  cancela e o cliente vê "Pagamento devolvido"; "Tentar de novo"; o financeiro só vê; o caixa recusado.
