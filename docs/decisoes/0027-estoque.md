# 0027: estoque por lote, área e local, com movimentos imutáveis e custo médio (E09)

- Data: 24/11/2026
- Status: aceita. Custo médio e "a gestão vê as quantidades durante a contagem" CONFIRMADOS pelo
  responsável em 25/11/2026; "quem recebe confirma" na transferência entre áreas é decisão dele da
  mesma data (item 9). "Validade na entrada" continua hipótese, fácil de mudar.
- Assunto da sessão: E09, estoque (RC-09), completa por pedido do responsável (24/11/2026)

## Contexto
O RC-09 pede dois níveis por ingrediente (em uso e guardado), consumo do em uso com passagem
automática do guardado, livre para venda calculado (L = F - B - R), áreas com responsável
(decisão 0008) e histórico imutável (RC-17). O RC-01 exige que a baixa do pedido (E11) aconteça
uma vez, dentro da transação do pedido. O responsável pediu a E09 completa: lotes com validade,
compra em embalagem, dados da nota, rendimento real do preparo, contagem cega e rápida,
inventário, transferência entre áreas, desfazer e relatórios. Ela vai em 5 PRs.

Fatos: o ingrediente já tem unidade do estoque fixa (g, ml, un), área e conversões de compra
(`ingrediente_conversao`, ex.: "caixa" = 12 un); o preparo da casa é uma ficha de tipo `preparo`
com unidade de rendimento (decisão 0025). Custo médio (não "último preço"): confirmado pelo
responsável em 25/11/2026. Hipóteses: um lote por linha de entrada; vencido = validade antes de
hoje no fuso da loja.

## Decisão
1. **Item de estoque** (`estoque_item`): um ingrediente ou um preparo. Guarda o total e o valor
   (centavos) de todas as áreas, e o custo da última compra com preço.
2. **Saldo** (`estoque_saldo`) por **lote, área, local e situação** (livre ou bloqueado). Lote
   (`estoque_lote`) tem validade e código opcionais e nasce de um movimento. O saldo é o único
   lugar que muda; nunca fica negativo (CHECK) e não se apaga.
3. **Movimento** (`estoque_movimento`, `_item`, `_linha`): entrada, saldo inicial, transferência,
   perda, bloqueio, desbloqueio, consumo, produção, ajuste, custo e estorno. Nada muda nem some
   (gatilhos). Por item guarda a mudança no total e no valor e **como ficou depois** (histórico
   pronto). Cada linha diz que pedaço de saldo mudou. A soma das linhas é o saldo; a soma dos
   movimentos é o total e o valor (`conferirEstoque`, rodado depois de cada teste).
4. **Consumo** (`consumirNaTransacao`, para a E11 chamar na transação do pedido): sai do em uso
   livre e não vencido, o que vence primeiro antes; se faltar, traz do guardado sozinho (linhas
   `automatica`, passagem e não consumo) e consome. Sem saldo: recusa; com venda autorizada
   (`permitirFalta`), consome o que há e grava o que faltou (para a contagem). Fração exata da
   ficha: o mesmo item soma exato e só então arredonda a 4 casas.
5. **Custo médio**: entrada soma o valor pago; saída leva a parte proporcional (arredondada);
   quem leva tudo leva o valor todo, e quantidade zero tem valor zero. Entrada sem preço usa custo
   médio, último custo ou custo de referência, e fica marcada como **estimada**.
6. **Vencido** não é consumido nem transferido; conta como bloqueado no livre. Na perda, o vencido
   sai primeiro. Compra com validade passada é recusada; no saldo inicial, o vencido que já está
   na loja entra **bloqueado** (para a contagem bater e alguém dar baixa como perda).
   O saldo inicial aceita item desativado no cadastro (o que está na loja tem de ser contado);
   a compra, não.
7. **Concorrência**: todo lançamento trava as linhas de `estoque_item` (FOR UPDATE) em ordem de id;
   itens novos nascem em ordem fixa. A permissão é conferida antes da chave e das travas.
8. **Repetição**: `chave` única por movimento com assinatura do conteúdo (sem o autor: o reenvio
   do mesmo pedido por outro aparelho é o mesmo lançamento); reenvio devolve o movimento gravado;
   mesma chave com outro conteúdo é recusada (trava consultiva pela chave). No consumo a chave é
   **obrigatória** (RC-01: a baixa acontece uma vez).
