# 0069: sangria cega até a recontagem do envelope

- Data: 18/12/2026
- Status: aceita pelo responsável (H1 a H9 respondidas em 18/12/2026). Branch `fix/sangria-cega` (migração 0085), PR 352
  (refeito depois da revisão). Responde à decisão 0039, item 16, e às pendências da parte 7 da decisão 0042 ("valor do
  envelope deduzível pelos totais" e "Sangria de R$ X" na auditoria e nas Autorizações).
- Assunto da sessão: E18, fechamento do caixa (o que o gerente vê antes de recontar o envelope)

## Contexto
Pergunta ao responsável: "o gerente pode ver o valor das sangrias antes de recontar o envelope?". Resposta (17/12/2026):
**ESCONDER**.

Respostas seguintes do responsável (18/12/2026):
- H1 a H7: "ok para tudo".
- H8 (esconder também os números de dinheiro do caixa): "ok".
- Sócios: "Sócios não precisam ter a sangria escondida deles; sócio tem acesso e pode ver tudo sobre dinheiro."
- H9 (o administrador): "Administrador às cegas".

Fatos confirmados no código (antes desta decisão):
- A recontagem já era cega na tela do Cofre, e o relatório do fechamento já escondia o número e o valor de cada sangria
  com o envelope no cofre (decisão 0042, parte 7).
- Mas quem reconta (quem tem `caixa.conferir`: gerente, administrador e os dois sócios) ainda via o valor:
  - na lista de Autorizações e no "Precisa de você" ("Sangria de R$ 20,00"), e no texto do alerta do pedido;
  - na auditoria (o valor de cada sangria, o do pedido, o da resposta e o da senha de quem autoriza);
  - nos números do fechamento. A revisão do PR 352 mostrou a conta: a soma dos envelopes de um caixa é
    **fundo + recebido em dinheiro + suprimentos − estornos em dinheiro + quitações em dinheiro − troco − diferença**, e
    no caso comum a diferença é zero. Com fundo R$ 100,00 e troco R$ 62,63, a sangria era R$ 37,37. Também: recontado só o
    envelope do fechamento, o que sobra da conta é a sangria. A diferença também saía no alerta, no "Precisa de você", no
    resumo do dia e no financeiro, e o "conferido pelo sistema" já dizia que a diferença estava dentro da tolerância;
  - no esperado da contagem surpresa (ele já desconta as sangrias feitas até ali).
- O valor fica gravado em `caixa_movimento` e `caixa_envelope`. Nada se apaga (RC-17): a mudança é no que se mostra.

## Decisão
**Regra:** quem pode recontar um envelope e **não é sócio** (o gerente e o administrador) não vê o valor declarado dele
antes da recontagem, nem consegue calculá-lo, por nenhuma tela ou API da gestão. Depois da recontagem de todos os envelopes
do caixa, tudo volta a aparecer. "Pode recontar" = tem `caixa.conferir` em **qualquer** cargo vigente na loja (não só o
cargo ativo: trocar de cargo não abre o valor).

**Os sócios veem tudo, sempre** (responsável, 18/12/2026): quem tem cargo vigente de sócio investidor (`dono`) ou sócio
gerente (`gerente_geral`) na loja vê o valor das sangrias, dos envelopes, os totais da gaveta e os números de dinheiro do
caixa a qualquer momento, sem "Ver o valor" e sem registro de "quem viu". O sócio continua podendo recontar; a recontagem
dele não é às cegas, e isso é aceito. Ver valores (ou fazer a contagem surpresa) não o impede de recontar. Ele só não
reconta a sangria que ele mesmo autorizou (a regra de quem autorizou continua). Na loja com um gerente só, que aprovou a
sangria, o sócio reconta.

Continuam vendo (além dos sócios):
- o operador, no momento em que lança (ele digita o valor), e no acompanhamento do próprio pedido de autorização;
- quem aprova, na hora de aprovar (e essa pessoa não reconta aquele envelope);
- o supervisor, que não reconta (fica gravado que viu).

### 1. Autorizações, "Precisa de você" e alertas
1. Para quem pode recontar e não é sócio, o pedido de sangria vem como **"Sangria"**, sem o valor (`valorEscondido`), na
   lista de Autorizações e no "Precisa de você".
2. Enquanto o pedido espera, quem aprova (supervisor, gerente ou sócio gerente da loja, nunca quem pediu) toca em **"Ver o
   valor"** (`POST /api/caixa/autorizacoes/ver-valor`, ação `caixa.autorizar`). Fica gravado quem viu (tabela
   `caixa_autorizacao_visto`, só inserção, e a auditoria), menos os sócios. A tela avisa: quem vê o valor para aprovar não
   reconta aquele envelope. Só então aparecem Recusar e Aprovar.
