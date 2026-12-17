# 0064: o financeiro vê os Custos do estoque e a cafeteria é operada pela cozinha, atendente, supervisor e gerentes

- Data: 16/12/2026
- Status: proposta. Branch `fix/permissoes-respostas-1512` (sem migração: a matriz vive no código). H2 e H3 respondidas
  pelo responsável em 16/12/2026 (seção própria). H6 e H7 aprovadas pelo responsável em 16/12/2026. H1, H4 e H5: o responsável recebeu as cinco hipóteses juntas em 16/12/2026 com o pedido "responda ok ou o que mudar" e corrigiu só a H2 (supervisor também) e a H3 (não existe tablet misto); sem objeção às outras, ficam valendo como aprovadas (registro da sessão principal, 16/12/2026).
- Assunto da sessão: ajustes das respostas do responsável de 15/12/2026 (RC-12; muda as decisões 0011, 0035 e 0042)

## Contexto
Respostas do responsável em 15/12/2026 (página de andamento, `cerebro/para-voce-fazer.md`):
1. "O financeiro deve ver os Custos do estoque?" **"Sim!"**. Até aqui os relatórios de custo pediam uma área do estoque
   (`exigirAlgumaArea`); o financeiro tem `custos.ver` mas nenhuma área, e o item tinha saído do menu dele (0042).
2. "Quem opera a tela da cafeteria?" **"Cozinha, atendente e gerentes"**. Desde a E14 só a cozinheira e a auxiliar
   (`producao.operar`, exclusiva) tocam Fila, Iniciar e Pronto; a cafeteria é uma tela "Por tipo" com o tipo da cafeteria
   (0035, item 5). Quem toca no tablet entra com o código pessoal de 4 números, que até aqui só a cozinha tinha.
3. Resposta às hipóteses H2 e H3, em 16/12/2026: **"Supervisor também pode atuar na cafeteria. Não tem tablet que mostra
   cafeteria dentro da cozinha. Cafeteria é cafeteria, cozinha é cozinha."**

## Decisão
1. **Ação nova `custos.ver_estoque`: os Custos do estoque de todas as áreas, só para ler.** O financeiro a recebe (e, pela
   regra de sempre, os sócios, o administrador e o gerente, que já cuidavam de todas as áreas: nada muda para eles). Ela
   abre só as três partes da tela Custos do estoque (perdas, diferenças das contagens e valor do estoque, com valores em
   reais) e o item volta ao menu do financeiro, no aplicativo Estoque e compras. O financeiro continua sem nenhuma área:
   o painel do estoque, as entradas, a contagem, a perda, a transferência, o bloqueio, a produção, as linhas de reposição
   e o desfazer continuam recusados (403, registrados na auditoria).
2. **Ação nova `producao.cafeteria`, exclusiva:** cozinheira, auxiliar de cozinha, atendente, supervisor (resposta de
   16/12/2026), gerente e sócio gerente.
   Opera (Fila, Iniciar, Pronto, Desfazer e Estender o turno) o tablet cuja tela é **só da cafeteria** (tela "Por tipo"
   com tipos só da área cafeteria). As outras telas (Geral, Tudo, Elevador, por tipo da cozinha ou mista) continuam com
   `producao.operar`, só da cozinha. A cozinha recebe as duas ações: faz o mesmo que antes. O supervisor continua sem
   operar a tela da cozinha ("cafeteria é cafeteria, cozinha é cozinha").
3. **Entrada no tablet:** a cozinha entra em qualquer tablet, como antes. O atendente, o supervisor e os gerentes entram
   com o código pessoal **só no tablet da cafeteria** e só aparecem na equipe desse tablet ("Equipe da cafeteria"). A
   permissão é conferida de novo em cada toque, pela mesma leitura da tela (quem foi posto no tablet por fora da regra é
   recusado, 403, e registrado).
