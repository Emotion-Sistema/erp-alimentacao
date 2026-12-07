# Visual Balcão: a identidade de toda tela da gestão

> **Alterado pela decisão 0042 (07/12/2026, layout novo da gestão).** A identidade Balcão (cores da
> marca, letras, cantos, linhas finas, gaveta à direita, um botão forte por tela) **fica**. A organização
> **muda**: menu agrupado para quem usa a gestão inteira, tela Hoje como entrada, barra de baixo fixa no
> celular, cores de situação com palavra e **4 modelos de tela**. As telas aprovadas estão em
> `cerebro/frentes/layout-gestao/` (README com os ajustes de cada uma). O protótipo A
> (`cerebro/frentes/visual-limpo/prototipos.html`) continua valendo para o acabamento das peças.

Pedido do responsável (25/11/2026): "o que você me apresentou vira a identidade da marca para todas
as abas que forem criadas", "quero exatamente igual ao protótipo". Decisões 0028 e 0042.

## Onde está
- `apps/gestao/app/balcao.css`: o acabamento de tudo (botões, campos, cartões, listas, selos, abas,
  tabelas, avisos, janela em gaveta, barra de ferramentas). Vale sozinho para toda tela dentro da casca.
- `apps/gestao/app/Casca.tsx`: escolhe o menu pelo cargo ativo.
  - **Menu agrupado** (`MenuDaGestao.tsx`, `menu-da-gestao.css`; catálogo em
    `packages/dominio/src/menu-da-gestao.ts`): sócio investidor, sócio gerente, administrador, gerente e
    supervisor.
  - **Menu simples dos aplicativos de função** (`Menu.tsx` = trilho, `BarraDeBaixo.tsx`; catálogo em
    `packages/dominio/src/aplicativos.ts`): caixa, atendente, cozinha, motoboy, financeiro, contador.
- `TopoDaTela.tsx` (topo: nome da tela, grupo · pessoa, cargo, relógio, tema, sino e conta).
- `packages/interface/src/tema.css`: cores e tokens, inclusive as situações (`--situacao-*`) e o item
  aberto do menu (`--menu-ativo-*`). Componente de selo de situação: `SeloDeSituacao` (`@erp/interface`).

## O menu (decisão 0042)
1. **Grupos:** Hoje, Vendas e caixa, Cozinha e estoque, Cardápio, Pessoas, Relatórios, Configurações.
   Cada item só aparece se o cargo tem a ação da matriz (a mesma que a página confere no servidor).
   Tela nova entra no catálogo do menu agrupado (`menu-da-gestao.ts`) **e** no do aplicativo de função,
   se for de um deles (`aplicativos.ts`). Nenhuma tela monta menu próprio.
2. **No topo do menu, Favoritos** (a pessoa marca a estrela no item) e, depois dos grupos, **Visitados por
   último** (os 3 últimos). **Arrumar o menu** esconde ou mostra itens só no menu da pessoa (a tela continua
   no endereço). Tudo guardado por pessoa no banco.
3. **Celular (até 640 px):** barra de baixo fixa com **Hoje, Alertas, Buscar, ★ e Mais**. ★ = primeiro
   favorito (sem favorito, Estoque; para o supervisor, Novo pedido). **Mais** abre o menu agrupado em tela cheia.
   **Alertas** abre a central de alertas (`/avisos`) e **Buscar** abre a busca geral (parte 3).
4. **Busca geral (Ctrl+K) e sino:** em toda tela, o topo tem "Buscar" (Ctrl+K; no celular, a lupa dos
   aplicativos de função) e o sino, que leva à central de alertas. Nenhuma tela monta busca ou sino próprios.
5. **Item aberto** em fundo marrom suave (`--menu-ativo-fundo`), nunca laranja. **Um só laranja forte por
   tela: o botão principal.**

## Os 4 modelos de tela (decisão 0042)
Toda tela da gestão é um destes. O inventário (qual tela, qual parte, qual modelo) está na decisão 0042.
1. **Lista padrão:** frase curta; barra com visões salvas em abas ou filtros em chips (`balcao-chips`),
   busca (`balcao-busca`) e botões (secundário, depois o principal); lista num cartão só (`balcao-lista`,
   cabeçalho de colunas em versalete); ação em massa com desfazer; no celular, cartões e o "+" flutuante,
   com espaço no fim da lista para ele não cobrir o último item. Exemplo: Produtos.