9. **Permissão por área**: cozinha = `estoque.cozinha`; bebidas do salão, cafeteria e sorvete =
   `estoque.salao`. Cada lançamento confere a área de onde sai (e a de onde entra, na entrada).
   Valor em reais (informar ou ver) só com `custos.ver`.
   **Entre áreas, quem recebe confirma** (decisão do responsável, 25/11/2026; migração 0024; PR
   `feat/e09-confirmar-recebimento`). Quem manda indica quem recebe (ativo, com cargo que cuida da
   área de destino). **Quem manda não pode ser quem recebe** ("Quem manda não pode ser quem
   recebe."; a lista de quem recebe não traz a própria pessoa; revisão do PR 146): a confirmação é
   sempre de outra pessoa. **Quem mandou NUNCA confirma nem recusa o próprio envio, nem pelo
   caminho da supervisão** (`caixa.autorizar`): "Quem mandou não pode confirmar nem recusar o
   próprio envio." (recusa registrada na auditoria; na lista, `podeConfirmar` é falso para quem
   mandou). A supervisão continua podendo confirmar por quem foi indicado, desde que não tenha sido
   ela a mandar. O item sai da origem e os MESMOS lotes ficam na área de destino num local novo,
   **"a receber"** (`estoque_recebimento`, pendente até ter `estoque_recebimento_fim`; nada muda nem
   some, TRUNCATE bloqueado). O local de destino escolhido por quem manda vira só sugestão.
   - "A receber" não é livre para venda, não é consumido (`consumirNaTransacao` só pega em uso e
     guardado), não entra na contagem (o esperado é do em uso e do guardado), não pode ser escolhido
     em perda, bloqueio nem transferência e nunca é bloqueado (CHECK no banco). Aparece no painel,
     no item e nos lotes como "A receber"; conta no total e no valor do item (custo médio inalterado:
     só muda de lugar, movimento sem mudança de quantidade nem de valor).
   - `confirmarRecebimento` leva para o em uso ou o guardado da área de destino;
     `recusarRecebimento` (motivo obrigatório) devolve aos mesmos lotes, área e local de onde saiu.
     Ambos são movimentos "transferencia" ligados ao recebimento pelo fim. Cada recebimento termina
     uma vez só: trava da linha do recebimento (FOR UPDATE), chave contra repetição e chave
     primária do fim; a segunda chamada (mesmo ao mesmo tempo) recebe "já foi confirmado/recusado".
   - **Quem confirma ou recusa** (hipótese, fácil de mudar): cuidar da área de destino no cargo
     ativo, NÃO ser quem mandou, E ser a pessoa indicada ou ter `caixa.autorizar` (a permissão de supervisão que já
     existe: supervisor, gerente geral, dono e administrador). Nenhuma ação nova na matriz.
   - **Desfazer**: a transferência entre áreas, a confirmação e a recusa não se desfazem. Pendente:
     quem recebe recusa (o item volta); depois: muda-se de lugar de novo. É a opção mais segura: o
     recebimento nunca fica pendente sem nada "a receber" (nem o contrário).
   - Lista `recebimentosPendentes` só das áreas da pessoa; com contagem aberta do item na área, quem
     não é da gestão não vê a quantidade (como o resto). Telas: bloco "A receber" no painel da
     Cozinha e do Salão com Confirmar (em uso ou guardado) e Recusar (motivo).
   - **Contagem bloqueada com recebimento pendente** (revisão do PR 146, duas rodadas): no
     DESTINO, a mercadoria pode já estar no balcão enquanto o sistema a tem "a receber"; contá-la
     criaria sobra e a confirmação somaria de novo. Na ORIGEM, a mercadoria pode ainda não ter
     saído (cozinha com 500 manda 300: o sistema mostra 200, mas os 300 seguem lá); contar 500
     criaria sobra de 300 e confirmar ou recusar depois deixaria 800. Então, com recebimento
     pendente do item cujo destino OU origem é a área da contagem: abrir com o item escolhido,
     contar e fechar recusam, dizendo qual item, sem quantidade (contagem cega): "Há mercadoria a
     receber ou a enviar de <item> nesta área: confirme ou recuse o recebimento antes de contar.";
     a contagem rápida do dia e o inventário pulam o item (e só olham em uso e guardado). No fechar, a conferência é feita depois de travar
     os itens contados (ordem: chave da contagem, depois itens por id; o "a receber" só muda sob a
     trava do item, então não há impasse com transferir, confirmar ou recusar). Recebimento
     terminado depois de contar faz o fechar pedir "Conte de novo" (como ajuste e desfazer) quando
     o movimento cai na área e no local contados: confirmado (entra no destino) ou recusado (a
     devolução entra na área e no local de origem).
   - Recebimento de área que a pessoa não cuida responde "Recebimento não encontrado.", igual a
     um id que não existe (não revela que existe). `conferirEstoque` confere que o "a receber" de
     cada lote e área é a soma dos recebimentos pendentes.
   - Na mesma área, a mudança continua na hora, sem recebimento.
10. **Cada um vê só a própria área**: painel, item e histórico mostram o saldo das áreas da pessoa;
   quem não vê todas as áreas não vê o total geral, o "depois" nem os movimentos sem linha nas
   suas áreas.

11. **Compras (PR 2, migração 0022)**: a entrada guarda fornecedor (ativo), número e data da nota,
   digitados; até 5 fotos da nota por entrada (WebP refeito, até 2000 px, um lado até 10 vezes o
   outro, 2 MB; a mesma foto não duplica). **Correção de custo** (`custos.ver`): movimento "custo"
   ligado à entrada, com o valor certo da linha (`valor_informado`); a diferença entra no estoque
   na parte que ainda resta **pelo custo médio**: cada saída depois da entrada leva "saída /
   quantidade antes" do valor (os lotes saem por validade, mas o valor sai pela média; o que já
   saiu saiu com o custo da época); nunca deixa valor negativo nem dá valor a item zerado. Quem
   corrige: `custos.ver` **e** cuidar de uma área da entrada (hoje: dono, administrador e gerente
   geral; o financeiro, que não cuida de área, não corrige o que não vê). Na lista de entradas,
   cada um vê só os itens das próprias áreas, e valores só quem vê todas as áreas. **Saldo inicial por planilha**:
   conferir e gravar, com correção no painel (ideia nº 13); um movimento por gravação, com a chave
   da conferência; avisa quando já houve saldo inicial (gravar de novo soma). Reenviar a
   gravação com a mesma chave devolve a já gravada, mesmo que o cadastro tenha mudado. Item
   desativado entra com aviso, como no lançamento à mão.