4. **Trocar a tela do tablet tira quem não opera a tela nova (achado do revisor, 16/12/2026).** Quando o gerente troca a
   tela (em Estações), quem está no tablet com um cargo que não opera a tela nova sai dele na mesma hora, na mesma
   transação da troca: a presença ganha a hora e o motivo da saída (`saiu`, o mesmo de "tirar cargo"), a auditoria grava
   `estacao.sair` em nome da pessoa com `motivo: tela_trocada` e quem trocou, e a troca registra a lista de quem saiu.
   Nada é apagado e não precisou de migração. Antes, o atendente ficava preso: a presença continuava, ele sumia da Equipe e
   não conseguia sair pela tela. Quem opera as duas telas (a cozinha) fica. Ex.: tablet da cafeteria virou da chapa: o
   atendente e o supervisor saem; a cozinheira fica e vira a ativa se for a única.
   Ajustes da 2ª revisão (16/12/2026): **(a)** quem digita o código no mesmo instante em que o gerente troca a tela não
   fica preso: a entrada confere de novo, já com a estação travada, se a tela ainda é a da cafeteria; se não for, quem não é
   da cozinha é recusado (404) e a recusa fica registrada (`estacao.entrar`, `motivo: tela_trocada`). **(b)** Quem já
   passou do fim do turno, mas ainda não tinha sido fechado, sai como `expirou`, na hora em que o turno acabou, e não como
   "tela trocada".
   Ajustes da 3ª revisão (16/12/2026): **(c)** mudar a **área de um tipo** (ex.: "Café" passa da cafeteria para a
   cozinha) também muda a tela dos tablets que mostram esse tipo: quem não opera mais a tela sai, do mesmo jeito da troca
   de tela (presença com hora e motivo; auditoria `estacao.sair` com `motivo: area_do_tipo`, o tipo e quem mudou; a
   gravação do tipo registra a lista de quem saiu). As duas usam a mesma regra (`tirarQuemNaoOpera`). A troca de tela e a
   gravação do tipo não se cruzam: a troca espera a gravação do tipo terminar, ou a gravação espera a troca. **(d)**
   "Estender", tocar (Fila, Iniciar, Pronto), Desfazer e Enviar conferem de novo, já com a estação travada, se quem estava
   ativo ainda está ativo e ainda opera a tela. Se a tela mudou no meio (a pessoa saiu), a ação é recusada (409, "A tela
   mudou...") e a recusa fica registrada em nome dela (`motivo: ativo_mudou`); nada é gravado em nome de quem já saiu.
   O tablet só precisa tocar de novo. **(e)** Ordem das travas (corrigida na 4ª e na 5ª revisão): lista de tipos (a
   gravação do tipo exclusiva, a troca de tela compartilhada) → estações, todas juntas e sempre em ordem de id (troca,
   mudança de área, entrada, saída, estender, limpeza das presenças vencidas, tirar cargo e desligar com FOR UPDATE;
   toque, Desfazer e Enviar com FOR SHARE) → usuário (entrada, tirar cargo e desligar com FOR UPDATE) → presenças → itens
   da produção (só os toques). Quem trava estações e depois a pessoa (entrada, tirar cargo e desligar, pelo mesmo
   `naOrdemDosTablets`) precisa saber antes em quais tablets ela está: lê essa lista antes de travar e, já com a pessoa
   travada, lê de novo. Se apareceu um tablet que não foi travado, desfaz tudo e refaz com a lista nova, até 3 vezes;
   na última, devolve 409 para tentar de novo (ver f e h). Travar esse tablet ali, com a pessoa já travada, seria fora
   da ordem. A auditoria, a presença nova e o evento da produção gravados em nome de alguém também seguram a linha dessa
   pessoa (de leve, pela chave estrangeira); dentro dessas transações isso vem depois das estações. O que roda fora de
   uma transação (zerar os erros do código quando ele confere, as recusas registradas depois de desfazer) segura uma
   linha por vez. **O que isso garante:** entre as operações desta lista, nenhuma fica esperando a outra em círculo
   (impasse); a que chega depois espera a outra terminar, refaz ou recebe 409. Não vale para o que não segue esta ordem
   (pendências abaixo). Histórico: até a 3ª revisão este item dizia que não havia impasse, mas tirar cargo e desligar
   travavam a pessoa antes do tablet (provas L e P do revisor; ver f). Até a 4ª, a entrada lia de onde a pessoa sai
   antes de travar e não conferia de novo: se ela entrasse em outro tablet nesse meio-tempo, a entrada e tirar cargo se
   travavam (prova R; ver h).
   Readmissão (decisão 0063, conferida ao juntar a main em 17/12/2026): "Trazer de volta" trava só a pessoa (FOR
   UPDATE), dentro da transação do cadastro, e mexe em cargos, CPF e auditoria; não trava estação nem mexe em presença.
   Não precisa de `naOrdemDosTablets`: a pessoa desligada não tem presença aberta (desligar fecha todas na mesma
   transação, com `motivo_saida = 'desligado'` desde a migração 0002, e a entrada confere `ativo` com a pessoa já
   travada), e a volta zera o código, então ninguém entra com o código antigo. Como não espera estação nenhuma enquanto
   segura a pessoa, não fecha círculo com a ordem acima. Teste: `matricula-funcionario.teste.ts` ("quem volta não fica
   com presença aberta no tablet..."), com a volta e quatro tentativas de entrada ao mesmo tempo.
   Ajustes da 4ª revisão (16/12/2026): **(f)** tirar cargo e desligar travam primeiro os tablets onde a pessoa está (em
   ordem de id), depois a pessoa. A lista de tablets é lida antes da transação; com a pessoa travada ninguém a põe em
   outro tablet (a entrada também trava a pessoa), então a lista é conferida de novo ali. Se ela entrou em outro tablet
   nesse meio-tempo, a transação é desfeita e refeita com a lista nova (até 3 vezes; depois, 409 "Essa pessoa acabou de
   entrar em outro tablet. Tente de novo."). **(g)** Se o turno de quem tocou acaba entre a primeira leitura e a trava (a
   limpeza das vencidas roda antes da transação), toque, Desfazer, Enviar e "Estender" respondem "Seu turno acabou. Entre
   de novo." (401) e a recusa fica registrada com `motivo: turno_acabou`, e não mais "A tela mudou" com `ativo_mudou`.
   Ajustes da 5ª revisão (16/12/2026): **(h)** a entrada no tablet passa pelo mesmo laço de tirar cargo e desligar:
   trava juntas a estação nova e as de onde a pessoa sai, depois a pessoa, e confere de novo os tablets dela. Se ela
   entrou em outro tablet no meio, a entrada é desfeita e refeita; na 3ª vez, 409 "Essa pessoa acabou de entrar em
   outro tablet. Tente de novo.", registrado (`estacao.entrar`, `motivo: outro_tablet`). **(i)** Com a pessoa travada, a
   entrada relê se ela continua ativa e se o cargo de entrada é o mesmo (o código e o cargo foram conferidos antes da
   trava, e desligar e tirar cargo podem ter passado na frente). Desligada: 404 "Pessoa não encontrada nesta estação.",
   `motivo: desligado`. Cargo de entrada tirado (ou outro cargo passou a valer): 409 "Os cargos dessa pessoa mudaram agora
   há pouco. Toque na foto e tente de novo.", `motivo: cargos_mudaram`. Antes a presença era gravada ativa para quem já
   tinha sido desligado, ou com o cargo já tirado (provas S e T do revisor).

   **Pendências fora deste PR (anotadas na 5ª revisão, sem mudança no código):**
   - A "Prioridade" da tela Geral (`marcarPrioridade`, `packages/dominio/src/estimativa.ts`) continua sem a releitura de
     quem está ativo e sem a trava do tablet, ao contrário de toque, Desfazer, Enviar e "Estender". Se quem estava ativo
     sair do tablet no mesmo instante (troca de tela, "Sair", fim do turno), a prioridade pode ficar registrada em nome
     dele.
   - O 409 do laço de refazer de tirar cargo e desligar não vai para a auditoria, como as outras recusas por conflito de
     tirar cargo e desligar. (O da entrada vai, como as outras recusas da entrada.)
   - Os comentários de `temDescontoDeFuncionario` (`packages/dominio/src/funcionario-desconto.ts`) e do desconto no caixa
     (`packages/dominio/src/caixa-conta.ts`), que vieram do PR 328 (decisão 0062), dizem que "desligar ao mesmo tempo
     espera". Mas desligar não trava a chave do desconto (`funcionario_desconto_chave`): um desconto de funcionário pode
     valer para quem foi desligado no mesmo segundo. Corrigir em PR próprio.
5. **Código pessoal:** passa a valer para quem opera a cafeteria (o próprio em Minha conta, ou pelo gerente em
   Funcionários), agora também o supervisor. Caixa, financeiro, motoboy, contador, administrador e sócio investidor
   continuam sem.
6. **O tablet recebe só o que usa (achado do revisor):** `GET /api/estacao` devolve `podeOperar` (a pessoa ativa opera esta
   tela) e não mais a lista de permissões do cargo de quem está ativo.
7. A "Prioridade" (tela Geral), o Elevador e o "acabou/voltou" continuam só da cozinha.

## Hipóteses respondidas pelo responsável em 16/12/2026
- **H2 (respondida).** Era: "gerentes" = gerente e sócio gerente, sem o supervisor. Resposta: **"Supervisor também pode
  atuar na cafeteria."** O supervisor recebeu `producao.cafeteria` (código, entrada e toques só no tablet da cafeteria);
  continua sem `producao.operar` (a cozinha). O sócio investidor e o administrador continuam de fora (não foram citados).
- **H3 (respondida).** Era: tela mista (cafeteria e cozinha juntas) conta como tela da cozinha. Resposta: **"Não tem tablet
  que mostra cafeteria dentro da cozinha. Cafeteria é cafeteria, cozinha é cozinha."** A tela mista **continua só da
  cozinha**: é o comportamento seguro (quem não é da cozinha não toca em item da cozinha) e, como a loja não tem esse
  tablet, não muda nada no dia a dia. Se um dia o gerente montar uma tela mista, só a cozinha opera.

## Hipóteses (para o "ok")
- **H1.** O financeiro vê só a tela Custos do estoque (as três partes, de todas as áreas). Não vê o painel do estoque com os
  saldos, a lista de entradas nem o "dinheiro em risco" do painel. Item com contagem aberta continua cego para ele (como
  para quem não tem o desfazer): o valor desse item só entra depois de a contagem fechar.
- **H4.** O sócio gerente pode ter código de 4 números. O código abre só o tablet da cafeteria (e nele só os toques da
  produção); o sistema inteiro continua pedindo senha e segundo fator.
- **H5.** No tablet da cafeteria, quem está ativo é quem toca (como na cozinha); o atendente que entrou e foi atender
  continua na tela até sair ou o turno acabar.
- **H6 (nova, 16/12/2026; H6 aprovada pelo responsável em 16/12/2026, "ok").** **Ninguém desbloqueia o próprio código de 4 números.** Quem desbloqueia códigos (supervisor e
  gerentes) agora também tem código, por causa da cafeteria. A regra da 0011 (item 4: "a própria pessoa não se
  desbloqueia") passa a valer para eles também: o pedido é recusado (403) e registrado; outro supervisor ou o gerente
  desbloqueia.
- **H7 (nova, 16/12/2026, achado do revisor; H7 aprovada pelo responsável em 16/12/2026, "ok").** **O supervisor desbloqueia o código de qualquer pessoa da unidade,
  inclusive o do gerente e o do sócio gerente; ninguém desbloqueia o próprio.** Hoje o desbloqueio só confere a unidade e
  que não é o próprio código; não compara cargos (o supervisor está abaixo do gerente). Confirmado pelo responsável: fica
  assim, sem mudança no código.

## Alternativas descartadas
- Tirar a exigência de área só para o `custos.ver`: daria leitura de todas as áreas a quem cuida de uma só (regra
  escondida). Uma ação própria deixa escrito quem lê tudo.
- Dar `producao.operar` ao atendente e aos gerentes: eles tocariam também a chapa, a Geral e o Elevador.
- Tela da cafeteria pelo celular de cada um (sessão pessoal): exigiria uma tela nova; o tablet com código já existe.

## Consequências
- A regra do "sócio gerente tem o mesmo que o sócio investidor" (0041) ganha uma exceção: a tela da cafeteria.
- Atendentes, supervisores e gerentes com código aparecem na tela da estação da cafeteria; a lista fica maior.
- O supervisor deixa de só ver a produção: na cafeteria ele toca (Fila, Iniciar, Pronto). Na cozinha continua só vendo.

## Critério de aceite e evidência
- `apps/gestao/testes/respostas-1512-api.teste.ts`: pela API, cargo a cargo, quem abre os relatórios de custo (e com
  valor), o financeiro recusado em tudo que grava no estoque, H1 com uma contagem aberta (o valor do financeiro exclui o
  item e o do gerente inclui; falha se o `esconderEmContagem` sair), quem entra e toca no tablet da cafeteria (supervisor
  incluído), ninguém de fora da cozinha entra na chapa nem na tela mista, o toque de quem foi posto no tablet por fora da
  regra recusado e registrado, a troca de tela que tira atendente e supervisor (presença fechada, auditoria em nome de
  cada um; o supervisor era o ativo e a cozinheira, que fica sozinha, vira a ativa e o toque sai em nome dela; falha se o
  `ajustarAtivas` da troca sair), a corrida entre digitar o código e trocar a tela (a linha da pessoa é segurada numa
  conexão à parte e a troca só acontece quando o banco mostra a entrada esperando; falha sem a nova conferência), a
  presença já vencida que sai como `expirou` (falha sem fechar as vencidas antes), a volta para a cafeteria sem tirar a
  cozinha, o código pessoal por cargo e a H6.
  Da 3ª revisão, no mesmo arquivo, todos sem relógio (uma conexão à parte segura uma linha e o teste espera o banco
  mostrar cada operação parada na trava): a troca na fila da estação antes da entrada (falha se a tela for conferida
  fora da transação, antes da trava); a mudança de área do tipo com três tablets (só X, X e Y, só Y: sai quem não opera
  mais a tela, com registro; falha sem a chamada na gravação do tipo); a troca e a mudança de área ao mesmo tempo (falha
  sem a trava compartilhada da lista de tipos na troca); o "Estender" atrás da troca (falha sem reler quem está ativo);
  o toque na frente da troca (a troca espera; falha sem o FOR SHARE), o toque e o Desfazer atrás da troca (recusados;
  falham sem reler quem está ativo); e dois testes de impasse (a limpeza das vencidas contra a troca; duas entradas
  cruzadas entre dois tablets), que falham com a ordem de travas antiga.
  Da 4ª revisão, no mesmo arquivo e também sem relógio: a pessoa troca de tablet enquanto o gerente tira um cargo dela
  (prova L) e tirar cargo contra o "Sair" dela (prova P), desligar contra o "Sair", tirar cargo contra a troca de tela que
  tira a mesma pessoa (a saída registrada em nome dela segura a linha dela): os quatro falham com impasse (40P01) na ordem
  antiga. A nova conferência dos tablets (falha se ela sair: tirar cargo seguiria sem travar o tablet novo, o que o teste
  vê com um `FOR SHARE NOWAIT`). O turno que acaba no meio do toque (presença ainda aberta, ou já fechada como vencida
  por outra leitura) e no meio do "Estender" (falham sem o motivo `turno_acabou`). E a conferência do cargo dentro de
  `aindaOpera`: a área do tipo muda direto no banco com o toque na fila, o atendente continua ativo e só essa conferência
  barra o toque (falha se ela sair).
  Da 5ª revisão, no mesmo arquivo e também sem relógio: a prova R em duas variantes (tirar cargo de um cargo que não é o
  de entrada: a entrada refaz e passa; do cargo de entrada: a entrada é recusada com `cargos_mudaram`). As duas falham com
  impasse (40P01, 500) sem a nova conferência dos tablets na entrada. As provas S (desligar) e T (tirar cargo) falham se a
  entrada não reler ativo e cargo com a pessoa travada. A prova Q (tirar cargo desiste na 3ª tentativa, sem gravar nada)
  e o mesmo laço na entrada (desiste na 3ª, registrado com `outro_tablet`) falham com o limite trocado por 1000. Outra
  pessoa fica ativa enquanto o toque espera na trava, com o turno de quem tocou ainda valendo: 409 `ativo_mudou`, e não
  `turno_acabou` (falha sem a conferência do relógio em `turnoAcabou`).
- `apps/gestao/testes/matriz-api.teste.ts`: o tablet recebe `podeOperar` e nenhuma lista de permissões.
- `packages/dominio/testes/matriz.teste.ts` e `apps/gestao/testes/matriz-api.teste.ts` com a matriz nova.
- Testes de tela: `conferencia-final.spec.ts` (Custos no menu do financeiro) e `producao-telas.spec.ts` (atendente inicia e
  supervisor marca pronto no tablet da cafeteria; nenhum dos dois aparece na chapa; o gerente troca a tela para a da
  cozinha e os dois saem do tablet).
