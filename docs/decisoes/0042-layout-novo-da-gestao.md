# 0042: layout novo da gestão (menu agrupado, tela Hoje e 4 modelos de tela)

- Data: 07/12/2026
- Status: aceita (plano aprovado pelo responsável com "ok" em 07/12/2026; parte 1 construída)
- Assunto da sessão: layout novo da gestão (frente `cerebro/frentes/layout-gestao/`)
- Altera: decisão 0028 (visual Balcão). **A identidade fica; a organização muda.** Também cumpre o
  item 8 da decisão 0041 ("cada sócio pode esconder do menu o que não usa").

## Contexto
Fatos (diagnóstico de 06/12/2026, `cerebro/frentes/layout-gestao/01-diagnostico.md`):
- a gestão cresceu uma tela por etapa e ficou picada em 8 "aplicativos", cada um com o próprio menu;
  para quem usa quase tudo (sócios e gerente) isso vira um labirinto;
- a tela inicial é uma lista de links, sem nenhum número nem "o que precisa de você";
- telas repetidas em dois aplicativos (Fechamentos do caixa, Consumo dos funcionários, Histórico de
  pedidos), configurações espalhadas em 6 ou 7 lugares e cores de situação sem regra única.

O responsável aprovou as telas desenhadas (README da frente: Hoje no computador e no celular, Alertas,
Busca, Produtos, Ficha técnica, Reposição, Fechamentos, Configurações, Funcionários, Cargos, Relatório
de vendas e o modo escuro) e o plano em partes ("ok", 07/12/2026).

## Decisão
1. **Menu agrupado, um só, para quem usa a gestão inteira:** sócio investidor (`dono`), sócio gerente
   (`gerente_geral`), `administrador`, `gerente` e `supervisor`. Grupos, nesta ordem: **Hoje, Vendas e
   caixa, Cozinha e estoque, Cardápio, Pessoas, Relatórios, Configurações**
   (`packages/dominio/src/menu-da-gestao.ts`).
   - Cada item só aparece se o cargo ativo tem a ação da matriz (`permissoes.ts`), a mesma que a página
     confere no servidor. A rota continua protegida em cada endpoint. Grupo sem item some.
   - **Nenhum endereço muda.** O menu só reorganiza as telas que já existem; tela repetida em dois
     aplicativos aparece uma vez. Telas que ainda não existem não entram.
   - Os **aplicativos de função** (caixa, atendente, cozinha e motoboy, e também financeiro e contador)
     continuam com o menu simples de hoje (decisão 0012). Quem troca para um desses cargos vê o menu dele.
2. **Tela Hoje como tela inicial** de quem usa o menu agrupado. Na parte 1 ela é provisória (atalhos por
   grupo); a de verdade (números do dia, "Precisa de você", cozinha, caixas e quem está trabalhando) é a
   parte 2.
3. **Favoritos e Visitados por último** no menu: a pessoa marca ou tira a estrela no item; os 3 últimos
   visitados aparecem sozinhos. **Esconder do menu** (decisão 0041, item 8): cada pessoa esconde do
   próprio menu o que não usa e reexibe depois ("Arrumar o menu"). Esconder só muda o menu: a permissão
   é a mesma e a tela continua no endereço. Tudo guardado por pessoa no banco (tabela
   `menu_preferencia`, migração 0055), lido e mudado só pela própria pessoa (`/api/eu/menu`), só com
   itens do catálogo. Estrela e esconder ficam na auditoria (`menu.preferencias`); a visita, não (é só
   navegação). Até 12 favoritos.
4. **Barra de baixo no celular** (até 640 px), fixa, para os mesmos cargos: **Hoje, Alertas, Buscar, ★ e
   Mais**. ★ é o primeiro favorito da pessoa; sem favorito, o Estoque (o da cozinha; quem só cuida do
   salão, o do salão). O supervisor, sem favorito, fica com o **Novo pedido** (ele lança pelo celular). Mais abre o menu agrupado em tela cheia. Alertas leva aos avisos de hoje e Buscar
   à busca de pedidos (Histórico); as telas de verdade vêm na parte 3. Alvos de 48 px no celular e de
   44 px no computador.
