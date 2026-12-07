# Frente: novo layout da gestão (iniciada em 06/12/2026)

Pedido do responsável: "Vamos melhorar o layout da gestão… fazer o melhor, não importa o quanto custe".
O fluxo é o seguinte:
1. Fizemos o diagnóstico e a pesquisa (`01` a `05`, os mesmos arquivos do zip enviado).
2. O responsável gera as telas no ChatGPT com os prompts de `04-prompts-chatgpt.md`.
3. As telas aprovadas viram uma decisão nova, que atualiza a decisão 0028 (visual Balcão), e são construídas em partes.

## Telas recebidas
- **`hoje-computador-v1.png`:** primeira versão. Os ajustes pedidos foram tirar a sorveteria, mostrar as horas futuras só com a barra da semana passada e incluir o número "À venda".
- **`hoje-computador-v2.png`:** com os ajustes. **Base aprovada da tela inicial no computador.**
- **`hoje-celular-v1.png` e `hoje-celular-v1.html`:** versão do celular, com protótipo clicável gerado pelo ChatGPT. Os ajustes sugeridos estão na conversa de 06/12.
- **`hoje-celular-v2.png` e `hoje-celular-v2.html`:** "Precisa de você" vem antes das ações e em linhas compactas, com "Ver todas (5)". **Aprovada.**
- **`busca-computador-v1.png`:** busca geral (Ctrl+K) com resultados por grupo, atalhos Alt+1 a 6 e dica de setas e Enter. **Aprovada.**
- **`produtos-computador-v1.png`:** lista padrão com visões salvas, ação em massa e gaveta de edição. Ajustes pedidos: a coluna Situação repetia o interruptor "Vende"; "Salvar" deve ser o botão forte da gaveta; o menu recolhido deve ser o mesmo da tela Hoje, com botão para abrir.
- **`produtos-computador-v2.png`:** ajustes feitos: sem a coluna Situação, Salvar em laranja, menu recolhido com botão para abrir. **Aprovada.** Regra: com a gaveta fechada, "Novo produto" volta a ser o botão laranja.
- **`produtos-celular-v1.png`, `produtos-celular-gaveta-v1.png` e `produtos-previa.html`:** cartões com o interruptor "Vende", botão "+" flutuante e folha de baixo para cima. **Aprovadas.** Detalhe para a construção: deixar espaço no fim da lista para o "+" não cobrir o último interruptor.
- **`ficha-edicao-v1.png` e `ficha-revisao-v1.png`:** edição com o custo ao vivo e revisão antes de salvar, que mostra a variação do custo e da margem. **Aprovadas**, com dois ajustes: a revisão mostra só o que mudou ("4 itens sem mudança" recolhido) e avisa que a ficha nova vale para os pedidos a partir de agora (receita versionada).
- **`reposicao-v1.png`:** só o que está abaixo do mínimo, com em uso e guardado (RC-09), dias até acabar, fornecedor, sugestão com valor e "Gerar pedido de compra" em massa. **Aprovada.** Na construção, os itens selecionados de fornecedores diferentes geram um pedido por fornecedor ("Gerar 2 pedidos de compra").
- **`fechamentos-v1.png`:** lista com esperado, contado e diferença, e o relatório na gaveta (a conta 150 + 670 − 200 = 620 bate), com caixas abertos embaixo. **Aprovada.** Na construção:
  - um botão "Contagem surpresa" em cada caixa aberto;
  - o envelope do fechamento junto com os das sangrias;
  - a situação da recontagem de cada envelope;
  - "Para conferir" como aba inicial.
- **`configuracoes-caixa-v1.png`:** configurações num lugar só, com busca, seções e blocos de título e explicação mais campo, e a barra "Alterações não salvas". **Aprovada.** Na construção:
  - para o gerente, o desconto de funcionário aparece só para leitura ("só o dono ou o administrador muda");
  - os terminais ganham "Novo terminal" e "Desativar";
  - mudar a tolerância avisa que o dono será alertado.
- **`funcionarios-v1.png`:** lista com foto, cargos em pílula, situação e último acesso, e a gaveta da pessoa. **Aprovada.**
- **`cargos-v1.png`:** o formato da tabela "Pode / Não pode" está **aprovado**, mas os valores da imagem estão **errados**. A tela mostra a matriz real (`permissoes.ts`, decisão 0011), só para leitura:
  - só o caixa marca Pago;
  - o gerente geral não vê o financeiro do mês;
  - só a cozinha marca pronto.
- **`relatorio-vendas-v1.png` e `relatorio-vendas-previa.html`:** período, comparação, linha por dia, mais vendidos, margem por categoria e vendas por canal. **Aprovada.** Pela decisão 0041, os dois sócios veem tudo; o cargo `gerente` (não sócio) fica sem "Mês", "Personalizado" e "Lucro bruto".
- **`alertas-celular-v1.png` e `alertas-celular-previa.html`:** abas Urgentes, Todos e Resolvidos, cartões com selo e um botão de ação, deslizar para resolver com "Desfazer", e a barra de baixo igual à da tela Hoje. **Aprovada, com 5 ajustes na construção:**
  1. Deslizar resolve só os alertas de aviso (estoque recebido, mesa atendida). Os que mexem com dinheiro ou autorização (diferença no caixa, sangria, envelopes) só saem da lista quando a ação é feita: conferir, aprovar ou recontar. Para esses, o cartão não desliza.
  2. A aprovação mostra quanto tempo falta para vencer (10 min) e some da lista sozinha quando vence.
  3. Em Resolvidos, cada cartão mostra quem resolveu e quando; nada é apagado.
  4. O número da aba Todos conta só os alertas em aberto, para bater com o "5 em aberto".
  5. Só o primeiro cartão tem o botão laranja, como na prévia.
- **`hoje-computador-escuro-v1.webp`:** a tela Hoje no modo escuro, com as cores da marca. **Aprovada, com 2 ajustes:**
  1. O item ativo do menu ("Hoje") usa um fundo marrom suave, e não um laranja forte, para manter um só destaque laranja por tela.
  2. Os selos (Urgente, Atenção, Aberto) e o texto de apoio passam na conferência de contraste (WCAG AA) nos dois modos.

**Todas as telas estão revisadas (07/12/2026).** Próximo passo: a decisão nova que atualiza a 0028 e a construção em partes, começando pela tela Hoje.
