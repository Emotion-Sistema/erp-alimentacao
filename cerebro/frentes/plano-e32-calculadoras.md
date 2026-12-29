# Plano da E32: calculadoras

- Data: 29/12/2026. Situação: **proposta; nada é construído antes do "ok" do responsável.**
- 29/12/2026: o responsável respondeu as perguntas 2 e 6 (seção "Respostas do responsável (29/12)", antes da seção 4). As
  hipóteses afetadas estão marcadas **"ajustada pela resposta"**.
- Pedido: `docs/03-roteiro-de-fases.md` (E32: "CMV real e teórico, custo, preço, mercadoria e demais"; pronto quando "cada
  uma conferida com exemplo à mão"). Requisito: RC-16 (as 16 calculadoras, quem vê, regras e critérios).
- Sugestões aprovadas que caem aqui (`cerebro/agenda-de-sugestoes.md`, ideia nº 15): **D4b** desperdício por fornecedor,
  **D5** meta mensal de desperdício com aviso, **D2** prato do dia ou promoção com o que está perto de vencer (usa o
  simulador de promoção). Pergunta do contador que já existe: **M1** (impostos para o preço de venda).

## O que já existe e será reaproveitado
- **Custo do prato:** as fichas técnicas versionadas já calculam o custo exato por porção, com preparos dentro de preparos
  e rendimento (`fichas.ts`, `fichas-comum.ts`, decisão 0025), e o custo da ficha ativa de cada produto
  (`fichasAtivasDosProdutos`).
- **Custo médio e valor do estoque** por área (`estoque.ts`, `valorDoEstoquePorArea`), **perdas com motivo e valor**
  (`relatorioDePerdas`; motivos "venceu", "estragou", "sobra descartada"...), **contagem e inventário por área**
  (`estoque-contagem.ts`).
- **Quanto comprar:** a conta da sugestão de reposição já existe (`calcularSugestao` e `itensParaRepor` em
  `estoque-reposicao.ts`, decisão 0029), com consumo real, prazo e folga.
- **Conversões e embalagens** do cadastro (decisão 0015, `unidades-do-estoque.ts`, `embalagens.ts`).
- **Itens vendidos no período** (`vendas-itens.ts`) e o **lucro bruto** do relatório de vendas (com `custos.ver` e
  `faturamento.ver`).
- **A pagar aos motoboys** (E29, `entregas-prestacao.ts`), para o custo da entrega.
- **Permissões:** `custos.ver` (custos da área), `custos.ver_estoque` (financeiro, só leitura), `faturamento.ver`.

## 1. O que a E32 entrega (em palavras simples)
1. Uma tela **"Calculadoras"** com as 16 do RC-16; cada uma mostra o resultado, **a conta feita** e **de onde vieram os
   números** (período, fonte e data).
2. Em toda calculadora dá para **trocar um número à mão e simular**; o resultado fica marcado "Simulação".
3. **Cozinha:** custo do prato, rendimento (fator de correção e de cocção), escala de receita (ingredientes para X porções)
   e conversor de unidades e embalagens.
4. **CMV:** o **CMV teórico** sempre (pela ficha técnica e pelas baixas); o **CMV real**, o CMV % real e o teórico x real só
   nos períodos que tiverem contagem de estoque (a casa não faz inventário todo fim de mês). Sem contagem, a tela mostra o
   teórico e explica por que o real não aparece, em vez de mostrar número errado.
5. **Preço:** preço de venda, preço por canal (salão, delivery próprio, iFood), margem de contribuição e simulador de
   promoção e combo. A sugestão de preço **nunca muda o preço sozinha**.
6. **Negócio:** ponto de equilíbrio e custo de mão de obra (folha informada ÷ faturamento).
7. **Compras e entrega:** mercadoria (quanto comprar, arredondado pela embalagem do fornecedor) e custo de cada entrega.
8. **Desperdício:** quanto se perde e em quê, por motivo e por fornecedor (D4b), com a **tendência** mês a mês e os
   **maiores desperdícios** (sem meta fixa: o responsável quer o "mínimo possível").

**Fica de fora da E32:**
- Calcular imposto por conta própria: o preço usa só a porcentagem **informada** pelo contador (M1; regra do RC-15).
- Mudar preço, ficha ou linha de reposição pela calculadora (é decisão de pessoa, com registro, na tela de cada cadastro).
- Os indicadores (ticket médio, mais vendidos x mais rentáveis, giro de estoque...): são da E33.
- Folha de pagamento de verdade: a calculadora usa o valor **informado** da folha do mês.

## 2. Os PRs, na ordem
| # | PR (branch) | O que faz | Revisor? |
|---|---|---|---|
| 1 | `feat/e32-calculadoras-base` | Decisão nova; quem vê cada calculadora (matriz do RC-16, H1); o formato comum do resultado (valor, a conta, fonte, período, data, "Simulação"); a tela "Calculadoras" no visual Balcão (skill `tela-da-gestao`) já com o **conversor de unidades e embalagens** | **Sim** (permissão) |
| 2 | `feat/e32-cozinha` | Escala de receita e rendimento (fator de correção e de cocção), da ficha e das conversões; cada uma com exemplo feito à mão no teste | Não (só lê); **sim** se a H4 for gravar o fator |
| 3 | `feat/e32-custo-e-desperdicio` | Custo do prato (com embalagem e rendimento) e desperdício por motivo, área e fornecedor (D4b), com a tendência e os maiores desperdícios (H9 ajustada pela resposta: sem meta fixa) | **Sim** (dinheiro) |
| 4 | `feat/e32-cmv` | CMV teórico sempre (H3); CMV real, CMV % e teórico x real só com contagem de abertura e de fechamento (H2, ajustada pela resposta); exemplo à mão com compras, perdas e transferências entre áreas | **Sim** (dinheiro; Opus 5.6) |
| 5 | `feat/e32-preco` | Preço de venda, preço por canal, margem de contribuição e simulador de promoção e combo; e a D2 (os pratos que usam o que está perto de vencer, com o simulador; só sugestão) | **Sim** (dinheiro; Opus 5.6) |
| 6 | `feat/e32-negocio` | Ponto de equilíbrio e custo de mão de obra, com os custos fixos e a folha que a E30 grava (ou informados à mão, H6) | **Sim** (dinheiro, permissão do faturamento) |
| 7 | `feat/e32-compras-e-entrega` | Mercadoria (quanto comprar) reaproveitando a conta da reposição, e custo da entrega por região | **Sim** (dinheiro) |

Cada PR traz o exemplo feito à mão dentro do teste (critério do RC-16) e roda contra PostgreSQL real. Números de migração
e de decisão são reservados na hora.

### 🤖 Plano de modelos (para o "ok")
- PR 1 (permissões), PR 4 (CMV), PR 5 (preço), PR 6 (negócio): **Opus 5.6** nas contas e na matriz, com o `revisor`.
- PR 2, PR 3, PR 7: **Opus 5.6** nas contas de dinheiro (PR 3 e 7), **Opus 5.5** no resto; telas sempre em 5.5.

## 3. Hipóteses (cada uma com a recomendação)
- **H1 Quem vê o quê** (RC-16, decisão 0041):
  - Sócios, administrador, financeiro e programador: todas.
  - Gerente (não sócio): custo do prato, rendimento, mercadoria, escala de receita, desperdício, conversor e o **CMV em
    valor da área dele**. Não vê CMV %, margem, preço sugerido com margem, ponto de equilíbrio, mão de obra nem nada que
    revele o faturamento.
  - Supervisor e cozinha: rendimento, escala de receita, conversor e desperdício **da própria área** (desperdício sem
    R$ para quem não tem `custos.ver`).
  - Ação nova `calculadoras.negocio` (o que usa faturamento: CMV %, margem, preço, equilíbrio, mão de obra), só dos sócios,
    administrador, financeiro e programador; o resto usa as ações que já existem (`custos.ver`, áreas do estoque).
  **Recomendo:** assim.
- **H2 CMV real: (ajustada pela resposta: a casa não faz inventário todo fim de mês)** estoque inicial (inventário de
  abertura) + compras do período − estoque final (inventário de fechamento), por área e no total. "Inventário de abertura"
  = o inventário da área fechado no primeiro dia do período (ou no último dia do anterior); "de fechamento" = o fechado no
  último dia. Transferência entre áreas não conta como compra. O **CMV real só aparece quando houver contagem**; sem ela,
  a tela mostra o **CMV teórico** (H3) e explica, em linguagem simples: *"O CMV real é o que de fato saiu do estoque. Para
  saber, é preciso contar o estoque no começo e no fim do período. Sem essa contagem, mostramos o CMV teórico: o que
  deveria ter saído, pelas fichas técnicas e pelas baixas de cada venda. A diferença entre os dois (perdas, porção maior,
  erro) só aparece nos meses com contagem."* **Recomendo:** assim, e aceitar contagem até 1 dia antes ou depois, avisando
  na conta.
- **H3 CMV teórico: (ajustada pela resposta: passa a ser o número principal)** custo, pela **versão da ficha gravada em
  cada pedido** e pelas baixas, do que foi vendido no período (não a ficha de hoje); aparece sempre, com ou sem contagem. Diferença teórico x real mostrada em R$ e %, sem acusar ninguém: "perda, porção maior, erro ou desvio".
  **Recomendo:** assim.
- **H4 Rendimento só calcula e mostra**, sem gravar: "peso bruto ÷ peso limpo" e "peso cru ÷ peso pronto" e quanto o
  custo real do ingrediente sobe. Passar o fator para o cadastro do ingrediente (mudando o custo das fichas) fica num
  botão à parte, com confirmação e registro, só para quem já pode mudar a ficha. **Recomendo:** primeira versão só
  calcula; o botão vem se o responsável quiser.
- **H5 Taxas por canal:** a taxa do cartão, do Pix e da plataforma vem do que a E30 grava (valores a receber); sem isso,
  uma tabela de taxas por canal em Configurações, preenchida pelos sócios. iFood entra só como simulação (a E36 não
  existe). **Recomendo:** usar a da E30.
- **H6 Impostos e folha "informados":** dois campos em Configurações, só dos sócios: "impostos sobre a venda (%) informados
  pelo contador" (com a data e quem informou) e "folha do mês (R$)". Sem o imposto, o preço de venda mostra o aviso "sem
  imposto informado" e não sugere preço final. **Recomendo:** assim; se a E30 já guardar a folha, usar a dela.
- **H7 Preço sugerido arredondado** para os centavos de cima (R$ 0,10), só como sugestão. **Recomendo:** perguntar ao
  responsável se a casa usa algum padrão (por exemplo, terminar em ,90).
- **H8 Custo da entrega por região:** o que a casa paga ao motoboy no período (E29) ÷ entregas, por faixa de distância da
  área de entrega. **Recomendo:** assim; combustível e moto próprios ficam fora (não estão no sistema).
- **H9 Desperdício sem meta fixa (D5): (ajustada pela resposta "Mínimo possível")** sem meta em %: a tela mostra a
  **tendência** (perda ÷ compras, mês a mês, subindo ou descendo) e os **maiores desperdícios** (itens, motivos e
  fornecedores que mais pesam). Sem meta, não há aviso de "passou da meta". **Recomendo:** assim.
- **H10 Mercadoria:** reaproveita a conta da reposição (consumo dos últimos dias, prazo do fornecedor e folga) e arredonda
  pela embalagem do fornecedor; não cria a lista de compras (é da frente lista-de-compras). **Recomendo:** assim.
- **H11 Dinheiro sempre exato:** centavos inteiros ou frações exatas (o `Fracao` das fichas), arredondamento só no fim e
  "meio para cima", nunca conta com vírgula solta.

## 4. Perguntas
**Para o contador:**
1. (M1) Que porcentagem de imposto sobre a venda a calculadora de preço deve usar, por canal? Muda por produto?
2. O CMV que ele usa é por área (cozinha, salão) ou da casa toda? O inventário precisa ser no último dia do mês exato?
3. Na margem de contribuição, que custos ele considera variáveis (taxa de cartão, embalagem, comissão do motoboy)?

## Respostas do responsável (29/12)
- **Inventário completo todo fim de mês:** "Não". O CMV real precisa de inventário. H2 e H3 ajustadas: a tela mostra o CMV
  teórico (pela ficha técnica e pelas baixas) e o CMV real só quando houver contagem, explicando em linguagem simples.
- **Quem vê cada calculadora (pergunta 1, H1):** "Sim!" (29/12/2026). O gerente (não sócio) vê o custo da mercadoria em R$
  da área dele nas calculadoras; o resto como na H1. Registrado na decisão 0083 (item 2) e na tabela da 0011.
- **Meta de desperdício:** "Mínimo possível". H9 ajustada: sem meta fixa; a tela mostra a tendência e os maiores
  desperdícios.

**Para o responsável:** (1, 2 e 6 respondidas em 29/12; ver acima)
1. Quem pode ver cada calculadora: confirma a lista da H1? O gerente (não sócio) vê o CMV em R$ da área dele?
2. A casa faz inventário completo no fim de todo mês? Se não, o CMV só existirá nos meses que tiverem (H2).
3. O rendimento deve só mostrar a conta, ou também mudar o custo do ingrediente com um botão (H4)?
4. Quais taxas a casa paga hoje por canal (cartão crédito, débito, Pix, iFood), se a E30 ainda não as tiver?
5. Os preços seguem algum padrão de final (,90; ,00)? (H7)
6. Qual a meta de desperdício do mês (em %), e quem recebe o aviso (H9)?

## 5. Dependências
- **E30 (Financeiro completo, planejada em paralelo):** compras do período com valor (CMV real), custos fixos e despesas
  recorrentes (ponto de equilíbrio), folha de pessoal (mão de obra) e taxas por forma e canal (preço por canal, margem).
  **Pedido ao plano da E30:** taxa por forma de pagamento e canal guardada como número consultável, e custos fixos do mês
  com a mesma competência do resultado. Sem a E30, os PRs 5 e 6 rodam com os campos "informados" da H5 e da H6.
- **E31 (Pacote contábil):** não depende. O CMV do mês pode virar seção extra do pacote depois.
- **E33 (Painéis):** **depende da E32** para "mais rentáveis" (popularidade x margem) e para a margem por produto.
- **E34 (TVs):** nenhuma relação.
- **Frente lista-de-compras (LC3):** a calculadora de mercadoria mostra a conta; a lista continua sendo dela.
- **Contagem e inventário (E09):** o CMV depende de a casa fazer o inventário de abertura e de fechamento.