5. **Cores de situação com palavra**, regra única: verde = ok, âmbar = atenção, vermelho = urgente, azul
   = informação, cinza = inativo. Variáveis `--situacao-*` no `tema.css` (claro e escuro) e o componente
   `SeloDeSituacao` (`@erp/interface`), sempre com a palavra. Os selos antigos de situação da gestão
   seguem as mesmas variáveis; "Desativado" passa a cinza (inativo). Contraste AA conferido por teste nos
   dois modos.
6. **Modo escuro com as cores da marca** (`05-marca-e-regras.md`): fundo `#1b1411`, superfície `#221915`,
   texto `#f6eadb`, apoio `#cdb8a3` e **botão principal no laranja `#e77019` com letra café escura**
   (só na gestão; no cliente o escuro continua com o âmbar). No claro o botão continua na brasa `#b8470e`,
   porque o laranja com letra branca não passa no contraste AA.
7. **Um só laranja forte por tela:** o botão principal. O item aberto do menu usa **fundo marrom suave**
   (`--menu-ativo-*`), não laranja.
8. **Os 4 modelos de tela** (toda tela da gestão vira um deles):
   - **Lista padrão:** visões salvas em abas, filtros em chips, busca, colunas, ação em massa com
     desfazer; no celular vira cartões (exemplo: Produtos).
   - **Gaveta:** cadastro e detalhe abrem à direita (no celular, de baixo para cima), com "Salvar" como
     botão forte e, no que é sério, revisão antes de salvar (exemplo: ficha técnica).
   - **Configurações num lugar só:** uma tela com seções, busca e barra de "Alterações não salvas"
     (exemplo: Configurações › Caixa).
   - **Painel:** números com comparação, gráficos simples (barras e linhas), período e tocar para o
     detalhe (exemplos: Hoje e Relatório de vendas).
9. **Plano em 12 partes**, uma por PR, nesta ordem:
   1. Base e casco: menu agrupado, favoritos, visitados, esconder, barra de baixo, cores de situação,
      modo escuro (esta parte).
   2. Tela Hoje (computador e celular).
   3. Alertas ("Precisa de você", com ação em cada um) e Busca geral (Ctrl+K).
   4. Produtos (lista padrão + gaveta).
   5. Ficha técnica (custo ao vivo e revisão antes de salvar).
   6. Estoque e Reposição.
   7. Fechamentos do caixa e Cofre.
   8. Configurações num lugar só.
   9. Funcionários e cargos.
   10. Relatórios (Vendas).
   11. Todas as telas restantes, nos 4 modelos.
   12. Aplicativos de função (caixa, atendente, cozinha e motoboy) no visual novo, mais a conferência
       final.

   As partes 2 a 10 são as 10 telas desenhadas e aprovadas (Alertas e Busca juntas na parte 3).

## Inventário das 52 telas (`apps/gestao/app/**/page.tsx`)
Cada tela tem uma parte e um modelo. "Sem casca" = tela fora do menu (entrada, segundo fator, tablet da
estação): só recebe a identidade nova na conferência final.

