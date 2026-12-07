# Tela de Fichas técnicas (E08)

Regra e motivo: `docs/decisoes/0025` (fichas técnicas) e migração `0019_fichas_tecnicas`. Regra no
servidor: `packages/dominio/src/fichas.ts`; o que a tela usa sem banco: `@erp/dominio/fichas`
(`fichas-comum.ts`: tipos, `Fracao`, `compararVersoes`, `escalarQuantidade`, nomes dos tipos).
Os tipos do painel e da ficha (`PainelDeFichas`, `FichaCompleta`, `ResumoDaFicha`) entram só como
`import type` da raiz `@erp/dominio` (somem no build; nenhum código de banco vai para o aparelho).

| Arquivo | Faz |
|---|---|
| `page.tsx` | Página da lista (servidor): a Casca confere `cadastros.ver`. |
| `[id]/page.tsx` | Ficha aberta (servidor): confere `cadastros.ver` e passa `podeGerenciar` (`cadastros.gerenciar`) e `podeVerCusto` (`custos.ver`), que só escondem botões e colunas. |
| `PainelDasFichas.tsx` | Topo da lista padrão (Importar fichas, Nova ficha) e as abas: Fichas (`ListaDeFichas`), No cardápio sem ficha ("Criar ficha"), Nomes parecidos, Alergênicos (catálogo), Custos (só quem vê custo). `?aba=custos` (ou `alergenicos`) abre direto; `?situacao=alergenicos` abre a visão "Alergênicos em conferência". |
| `ListaDeFichas.tsx` | Aba Fichas na LISTA PADRÃO (decisão 0042, parte 5): busca, chip Tipo, visões (regra em `fichaNaVisao`, `@erp/dominio/fichas`), colunas (custo da porção e margem só com `custos.ver`), cartões no celular; a linha abre a ficha. |
| `CartaoDaFicha.tsx` | Peças da ficha aberta: selo Completa / Incompleta (n pendências), custo por porção ("parcial") e % do preço na loja e no delivery, com alerta acima do limite. |
| `AlergenicosDaFicha.tsx` | Selos dos alergênicos (S1, decisão 0026; ícone + texto) e o bloco da ficha aberta com "Alergênicos em conferência" e o link "Conferir X" para `/cadastros?ingrediente=ID` (abre a janela do ingrediente no bloco Alergênicos, `../AlergenicosDoIngrediente.tsx`). |
| `CatalogoDeAlergenicos.tsx` | Aba Alergênicos: lista, adicionar (código sai do nome), editar nome e descrição, desativar e reativar. |
| `CustosDeReferencia.tsx` | Limite do alerta (%) e o custo de referência de cada ingrediente ("R$ 45,90 por 1 kg"), com "Sem preço". |
| `FichaAberta.tsx` | Cabeçalho, pendências, itens (com custo por item para quem vê custo), rendimento, porção, tempo, validade, modo de preparo, equipamentos, observações, consumo por porção, "usado em", histórico; Editar, Desativar/Reativar e Versão para a cozinha. |
| `EditorDaFicha.tsx` | Janela da ficha NOVA (escolhe o que ela descreve e monta a receita; grava a versão 1). |
| `EdicaoDaFicha.tsx` | Versão nova de uma ficha, na própria página (decisão 0042, parte 5): edição (ingredientes em linhas com o custo da linha, resumo fixo com custo, rendimento, preço e margem) e REVISÃO antes de salvar (só o que mudou, "Alterar" por parte, frase do versionamento; nada mudou não grava). Custo ao vivo pela prévia do servidor. No celular, cartões e faixa fixa embaixo. |
| `rascunho.ts` | O rascunho da receita na edição e a montagem do pedido (para a prévia e para gravar), sem float. |
| `HistoricoDaFicha.tsx` | Versões; compara uma antiga com a atual (`compararVersoes`), com ícone e palavra. |
| `VersaoDaCozinha.tsx` | Receita limpa e imprimível, sem custo, com "fazer 1x / 2x / 3x / outro" (`escalarQuantidade`). |
| `ImportarFichas.tsx` | Janela "Importar fichas" (só quem gerencia): arquivo .csv/.xlsx, Conferir, resultado por ficha (criar, versão nova, sem mudança, erro) com erros por linha, ingredientes que serão criados, "Criar os ingredientes que faltam" (muda a conferência: confere de novo) e "Gravar as boas e deixar de fora as com erro", Gravar. Bloco com as colunas e modelo .csv gerado na tela. |
| `contas.ts` | Conversões sem float: kg/L para g/ml (`quantidadeNaBase`), % para pontos-base, textos. Teste: `apps/gestao/testes/fichas-contas.teste.ts`. |
| `textos.ts` | Todos os textos e ajudas dos campos. |
| `fichas.css` | O pouco que é só desta tela, inclusive o `@media print` da versão da cozinha. |