3. O administrador vê a lista mas não aprova: não vê o valor (H9). Pedido já respondido ou vencido: o valor só volta com
   a recontagem.
4. Quem responde (aprova ou recusa) uma sangria também fica gravado como quem viu (menos os sócios). O supervisor, que não
   reconta, recebe o valor direto, na lista ou em "Ver o valor", e fica gravado também (se um dia ganhar um cargo que
   reconta, não reconta aquela sangria).
5. O alerta do pedido de sangria sai sem o valor ("pede autorização de uma sangria"). Alertas antigos, que tinham o valor
   no texto, saem sem ele (para todos).

### 2. Quem não reconta o envelope de uma sangria (código e banco)
Além de quem fechou o caixa, fez ou autorizou a sangria (decisão 0039; vale também para o sócio), agora também não
reconta, **se não for sócio**:
- quem viu o valor do pedido usado nessa sangria (em "Ver o valor" ou ao responder), ou de um pedido **não usado**
  (recusado ou vencido) do mesmo caixa, feito antes dela, **com o mesmo valor** (o caixa pediu de novo e outra pessoa
  aprovou). Um pedido usado em **outra** sangria não bloqueia. Valor quase igual também não bloqueia (H4, aceita como
  está);
- quem fez uma **contagem surpresa** naquele caixa depois da sangria (viu o esperado, que já a descontava). As sangrias
  feitas depois da contagem ele reconta.

A regra é uma só, no banco (`caixa_conhece_a_sangria`, que já exclui os sócios da loja), usada pelo código e pelo gatilho
da recontagem. A recusa fica na auditoria (`motivo: conhece_o_valor`). A tela da contagem surpresa avisa disso antes de
contar.

### 3. Números de dinheiro do caixa: esconder até recontar (H8), e a conferência espera
Um caixa fica **cego** enquanto algum envelope dele (sangria ou fechamento) espera a recontagem, ou enquanto algum envelope
do **caixa anterior do mesmo terminal** espera (o troco daquele é o fundo deste). Para quem não é sócio (gerente,
administrador e o financeiro, H3), um caixa cego não mostra, na lista, no relatório e no Cofre:
- esperado, contado (e as cédulas), diferença e os números das contagens surpresa;
- fundo (e as cédulas), troco que ficou (e as cédulas), o "anterior" e o motivo da abertura (pode citar o fundo);
- recebido em dinheiro, quitações em dinheiro, estornos em dinheiro e estornos de quitação em dinheiro (Pix, cartão e as
  outras formas continuam);
- o valor de cada sangria e de cada suprimento;
- o declarado de cada envelope e o resultado de cada recontagem (contado, diferença e a observação, que pode citar
  valores), **também de um envelope já recontado**, até o último do caixa ser recontado. Assim a recontagem parcial não
  revela o outro envelope pela conta. Quem reconta sabe o que contou e se bateu; isso não dá os outros envelopes, porque o
  resto da conta está escondido.

A situação é **"Recontar o envelope antes"** (`esperando_recontagem`, igual para todos), e o fechamento aparece na aba
"Para conferir". O relatório diz `numerosEscondidos`.

A conferência do fechamento (do sistema ou do gerente) **espera a recontagem de todos os envelopes do caixa**:
- a conferência pelo sistema (dentro da tolerância), o alerta de diferença (acima) e o evento do financeiro saem na
  **última recontagem**, uma vez só. Duas recontagens ao mesmo tempo dos dois últimos envelopes dão uma conferência e um
  lançamento (a recontagem trava o caixa). Antes disso não sai nada: nem o "conferido", nem o alerta, nem o lançamento
  no faturamento (que só nasce do fechamento conferido);
- o gerente não confere antes: o código responde "Reconte antes, no Cofre, os envelopes deste caixa" e o banco recusa a
  conferência (gatilho `caixa_conferencia_outro`), também para o sócio;
- caixa sem envelope (passagem de caixa, ou nada para o cofre e nenhuma sangria): tudo como antes, na hora.

Outros lugares:
- **Resumo do dia:** para quem não é sócio, enquanto algum caixa do dia (aberto, aberto no dia ou fechado no dia) está
  cego, ficam escondidos o recebido em dinheiro, o total recebido (o total menos Pix e cartão daria o dinheiro), o
  estornado e a diferença somada. O alerta das 23h40 sai em dois: completo para os sócios, sem esses números para a
  gerência e o administrador (um só, se nada estiver escondido).
