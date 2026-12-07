# Prompts para o ChatGPT (geração de imagens)

## Como usar
1. Abra uma conversa nova no ChatGPT (modelo com geração de imagem).
2. Mande o **Prompt 0** e anexe:
   - as fotos da pasta `telas-atuais/computador` (6 a 10 imagens) e `telas-atuais/celular`;
   - o arquivo `05-marca-e-regras.md`;
   - se quiser, prints das referências de `02-referencias.md`.
3. Depois, na **mesma conversa**, mande um prompt por vez (1, 2, 3…). Cada um gera uma tela.
4. Quando uma imagem não agradar, peça ajustes com frases curtas: "menos texto", "aumente os números", "versão escura", "mostre no celular".
5. Salve as imagens de que gostar e me mande aqui, com uma frase dizendo do que gostou. Eu transformo em tela de verdade.

Dica: peça sempre **uma tela por imagem**, em proporção de computador (16:10) ou de celular (9:19,5). Os textos da tela devem vir em português.

---

## Prompt 0: contexto (mande primeiro, com os anexos)

```
Você é um designer sênior de produto especializado em sistemas de gestão (ERP) para restaurantes. Vamos redesenhar o painel de gestão do ERP de uma empresa brasileira de alimentação (cafeteria, almoço, porções, hambúrgueres e salgados). O sistema já existe e funciona. Quero uma interface muito mais organizada, produtiva, fácil de usar e bonita, no computador e no celular (Android). Quem usa: o dono e o gerente geral, que não são técnicos.

Anexei:
- fotos das telas atuais (o "antes");
- as regras e as cores da marca (05-marca-e-regras.md).

Problemas de hoje:
- a tela inicial é só uma lista de links e não mostra o que precisa de atenção;
- o sistema está picado em 8 "aplicativos", cada um com um menu;
- o menu da gestão tem 15 itens soltos, sem grupo;
- as configurações estão espalhadas;
- não há busca geral;
- os avisos são só texto, sem botão de ação;
- os números não têm comparação nem gráfico;
- os formulários são longos;
- as listas não têm filtros salvos nem ação em massa;
- há texto demais e hierarquia fraca.

Direção:
- menu lateral agrupado (Hoje, Vendas e caixa, Cozinha e estoque, Cardápio, Pessoas, Relatórios, Configurações), com Favoritos e Visitados por último;
- tela inicial "Hoje" com números do dia comparados com a semana passada e a lista "Precisa de você", com um botão de ação em cada pendência;
- busca geral com Ctrl+K;
- configurações num lugar só;
- listas padronizadas, com visões salvas, filtros em chips e ação em massa;
- cadastro e edição numa gaveta à direita;
- no celular, barra de baixo com 5 botões (Hoje, Alertas, Buscar, ★, Mais) e cartões no lugar de tabelas;
- gráficos simples (barras e linhas, nunca pizza);
- situação sempre com palavra e cor: verde ok, âmbar atenção, vermelho urgente, azul informação, cinza inativo.

Mantenha a identidade da marca: fundo creme claro, texto marrom café, laranja brasa só para o botão principal e os destaques, cantos arredondados (16 px nos cartões), linhas finas, sombras discretas, letra sem serifa limpa (como Inter), corpo de 15 px. Nada de faixa escura no topo, borda grossa ou cartão dentro de cartão. Use dados de exemplo realistas de uma lanchonete brasileira (R$, nomes como "X-Salada", "Café expresso", "Pão de queijo", mesas, comandas). Todos os textos da tela em português do Brasil.

Antes de desenhar, responda em 10 linhas como você organizaria isso. Depois espere eu pedir cada tela.
```

---

## Prompt 1: Hoje (tela inicial), computador