API: `GET /api/fichas` (painel), `GET /api/fichas/[id]`, `GET /api/fichas/versao/[id]` (`cadastros.ver`;
custo nulo e `podeVerCusto=false` para quem não tem `custos.ver`). `POST /api/fichas`: sem `id` cria
(`tipo` + `produtoId` | `tamanhoId` | `adicionalId` | `nome` e `unidadeRendimento`, com `receita`);
com `id` e `receita` grava versão nova (`versaoBase` = versão aberta; se outra pessoa gravou antes,
volta 409 e a janela oferece abrir a mais nova); `{ id, ativo }` liga ou desliga. `POST /api/fichas/custo`
`{ ingredienteId, custoCentavos | null, quantidade }` (pede também `custos.ver`). `POST /api/fichas/limite`
`{ limiteCustoPb }` (35% = 3500). Erro volta como `{ mensagem }` e aparece na tela.
`POST /api/fichas/previa` `{ id, nome?, receita }` (`cadastros.gerenciar`; custo só com `custos.ver`): a prévia da receita
editada, SEM gravar (custo antes e depois, custo de cada linha, preço, pendências e `diferenca` = só o que mudou, por parte).

Importar: `POST /api/fichas/importar` `{ arquivo: { nome, conteudo (base64) }, aplicar, criarIngredientes, pularComErro, versoes }`
(regra em `packages/dominio/src/fichas-importar.ts`). `versoes` vai SEMPRE, com a chave `"tipo:nome"` e a
`versaoAtual` vista na conferência: se outra pessoa mudou a ficha nesse meio tempo, o servidor marca erro
em vez de gravar por cima. Planilha igual ao que já está gravado: o servidor não grava nada (`aplicado`
falso, "sem mudança") e a tela diz "Nada mudou".

Corrigir no painel (ideia nº 13): o pedido aceita também `correcoes: { linha, coluna, valor }[]` (linha como na
planilha, coluna 0 = A, até 2.000) e `devolverTabela` (só ao conferir: devolve a planilha inteira corrigida).
O servidor aplica as correções antes de montar as fichas, ao conferir e ao gravar. A resposta traz `colunas`
(o cabeçalho), `linhas` (células das linhas citadas em erros), `opcoes` (colunas de escolha fixa, pelo
índice) e `coluna` em cada erro quando se sabe. Os campos de "Corrigir aqui" são as peças de
`../importar/CorrigirNoPainel.tsx`, as mesmas da importação de cadastros.

Alergênicos (S1): `GET/POST /api/cadastros/alergenicos` (catálogo: `{ codigo, novo?, nome?, descricao?, ativo? }`)
e `POST /api/cadastros/ingredientes/[id]/alergenicos` `{ contem: [], tracos: [] }` (lista inteira; marca
conferido). O resumo de cada ficha traz `alergenicos` (regra única `alergenicosDasFichas`). Na dúvida, "em
conferência", nunca "não contém". Teste de tela: `apps/gestao/testes-tela/alergenicos.spec.ts`.

Quantidade vazia num item = pendência (a ficha fica Incompleta e não baixa estoque). A tela nunca
arredonda escondido: o que não cabe em 4 casas na unidade da ficha é recusado com explicação.
Teste de tela: `apps/gestao/testes-tela/fichas.spec.ts`.