- **Contagem surpresa acima da tolerância:** o alerta sai em dois: com a sobra ou falta em reais para os sócios; sem o
  valor para a gerência e o administrador ("acima da tolerância"), que recontam os envelopes daquele caixa. O valor fica no
  relatório do fechamento (para quem não é sócio, depois da recontagem).
- **"Precisa de você":** o fechamento que espera a recontagem não aparece com a diferença; a linha "N envelopes para
  recontar" já leva ao Cofre.
- **Alerta "diferença repetida":** não conta fechamentos que esperam a recontagem.
- **Alertas antigos de diferença** (`caixa.diferenca` e `caixa.surpresa` gravados antes da 0085, com o valor no texto):
  para quem não é sócio, saem sem o valor enquanto aquele caixa está cego, na caixa de avisos e na central de alertas.
- **Cofre:** os sócios veem o declarado de cada envelope já antes da recontagem (a gaveta de recontar mostra o valor).

### 4. Auditoria
A auditoria **continua gravando o valor** (nada muda no que se grava; RC-17). O que muda é a leitura: para quem pode
recontar e não é sócio, o registro continua na lista (quem fez, o quê, quando, o motivo, o número do envelope), mas os
campos de valor vêm `null` e o registro diz "Valor escondido até a recontagem dos envelopes deste caixa (decisão 0069)".
Vale para: sangria e suprimento lançados; pedido de autorização da sangria e a resposta; senha de quem autoriza (certa ou
errada) e a recusa pelo celular; abertura (fundo e anterior); fechamento (contado e troco); contagem surpresa; pagamento,
estorno, quitação e estorno de quitação em dinheiro; tentativa de recontagem que não bateu. Volta a aparecer quando o caixa
fechar e não estiver mais cego (todos os envelopes dele, e do anterior do terminal, recontados).

### Hipóteses (todas respondidas pelo responsável em 18/12/2026)
- **H1 (aceita).** Vale também para o **envelope do fechamento** (não só o das sangrias).
- **H2 (aceita).** A conferência pelo sistema e o lançamento no faturamento **esperam a recontagem**. Todo fechamento com
  dinheiro para o cofre fica "Recontar o envelope antes" até alguém recontar, e o faturamento só recebe o fechamento
  depois.
- **H3 (aceita, ajustada pela resposta sobre os sócios).** Os números da gaveta ficam escondidos para todos os que não são
  sócios, também para o financeiro (que não reconta). Os sócios veem.
- **H4 (aceita como está).** "Ver o valor" bloqueia a recontagem por quem viu. Pedido recusado ou vencido bloqueia só a
  sangria do mesmo caixa com **o mesmo valor**; valor diferente (mesmo quase igual) não bloqueia.
- **H5 (aceita).** O supervisor, que não reconta, vê o valor direto (precisa dele para aprovar), e fica gravado, também
  quando chama "Ver o valor" sem passar pela lista.
- **H6 (aceita).** Quem fez a contagem surpresa não reconta as sangrias anteriores daquele caixa (menos os sócios).
- **H7 (aceita).** Nos alertas antigos do pedido de autorização, o valor some do texto para todos; o valor está na lista
  de Autorizações.
- **H8 (aceita).** Além de esperado, contado e diferença, ficam escondidos até a recontagem de todos os envelopes do
  caixa (e do anterior do terminal) os números de dinheiro em espécie do caixa (item 3) e, no resumo do dia, o dinheiro, o
  total recebido e o estornado. Pix e cartão continuam.
- **H9 (respondida: "Administrador às cegas").** O administrador não é sócio: fica às cegas como o gerente.

### Fica para depois (limites conhecidos)
- A **senha de quem está ao lado**: quem digita a senha na tela do caixa vê o valor que o operador digitou. Se a sangria
  entra, essa pessoa é quem autorizou (já não reconta). Se a sangria falha e outra pessoa autoriza depois, a primeira não
  fica registrada como quem viu (a tela do caixa não é da gestão).
- O alerta "sangria maior do que o esperado" continua (sem valor): diz só que a sangria passou do esperado.
- O alerta "envelope recontado com falta de R$ X" vai a toda a gerência: diz a diferença daquele envelope (não o
  declarado).
- As **vendas** da tela Hoje (valor dos itens enviados) são um número aproximado do movimento, não do dinheiro da gaveta.
  Quem souber, por fora, que a loja usa sempre o mesmo fundo e o mesmo troco ainda poderia estimar um envelope somando à
  mão pagamentos em dinheiro de outras telas.
- **Dados de antes da 0085 (só homologação):** fechamentos já conferidos pelo sistema com envelope ainda no cofre aparecem
  como "Recontar o envelope antes"; a diferença deles já entrou no faturamento (a tela do financeiro não esconde por
  caixa, para não mudar os totais do mês conforme quem olha). Some com a recontagem.
