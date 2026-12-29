# 0081: Painéis (E33): quem vê cada número e "o número abre a origem"

- Data: 29/12/2026
- Status: aceita em parte. O "ok para construir" da E33 é do responsável (29/12/2026), com as respostas: quer o desempenho
  de cada atendente ("Sim!", H2), quer **todos** os indicadores, com **filtros livres para os sócios** ("que os sócios
  possam escolher filtrar como quiserem"), e a ordem fica por nossa conta. A tabela de quem vê o quê (H1, abaixo) é
  **hipótese** do plano, à espera da confirmação dele (pergunta 1 do plano).
- Assunto da sessão: E33, PR 1 (base). Plano: `cerebro/frentes/plano-e33-paineis.md`.

## Contexto
**Fato:** o roteiro pede a E33 pronta quando "os números abrem a origem" (RC-16, "Indicadores acompanhados"). A gestão já
tem a tela Hoje e o Relatório de vendas, com uma definição de venda só (`itensVendidos`) e as regras de quem vê o dinheiro e
os pedidos (decisão 0042, partes 2 e 10). Nenhum número abre ainda a lista que o forma.

**Fato:** a margem por item depende das calculadoras (E32), em construção. Os números de venda não dependem dela.

**Fato:** o supervisor não vê valor de venda (decisão 0042, parte 2) e, no Histórico, vê só os pedidos do salão (RC-17). O
financeiro vê o dinheiro do dia, mas não a contagem dos pedidos (decisão 0042, parte 10). O gerente (não sócio) não vê
margem, lucro nem o faturamento do mês (RC-12, decisão 0041).

## Decisão
### 1. A área "Painéis" (`/relatorios/paineis`, modelo Painel)
No menu agrupado, grupo **Relatórios**, item **Painéis**; no aplicativo Financeiro, o mesmo item (seguindo o faturamento,
como o Relatório de vendas, para o gerente não ganhar o aplicativo Financeiro). Montada no servidor (`paineisDeVendas`),
sem rota para a página; o filtro vem do endereço.

**Filtros (H8 do plano):** os períodos do Relatório de vendas (Hoje, Ontem, 7 dias, Mês, Personalizado até 366 dias), no
fuso da loja, sempre comparando com o período anterior (Hoje e Ontem: o mesmo dia da semana passada); e o **canal** (mesa,
balcão, retirada, totem, delivery). Mês e Personalizado são os filtros livres dos sócios (pedem `faturamento.ver`). Os
próximos PRs da E33 acrescentam os filtros do assunto deles (atendente, categoria, dia da semana).

**Primeiros números (PR 1):** vendas, pedidos e tíquete médio contra o mesmo dia da semana passada; vendas por hora do dia
(somadas nos dias do período); os 10 mais vendidos, com o anterior. Escolhidos por não dependerem da margem (E32).

### 2. Quem vê o quê (H1, hipótese do plano; uma ação nova só para abrir a área)
Ação nova **`paineis.ver`** (abrir a área e a rota da origem): sócios, administrador, programador, gerente, financeiro e
supervisor. Nenhuma ação que já existia mudou. Dentro da área, cada dado pede a ação que **já** o protege nas outras telas:

| O que | Ação | Quem vê |
|---|---|---|
| Abrir os Painéis | `paineis.ver` (nova) | sócios, administrador, programador, gerente, financeiro, supervisor |
| Valores em R$ (vendas, tíquete, R$ por hora e por produto) | `caixa.fechamentos_ver` | todos acima, menos o supervisor |
| Pedidos (contagem, lista dos pedidos, mais vendidos) | `pedidos.ver_todos` | todos acima, menos o financeiro |
| Só os pedidos do salão (sem o delivery) | cargo supervisor (regra do Histórico, RC-17) | supervisor |
| Mês e Personalizado | `faturamento.ver` | sócios, administrador, programador, financeiro |
| Margem e lucro (PR 5, com a E32) | `custos.ver` e `faturamento.ver` (`podeVerLucroBruto`) | sócios, administrador, programador, financeiro (o gerente não) |

Caixa, atendente, cozinheira, auxiliar, motoboy e contador: recusados (página e rota), com a recusa na auditoria.
O que o cargo não vê nem é consultado (vem nulo do servidor). O supervisor vê "por hora" em pedidos; o financeiro, em R$.

### 3. "O número abre a origem"
- Todo número do painel é um botão que abre uma **gaveta** com a lista que o forma, lida da rota
  `GET /api/paineis/origem` (`origemDoNumero`) com **o mesmo filtro** do painel e o número escolhido (`alvo`: vendas,
  pedidos, ticket, hora, produto), o período (este ou o comparado) e a página (50 linhas).
- A origem pede **a mesma permissão do número** (`acoesDoAlvo`): vendas pede o dinheiro; pedidos e produto pedem os
  pedidos; o tíquete, os dois; a hora, um dos dois. A recusa vai para a auditoria (`exigir`).
- Quem vê os pedidos recebe **os pedidos** (número, hora do primeiro envio, canal, unidades e valor, se vê o dinheiro);
  cada um abre no Histórico, com a regra do Histórico para quem está olhando. Quem vê só o dinheiro (o financeiro) recebe a
  **soma por dia**, para não revelar a contagem dos pedidos.
- A gaveta mostra a **soma da lista inteira** (todas as páginas). O número e a lista vêm da mesma consulta das linhas
  vendidas, com o mesmo filtro e os mesmos limites; no "por hora" de Hoje, o período comparado vai até o fim do dia.
- **H9:** nenhum dado pessoal de cliente na lista (nem nome, nem telefone).

### 4. Hipóteses novas deste PR
- **H10:** a rodada de um pedido conta na hora em que foi enviada para a produção. Um pedido de mesa com rodadas em horas
  diferentes aparece em cada uma delas no "por hora" (em pedidos, conta uma vez em cada hora); no total do período, conta
  uma vez. Reversível.
- **H11:** a origem do financeiro é a soma por dia (não a lista dos pedidos). Reversível; se o responsável quiser que o
  financeiro veja os pedidos, muda a regra da decisão 0042 (parte 10) junto.

## Alternativas descartadas
- **Usar só ações que já existem para abrir a área:** nenhuma junta exatamente sócios, administrador, gerente, financeiro e
  supervisor (`caixa.fechamentos_ver` deixa o supervisor de fora; `pedidos.ver_todos` deixa o financeiro de fora e entra o
  caixa). Uma lista de ações no item do menu daria a área ao caixa.
- **Página nova para cada origem:** quebraria o modelo Painel (o detalhe abre na gaveta) e mais um endereço no inventário.
- **Calcular a origem na tela a partir de uma lista grande:** mandaria pedidos a quem não pode vê-los e não escalaria no Mês.

## Consequências
- Cada PR seguinte da E33 só acrescenta números e o `alvo` da origem deles, com a mesma regra e o mesmo teste.
- `paineis.ver` entra na matriz (decisão 0011) e na tabela de cargos.
- Custo: duas consultas por gaveta aberta (soma e página), só leitura, com tempo máximo de 15 s.

## Critério de aceite e evidência
- `packages/dominio/testes/paineis.teste.ts` (PostgreSQL real): cada número do painel (vendas, pedidos, tíquete, cada hora,
  cada produto, no período e no anterior, em Hoje, Ontem, 7 dias, Mês e Personalizado, com e sem canal) é a soma da lista
  que ele abre, em todas as páginas; o mesmo número do Relatório de vendas; a vista de cada cargo (tabela escrita à parte);
  as recusas por cargo, por número, por período e por canal, na auditoria; nenhum dado de cliente na lista. Sabotagens
  (vermelhas e desfeitas): sem a permissão do número; a origem sem o filtro de canal e do salão; o anterior da hora sem o
  dia inteiro.
- `apps/gestao/testes/matriz-api.teste.ts`: a rota `/api/paineis/origem` cargo por cargo.
- `apps/gestao/testes-tela/paineis.spec.ts`: o item no menu, os números do cargo e a gaveta com a soma igual ao número.
