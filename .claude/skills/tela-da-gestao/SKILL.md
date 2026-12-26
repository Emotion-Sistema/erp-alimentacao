---
name: tela-da-gestao
description: Criar ou mudar qualquer tela, aba, seção, janela ou componente da gestão interna (apps/gestao) no visual Balcão com o layout novo (decisões 0028 e 0042). Use SEMPRE que a tarefa criar uma aba nova, uma tela nova, um cadastro, uma lista, um painel ou mudar o layout de algo em apps/gestao, mesmo que o pedido não fale em visual.
---

# Tela da gestão no visual Balcão, layout novo

A identidade Balcão (decisão 0028) continua; a organização é a da decisão 0042: menu agrupado, tela
Hoje, barra de baixo fixa no celular, situações com palavra e **4 modelos de tela**. Guia completo:
`docs/visual-balcao.md`. Telas aprovadas: `cerebro/frentes/layout-gestao/` (README com os ajustes).

## Receita
1. **Escolha o modelo** da tela (o inventário da decisão 0042 diz qual): lista padrão, gaveta,
   configurações num lugar só ou painel. Abra a imagem aprovada mais parecida e copie a disposição.
2. **Item de menu, num catálogo só:** aba nova da Gestão se escreve apenas no menu agrupado.
   - menu agrupado (o aplicativo Gestão vem dele sozinho): `packages/dominio/src/menu-da-gestao.ts`, no grupo certo, com a **mesma ação** que a
     página confere, `icone` e, se o nome for longo, `curto`;
   - só se um aplicativo de função também usa a tela (caixa, atendente, cozinha, motoboy, financeiro, contador):
     `packages/dominio/src/aplicativos.ts`.
   Nunca menu próprio na tela. Nenhum endereço novo para tela que já existe.
3. **Inventário:** tela nova (page.tsx) ganha linha na tabela da decisão 0042, com parte e modelo
   (o teste `inventario-das-telas.teste.ts` quebra sem ela).
4. Página dentro da `Casca` (com `exige`). `h1` com o mesmo nome do item (o topo mostra; o h1 fica
   para o leitor de tela). Logo abaixo `<p className="hor-tela__intro">` com uma frase.
5. **Lista padrão (parte 4):** monte com `apps/gestao/app/lista-padrao/` (API em `docs/visual-balcao.md`,
   "Lista padrão: os componentes"; exemplo `cadastros/produtos/ListaDeProdutos.tsx`): `TopoDaLista`,
   `BarraDaLista` (`BuscaDaLista`, `ChipDeFiltro`, `BotaoColunas` à direita), `AbasDeVisoes` com contagem,
   `TabelaPadrao` (colunas `ColunaDaLista`, ordem com `ordenarLinhas`, `selecao`, `aoAbrir`) dentro de
   `<div className="lp-lista">` + `Paginacao`, `BarraDeSelecao` para a ação em massa, `EstadoDaLista` e, no
   celular (`usarCelular`), `CartoesDaLista` + `BotaoFlutuante`. Preferências por pessoa com
   `usarPreferenciaDaLista`; colunas com `colunasDaLista` e página com `usarPagina` (não repita essas contas na tela). A regra das visões mora no domínio (`*-comum.ts`, testada contra o banco); custo
   e dado sensível o servidor nem manda para quem não pode. Ação em massa: rota com zod e limite de itens,
   a função do domínio de um item numa transação, auditoria por item, "Desfazer" como gravação nova.
6. **Gaveta:** `JanelaModal` (de `app/pecas/`, como `AvisoComDesfazer` e `Abas`) com `className="lp-gaveta"` (à direita; no celular, folha de baixo),
   `tituloVisivel`, `topo={<AbasDaGaveta …/>}` com `PainelDaAba`, e `rodape` com Cancelar e o Salvar (o forte;
   com a gaveta aberta o botão principal da tela vira secundário). Campos do `Campo.tsx` dentro de
   `<AjudaRecolhida>` (a ajuda vira o "?"). O que é sério tem revisar antes de salvar.
7. **Situação:** `SeloDeSituacao` (`@erp/interface`) com `ok`, `atencao`, `urgente`, `info` ou `inativo`,
   sempre com a palavra. Nada de cor sem palavra.
8. Estados: carregando, vazio (`hor-vazio` com o próximo passo) e erro (`Aviso tipo="perigo"`).
9. Um só laranja forte por tela (o botão principal). Nada de cor escrita, borda de 2 px, cartão dentro de
   cartão, letra grande ou sombra forte. Blocos da tela a 12 px (`hor-tela` ou `lp-tela`;
   a base está em `app/base-das-telas.css`, sempre carregada). Estilo próprio da tela só para o que é dela, no CSS da pasta,
   usando as variáveis do tema. Alvos de 44 px no computador e 48 px no celular.

## Antes do PR
- `pnpm teste:tela cascas.spec.ts menu-agrupado.spec.ts` e olhe as fotos nos 3 tamanhos.
- Lista padrão: teste de tela com visões, ordem, colunas, seleção em massa com Desfazer, teclado (Enter abre a
  gaveta, setas nas abas, Esc fecha e o foco volta), carregando, erro e celular (ver `produtos.spec.ts`). Coluna
  que começa escondida: `mostrarColuna(page, "Setor")` (`testes-tela/ajudas.ts`).
- Fotos antes/depois no claro e no escuro: `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts`
  na main e na branch; depois `pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>`.
- Tela nova entra no `cascas.spec.ts` (já entra sozinha se estiver no catálogo dos aplicativos).