2. **Gaveta:** cadastro e detalhe abrem à direita (`<dialog className="janela">`; no celular sobe de
   baixo), nunca numa página nova. "Salvar" é o botão forte da gaveta; com ela fechada, o botão forte volta a
   ser o da tela. O que é sério (ficha, fechamento, permissões) tem **revisar antes de salvar**, mostrando só
   o que mudou. Exemplo: ficha técnica.
3. **Configurações num lugar só:** uma tela com seções, busca dentro das configurações, blocos de título e
   explicação mais o campo, e a barra "Alterações não salvas". Exemplo: Configurações › Caixa.
4. **Painel:** números do período com comparação (ontem, mesmo dia da semana passada), gráficos simples
   (barras e linhas; nada de pizza, velocímetro ou 3D), filtro rápido de período e tocar no número para o
   detalhe. Exemplos: Hoje, Relatório de vendas. Barras em CSS ou SVG, sem biblioteca, nas cores
   `--grafico-atual` (o período) e `--grafico-anterior` (a comparação), sempre com legenda, valor ao passar o
   mouse e uma tabela para leitor de tela (exemplo: `apps/gestao/app/painel-hoje/GraficoDeVendas.tsx`).

## Situações (decisão 0042)
Verde = ok, âmbar = atenção, vermelho = urgente, azul = informação, cinza = inativo. **Sempre com a palavra
junto**, nunca só a cor: use `<SeloDeSituacao situacao="urgente">Falta R$ 20</SeloDeSituacao>`. Os selos
antigos (`Selo` com `sucesso`, `alerta`, `perigo`, `info`) seguem as mesmas variáveis. Contraste AA nos
dois modos (`packages/interface/testes/situacoes.teste.ts`).

## Como é uma tela
1. **Menu e barra de baixo vêm da casca.** A tela nunca monta menu próprio.
2. **Topo**: nome da tela, grupo · pessoa e o cargo em pílula; relógio, tema, sino e conta. Vem da casca.
   O `h1` da página com o mesmo nome da tela fica só para o leitor de tela (não repete).
3. **Logo abaixo**: uma frase curta que explica a tela (`<p className="hor-tela__intro">`).
4. O resto segue o modelo da tela (acima).
5. **Um botão forte por tela** (o principal). Os outros são claros, sem borda grossa.

## Medidas
- Letra: 15 px no texto, 14 px em botão e campo, 12-13 px em apoio, 11-12 px em versalete.
  Título da tela 16 px no topo; título de página até 22 px. Aplicativos de tablet (cozinha) usam a letra maior.
- Cantos: 16 px em cartão, 10 px em botão, 9 px em campo, pílula em chip e selo.
- Linhas: 1 px em `--cor-linha`. Campo com borda de 1 px em `--cor-borda` (contraste 3:1).
- Sombra: só a `--sombra-cartao` (contorno fino + sombra curta). Nada de sombra forte.
- Alvos: **44 px no computador, 48 px no celular** (`--alvo-controle`).

## Claro, escuro e letra grande (decisões 0030 e 0042)
Cada pessoa escolhe (sol/lua no topo; "Letra grande" no menu da conta). A tela não faz nada: use só
as variáveis do tema e medidas em rem, e ela funciona nos dois temas e nas duas letras. No escuro, o botão
principal é o laranja da marca (`#e77019`) com letra café escura; no claro, a brasa (`#b8470e`).

## Proibido
- Borda de 2 px em botão, campo ou cartão; cartão dentro de cartão; faixa escura no topo.
- Letra grande no conteúdo (título de página acima de 22 px, texto acima de 15 px).
- Cor escrita fora de `tema.css` (o teste `sem-cor-fixa` falha). Laranja/âmbar da logo como letra.
- Cor de situação sem palavra. Mais de um laranja forte na tela.
- Pizza, velocímetro ou gráfico 3D.
- Menu, topo ou layout próprio numa tela.

## Como conferir antes do PR
1. `pnpm teste:tela cascas.spec.ts` tira foto de cada tela em celular, tablet e computador
   (`apps/gestao/test-results/telas`). `menu-agrupado.spec.ts` confere o menu por cargo.
2. Fotos de antes e depois das telas combinadas, no claro e no escuro:
   `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts` (na main e na branch), depois
   `pnpm exec tsx scripts/comparar-telas.ts <antes> <depois> <saida.html>` e ponha a página no PR.
   Compare também com as imagens aprovadas da frente `layout-gestao`.
3. Skill `tela-da-gestao` tem a receita passo a passo.