```
Desenhe a tela inicial "Hoje" no computador (1440x900).
- À esquerda, o menu lateral agrupado, com Favoritos no topo.
- No topo: busca "Buscar ou digitar um comando (Ctrl+K)", o nome da loja, o sino de alertas com número e a foto do usuário.
- Conteúdo:
  (1) linha de 4 números grandes: Vendas de hoje R$ 4.820 (+12% vs. sábado passado), Pedidos 186, Tíquete médio R$ 25,90, Tempo médio de preparo 14 min;
  (2) bloco "Precisa de você", com 5 pendências, cada uma com selo de cor e botão de ação: "Fechamento do Caixa 1 com falta de R$ 20,00 [Conferir]", "2 envelopes para recontar [Recontar]", "Autorização: sangria de R$ 200 [Aprovar]", "Queijo muçarela acaba hoje [Repor]", "Mesa 7 pediu a conta há 35 min [Ver]";
  (3) gráfico de barras das vendas por hora, hoje x mesmo dia da semana passada;
  (4) "Cozinha agora": fila por setor (Chapa 6 pedidos, 12 min; Cafeteria 2, 4 min);
  (5) "Caixas abertos" e "Quem está trabalhando".
- Botões de período: Hoje, Ontem, 7 dias, Mês.
Visual limpo, muito espaço em branco, números em destaque.
```

## Prompt 2: Hoje, celular

```
A mesma tela "Hoje" no celular Android (390x844).
- Topo com a busca (lupa) e o sino.
- Números em 2 colunas.
- "Precisa de você" em cartões empilhados, com o botão de ação grande.
- Ações rápidas em botões grandes: "Tirar item de venda", "Pausar delivery", "Mandar comunicado".
- Barra de baixo fixa com 5 botões: Hoje, Alertas, Buscar, ★ Estoque, Mais.
Tudo alcançável com o polegar.
```

## Prompt 3: busca geral (Ctrl+K)

```
Desenhe a busca geral aberta sobre a tela Hoje (computador). Uma caixa centralizada com o campo "Buscar ou digitar um comando". O texto digitado é "x-sal". Resultados agrupados:
- Produtos: X-Salada, X-Salada Bacon;
- Fichas técnicas: X-Salada;
- Pedidos: Comanda 1245, mesa 4, X-Salada;
- Ações: Novo produto, Tirar X-Salada de venda.
Atalhos de teclado à direita de cada linha e dica de setas e Enter no rodapé.
```

## Prompt 4: lista padrão (Produtos) com a gaveta de edição

```
Desenhe a tela "Produtos" (computador).
- Topo: título, botão principal "Novo produto" e botão secundário "Importar planilha".
- Abas de visões salvas: Todos (128), À venda (112), Fora de venda (16), Sem ficha técnica (5), Margem baixa (8).
- Barra com busca, filtros em chips (Categoria, Setor, Canal) e o botão "Colunas".
- Tabela limpa com foto pequena, nome, categoria, preço, custo, margem (selo de cor), situação (À venda / Fora de venda) e um interruptor "Vende".
- 3 linhas selecionadas mostram uma barra de ação em massa: "3 selecionados: Tirar de venda, Mudar categoria, Ajustar preço, Desfazer".
- À direita, uma gaveta aberta editando o "X-Salada": abas Dados, Preço por canal, Ficha técnica, Foto; campos curtos com um "?" para ajuda; botão "Salvar".
```

## Prompt 5: Produtos no celular

```
A mesma lista de Produtos no celular. Cada produto vira um cartão com foto, nome, preço, margem e o interruptor "Vende". As abas de visões rolam para o lado, a busca fica no topo e há um botão flutuante "+". Ao tocar num produto, abre uma folha de baixo para cima com as abas.
```

## Prompt 6: ficha técnica com revisar antes de salvar

```
Desenhe a edição da ficha técnica do "X-Salada" (computador).
- À esquerda, os ingredientes em linhas editáveis (ingrediente, quantidade, unidade, custo da linha), mais as embalagens.
- À direita, um painel fixo com o custo total, o preço de venda, a margem em % (selo de cor) e o rendimento.
- No rodapé, o botão "Revisar e salvar". Mostre também a tela de revisão: um resumo do que mudou ("Pão: 1 un, era 1 un", "Hambúrguer: 120 g, era 100 g"), com "Alterar" em cada parte e o botão "Salvar a ficha".
```

