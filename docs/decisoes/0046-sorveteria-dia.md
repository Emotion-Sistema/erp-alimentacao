# 0046: o dia da sorveteria 60 Sabores no financeiro e no painel (E21 parte 3)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e21-sorveteria-dia`; as hipóteses H1 a H9 esperam o "ok" do responsável)
- Assunto da sessão: E21 parte 3, lançamento do dia da sorveteria (RC-11 caminho 5; RC-15, sorveteria como linha própria)

## Contexto
Fatos:
- RC-11: a sorveteria é franquia com sistema próprio (Mollsales); este sistema não vende sorvete e **nunca escreve** no
  sistema da franquia. Queremos extrair as vendas do dia (valor total, quantidade/peso, atendimentos) e as vendas por forma
  de pagamento. A integração (API, exportação, e-mail, XML) **não está confirmada**. O RC-11 manda começar pelo caminho 5
  (lançamento manual do fechamento diário, três ou quatro números) **atrás de uma interface única**, para trocar o caminho
  sem mexer no painel. Critério de aceite: o painel do gestor mostra o resultado diário da sorveteria com origem e data
  identificadas; a troca do caminho de coleta não altera o painel; nenhuma escrita no sistema da franquia.
- RC-15: a sorveteria aparece como **linha própria** no resultado.
- Decisão 0044, item 8: o financeiro já aceita a origem `sorveteria_dia` e o canal `sorveteria`; `lancarOrigemNa` lança
  qualquer origem com versão, compensação e chave única (uso interno, sem permissão; nenhuma rota pode chamar).
- Decisão 0041 e a decisão do responsável de 08/12/2026 (0044): os sócios e o administrador veem tudo; o financeiro vê o
  faturamento; o gerente que não é sócio, o supervisor e o caixa não veem nada do financeiro.
- Decisão 0045: os potes de sorvete (o estoque da sorveteria) já existem, separados do estoque de ingredientes.

Hipóteses (numeradas; reversíveis, para o responsável confirmar):
- **H1. Um fechamento por dia da loja** (no fuso dela). A correção é uma **versão nova com motivo**; a anterior fica
  guardada. O mesmo fechamento lançado de novo não muda nada.
- **H2. Formas de pagamento:** dinheiro, Pix, débito, crédito, vale-refeição e vale-alimentação (as do caixa da casa, sem
  a conta do funcionário). **A soma das formas tem de dar o total** (confere a digitação na tela e no banco). Se o
  fechamento da franquia mostrar outra forma (ex.: "outros", aplicativo de entrega), ela entra como forma nova.
- **H3. Lança ou corrige de hoje até 31 dias atrás.** Dia futuro é recusado; mais antigo, fale com os sócios (um ajuste).
- **H4. Quem lança:** supervisor, gerente, sócios e administrador (ação nova `sorveteria.lancar`). O financeiro vê, mas não
  lança (o papel do fechamento fica na loja).
- **H5. Lançar não é ver o financeiro.** Depois de gravado, o valor só aparece para quem tem `faturamento.ver` (sócios,
  administrador e financeiro). O supervisor e o gerente (não sócio) veem quem lançou, quando e a origem, mas não os
  números; para corrigir, digitam de novo todos os números do fechamento. A auditoria guarda quem, o dia, a versão e o
  motivo, **sem valores** (o gerente lê a auditoria). **Revisão de 09/12/2026:** a resposta do lançamento também não
  pode servir para adivinhar o valor (ver Decisão, item 3); o motivo pode ter um número escrito, então o motivo das
  versões de outras pessoas não aparece para quem não vê o faturamento (na tela e na auditoria), e a tela pede "não
  escreva valores no motivo".
- **H6. Atendimentos e peso** ficam no fechamento da sorveteria (número da operação), não no financeiro: as linhas do
  financeiro levam só o dinheiro por forma (quantidade 0: a franquia não diz quantos pagamentos houve em cada forma).
  Corrigir só os atendimentos ou o peso grava a versão sem lançamento novo no financeiro.
- **H7. A tela abre em ontem se ontem ainda falta; senão, em hoje.** "Falta lançar" conta os dias desde o primeiro
  lançamento da loja até ontem (antes disso não havia o costume), **só dentro da janela que ainda dá para lançar**
  (os últimos 31 dias): dia mais antigo não aparece, porque não teria como lançar.
