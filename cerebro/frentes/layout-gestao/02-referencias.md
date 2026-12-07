# Referências pesquisadas (06/12/2026)

Esta lista sai de fontes oficiais lidas: sistemas de restaurante, painéis administrativos e guias de usabilidade. Abra os links para ver as telas reais. Também dá para colar os prints dessas páginas no ChatGPT junto com os prompts.

## Telas para olhar (mostre ao ChatGPT se quiser)
1. **Painel de relatórios da Toast:** números do dia, comparação e clicar para detalhar. https://support.toasttab.com/article/How-to-Use-the-Toast-Reporting-Dashboard
2. **Toast Now, o aplicativo do gerente no celular:** vendas, tirar item de venda, pausar delivery. https://support.toasttab.com/article/Get-Started-with-the-Toast-Now-App
3. **Página inicial da Lightspeed Restaurant**, com filtros de período prontos. https://k-series-support.lightspeedhq.com/hc/articles/4403208456603
4. **Saipos (Brasil):** estoque e fluxo de caixa. https://saipos.com/gestao
5. **Odoo Estoque:** a tela de reposição sugere o que comprar. https://www.odoo.com/app/inventory
6. **Square para restaurantes**, no celular. https://apps.apple.com/app/id1346862885
7. **Guia de navegação do Android:** barra de baixo no celular e trilho lateral na tela grande. https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
8. **"Revisar antes de salvar"**, do governo do Reino Unido. https://design-system.service.gov.uk/patterns/check-answers

## Padrões que valem para nós
1. **Tela inicial com o que precisa de atenção** (Stripe e Toast). Os avisos vêm antes dos gráficos.
2. **Número com comparação**, como "+8% vs. sexta passada" (Toast e Lightspeed).
3. **Clicar no número abre o detalhe** (Toast).
4. **Botões de período:** Hoje, Ontem, Semana, Mês, Ano (Lightspeed).
5. **Gráficos simples:** barras e linhas. Nada de pizza ou velocímetro, e cor só para destacar (Nielsen Norman Group).
6. **Menu lateral agrupado, com Favoritos e Visitados por último** (Linear e Stripe).
7. **Barra de baixo no celular com 3 a 5 botões, e trilho lateral na tela grande** (Android). No Square, quem escolhe os atalhos é o usuário.
8. **Busca e comandos com Ctrl+K**, mais a tecla "?" para ver os atalhos (Linear e Stripe).
9. **Lista padrão:** título e botão principal, depois busca, filtros e ordenação, depois a lista (Shopify Polaris).
10. **Filtros salvos com nome (visões)**, como "Abaixo do mínimo" ou "Sem custo" (Attio).
11. **Ação em massa**, com barra que aparece ao selecionar e opção de desfazer (Nielsen Norman Group).
12. **Tela de reposição** com o que está abaixo do mínimo, quanto pedir e botão "gerar pedido de compra" (Odoo).
13. **Interruptores rápidos no celular:** tirar de venda, pausar delivery, mudar o tempo prometido (Toast Now).
14. **Quem está trabalhando agora** (Square).
15. **Configurações agrupadas:** título e explicação numa coluna, campos na outra (Stripe e Shopify).
16. **Revisar antes de salvar** (GOV.UK).
17. **Tela vazia que ensina** o que vai aparecer ali e tem botão para começar (Nielsen Norman Group).
18. **Tabela no celular:** cabeçalho e primeira coluna fixos, ou virar cartões (Nielsen Norman Group).
19. **Resumo do dia**, com aviso de prato que vende muito e dá pouco lucro (Lightspeed).

## Erros a evitar
- Tela inicial cheia de gráficos e sem os avisos.
- Gráfico de pizza ou 3D, ou cor usada para mostrar quantidade.
- Número sem comparação.
- Mais de 5 botões na barra do celular, ou barra de baixo em tela grande.
- Cada lista com um jeito diferente de filtrar.
- Filtro que some ao recarregar a página.
- Ação em massa sem "desfazer".
- Tela vazia sem explicação, ou "nada aqui" aparecendo enquanto ainda carrega.
- Tabela larga espremida no celular.
- Configurações espalhadas.
- Mostrar botão que o cargo não pode usar.
