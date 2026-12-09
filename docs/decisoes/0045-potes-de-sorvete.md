# 0045: potes de sorvete da 60 Sabores (E21 parte 2)

- Data: 08/12/2026
- Status: proposta. As hipóteses abaixo são reversíveis e esperam o "ok" do responsável, menos a H4 (contagem que
  mostra o esperado), confirmada por ele em 08/12/2026.
- Assunto da sessão: E21 parte 2, aba "Potes de sorvete" (RC-11)

## Contexto
Fatos (RC-11, definição do responsável de 13/11/2026): a sorveteria 60 Sabores é franquia com sistema próprio; este
sistema não vende sorvete, não pesa e não mexe no sistema da franquia. Mas o supervisor precisa controlar os potes:
sabores, recebimento com data, lote e validade, guardado (freezer de reserva), em uso (um pote aberto por sabor no
buffet), troca de pote em um toque (é o consumo da sorveteria), perda com motivo, contagem com justificativa, linhas
de reposição em potes com a mesma lógica do RC-09, pedido à franquia sugerido para o gerente geral, avisos e histórico
de consumo por sabor. O sorvete fica fora do RC-01 e do RC-10 (não há baixa por venda). Migração: 0061 (a 0059 é do
Pix; a do financeiro, que rodava ao mesmo tempo, ficou com a 0062). Decisão: 0045.

## Decisão
1. **Separado do estoque de ingredientes.** Tabelas próprias (`sorvete_*`, migração 0061, só adiciona, reversão
   testada) e código próprio (`packages/dominio/src/potes.ts` e `potes-comum.ts`). Nada passa por `estoque.ts`, pelo
   `consumirNaTransacao` nem pela disponibilidade do cardápio. A área "Potes de sorvete" que já existe no estoque de
   ingredientes continua lá para insumos do salão (ex.: casquinha), sem ligação com os potes.
2. **Controle por pote.** Cada pote é uma linha com sabor, lote (opcional), validade (obrigatória) e data do
   recebimento. O pote só muda de lugar, e só para a frente: guardado → em uso → consumido; guardado ou em uso →
   perdido; guardado → baixado (falta na contagem). Um pote em uso por sabor (índice único parcial no banco). Nada é
   apagado.
3. **Movimentos imutáveis** (`sorvete_movimento` e `sorvete_movimento_pote`): recebimento, abertura, troca, fim
   ("acabou, sem outro no lugar"), perda (motivo: venceu, derreteu, contaminou, caiu ou outro com observação) e
   contagem (`sorvete_contagem_linha`: esperado, contado e justificativa, que o banco exige quando há diferença). Todo
   movimento tem autor, horário e **chave obrigatória** contra repetição: toque duplo ou reenvio devolve o mesmo
   movimento; a mesma chave com outro conteúdo é recusada. Gatilhos impedem mudar ou apagar.