- **H8. Na tela Hoje, o bloco da sorveteria é só de quem vê o faturamento** (sócios e administrador; o financeiro não usa a
  tela Hoje), em qualquer período, inclusive "Hoje", diferente das vendas do dia da casa, que o gerente vê: o número da
  franquia é financeiro (decisão de 08/12/2026). O gerente lança, mas não vê o resultado.
- **H9. Sem aviso automático de "falta lançar"** por enquanto: a lista aparece na tela de lançamento, no Hoje e no
  Faturamento.

## Decisão
1. **Interface única de coleta** (`FonteDaSorveteria`, `packages/dominio/src/sorveteria.ts`): cada caminho do RC-11 só
   implementa `coletar(entrada)` e devolve o fechamento no formato comum (`FechamentoColetado`: dia, total, atendimentos,
   valor por forma, peso opcional e a referência na fonte). Daí em diante tudo é igual para todas as fontes, em
   `registrarFechamentoDaSorveteria`: permissão, validação (a soma das formas), versão, financeiro e auditoria. A primeira
   fonte é `FONTE_MANUAL` (a tela). O banco já aceita as fontes `manual`, `exportacao`, `api`, `email` e `xml`.
   **Nenhuma fonte escreve no sistema da franquia** (só lê).
2. **Fechamento versionado (migração 0063, tabela `sorveteria_fechamento`, só inserção):** loja, dia, versão, fonte,
   referência, total, atendimentos, valor por forma (centavos), peso (gramas, opcional), assinatura dos números, motivo,
   quem e quando, e o lançamento do financeiro que a versão gerou. O banco garante: uma linha por (loja, dia, versão);
   versões em ordem; total = soma das formas; a versão 1 sem motivo e as outras com motivo; o lançamento manual com autor;
   o lançamento do financeiro tem de ser desta origem e deste dia; nada se muda nem se apaga (gatilhos).
3. **Idempotente e sem corrida:** o lançamento trava o dia (trava consultiva) e compara a **assinatura dos números** com a
   última versão: igual, devolve "nada mudou" (toque duplo, reenvio, a mesma tela aberta em dois aparelhos, outra fonte
   com os mesmos números). Diferente, exige que quem lança diga **a versão que estava vendo** (`versaoVista`): se outra
   pessoa lançou no meio, a segunda é recusada ("foi lançado agora há pouco por X; abra o dia de novo"), nada pela metade.
   **Sem vazar o valor (revisão de 09/12/2026):** "nada mudou" só sai para quem vê o faturamento, para quem gravou a
   última versão ou para quem diz que estava vendo a versão atual. Com a versão velha e os números certos de outra pessoa,
   quem não vê o valor recebe o mesmo conflito dos números errados (senão a diferença entre "nada mudou" e "conflito"
   revelaria o valor corrigido pelo sócio). Na correção em cima da versão atual de outra pessoa, o motivo é conferido
   antes de comparar os números (a mesma recusa para os certos e os errados). Cada conflito fica na auditoria (recusado,
   com as versões, sem valores). Consequência: duas pessoas que não veem o valor lançando os mesmos números ao mesmo tempo
   recebem um "lançado" e um "foi lançado agora há pouco por X".
4. **Financeiro, linha própria:** na mesma transação, `lancarOrigemNa` (0044) com origem `sorveteria_dia`, id
   `<loja>-<dia>`, uma linha de venda por forma com valor, canal `sorveteria`, competência = o dia. Primeira vez: o original;
   correção: a compensação **só pela diferença**, com o motivo. **Dia todo zerado** (sorveteria fechada ou sem venda) e
   nada lançado antes: nenhum lançamento vazio no financeiro (o dia fica registrado no fechamento da sorveteria e conta
   como lançado). Se o dia já tinha dinheiro, a correção para zero entra como compensação (linhas negativas). Assim o
   pacote contábil (E31) não recebe cabeçalho sem linha da sorveteria. (O fechamento do caixa continua gravando o
   cabeçalho mesmo sem movimento: é ele que tira o fechamento da lista "esperando" do Faturamento.) `faturamentoDoPeriodo` deixa a origem `sorveteria_dia` fora
   dos números da casa (totais, formas, canais, dias e fechamentos) e devolve a sorveteria à parte (`sorveteria`).
