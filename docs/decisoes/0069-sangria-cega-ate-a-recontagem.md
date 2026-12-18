# 0069: sangria cega até a recontagem do envelope

- Data: 18/12/2026
- Status: proposta. Branch `fix/sangria-cega` (migração 0085). Responde à decisão 0039, item 16, e às pendências da parte 7
  da decisão 0042 ("valor do envelope deduzível pelos totais" e "Sangria de R$ X" na auditoria e nas Autorizações).
- Assunto da sessão: E18, fechamento do caixa (o que o gerente vê antes de recontar o envelope)

## Contexto
Pergunta ao responsável: "o gerente pode ver o valor das sangrias antes de recontar o envelope?". Resposta (17/12/2026):
**ESCONDER**.

Fatos confirmados no código (antes desta decisão):
- A recontagem já era cega na tela do Cofre, e o relatório do fechamento já escondia o número e o valor de cada sangria
  com o envelope no cofre (decisão 0042, parte 7).
- Mas quem reconta (gerente, sócio gerente, sócio investidor, administrador: quem tem `caixa.conferir`) ainda via o valor:
  - na lista de Autorizações e no "Precisa de você" ("Sangria de R$ 20,00"), e no texto do alerta do pedido;
  - na auditoria (o valor de cada sangria, o do pedido, o da resposta e o da senha de quem autoriza);
  - nos totais do fechamento: contado menos o troco é o envelope do fechamento; o esperado desconta as sangrias; a
    diferença junta os dois. A diferença também saía no alerta, no "Precisa de você", no resumo do dia e no financeiro
    (o fechamento conferido pelo sistema entra no faturamento com a diferença), e o "conferido pelo sistema" já dizia que
    a diferença estava dentro da tolerância;
  - no esperado da contagem surpresa (ele já desconta as sangrias feitas até ali).
- O valor fica gravado em `caixa_movimento` e `caixa_envelope`. Nada se apaga (RC-17): a mudança é no que se mostra.

## Decisão
**Regra:** ninguém que possa recontar um envelope vê o valor declarado dele antes da recontagem, por nenhuma tela ou API da
gestão. Depois da recontagem, o valor volta a aparecer como antes. "Pode recontar" = tem `caixa.conferir` em **qualquer**
cargo vigente na loja (não só o cargo ativo: trocar de cargo não abre o valor).

Continuam vendo:
- o operador, no momento em que lança (ele digita o valor), e no acompanhamento do próprio pedido de autorização;
- quem aprova, na hora de aprovar (e essa pessoa não reconta aquele envelope);
- quem não reconta (o supervisor; o financeiro vê o resto do relatório, mas também não vê os totais da gaveta, item 3).

### 1. Autorizações, "Precisa de você" e alertas
1. Para quem pode recontar, o pedido de sangria vem como **"Sangria"**, sem o valor (`valorEscondido`), na lista de
   Autorizações e no "Precisa de você".
2. Enquanto o pedido espera, quem aprova (supervisor, gerente ou sócio gerente da loja, nunca quem pediu) toca em **"Ver o
   valor"** (`POST /api/caixa/autorizacoes/ver-valor`, ação `caixa.autorizar`). Fica gravado quem viu (tabela
   `caixa_autorizacao_visto`, só inserção, e a auditoria). A tela avisa: quem vê o valor para aprovar não reconta aquele
   envelope. Só então aparecem Recusar e Aprovar.
3. O sócio investidor e o administrador veem a lista mas não aprovam: não veem o valor. Pedido já respondido ou vencido:
   o valor só volta com a recontagem.
4. Quem responde (aprova ou recusa) uma sangria também fica gravado como quem viu. O supervisor, que não reconta, recebe o
   valor direto; fica gravado também (se um dia ganhar um cargo que reconta, não reconta aquela sangria).
5. O alerta do pedido de sangria sai sem o valor ("pede autorização de uma sangria"). Alertas antigos, que tinham o valor
   no texto, saem sem ele (para todos).

### 2. Quem não reconta o envelope de uma sangria (código e banco)
Além de quem fechou o caixa, fez ou autorizou a sangria (decisão 0039), agora também não reconta:
- quem viu o valor do pedido usado nessa sangria (em "Ver o valor" ou ao responder), ou de um pedido **não usado**
  (recusado ou vencido) do mesmo caixa, feito antes dela, **com o mesmo valor** (o caixa pediu de novo e outra pessoa
  aprovou). Um pedido usado em **outra** sangria não bloqueia;
- quem fez uma **contagem surpresa** naquele caixa depois da sangria (viu o esperado, que já a descontava). As sangrias
  feitas depois da contagem ele reconta.