| # | Endereço | Tela | Parte | Modelo |
|---|---|---|---|---|
| 1 | `/` | Hoje (lançador para os outros cargos) | 2 | Painel |
| 2 | `/ajustes-do-caixa` | Ajustes do caixa | 8 | Configurações |
| 3 | `/alteracoes` | Alterações de pedidos | 11 | Lista padrão |
| 4 | `/atendimento` | Mesas (atendente) | 12 | Aplicativo de função (atendente) |
| 5 | `/atendimento/novo-pedido` | Novo pedido | 12 | Aplicativo de função (atendente) |
| 6 | `/atendimento/pedidos` | Meus pedidos | 12 | Aplicativo de função (atendente) |
| 7 | `/auditoria` | Auditoria | 11 | Lista padrão + gaveta |
| 8 | `/autorizacoes` | Autorizações | 3 | Lista padrão (cartões com ação) |
| 9 | `/avisos` | Todos os avisos (vira Alertas) | 3 | Lista padrão (cartões com ação) |
| 10 | `/cadastros/adicionais` | Adicionais | 11 | Lista padrão + gaveta |
| 11 | `/cadastros/categorias` | Categorias | 11 | Lista padrão + gaveta |
| 12 | `/cadastros/embalagens` | Embalagens | 11 | Lista padrão + gaveta |
| 13 | `/cadastros/fichas/[id]` | Ficha técnica aberta | 5 | Gaveta (edição e revisão) |
| 14 | `/cadastros/fichas` | Fichas técnicas | 5 | Lista padrão |
| 15 | `/cadastros/fornecedores` | Fornecedores | 11 | Lista padrão + gaveta |
| 16 | `/cadastros/horarios` | Horários de venda | 8 | Configurações (Loja e horários) |
| 17 | `/cadastros/importar` | Importar planilha | 11 | Gaveta |
| 18 | `/cadastros` | Ingredientes | 11 | Lista padrão + gaveta |
| 19 | `/cadastros/produtos` | Produtos | 4 | Lista padrão + gaveta |
| 20 | `/cadastros/tipos-producao` | Tipos de produção | 8 | Configurações (Cozinha e previsão) |
| 21 | `/caixa/funcionario` | Conta do funcionário | 12 | Aplicativo de função (caixa) |
| 22 | `/caixa/mesas` | Mapa de mesas do caixa | 12 | Aplicativo de função (caixa) |
| 23 | `/caixa/motoboys` | Motoboys | 12 | Aplicativo de função (caixa) |
| 24 | `/caixa` | Início do turno | 12 | Aplicativo de função (caixa) |
| 25 | `/caixa/receber` | Receber | 12 | Aplicativo de função (caixa) |
| 26 | `/clube` | Clube E-MOTION | 11 | Lista padrão + gaveta |
| 27 | `/cofre` | Cofre | 7 | Lista padrão + gaveta |
| 28 | `/comunicados` | Comunicados | 11 | Lista padrão + gaveta |
| 29 | `/consumo-funcionarios` | Consumo dos funcionários | 10 | Painel |
| 30 | `/empresas` | Empresas (orçamentos do site) | 11 | Lista padrão + gaveta |
| 31 | `/entrar` | Entrada | 12 | Sem casca |
| 32 | `/entregas` | Minhas entregas | 12 | Aplicativo de função (motoboy) |
| 33 | `/estacao` | Tablet da estação | 12 | Sem casca (aplicativo de função da cozinha) |
| 34 | `/estacoes` | Estações | 8 | Configurações (Cozinha e previsão) |
| 35 | `/estoque/compras` | Compras do estoque (reposição) | 6 | Lista padrão |
| 36 | `/estoque/custos` | Custos do estoque | 10 | Painel |
| 37 | `/estoque/materiais` | Compras de materiais | 11 | Lista padrão |
| 38 | `/estoque` | Estoque da cozinha | 6 | Lista padrão + gaveta |
| 39 | `/estoque/salao` | Estoque do salão | 6 | Lista padrão + gaveta |
| 40 | `/fechamentos-do-caixa` | Fechamentos do caixa | 7 | Lista padrão + gaveta |
| 41 | `/financeiro/contabil` | Pacote contábil | 11 | Lista padrão |
| 42 | `/financeiro/faturamento` | Faturamento | 10 | Painel |
| 43 | `/financeiro` | Contas | 11 | Lista padrão |
| 44 | `/funcionarios` | Funcionários | 9 | Lista padrão + gaveta |
| 45 | `/gestao` | Resumo da Gestão | 2 | Painel (absorvida pela tela Hoje) |
| 46 | `/historico/[id]` | Pedido (linha do tempo) | 3 | Gaveta |
| 47 | `/historico` | Histórico de pedidos (busca) | 3 | Lista padrão |
| 48 | `/minha-conta` | Minha conta | 11 | Configurações (da pessoa) |
| 49 | `/producao` | Produção | 12 | Aplicativo de função (cozinha), painel |
| 50 | `/segundo-fator` | Segundo fator | 12 | Sem casca |
| 51 | `/site/precos` | Preços no site | 8 | Configurações (Cardápio e site) |
| 52 | `/turnos` | Turnos | 8 | Configurações (Loja e horários) |

