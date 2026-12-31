# 0081: Painéis (E33): quem vê cada número e "o número abre a origem"

- Data: 29/12/2026
- Status: aceita em parte. O "ok para construir" da E33 é do responsável (29/12/2026), com as respostas: quer o desempenho
  de cada atendente ("Sim!", H2), quer **todos** os indicadores, com **filtros livres para os sócios** ("que os sócios
  possam escolher filtrar como quiserem"), e a ordem fica por nossa conta. A tabela de quem vê o quê (H1, abaixo) foi
  **confirmada pelo responsável em 29/12/2026**: o gerente (não sócio) vê as vendas em R$ de Hoje, Ontem e 7 dias; Mês e
  o período livre, só os sócios (e quem já tem o faturamento). H10 e H11 seguem hipóteses.
- Assunto da sessão: E33, PR 1 (base) e PR 2 (vendas, equipe, cancelamentos e descontos). Plano: `cerebro/frentes/plano-e33-paineis.md`.

## Contexto
**Fato:** o roteiro pede a E33 pronta quando "os números abrem a origem" (RC-16, "Indicadores acompanhados"). A gestão já
tem a tela Hoje e o Relatório de vendas, com uma definição de venda só (`itensVendidos`) e as regras de quem vê o dinheiro e
os pedidos (decisão 0042, partes 2 e 10). Nenhum número abre ainda a lista que o forma.

**Fato:** a margem por item depende das calculadoras (E32), em construção. Os números de venda não dependem dela.

**Fato:** o supervisor não vê valor de venda (decisão 0042, parte 2) e, no Histórico, vê só os pedidos do salão (RC-17). O
financeiro vê o dinheiro do dia, mas não a contagem dos pedidos (decisão 0042, parte 10). O gerente (não sócio) não vê
margem, lucro nem o faturamento do mês (RC-12, decisão 0041).

## Decisão
### 1. A área "Painéis" (`/relatorios/paineis`, modelo Painel)
No menu agrupado, grupo **Relatórios**, item **Painéis**; no aplicativo Financeiro, o mesmo item (seguindo o faturamento,
como o Relatório de vendas, para o gerente não ganhar o aplicativo Financeiro). Montada no servidor (`paineisDeVendas`),
sem rota para a página; o filtro vem do endereço.

**Filtros (H8 do plano):** os períodos do Relatório de vendas (Hoje, Ontem, 7 dias, Mês, Personalizado até 366 dias), no
fuso da loja, sempre comparando com o período anterior (Hoje e Ontem: o mesmo dia da semana passada); e o **canal** (mesa,
balcão, retirada, totem, delivery). Mês e Personalizado são os filtros livres dos sócios (pedem `faturamento.ver`). Os
próximos PRs da E33 acrescentam os filtros do assunto deles (atendente, categoria, dia da semana).

**Primeiros números (PR 1):** vendas, pedidos e tíquete médio contra o mesmo dia da semana passada; vendas por hora do dia
(somadas nos dias do período); os 10 mais vendidos, com o anterior. Escolhidos por não dependerem da margem (E32).

### 2. Quem vê o quê (H1, confirmada pelo responsável em 29/12/2026; uma ação nova só para abrir a área)
Ação nova **`paineis.ver`** (abrir a área e a rota da origem): sócios, administrador, programador, gerente, financeiro e
supervisor. Nenhuma ação que já existia mudou. Dentro da área, cada dado pede a ação que **já** o protege nas outras telas:

| O que | Ação | Quem vê |
|---|---|---|
| Abrir os Painéis | `paineis.ver` (nova) | sócios, administrador, programador, gerente, financeiro, supervisor |
| Valores em R$ (vendas, tíquete, R$ por hora e por produto) | `caixa.fechamentos_ver` | todos acima, menos o supervisor |
| Pedidos (contagem, lista dos pedidos, mais vendidos) | `pedidos.ver_todos` | todos acima, menos o financeiro |
| Só os pedidos do salão (sem o delivery) | cargo supervisor (regra do Histórico, RC-17) | supervisor |
| Mês e Personalizado | `faturamento.ver` | sócios, administrador, programador, financeiro |
| Margem e lucro (PR 5, com a E32) | `custos.ver` e `faturamento.ver` (`podeVerLucroBruto`) | sócios, administrador, programador, financeiro (o gerente não) |

Caixa, atendente, cozinheira, auxiliar, motoboy e contador: recusados (página e rota), com a recusa na auditoria.
O que o cargo não vê não é somado (a consulta põe zero no lugar do valor ou da contagem) nem enviado (vem nulo do servidor),
e não serve de desempate: na ordem dos mais vendidos, o empate em unidades desempata pelo valor só para quem vê R$; para os
outros (o supervisor), pelo produto. O supervisor vê "por hora" em pedidos; o financeiro, em R$.

### 3. "O número abre a origem"
- Todo número do painel é um botão que abre uma **gaveta** com a lista que o forma, lida da rota
  `GET /api/paineis/origem` (`origemDoNumero`) com **o mesmo filtro** do painel e o número escolhido (`alvo`: vendas,
  pedidos, ticket, hora, produto), o período (este ou o comparado) e a página (50 linhas).
- A origem pede **a mesma permissão do número** (`acoesDoAlvo`): vendas pede o dinheiro; pedidos e produto pedem os
  pedidos; o tíquete, os dois; a hora, um dos dois. A recusa vai para a auditoria (`exigir`).
- Quem vê os pedidos recebe **os pedidos** (número, hora do primeiro envio, canal, unidades e valor, se vê o dinheiro);
  cada um abre no Histórico, com a regra do Histórico para quem está olhando. Quem vê só o dinheiro (o financeiro) recebe a
  **soma por dia**, para não revelar a contagem dos pedidos.
- A gaveta mostra a **soma da lista inteira** (todas as páginas). O número e a lista vêm da mesma consulta das linhas
  vendidas, com o mesmo filtro e os mesmos limites; no "por hora" de Hoje, o período comparado vai até o fim do dia.
- **H9:** nenhum dado pessoal de cliente na lista (nem nome, nem telefone).

### 3a. O número e a lista no mesmo instante (B1 da revisão, 29/12/2026)
- **Fato:** com a loja vendendo, o painel calculado às 13h00 e a gaveta aberta às 13h05 liam "agora" cada um: a lista
  trazia a venda das 13h01 e deixava de somar o número da tela (e, aberta antes da meia-noite e tocada depois, o "Hoje" da
  gaveta era o dia seguinte).
- **Decisão:** o painel devolve o instante em que foi calculado (`agora`); a gaveta manda esse instante (`instante`) à
  origem, que lê as vendas enviadas **e os cancelamentos** (de item e de pedido) feitos até ele (`itensVendidos` com
  `cancelamentosAte`; sem a opção, a tela Hoje e o Relatório continuam como antes). Assim a lista do instante reconstrói o
  que valia naquele instante, mesmo com venda ou cancelamento depois. No Personalizado que acaba hoje, o período vai até o
  instante (não até a meia-noite).
- **O servidor valida o instante:** não pode ser do futuro e tem de ser do mesmo dia da loja de agora (fuso da loja). Fora
  disso, recusa com o código novo **`desatualizado`** (HTTP 409, `dados.motivo = "painel_desatualizado"`), sem auditoria de
  permissão (não é recusa de cargo). Nunca aceita instante arbitrário: um dia antigo passaria por "Hoje" e furaria o
  `faturamento.ver` do Mês e do Personalizado. Sem `instante`, vale o de agora.
- **A tela confere antes de afirmar:** compara a soma que chegou com o número do painel. Se a origem recusar o instante ou a
  soma diferir (ex.: uma gravação que terminou depois do cálculo com horário de antes), a gaveta atualiza o painel
  (`router.refresh`), avisa "O painel foi atualizado." (aviso neutro: vale também para a virada da meia-noite e para um
  cancelamento), volta à página 1 e lê a lista de novo com o instante novo. **No máximo 2 atualizações por abertura da
  gaveta** (cada atualização traz um instante novo; com a loja vendendo sem parar isso viraria um laço): depois para e mostra
  "Os números mudaram enquanto você olhava. Feche e abra de novo." Só diz "a lista inteira soma o número do painel" quando bate.
- A gaveta mostra até que hora a lista vai ("29/12/2026, até 13:05"; a comparação de Hoje vai até a mesma hora da semana
  passada; o "por hora" da comparação, até o fim do dia). Em Hoje, a hora que ainda não chegou fica "ainda não chegou"
  (nula), como no Relatório de vendas. Ao trocar de período ou de página, a lista velha some e aparece "Carregando"; a
  resposta atrasada é descartada.

### 4. Hipóteses novas deste PR
- **H10:** a rodada de um pedido conta na hora em que foi enviada para a produção. Um pedido de mesa com rodadas em horas
  diferentes aparece em cada uma delas no "por hora" (em pedidos, conta uma vez em cada hora); no total do período, conta
  uma vez. Reversível.
- **H11:** a origem do financeiro é a soma por dia (não a lista dos pedidos). Reversível; se o responsável quiser que o
  financeiro veja os pedidos, muda a regra da decisão 0042 (parte 10) junto. **Recorte fino (limite conhecido):** com os
  filtros de canal e de hora, um dia com um pedido só mostra o valor daquele pedido (a soma de 1 pedido é o valor dele), e o
  financeiro pode deduzir que houve um pedido. É o mesmo que o Relatório de vendas já mostra por canal e por hora; a regra
  da 0042 esconde a contagem e a lista dos pedidos, não o valor do canal ou da hora.

### 5. PR 2: vendas por canal e por dia da semana, desempenho por atendente, cancelamentos e descontos (29/12/2026)
- **Por canal:** vendas, pedidos, tíquete e participação de cada canal (os mesmos números do Relatório de vendas). A linha abre
  a lista das vendas (ou dos pedidos, para quem não vê R$) com o canal como filtro.
- **Por dia da semana:** somado nos dias do período, na mesma medida do "por hora" (R$ ou pedidos). Abre `diaDaSemana`.
- **Por atendente (H2, "Sim!" do responsável):** quem lançou o item (`pedido_item.lancado_por`): vendas, pedidos (em que ele
  lançou item), tíquete e o que se cancelou dos itens dele no período. Cada célula abre a lista com o atendente como filtro.
- **Cancelamentos:** os feitos no período (pela hora do cancelamento, não da venda), de item (`pedido_item_cancelamento`, pelo
  tipo do motivo) e de pedido inteiro. Quantos, unidades e R$; por motivo e por quem cancelou. Abre `cancelamentos` (com
  `motivo` e `pessoaId`).
  - **Pedido inteiro (B2 da revisão do PR 730):** o único caminho real que cancela um pedido já enviado é o cancelamento do
    pedido online pago pela gerência (`cancelarPedidoOnlinePago`). Ele cancela cada item com o motivo "outro", NA MESMA
    TRANSAÇÃO, com a chave `loja-online-<pedido online>-<item>`, e depois grava o fim "cancelado". Os Painéis reconhecem esses
    cancelamentos pela chave (com o fim "cancelado" do pedido) e os contam como UM cancelamento "Pedido inteiro cancelado", na
    hora do fim, por quem cancelou, com o motivo escrito no cancelamento online; as unidades e o R$ são os dos itens. Por que a
    chave: a hora não serve (cada linha grava a do relógio, alguns milissegundos depois da outra) e o número da transação
    (`xmin`) muda num restauro de cópia de segurança. O comentário no `loja-estorno.ts` avisa que mudar a chave muda o painel.
  - **Defesa:** um fim "cancelado" com itens enviados que ainda valiam (caminho que hoje não existe) entra no mesmo evento,
    com o que ainda valia de cada item; o que já estava cancelado não conta de novo.
- **Descontos:** quantos foram lançados no período (os mesmos tipos que os Fechamentos do caixa contam), por tipo e por quem
  autorizou. Abre `descontos`. O motivo do convênio fica escondido como nos Fechamentos do caixa.
  - **Quem autorizou (L2):** só quem de fato autorizou. O desconto de funcionário grava o próprio beneficiado como
    "autorizado por": vai para "Sem autorização de outra pessoa"; o autor técnico (loja online, totem) vai para "Sistema".
    Nenhum dos dois abre a lista por pessoa.
  - **Filtro de atendente (L4):** o desconto conta para o atendente se ele tem no pedido um item que valeu no instante
    (enviado, não tirado e não cancelado por inteiro até o instante).
- **Filtros novos:** atendente (`atendenteId`) e categoria (`categoriaId`), além de período e canal; todos juntos. O atendente
  que vem do endereço tem de ser uma pessoa da equipe com cargo nesta unidade, nunca o autor técnico (L5). As opções das
  pílulas são as categorias e os atendentes com venda OU cancelamento no período, sem os filtros de atendente e de categoria
  (com um deles ligado, as outras opções continuam; L6).
- **Texto livre (B1 da revisão do PR 730):** o motivo escrito do cancelamento e o do desconto (o de funcionário grava
  "Funcionário NOME, 15%" e, ao trocar, "maior que o desconto anterior de R$ X") só vai para quem tem `usuarios.gerenciar`.
  Para os outros (o supervisor), o servidor nem lê o texto do banco: vai o motivo padronizado ("Outro motivo") ou o tipo do
  desconto ("Desconto de funcionário").
- **Quem vê (sem ação nova):** o desempenho de cada pessoa pelo nome (a tabela por atendente, "por quem cancelou", "por quem
  autorizou", o filtro de atendente e o texto livre dos motivos) pede **`usuarios.gerenciar`**, a ação de quem já gerencia a equipe (sócios,
  administrador, gerente e programador). O supervisor e o financeiro não veem o desempenho dos colegas; o atendente, o caixa e
  a cozinha nem abrem os Painéis. Filtro de atendente ou pessoa sem a ação: recusado e na auditoria.
- **Hipóteses novas:**
  - **H12:** cancelamentos e descontos são listas de pedidos: pedem `pedidos.ver_todos`. O financeiro não os vê (vê o dinheiro
    sem os pedidos, H11). O supervisor vê os do salão, em quantidade, sem R$ e sem nomes.
  - **H13:** o desconto aparece em **quantidade**, sem R$: o valor do desconto é calculado pela conta do pedido no caixa (com
    serviço, partilha, Clube e convênio) e não fica gravado num lugar só. Mostrar R$ pediria guardar o valor no fechamento da
    conta (uma decisão à parte). Os Fechamentos do caixa também listam os descontos sem valor.
  - **H14:** atendente = quem lançou o item. Pedidos do totem e da loja online (autores técnicos) não têm atendente e ficam
    fora da tabela (a soma das linhas pode ser menor que o total). Um pedido com itens de duas pessoas conta para as duas.
  - **H15:** o cancelamento conta no período em que foi feito (não no da venda). O pedido inteiro cancelado entra como um
    cancelamento, com o motivo "Pedido inteiro cancelado" e o texto do cancelamento online (ver acima).
  - **H16:** cada desconto lançado conta, mesmo que depois trocado por outro; "tirar o desconto" (tipo "nenhum") não conta.
  - **H17:** com o filtro de categoria, os descontos somem (o desconto é do pedido inteiro) e a tela diz por quê.

### 6. PR 3: Tempos (prometido x realizado da cozinha e da entrega; tempo real de preparo)
- **Onde:** uma aba "Tempos" na área Painéis (`/relatorios/paineis?painel=tempos`), ao lado de "Vendas". Só os filtros de
  período e de canal (o atendente e a categoria são da aba Vendas); o Personalizado fica só na aba Vendas por enquanto: pedido
  pelo endereço, a aba Tempos cai para 7 dias, com a pílula de 7 dias marcada e o aviso (L2 da revisão do PR 742).
- **Cozinha:** cada rodada enviada no período, com o prometido que a estimativa gravou no envio (decisão 0037) e o realizado
  (quando o último item que valia ficou pronto). Rodadas, no prazo, atrasadas, atraso médio (só das atrasadas) e "ainda na
  produção"; o período anterior ao lado. Abre `rodadas` (com `situacao`).
- **Atraso médio (B1 da revisão do PR 742; decisão do coordenador):** sempre só das atrasadas, no painel, na gaveta, nas
  rodadas e nas entregas. A lista de todas as rodadas (ou entregas) mostra o atraso médio só das atrasadas e diz de quantas;
  a gaveta confere o número E o atraso médio com o painel. O atraso de cada linha é calculado uma vez, no banco, em segundos
  inteiros para cima: a linha, o total da lista e o painel somam o mesmo número (L5).
- **Entrega (H5 do plano):** cada pedido da loja online entregue no período (o "Entregue" do motoboy, E29). O sistema não
  guarda a previsão mostrada ao cliente (ela é calculada na hora); o prometido é refeito das partes gravadas (**H18**). Abre
  `entregas` (com `situacao`); a lista mostra a parte da cozinha (pronto depois do prometido dela) e a da rua (viagem maior
  que o tempo do bairro).
- **Tempo real de preparo:** do último "Em preparo" que vale ao primeiro "Pronto" que vale, com a mesma regra da estimativa
  (decisão 0037): só itens de 1 unidade (um lote não é o tempo de um) e medidas de 20 s até 3 vezes o cadastro (no máximo
  3 h). Média por produto (com o tempo do cadastro ao lado), por estação (a do "Pronto") e por turno (o do início). Abre
  `preparos` (com `produtoId`, `estacaoId` ou `turnoId`); a média do número é a soma da lista ÷ quantas medidas.
- **No instante do painel:** os toques da cozinha, os "desfeitos", os cancelamentos e os passos da entrega depois dele não
  contam; um "Pronto" desfeito até ele não vale (vale o seguinte).
- **Hipóteses novas:**
  - **H18 (refeita pelo B2 da revisão do PR 742; decisão do coordenador):** prometido da entrega = o pronto que a cozinha
    estimou no envio (a hora do envio + os segundos da estimativa, `em + pronto_s`, da rodada que fica pronta por último, sem
    arredondar) + o prazo a mais da casa + o tempo do bairro, os dois como estavam no "Pagar", arredondado UMA vez, para
    cima de 5 em 5 minutos no relógio, como a página de acompanhamento mostra ao cliente (`previsaoParaOCliente`). Antes
    partia do prometido da cozinha já arredondado e arredondava de novo (ficava mais folgado do que o cliente viu: envio às
    13:02 com 11 min de cozinha e +30 dava 13:50, e o cliente viu 13:45). A parte da cozinha na lista da entrega usa o mesmo
    pronto estimado. Pedido sem a estimativa do envio fica fora, e o painel diz quantos ("N entregas sem previsão gravada,
    fora da conta"; L2 da 2ª revisão do PR 742). O prazo da casa e o tempo do bairro são os do "Pagar" (versões até a
    criação do pedido online); o teste muda os dois depois e o prometido não muda (L1).
  - **H19:** os Tempos são listas de rodadas, entregas e itens de pedidos: pedem `pedidos.ver_todos`. O financeiro não vê; o
    supervisor vê só o salão (sem entregas, que são do delivery). Sem R$ e sem nomes de pessoas.
  - **H20:** o turno é o do cadastro de hoje (a tabela de turnos não guarda versões): mudar um turno muda o passado.
  - **H21:** pedido cancelado não entra na cozinha (não fica "ainda na produção" para sempre).
- **Desempenho (medido em 29/12/2026):** num PostgreSQL só da medida, com um ano de dados (146.400 pedidos, 2 itens cada, com
  a estimativa do envio, o "Em preparo" e o "Pronto"): o painel de 7 dias em 1,8 a 2,3 s e o do Mês em 3,1 a 3,6 s; a lista
  das rodadas do Mês em 1,2 s; a dos preparos do Mês em 2,4 s (era 4,3 s com a medida lida duas vezes; agora uma vez só). Sem
  índice novo: os que a cozinha e a estimativa já têm (por situação e hora, por rodada) servem.

### 7. PR 4: Venda perdida (tempo sem venda e estimativa; migração 0204)
- **Onde:** a aba "Venda perdida" na área Painéis (`/relatorios/paineis?painel=venda-perdida`), ao lado de "Vendas" e
  "Tempos". Só os filtros de período e de canal; o Personalizado cai para 7 dias, como na aba Tempos.
- **O registro (H3 do plano; migração 0204):** uma ronda do worker, de 5 em 5 minutos (`paineis-sem-venda`), olha a
  disponibilidade de todos os produtos (RC-09, `calcularDisponibilidade`) nos dois canais dela, a loja (balcão, mesa,
  retirada e totem) e o delivery, e grava só o começo e o fim de cada período "sem venda" (`produto_sem_venda` e
  `produto_sem_venda_fim`), com a ronda (`produto_sem_venda_ronda`) que viu cada ponta. Fica fora da transação do pedido: não
  mexe no RC-01 nem na baixa. Erro máximo de 5 minutos em cada ponta. O banco confere: o começo e o fim são a hora de uma
  ronda da mesma unidade, um período aberto por produto, canal e unidade, e nada muda nem se apaga (RC-17). Só o worker
  grava; a gestão só lê. A volta da migração é recusada com algum período gravado.
- **Hipóteses novas:**
  - **H22:** "sem venda" é esgotado pelo estoque ou "acabou" pela produção, SÓ no horário de venda: fora do horário o produto
    não está à venda de propósito. O "acabou" também vem da ronda (não do registro do toque), pela mesma razão: o "acabou"
    marcado à noite não conta as horas com a loja fechada. Troca de motivo (de esgotado para "acabou") fecha um período e
    abre outro.
  - **H23:** a conta da disponibilidade é a interna (a mesma da lista de produtos da gestão): as últimas porções que a "regra
    das 3" guarda para o balcão não são venda perdida no delivery, são escolha da casa.
  - **H24:** a venda perdida não lista pedidos nem pessoas: abre para quem abre os Painéis (`paineis.ver`); o R$ da
    estimativa só com o dinheiro (`caixa.fechamentos_ver`); as unidades da estimativa só com os pedidos
    (`pedidos.ver_todos`), como as quantidades no resto dos Painéis: o financeiro vê o tempo e o R$, sem unidades (L2 da
    revisão do PR 749, decisão do coordenador); o supervisor vê só a loja (sem o delivery) e sem R$.
  - **H25:** a estimativa (H4 do plano) é hora a hora, no fuso da loja: a média do que o produto vendeu (os itens enviados,
    sem os cancelados) nas 4 semanas anteriores, no mesmo dia da semana e na mesma hora, no mesmo canal (e na mesma origem,
    com o filtro de canal), vezes a parte da hora que ficou sem venda, pelo preço BASE de HOJE do cardápio no canal (o do
    produto: sem tamanhos nem adicionais, que a estimativa não inclui; L3 da revisão do PR 749). Arredondada
    por período (décimos de unidade e centavos), para o painel e a lista somarem igual. "Sem base": produto cadastrado há
    menos de 4 semanas antes do começo do período (fica fora da estimativa, mas o tempo sem venda conta). Limite conhecido:
    se o produto também ficou sem venda numa semana da base, a média sai menor.
  - **H26:** um buraco do worker (mais de 15 minutos entre duas rondas) fecha os períodos abertos na última ronda antes do
    buraco: o tempo sem conferir não conta como "sem venda". Se ainda estiver sem venda, a ronda seguinte abre outro. O
    painel faz o mesmo enquanto o worker está parado (B2 da revisão do PR 749, decisão do coordenador): se a última ronda
    até o instante tem mais de 15 minutos, o período aberto termina nela (e não no instante). Assim a lista do mesmo
    instante não muda depois que o worker volta e grava o fim. Limite conhecido (L3 da 2ª revisão do PR 749): se o worker
    parou logo depois de uma ronda e o painel foi lido antes de completar 15 minutos sem ronda, o aberto foi até o instante;
    quando o worker volta, o fim fica na última ronda, e a lista do mesmo instante encolhe até 15 minutos. A gaveta percebe
    (a soma difere do número), atualiza o painel e avisa.
  - **H27:** "Itens esgotados por dia" conta os produtos e os períodos pelo dia do começo (dentro do período do painel); o
    período que passa da meia-noite conta inteiro no dia em que começou.
- **Tempo e vezes por produto, com os canais juntos (B1 da revisão do PR 749; decisão do coordenador):** sem o filtro de
  canal, os períodos do mesmo produto que se sobrepõem (ou se encostam) entre a loja e o delivery viram um só, com a união
  dos horários: sem venda na loja e no delivery na mesma hora conta uma vez (o produto X sem venda na loja das 13h30 às
  14h30 e no delivery das 13h às 15h ficou 2 h sem venda, uma vez). A estimativa desse período junto é a SOMA das dos
  canais (as vendas de cada canal são diferentes). A lista mostra os períodos juntos (escolhido por ser o mais claro: cada
  linha soma no número, sem contar a mesma hora duas vezes), com os canais na linha ("Loja e Delivery"). Com o filtro de
  canal, cada linha junta os períodos encostados daquele canal: na troca de motivo (de esgotado para "acabou"), os dois
  períodos do mesmo canal se encostam e viram uma linha só, com os dois motivos (L2 da 2ª revisão do PR 749). Períodos
  encostados (loja 10h-11h e delivery 11h-12h: 2 h, 1 vez) e encaixados (loja 10h-14h, delivery 11h-12h e 13h-15h: 5 h,
  1 vez) contam como um só.
- **Números:** tempo sem venda, vezes, produtos, a estimativa em unidades e (com o dinheiro) em R$, com o período anterior;
  por produto (os 20 com mais tempo sem venda) e por dia. Cada número abre `semVenda` (com `produtoId` ou `dia`), a lista dos
  períodos cortados no período e no instante do painel (o aberto vai até o instante e aparece "ainda sem venda").
- **Desempenho (medido em 30/12/2026):** num PostgreSQL só da medida, com um ano de vendas (146.400 pedidos, 2 itens cada) e
  30 dias de períodos sem venda (até 20 por dia, de 40 min a 3 h): o painel de 7 dias em 1,8 a 2,0 s e o do Mês em 2,6 a
  3,7 s; a lista do Mês em 1,2 a 1,7 s. Sem índice novo nas vendas (a base usa o índice da hora do envio).

### 8. PR 6: Estoque (giro e dias de estoque; sobra de produção x produzido, D6)
- **Onde:** a aba "Estoque" na área Painéis (`/relatorios/paineis?painel=estoque`). Só os filtros de período (o
  Personalizado cai para 7 dias, como nas abas Tempos e Venda perdida) e de área do estoque. Sem migração e sem ação nova.
- **Quem vê (H30):** quem abre os Painéis vê as áreas do estoque que cuida (`estoque.cozinha`, `estoque.salao`), ou todas com
  `custos.ver_estoque` (o financeiro, decisão 0064); pedir uma área que não cuida é recusado (na auditoria). Sem nenhuma
  área, a aba fica vazia com o porquê. O R$ da sobra só com `custos.ver` e todas as áreas, como o relatório de perdas. Sem
  pedido nem pessoa. Pedir os movimentos de um item de outra área é recusado sem dizer o nome do item (L4 da revisão do PR
  761), também na auditoria.
  - **Contagem cega (B1 da revisão do PR 761; decisão do coordenador):** para quem não tem `estoque.desfazer`, o item com
    contagem aberta naquela área não mostra o estoque médio, o livre, o giro nem os dias ("em contagem"), não entra em
    "acabam logo" e vai para o fim da lista, sem influir na ordem. O consumo do item continua no painel, mas a gaveta dos
    movimentos e a da sobra desse item vêm vazias ("em contagem"), como o histórico do estoque (L1 da 2ª revisão do PR 761).
    O bloco "Sobra de produção x produzido" também mostra só "em contagem" para esse preparo, sem as quantidades nem o R$
    (L2 da revisão do PR 766).
- **Giro e dias de estoque (H7 do plano), por item e área:**
  - **Consumo:** o que saiu da área pela venda e pelo uso (`consumo`), menos a devolução do cancelamento (`devolucao`), mais
    o que a produção de preparo gastou (`producao`, o lado dos ingredientes). Perda NÃO é consumo (tem o relatório dela).
    Movimento desfeito até o instante não conta. A passagem automática do guardado para o em uso se anula na soma.
  - **Estoque médio (H31):** a média do saldo da área no fim de cada dia do período (o de hoje, no instante do painel),
    refeito do saldo de agora menos os movimentos depois de cada dia. Em uso, guardado, bloqueado e vencido entram; o "a
    receber" ainda não chegou e fica fora.
  - **Giro:** consumo do período ÷ estoque médio (2 casas); segue o filtro de período.
  - **Dias de estoque e "acabam logo" (B2 e L2 da revisão do PR 761; decisão do coordenador):** como a reposição
    (`sugerirLinhas`): o LIVRE no instante (em uso e guardado, sem bloqueado e sem vencido) ÷ o consumo por dia dos
    últimos 28 dias, qualquer que seja o filtro (1 casa); a tela diz isso. O estoque médio do giro continua com tudo.
    O consumo por dia divide pelos dias desde o primeiro consumo do item NA ÁREA (sem o que foi desfeito; L1 da revisão do
    PR 766), até no máximo 28 (L2 da 2ª revisão do PR 761): a
    loja recém-aberta já recebe o "acaba logo", e a tela avisa "menos de 28 dias de movimento". Item com consumo antes dos
    28 dias divide por 28. **Acabam logo (H29):** até 3 dias de estoque. Só aparecem os itens com consumo no período; a tela
    diz que o alerta é mais completo em 7 dias ou no Mês (L3).
  - **Período anterior (L3):** a lista não mostra o livre nem os dias (não há "agora" no período anterior).
  - Só os itens com consumo no período; o painel mostra os 30 que acabam primeiro e "Itens com consumo" abre a lista
    inteira; o consumo de cada item abre os movimentos que o formam.
  - **H32:** sem o R$ no giro por enquanto: o valor do movimento é do item inteiro, não da área, e repartir por área seria
    inventar conta. As quantidades são as do estoque (g, ml ou un.), em décimos de milésimo como o estoque guarda.
  - **H33:** o painel do estoque não tem o número do período anterior (o giro é por item); a gaveta mostra a lista do
    período anterior para comparar.
- **Sobra de produção x produzido (D6), por preparo da casa e área:** o que a produção rendeu (`producao`, o lado do preparo)
  e o que foi lançado como perda "Sobra descartada", e a porcentagem. Abre os movimentos (produção e sobra). Só dá número
  útil depois de semanas de operação e se a cozinha lançar a sobra (pergunta 5 do plano, ainda aberta): a tela diz isso.
- **No instante do painel:** os movimentos e os desfazer depois dele não contam, e o saldo é o do instante.
- **Desempenho:** na 2ª revisão do PR 761, o painel do Mês levou de 4,8 a 5,6 s (abaixo do limite de 15 s; na 1ª, 3,7 a 4,1 s). A medida local da
  construção (num PostgreSQL só da medida, com 12 mil movimentos de consumo em 30 dias e 80 itens) tinha dado 0,4 a 0,5 s,
  com a máquina vazia: vale o número da revisão. Sem índice novo.

### 9. PR 7: Salão (tempo médio por mesa, giro por horário, mesas mais usadas)
- **Onde:** a aba "Salão" na área Painéis (`/relatorios/paineis?painel=salao`). Só o filtro de período (o Personalizado cai
  para 7 dias, como nas outras abas). Sem migração e sem ação nova.
- **Ocupação (H34, H35):** cada pedido de mesa aberto no período, do "abrir" (`pedido.aberto_em`) até fechar (`pedido_fim`
  fechado: o pedido fecha quando está Pago e Entregue). O pedido de mesa cancelado não conta (a mesa foi aberta por engano
  ou o cliente foi embora). O tempo é calculado uma vez, em segundos inteiros para cima.
- **Contagem justa (B1 da revisão do PR 767, decisão do coordenador):** as ocupações e o giro contam pela abertura, com as
  mesas ainda abertas, e tiram só as canceladas. O tempo médio usa só as mesas já fechadas. Hoje, tudo até o instante do
  painel; o período anterior, até a mesma hora (o corte: o fim do anterior mais o que falta do instante ao fim do atual;
  Hoje às 15h compara com o sábado passado às 15h). A mesa fechada ou cancelada depois do corte ainda estava aberta. A
  lista segue a mesma regra; o tempo médio abre só as fechadas (`fechadas`). A tela diz quantas ainda estão sem fechar,
  "abertas neste período". Sem nenhuma mesa fechada, o tempo médio (e o da comparação) diz "Ainda sem fechar", não "0 s"; na
  lista da comparação, a mesa que fechou depois do corte aparece como "aberta até essa hora" (L1 e L2 da 2ª revisão do PR 767).
- **Números:** ocupações e tempo médio da mesa (com o período anterior); o giro por hora de abertura (no fuso da loja):
  as ocupações daquela hora ÷ as mesas do mapa (11) ÷ os dias do período (H36). Em 7 dias e no Mês, divide por todos os
  dias, inclusive os de loja fechada, e a tela avisa (L3). **Mapa das mesas:** o número de mesas vem do mapa atual; se o
  mapa mudar, o giro dos meses antigos passa a usar o número novo de mesas. As mesas mais usadas (ocupações, tempo
  somado e médio), com o número escolhido da mesa (`mesa_numero`). Cada número abre as ocupações (`ocupacoes`, com `hora`
  ou `mesa`), e cada uma abre o pedido no Histórico.
- **Quem vê (H37):** as ocupações são pedidos de mesa: pedem `pedidos.ver_todos`. O financeiro vê a aba vazia, com o porquê.
  Sem R$ e sem nomes de pessoas. Cada loja vê só as suas mesas, com os seus números (teste com duas lojas; L4).
- **Desempenho (medido em 30/12/2026):** num PostgreSQL só da medida, com um ano de pedidos (61 mil de mesa entre 146 mil):
  o painel do Mês em menos de 0,1 s e a lista em 0,04 s, com a máquina vazia. Sem índice novo.
- **Limite conhecido:** a mesa que muda de lugar no meio (ainda não existe "trocar de mesa") e a bancada (não é mesa do mapa)
  não entram; as bancadas usam pedidos de balcão.

## Alternativas descartadas
- **Usar só ações que já existem para abrir a área:** nenhuma junta exatamente sócios, administrador, gerente, financeiro e
  supervisor (`caixa.fechamentos_ver` deixa o supervisor de fora; `pedidos.ver_todos` deixa o financeiro de fora e entra o
  caixa). Uma lista de ações no item do menu daria a área ao caixa.
- **Página nova para cada origem:** quebraria o modelo Painel (o detalhe abre na gaveta) e mais um endereço no inventário.
- **Calcular a origem na tela a partir de uma lista grande:** mandaria pedidos a quem não pode vê-los e não escalaria no Mês.

## Consequências
- Cada PR seguinte da E33 só acrescenta números e o `alvo` da origem deles, com a mesma regra e o mesmo teste.
- `paineis.ver` entra na matriz (decisão 0011) e na tabela de cargos.
- Custo: duas consultas por gaveta aberta (soma e página), só leitura, com tempo máximo de 15 s.
- **Ponto a vigiar (desempenho):** na revisão do PR 1, o Personalizado de 366 dias levou de 5 a 12 s, perto do limite de 15 s
  (que vira o aviso "tente um período menor"). Medido de novo no PR 2 (29/12/2026), num PostgreSQL só da medida, com 146.400
  pedidos num ano (400 por dia, 2 itens cada, 1 em 20 itens cancelado, 1 em 30 pedidos com desconto, 1 em 100 cancelado) e a
  máquina ocupada por outros processos: o painel levava 12 a 14,6 s, porque as opções dos filtros liam as vendas do ano de
  novo; com a consulta leve das opções, 7,8 a 8,6 s. A lista das vendas de 366 dias, 4,7 a 5,1 s; a dos cancelamentos, 0,5 s;
  a dos descontos, 0,1 s. Sem índice novo: `pedido_desconto` e `pedido_fim` ainda são pequenos (medir de novo com dados reais;
  se a lista dos descontos ou dos cancelamentos passar de 1 s, índice por data nessas tabelas).

## Critério de aceite e evidência
- `packages/dominio/testes/paineis.teste.ts` (PostgreSQL real): cada número do painel (vendas, pedidos, tíquete, cada hora,
  cada produto, no período e no anterior, em Hoje, Ontem, 7 dias, Mês e Personalizado, com e sem canal) é a soma da lista
  que ele abre, em todas as páginas; o mesmo número do Relatório de vendas; a vista de cada cargo (tabela escrita à parte);
  as recusas por cargo, por número, por período e por canal, na auditoria; nenhum dado de cliente na lista. Sabotagens
  (vermelhas e desfeitas): sem a permissão do número; a origem sem o filtro de canal e do salão; o anterior da hora sem o
  dia inteiro. Depois da revisão (B1, L1, L2, L7): dois instantes com venda, item cancelado e pedido cancelado entre eles (a
  lista do primeiro instante ainda soma o número dele); instante do futuro, de outro dia (virada da meia-noite), antigo e
  malformado, sem auditoria de cargo; desempate dos mais vendidos por cargo; a área antes do filtro; os números, o "por
  hora" e os mais vendidos iguais aos do Relatório de vendas em Hoje, Ontem, 7 dias, Mês e Personalizado, também às 00h30
  de 1º de dezembro. Sabotagens: sem a conferência do mesmo dia; a origem sem o corte dos cancelamentos; o desempate pelo
  valor para todos.
- `apps/gestao/testes/matriz-api.teste.ts`: a rota `/api/paineis/origem` cargo por cargo.
- `apps/gestao/testes-tela/paineis.spec.ts`: o item no menu, os números do cargo e a gaveta com a soma igual ao número,
  também com uma venda nova depois de o painel abrir; a recusa `desatualizado` atualiza o painel e avisa; o celular em 390 px.
