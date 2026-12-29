# Plano da E31: pacote contábil

- Data: 29/12/2026. Situação: **proposta; nada é construído antes do "ok" do responsável.**
- Pedido: `docs/03-roteiro-de-fases.md` (E31: "PDF, planilhas e XML por mês, com versão e controle de envio"; pronto quando
  "os totais batem com a origem"). Requisito: RC-15, seção "Pacote para a contabilidade" e critérios 3, 4 e 5; RC-06,
  "Evolução", item 2 (área do contador).
- Perguntas ao contador que já existem: `docs/contador/pendencias-consolidadas.md` (K1, K2, K3, L1, A4, J1, J2). Pendência 43
  de `docs/04-pendencias.md`.

## O que já existe e será reaproveitado
- **Tela reservada:** o item "Pacote contábil" (`/financeiro/contabil`) já está no menu Relatórios, só com o aviso "em
  construção" (`apps/gestao/app/financeiro/contabil/page.tsx`).
- **Permissões:** a ação `contabil.ver` já existe (sócios, administrador, financeiro, programador e o cargo `contador`, que
  hoje tem só `contabil.ver` e `fiscal.ver`). Gerente (não sócio), caixa e supervisor não a têm (critério 5 do RC-15).
- **Faturamento do mês** (seção 1): `faturamentoDoPeriodo` e `origemDoFaturamento` (`packages/dominio/src/financeiro.ts`),
  lançados sozinhos do fechamento do caixa (E21, decisão 0044), com a origem de cada número.
- **Notas fiscais** (seção 2): `fiscal_documento` e `fiscal_documento_evento` (migração 0065) já guardam situação, chave,
  protocolo e o **XML** de cada nota. Hoje só existe o emissor de simulação (o XML diz "SEM VALOR FISCAL").
- **Fechamentos do caixa** (seção 5): esperado, contado e diferença (E18, decisão 0039).
- **Estoque** (seção 8): valor por área pelo custo médio (`valorDoEstoquePorArea`), contagens e inventário por área
  (`estoque-contagem.ts`).
- **Bibliotecas já no projeto:** `pdf-lib` (o site já gera PDF, `apps/site/app/_partes/kit-pdf.ts`) e `exceljs` (já lê
  planilhas). Falta só uma biblioteca pequena para montar o arquivo ZIP.
- **Molde de versão e publicação:** o CMS do site (decisão 0052) já tem rascunho, versão imutável e histórico.

## 1. O que a E31 entrega (em palavras simples)
1. Um botão "Gerar o pacote de [mês]" que junta tudo o que a contabilidade precisa daquele mês, sem ninguém digitar nada.
2. Um **PDF de apresentação** com capa (razão social, CNPJ, período, data e quem gerou), índice e um resumo de uma página
   para cada uma das 9 seções do RC-15.
3. **Planilhas** de cada seção, para o contador filtrar e somar, com nomes padronizados (CNPJ e período no nome).
4. Os **XML das notas** em subpastas (autorizadas, canceladas, rejeitadas), tudo num arquivo ZIP organizado.
5. **Número e versão** do pacote: gerar de novo sem nada mudar dá o mesmo pacote; se algo mudou, nasce a versão 2, com a
   lista do que mudou.
6. **Controle da entrega:** fica registrado quando foi gerado, quando foi enviado e quando o contador confirmou.
7. **Aviso** aos sócios e ao financeiro quando um mês já enviado muda depois (por exemplo, um estorno lançado atrasado).
8. **Área do contador:** ele entra com o login dele, baixa o pacote, confirma o recebimento e devolve guias e protocolos,
   que ficam anexados ao mês.

**Fica de fora da E31:**
- Exportar no formato do programa do escritório contábil (pendência 43: só depois de o contador dizer qual é).
- Calcular imposto ou classificar operação (RC-15 e RC-06: é do contador).
- Mandar o pacote por e-mail pelo sistema (o sistema não tem serviço de e-mail; contratar um é "confirmação específica").
- Captura automática de notas de compra na Fazenda e agenda de obrigações (RC-06, "Evolução", item 3).
- Leitura do XML das notas de compra (é a LC4 da lista de compras).