A regra é uma só, no banco (`caixa_conhece_a_sangria`), usada pelo código e pelo gatilho da recontagem. A recusa fica na
auditoria (`motivo: conhece_o_valor`). A tela da contagem surpresa avisa disso antes de contar.

### 3. Totais da gaveta: esconder até recontar, e a conferência espera
Escolha: **esconder até recontar**, para todos, e a conferência do fechamento (do sistema ou do gerente) **espera a
recontagem de todos os envelopes do caixa** (das sangrias e o do fechamento). Assim a conferência não quebra: ela continua
igual, só acontece depois.
- Enquanto algum envelope do caixa espera, o servidor não manda **esperado, contado (e as cédulas), diferença** nem os
  números das **contagens surpresa** daquele caixa, na lista e no relatório (vêm `null`). A situação é **"Recontar o
  envelope antes"** (`esperando_recontagem`), e o fechamento aparece na aba "Para conferir". Fundo, troco, recebido por
  forma, suprimentos, estornos e quitações continuam (sozinhos não dão o valor de nenhum envelope).
- A conferência pelo sistema (dentro da tolerância), o alerta de diferença (acima) e o evento do financeiro saem na
  **última recontagem**, uma vez só. Antes disso não sai nada: nem o "conferido", nem o alerta, nem o lançamento no
  faturamento (que só nasce do fechamento conferido).
- O gerente não confere antes: o código responde "Reconte antes, no Cofre, os envelopes deste caixa" e o banco recusa a
  conferência (gatilho `caixa_conferencia_outro`).
- Caixa sem envelope (passagem de caixa, ou nada para o cofre e nenhuma sangria): tudo como antes, na hora.
- **Resumo do dia:** a diferença somada fica escondida ("depois da recontagem dos envelopes") enquanto algum fechamento
  do dia espera; o mesmo no alerta das 23h40.
- **"Precisa de você":** o fechamento que espera a recontagem não aparece com a diferença; a linha "N envelopes para
  recontar" já leva ao Cofre.
- **Alerta "diferença repetida":** não conta fechamentos que esperam a recontagem.

### 4. Auditoria
A auditoria **continua gravando o valor** (nada muda no que se grava; RC-17). O que muda é a leitura: para quem pode
recontar, o registro continua na lista (quem fez, o quê, quando, o motivo, o número do envelope), mas os campos de valor
vêm `null` e o registro diz "Valor escondido até a recontagem dos envelopes deste caixa (decisão 0069)". Volta a aparecer:
- a sangria lançada: quando o envelope dela for recontado;
- o pedido de autorização e a resposta: como na lista de Autorizações (o envelope da sangria recontado; pedido não usado,
  quando o caixa fechar com todos os envelopes recontados);
- a senha de quem autoriza (certa ou errada), a recusa da autorização pelo celular, o fechamento (contado e troco) e a
  contagem surpresa (contado e esperado): quando o caixa fechar com todos os envelopes recontados;
- a tentativa de recontagem que não bateu: quando o envelope for recontado.

### Hipóteses para o responsável confirmar
- **H1.** Vale também para o **envelope do fechamento** (não só o das sangrias): o valor dele é o contado menos o troco,
  e a recontagem dele também é cega no Cofre.
- **H2.** A conferência pelo sistema e o lançamento no faturamento **esperam a recontagem**. Efeito no dia a dia: todo
  fechamento com dinheiro para o cofre fica "Recontar o envelope antes" até alguém recontar, e o faturamento só recebe o
  fechamento depois. Se o responsável preferir o faturamento na hora, a saída seria esconder a diferença também no
  financeiro até a recontagem (os números do mês mudariam conforme quem olha), por isso não foi a escolhida.
- **H3.** Os totais da gaveta ficam escondidos **para todos** até a recontagem, também para o financeiro (que não reconta).
  É mais simples, e ninguém precisa deles antes da conferência.
- **H4.** "Ver o valor" bloqueia a recontagem por quem viu. Pedido recusado ou vencido bloqueia só a sangria do mesmo
  caixa com **o mesmo valor**; valor diferente não bloqueia.
- **H5.** O supervisor, que não reconta, vê o valor direto na lista (precisa dele para aprovar), e fica gravado.
- **H6.** Quem fez a contagem surpresa não reconta as sangrias anteriores daquele caixa.
- **H7.** Nos alertas antigos do pedido de autorização, o valor some do texto para todos (inclusive quem aprova); o valor
  está na lista de Autorizações.