12. **Produção de preparo (PR 3)**: gasta pela ficha (versão atual, sem pendência) o que o
   `previsto` manda, da área do preparo (em uso e, se faltar, guardado), e cria um lote com o
   **rendimento real**; o valor do lote é o valor do que saiu (rendeu menos, cada grama custa mais).
   Preparo dentro de preparo gasta o preparo pronto. Validade: a informada ou hoje + a da ficha.
   Sem saldo: recusa com o que falta (produção não tem "venda autorizada").
13. **Desfazer** (`estoque.desfazer`: dono, administrador, gerente geral; e a área de cada linha):
   movimento "estorno" ligado ao original, linha por linha no mesmo lote e lugar; cada movimento
   uma vez só; observação obrigatória. Não se desfaz correção de custo, estorno nem consumo de
   pedido (o cancelamento do pedido, na E11, cuida). Se o que entrou já foi usado ou mudou de
   lugar, recusa e diz o quê. Desfazer uma entrada leva junto o valor das correções de custo dela,
   mas só a parte que ainda resta pelo custo médio (as saídas depois dela já levaram a parte delas),
   e o "último custo" volta para a entrada válida mais recente. Entrada desfeita não recebe correção
   de custo (correção e desfazer da mesma entrada usam a mesma trava). A exigência da área de cada
   linha é defesa a mais: hoje só cargos que cuidam de todas as áreas têm `estoque.desfazer`.
   Produção com rendimento acima do dobro do previsto (ou abaixo de um décimo) pede confirmação.

14. **Contagem (PR 4, migração 0023)**: de itens (ex.: depois de "acabou" ou de venda sem
   saldo), **rápida do dia** (uma por área por dia, com até 5 itens escolhidos nesta ordem: faltou
   numa venda nos últimos 7 dias, mais divergiu nas contagens dos últimos 30, maior valor na área,
   mais tempo sem contar) e **inventário** da área. **Cega**: enquanto aberta, ninguém recebe o
   esperado. Ao contar, guarda-se o esperado daquele momento (sob a trava do item, somando livre,
   bloqueado e vencido do local); recontar acrescenta registro e vale o último. Ao fechar, um
   movimento "ajuste" (ligado à contagem) lança contado - esperado: falta sai do vencido, depois
   do que vence antes, depois do bloqueado, nunca além do que há agora; sobra entra num lote novo
   pelo custo médio (estimado), com a validade mais próxima do que já está no local. Item não
   contado não muda. Fechar ou cancelar acontece uma vez. A cegueira vale também fora da tela da
   contagem: enquanto houver contagem aberta do item numa área, quem não é da gestão (sem
   `estoque.desfazer`) não vê as quantidades dele nessa área no painel, no item, no histórico nem
   nas mensagens de recusa (perda, transferência, bloqueio, produção). A gestão (dono,
   administrador, gerente geral) continua vendo; se um gerente contar, para ele a contagem não é
   cega (CONFIRMADO pelo responsável em 25/11/2026).
   Se outra contagem ajustou (ou alguém desfez algo) depois de contado, o fechamento pede para
   contar de novo (nada de ajuste em dobro). Na contagem fechada aparecem o que o ajuste aplicou
   de fato e o valor lançado em cada linha (gravado no fechamento). A rápida pede 5 itens por padrão (a tela pode pedir até 20); a do
   dia cancelada não abre outra no mesmo dia (hipótese). `motorDoEstoque` é exportado para os
   outros arquivos do domínio; os apps não o usam (as rotas chamam só as ações com permissão).

### Nota de 26/12/2026: recusa cedo do estoque (plano G3, PR 1)
Na hora do pico, muitos envios do mesmo item esperam na fila da trava da linha do item (`FOR UPDATE`), e quem não tem
saldo esperava a fila inteira só para ouvir "sem saldo". Agora, **sem saldo, recusa antes de entrar na fila**:
- `consumirNaTransacao` aceita `recusarSemTravar`. Logo antes da trava, lê os itens sem `FOR UPDATE` e faz a mesma conta
  da parte travada: o livre (em uso e guardado, sem bloqueio nem vencido) menos o reservado por outros pedidos menos a
  margem do delivery, com a mesma soma exata por item e área e o mesmo arredondamento. A conta é uma função só
  (`quantoHaParaVenda`), usada pelas duas partes. Faltou: o mesmo "Sem saldo: ..." de sempre (e a mesma auditoria
  `sem_saldo` no envio). Havendo saldo, segue e confere de novo com a trava: **a conferência travada é a que vale** (outro
  envio pode levar o saldo nesse meio tempo, e aí ela recusa). A conferência cedo só recusa; nunca libera nada.
- **Uma leitura só** (revisão do PR 490; desde a faxina, item 49, uma para todos os itens e áreas do pedido): sem a trava, o
  livre do em uso e do guardado, o reservado, a margem e (na reserva) o reservado pela loja online vêm de UM único SELECT
  (`fotosParaVenda`). No READ COMMITTED cada
  instrução enxerga um retrato só do banco: uma gravação de outra conexão (um Pix confirmado, uma transferência do
  guardado para o em uso) aparece inteira ou não aparece. Leituras separadas juntavam o "antes" de uma com o "depois" da
  outra e recusavam uma venda que cabia (ex.: R = 4 lido antes do Pix, F = 6 lido depois: a conta dava 2 em vez de 6).
- **O que a conferência cedo garante, exatamente:** a recusa cedo só acontece se, num instante real e já gravado (o do
  retrato), o livre para venda daquele item e área era menor que o pedido. Ela não sabe o que está sendo gravado e ainda
  não terminou (uma entrada ou um desbloqueio em andamento, com a trava): nesse caso recusa como se o pedido tivesse
  chegado um instante antes dessa gravação, e o atendente toca em Enviar de novo. Todos os itens do pedido vêm do mesmo
  retrato (faxina, item 49).