## Prompt 7: Estoque e Reposição

```
Desenhe a tela "Reposição" (computador). Ela mostra só o que está abaixo do mínimo.
- Abas: Cozinha, Salão.
- Lista com ingrediente, em uso, guardado, mínimo, dias até acabar (selo vermelho ou âmbar), fornecedor, sugestão "Pedir 5 kg" e o botão "Gerar pedido de compra" (em massa para os selecionados).
- No topo, 3 números: Itens em falta 4, Acabam em 2 dias 7, Valor sugerido de compra R$ 1.260.
```

## Prompt 8: Fechamentos do caixa e Cofre

```
Desenhe "Fechamentos do caixa" (computador).
- Abas: Para conferir (2), Todos.
- Lista com terminal, operador, data, esperado, contado e diferença (selo: "Sem diferença" verde, "Falta R$ 20,00" vermelho).
- Gaveta à direita com o relatório do fechamento:
  - dinheiro na gaveta;
  - recebido por forma (Dinheiro, Pix, Débito Visa, Crédito Master);
  - sangrias com o envelope;
  - estornos e descontos com quem autorizou;
  - campo "Justificativa" e botão "Conferir o fechamento".
- Mostre também o bloco "Caixas abertos agora", com o botão "Contagem surpresa".
```

## Prompt 9: Configurações num lugar só

```
Desenhe "Configurações" (computador).
- À esquerda, uma lista de seções: Loja e horários, Caixa, Cozinha e previsão, Cardápio e site, Pessoas e cargos, Avisos. Em cima dela, uma busca "Buscar configuração".
- Seção "Caixa" aberta, em blocos de duas colunas: título e explicação curta à esquerda, campos à direita. Blocos:
  - Limite da gaveta R$ 500,00;
  - Tolerância do fechamento R$ 2,00;
  - Lista do início do turno (itens);
  - Terminais (Caixa 1, Caixa 2);
  - Desconto de funcionário 15%.
- Barra fixa de "Alterações não salvas: Descartar / Salvar" no rodapé.
```

## Prompt 10: Funcionários e cargos

```
Desenhe "Funcionários" (computador).
- Lista com foto, nome, cargos (pílulas), situação (Ativo, Bloqueado, Desligado) e último acesso.
- Gaveta à direita da pessoa: dados, cargos por loja, código da cozinha, botões "Redefinir senha" e "Desligar".
- Aba "Cargos": uma tabela de permissões em linguagem simples (linhas como "Marcar Pago", "Ver financeiro", "Conferir fechamento"; colunas Dono, Gerente geral, Supervisor, Caixa, Atendente, Cozinha), com marcas de "pode" e "não pode".
```

## Prompt 11: Relatório de vendas

```
Desenhe "Relatórios > Vendas" (computador).
- Botões de período (Hoje, Ontem, 7 dias, Mês, Personalizado) e "comparar com o período anterior".
- 4 números com variação %.
- Gráfico de linhas, este período x anterior.
- Barras horizontais "Mais vendidos" e "Margem por categoria".
- Tabela por canal (Salão, Balcão, Retirada, Delivery próprio, iFood).
- Botões "Baixar planilha" e "Imprimir".
Tocar num número abre o detalhe.
```

## Prompt 12: Central de alertas no celular

```
Desenhe "Alertas" no celular.
- Abas: Urgentes, Todos, Resolvidos.
- Cada alerta é um cartão com ícone, título curto, quando aconteceu, selo de cor e um botão de ação grande ("Conferir", "Aprovar", "Recontar", "Repor").
- Deslizar marca como resolvido.
- Barra de baixo igual à da tela Hoje.
```

## Prompt 13: modo escuro

```
Refaça a tela Hoje do computador em modo escuro, mantendo a marca: fundo marrom muito escuro (#1b1411), superfícies #221915, texto creme (#f6eadb) e o laranja brasa (#e77019) só nos destaques.
```
