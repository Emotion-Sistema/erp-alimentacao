# 0064: o financeiro vê os Custos do estoque e a cafeteria é operada pela cozinha, atendente e gerentes

- Data: 16/12/2026
- Status: proposta. Branch `fix/permissoes-respostas-1512` (sem migração: a matriz vive no código). As hipóteses H1 a H5
  aguardam o "ok" do responsável.
- Assunto da sessão: ajustes das respostas do responsável de 15/12/2026 (RC-12; muda as decisões 0011, 0035 e 0042)

## Contexto
Respostas do responsável em 15/12/2026 (página de andamento, `cerebro/para-voce-fazer.md`):
1. "O financeiro deve ver os Custos do estoque?" **"Sim!"**. Até aqui os relatórios de custo pediam uma área do estoque
   (`exigirAlgumaArea`); o financeiro tem `custos.ver` mas nenhuma área, e o item tinha saído do menu dele (0042).
2. "Quem opera a tela da cafeteria?" **"Cozinha, atendente e gerentes"**. Desde a E14 só a cozinheira e a auxiliar
   (`producao.operar`, exclusiva) tocam Fila, Iniciar e Pronto; a cafeteria é uma tela "Por tipo" com o tipo da cafeteria
   (0035, item 5). Quem toca no tablet entra com o código pessoal de 4 números, que até aqui só a cozinha tinha.

## Decisão
1. **Ação nova `custos.ver_estoque`: os Custos do estoque de todas as áreas, só para ler.** O financeiro a recebe (e, pela
   regra de sempre, os sócios, o administrador e o gerente, que já cuidavam de todas as áreas: nada muda para eles). Ela
   abre só as três partes da tela Custos do estoque (perdas, diferenças das contagens e valor do estoque, com valores em
   reais) e o item volta ao menu do financeiro, no aplicativo Estoque e compras. O financeiro continua sem nenhuma área:
   o painel do estoque, as entradas, a contagem, a perda, a transferência, o bloqueio, a produção, as linhas de reposição
   e o desfazer continuam recusados (403, registrados na auditoria).
2. **Ação nova `producao.cafeteria`, exclusiva:** cozinheira, auxiliar de cozinha, atendente, gerente e sócio gerente.
   Opera (Fila, Iniciar, Pronto, Desfazer e Estender o turno) o tablet cuja tela é **só da cafeteria** (tela "Por tipo"
   com tipos só da área cafeteria). As outras telas (Geral, Tudo, Elevador, por tipo da cozinha ou mista) continuam com
   `producao.operar`, só da cozinha. A cozinha recebe as duas ações: faz o mesmo que antes.
3. **Entrada no tablet:** a cozinha entra em qualquer tablet, como antes. O atendente e os gerentes entram com o código
   pessoal **só no tablet da cafeteria** e só aparecem na equipe desse tablet ("Equipe da cafeteria"). A permissão é
   conferida de novo em cada toque, pela mesma leitura da tela: se o gerente trocar a tela do tablet para a da cozinha com o
   atendente dentro, o toque seguinte é recusado e registrado.
4. **Código pessoal:** passa a valer para quem opera a cafeteria (o próprio em Minha conta, ou pelo gerente em
   Funcionários). Caixa, supervisor, financeiro, motoboy, contador, administrador e sócio investidor continuam sem.
5. A "Prioridade" (tela Geral), o Elevador e o "acabou/voltou" continuam só da cozinha.

## Hipóteses (para o "ok")
- **H1.** O financeiro vê só a tela Custos do estoque (as três partes, de todas as áreas). Não vê o painel do estoque com os
  saldos, a lista de entradas nem o "dinheiro em risco" do painel. Item com contagem aberta continua cego para ele (como
  para quem não tem o desfazer): o valor desse item só entra depois de a contagem fechar.
- **H2.** "Gerentes" = gerente e sócio gerente. O **supervisor fica de fora** (não é gerente na matriz; a 0035 já dizia
  que ele vê sem tocar). O sócio investidor e o administrador também ficam de fora: a resposta não os citou.
- **H3.** Tela mista (cafeteria e cozinha juntas) conta como tela da cozinha: só a cozinha opera.
- **H4.** O sócio gerente pode ter código de 4 números. O código abre só o tablet da cafeteria (e nele só os toques da
  produção); o sistema inteiro continua pedindo senha e segundo fator.
- **H5.** No tablet da cafeteria, quem está ativo é quem toca (como na cozinha); o atendente que entrou e foi atender
  continua na tela até sair ou o turno acabar.

## Alternativas descartadas
- Tirar a exigência de área só para o `custos.ver`: daria leitura de todas as áreas a quem cuida de uma só (regra
  escondida). Uma ação própria deixa escrito quem lê tudo.
- Dar `producao.operar` ao atendente e aos gerentes: eles tocariam também a chapa, a Geral e o Elevador.
- Tela da cafeteria pelo celular de cada um (sessão pessoal): exigiria uma tela nova; o tablet com código já existe.

## Consequências
- A regra do "sócio gerente tem o mesmo que o sócio investidor" (0041) ganha uma exceção: a tela da cafeteria.
- Atendentes e gerentes com código aparecem na tela da estação da cafeteria; a lista fica maior.

## Critério de aceite e evidência
- `apps/gestao/testes/respostas-1512-api.teste.ts`: pela API, cargo a cargo, quem abre os relatórios de custo (e com
  valor), o financeiro recusado em tudo que grava no estoque, quem entra e toca no tablet da cafeteria, ninguém de fora da
  cozinha entra na chapa nem na tela mista, recusa registrada quando a tela muda e o código pessoal por cargo.
- `packages/dominio/testes/matriz.teste.ts` e `apps/gestao/testes/matriz-api.teste.ts` com a matriz nova.
- Testes de tela: `conferencia-final.spec.ts` (Custos no menu do financeiro) e `producao-telas.spec.ts` (atendente opera a
  cafeteria no tablet).