### Fica para depois (limites conhecidos)
- A **senha de quem está ao lado**: quem digita a senha na tela do caixa vê o valor que o operador digitou. Se a sangria
  entra, essa pessoa é quem autorizou (já não reconta). Se a sangria falha e outra pessoa autoriza depois, a primeira não
  fica registrada como quem viu (a tela do caixa não é da gestão).
- O alerta "sangria maior do que o esperado" continua (sem valor): diz só que a sangria passou do esperado.
- A situação "Recontar o envelope antes" é a mesma para todos e não diz nada da diferença.
- Fechamentos antigos (antes da migração 0085) já conferidos pelo sistema e com envelope ainda no cofre também aparecem
  como "Recontar o envelope antes" até a recontagem (só homologação).
- Quem acessa o banco direto (fora da gestão) vê tudo; o valor continua gravado.

## Alternativas descartadas
- **Deixar como está (regra de processo: recontar antes de abrir o relatório):** o responsável escolheu esconder.
- **A auditoria passar a gravar sem o valor:** os registros antigos continuariam com o valor (a leitura teria de esconder
  do mesmo jeito) e o histórico ficaria pior para depois da recontagem. Esconder na leitura atende aos dois.
- **Esconder só os números e deixar a conferência na hora:** o "conferido pelo sistema", o alerta de diferença e o
  lançamento no faturamento já diriam que a diferença ficou dentro da tolerância, e com fundo e recebido dava para
  estimar o envelope.
- **Esconder a diferença só no financeiro:** os números do mês mudariam conforme quem olha (H2).
- **Gravar como "viu" todo gerente que abrisse a lista de Autorizações com o valor:** bloquearia a recontagem de quem só
  passou pela tela. Com "Ver o valor", só quem decide olhar fica bloqueado.

## Consequências
- O gerente reconta primeiro e confere depois: a ordem que a decisão 0039 pedia como processo agora é do sistema.
- Mais gente pode ficar impedida de recontar um envelope; sempre sobra quem não viu (outro gerente, os sócios ou o
  administrador).
- O faturamento recebe o fechamento só depois da recontagem (H2).
- Migração 0085: tabela `caixa_autorizacao_visto`, regra `caixa_conhece_a_sangria` e as duas regras do banco
  (recontagem e conferência) com o que é novo. A volta devolve as regras de antes e guarda quem viu numa tabela de arquivo.
- Rota nova: `POST /api/caixa/autorizacoes/ver-valor` (ação `caixa.autorizar`, na matriz da API). Nenhuma ação nova,
  nenhum cargo mudou.

## Critério de aceite e evidência
- `packages/dominio/testes/sangria-cega.teste.ts` (PostgreSQL real), por papel:
  - antes da recontagem, sócio investidor, administrador, sócio gerente e um gerente que não viu não recebem o valor da
    sangria, o do envelope do fechamento nem os totais em nenhuma leitura (Autorizações, relatório, lista e "Para
    conferir", cofre, resumo do dia, caixa de avisos, central de alertas, Hoje e auditoria das três ações do caixa);
  - o operador vê o que digitou; o supervisor vê (e fica gravado); quem aprova vê em "Ver o valor"; o sócio investidor e o
    financeiro não conseguem "Ver o valor";
  - quem aprovou, quem viu o valor de um pedido recusado com o mesmo valor e quem fez a contagem surpresa depois da sangria
    não recontam (código e banco); pedido usado em outra sangria não bloqueia;
  - a conferência espera a recontagem: sem alerta nem evento antes; o alerta sai uma vez na última recontagem;
  - depois da recontagem, o valor volta em todas as leituras.
- `packages/dominio/testes/caixa-fechamento.teste.ts`: os testes de sempre, agora com a recontagem antes da conferência,
  mais o banco recusando a conferência antes da recontagem.
- `packages/banco/testes/migracao-0085.teste.ts`: ida, volta (regras de antes letra por letra, quem viu no arquivo) e ida.
- `apps/gestao/testes/matriz-api.teste.ts`: a rota nova na matriz (cada cargo sem `caixa.autorizar` recebe 403).
- Testes de tela do caixa, do Cofre, dos fechamentos e o treino do gerente, com a recontagem antes de conferir.
- Mutações (18/12/2026): 17 quebras feitas de propósito, uma por vez (totais na lista, valor nas Autorizações, auditoria,
  conferência pelo sistema sem esperar, recontagem sem conferir quem viu, no código e no banco, gerente conferindo antes,
  alerta com o valor, alerta antigo, resumo do dia, supervisor sem registro, contagem surpresa, quem reconta, cédulas
  contadas, números da surpresa, conferência no banco, pedido recusado de mesmo valor): todas fizeram algum teste falhar.
