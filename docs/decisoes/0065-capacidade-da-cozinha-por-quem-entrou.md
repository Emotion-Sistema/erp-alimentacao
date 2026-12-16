# 0065: capacidade da cozinha por quem entrou nos tablets

- Data: 16/12/2026
- Status: proposta. Branch `fix/capacidade-cozinha-logados`, migração **0082** (só uma função; nenhuma tabela muda). As
  hipóteses H1 a H5 aguardam o "ok" do responsável.
- Assunto da sessão: ajustes das respostas do responsável de 15/12/2026 (RC-10 §7, E16; muda as decisões 0017 e 0037)

## Contexto
Pergunta da E16: "a capacidade de cada turno fica fixa (ex.: Hambúrgueres 2 no Turno 2) ou a casa informa quantos estão
na cozinha?". Resposta do responsável em 15/12/2026: **"Vai de acordo com quem está logado no momento"**.

Fatos do sistema:
- A previsão de tempo divide o trabalho de cada tipo de produção pela capacidade (itens ao mesmo tempo). Até aqui ela era
  fixa: a do turno em andamento (ajustada pelos gerentes em Configurações, Cozinha e previsão) ou a do tipo (0017, 0037).
- A cozinha entra no tablet (estação) com o código de 4 números; cada entrada é uma presença com início, fim do turno
  (`expira_em`) e saída, ligada à estação e ao cargo (0011). Cada tablet mostra uma tela: Tudo (ainda não escolhida), Geral
  da cozinha, Por tipo (os tipos marcados) ou Elevador (0035). Uma pessoa está em um tablet de cada vez.

## Decisão
1. **Capacidade de agora de cada tipo = quantas pessoas estão nos tablets que mostram o tipo, no mínimo 1.** A pessoa é
   ligada ao tipo **pela tela do tablet em que entrou** (o dado que já existe): "Por tipo" conta para os tipos marcados;
   "Geral da cozinha", para todos os tipos da cozinha; "Tudo", para todos; "Elevador", para nenhum.
2. **Reserva:** quando ninguém está nos tablets de nenhum tipo da área (cozinha ou cafeteria), não dá para saber quem
   trabalha ali: vale a capacidade fixa de antes (a do turno em andamento ou a do tipo). Os números de "Capacidade em cada
   turno" continuam editáveis e passam a ser essa reserva.
3. **Quem conta:** presença aberta e não vencida (o fim do turno vale mesmo antes de o sistema fechar a presença), em
   tablet não desligado, de pessoa ativa que ainda tem o cargo com que entrou: as mesmas condições para tocar na tela.
4. **Uma leitura só do banco** calcula tudo: quem troca de tablet ou entra durante o cálculo conta uma vez (antes ou
   depois), nunca em dois lugares.
5. **Na tela** (Configurações, Cozinha e previsão, "Capacidade em cada turno"): "Agora: 2 na cozinha (calculado por quem
   entrou)" e a coluna "Agora" com o número de cada tipo (pessoas no tablet ou "reserva"). Sem ninguém: "Agora: ninguém
   entrou nos tablets da cozinha (vale a capacidade do turno, a reserva)". O gargalo da tela Geral e os avisos de fila
   longa já usam o número novo.
6. **Migração 0082, só uma função.** Tudo vem das presenças e das telas dos tablets, que já são gravadas. A loja online
   também faz a previsão (o carrinho), mas com o papel restrito `erp_loja` (decisão 0059), que não lê as presenças, as
   estações nem a equipe. Por isso a contagem ficou numa função estreita, `capacidade_por_quem_entrou(unidade)` (SECURITY
   DEFINER, search_path fixo), que devolve **só números** (tipo, área e quantas pessoas; nenhum id, nome ou horário). A
   gestão, o worker e a loja usam a mesma função: a previsão é a mesma para todos. Sem ela, a loja recebia "permissão
   negada" (a primeira versão, sem migração, quebrou 36 testes da loja na suíte inteira).

## Hipóteses (para o "ok")
- **H1.** "Logado" = entrou no tablet com o código (a sessão da cozinha). Quem só entrou no celular ou no computador não
  conta.
- **H2.** Uma pessoa vale 1 item ao mesmo tempo. Quem está num tablet com vários tipos (ex.: Geral) conta 1 em cada um.
- **H3.** A reserva é por área: com gente nos tablets da cozinha, um tipo da cozinha sem ninguém no tablet dele fica com 1
  (alguém da cozinha vai fazer); a cafeteria sem ninguém nos tablets dela continua com a reserva.
- **H4.** Quem está só no Elevador não prepara: não conta para nenhum tipo.
- **H5.** O atendente e os gerentes que entrarem no tablet da cafeteria (decisão 0064, outra branch) contam na cafeteria
  como qualquer pessoa da tela.

## Alternativas descartadas
- Ligar a pessoa ao tipo pelo cargo: cozinheira e auxiliar não dizem se estão na chapa ou nos pratos.
- Escolher o tipo ao entrar: pede uma tela nova e mais um toque no começo do turno; a tela do tablet já diz isso.
- Contar as sessões do sistema (celular/computador): não dizem em que tipo a pessoa trabalha.

## Consequências
- Previsão mais realista quando a cozinha usa os tablets; quem esquece de entrar no tablet deixa a previsão mais longa
  (conta 1 a menos), e a tela mostra isso em "Agora".
- Quem sai sem tocar "Sair" continua contando até o fim do turno (ou até estender).

## Critério de aceite e evidência
`packages/dominio/testes/capacidade-quem-entrou.teste.ts` (PostgreSQL real, loja própria): a previsão muda quando alguém
entra ou sai (720 s com a reserva 3, 1920 s com 1 pessoa, 1320 s com 2); presença vencida, tablet desligado, cargo tirado
e pessoa desligada não contam; reserva sem ninguém (e o ajuste do turno continua valendo como reserva); mínimo 1; outra
loja não conta; a loja (papel restrito) não lê as presenças, recebe só números e chega à mesma capacidade; corrida de
entradas e trocas de tablet com leituras ao mesmo tempo (ninguém em dois lugares). `loja-papel.teste.ts`: a função nova
na lista estreita da loja. Migração aplicada, revertida e aplicada de novo num banco de teste.
`estimativa.teste.ts` ajustado (começa sem ninguém nos tablets; a cozinheira entra na Geral só nos testes de prioridade) e
`estimativa.spec.ts` (tela) com a linha "Agora".