- Ligada só no envio da comanda (`enviarRodada`) e na reserva (`reservarRodada`, Pagar da loja online, totem), que roda o
  mesmo laço do que falta antes e depois da trava, com a mesma leitura única.
- **Nunca** com a venda liberada pelo supervisor (`permitirFalta`), nunca com reserva ativa da rodada (a reserva já segura
  o saldo dela) e nunca na confirmação do pagamento online, nem quando a reserva venceu: ali qualquer recusa vira
  devolução do dinheiro de um pedido já pago, e o retrato pode ser de antes de uma gravação em andamento (ex.: o gerente
  desbloqueando o lote ao mesmo tempo). A confirmação sempre espera a trava.
- Não muda o RC-01: a baixa continua uma vez só, na mesma transação, com a trava. Evidência:
  `packages/dominio/testes/estoque-recusa-cedo.teste.ts` (recusa sem esperar com a linha travada por outra conexão até o
  fim do teste; espera comprovada na fila da trava quando há saldo; liberação e Pix, com reserva ou com ela vencida, não
  recusam cedo; margem do delivery; corrida; Pagar online sem pedido gravado; Pix confirmado e transferência do guardado
  durante a leitura cedo, com uma pausa que só existe nos testes), com sabotagens.

### Nota de 26/12/2026: fila própria do envio (plano G3, PR 2)
Na disputa pelo mesmo item, cada envio espera a trava do estoque segurando uma conexão. Com uma fila só, de 10 conexões
fixas, os envios parados ocupavam todas, e o caixa, a cozinha e "Meus pedidos" esperavam junto (carga de 25/12, G3).
Agora:
- **Uma fila pequena e separada para a transação que trava o estoque** no envio da comanda (`enviarRodada`, rota
  `POST /api/pedidos/enviar` da gestão) e no "Pagar" da loja online (`pagarPedidoOnline`, rota `/api/loja/pedir`):
  `bancoDoEnvio` (gestão, papel erp_app) e `bancoDoEnvioDaLoja` (loja, papel erp_loja), no mesmo banco e no mesmo papel da
  fila geral. Só a transação passa por ela; as conferências de antes (sessão, liberação do supervisor), a auditoria da
  recusa e tudo o que o "Pagar" faz depois da transação (o provedor, a cobrança em "aguardando", soltar a reserva se o
  Pix falhar, ler o pedido) continuam na fila geral, que espera o quanto for preciso: nada fica pela metade por falta de
  conexão.
- **Espera máxima de 5 s por uma conexão da fila do envio** (`ESPERA_DA_FILA_DO_ENVIO_MS`). Passou disso, recusa ANTES de
  abrir a transação, sem nada gravado (nem pedido, reserva, baixa, ticket, outbox ou auditoria de saldo): "Muitos pedidos
  ao mesmo tempo. Toque em Enviar de novo." (ou "Toque em Pagar de novo."), conflito (409), motivo `fila_do_envio`. Só os
  dois erros do pg-pool de falta de conexão a tempo viram essa recusa (`semConexaoATempo`), e só se a transação ainda não
  começou; qualquer outro erro sai como veio. O toque de novo é seguro: o envio repetido devolve o já enviado e a mesma
  chave do carrinho devolve o mesmo pedido.
- **Tamanho das filas por variável**, conferido ao ligar (instrumentation.ts da gestão e da loja: valor errado, o servidor
  não sobe e diz o que fazer): `ERP_BANCO_CONEXOES` (a geral, padrão 10, de 1 a 50) e `ERP_BANCO_CONEXOES_ENVIO` (a do
  envio, padrão 4, de 1 a 20). As duas juntas não passam de 40 por aplicativo (`TETO_DE_CONEXOES_POR_APLICATIVO`; revisão
  do PR 559): o PostgreSQL aceita 100 (`max_connections`, o padrão) para o sistema inteiro (gestão, loja, totem, site,
  worker, migrações e o terminal). Na loja, a geral, a das fotos (1) e a do envio somadas cabem no limite do papel
  erp_loja (`LIMITE_DE_CONEXOES_DA_LOJA`, 20; o padrão soma 15). No compose da homologação as variáveis não estão ligadas:
  vale o padrão até alguém medir e mudar.
- **O "toque de novo" no "Pagar" conta no limite por minuto** (revisão do PR 559, B3): a rota `pedir` da loja conta cada
  toque antes de fazer qualquer coisa (10 por minuto por IP e 10 por carrinho, `LIMITES.pedir`), inclusive o recusado por
  fila cheia. No pico (cenário f da carga), quem repete o toque muitas vezes pode chegar a "Muitos toques seguidos" antes de
  conseguir. Não foi mudado aqui: o limite é contado no banco antes do trabalho, e descontar a recusa depois pediria uma
  gravação a mais justamente no pico e uma conta nova com a janela do minuto (a recusa pode cair na janela seguinte e
  descontar o que não contou). Medir no cenário f e decidir junto do PR 3 do plano (o "tente de novo" da carga).
- **Hipóteses (o plano não decidia; foi a opção mais segura):**
  - A confirmação do pagamento online (aviso do Pix ou do cartão na gestão, conferência do worker) **não** usa a fila do
    envio: ali uma recusa por fila cheia viraria devolução do dinheiro de um pedido já pago, como na recusa cedo. Ela
    continua na fila geral e espera a trava como sempre.
  - O totem **não** ganha fila do envio neste PR: o papel erp_totem tem limite de 10 conexões, a fila do totem já usa as 10,
    e são poucos aparelhos pagando um de cada vez. Fica com a fila de sempre; a espera máxima do "Pagar" do totem é o PR 5
    do plano.
  - `reservarRodada` (sem rota) e o "Enviar" da estação da produção (outra coisa: o elevador) ficam como estão.
  - 4 conexões no envio: mais que isso só aumenta a fila na mesma trava; menos que isso faz envios de itens diferentes
    esperarem uns aos outros. Medir na carga (cenário f) e ajustar pela variável.