4. **Concorrência.** Todo lançamento trava as linhas dos sabores (FOR UPDATE, em ordem de id).
   - A troca e o "acabou" levam o pote que a tela via em uso (`poteEmUsoId`): se outra pessoa trocou antes, a segunda
     é recusada com "O pote de X já foi trocado agora há pouco (Fulano, às HH:MM). Confira o buffet antes de trocar de
     novo." Assim duas trocas ao mesmo tempo nunca abrem dois potes, nem com chaves diferentes.
   - **A contagem leva a versão de cada sabor que a pessoa viu ao começar** (o último movimento que mexeu nos potes
     dele ou o contou), como a contagem do estoque (decisão 0027). Se algo mudou nele depois (troca, recebimento,
     perda, outra contagem), o servidor recusa ("Os potes de X mudaram enquanto você contava... conte esse sabor de
     novo"), nada é gravado e a gaveta mostra o número novo. No sabor que mudou, ela apaga o contado, a justificativa e
     a validade digitados (eram de antes e podiam parecer que batem) e pede para contar de novo; os outros ficam. Assim uma troca no meio
     nunca apaga uma falta nem cria uma falsa. A virada do dia não muda a versão (a contagem conta também os vencidos).
   - Dois cadastros com o mesmo nome ao mesmo tempo: o índice único segura e a segunda pessoa recebe "Já existe o
     sabor X".
5. **Linhas e avisos com a mesma lógica do RC-09 (decisão 0029).** `sorvete_estado` guarda a situação de cada sabor
   (saudável, repor, emergência, sem pote guardado) e se está "sem reposição"; cada mudança vira um evento imutável
   com o movimento e o aviso. Só avisa quando piora; recuperar rearma; pulo direto = um aviso (o mais grave). A
   avaliação roda na mesma transação do movimento, com o sabor travado. Começo calado: sabor novo com linha, que nunca
   teve pote, não avisa (entra na lista do pedido).
   | Quando | Prioridade | Para |
   |---|---|---|
   | Cruzou a saudável (repor) | Normal | sócio gerente, gerente e supervisor |
   | Cruzou a emergência | Urgente | sócio gerente, gerente e supervisor |
   | Ficou sem pote guardado (fora do buffet) | Urgente | sócio gerente, gerente e supervisor |
   | Em exposição sem reposição (pote aberto e nenhum guardado) | Urgente | sócio gerente, gerente e supervisor |
   | Pote perto do vencimento; depois, se continuar lá, vencido | Normal | supervisor, sócio gerente e gerente |
   O supervisor recebe também os avisos de linha porque o critério de aceite do RC-11 pede ("cruzar a linha gera aviso
   ao supervisor e item na lista do gerente"); no estoque de ingredientes (0029) esses avisos vão só a quem compra.
   Na central de alertas: "Pedir" leva a `/estoque/sorvete?aba=pedido` (quem compra) e "Ver" à aba (o supervisor).
6. **Pedido à franquia** (`pedidoAFranquia`): os sabores ativos abaixo da linha saudável (ou sem pote), o mais grave
   primeiro, com "Pedir" = saudável − guardados (sem linha saudável: "Defina a linha"). **Não grava pedido** (como a
   Reposição da decisão 0042, parte 6): a tela mostra e baixa a planilha para mandar à franquia.
7. **Histórico de consumo** por sabor, por dia (14 dias) ou por semana (8 semanas, de segunda a domingo), no fuso da
   loja, em quartos de pote (exato, sem número quebrado): consumo = potes que saíram do buffet menos a sobra
   registrada. Perda fica à parte. Os sabores que mais saem primeiro.
8. **Worker** (minuto 15 de toda hora e ao subir): reavalia os sabores (pote guardado que venceu sai da conta das
   linhas sem movimento, como a virada do dia da 0029) e, com a loja em turno, manda um aviso por sabor e validade
   para os potes que vencem em até 7 dias ("perto") e, depois, para os que venceram e continuam lá ("vencido"); cada
   pote avisa uma vez de cada tipo, como os lotes do estoque de ingredientes (chave primária pote e tipo, sob trava).
9. **Permissões** (nenhuma ação nova na matriz): operar a aba (sabores, linhas, receber, trocar, acabou, perda,
   contagem, histórico e consumo) = `estoque.salao` (supervisor, gerente, sócios e administrador); o pedido à franquia
   = `compras.gerenciar` (gerente, sócios e administrador). Cozinheira, auxiliar, caixa, atendente, motoboy,
   financeiro e contador são recusados no servidor, em cada rota, com a recusa na auditoria.
10. **API**: `GET /api/estoque/sorvete`, `POST .../sabores`, `.../receber`, `.../trocar`, `.../acabou`, `.../perda`,
   `.../contagem`, `GET .../consumo`, `.../movimentos`, `.../pedido` (na matriz da API).
11. **Tela** `/estoque/sorvete` "Potes de sorvete" (aplicativo Estoque e menu agrupado › Cozinha e estoque; lista
   padrão + gaveta; inventário da 0042, nº 55): visões Ativos, Precisam de atenção, No buffet e Inativos; por sabor o
   guardado, o em uso e a situação (selo com palavra: Saudável, Repor, Emergência, Sem pote, Sem reposição, Inativo; e
   "Vence logo" ou "N vencidos"); botão "Trocar pote" (ou "Abrir pote") em cada linha e "Com sobra"; gavetas do sabor
   (Potes com "Acabou" e perda, Linhas e cadastro, Histórico), Receber, Contar e Novo sabor; abas Pedido à franquia
   (só quem compra) e Consumo. No celular, cartões e uma barra própria com os botões do topo (alvos de 48 px). O
   "Trocar pote" das linhas é secundário (com vários sabores seriam vários laranjas, contra a 0042); o forte é o da
   gaveta do sabor e o "Receber potes" do topo.

### Hipóteses (reversíveis; a confirmar com o responsável)
- H1. A troca abre o pote guardado **que vence primeiro** (empate: o mais antigo). Nunca abre vencido: com só
  vencido no freezer, recusa e manda registrar a perda.
- H2. **Um toque** troca com o pote antigo vazio ("Acabou"); para registrar sobra, "Com sobra" abre a gaveta. A sobra é
  em quartos de pote (vazio, 1/4, metade, 3/4), só registro: não volta ao estoque e o sistema não pesa.
- H3. As linhas contam só os **potes guardados dentro da validade**; o pote aberto não conta (já está sendo vendido).
- H4. **Deixou de ser hipótese: confirmada pelo responsável em 08/12/2026.** A contagem rápida **não é cega**: a
  gaveta mostra quantos o sistema tem (o supervisor já vê o número na lista). **Isto é diferente do estoque de
  ingredientes** (decisão 0027: contagem cega para quem não é da gestão), por escolha do responsável. Ela conta todos
  os potes fechados do freezer, também os vencidos.
  - Falta: saem os NÃO vencidos, o que vence primeiro antes (quem pegou sem registrar pegou o da frente). Vencido só
    sai por perda: se a contagem dá menos que os vencidos do sistema, recusa e pede a perda deles antes.
  - Sobra: pede a validade escrita no pote achado (uma por sabor; se forem várias, a mais próxima) e entra sem lote.
    Validade já passada é aceita: o pote achado entra como vencido (não conta nas linhas e pede a perda).
    Escolhido por ser o mais simples e coerente: todo pote tem validade (o banco exige), a troca segue a ordem da
    validade e os avisos de validade valem também para ele.
- H5. Validade obrigatória no recebimento; data do recebimento de até 7 dias atrás até hoje (o recebimento esquecido
  num fim de semana; mais antigo é engano de data); pote vencido não entra. Validade com teto de 2 anos à frente
  (730 dias), no recebimento e no pote a mais da contagem: mais que isso é engano de digitação.
- H6. "Perto do vencimento" = de hoje até 7 dias (no estoque de ingredientes são 2; sorvete dura meses).
- H7. Inativar o sabor só sem pote guardado nem em uso. Sabor inativo não é avaliado nem entra no pedido.
- H8. Quem opera a aba é o supervisor e a gerência (`estoque.salao`); o pedido à franquia é de quem compra
  (`compras.gerenciar`: sócio gerente e gerente, e também sócio investidor e administrador, que têm tudo).

## Fica para depois
- **Comparar potes consumidos com as vendas da franquia** (RC-11: "aponta perda fora do normal") quando houver a
  integração com o sistema da franquia (caminhos 1 a 5 do RC-11). Hoje o consumo fica pronto por sabor e dia.
- Desfazer um movimento lançado errado (hoje a correção é pela contagem, com justificativa).
- Urgente não visto que sobe para o superior (decisão 0029, parte 2) e agrupar avisos: hoje só para o estoque de
  ingredientes; os avisos dos potes seguem a regra geral da central.
- Sugestão automática das linhas pelo consumo (como a `sugerirLinhas` da 0029) e "dura até" por sabor.
- Etiqueta do pote (como a da 0030) e leitura por câmera.

## Alternativas descartadas
- **Usar o estoque de ingredientes (área "sorvete", unidade "pote")**: misturaria o sorvete com o RC-01, a
  disponibilidade do cardápio e o custo médio, e não tem "um pote em uso por sabor" nem troca. O RC-11 deixa o
  sorvete fora do RC-01.
- **Contar potes só como números (sem uma linha por pote)**: perderia lote e validade de cada pote, a ordem da troca
  (validade mais próxima) e o aviso por pote perto do vencimento.
- **Só a chave contra a repetição na troca**: duas pessoas tocando ao mesmo tempo mandam chaves diferentes; sem o
  `poteEmUsoId`, o segundo toque abriria outro pote.
- **Contagem comparada com o saldo da hora em que chega** (a primeira versão): uma troca no meio apagava a falta ou
  criava uma diferença falsa (revisão de 08/12/2026); trocada pela versão do sabor.
- **Pote a mais na contagem sem validade, com aviso para conferir**: deixaria pote sem validade na ordem da troca e
  fora dos avisos de validade; pedir a validade na hora é mais simples.
- **Confirmar antes de trocar**: o RC-11 pede um toque; a chave, a trava e o `poteEmUsoId` seguram o toque duplo, e
  um toque errado se corrige pela contagem.

## Consequências
- Mais 9 tabelas (`sorvete_*`), todas sem apagar; o worker ganha uma tarefa de hora em hora.
- O menu do supervisor e do aplicativo Estoque ganha "Potes de sorvete" (testes do catálogo atualizados).
- Os avisos novos têm tipo `sorvete.*` com destino na central de alertas.

## Critério de aceite e evidência
- `packages/dominio/testes/potes-de-sorvete.teste.ts` (PostgreSQL real, 26 testes): receber, abrir, trocar, acabou,
  perda (guardado e em uso) e contagem (sobra e falta) mantêm o guardado e o em uso certos por sabor (critério do
  RC-11); troca sem guardado recusada com a mensagem clara (e só vencido: registrar a perda); validade mais próxima
  primeiro; toque duplo em sequência e ao mesmo tempo = um movimento; mesma chave com outro conteúdo recusada; duas
  trocas ao mesmo tempo em conexões separadas (3 rodadas) = um pote aberto e um aviso; o banco recusa dois em uso e
  pote voltando; contagem com diferença exige justificativa (também no banco) e pote a mais exige a validade;
  contagem e troca ao mesmo tempo em conexões separadas, nos dois sentidos (troca antes: contagem recusada e nada
  gravado; contagem antes: ela vale e a troca abre o que sobrou) e corrida de verdade em 3 rodadas; outra contagem no
  meio também muda a versão; a falta leva o não vencido e recusa quando faltariam vencidos; cruzar a linha = um aviso
  ao supervisor e ao gerente e item na lista, trocas seguintes não repetem, recuperar rearma; sem reposição avisa o
  supervisor; começo calado; virada do dia pelo worker; avisos de validade um de cada tipo por pote (perto e depois
  vencido), também com duas execuções juntas; mesmo nome criado ao mesmo tempo (3 rodadas) = um sabor e "Já existe";
  data do recebimento até 7 dias atrás; validade até 2 anos à frente (recebimento e pote a mais) e pote a mais vencido
  entrando como vencido; consumo por dia e semana em quartos; permissões (cozinheira, caixa, atendente,
  auxiliar, motoboy, financeiro e contador recusados em todas as funções, com auditoria; supervisor sem o pedido);
  histórico imutável. `conferirPotes` sem problema no fim.
- Prova de mutação (12; cada uma derruba pelo menos um teste): sem conferir o pote em uso; sem a trava do sabor;
  avisar também ao recuperar; abrir o de validade mais distante; contagem sem exigir justificativa; contagem sem
  conferir a versão; falta levando o vencido; um aviso de validade por pote (não um de cada); nome repetido sem tratar
  o 23505; aviso de linha sem o supervisor; sem o começo calado; chave sem conferir o conteúdo.
- `apps/gestao/testes/matriz-api.teste.ts`: as 10 rotas novas, cada cargo × cada rota.
- `apps/gestao/testes-tela/potes-de-sorvete.spec.ts`: o fluxo do supervisor (sabor novo, receber, abrir e trocar em um
  toque, troca sem guardado recusada, acabou com sobra, contagem com justificativa e validade do pote a mais,
  contagem recusada porque chegou pote no meio, com o número novo na gaveta e o contado desse sabor apagado com o
  pedido de contar de novo, perda, histórico,
  consumo), o pedido do gerente com a planilha, a cozinheira recusada, carregando, erro com "Tentar de novo" e vazio,
  celular com alvos de 48 px, e 390, 1280 e 1440 no claro e no escuro sem estouro. `cascas.spec.ts` e
  `menu-agrupado.spec.ts` passam pela tela nova sozinhos (catálogo).
- Migração 0061 aplicada, revertida e aplicada de novo.