- Quem acessa o banco direto (fora da gestão) vê tudo; o valor continua gravado.

## Alternativas descartadas
- **Deixar como está (regra de processo: recontar antes de abrir o relatório):** o responsável escolheu esconder.
- **A auditoria passar a gravar sem o valor:** os registros antigos continuariam com o valor (a leitura teria de esconder
  do mesmo jeito) e o histórico ficaria pior para depois da recontagem. Esconder na leitura atende aos dois.
- **Esconder só esperado, contado e diferença (a primeira versão do PR 352):** fundo, troco e o recebido em dinheiro davam
  a conta (achado da revisão).
- **Esconder só os números e deixar a conferência na hora:** o "conferido pelo sistema", o alerta de diferença e o
  lançamento no faturamento já diriam que a diferença ficou dentro da tolerância.
- **Esconder a diferença só no financeiro:** os números do mês mudariam conforme quem olha (H2).
- **Gravar como "viu" todo gerente que abrisse a lista de Autorizações com o valor:** bloquearia a recontagem de quem só
  passou pela tela. Com "Ver o valor", só quem decide olhar fica bloqueado.

## Consequências
- O gerente reconta primeiro e confere depois: a ordem que a decisão 0039 pedia como processo agora é do sistema.
- Mais gente pode ficar impedida de recontar um envelope; sempre sobra quem pode: os sócios (que só não recontam a
  sangria que autorizaram), outro gerente ou o administrador.
- O faturamento recebe o fechamento só depois da recontagem (H2).
- Migração 0085: tabela `caixa_autorizacao_visto`, regra `caixa_conhece_a_sangria` (sem os sócios) e as duas regras do
  banco (recontagem e conferência), agora com `search_path` fixo. A volta devolve as regras de antes e guarda quem viu numa
  tabela de arquivo; a ida seguinte traz de volta quem viu (o arquivo fica). Volta e ida repetidas não perdem nada.
- Rota nova: `POST /api/caixa/autorizacoes/ver-valor` (ação `caixa.autorizar`, na matriz da API). Nenhuma ação nova,
  nenhum cargo mudou.

## Critério de aceite e evidência
- `packages/dominio/testes/sangria-cega.teste.ts` (PostgreSQL real), por papel:
  - antes da recontagem, administrador e gerentes que não viram não recebem o valor da sangria, o do envelope do
    fechamento nem os totais em nenhuma leitura; os sócios recebem tudo (relatório, Autorizações sem "Ver o valor" e sem
    registro, Cofre e auditoria);
  - **dedução** (cenários da revisão do PR 352): a conta fundo + recebido em dinheiro + suprimentos − estornos + quitações −
    troco − diferença não fecha para quem não é sócio, pelo relatório e pela auditoria, com sangria e troco total (também
    pelo caixa seguinte do terminal), com sangria e envelope do fechamento recontado só em parte, e com só o envelope do
    fechamento; Pix e cartão continuam; para os sócios e, depois da recontagem, para todos, a conta fecha;
  - o operador vê o que digitou; o supervisor vê e fica gravado (também em "Ver o valor" direto); quem aprova vê em "Ver o
    valor"; o financeiro não consegue "Ver o valor";
  - quem aprovou, quem viu o valor de um pedido recusado com o mesmo valor e quem fez a contagem surpresa depois da sangria
    não recontam (código e banco); pedido usado em outra sangria não bloqueia; o sócio que viu o valor e fez a contagem
    surpresa reconta;
  - a conferência espera a recontagem; o alerta sai uma vez na última recontagem; a corrida dos dois últimos envelopes em
    duas conexões dá uma conferência e um lançamento;
  - alertas da contagem surpresa e alertas antigos de diferença: com o valor só para os sócios.
- `packages/dominio/testes/caixa-fechamento.teste.ts`: os testes de sempre, com a recontagem antes da conferência, o banco
  recusando a conferência antes da recontagem e o resumo do dia por papel.
- `packages/banco/testes/migracao-0085.teste.ts`: ida, volta, ida (quem viu volta do arquivo), segunda volta e terceira ida;
  `search_path` fixo nas duas regras.
- `apps/gestao/testes/matriz-api.teste.ts`: a rota nova na matriz (cada cargo sem `caixa.autorizar` recebe 403).
- Testes de tela do caixa, do Cofre, dos fechamentos, das Autorizações, do financeiro e da tela Hoje, e o treino do
  gerente, com a recontagem antes de conferir.
- Mutações: cada regra quebrada de propósito, uma por vez, deixou algum teste vermelho (lista no relato do PR 352).
