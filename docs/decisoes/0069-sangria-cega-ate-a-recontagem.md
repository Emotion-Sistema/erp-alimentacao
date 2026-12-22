# 0069: sangria cega até a recontagem do envelope

- Data: 18/12/2026
- Status: aceita pelo responsável (H1 a H11 respondidas em 18/12/2026; H12 e H13 em 19/12/2026). H12 (rodada 4 da
  revisão): **"ok"**, o ajuste feito fica. Rodada 5 (19/12/2026): regra da cadeia do terminal e desempenho. Rodada 6
  (19/12/2026): fundo ou troco zero não param a cadeia, e do 101º caixa em diante para trás fica cego (conservador).
  H13 (rodada 6): **"aceitar o limite"**: a cadeia para frente volta a parar no conferido à vista de todos (a regra da
  rodada 5), e o caso N1 fica como limite conhecido (rodada 7, 19/12/2026). Em 22/12/2026, depois de receber a descrição
  correta do N1 (vale para qualquer caixa conferido sem envelope entre W e Y, também com vendas), o responsável escolheu
  **"A"**: manter a regra e aceitar o limite. Branch
  `fix/sangria-cega` (migração 0085), PR 352 (refeito depois de duas rodadas de revisão). Responde à decisão 0039, item 16, e às pendências da parte 7 da decisão 0042 ("valor do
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

Critério (coordenação, rodada 2 da revisão): fechar os vazamentos diretos (o sistema mostra o número, ou o caminho é curto,
dentro do caixa e das telas dele) e registrar como limite para o responsável aceitar o que só se deduz cruzando outras telas
(H10).

### 1. Autorizações, "Precisa de você" e alertas
1. Para quem pode recontar e não é sócio, o pedido de uma operação de dinheiro da gaveta (sangria, suprimento, estorno em
   dinheiro, estorno de quitação em dinheiro) vem sem o valor (`valorEscondido`: "Sangria", "Suprimento", "Estorno em
   dinheiro"...), na lista de Autorizações e no "Precisa de você", enquanto o caixa estiver cego (item 3): até ele fechar e
   todos os envelopes dele e dos vizinhos do terminal serem recontados, também os de uma sangria já recontada.
2. Enquanto o pedido espera, quem aprova (supervisor, gerente ou sócio gerente da loja, nunca quem pediu) toca em **"Ver o
   valor"** (`POST /api/caixa/autorizacoes/ver-valor`, ação `caixa.autorizar`). Fica gravado quem viu (tabela
   `caixa_autorizacao_visto`, só inserção, e a auditoria), menos os sócios. A tela avisa: quem vê o valor para aprovar não
   reconta aquele envelope. Só então aparecem Recusar e Aprovar.
3. O administrador vê a lista mas não aprova: não vê o valor (H9). Pedido já respondido ou vencido: o valor só volta com
   a recontagem.
4. Quem responde (aprova ou recusa) uma sangria também fica gravado como quem viu (menos os sócios). O supervisor, que não
   reconta, recebe o valor direto, na lista ou em "Ver o valor", e fica gravado também, na tabela e na auditoria (se um dia
   ganhar um cargo que reconta, não reconta aquela sangria).
5. O alerta do pedido de dinheiro da gaveta sai sem o valor ("pede autorização: sangria"). Alertas antigos, que tinham o
   valor no texto (sangria, suprimento, estorno em dinheiro), saem sem ele (para todos).

### 2. Quem não reconta o envelope de uma sangria (código e banco)
Além de quem fechou o caixa, fez ou autorizou a sangria (decisão 0039; vale também para o sócio), agora também não
reconta, **se não for sócio**:
- quem viu o valor do pedido usado nessa sangria (em "Ver o valor" ou ao responder), ou de um pedido **não usado**
  (recusado ou vencido) do mesmo caixa, feito antes dela, **com o mesmo valor** (o caixa pediu de novo e outra pessoa
  aprovou). Um pedido usado em **outra** sangria não bloqueia. Valor quase igual também não bloqueia (H4, aceita como
  está);
- **qualquer envelope** (sangria ou fechamento): quem fez uma **contagem surpresa** naquele caixa, ou no **caixa seguinte
  do mesmo terminal** (o esperado dele começa pelo troco deste). O esperado, com o que o gerente contou, dá o envelope pela
  conta. Achado da rodada 2 da revisão: com o troco de 100 do caixa N−1 e uma contagem surpresa em N+1 (esperado 30), o
  envelope de 70 de N saía da conta, e quem fez a contagem recontava.

A regra é uma só, no banco (`caixa_conhece_o_envelope`, que já exclui os sócios da loja), usada pelo código e pelo gatilho
da recontagem. A recusa fica na auditoria (`motivo: conhece_o_valor`). A tela da contagem surpresa avisa disso antes de
contar.

### 3. Números de dinheiro do caixa: esconder até recontar (H8), e a conferência espera
**Regra estrutural (rodada 3 da revisão): caixa aberto é cego para quem não é sócio.** O dinheiro de um caixa aberto vai para
um envelope que ainda nem existe; mostrá-lo (por exemplo, "Dinheiro R$ 43,21" no Resumo do dia) dava o envelope antes da
recontagem. O gerente e o administrador não veem o dinheiro de caixas abertos no Resumo do dia nem no Hoje; Pix e cartão
continuam à vista; os sócios veem tudo.

Um caixa fica **cego** (motivo, `caixa_motivo_cego`):
- **aberto:** ainda não fechou;
- **próprio:** algum envelope dele (sangria ou fechamento) espera a recontagem;
- **anterior:** algum envelope do **caixa anterior do mesmo terminal** espera (o troco daquele é o fundo deste);
- **seguinte aberto:** o **caixa seguinte do mesmo terminal** está aberto (o troco deste é o fundo dele);
- **seguinte:** algum envelope do caixa seguinte do terminal espera.

**Cadeia do terminal (rodada 4 da revisão, item 5; regra revista nas rodadas 5 e 6).** Um caixa que fecha **sem nenhum envelope**
(passagem de caixa, ou nada para o cofre e nenhuma sangria) passa todo o dinheiro adiante: o troco do anterior dele chega ao
seguinte dele (sem vendas, igual). Achado da revisão: com S (envelope no cofre, troco 30), a passagem X e Y (fundo 30), o
fundo de Y dava o troco de S dois caixas adiante. Por isso "anterior" e "seguinte" andam pela cadeia.

**Regra da cadeia (rodadas 5, 6 e 7).** O vizinho imediato (o anterior e o seguinte) entra sempre. A cadeia continua
depois de um caixa do meio enquanto ele **passa o dinheiro adiante sem conferência à vista de todos**, ou seja, fechou
**sem nenhum envelope** (`caixa_passa_adiante`) e o evento do financeiro dele não saiu (a conferência guardada do sócio,
H12, não conta; `caixa_passa_adiante_sem_conferencia`). Vale **nos dois sentidos**. No máximo 100 passos
(`caixa_cadeia_limite`).
- **Para trás** (`caixa_cadeia_atras`: um envelope esperando num caixa de antes deixa este cego): conferido à vista de
  todos, nenhum envelope esperava atrás dele, e os de trás não mudam mais (só caixa aberto faz envelope, e recontagem não
  se desfaz): esconder os caixas de antes dele não protege nada.
- **Para frente** (`caixa_cadeia_frente`: o caixa seguinte aberto, ou com envelope esperando, deixa este cego): conferido à
  vista de todos, ele esteve à vista em algum momento, e o troco dele já apareceu. A rodada 6 tirou essa parada (sonda N1)
  e deixava cegos, com um caixa aberto, até 100 fechamentos de antes num terminal sem envelope. O responsável preferiu
  aceitar o caso N1 como limite (H13, abaixo), e a rodada 7 voltou à regra da rodada 5 para frente.
- **Fundo ou troco zero não param a cadeia** (rodada 6, sondas N2 e N3). A rodada 5 parava a cadeia no caixa com fundo ou
  troco declarados zero, mas o valor declarado não é o que passou: X declara fundo zero (o anterior deixou 30) e passa os 30
  adiante com a diferença justificada, ou declara troco zero e o dinheiro passa à mão para Y. Nos dois casos o fundo de Y
  dava o troco de S, e quem fez a contagem surpresa em Y recontava S.
- **Do 101º caixa em diante, para trás (rodada 6, item 4; conservador; continua na rodada 7).** Com mais de 100 caixas
  presos a um envelope esperando, antes o 101º conferia sozinho com o envelope ainda esperando, e o fundo dele mostrava o troco do caixa do
  envelope. Agora, quando a cadeia para trás é cortada pelo limite (o último dela ainda passaria o dinheiro adiante:
  `caixa_cadeia_atras_corte`) e algum envelope do terminal, de antes do corte, espera, o caixa fica cego ("anterior"), e
  quem fez a contagem surpresa nele não reconta nenhum envelope do terminal de antes do corte. A recontagem libera todos
  de uma vez (ela confere os caixas presos em ordem, sem limite: `caixa_esperam_frente`). Custo medido abaixo (caso
  difícil). Para frente não há a regra conservadora: ela deixaria cegos todos os caixas de um terminal enquanto houvesse
  um aberto (ver "Fica para depois").

A cadeia para no primeiro caixa com envelope (que entra na conta), no caixa aberto (que entra), no conferido à vista de
todos (que entra), no limite ou no fim do terminal. Assim:
- **num terminal que fecha sempre sem envelope** (só cartão e Pix, ou o troco todo na gaveta), um caixa aberto deixa cegos
  **só ele e o anterior imediato** (o troco daquele é o fundo deste). Os de antes já foram conferidos à vista de todos e
  continuam à vista, também no Resumo dos dias deles. Para trás, a cadeia do aberto tem um passo, e o fechamento não trava
  os conferidos;
- a mesma cadeia para trás vale para a contagem surpresa (quem contou Y não reconta o envelope de S);
- as travas usam as contas ao contrário: o fechamento trava e decide os caixas de antes que têm este na cadeia para frente
  (`caixa_esperam_atras`, que também para no conferido à vista de todos, menos os que já saíram para o financeiro); a
  recontagem, esses e os de depois que têm o caixa do envelope na cadeia para trás, ou depois do corte dela
  (`caixa_esperam_frente`). Sempre em ordem de número. Um teste confere, em todos os caixas do banco de teste, que as
  contas ao contrário cobrem todos que têm o caixa na cadeia (e, num terminal do teste, que são exatamente esses).

**H13 (rodada 6; respondida em 19/12/2026: "aceitar o limite").** A regra para frente da rodada 6 escondia demais: num
terminal que fecha sem envelope, enquanto um caixa estava aberto, quem não é sócio não via os números de dinheiro dos até
100 fechamentos de antes (cerca de um mês de turnos), nem o Resumo dos dias deles, e o gerente só conferia um desses
fechamentos quando nenhum caixa estivesse aberto no terminal. O responsável escolheu **aceitar o limite** e voltar à regra
da rodada 5 para frente (a conferência à vista de todos para a cadeia também para frente). Fica como **limite conhecido**,
igual à H10, o caso **N1** (descrição corrigida na revisão da rodada 7; o responsável escolheu **"A"**, manter a regra e
aceitar o limite, em 22/12/2026, depois de receber esta descrição):
1. **A sequência de turnos necessária, no mesmo terminal:** W fecha com envelope (por exemplo, troco R$ 30,00 e R$ 70,00
   no cofre) e o envelope de W é recontado; X abre com os R$ 30,00, fecha **sem envelope** e é **conferido à vista de
   todos** ao fechar (nada cego naquela hora); Y abre com o troco de X e depois fecha com um envelope que **espera a
   recontagem**. Vale para **qualquer** caixa X assim, não só para a passagem sem vendas: X pode ter vendido em
   dinheiro. A palavra "raro" saiu: o que limita o dano é que o troco de W **já tinha aparecido** antes (W esteve à vista,
   com nada cego, entre o fechamento de X e a abertura de Y), então esconder W depois não tirava o número de quem já o
   tinha visto.
2. **O que o gerente vê:** com Y aberto (e depois, com o envelope de Y no cofre), W continua à vista: o relatório e a
   auditoria mostram o troco de W (R$ 30,00). X (o anterior imediato de Y) e Y ficam escondidos: o gerente não vê o fundo
   de Y, nem o recebido em dinheiro, nem o troco, e a conta do envelope de Y não fecha por nenhuma tela.
3. **O que ainda falta para ele chegar ao envelope:** **somar à mão** as vendas em dinheiro de X e de Y, nota por nota ou
   pedido por pedido (H10; nenhuma tela mostra a soma). Troco de W + vendas em dinheiro de X ≈ fundo de Y: o único erro
   desta parte é a **diferença de X** (a sobra ou falta dele, que fica escondida; com um suprimento ou estorno em dinheiro
   em X, também esses); sem vendas em X, ela é exata. Daí, fundo de Y + vendas em dinheiro de Y − troco de Y ≈ envelope
   de Y, com o troco de Y (escondido; o de costume) e a diferença de Y, como em qualquer caixa (H10). Fica rastro de quem
   abriu cada nota e cada pedido.

Ver o troco de W não impede o gerente de recontar Y (o sistema não sabe se ele somou as vendas). O teste da sonda N1
(`sangria-cega.teste.ts`, nas duas ordens) afirma esse limite: o troco de W fica à vista nesse cenário.

Desempenho (rodadas 5 e 6): o anterior e o seguinte saem por índice (`caixa_sessao (terminal_id, aberta_em, id)`), os
envelopes de um caixa também (`caixa_envelope (sessao_id)`), as regras da cadeia são funções plpgsql (o plano fica guardado
na conexão) e a lista calcula o motivo uma vez por linha. Da rodada 6 (continua na 7):
- cada cadeia sai de uma consulta só, pelo índice da abertura, com o que cada passo precisa na mesma linha (antes, duas
  funções por passo, cerca de 40 µs cada passo). É a mesma conta de `caixa_sessao_anterior`, `caixa_sessao_seguinte` e
  `caixa_passa_adiante_sem_conferencia`; um teste compara as duas, caixa por caixa, em todos os caixas do banco de teste;
- o motivo olha só o último caixa de cada cadeia (os do meio fecharam sem envelope);
- o fechamento não trava nem decide os caixas que já saíram para o financeiro.

Teste `sangria-cega-desempenho.teste.ts` (medido na rodada 7, com a regra para frente de volta):
- caso fácil, terminal sem envelope com 365 caixas de histórico e um aberto (cegos só ele e o anterior): fechar 6 ms
  (limite 100 ms), listar os fechamentos 17 ms (limite 500 ms), o Hoje 21 ms (limite 500 ms). Na rodada 6 (cegos ele e
  os 100 de antes): 13, 19 e 29 ms. Numa das duas rodadas da suíte inteira, com a máquina carregada por outras sessões,
  listar chegou a 308 ms (abaixo do limite); repetido sozinho logo depois, 16 ms. Sem a consulta única, listar levava 180 ms, e o Resumo do dia de uma loja com 370
  caixas no mesmo dia, 1,5 s;
- caso difícil, um envelope esperando com 120 caixas presos: fechar até 98 ms, listar 25 ms, o Hoje 44 ms, a recontagem
  que libera os 120 (e confere todos) 288 ms (limites folgados de 1 s, 0,5 s e 2 s).

As regras ficam no banco (`caixa_sessao_anterior`, `caixa_envelope_esperando`, `caixa_motivo_cego` e `caixa_cego`), e o
aplicativo usa as mesmas em todos os lugares (relatório, lista, Cofre, Resumo do dia e o alerta das 23h40, Autorizações,
auditoria e Hoje). Para quem não é sócio (gerente, administrador e o financeiro, H3), um caixa cego
não mostra, na lista, no relatório e no Cofre:
- esperado, contado (e as cédulas), diferença e os números das contagens surpresa;
- fundo (e as cédulas), troco que ficou (e as cédulas), o "anterior" e o motivo da abertura (pode citar o fundo);
- recebido em dinheiro, quitações em dinheiro, estornos em dinheiro e estornos de quitação em dinheiro (Pix, cartão e as
  outras formas continuam);
- o valor de cada sangria e de cada suprimento;
- o declarado de cada envelope e o resultado de cada recontagem (contado, diferença e a observação, que pode citar
  valores), **também de um envelope já recontado**, até o último do caixa ser recontado. Assim a recontagem parcial não
  revela o outro envelope pela conta. Quem reconta sabe o que contou e se bateu; isso não dá os outros envelopes, porque o
  resto da conta está escondido.

Um fechamento ainda sem conferência e cego tem a situação **"Recontar o envelope antes"** (`esperando_recontagem`, igual para
todos) e aparece na aba "Para conferir"; a tela e a recusa dizem o motivo certo (`motivoDaEspera`: este caixa, o anterior ou
o seguinte do terminal, aberto ou com envelope no cofre). Um fechamento conferido antes de ficar cego (por exemplo, antes
de o seguinte do terminal abrir) continua "Conferido". O relatório diz `numerosEscondidos`.

A conferência do fechamento (do sistema ou do gerente) **espera o caixa deixar de estar cego**: os envelopes dele e do
anterior do terminal recontados, e o seguinte do terminal fechado e com os envelopes recontados. O sócio também espera os
envelopes do próprio caixa e do anterior, mas não o seguinte (H12, abaixo):
- a conferência pelo sistema (dentro da tolerância), o alerta de diferença (acima) e o evento do financeiro saem na
  hora em que o último bloqueio sai, uma vez só: a última recontagem (deste caixa, do anterior ou do seguinte) ou o
  fechamento do seguinte sem envelope. Duas recontagens ao mesmo tempo dão uma conferência e um lançamento, também a
  última do anterior e a última do seguinte juntas (a recontagem trava o caixa e os vizinhos que podem esperar por ele dos
  dois lados; o fechamento trava os de trás que esperam por ele e o próprio; os dois **em ordem de número**, senão o
  fechamento do seguinte e a recontagem do anterior, juntos, ou as recontagens de dois vizinhos, se travariam uma à outra:
  testes de corrida das rodadas 4 e 6). Antes disso não sai nada para a gerência: nem
  o "conferido", nem o alerta, nem o lançamento no faturamento (que só nasce do fechamento conferido);
- ninguém confere antes: o código responde com o motivo ("Reconte antes, no Cofre, os envelopes deste caixa", "... do caixa
  anterior deste terminal", "O caixa seguinte deste terminal ainda está aberto...") e o banco recusa a conferência
  (gatilho `caixa_conferencia_outro`, com `caixa_cego`);
- caixa sem envelope (passagem de caixa, ou nada para o cofre e nenhuma sangria): tudo como antes, na hora.

**H12 (rodada 4 da revisão; respondida em 19/12/2026: "ok").** O aviso de falta vai na hora para os sócios; a gerência e
o administrador recebem depois da recontagem (quando o caixa deixa de estar cego). Já estava feito assim; o código não
mudou com a resposta. O motivo do ajuste: esperar o caixa seguinte fechar atrasava o alerta de falta em um turno (turnos
encadeados) e, se o seguinte nunca fechasse, o alerta nunca saía, também para os sócios, que veem tudo. O que ficou:
1. **Alerta aos sócios na hora.** O caixa fecha com diferença acima da tolerância e está cego (envelope no cofre, ou o
   anterior esperando): os sócios recebem na hora o alerta **com o valor** ("... A gerência recebe este alerta depois da
   recontagem dos envelopes."). A gerência e o administrador recebem o alerta (com o valor) **só depois** que o caixa deixa
   de estar cego, como antes, e os sócios não recebem de novo. Escolhido "só depois" em vez de "na hora, sem o valor":
   "acima da tolerância" já diz algo da diferença (a alternativa descartada "esconder só os números e deixar a conferência
   na hora"). Caixa que não está cego ao fechar: um alerta só, para todos, na hora (como antes).
2. **Sócio confere a qualquer momento em que só o seguinte segura.** Com o caixa cego só pelo seguinte do terminal
   (motivo "seguinte aberto" ou "seguinte", também pela cadeia), o sócio confere pela mão (código e banco: o gatilho
   `caixa_conferencia_outro` deixa passar o sócio da loja só nesses dois motivos). Com o envelope do próprio caixa ou do
   anterior no cofre, nem o sócio: o gerente reconta primeiro e confere depois. A conferência do sistema continua esperando.
   A conferência do sócio fica **guardada**: o evento do financeiro (e o lançamento no faturamento) só sai quando o caixa
   deixa de estar cego (o faturamento mostraria a diferença ao administrador, que não é sócio e reconta). Até lá, para
   quem não é sócio, é como se não houvesse conferência: "Recontar o envelope antes" na lista, no relatório, no "Para
   conferir", no resumo do dia, no financeiro ("para conferir", não "lançando") e na central de alertas (alerta ainda
   aberto); na auditoria, o registro continua, sem a justificativa (que pode citar o valor). Quando o caixa deixa de estar
   cego, sai o evento (uma vez) e a vigia da "diferença repetida" conta o fechamento; a gerência não recebe o alerta da diferença
   (já está conferido).
3. **Aviso de caixa parado.** O caixa seguinte do terminal (ou, pela cadeia, um depois de uma passagem) aberto há mais de
   12 horas com um fechamento sem conferência esperando por ele: os sócios recebem o aviso "Fechamento do caixa X
   esperando o caixa seguinte fechar", uma vez por fechamento (volta do worker a cada 5 minutos, `caixa.esperando_seguinte`).
   Só quando o seguinte é o que segura (motivo "seguinte aberto"): com o envelope do próprio caixa ou do anterior no cofre,
   o aviso não sai (o sócio não confere ainda). O alerta "caixa aberto há mais de 12 horas", para toda a gerência, continua.
4. No "Precisa de você" (Hoje), o sócio vê na hora o fechamento acima da tolerância (com a diferença), quando já pode
   conferir (o caixa cego só pelo seguinte; rodada 5); com o envelope do próprio caixa ou do anterior no cofre, a linha não
   aparece (a dos envelopes leva ao Cofre). O gerente vê depois que o caixa deixa de estar cego.

**Quem vê tudo, num lugar só.** A lista dos cargos que veem tudo é única no aplicativo (`CARGOS_QUE_VEEM_TUDO`, em
`caixa-cego.ts`, de onde saem também as listas de destino dos alertas em dois: `paraQuemVeTudo` e `paraQuemNaoVeTudo`) e
única no banco (`caixa_ve_tudo(usuário, loja)`, usada pela regra da recontagem e pela da conferência). Um teste confere que
as duas batem, cargo por cargo. Um cargo novo que veja tudo (o `programador`, do PR 357) entra nas duas, numa linha cada.
**O Programador vê tudo, como os sócios** (decisão do responsável: "Programador pode fazer tudo"; decisão 0011): entrou em
`CARGOS_QUE_VEEM_TUDO` e em `caixa_ve_tudo` (migração 0092); o caixa continua não vendo. Quando o Programador é o
próprio operador do caixa, ele vê os números do fechamento logo depois de fechar (o fechamento dele não é cego de
verdade); isso está coberto pela resposta "A" de 22/12/2026 na 0011: quem protege é a conferência feita por outra pessoa.

Outros lugares:
- **Resumo do dia:** para quem não é sócio, enquanto algum caixa que esteve aberto em algum momento do dia (também o que
  ficou aberto por mais de um dia) está cego (um caixa aberto também), ficam escondidos o recebido em dinheiro, o total recebido (o total menos Pix e cartão daria o dinheiro), o
  estornado e a diferença somada. O alerta das 23h40 sai em dois: completo para os sócios, sem esses números para a
  gerência e o administrador (um só, se nada estiver escondido).
  **Efeito da cadeia nos dias passados (rodadas 6 e 7):** um caixa cego pela cadeia esconde também o Resumo do dia em que
  ele esteve aberto. Um caixa aberto, ou com envelope esperando, num terminal sem envelope esconde só o dia do anterior
  imediato; os dias de antes dele, já conferidos à vista de todos, continuam à vista (sonda N4, com a resposta da H13: A
  há cinco dias e B há quatro, conferidos, e C hoje aberto e depois com envelope esperando: o dia de B escondido, o de A à
  vista). Um envelope esperando também esconde os dias dos caixas presos a ele pela cadeia para trás, até a recontagem.
- **Estorno rápido em dinheiro** (alerta de padrão): sai em dois, com o valor para os sócios e sem o valor para a gerência e
  o administrador. Estorno de Pix ou cartão continua com o valor.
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
Vale para: sangria e suprimento lançados; pedido de autorização de sangria, suprimento e estorno em dinheiro e a resposta;
senha de quem autoriza (certa ou errada) e a recusa pelo celular; abertura (fundo e anterior); fechamento (contado e troco);
contagem surpresa; pagamento, estorno, quitação e estorno de quitação em dinheiro; a recontagem (contado e diferença, também
de um envelope já recontado) e a tentativa que não bateu. Volta a aparecer quando o caixa fechar e não estiver mais cego.
A regra é **por loja**, como no banco e no relatório: quem é sócio em outra loja e gerente nesta fica às cegas nesta.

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
- **H10 (respondida: aceita como limite, "faça o que você recomendar"; o código não muda).** O único caminho que sobra é **somar à mão**, nota por
  nota ou pedido por pedido, fora das telas do caixa:
  - o detalhe da nota fiscal mostra os pagamentos de cada nota por forma (`fiscal.ts`, para quem tem `fiscal.ver`);
  - o histórico de pedidos mostra o total de cada pedido (o total menos Pix e cartão).

  Numa loja de um caixa só, um gerente decidido a abrir e somar uma a uma as notas ou os pedidos do turno chega perto do
  valor do envelope (com o fundo e o troco de costume). Nenhuma tela mostra essa soma pronta. Fica rastro (quem abriu cada
  nota e cada pedido fica registrado), mas não é bloqueado.
- **H11 (respondida: "somente sócio pode dar cargo de sócio").** O administrador podia criar uma conta de sócio gerente
  (`QUEM_ATRIBUI`) e ver tudo por ela. O ajuste não entra aqui: fica no PR da branch `fix/so-socio-da-socio` (outro
  trabalho); este PR não mexe em `QUEM_ATRIBUI`.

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
- **Alertas do resumo do dia de antes da 0085 (só homologação):** foram para todos com o dinheiro do dia no texto.
- **Dados de antes da 0085 (só homologação):** fechamentos já conferidos pelo sistema com envelope ainda no cofre continuam
  "Conferido" (com os números escondidos até a recontagem); a diferença deles já entrou no faturamento (a tela do financeiro não esconde por
  caixa, para não mudar os totais do mês conforme quem olha). Some com a recontagem.
- Quem acessa o banco direto (fora da gestão) vê tudo; o valor continua gravado.
- **Conferência guardada do sócio (H12) na auditoria:** o registro "conferiu o fechamento" continua na lista (RC-17), sem a
  justificativa. Quem não é sócio vê que um sócio conferiu aquele caixa antes do seguinte fechar (não vê o valor). O sócio
  também confere dentro da tolerância, então isso não diz se a diferença passou dela.
- **Cadeia do terminal:** a cadeia anda só pelos caixas que passam o dinheiro adiante (fecharam sem envelope). Um caixa do
  meio com vendas em dinheiro e sem envelope também prolonga a cadeia (conta conservadora: as vendas dá para somar à mão,
  H10); um caixa do meio com envelope a interrompe (os números dele ficam escondidos enquanto ele está cego, e o troco dele
  não é o do anterior). O conferido à vista de todos também a interrompe, nos dois sentidos: para trás, nenhum envelope
  esperava atrás dele, e os de trás não mudam mais; para frente, é o limite aceito da H13 (caso N1, acima).
  Do mesmo jeito, quando o caixa do meio (M, entre W e Y) fechou **com envelope** e o envelope já foi recontado, W fica à
  vista (a cadeia de W para em M): o troco de W + as vendas em dinheiro de M somadas à mão − o valor recontado do envelope
  de M dão aproximadamente o fundo de Y (o erro é a diferença de M), e com as vendas de Y, o envelope de Y. O valor
  recontado fica escondido enquanto M está cego, mas quem recontou sabe o que contou. É a mesma conta da H10 e do N1:
  fica como limite.
  Quem anotou o troco de um caixa no intervalo entre o fechamento
  dele e a abertura do seguinte (às vezes poucos segundos, quando nada estava cego) sabe o fundo do seguinte: isso fica
  como limite, porque o sistema mostrou o número quando ainda não havia envelope nenhum a proteger.
- **Caso N1 (H13, aceito em 19/12/2026; "A" em 22/12/2026, com a descrição correta):** qualquer caixa X sem envelope,
  conferido à vista de todos, entre W (à vista) e Y (aberto, ou com envelope esperando), também com vendas em dinheiro: o
  troco de W mais as vendas em dinheiro de X somadas à mão dá o fundo de Y (o único erro é a diferença de X), e com as
  vendas de Y, o envelope de Y (H10). O troco de W já tinha aparecido antes. Detalhes na H13, acima.
- **Cadeia para frente com mais de 100 passos:** um caixa com mais de 100 caixas sem envelope e sem conferência depois
  dele no terminal volta a aparecer, mesmo com um caixa aberto ou um envelope esperando lá na frente. O troco dele só dá o fundo do caixa de
  lá somado às vendas em dinheiro dos 100 do meio (H10), ou exato se forem todos passagens sem vendas. A regra conservadora
  para frente deixaria cegos todos os caixas de antes num terminal enquanto houvesse um aberto.
- **Cadeia para trás com mais de 100 passos (rodada 6, item 4):** conservador, como no item 3. A conta de "algum envelope
  do terminal de antes do corte esperando" pode pegar um envelope cuja cadeia já parou antes (num caixa com envelope); o
  caixa fica cego a mais, nunca a menos, e só com mais de 100 caixas sem conferência seguidos.
- **Dados de antes da 0085 (só homologação):** um caixa sem envelope conferido pelo sistema antes da 0085 com o envelope do
  anterior ainda no cofre interrompe a cadeia (foi conferido sem esperar a recontagem).

## Alternativas descartadas
- **Deixar como está (regra de processo: recontar antes de abrir o relatório):** o responsável escolheu esconder.
- **A auditoria passar a gravar sem o valor:** os registros antigos continuariam com o valor (a leitura teria de esconder
  do mesmo jeito) e o histórico ficaria pior para depois da recontagem. Esconder na leitura atende aos dois.
- **Esconder só esperado, contado e diferença (a primeira versão do PR 352):** fundo, troco e o recebido em dinheiro davam
  a conta (achado da revisão).
- **Olhar só os envelopes que já existem (a terceira versão):** o caixa aberto ainda não tem o envelope do fechamento, e o
  Resumo do dia mostrava o dinheiro dele (rodada 3 da revisão). Daí a regra "caixa aberto é cego".
- **Bloquear só as sangrias anteriores à contagem surpresa (a segunda versão):** o esperado da contagem, com o que o
  gerente contou, dá também o envelope do fechamento, e a do caixa seguinte dá o troco deste (rodada 2 da revisão).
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
- Migração 0085: tabela `caixa_autorizacao_visto`, as regras `caixa_sessao_anterior`, `caixa_sessao_seguinte`,
  `caixa_cadeia_limite`, `caixa_passa_adiante`, `caixa_passa_adiante_sem_conferencia`, `caixa_cadeia_atras`,
  `caixa_cadeia_atras_corte`, `caixa_cadeia_frente`, `caixa_esperam_atras`, `caixa_esperam_frente`,
  `caixa_envelope_esperando`, `caixa_motivo_cego`, `caixa_cego` e `caixa_conhece_o_envelope` (sem os sócios), dois índices (`caixa_sessao_terminal_abertura` e
  `caixa_envelope_sessao`) e as duas regras do banco (recontagem e conferência), com `search_path` fixo. A volta devolve as regras de antes e guarda quem viu numa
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
  - alertas da contagem surpresa e alertas antigos de diferença: com o valor só para os sócios;
  - rodada 2 da revisão (as sondas do revisor): a contagem surpresa no caixa N+1 bloqueia o envelope de N e a no próprio
    caixa bloqueia o do fechamento (código e banco), e o sócio reconta; o troco do anterior some enquanto o seguinte está
    cego; a auditoria da recontagem parcial, a sangria recontada nas Autorizações, suprimento e estorno em dinheiro
    (Autorizações, alerta, auditoria) e o sócio de outra loja ficam às cegas; "Ver o valor" do supervisor na auditoria;
    caixa cego só pelo anterior não confere (código e banco); resumo do dia com caixa aberto há mais de um dia;
  - rodada 3: o Resumo do dia e o Hoje sem o dinheiro de um caixa aberto (sonda F); o troco do anterior escondido enquanto o
    seguinte está aberto (sonda G); a conferência automática esperando o seguinte (sai no fechamento dele ou na
    recontagem); o estorno rápido em dinheiro sem o valor para quem não é sócio; a corrida da última recontagem do anterior
    e do seguinte; Autorizações esperando o caixa anterior do terminal.
  - rodada 4: sonda AL (P fecha com falta de R$ 50,00, X abre, alguém reconta): os sócios têm o alerta na hora e conferem
    já, código e banco; o banco recusa o sistema, o gerente e o sócio com o envelope do próprio caixa no cofre; a
    conferência guardada não aparece para quem não é sócio (relatório, lista, resumo do dia, financeiro, central de
    alertas, auditoria) e o evento sai uma vez quando X fecha; o alerta à gerência sai depois, sem repetir o dos sócios;
    o aviso de caixa parado (só sócios, uma vez; não sai com menos de 12 h); quem vê tudo, igual no aplicativo e no banco;
    a cadeia do terminal (S, a passagem X e Y: para trás, para frente, contagem surpresa em Y, e a cadeia parando no caixa
    com envelope); a corrida do fechamento do seguinte com a recontagem do anterior (atraso plantado: uma terceira conexão
    segura o seguinte); a sonda F numa loja só dela (antes, os caixas cegos dos outros testes do dia escondiam a falha).
  - rodada 5: o caixa sem conferência, ou com a conferência guardada do sócio, continua a cadeia para trás; o sócio não
    confere com o caixa
    cego pelo anterior (código e banco); a corrida do sócio conferindo enquanto o seguinte recebe a última recontagem ou
    fecha (atraso plantado: o evento sai uma vez); o aviso de caixa parado não sai com o envelope do próprio caixa no cofre;
    no Hoje, o sócio vê "Conferir" só quando pode conferir.
  - rodada 6: as sondas N2 e N3 (fundo ou troco declarados zero não param a cadeia; quem fez a contagem surpresa em Y não
    reconta S, código e banco); a cadeia de 4 caixas (três passagens) para trás e para frente, conferidos todos numa
    recontagem; a corrida das recontagens de dois vizinhos com envelope (atraso plantado: sem a ordem de número nas travas
    da recontagem, o banco derruba uma delas); as cadeias rápidas iguais às de passo a passo, em todos os caixas.
  - rodada 7 (respostas H12 e H13): a sonda N1 nas duas ordens (W recontado antes de X abrir, ou com X aberto) afirma o
    **limite aceito**: com Y aberto e com o envelope de Y esperando, W fica à vista (relatório e auditoria, troco de 30) e
    X e Y escondidos (a conta do envelope de Y não fecha pelo relatório); tudo à vista depois da recontagem. Num terminal
    sem envelope, o caixa aberto deixa cegos só ele e o anterior imediato, e o conferido à vista de todos para a cadeia
    nos dois sentidos (a conferência guardada do sócio, não). A sonda N4: o dia do anterior imediato escondido, o de antes
    dele à vista. Cadeia para frente com dois passos sem conferência (Q com envelope recontado com Y aberto, a passagem M,
    Y): o fechamento de Y trava e confere Q e M. As contas ao contrário (`caixa_esperam_atras` e `caixa_esperam_frente`)
    cobrem, em todos os caixas do banco de teste, todos que têm o caixa na cadeia.
- `packages/dominio/testes/sangria-cega-desempenho.teste.ts` (rodadas 5 a 7): caso fácil, terminal sem envelope com 365
  caixas de histórico: fechar abaixo de 100 ms, listar os fechamentos (todos e "para conferir") e o Hoje abaixo de 500 ms
  (mediana de 5); com um aberto, cegos só ele e o anterior (a cadeia para frente do de antes para no anterior, já
  conferido); a cadeia de trás do aberto com um passo. Caso difícil, um
  envelope esperando com 120 caixas presos: o limite de 100 para trás (o 100º chega ao envelope, o 101º é cortado), do 101º
  em diante cego e sem conferência, a contagem surpresa num caixa depois do corte impede a recontagem, e a recontagem
  confere todos uma vez; fechar, listar, o Hoje e a recontagem dentro de limites folgados.
- `packages/dominio/testes/treino.teste.ts`: treino em grupo, com dois alunos abrindo e fechando o Caixa 1 e o Caixa 2; o
  gerente ainda reconta e confere o fechamento semeado (num terminal só do treino, desativado: nenhum aluno abre nele).
- `packages/dominio/testes/caixa-fechamento.teste.ts`: os testes de sempre, com a recontagem antes da conferência, o banco
  recusando a conferência antes da recontagem e o resumo do dia por papel.
- `packages/banco/testes/migracao-0085.teste.ts`: ida, volta, ida (quem viu volta do arquivo), segunda volta e terceira ida;
  `search_path` fixo nas duas regras.
- `apps/gestao/testes/matriz-api.teste.ts`: a rota nova na matriz (cada cargo sem `caixa.autorizar` recebe 403).
- Testes de tela do caixa, do Cofre, dos fechamentos, das Autorizações, do financeiro e da tela Hoje, e o treino do
  gerente, com a recontagem antes de conferir.
- Mutações: cada regra quebrada de propósito, uma por vez, deixou algum teste vermelho (lista no relato do PR 352).