- Não muda o RC-01, a ordem das travas nem a conta do livre para venda (L = F - B - R): a transação é a mesma, só a conexão
  vem de outra fila. Evidência: `packages/dominio/testes/fila-do-envio.teste.ts` (os dois erros do pg-pool de verdade;
  fila cheia sem nada gravado e o mesmo toque depois com uma baixa só; a fila geral respondendo com os envios parados na
  trava; 12 envios com duas fichas dos mesmos itens em ordem trocada, sem 40P01 e nunca mais conexões que o tamanho da
  fila; espera curta com a trava presa; o "Pagar" com a fila cheia e com ela ocupada depois da transação),
  `apps/gestao/testes/fila-do-envio-api.teste.ts` (a rota e o aviso do Pix com a fila cheia),
  `apps/loja/testes/fila-do-envio-api.teste.ts` e `packages/banco/testes/conexoes-do-banco.teste.ts`, com sabotagens.

### Nota de 26/12/2026: espera máxima do estoque (plano G3, PR 3)
Continua a nota "recusa cedo" (PR 1): esta é a segunda metade da decisão "recusa cedo e espera máxima do estoque". Com
saldo, o envio ainda esperava a trava da linha do item (`estoque_item ... FOR UPDATE`) o quanto fosse preciso, e no pico
o atendente ficava olhando a tela girar. Agora:
- **No envio da comanda, cada espera por uma trava de linha de item dura no máximo ERP_ESPERA_ESTOQUE_MS** (padrão 3000
  ms). O limite é **por trava, não pelo envio inteiro** (revisão do PR 573, L1): o PostgreSQL conta o `lock_timeout` a
  cada linha que espera, e a trava dos itens pega as linhas uma por uma (em ordem de id). Um envio com N itens disputados,
  cada um preso por outra transação que solta um depois do outro, pode esperar até N x 3 s, mais até 5 s pela conexão da
  fila do envio (PR 2). O que é garantido: nenhuma espera por UMA linha passa da espera máxima, e quem passa recusa sem
  gravar nada. O total no pico é o que o cenário f da carga mede. O `lock_timeout`
  vale SÓ na instrução que trava os itens (`travarItensComEspera`, dentro de `consumirNaTransacao`, opção `esperaMaximaMs`):
  guarda o valor de antes, liga com `set_config('lock_timeout', ..., true)` (o mesmo que SET LOCAL: some no fim da
  transação e nunca passa para a próxima transação da conexão do pool) e devolve o de antes logo depois da trava. As
  outras travas da mesma transação (reposição, gatilhos do Clube) esperam como sempre.
- **Passou da espera:** o PostgreSQL desiste com o erro 55P03 e a transação inteira volta (nenhuma baixa, ticket, outbox ou
  auditoria). O erro sai cru de dentro (`consumirNaTransacao`, `enviarRodadaNaTrx`); **só a função de fora**
  (`enviarRodada`) o traduz em "Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo." (conflito, 409,
  motivo `estoque_ocupado`, com uma linha de aviso no log). O toque de novo é seguro: a rodada não foi enviada; enviada,
  o envio repetido devolve o já enviado (uma baixa só, RC-01).
- **Onde vale:** só no envio da comanda (`enviarRodada`, rota `POST /api/pedidos/enviar` da gestão), também com a
  liberação do supervisor e com reserva própria da rodada (quem envia é o atendente, que toca de novo).
- **Onde NUNCA vale:** a confirmação do pagamento online (`tratarPagamentoOnlineNaTrx`: aviso do Pix ou do cartão,
  conferência do worker), onde qualquer recusa vira devolução do dinheiro de um pedido já pago; o "Pagar" da loja online e
  do totem (`reservarRodadaNaTrx`, e o `enviarRodadaNaTrx` do "pagar na entrega" e do convênio), que é o PR 5 do plano
  (passou a valer no Pagar com o PR 5: nota "espera máxima no Pagar"). Nenhuma rota pública da loja mudou: o motivo
  `estoque_ocupado` não aparece nela.
- **Valor errado na variável: a gestão não sobe** (decidido, como as filas do PR 2): `esperaDoEstoqueMs` aceita só número
  inteiro de 100 a 10000 (milissegundos); vazia ou ausente, 3000. O `instrumentation.ts` da gestão confere ao ligar e para
  com a frase do que fazer. Um padrão silencioso esconderia o erro de quem configurou; recusar cada envio depois pararia a
  loja no pico. A conta também roda antes de abrir a transação do envio (nada gravado se, por algum caminho, faltasse a
  conferência ao ligar). No compose da homologação a variável não está ligada: vale o padrão.
- **Hipóteses (o plano não decidia):** `reservarRodada` (sem rota) fica sem espera máxima (a reserva é do "Pagar", PR 5); o
  "Toque em Enviar de novo" não guarda a senha da liberação: o supervisor digita de novo (cada tentativa já vai para a
  auditoria). 3 s é o valor do plano; medir no cenário f da carga e ajustar pela variável.
  Na tela do novo pedido, qualquer recusa com a liberação aberta (senha errada, estoque ocupado, fila do envio cheia, sem
  saldo) mantém o login e apaga a senha do supervisor (revisão do PR 573, L2; `liberar-sem-saldo.spec.ts`).