5. **Painel (leitura única, `sorveteria-leitura.ts`, `resultadoDaSorveteria`, `faturamento.ver`):** o dinheiro vem do
   financeiro; atendimentos, peso e a origem vêm da última versão. A origem é escrita "origem: sistema da franquia
   (lançado à mão por Ana em 08/12)" (ou "importado do relatório", "lido pela integração"...). O painel **não sabe** de
   que fonte veio cada número além desse texto: trocar a fonte não mexe no painel.
   - **Hoje**: bloco "Sorveteria 60 Sabores" (vendido no período, atendimentos, tíquete médio, a origem e a data, os dias
     que faltam; sem lançamento no período, o último dia lançado) e o link "Lançar".
   - **Faturamento**: bloco "Sorveteria 60 Sabores (linha própria)", fora do faturamento e do recebido nos caixas da casa:
     vendido, atendimentos, tíquete, peso, por forma e por dia com a origem; o dia abre na gaveta as versões (quem,
     quando, de onde, motivo e o valor de cada uma). Os dias sem lançamento aparecem em aviso com o link para lançar.
6. **Tela de lançamento** `/estoque/sorvete/dia` "Fechamento da sorveteria" (aplicativo Estoque, logo depois de Potes de
   sorvete; menu agrupado › Vendas e caixa; inventário da 0042, nº 56), no modelo Configurações: o dia (os últimos 8 com
   o selo Lançado, Falta ou Ainda não, e "Outro dia"), a situação (quem lançou, quando, a origem, as correções e, para quem
   vê o faturamento, os valores), os números (campos em reais; centavos só no servidor) com a soma das formas conferida na
   hora, o motivo na correção e a **revisão antes de gravar** (com o "era" para quem vê os valores). Estados carregando,
   erro com "Tentar de novo", dia vazio e conflito ("Abrir o dia de novo"). Celular com alvos de 48 px.
7. **Permissões** (matriz, ação nova `sorveteria.lancar`): lançar e abrir a tela = supervisor, gerente, sócios e
   administrador; ver o valor = `faturamento.ver`. Caixa, atendente, cozinheira, auxiliar, motoboy, financeiro e contador
   não lançam (recusa no servidor e na auditoria). Rotas: `GET /api/sorveteria/dia?dia=` e `POST /api/sorveteria/dia`
   (na matriz da API). As funções que lançam no financeiro continuam sem rota (`financeiro-rotas.teste.ts`).

### Como trocar a fonte (exportação, API, e-mail, XML) sem mexer no painel
1. Escrever a fonte nova: um objeto `FonteDaSorveteria` com `tipo` (ex.: `exportacao`) e `coletar(entrada)` que lê o
   arquivo, a resposta da API ou o XML e devolve o `FechamentoColetado` (valores em centavos e gramas, `referencia` com o
   nome do arquivo ou o número do relatório). O teste `sorveteria-dia.teste.ts` tem uma fonte de arquivo de exemplo.
2. Chamar `registrarFechamentoDaSorveteria(db, ator, fonte, entrada, { versaoVista })`: a mesma validação, versão,
   financeiro e auditoria. Com os mesmos números de um dia já lançado à mão, nada muda.
3. Fonte automática, sem pessoa (worker lendo a API): o banco já aceita `por` nulo fora do lançamento manual; falta só o
   caminho interno do worker (sem rota, como o `lancarFechamentosConferidos`), numa decisão própria quando a franqueadora
   responder. O painel, o Hoje e o Faturamento não mudam.
4. Se a fonte nova trouxer o que a manual não tem (vendas por hora, consumo de insumos), entra em tabela própria; o
   resultado do dia continua o mesmo.

## Fica para depois
- A fonte de verdade (API, exportação, e-mail ou XML), quando a franqueadora responder (RC-11, "Situação da integração").
- Aviso automático quando o fechamento de ontem não foi lançado (H9).
- Comparar os potes consumidos (0045) com as vendas lidas da franquia (perda fora do normal).
- O resultado do mês por frente (RC-15) usa esta linha da sorveteria.
- Formas novas, se o fechamento da franquia tiver (H2).

## Alternativas descartadas
- **Somar a sorveteria nos números da casa (canal sorveteria no Faturamento):** misturaria a venda da franquia com o caixa
  da casa; o RC-11 e o RC-15 pedem linha própria. O canal fica nas linhas do financeiro, mas o Faturamento separa.
- **Apagar ou mudar o lançamento ao corrigir:** fere o RC-17; a correção é versão nova e, no financeiro, compensação.
- **Só a chave única para a corrida:** duas pessoas lançando números diferentes ao mesmo tempo gravariam a segunda como
  "correção" sem ela ter visto a primeira; a `versaoVista` recusa e pede para conferir.
- **Mostrar os valores lançados a quem lança:** o gerente que não é sócio e o supervisor não veem o financeiro (08/12);
  eles têm o papel da franquia na mão, e a correção é digitar de novo.
