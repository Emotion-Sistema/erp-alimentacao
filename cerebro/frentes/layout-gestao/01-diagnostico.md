# Diagnóstico da gestão (06/12/2026)

As fotos de hoje estão na pasta `telas-atuais/`: `computador` (1440 px), `tablet` (1280 px) e `celular` (390 px), entrando como dono. Elas servem de referência do "antes".

## Resumo em uma frase
O sistema faz muita coisa certa por baixo: dinheiro, estoque, permissões e histórico. A gestão, porém, cresceu uma tela por etapa e nunca foi organizada como um todo. O resultado:
- muitas portas de entrada;
- nenhum lugar que diga "o que precisa de você agora";
- telas boas, mas soltas, cada uma com um jeito de fazer as coisas.

## Os 12 problemas, do mais grave ao menos grave

1. **A tela inicial não ajuda e ficou longe do protótipo aprovado.** O protótipo A, aprovado em 25/11 (`prototipo-atual.png`), tinha um "Painel do dia" com vendas, pedidos, mesas, gráfico por hora, cozinha agora e hora de repor. Na gestão de verdade, porém, a tela inicial ainda é uma lista de links. Ela não mostra os seguintes pontos:
   - vendas de hoje;
   - fechamentos para conferir e envelopes para recontar;
   - pedidos de autorização;
   - itens acabando;
   - alertas.

   O dono precisa abrir tela por tela para descobrir se algo está errado.
2. **O sistema está picado em 8 "aplicativos"** (Caixa, Atendimento, Produção, Estoque e compras, Gestão, Cadastros, Financeiro, Entregas). Cada um tem o próprio menu. Para o gerente e o dono, que usam quase tudo, isso vira um labirinto: para ir de "Produtos" a "Fechamentos do caixa", é preciso trocar de aplicativo.
3. **O menu da Gestão tem 15 itens soltos, sem grupo:** Funcionários, Auditoria, Comunicados, Turnos, Estações, Cofre, Clube… Não há ordem por assunto nem favoritos.
4. **As configurações estão espalhadas em 6 ou 7 lugares:**
   - Ajustes do caixa;
   - Turnos;
   - Horários de venda (dentro de Cadastros);
   - Estações;
   - capacidade e previsão (dentro de Tipos de produção);
   - Preços no site;
   - percentual do desconto de funcionário.

   Ninguém lembra onde muda cada coisa.
5. **Telas repetidas em dois aplicativos**, com o mesmo endereço (Fechamentos do caixa, Consumo dos funcionários e Histórico de pedidos). Confunde: "é a mesma tela ou outra?".
6. **Não existe busca geral.** Não dá para digitar "X-Salada", "Maria" ou "mesa 12" e cair direto no lugar.
7. **Os avisos ficam escondidos no sino** e são só texto. O alerta não tem botão de ação: o texto diz "Confira em Gestão, Fechamentos do caixa", e a pessoa tem que ir lá sozinha.
8. **Os números não têm contexto:**
   - não há comparação com ontem ou com a semana passada;
   - não há gráfico;
   - não há filtro rápido de período (Hoje, Semana, Mês);
   - os relatórios estão soltos em várias telas (Fechamentos, Consumo, Alterações, Prometido x realizado, Auditoria).
9. **Formulários longos.** Cada campo tem explicação e exemplo (a ajuda), o que é ótimo para aprender, mas deixa os cadastros compridos. A ficha técnica e o produto ficam cansativos no celular.
10. **Listas sem as ferramentas do dia a dia:**
    - não há filtros salvos (por exemplo, "itens abaixo do mínimo" ou "fichas sem custo");
    - não há ação em massa (desativar 10 produtos de uma vez);
    - não há escolha de colunas nem ordenação por coluna.
11. **No celular, a barra de baixo muda conforme o aplicativo.** As telas que são tabela no computador ficam apertadas no celular.
12. **Texto demais e hierarquia fraca.** Muitas frases explicativas e pouco destaque para o que importa: números, situação e próximo passo. Os selos de situação existem, mas não seguem uma regra única de cores.

## O que se vê nas fotos (exemplos concretos)
- **`computador/dono-gestao.png`:** a tela inicial é uma lista de 15 links, um embaixo do outro. A tela é grande e quase toda vazia, sem nenhum número.
- **Trilho da esquerda:** um ícone com nome para cada item. Na Gestão são 16, e a lista passa do fim da tela. Não há grupos.
- **`computador/dono-cadastros-produtos.png`:**
  - Cada produto ocupa uma linha alta, então só cabem 6 por tela.
  - A lista mostra só o preço: não mostra custo, margem nem se o produto está à venda.
  - "Editar" e "Desativar" se repetem em toda linha.
  - Não dá para selecionar vários itens.
- **Fotos `celular/`:** cada aplicativo tem uma barra de baixo diferente, e as listas longas viram rolagem sem fim.

## O que manter (está bom)
- A identidade Balcão: cores da marca (creme, marrom café e laranja brasa), cantos arredondados, linhas finas, modo claro e escuro e "letra grande".
- A gaveta à direita para cadastrar e editar.
- Um botão forte por tela.
- Permissão por cargo: quem não pode, não vê.
- A ajuda nos campos, mas recolhida: um "?" que abre a explicação, em vez de texto sempre aberto.

## O que propomos (resumo; os detalhes estão em `03-nova-organizacao.md`)
1. **Uma casa só para gerente e dono.** Um menu lateral com grupos (Hoje, Vendas e caixa, Cozinha e estoque, Cardápio, Pessoas, Relatórios, Configurações), favoritos e "visitados por último". Os aplicativos de função (atendente, cozinha, caixa, motoboy) continuam simples, só com o que a pessoa usa.
2. **A página Hoje, que é a nova tela inicial**, com:
   - números do dia comparados com o mesmo dia da semana passada;
   - **"Precisa de você"**, uma lista de pendências com botão de ação em cada uma;
   - cozinha agora;
   - estoque acabando;
   - caixas abertos.
3. **Central de alertas com ação.** Cada alerta tem um botão que leva direto ao lugar ("Conferir", "Recontar", "Aprovar", "Repor").
4. **Busca geral (Ctrl+K no computador, lupa no celular).** Acha telas, produtos, pessoas, pedidos e mesas, e também ações ("novo produto", "abrir caixa").
5. **Configurações num lugar só, por assunto:** Loja e horários, Caixa, Cozinha e previsão, Cardápio e site, Pessoas e cargos, Avisos. Com busca dentro das configurações.
6. **Listas padronizadas:**
   - abas de visões salvas;
   - filtros em chips;
   - busca;
   - colunas que se escolhe;
   - ação em massa com "desfazer";
   - no celular, viram cartões.
7. **Relatórios num lugar só, por período:** Hoje, Ontem, 7 dias, Mês, ou escolher datas. Com comparação e gráficos simples (barras e linhas, nada de pizza). Tocar no número abre o detalhe.
8. **Revisar antes de salvar o que é sério:** ficha técnica, fechamento e permissões. Uma tela de resumo com "Alterar" em cada parte.
9. **Celular de verdade:** uma barra de baixo fixa com 5 botões (Hoje, Alertas, Busca, um atalho escolhido pela pessoa, Mais), interruptores grandes ("tirar de venda", "pausar delivery") e cartões no lugar de tabela.
10. **Regra única de cores de situação:** verde (ok), âmbar (atenção), vermelho (urgente), azul (informação) e cinza (inativo). Sempre com palavra junto, nunca só a cor.