## 2. Os PRs, na ordem
| # | PR (branch) | O que faz | Revisor? |
|---|---|---|---|
| 1 | `feat/e31-pacote-banco` | Decisão nova do pacote; migração das tabelas do pacote (pacote do mês, versão, "fotografia" dos números de cada versão, envio, confirmação), só de inserção (nada se apaga, RC-17); ações novas na matriz (H4) | **Sim** (migração, permissão) |
| 2 | `feat/e31-pacote-numeros` | O servidor reúne as 9 seções de um mês, no fuso da loja, a partir das origens; grava a fotografia e a impressão (sha256) da versão; gerar duas vezes sem mudança devolve a mesma versão, gerar com mudança cria a próxima (critério 4); teste automático que soma cada seção contra a tabela de origem (critério 3), com sabotagem | **Sim** (dinheiro, idempotência) |
| 3 | `feat/e31-pacote-planilhas` | Uma planilha por seção (H6), montada só da fotografia da versão; nomes `CNPJ_AAAA-MM_vN_secao`; centavos sem conta de vírgula (o molde `centavosNaPlanilha` do relatório de vendas); mesmo pacote = mesmos bytes | Não (só lê a fotografia) |
| 4 | `feat/e31-pacote-pdf` | O PDF de apresentação (capa, índice, um resumo de página por seção, "Pendências e observações"), com `pdf-lib`, sem data escondida que mude o arquivo; a mesma fotografia gera o mesmo PDF | Não |
| 5 | `feat/e31-pacote-zip` | O ZIP com PDF, planilhas e XML em subpastas; download só com permissão, conferida antes de montar; teto de tamanho; biblioteca de ZIP nova registrada na decisão das bibliotecas | **Sim** (permissão, arquivo servido) |
| 6 | `feat/e31-pacote-tela` | A tela "Pacote contábil" no visual Balcão (skill `tela-da-gestao`): meses, versões, "o que mudou", gerar, baixar, marcar "Enviado" (com data e por onde); o aviso "o mês mudou depois do envio" (worker) | Não, salvo ação nova |
| 7 | `feat/e31-area-do-contador` | O contador vê só os pacotes enviados a ele, baixa, confirma o recebimento; tudo registrado | **Sim** (permissão, acesso de fora) |
| 8 | `feat/e31-guias-do-mes` | O contador (e o financeiro) anexa guia e protocolo ao mês, em PDF conferido pelos bytes; situações separadas: guia recebida, guia paga, declaração entregue (regra do RC-15) | **Sim** (migração, envio de arquivo, permissão) |

Cada PR segue a skill `checklist-pr`; os de migração, a `migracao-segura`; os de permissão, a `matriz-de-permissoes`.
Números de migração e de decisão são reservados na hora de construir.

### 🤖 Plano de modelos (para o "ok")
- PR 1 e PR 2 (banco, somas, idempotência): **Opus 5.6** (decisão 0074), com o `revisor` em Opus 5.6.
- PR 3, 4 e 6 (planilhas, PDF, tela): **Opus 5.5**.
- PR 5, 7 e 8 (arquivo servido, acesso do contador, anexos): **Opus 5.6** na regra de permissão; telas em 5.5; `revisor`.

## 3. Hipóteses (cada uma com a recomendação)
- **H1 Uma "fotografia" por versão, e não só o arquivo.** Cada versão guarda os números de cada seção (os dados, não o
  PDF) e a impressão deles. O PDF, as planilhas e o ZIP são montados sempre dessa fotografia, então a versão 1 continua
  igual mesmo depois de o mês mudar. Os XML já ficam guardados e imutáveis nas notas. **Recomendo:** assim (o banco não
  enche com ZIP repetido e o critério 4 fica fácil de provar).
- **H2 "Mesmo pacote" quer dizer mesmos números.** Gerar de novo compara a impressão dos números com a da última versão:
  igual, devolve a mesma versão (mesmo número, nada novo gravado); diferente, cria a próxima. **Recomendo:** assim.
- **H3 Competência = mês do calendário no fuso da loja**, do dia 1 às 23h59 do último dia, pela data da venda (do Pago),
  da nota, do fechamento e do lançamento. **Recomendo:** assim, até o contador dizer outra regra (pergunta C1).
- **H4 Quem faz o quê:** ver os pacotes: `contabil.ver` (como hoje). Gerar e marcar "Enviado": ação nova
  `contabil.gerar` para os sócios, o administrador, o financeiro e o programador. Confirmar o recebimento: ação nova
  `contabil.receber`, só do cargo `contador` (e do programador). Anexar guia ou protocolo ao mês: ação nova
  `contabil.anexar`, para o contador, o financeiro, os sócios, o administrador e o programador (a guia às vezes chega ao
  financeiro por fora). **Recomendo:** assim.
- **H5 Primeira versão sem e-mail:** o financeiro baixa o ZIP e manda ao contador do jeito de hoje (e-mail ou WhatsApp) e
  toca "Enviado"; se o contador usar a área dele (PR 7), o sistema registra sozinho quando ele baixou e confirmou.
  **Recomendo:** assim; e-mail pelo sistema só se o responsável quiser contratar um serviço depois.
- **H6 Planilha em XLSX** (abre no Excel brasileiro com número de verdade), com uma cópia CSV de cada uma no ZIP para o
  programa do escritório. **Recomendo:** XLSX + CSV, até o contador dizer o formato (pergunta C2).