- **Atendimentos no financeiro (como quantidade das linhas):** a quantidade das linhas é o número de pagamentos; a franquia
  não dá esse número por forma. Atendimentos ficam no fechamento da sorveteria.

## Consequências
- Mais uma tabela só de inserção; a reversão da 0063 guarda tudo em tabela de arquivo (os lançamentos do financeiro ficam
  na 0062). Reaplicada, o mesmo dia com os mesmos números não gera diferença no financeiro.
- O financeiro passa a ter a segunda origem de verdade; o Faturamento e o Hoje ganham um bloco.
- A matriz ganha a ação `sorveteria.lancar` (tabela da 0011 e "Pode / Não pode" dos cargos).

## Critério de aceite e evidência
- `packages/dominio/testes/sorveteria-dia.teste.ts` (PostgreSQL real): o primeiro lançamento grava a versão 1 e o original
  no financeiro (uma linha por forma, canal sorveteria); relançar 10 vezes, com a tela velha, não cria versão nem
  lançamento; outros números com a versão velha recusados; a correção pede motivo, grava a versão 2 e, no financeiro, só a
  diferença (a soma de todas as versões = o corrigido) e nada se apaga; corrigir só atendimentos/peso não lança no
  financeiro; o banco recusa mudar, apagar, truncar, pular versão, soma errada e correção sem motivo; dois lançamentos do
  mesmo dia ao mesmo tempo em conexões separadas (mesmos números, 3 rodadas: uma versão e um lançamento; números
  diferentes, 3 rodadas: um vale e o outro recusado, nada pela metade) e duas correções ao mesmo tempo; a casa não muda
  com a sorveteria (Faturamento igual antes e depois) e a sorveteria vem à parte com a origem, o dinheiro igual ao do
  financeiro e à última versão; trocar a fonte (uma segunda fonte de teste, de arquivo) dá o mesmo resultado no painel e o
  mesmo fechamento por outra fonte não muda nada; a tela de lançamento sem valores para supervisor e gerente; o Hoje com a
  sorveteria para sócios e administrador e nulo para gerente e supervisor; dia futuro, mais de 31 dias e soma errada
  recusados; quem lança e quem é recusado (com auditoria); quem vê o valor; a auditoria sem valores.
- `apps/gestao/testes/matriz-api.teste.ts`: as 2 rotas novas, cargo por cargo. `matriz.teste.ts`, `tabela-de-cargos`,
  `menu-da-gestao`, `aplicativos` e o inventário da 0042 atualizados.
- Revisão de 09/12/2026 (no mesmo arquivo): o supervisor manda os números da correção do sócio com a versão velha e
  recebe conflito, igual aos números errados (e a mesma recusa sem motivo na versão atual), com a recusa na auditoria; o
  sócio recebe "nada mudou"; o motivo das versões de outras pessoas some da tela e da auditoria para supervisor e gerente;
  dois que não veem o valor lançando os mesmos números ao mesmo tempo (3 rodadas): um vale e o outro recebe conflito; o
  dia zerado não cria lançamento vazio e a correção para um valor e de volta a zero entra pela diferença; a sequência
  1000+2000 → 1500+2000 → 1500+700 → 1000+2000 dá no financeiro só as diferenças (+500; −1300; −500 e +1300) e o total
  final de 3000; "falta lançar" só traz os últimos 31 dias, mesmo com um lançamento mais antigo; a virada da meia-noite
  com o relógio injetado no fuso de São Paulo (23:59 ainda é hoje; 00:00 vira, a janela anda um dia); o "hoje" dos testes
  é lido de novo antes de cada teste.
- Teste de tela `sorveteria-dia.spec.ts`: o supervisor lança com a soma conferida e a revisão, corrige com motivo e não vê
  o valor; o conflito com "Abrir o dia de novo"; o sócio gerente vê os valores, corrige com o "era", encontra a sorveteria
  no Faturamento (o dia abre as 3 versões) e no Hoje; o gerente lança sem ver o valor e sem o bloco no Hoje; caixa e
  cozinheira recusados na tela e na API; carregando, erro com "Tentar de novo" e dia vazio; celular com alvos de 48 px;
  390, 1280 e 1440 no claro e no escuro.
- Migração 0063 aplicada, revertida com dados (tabela de arquivo, só leitura) e aplicada de novo. Todas as restrições
  têm nome explícito: reaplicada, os 23 nomes são os mesmos (sem `_check1`).