- **Carga:** o cenário f toca em "Enviar" de novo (até 5 vezes, 300 ms entre os toques) quando recebe `estoque_ocupado` ou
  `fila_do_envio`, e o relatório conta os toques. A medida (CARGA_CENARIOS=a,f CARGA_NIVEIS=1,5, main e branch no mesmo
  dia) fica para uma sessão sozinha na máquina.
- Não muda o RC-01, a ordem das travas (nada novo depois do estoque) nem a conta do livre para venda. Evidência:
  `packages/dominio/testes/estoque-espera-maxima.teste.ts` (a trava presa por uma baixa de verdade de outra transação:
  recusa sem gravar nada, a outra conclui com uma baixa, o toque de novo envia uma vez; presa menos que a espera: passa;
  dois toques de novo juntos: uma baixa; o `lock_timeout` volta ao de antes na mesma transação, com a trava seguinte
  esperando além da espera, e não passa para a próxima transação da mesma conexão; a variável; o Pix e o "Pagar" da loja
  esperando além da espera), `packages/dominio/testes/totem-pedido.teste.ts` (o "Pagar" e a confirmação do totem) e
  `apps/gestao/testes/fila-do-envio-api.teste.ts` (a rota com 409 `estoque_ocupado` e a partida da gestão), com sabotagens.

### Nota de 26/12/2026: trava do estoque mais curta (plano G3, PR 4)
A trava da linha do item (`estoque_item ... FOR UPDATE`) só solta no COMMIT: tudo o que a transação do envio faz depois
dela é tempo com o item preso para os outros envios do mesmo item. Antes, o detalhamento do consumo
(`pedido_item_consumo`), os tickets (`producao_ticket` e os itens) e o evento `producao.ticket_criado` da outbox eram
gravados depois da baixa, com a trava presa: 3 instruções a mais por ticket. Agora:
- **Gravados ANTES da trava, na MESMA transação.** `consumirNaTransacao` aceita `antesDaTrava`, que roda depois da recusa
  cedo e logo antes de `travarItens` (e, na baixa já gravada com a mesma chave, antes de devolver o gravado). O envio
  (`enviarRodadaNaTrx`) grava ali o detalhamento, os tickets e o evento de cada ticket, uma vez só. Sem baixa (nada com
  ficha), grava no mesmo ponto do envio, sem trava do estoque.
- **Não muda o RC-01:** a baixa continua uma vez só, na mesma transação do pedido e dos eventos da outbox. Recusou (sem
  saldo na conferência travada, trava ocupada, qualquer erro), a transação volta inteira: nenhum ticket, detalhamento ou
  evento fica. Sem saldo na recusa cedo, nada disso nem chega ao banco (a recusa cedo vem antes da gravação).
- **Ordem das travas:** nada novo depois do estoque; o que saiu de depois foi para antes. Os inserts movidos travam só as
  linhas que as chaves estrangeiras apontam (`FOR KEY SHARE`: a rodada e o pedido, já travados pelo envio, os itens da
  rodada, o produto, o tipo de produção, a ficha e a versão, o ingrediente, o adicional). Quem trava essas linhas em outro
  lugar usa quase sempre `FOR NO KEY UPDATE` ou `FOR SHARE` (disponibilidade, estimativa, produtos, fichas, combos), que
  não brigam com `FOR KEY SHARE`. As exceções são edições do ingrediente com `FOR UPDATE` (cadastro, custo, alergênicos):
  essas transações não travam o estoque, o pedido nem a rodada (nem por gatilho), então não fecham ciclo com o envio; no
  máximo o envio espera a edição terminar, agora ANTES de pegar a trava do estoque (antes esperava com ela presa). O
  gatilho `pedido_so_no_envio` trava a própria rodada (`FOR SHARE`), que o envio já tem. Sem impasse novo.
- **O horário do ticket mudou de lugar** (revisão do PR 600, L1): `producao_ticket.criado_em` (`DEFAULT clock_timestamp()`)
  agora é marcado ANTES da espera pela trava do estoque, então pode incluir até ~3 s dessa espera (a espera máxima do PR 3,
  por trava). Afeta o temporizador da cozinha, a ordem entre dois envios disputados e as medidas de preparo; efeito de
  segundos, aceito.
- **Fica com a trava presa** o que depende da baixa: o movimento e as linhas dele, a reposição e os avisos do estoque, a
  liberação do supervisor, a reserva convertida, o evento `pedido.rodada_enviada` (leva o movimento), a rodada enviada
  (com os gatilhos do Clube), a rodada seguinte do envio por partes e o "enviado" da mesa.
- **Medida deste PR, sozinho** (PostgreSQL local, sem carga real; antes da baixa em lote): 1 ticket de 1 item, 24 -> 20
  instruções com a trava presa; 4 tickets de 3 itens, 33 -> 20 (não cresce mais com os tickets).
- **Com a baixa em lote** (faxina, item 49, na mesma data): com a trava presa, o saldo, a reserva e a margem de todos os itens
  vêm de uma leitura cada, e os saldos, as linhas, o resumo e a reposição são gravados juntos; antes da trava, preços e fichas
  da rodada são lidos uma vez. As linhas, a ordem, os avisos e as recusas são os mesmos. Medido com este PR já dentro, 4 rodadas
  de cada, alternadas: 3 lanches com 13 insumos, 117 -> 21 consultas e 51 a 71 ms -> 12 a 17 ms com a trava presa (o envio
  inteiro, 79 a 113 -> 26 a 39 ms); 1 insumo só, sem diferença (21 consultas, 9 a 13 ms nos dois); 40 envios dos mesmos itens,
  10 ao mesmo tempo, 2,4 a 3,4 s -> 0,7 a 1,0 s.