Telas desenhadas que ainda não existem (Cargos, Relatório de vendas, Busca geral, a tela única de
Configurações) nascem nas partes 3, 8, 9 e 10, já nos modelos.

## Alternativas descartadas
- **Manter os 8 aplicativos e só redesenhar cada tela:** não resolve o labirinto de quem usa tudo.
- **Mudar os endereços para seguir os grupos** (ex.: `/cardapio/produtos`): quebraria atalhos instalados,
  favoritos do navegador e testes, sem ganho para quem usa; o menu reorganiza sem mudar rota.
- **Guardar favoritos no navegador (localStorage):** some ao trocar de aparelho; a pessoa usa celular e
  computador. Fica no banco, como o tema e a letra (decisão 0030).
- **Menu agrupado também para caixa, atendente, cozinha e motoboy:** eles usam 1 a 6 telas; o menu simples
  é mais rápido para quem trabalha no balcão e na cozinha.
- **Botão principal laranja `#e77019` também no claro:** com letra branca dá 3,1:1, abaixo do AA (4,5:1).

## Consequências
- O trilho de ícones da 0028 continua só nos aplicativos de função; quem usa a gestão inteira passa ao
  menu lateral agrupado. A identidade (cores, letras, cantos, linhas finas, gaveta, um botão forte) fica.
- A tela inicial dos cargos do menu agrupado deixa de ser o lançador de aplicativos.
- O supervisor, no celular, troca o botão redondo "Novo pedido" do Atendimento pelo ★, que sem favorito
  leva ao Novo pedido.
- Mais uma tabela por pessoa (`menu_preferencia`), só de inserção e atualização (sem apagar).
- Os testes de tela que liam o lançador ou o trilho dos sócios, do gerente e do supervisor passaram a ler o
  menu agrupado.

## Critério de aceite e evidência (parte 1)
- `packages/dominio/testes/menu-da-gestao.teste.ts`: cargos do menu, grupos, nenhuma tela some, nenhum
  endereço novo, cada cargo vê só o que a matriz deixa, atalho ★.
- `packages/dominio/testes/menu-preferencias.teste.ts` e `apps/gestao/testes/menu-api.teste.ts` (PostgreSQL
  real): favoritos, visitados, esconder, só catálogo, cada um só o seu (inclusive a tentativa de mudar o de
  outra pessoa), concorrência, auditoria. Rota nova em `matriz-api.teste.ts`.
- `packages/interface/testes/situacoes.teste.ts`: contraste AA das situações, do item aberto do menu e do
  botão principal, no claro e no escuro.
- Testes de tela `menu-agrupado.spec.ts` (sócio investidor, sócio gerente, gerente, supervisor e caixa),
  `trilho.spec.ts`, `cascas.spec.ts`, `cargos.spec.ts` e a suíte inteira verdes.
- Fotos antes e depois (computador 1440, tablet 1280 e celular 390; claro e escuro) da tela inicial,
  Produtos, Fechamentos do caixa e Início do turno do caixa (`fotos-do-layout.spec.ts`).
- Migração 0055 aplicada, revertida e aplicada de novo.
