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
2. **Item de menu, nos dois catálogos quando valer:**
   - menu agrupado: `packages/dominio/src/menu-da-gestao.ts`, no grupo certo, com a **mesma ação** que a
     página confere, `icone` e, se o nome for longo, `curto`;
   - aplicativo de função (caixa, atendente, cozinha, motoboy, financeiro, contador):
     `packages/dominio/src/aplicativos.ts`.
   Nunca menu próprio na tela. Nenhum endereço novo para tela que já existe.
3. **Inventário:** tela nova (page.tsx) ganha linha na tabela da decisão 0042, com parte e modelo
   (o teste `inventario-das-telas.teste.ts` quebra sem ela).
4. Página dentro da `Casca` (com `exige`). `h1` com o mesmo nome do item (o topo mostra; o h1 fica
   para o leitor de tela). Logo abaixo `<p className="hor-tela__intro">` com uma frase.
5. **Lista padrão:** `balcao-barra` > `balcao-chips` (botões `balcao-chip` com `aria-pressed`) +
   `balcao-acoes` (`balcao-busca` com `<input type="search">`, botão secundário, principal por último);
   `balcao-lista` com `balcao-lista__cab` e linhas `hor-cat`; no celular, cartões.
6. **Gaveta:** `<dialog className="janela">` (vira gaveta à direita sozinho) e campos do `Campo.tsx`
   (ajuda recolhida). "Salvar" é o botão forte da gaveta; o que é sério tem revisar antes de salvar.
7. **Situação:** `SeloDeSituacao` (`@erp/interface`) com `ok`, `atencao`, `urgente`, `info` ou `inativo`,
   sempre com a palavra. Nada de cor sem palavra.
8. Estados: carregando, vazio (`hor-vazio` com o próximo passo) e erro (`Aviso tipo="perigo"`).
9. Um só laranja forte por tela (o botão principal). Nada de cor escrita, borda de 2 px, cartão dentro de
   cartão, letra grande ou sombra forte. Estilo próprio da tela só para o que é dela, no CSS da pasta,
   usando as variáveis do tema. Alvos de 44 px no computador e 48 px no celular.

## Antes do PR
- `pnpm teste:tela cascas.spec.ts menu-agrupado.spec.ts` e olhe as fotos nos 3 tamanhos.
- Fotos antes/depois no claro e no escuro: `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts`
  na main e na branch; depois `pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>`.
- Tela nova entra no `cascas.spec.ts` (já entra sozinha se estiver no catálogo dos aplicativos).