- **Carga do Portão 3 em 5x** (2 rodadas sem o item 49 e 2 com ele; a máquina dividida com outros trabalhos): Enviar no almoço
  (a), mediana 98 e 111 -> 60 e 79 ms, p95 172 e 198 -> 108 e 132 ms, p99 214 e 301 -> 138 e 161 ms (46 a 76 envios por
  rodada). Na disputa (f) não deu para ver ganho: mediana 2,3 e 3,0 s -> 2,4 e 2,6 s. Consistência ok, sem impasse e sem
  resposta inesperada nas quatro.
- Evidência: `packages/dominio/testes/envio-trava-curta.teste.ts` (a contagem, a medida, quem perde a corrida no trecho
  travado sem deixar nada, a recusa cedo antes da gravação, reenvio, entrega e confirmação repetidas à estação, aviso do
  Pix repetido e ao mesmo tempo) e `pedidos-envio-lote.teste.ts` (a ordem dos inserts na transação) e
  `envio-estoque-lote.teste.ts` (o que a baixa em lote grava, e as idas ao banco que não crescem com os insumos), com sabotagens.

### Nota de 26/12/2026: espera máxima no Pagar da loja online e do totem (plano G3, PR 5)
A mesma espera máxima do PR 3 (por trava de linha, ERP_ESPERA_ESTOQUE_MS, padrão 3 s) agora vale também na reserva do
"Pagar":
- **Onde:** `reservarRodadaNaTrx` aceita `esperaMaximaMs` (a trava dos itens pela `travarItensComEspera`, a mesma do envio).
  Ligam `pagarPedidoOnline` (rota `pedir` da loja) e `pagarNoTotem` (rota `pagar` do totem), que leem a variável antes de
  abrir a transação. No "pagar na entrega" e no "a empresa paga tudo", o envio que vem depois na mesma transação trava os
  mesmos itens (já são da transação): a única espera é a da reserva.
- **Passou da espera:** 55P03, a transação inteira volta: nenhum pedido, item, reserva, cobrança, link, contato, desconto,
  fatura, troca de pontos do Clube, ponto ganho ou confirmação do celular (do totem) gasta; o provedor nem é chamado; a senha
  do dia só nasce na confirmação. Só as funções de fora traduzem: no `.catch` logo depois da transação do Pagar da loja
  (antes de qualquer outro reconhecimento de erro) e no `.catch` novo da transação do Pagar do totem: "Muitos pedidos ao
  mesmo tempo com este item. Toque em Pagar de novo." (conflito, motivo `estoque_ocupado`). O toque de novo com a mesma
  chave do carrinho faz UM pedido (a chave devolve o mesmo pedido e a mesma cobrança).
- **NUNCA na confirmação do pagamento online** (`tratarPagamentoOnlineNaTrx`: aviso do Pix ou do cartão, conferência do
  worker): ali qualquer recusa vira devolução do dinheiro; ela continua esperando a trava como sempre (a confirmação nunca
  reserva; o envio dela não liga a espera).
- **As rotas públicas mostram só a frase** (decidido): a da loja (`respostaDeErro`, `MOTIVOS_PUBLICOS`) não ganha o motivo
  `estoque_ocupado`, como a `fila_do_envio` (a tela da loja não usa motivo para isso; nada de "estoque" na resposta pública);
  a do totem já devolve só o código e a frase.
- **Valor errado na variável: a loja e o totem não sobem** (`instrumentation.ts` de cada um, como a gestão).
- **Carga:** o cenário f toca no "Pagar" de novo (até 5 vezes, com o mesmo carrinho) quando a rota responde "Toque em Pagar
  de novo"; cada toque conta no limite por minuto da rota (10 por IP e por carrinho; nota do PR 2).
- Não muda o RC-01 nem a ordem das travas (a reserva continua depois do pedido e da rodada). Evidência:
  `packages/dominio/testes/estoque-espera-maxima-pagar.teste.ts` (no papel erp_loja: recusa sem gravar nada em todas as
  tabelas do Pagar, a mesma chave depois faz um pedido e tocada de novo não grava mais nada; presa menos que a espera, espera
  e reserva; corrida pela última porção; o `lock_timeout` não fica na conexão), `totem-pedido.teste.ts` (o Pagar do totem
  recusa sem nada gravado, a mesma chave cobra uma vez, a confirmação do Pix espera e passa), `estoque-espera-maxima.teste.ts`
  caso 6 (a confirmação do Pix espera), o pagar na entrega (`entregas-na-entrega.teste.ts`) e "a empresa paga tudo"
  (`loja-convenio.teste.ts`) com a trava presa menos e mais que a espera (revisão do PR 612: passa com uma baixa, um ticket e
  um evento; recusa sem pedido, desconto, fatura, reserva, baixa, ticket nem outbox, e o limite do convênio não muda), as
  rotas (`apps/loja/testes/fila-do-envio-api.teste.ts`,
  `apps/totem/testes/rotas.teste.ts`: 409 só com o erro e a frase; a partida com a variável errada), com sabotagens.

### Adendo de 29/12/2026: chave ao abrir a contagem (migração 0179)
- `abrirContagem` (itens ou inventário) aceita `chave`, como os lançamentos do motor: trava a chave
  (`pg_advisory_xact_lock`), e a mesma chave com o mesmo conteúdo (tipo, área, motivo, itens; sem o autor) devolve a
  contagem já aberta; com outro conteúdo recusa ("já foi aberta com outros dados"). Colunas `chave` e `assinatura` em
  `estoque_contagem`, com índice único parcial (garantia final). Sem chave, como antes. A rápida do dia não usa chave (já é
  uma por área e dia). A tela manda a chave e troca depois de cada abertura.
