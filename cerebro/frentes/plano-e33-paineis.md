# Plano da E33: painéis

- Data: 29/12/2026. Situação: **proposta; nada é construído antes do "ok" do responsável.**
- 29/12/2026: o responsável respondeu as perguntas 2 e 4 (seção "Respostas do responsável (29/12)", antes da seção 4).
- Pedido: `docs/03-roteiro-de-fases.md` (E33: "desempenho, prometido x realizado, venda perdida"; pronto quando "os números
  abrem a origem"). Requisito: RC-16, "Indicadores acompanhados".
- Sugestões que caem aqui (`cerebro/ideias-do-cliente.md`, sugestões do Claude): **relatório do salão** (tempo por mesa,
  giro por horário, mesas mais usadas; **aprovada em 25/11/2026**), **painel de desempenho da cozinha** (tempo por
  produto, estação e turno), **relatório prometido x realizado** e **relatório de venda perdida por item esgotado**. Da
  agenda: **D6** (sobra de produção x produzido no dia, depois de semanas de vendas reais).

## O que já existe e será reaproveitado
- **Tela Hoje** (`painel-hoje.ts`, decisão 0042 parte 2): vendas do dia, gráfico e comparação com o período anterior.
- **Relatório de vendas** (`relatorio-vendas.ts`, `/relatorios/vendas`): vendas, pedidos, tíquete médio, por hora ou por
  dia, mais vendidos e por canal, já com as regras de quem vê o quê (o financeiro vê o dinheiro sem os pedidos; o lucro
  bruto pede `custos.ver` e `faturamento.ver`).
- **Prometido x realizado da cozinha** (`RelatorioDosTempos` em `estimativa.ts`, tela `TemposDaProducao.tsx`): rodadas no
  prazo e atrasadas, atraso médio, as piores e as sugestões de tempo por produto (E16, decisão 0037).
- **Histórico de pedidos e linha do tempo** (RC-17, `pedidos-historico.ts`): é para onde os números "abrem".
- **"Acabou" manual com início e fim** (`produto_acabou` e `produto_acabou_fim`, migração 0036); cancelamentos e
  alterações com motivo (`pedidos-cancelar.ts`, `pedidos-alteracoes.ts`); entregas com saída e entrega (E29).

## 1. O que a E33 entrega (em palavras simples)
1. Uma área **"Painéis"** com os indicadores do RC-16, cada número com o período, a fonte e a data.
2. **Todo número abre a origem:** tocar no número mostra a lista dos pedidos, entregas, perdas ou movimentos que o formam.
3. **Vendas:** tíquete médio, vendas por hora e por dia da semana, por canal e **por atendente**; cancelamentos e
   descontos por motivo e por pessoa.
4. **Cardápio:** os mais vendidos cruzados com os mais rentáveis (popularidade x margem), para decidir o que fica,
   o que sobe de preço e o que sai.
5. **Tempos:** prometido x realizado da cozinha **e da entrega**; tempo médio de preparo por produto, estação e turno.
6. **Venda perdida:** quanto tempo cada produto ficou esgotado e uma **estimativa** do que se deixou de vender (em
   unidades e em R$).
7. **Estoque:** giro e dias de estoque por item e área; sobra de produção x produzido (D6).
8. **Salão:** tempo médio por mesa, giro por horário e mesas mais usadas.

**Fica de fora da E33:**
- O funil do totem (é a T8 do bloco J) e o relatório do Clube com carrinhos abandonados (ideia nº 24, do Clube).
- Metas de venda e comissão por atendente (ninguém pediu; não decidir sozinho).
- Previsão de vendas (o que vai vender amanhã): só se o responsável pedir.
- Painel na TV do salão (a TV é da E34 e não mostra número interno).

## 2. Os PRs, na ordem
| # | PR (branch) | O que faz | Revisor? |
|---|---|---|---|
| 1 | `feat/e33-paineis-base` | Decisão nova; a área "Painéis" no menu Relatórios (visual Balcão, skill `tela-da-gestao`); o padrão "o número abre a origem" (cada número leva a uma lista filtrada, com a mesma permissão do número); quem vê cada painel (H1) | **Sim** (permissão) |
| 2 | `feat/e33-vendas` | Tíquete médio, vendas por hora x dia da semana, por canal e por atendente; cancelamentos e descontos por motivo e pessoa; tudo abrindo os pedidos | **Sim** (permissão, dado de pessoas) |
| 3 | `feat/e33-tempos` | Prometido x realizado da cozinha (reaproveita o da E16) e da entrega (E29); tempo de preparo por produto, estação e turno | Não |
| 4 | `feat/e33-venda-perdida` | Migração: registro dos períodos em que cada produto ficou sem venda (H3); estimativa de venda perdida (H4); itens esgotados por dia | **Sim** (migração; worker) |
| 5 | `feat/e33-cardapio` | Mais vendidos x mais rentáveis (popularidade x margem), com a margem da E32 | **Sim** (margem só para quem vê o negócio) |
| 6 | `feat/e33-estoque` | Giro e dias de estoque por item e área; sobra de produção x produzido (D6), só com dados reais | Não, salvo ação nova |
| 7 | `feat/e33-salao` | Tempo médio por mesa, giro por horário, mesas mais usadas | Não |

Cada número tem teste que confere a soma contra a lista que ele abre (o número e a origem não podem discordar).

### 🤖 Plano de modelos (para o "ok")
- PR 1, PR 2, PR 4 e PR 5 (permissões, dados de pessoas, migração): **Opus 5.6** na regra, com o `revisor`.
- PR 3, PR 6 e PR 7 (leitura e telas): **Opus 5.5**.

## 3. Hipóteses (cada uma com a recomendação)
- **H1 Quem vê o quê:**
  - Sócios, administrador e programador: tudo.
  - Financeiro: vendas em R$, cardápio com margem, estoque com valor; sem a lista de pedidos por atendente (como hoje
    no relatório de vendas, ele vê o dinheiro sem os pedidos).
  - Gerente (não sócio): vendas, tempos, venda perdida, estoque e salão; **sem margem nem lucro** (RC-12).
  - Supervisor: tempos, esgotados e salão **em quantidade, sem R$** (decisão 0042: o supervisor não vê valores de venda).
  - Caixa, atendente e cozinha: nada dos painéis.
  **Recomendo:** assim, com as ações que já existem e uma nova só se faltar (decidido no PR 1 com a skill
  `matriz-de-permissoes`).
- **H2 Desempenho por atendente** (confirmado pelo responsável em 29/12: "Sim!") fica só para a gerência e os sócios; o atendente não vê ranking dos colegas. Mostra
  pedidos, vendas, tíquete, alterações e cancelamentos, nunca nota ou "nota de comportamento". **Recomendo:** assim.
- **H3 Registro do "sem venda":** um trabalho do worker anota, a cada **5 minutos**, quais produtos estão sem venda em cada
  canal (pelo cálculo de disponibilidade que já existe, RC-09) e guarda só **início e fim** de cada período (não uma
  linha a cada 5 minutos). Fica **fora** da transação do pedido: não mexe no RC-01 nem na baixa. O "acabou" manual já tem
  início e fim e entra junto. **Recomendo:** assim (erro máximo de 5 minutos em cada ponta).
- **H4 Estimativa de venda perdida:** média do que o produto vendeu nas **4 últimas semanas, no mesmo dia da semana e na
  mesma hora**, vezes o tempo que ficou sem venda, pelo preço do cardápio. Sempre com a palavra **"estimativa"** e a conta
  à mostra; produto com menos de 4 semanas de venda fica "sem base". **Recomendo:** assim.
- **H5 Prometido x realizado da entrega:** o prometido é a previsão que o sistema já grava e mostra ao cliente (E16 e
  E28; a conferir no PR qual delas fica gravada para o delivery); o realizado, o "entregue" do motoboy (E29). **Recomendo:** assim; mostrar também quanto do atraso foi na cozinha e
  quanto na rua.
- **H6 Popularidade x margem** em quatro quadros simples: "vende muito e dá margem" (manter), "vende muito e dá pouca
  margem" (rever preço ou ficha), "vende pouco e dá margem" (divulgar), "vende pouco e dá pouca margem" (pensar em tirar).
  Linha de corte: a média do período. Só sugestão, nunca muda o cardápio. **Recomendo:** assim.
- **H7 Giro e dias de estoque:** giro = consumo do período ÷ estoque médio; dias de estoque = estoque de hoje ÷ consumo
  médio por dia. Valores em R$ só com `custos.ver`. **Recomendo:** assim.
- **H8 Período:** os mesmos botões do relatório de vendas (hoje, ontem, 7 dias, mês, personalizado até 366 dias), no fuso
  da loja, sempre comparando com o período anterior. **Recomendo:** assim.
- **H9 Sem dado pessoal de cliente** nos painéis: nem nome, nem telefone; ao abrir a origem vale a mesma regra da tela de
  histórico de pedidos de quem está olhando.

## Respostas do responsável (29/12)
- **Desempenho de cada atendente:** "Sim!". Entra (PR 2, H2).
- **Os 3 primeiros números:** ele perguntou "Quais as opções?". Lista de opções que o coordenador vai mandar a ele, para
  escolher 3:
  1. Vendas de hoje x mesmo dia da semana passada.
  2. Ticket médio.
  3. Vendas por hora.
  4. Itens mais vendidos.
  5. Margem por item.
  6. Tempo de preparo real x prometido.
  7. Cancelamentos e descontos.
  8. Venda perdida por item esgotado.
  9. Desempenho por atendente.
  10. Giro do estoque.
  A escolha dele continua aberta.

## 4. Perguntas para o responsável
(2 respondida e 4 com as opções enviadas em 29/12; ver acima)
1. Confirma quem vê cada painel (H1)? O gerente (não sócio) vê o desempenho por atendente (H2)?
2. Ver o desempenho por atendente é desejado, ou prefere só o total da casa?
3. Venda perdida: a estimativa pela média das 4 últimas semanas (H4) faz sentido para a casa?
4. Quais 3 números o senhor quer ver primeiro ao abrir os Painéis?
5. O D6 (sobra de produção x produzido) só funciona se a cozinha registrar a sobra como perda "Sobra descartada": a casa
   já faz isso?

## 5. Dependências
- **E32 (Calculadoras):** o PR 5 (popularidade x margem) usa a margem e o custo do prato da E32. Os outros PRs não
  dependem dela; a ordem do roteiro (E32 antes da E33) resolve.
- **E30 (Financeiro completo, planejada em paralelo):** não é necessária para os painéis de operação. Se a E30 gravar as
  taxas por forma de pagamento, a margem do PR 5 fica líquida das taxas.
- **E31 (Pacote contábil):** nenhuma.
- **E29 (Entregas) e E28 (acompanhamento):** dão o prometido e o realizado da entrega (H5).
- **E16 (Estimativa):** o prometido da cozinha já existe e é reaproveitado.
- **E34 (TVs):** nenhuma; os painéis nunca vão para a TV.
- **Dados reais:** D6, venda perdida e as sugestões de tempo só dão número útil depois de semanas de loja em operação.