- **H7 Estoque no último dia do mês:** o sistema tira uma "foto" automática do estoque (quantidade e valor pelo custo
  médio, por área) à meia-noite do fim do mês, e o pacote usa essa foto. Mês sem foto (o primeiro) mostra "sem posição
  registrada" em vez de um número inventado. Se houve inventário no último dia, a seção mostra também a contagem.
  **Recomendo:** assim (refazer o saldo de um dia antigo pelos movimentos é possível, mas mais lento e mais arriscado).
- **H8 Seções que dependem da E30** (3 compras, 4 contas pagas e em aberto, 6 taxas e valores a receber, 7 sócios) leem
  o que a E30 gravar. Se o pacote for gerado antes de a E30 existir num mês, a seção sai com "sem dados neste mês" (e não
  zero). **Recomendo:** começar a E31 só depois da E30 aceita, como diz o roteiro.
- **H9 Notas de simulação nunca vão ao pacote de verdade:** na homologação o pacote mostra o selo "SIMULAÇÃO, SEM VALOR
  FISCAL" na capa e em cada planilha. **Recomendo:** assim.
- **H10 Sorveteria 60 Sabores:** entra só como "linha própria" no faturamento e nas observações (decisão 0046), sem notas
  (são do sistema da franquia). **Recomendo:** assim até a resposta da L1 (CNPJ próprio ou não).
- **H11 Dados da empresa na capa** (razão social e CNPJ): campos novos em Configurações, preenchidos pelos sócios. Sem
  eles o pacote não é gerado (melhor do que capa errada). **Recomendo:** assim, se a E30 ainda não os tiver criado.
- **H12 O contador entra de fora da loja:** com login próprio, segundo fator e o computador dele liberado pelo QR de um
  sócio (decisão 0075), uma vez. **Recomendo:** assim; se ficar complicado para ele, o PR 7 e o PR 8 esperam e vale a H5.
- **H13 Nada se apaga:** versão errada não some; fica marcada "substituída pela versão N", com o motivo.

## 4. Perguntas
**Para o contador** (entram em `docs/contador/pendencias-consolidadas.md`; a K1 já está lá):
1. (K1) O que o escritório precisa receber todo mês, em que formato e para qual programa? Planilha XLSX, CSV, ou outro
   layout? Até que dia do mês seguinte?
2. A competência de cada seção é pela data da venda, da nota ou do recebimento? E o faturamento entra pelo bruto, com
   descontos e taxas à parte?
3. (K2) As compras com nota (XML) e as com cupom comum (sem XML) vão juntas, separadas, ou só as com nota?
4. Os XML das notas canceladas e rejeitadas também vão? E o XML do evento de cancelamento?
5. Ele prefere baixar pela área dele no sistema (com login) ou receber o arquivo por e-mail ou WhatsApp?
6. Que guias e protocolos ele devolve todo mês, e quais situações quer acompanhar (recebida, paga, entregue)?
7. (K3) Por quanto tempo os pacotes e os XML precisam ficar guardados?
8. (L1) A sorveteria tem CNPJ próprio? Se sim, vai num pacote à parte ou fica fora?

**Para o responsável:**
1. Quem gera e manda o pacote todo mês: o financeiro, um dos sócios, ou tanto faz (H4)?
2. O contador vai entrar no sistema com login dele (H12), ou o pacote vai por fora (H5)?
3. Razão social e CNPJ que vão na capa (H11), e o nome do escritório de contabilidade.
4. Quem recebe o aviso "o mês mudou depois do envio": os dois sócios e o financeiro?

## 5. Dependências
- **E30 (Financeiro completo, planejada em paralelo):** é a dependência principal. A E31 lê o que a E30 grava:
  compras a pagar por fornecedor e com a nota (seção 3), contas pagas e em aberto no fim do mês (seção 4), taxas de cartão,
  vales e plataformas e os valores a receber (seção 6), aportes, retiradas e pró-labore (seção 7) e, se a E30 criar, os
  dados da empresa (H11). **Pedido ao plano da E30:** que cada número desses tenha data de competência e o caminho até a
  origem, e que nada seja apagado (só estornado), para a fotografia da E31 ficar estável.
- **E20 parte 2 (emissor fiscal de verdade):** sem ele, o pacote só tem notas de simulação (H9). Depende das respostas
  A4, J1 e J2 do contador.
- **LC4 (leitura do XML das notas de compra):** sem ela, a seção 3 lista as compras lançadas, sem o XML de entrada.
- **E32 (Calculadoras):** não depende da E31. O resultado e o CMV do mês podem entrar no pacote depois, como seção extra.
- **E33 (Painéis):** não depende. **E34 (TVs):** nenhuma relação.
- **Decisão 0075 (aparelho liberado pelo QR):** vale para o computador do contador (H12).