- Evidência: `estoque-contagem.teste.ts` ("chave ao abrir a contagem (0179)": toque duplo, outro conteúdo, quem não é da
  área, duas chamadas presas na mesma trava e cinco ao mesmo tempo abrem uma só). Sabotagens: sem a trava, as duas
  chamadas não esperam; sem devolver a já aberta, o índice único recusa a segunda (23505).
- Revisão do PR 693 (29/12/2026): a trava da chave usa o prefixo `estoque_contagem_chave:` (padrão `<assunto>_chave:`
  do projeto, como `pedido_chave:` e `funcionario_desconto_chave:`). O `estoque_contagem:<id>` é só da contagem aberta
  (contar e fechar): com o mesmo prefixo, uma chave só de algarismos ("12345678") esperaria quem conta a contagem de
  mesmo número. Sem migração (a trava é só no código). Evidência: `estoque-contagem.teste.ts` ("a trava da chave não é
  a da contagem aberta").
- Chave nas telas do estoque (revisão do PR 711, 29/12/2026): a chave troca SÓ quando o servidor grava (2xx); na recusa
  (4xx), no 5xx e sem conexão ela fica. O 409 "já foi gravado (aberta) com outros dados" quer dizer que a 1ª tentativa
  GRAVOU e a resposta se perdeu: com chave nova, o toque seguinte (com o campo corrigido) gravaria de novo (perda ou
  entrada em dobro). A recusa comum desfaz a transação e não guarda a chave: reenviar com ela, corrigido, grava normal.
  Vale para a contagem (`Contagens.tsx`), o `useEnvio` (`envio.ts`, os outros formulários do estoque), o Dar entrada e o
  corrigir custo das Compras. Evidência: `apps/gestao/testes-tela/estoque-contagem-chave-e-lancado.spec.ts` (gravou,
  resposta cortada, campo corrigido, 409 com a frase, novo toque: uma gravação só, na contagem, na perda e na entrada).

## Alternativas descartadas
- Saldo calculado só pela soma das linhas: lento e difícil de travar; o saldo materializado com
  a linha ao lado dá as duas coisas.
- Custo por lote (PEPS de custo): mais exato no papel, mas muda o custo do prato a cada lote e
  complica o ajuste sem lote; o custo médio é o padrão da casa (confirmado em 25/11/2026).
- Entre áreas, entrar direto no destino com "quem recebeu" informado por quem manda (era a
  hipótese até 25/11/2026): o responsável decidiu que quem recebe confirma.
- Desfazer a transferência pendente como estorno comum: deixaria o recebimento pendente sem nada a
  receber; a recusa faz o mesmo caminho com o motivo de quem recebe.
- Saldo negativo na venda sem saldo: esconderia a diferença; gravar o que faltou deixa a
  contagem corrigir.

## Consequências
- A E11 chama `consumirNaTransacao` com a chave do pedido e a fração exata da ficha.
- A E10 lê as linhas automáticas (começou a usar o guardado) e os totais para as linhas de
  reposição; a reserva (R) entra na E11.
- Próximos PRs da E09: compra com nota e foto, saldo inicial por planilha, correção do custo;
  produção de preparo com rendimento real e desfazer; contagens; telas e relatórios.

## Critério de aceite e evidência
`packages/dominio/testes/estoque.teste.ts` contra PostgreSQL real: em uso 6 + guardado 40,
consumo 10 → passagem automática de 4; custo médio e zerar; o que vence primeiro sai primeiro;
vencido e bloqueado fora do consumo; permissão por área e de custos; repetição; última porção
disputada (quem chega depois espera e recebe "sem saldo"); pedidos em ordem trocada sem impasse;
20 consumos simultâneos com passagem do guardado fecham exato; supervisor não vê o total nem o
histórico da cozinha; reenvio do consumo por outro autor.
`packages/dominio/testes/estoque-recebimento.teste.ts`: "a receber" não é vendável, consumido,
contado, perdido, bloqueado nem transferido; confirmar move (custo médio inalterado); recusar
devolve aos mesmos lotes, área e local; dois recebimentos do mesmo lote; repetição pela chave;
confirmação dupla e confirmação x recusa ao mesmo tempo (Promise.all) aplicam uma só; quem não
pode recebe `sem_permissao` (auditado); área alheia ("não encontrado", igual a id inexistente);
quem manda não recebe; contagem cega não vaza; desfazer recusado; imutável. Contagem com
pendente (cenário da revisão: 500 g na cozinha, 300 g a receber na cafeteria; contar recusado,
confirmar, contar; total 500); contado antes de a transferência chegar (fechar recusa; confirmado,
pede recontagem); rápida e inventário pulam o item; conferência acusa "a receber" sem recebimento.
Mutação (PR 146): sem cada checagem nova (abrir, contar, fechar, rápida, inventário, recontagem
por confirmação, área no "não encontrado", quem manda, lista, conferência), um teste falha. Teste de mutação: sem o FOR UPDATE do recebimento, o teste de concorrência falha (a
segunda chamada cai no CHECK do saldo em vez de "já foi confirmado"); contando o "a receber" como
livre, três testes falham. Testes de mutação: sem a trava do item ou
sem a trava da chave, os testes de concorrência falham. A ordem das travas é defesa a mais (um
único SELECT ... FOR UPDATE já trava na ordem lida); nenhum teste a isola.
