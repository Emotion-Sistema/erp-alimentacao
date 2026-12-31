# 0042: layout novo da gestão (menu agrupado, tela Hoje e 4 modelos de tela)

- Data: 07/12/2026
- Status: aceita (plano aprovado pelo responsável com "ok" em 07/12/2026; partes 1 a 7 construídas; parte 8 construída em 07/12/2026; parte 9 construída em 07/12/2026; parte 10 construída em 07/12/2026, em revisão, sem o lucro bruto e a margem, que esperam a regra do custo; parte 11a, os cadastros, construída em 07/12/2026, em revisão; parte 11b, as outras listas, construída em 07/12/2026, em revisão; parte 12a, os aplicativos do caixa e do motoboy, construída em 07/12/2026, em revisão; parte 12b, atendente, cozinha e as telas sem casca, construída em 07/12/2026, em revisão; telas faltantes da conferência final (Histórico, o pedido na gaveta, Autorizações e /gestao) construídas em 08/12/2026, em revisão)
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
   salão, o do salão). O supervisor, sem favorito, fica com o **Novo pedido** (ele lança pelo celular). Mais abre o menu agrupado em tela cheia. Alertas leva à central de alertas e Buscar
   abre a busca geral (parte 3; na parte 1 levavam aos avisos e ao Histórico). Alvos de 48 px no celular e de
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

## Inventário das telas (`apps/gestao/app/**/page.tsx`; eram 52, a parte 8 somou a 53, a parte 10, a 54, a E21 parte 2, a 55, a E21 parte 4, a 56 e a 57, a E21 parte 3, a 58, a E20, a 59, e a E24, a 60; a E25.7, a 65, e a E27 parte 2, a 66)
Cada tela tem uma parte e um modelo. "Sem casca" = tela fora do menu (entrada, segundo fator, tablet da
estação): recebe só a identidade nova, sem menu (parte 12b, `sem-casca.css`).

| # | Endereço | Tela | Parte | Modelo |
|---|---|---|---|---|
| 1 | `/` | Hoje (lançador para os outros cargos) | 2 | Painel |
| 2 | `/ajustes-do-caixa` | Ajustes do caixa (leva a `/configuracoes`, seção Caixa) | 8 | Configurações (endereço antigo, redireciona) |
| 3 | `/alteracoes` | Alterações de pedidos | 11 | Lista padrão |
| 4 | `/atendimento` | Mesas (atendente) | 12 | Aplicativo de função (atendente) |
| 5 | `/atendimento/novo-pedido` | Novo pedido | 12 | Aplicativo de função (atendente) |
| 6 | `/atendimento/pedidos` | Meus pedidos | 12 | Aplicativo de função (atendente) |
| 7 | `/auditoria` | Auditoria | 11 | Lista padrão + gaveta |
| 8 | `/autorizacoes` | Autorizações (abas Esperando, Respondidos e Todos; telas faltantes) | 3 | Lista padrão (cartões com ação) |
| 9 | `/avisos` | Alertas (central de alertas; antes "Todos os avisos") | 3 | Lista padrão (cartões com ação) |
| 10 | `/cadastros/adicionais` | Adicionais | 11 | Lista padrão + gaveta |
| 11 | `/cadastros/categorias` | Categorias | 11 | Lista padrão + gaveta |
| 12 | `/cadastros/embalagens` | Embalagens | 11 | Lista padrão + gaveta |
| 13 | `/cadastros/fichas/[id]` | Ficha técnica aberta | 5 | Gaveta (edição na própria página, com revisão antes de salvar) |
| 14 | `/cadastros/fichas` | Fichas técnicas | 5 | Lista padrão |
| 15 | `/cadastros/fornecedores` | Fornecedores | 11 | Lista padrão + gaveta |
| 16 | `/cadastros/horarios` | Horários de venda (leva a `/configuracoes`, seção Loja e horários) | 8 | Configurações (endereço antigo, redireciona) |
| 17 | `/cadastros/importar` | Importar planilha | 11 | Gaveta |
| 18 | `/cadastros` | Ingredientes | 11 | Lista padrão + gaveta |
| 19 | `/cadastros/produtos` | Produtos | 4 | Lista padrão + gaveta |
| 20 | `/cadastros/tipos-producao` | Tipos de produção (leva a `/configuracoes`, seção Cozinha e previsão) | 8 | Configurações (endereço antigo, redireciona) |
| 21 | `/caixa/funcionario` | Conta do funcionário | 12 | Aplicativo de função (caixa) |
| 22 | `/caixa/mesas` | Mapa de mesas do caixa | 12 | Aplicativo de função (caixa) |
| 23 | `/caixa/motoboys` | Motoboys (fila de expedição e motoboys no turno; E29, decisão 0073) | 12 | Aplicativo de função (caixa), lista padrão |
| 24 | `/caixa` | Início do turno | 12 | Aplicativo de função (caixa) |
| 25 | `/caixa/receber` | Receber | 12 | Aplicativo de função (caixa) |
| 26 | `/clube` | Clube E-MOTION | 11 | Lista padrão + gaveta |
| 27 | `/cofre` | Cofre | 7 | Lista padrão + gaveta |
| 28 | `/comunicados` | Comunicados | 11 | Lista padrão + gaveta |
| 29 | `/consumo-funcionarios` | Consumo dos funcionários | 10 | Painel |
| 30 | `/empresas` | Empresas (orçamentos do site) | 11 | Lista padrão + gaveta |
| 31 | `/entrar` | Entrada | 12 | Sem casca |
| 32 | `/entregas` | Minhas entregas (saídas do motoboy; E29, decisão 0073) | 12 | Aplicativo de função (motoboy), celular |
| 33 | `/estacao` | Tablet da estação | 12 | Sem casca (aplicativo de função da cozinha) |
| 34 | `/estacoes` | Estações (leva a `/configuracoes`, seção Cozinha e previsão) | 8 | Configurações (endereço antigo, redireciona) |
| 35 | `/estoque/compras` | Compras do estoque (Reposição e Entradas) | 6 | Lista padrão (+ gaveta da entrada e dos pedidos) |
| 36 | `/estoque/custos` | Custos do estoque | 10 | Painel |
| 37 | `/estoque/materiais` | Compras de materiais | 11 | Lista padrão |
| 38 | `/estoque` | Estoque da cozinha | 6 | Lista padrão + gaveta |
| 39 | `/estoque/salao` | Estoque do salão | 6 | Lista padrão + gaveta |
| 40 | `/fechamentos-do-caixa` | Fechamentos do caixa | 7 | Lista padrão + gaveta |
| 41 | `/financeiro/contabil` | Pacote contábil | 11 | Lista padrão |
| 42 | `/financeiro/faturamento` | Faturamento | 10 | Painel |
| 43 | `/financeiro` | Contas | 11 | Lista padrão |
| 44 | `/funcionarios` | Funcionários (abas Funcionários e Cargos; `?aba=cargos` abre na tabela de cargos) | 9 | Lista padrão + gaveta |
| 45 | `/gestao` | Resumo da Gestão (leva à tela Hoje, `/`; entrada do atalho instalado da Gestão) | 2 | Painel (absorvida pela tela Hoje; endereço antigo, redireciona) |
| 46 | `/historico/[id]` | Pedido (linha do tempo; leva a `/historico?pedido=N`, a lista com a gaveta do pedido aberta) | 3 | Gaveta (endereço antigo, redireciona) |
| 47 | `/historico` | Histórico de pedidos (busca; o pedido abre na gaveta, `?pedido=`) | 3 | Lista padrão + gaveta |
| 48 | `/minha-conta` | Minha conta | 11 | Configurações (da pessoa) |
| 49 | `/producao` | Produção | 12 | Aplicativo de função (cozinha), painel |
| 50 | `/segundo-fator` | Segundo fator | 12 | Sem casca |
| 51 | `/site/precos` | Preços no site (leva a `/configuracoes`, seção Cardápio e site) | 8 | Configurações (endereço antigo, redireciona) |
| 52 | `/turnos` | Turnos (leva a `/configuracoes`, seção Loja e horários) | 8 | Configurações (endereço antigo, redireciona) |
| 53 | `/configuracoes` | Configurações (a tela única, com as seções Caixa, Loja e horários, Cozinha e previsão, Cardápio e site e, desde a E20, Nota fiscal) | 8 | Configurações |
| 54 | `/relatorios/vendas` | Relatório de vendas | 10 | Painel |
| 55 | `/estoque/sorvete` | Potes de sorvete (60 Sabores; E21 parte 2, decisão 0045) | 6 | Lista padrão + gaveta |
| 56 | `/convenios` | Convênios de empresas (convênio de almoço; E21 parte 4, decisão 0047) | 11 | Lista padrão + gaveta |
| 57 | `/financeiro/faturas` | Faturas das empresas (conta a receber dos convênios; E21 parte 4, decisão 0047) | 11 | Lista padrão + gaveta |
| 58 | `/estoque/sorvete/dia` | Fechamento da sorveteria (60 Sabores; E21 parte 3, decisão 0046) | 8 | Configurações (um formulário só, com revisão antes de gravar) |
| 59 | `/notas-fiscais` | Notas fiscais (núcleo fiscal com emissor simulado; E20 parte 1, decisão 0048) | 11 | Lista padrão + gaveta |
| 60 | `/treino` | Meu treino (o roteiro do cargo e quem já fez; SÓ no ambiente de treino, fora dele a página não existe; E24, decisão 0050) | 11 | Configurações (da pessoa, como Minha conta) |
| 61 | `/site` | Conteúdo do site (painel do site: as páginas e a aba Fotos, a biblioteca; E25.4, decisão 0052) | 11 | Lista padrão + gaveta (Nova página) |
| 62 | `/site/[chave]` | Página do site aberta (os campos do modelo, rascunho, prévia, conferência antes de publicar e histórico; E25.4, decisão 0052) | 11 | Gaveta (edição na própria página, com conferência antes de publicar) |
| 63 | `/site/almoco` | Almoço da semana (os pratos do almoço de cada dia, hoje e 13 dias à frente; o site mostra na hora; E25.5, decisão 0054) | 11 | Lista padrão + gaveta (o dia) |
| 64 | `/site/equipe` | Equipe no site (os funcionários ativos e a autorização de imagem de cada um; aba Texto da autorização; E25.6, decisão 0055) | 11 | Lista padrão + gaveta (a pessoa) |
| 65 | `/site/visitas` | Visitas do site (medição própria sem cookies: páginas, origens, toques nos contatos, orçamentos e visitas por dia; E25.7, decisão 0056) | 11 | Painel (tabelas do período) |
| 66 | `/devolucoes-online` | Devoluções online (o dinheiro da loja online que volta ao cliente pelo provedor: na fila, com falha e devolvidas; "Tentar de novo" e "Cancelar pedido online"; E27 parte 2, decisão 0058) | 11 | Lista padrão + gaveta (a devolução; o cancelamento) |
| 67 | `/minha-conta/loja-online` | Ligar minha conta da loja online (o código de uso único do desconto de funcionário na loja online; decisão 0061) | 11 | Configurações (da pessoa, como Minha conta) |
| 68 | `/clube/entradas` | Clube: para conferir (a entrada no Clube que bateu com outra conta, liberar ou recusar, decisão 0072, H44; e, desde 24/12/2026, a alteração do endereço ou do telefone de um membro que bateu, "Está certo" ou "Tirar do Clube"; o critério e a conta, sem dado pessoal além do nome e do e-mail mascarado) | 11 | Lista padrão + gaveta (a entrada ou a alteração) |
| 69 | `/clube/membros` | Clube: membros (a aba dos sócios, só consulta: a lista dos membros do Clube, inclusive quem saiu, e a ficha de cada um com compras, pontos e carrinhos que não viraram compra; nunca o CPF nem as alergias; cada abertura na auditoria; decisão 0072, parte 7) | 11 | Lista padrão + gaveta (a ficha) |
| 70 | `/financeiro/motoboys` | A pagar aos motoboys (o que a casa deve aos motoboys pelas prestações de contas fechadas no caixa, só leitura; E29 parte 3, decisão 0073) | 11 | Painel (tabelas do período) |
| 71 | `/liberar-aparelho` | Liberar este aparelho (o endereço que o QR de liberação abre no aparelho novo; o código vem depois do #, sem sessão; decisão 0075) | 12 | Sem casca |
| 72 | `/imprimir-senha` | Imprimir senha (o papel da senha do balcão em 80 mm, com o QR do Acompanhe; abre pelo botão "Imprimir senha" do pedido e da conta no caixa; plano da senha para todos, PR 9, decisão 0077) | 12 | Sem casca (página de impressão) |
| 73 | `/calculadoras` | Calculadoras (as 16 do RC-16 por assunto, cada uma com a conta feita, de onde vieram os números e a marca "Simulação"; só as que o cargo vê; a pronta abre na gaveta: o conversor de unidades e embalagens; E32 PR 1, decisão 0083) | 11 | Painel + gaveta (a calculadora) |
| 74 | `/relatorios/paineis` | Painéis (os indicadores do RC-16 com o filtro de período e de canal; todo número abre a lista que o forma, numa gaveta; o que cada cargo vê segue a H1; E33, decisão 0081) | 10 | Painel |
| 75 | `/financeiro/contas-a-pagar` | Contas a pagar (a agenda: a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar, pagas e canceladas; lançar e mudar a conta, aprovar, registrar e estornar o pagamento, anexos e histórico, na gaveta; E30 PR 5, decisão 0079) | 11 | Lista padrão + gaveta |
| 76 | `/financeiro/despesas-fixas` | Despesas fixas (o modelo de cada despesa de todo mês, com o rateio entre cozinha, cafeteria e delivery e o "repetir todo mês"; lançar e mudar, aprovar, lançar a conta de um mês, as contas e o histórico, na gaveta; E30 PR 7b, decisão 0079) | 11 | Lista padrão + gaveta |
| 77 | `/financeiro/socios` | Movimento dos sócios (aporte, retirada e pró-labore, sempre com o sócio, o valor, o dia e a conta do financeiro ou a conta a pagar que o sócio pagou; os totais por sócio e por tipo sem os estornados; lançar e estornar com motivo, na gaveta; só os sócios e o programador; E30 PR 9b, decisão 0079) | 11 | Lista padrão + gaveta |
| 78 | `/financeiro/valores-a-receber` | Valores a receber (aba Agenda: o que cai em cada dia e em cada forma, bruto, taxa e líquido, o que está sem taxa à parte e em destaque, o que o sistema ainda está calculando, as faturas das empresas e a conta dos funcionários; aba Taxas do cartão: o cadastro manual em versões, na gaveta com o histórico; E30 PR 12, decisão 0079) | 11 | Painel + lista padrão com gaveta (as taxas) |
| 79 | `/financeiro/resultado` | Resultado do mês (quanto a casa ganhou ou perdeu no mês, por competência ou por caixa, por frente: cozinha, cafeteria, delivery e comum; receitas, custo das vendas, despesas pelo plano de contas, resultado da operação, pró-labore e investimentos abaixo dele; a sorveteria à parte; todo número abre a origem numa gaveta; E30 PR 18, decisão 0079) | 11 | Painel + gaveta (a origem) |
| 80 | `/financeiro/conciliacao` | Conciliação do extrato (duas colunas, o extrato e o sistema; as sugestões e o "confirmar os exatos"; conciliar um par, N para 1, e desfazer com motivo; as divergências, inclusive "sem extrato para conferir"; os depósitos do cofre do período; o saldo que o banco informou; importar o extrato em OFX ou CSV, cadastrar o modelo de colunas do CSV e estornar uma importação, na gaveta; E30 PR 15, decisão 0079) | 11 | Painel + gaveta (a linha, os exatos, a importação) |

Telas desenhadas que ainda não existem (Cargos, Relatório de vendas, Busca geral, a tela única de
Configurações) nascem nas partes 3, 8, 9 e 10, já nos modelos. Cargos (parte 9) nasceu como aba de `/funcionarios`, sem
endereço novo.

## Parte 2: a tela Hoje (o que foi decidido na construção, 07/12/2026)
Tudo vem do banco, montado no servidor por `painelDeHoje` (`packages/dominio/src/painel-hoje.ts`). Cada
bloco só é lido se o cargo ativo tem a ação da matriz que **já protege aquele dado** na tela de origem; o
bloco que o cargo não pode ver nem é consultado (volta nulo). Não há rota de API nova: a página é do
servidor e chama o domínio.

| Bloco | Ação da matriz | De onde vem a regra |
|---|---|---|
| Vendas, tíquete médio e gráfico (Hoje, Ontem, 7 dias) | `caixa.fechamentos_ver` | O movimento do dia em dinheiro já é desta ação (Fechamentos do caixa, Resumo do dia; decisões 0039 e 0041). O gerente tem; o supervisor, não. |
| Período "Mês" e qualquer número do mês | `faturamento.ver` | Faturamento do mês é financeiro (decisão 0041): sócios, administrador e financeiro. O botão nem aparece; pedir pelo endereço é recusado e fica na auditoria. |
| Pedidos (quantidade) | `pedidos.ver_todos` | Histórico de pedidos. O supervisor conta só os do salão, como no Histórico (RC-17). |
| Tempo médio de preparo, "À venda X de Y", Cozinha agora | `producao.ver` | Tela Produção (o que está à venda é o `painelDeVenda`, RC-09). |
| Caixas abertos | `caixa.fechamentos_ver` | Seção "Caixas abertos agora" dos Fechamentos. |
| Quem está trabalhando | `usuarios.ver` | Funcionários. |
| Autorização no "Precisa de você", com o valor (ex.: "Sangria de R$ 20,00") | `caixa.autorizar` | Autorizações: quem aprova precisa ver o valor e já o vê lá. |
| A tela inteira | menu agrupado (sócios, administrador, gerente, supervisor) | Os outros cargos são recusados (auditoria `painel.hoje`). |

1. **Vendas** = o valor dos itens enviados para a produção no período, pelo preço aplicado no envio (as
   mesmas linhas que a conta do caixa soma), já sem os itens cancelados; **sem a taxa de serviço e antes de
   descontos**. Pedido cancelado não conta. A hora da venda é a do envio, no fuso da loja
   (`unidade.fuso_horario`, São Paulo). Tíquete médio = vendas ÷ pedidos, em centavos inteiros. A tela diz
   isso numa linha embaixo dos números. *Hipótese a confirmar com o responsável:* se ele preferir "vendas"
   como o recebido no caixa (pagamentos), troca-se só a consulta.
2. **Comparação com o período anterior equivalente:** Hoje (até agora) contra o mesmo dia da semana passada
   até a mesma hora; Ontem contra o mesmo dia da semana anterior; 7 dias contra os 7 dias antes; Mês (do dia
   1 até agora) contra o mesmo trecho do mês passado. No gráfico de Hoje, as horas que ainda não chegaram
   mostram só a barra da semana passada. Hoje e Ontem: por hora; 7 dias e Mês: por dia.
3. **Tempo médio de preparo:** de cada envio à cozinha (ticket) até o último item dele ficar pronto (o
   primeiro "Pronto" não desfeito), só dos tickets com tudo pronto.
4. **"Precisa de você"**, cada item só para quem tem a ação da tela de destino, urgentes primeiro, até 3 de
   cada tipo (o resto vira uma linha "Mais N"): fechamentos para conferir (`caixa.fechamentos_ver` e
   `caixa.conferir` → Fechamentos do caixa), itens do estoque esgotados ou abaixo do mínimo de emergência e
   o total para repor (`compras.gerenciar` → Compras do estoque), envelopes para recontar (só a quantidade,
   nunca o valor: a recontagem é cega → Cofre), autorizações do caixa esperando (`caixa.autorizar` →
   Autorizações; o botão diz "Aprovar" para quem aprova e "Ver" para os outros) e alertas urgentes ainda não
   vistos (→ Todos os avisos; o da diferença do fechamento e o do pedido de autorização não se repetem).
   Lista vazia: "Tudo em dia". Só o primeiro botão é o laranja.
5. **Ações rápidas (só no celular):** só telas que já existem e que o cargo abre, no máximo 3: Pausar venda
   (Horários de venda), Mandar comunicado, Novo pedido, Contar um caixa (Fechamentos). "Tirar item de
   venda" do desenho não entrou: o "acabou" é só da cozinha (`producao.sensivel`).
6. **Gráfico:** barras simples em CSS (sem biblioteca), com legenda, valor ao passar o mouse e uma tabela
   para leitor de tela. Cores novas `--grafico-atual` (laranja da marca) e `--grafico-anterior` (cinza
   quente) no `tema.css`, claro e escuro, com contraste de 3:1 ou mais sobre o cartão (teste).
7. **Celular:** números em 2 colunas, "Precisa de você" em linhas com botão de 48 px, ações rápidas. O topo
   não corta mais o cargo ("Sócio investid…"): no celular o nome da pessoa sai do topo (fica no botão da
   conta) e a pílula do cargo fica inteira.
8. **Dados fictícios:** `pnpm banco:semente` (`semente-cli.ts`) cria, só no desenvolvimento, vendas de hoje e
   do mesmo dia da semana passada com tempos de preparo, um fechamento para conferir com o envelope, um
   caixa aberto e o queijo abaixo do mínimo (`semente-movimento.ts`). Os testes automáticos usam só `semear`.
   Os pedidos de exemplo ficam entregues e **sem fechar** (sem pagamento inventado; só o caixa marca Pago).
   **Trava:** além do `NODE_ENV`, o movimento só roda em banco `..._teste` ou em banco de desenvolvimento
   (`erp` ou `..._dev`) que tenha apenas os usuários fictícios da semente. A homologação e a produção também
   usam o banco `erp`, mas têm gente de verdade: ali o comando avisa e não cria nada.
9. **Desempenho:** as somas do período (totais e gráfico) saem numa consulta só, com os cancelamentos somados
   uma vez por item; os blocos são lidos ao mesmo tempo; índice parcial novo (migração 0056).

### Critério de aceite e evidência (parte 2)
- **O supervisor não vê valores de vendas nem de caixa; vê só o valor da autorização que ele mesmo pode
  aprovar** (a mesma linha que ele vê em Autorizações).
- `packages/dominio/testes/painel-hoje.teste.ts` (PostgreSQL real): somas e comparação nos 4 períodos,
  pedido e item cancelados fora, fuso de São Paulo (virada do dia e hora da venda), período sem venda,
  caminho real (abrir, lançar, enviar, Pronto), pendências por cargo, o gerente sem o Mês (recusa na
  auditoria), o supervisor (numa loja com vendas, fechamento com falta, caixa aberto e autorização
  pendente) recebendo como único "R$" o da autorização que ele aprova, e os cargos de função recusados.
- `packages/dominio/testes/semente-movimento.teste.ts`: a trava do movimento de exemplo.
- Migração 0056 (índice parcial `pedido_rodada (enviada_em) WHERE estado = 'enviada'`, usado pelas
  somas do período) aplicada, revertida e aplicada de novo.
- `packages/interface/testes/situacoes.teste.ts`: contraste das cores do gráfico nos dois modos.
- Testes de tela `hoje.spec.ts` (sócio investidor, sócio gerente, gerente, supervisor, celular e caixa),
  `cascas.spec.ts`, `cargos.spec.ts`, `menu-agrupado.spec.ts`, `trilho.spec.ts`, `tela-cheia.spec.ts` e a
  suíte inteira.
- Fotos antes e depois da tela Hoje (computador 1440, tablet 1280 e celular 390; claro e escuro; sócio
  investidor e gerente): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-do-layout.spec.ts -g "tela Hoje"`.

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

## Parte 3: central de alertas e busca geral (07/12/2026)
Pedido aprovado pelo responsável, com os ajustes da tela `alertas-celular-v1` e da `busca-computador-v1`.

### Central de alertas (`/avisos`, o mesmo endereço; o item do menu passa a se chamar "Alertas")
1. **Fonte:** os avisos e alertas que já chegam a cada pessoa (tabelas `aviso` e `aviso_destino`, a mesma caixa
   do sino, decisão 0013), mais um cartão do Cofre com os envelopes que esperam recontagem (sem valor: a
   recontagem é cega). Domínio: `packages/dominio/src/central-de-alertas.ts`; catálogo de cada tipo (ícone,
   título curto, botão e tela de destino) em `central-de-alertas-comum.ts`. Rota `GET /api/avisos/central`.
2. **Quem vê:** o aviso continua nascendo para cargos; além disso, **cada alerta e cada botão só aparecem se o
   cargo ativo tem as ações que a tela de destino confere no servidor** (ex.: a diferença no fechamento pede
   `caixa.fechamentos_ver` e `caixa.conferir`; o supervisor não vê, mesmo que o aviso tenha nascido para ele).
   O estoque leva à tela da área do aviso (cozinha ou salão). Tipo sem tela de destino (comunicado, tipo novo
   sem regra): aparece sem botão.
3. **Como sai da lista em aberto:**
   - aviso simples (estoque, mesa, cozinha, avisos do caixa que só informam): **"Resolver" ou deslizar** para a
     direita, com **"Desfazer"** logo depois (até 10 minutos; só a própria pessoa);
   - **dinheiro e autorização** (diferença no fechamento, sangria acima do esperado, envelopes para recontar,
     autorização pedida): **só quando a ação é feita** (conferência do fechamento, recontagem do envelope,
     resposta da autorização), com quem fez e quando. Sem deslize e sem "Resolver"; o servidor recusa
     (`resolverAviso` responde "conflito");
   - **dinheiro sem ação no sistema e vigia do caixa** (diferença achada na recontagem de um envelope,
     `caixa.envelope`; na contagem surpresa, `caixa.surpresa`; e os padrões `caixa.diferenca_repetida`,
     `caixa.estorno_rapido` e `caixa.muitos_descontos`): botão **"Dar ciência"**, só para quem tem `caixa.conferir`,
     com justificativa de 10 a 500 letras. Uma ciência por alerta, que vale para todos que o recebem (como a
     conferência do fechamento); grava quem, quando e o texto (tabela `aviso_ciencia`, migração 0058, só inserção) e
     entra na auditoria (`caixa.conferir`, alvo `aviso`). Sem deslize, sem "Resolver" e sem desfazer. Sem ciência,
     vence em 7 dias e aparece em Resolvidos como **"Venceu sem ciência"**, em vermelho, e não aceita mais
     ciência. **Decisão do coordenador (07/12/2026), hipótese reversível**; rota `POST /api/avisos/[id]/ciencia`;
   - comunicado da gerência: "Li e entendi" (sem desfazer).
   Aviso do turno que acabou sem ninguém resolver vira "Venceu" (cinza, só na aba Todos).
   **Quem não vê o alerta na central também não mexe nele pela API:** `resolverAviso`, `desfazerResolucao` e
   `darCiencia` conferem a mesma regra da tela de destino e respondem "não encontrado".
4. **Autorização:** mostra quanto falta para vencer (10 min) e **some** de todas as abas quando vence sem
   resposta (continua na tela Autorizações e no banco).
5. **Abas:** Urgentes (só os urgentes em aberto), Todos (em aberto primeiro, depois resolvidos e vencidos) e
   Resolvidos (com **quem resolveu e quando**, e a justificativa da ciência). **O número da aba Todos e o "N em
   aberto" contam só o que está em aberto.** Só o primeiro cartão tem o botão laranja. Vários itens para repor
   viram um cartão só. A tela abre com os avisos dos últimos 30 dias; **"Ver mais antigos"** (Todos e
   Resolvidos) traz os anteriores, de 100 em 100 (`?antesDe=`), até acabar: nenhum aviso fica sem lugar.
6. **Nada é apagado:** cada "Resolver" e cada "Desfazer" é uma linha nova em `aviso_resolucao` (migração 0057,
   só inserção; vale a última linha da pessoa). A data antiga de `aviso_destino.resolvido_em` continua (só anda
   para a frente) e o sino passa a ler a situação pela última linha. A resolução continua **por pessoa**
   (decisão 0013): o que o gerente resolve continua em aberto para o sócio.
7. **Sino e barra:** o sino do topo vira um link para a central (com o número de alertas novos) e o botão
   Alertas da barra do celular já levava a ela. **O número do sino, o bipe e o "Precisa de você" da tela Hoje
   seguem a mesma regra de tela de destino** (a caixa de avisos do servidor já vem filtrada), e os itens para
   repor contam como um só. O painel que abria no sino saiu; "Ativar avisos no aparelho"
   passou para a central. O bipe, a vibração e o aviso de fim de turno continuam no sino.

### Busca geral (Ctrl+K)
1. Caixa no meio da tela, resultados por grupo, setas, Enter, Alt+1 a 9 e Esc. Abre com Ctrl+K (ou ⌘K) em
   qualquer tela, com o botão "Buscar" do topo (no celular, a lupa, para os aplicativos de função) e com o
   Buscar da barra de baixo do celular. Componente `apps/gestao/app/BuscaGeral.tsx`.
2. Roda no servidor (`GET /api/busca?q=`, `packages/dominio/src/busca-geral.ts`), para qualquer pessoa que
   entrou, com **permissão por grupo de resultado**:
   - telas: as mesmas do menu do cargo (o agrupado ou o do aplicativo de função: o atendente acha Novo pedido, o
     motoboy Minhas entregas, a cozinheira a Produção, o caixa o Início do turno); o nome do aplicativo também é
     procurado;
   - produtos e fichas técnicas: `cadastros.ver`;
   - pedidos e comandas por número ("1245", "pedido 1245", "#1245") ou mesa ("mesa 4", "m4"): a mesma regra do
     Histórico (`buscarPedidos`: o supervisor só o salão, o atendente só os que atendeu);
   - pessoas: `usuarios.ver` (só gente com cargo na unidade; sem login);
   - ações: só as que já existem numa tela e que o cargo pode fazer (Novo produto, Criar ficha técnica, Abrir o
     caixa, Novo pedido, Mandar comunicado, Novo funcionário, Pausar a venda, Contagem surpresa do caixa).
3. **Nenhum resultado leva valor em dinheiro, custo, login ou dado de acesso** (o supervisor não acha valores;
   ninguém acha pela busca: o valor fica na tela de destino, para quem pode).
4. **Limites:** termo de 1 a 60 letras (zod; com 1 letra só, telas e ações), até 5 por grupo e 25 no total, sem
   curinga do usuário no LIKE, e **até 60 buscas por minuto por pessoa** (o mesmo `limitarRequisicoes` da comanda
   pela mesa; acima disso, 429). Vinda de outro site (`sec-fetch-site: cross-site`), recusada, como a central.

### Ajustes junto
- **Tela Hoje, "À venda":** o selo agora é coerente e diz o motivo: "Nada acabando" só quando há produto à
  venda e todos têm ficha técnica; sem ficha, "Sem ficha técnica" (ou "N sem ficha técnica") com a explicação;
  com nada à venda, "Fora do horário" ou "Nada à venda" com o motivo (`seloDoAVenda`).
- **Semente:** a mesma trava do movimento de exemplo (nome do banco e usuários fora da semente) roda antes do
  `semear` no `pnpm banco:semente` (`semearComTrava`). Se ela recusa, o comando **avisa e pula** os dados fictícios
  e o movimento, sem parar o `pnpm dev`; com `NODE_ENV=production`, para com erro.

### Critério de aceite e evidência (parte 3)
- `packages/dominio/testes/central-de-alertas.teste.ts` e `busca-geral.teste.ts` (PostgreSQL real): alertas por
  cargo, resolver grava autor e horário, desfazer só logo depois e só o próprio, dois toques viram uma linha,
  dinheiro não resolve à mão e sai com a conferência, a recontagem ou a resposta, autorização vencida some,
  contagem só do que está em aberto, busca com permissão por grupo (o caixa não acha pessoas, o supervisor não
  acha valores nem Fechamentos), limites do termo, dos resultados e de buscas por minuto.
- `semente-movimento.teste.ts`: a trava da semente com bancos de verdade de outro nome.
- Rotas novas em `matriz-api.teste.ts`; testes de tela `alertas-e-busca.spec.ts` (gerente, supervisor e caixa;
  computador, tablet e celular; Ctrl+K, setas, Enter, Esc, deslizar, Desfazer).
- Migrações 0057 e 0058 aplicadas, revertidas e aplicadas de novo.
- Ciência: sem `caixa.conferir` recusada e registrada; sem justificativa (ou com menos de 10 letras) recusada; com
  tudo certo, gravada com quem, quando e o texto, e na auditoria. Desfazer em comunicado e em alerta de dinheiro:
  conflito.
- Fotos antes e depois da central e da busca (computador 1440, tablet 1280, celular 390; claro e escuro):
  `fotos-parte-3.spec.ts`.

### Pendências da parte 3 (para o responsável decidir)
- A resolução de aviso simples é por pessoa (decisão 0013). Se o responsável preferir que um aviso simples
  resolvido por uma pessoa saia para todos do cargo, é uma mudança de regra. (A ciência, ao contrário, vale para
  todos.)
- "Tirar X de venda" (ação da imagem aprovada da busca) não entrou: a ação existe só na tela da Produção, para a
  cozinheira; entra quando houver a ação por produto fora dela.

## Parte 4: a lista padrão, com Produtos como exemplo (07/12/2026)
Pedido aprovado pelo responsável (imagens `produtos-computador-v2`, `produtos-celular-v1`, `produtos-celular-gaveta-v1`
e `produtos-previa.html`), com o ajuste "Novo produto laranja só com a gaveta fechada; com ela aberta, o forte é o Salvar".

### Componentes comuns (para a parte 11 aplicar às outras listas)
Em `apps/gestao/app/lista-padrao/` (estilo em `lista-padrao.css`, importado no layout raiz). API e receita em
`docs/visual-balcao.md` ("Lista padrão: os componentes") e na skill `tela-da-gestao`. Nenhum tem regra: a tela diz as
visões, os filtros, as colunas e as ações, e o servidor confere tudo de novo.
- `TopoDaLista`, `AbasDeVisoes` (visões salvas com contagem; setas, Home e End; no celular rolam para o lado),
  `BarraDaLista` com `BuscaDaLista`, `ChipDeFiltro` e `BotaoColunas` (menus sem `<input>`), `TabelaPadrao` (ordenação
  por coluna com `aria-sort`, seleção com caixas de papel "checkbox", a linha abre a gaveta), `CartoesDaLista` (celular),
  `BarraDeSelecao` ("N selecionados: ações… Desfazer"), `Paginacao`, `Interruptor`, `EstadoDaLista` (carregando, erro
  com "Tentar de novo", vazio com o próximo passo), `BotaoFlutuante` ("+" do celular, com espaço no fim da lista),
  `AbasDaGaveta` e `PainelDaAba`, `MenuDeEscolha`, `ordenarLinhas`, `usarCelular` e `usarPreferenciaDaLista`.
- **Preferências da lista** (colunas, visão escolhida e ordem): **no navegador, por pessoa** (`erp.lista.<lista>.<usuário>`,
  com try/catch; sem armazenamento a lista funciona e só não lembra). Escolha da construção: é conveniência de tela, não
  regra nem dado da empresa, e não pede migração; a decisão de guardar favoritos no banco (item 3) continua para o menu.
- **Gaveta:** a `JanelaModal` ganhou `tituloVisivel` (o alto da gaveta, ex.: foto e nome; o nome da janela para o leitor
  de tela continua o mesmo), `rodape` (Cancelar e o Salvar fixos embaixo) e `className` (`lp-gaveta`: fundo quase
  transparente no computador; **no celular, folha que sobe de baixo**, 92% da altura, com a alça).
- **Ajuda recolhida (decisão 0012 continua):** dentro de `<AjudaRecolhida>` (`Campo.tsx`), cada campo mostra um "?" ao
  lado do rótulo; ele abre a explicação e o exemplo. A explicação **continua existindo e ligada ao campo** por
  `aria-describedby` (o teste `ajuda-nos-campos` confere). Fora da gaveta nada muda.

### Produtos
1. **Visões:** Todos, À venda, Fora de venda, Sem ficha técnica e Margem baixa, com a contagem já com os filtros e a busca.
   Regra única em `packages/dominio/src/lista-de-produtos-comum.ts` (`naVisao`, `contarVisoes`):
   - **À venda / Fora de venda** = a situação de venda **agora** (RC-09: `calcularDisponibilidade`, a mesma conta do
     cardápio, da Produção e do "À venda X de Y" da tela Hoje: estoque pela ficha, "acabou" da cozinha e horário de venda),
     no canal do filtro (sem filtro: à venda em pelo menos um canal). As duas somam Todos. Produto desligado e categoria
     desativada ficam em Fora de venda.
   - **Sem ficha técnica** = a regra da tela de fichas (produto ligado, não combo, sem ficha ativa nem ficha em todos os
     tamanhos).
   - **Margem baixa** = custo da porção acima do **limite que já existe** na tela de fichas (Fichas › Custos, "Limite do
     alerta", `ficha_config.limite_custo_pb`, padrão 35%). Nenhuma constante nova. Margem = 100% − custo sobre o preço da
     loja; com tamanhos, a do tamanho mais barato (a ficha dele, senão a do produto); combo não tem custo próprio.
2. **Filtros:** Categoria, Setor (tipo de produção, "Não passa pela produção" e "Combo") e Canal (Loja ou Delivery: de qual
   canal é a situação). **Colunas:** produto (foto ou a inicial), categoria, setor (começa escondida), preço (com a linha
   discreta do delivery, tamanhos e grupos), custo e margem com selo (só quem vê custo), situação (com a palavra; o motivo
   ao passar o mouse) e o interruptor **Vende**. 50 por página. O selo da margem diz "62%, boa" ou "39%, baixa" (a
   imagem tinha "62% · boa"; o ponto do meio não entra no texto da gestão, regra da decisão 0012).
3. **"Vende" é o mecanismo que já existia: o produto ativo** (o "Desativar/Reativar" de antes, `POST
   /api/cadastros/produtos { id, ativo }`, `cadastros.gerenciar`, auditado com antes e depois). Não é a pausa (que é por
   canal ou categoria) nem o "acabou" (só a cozinha, `producao.sensivel`). **Ligar não passa por cima do estoque:** a
   situação continua "Sem estoque", "Acabou na cozinha" ou "Fora do horário", e a gaveta diz o motivo numa frase
   (`motivoForaDeVenda`).
4. **Custo e margem só para quem tem `custos.ver`** (a mesma ação da tela Custos do estoque e do custo das fichas: sócios,
   administrador, gerente e financeiro). Para os outros (supervisor, cozinheira), `GET /api/cadastros/produtos/lista` **não
   manda** o campo `custo` nem o limite, e a tela não mostra as colunas, a visão "Margem baixa" nem as opções no "Colunas".
5. **Ação em massa** (computador, `cadastros.gerenciar`): **Tirar de venda, Pôr à venda e Mudar categoria**, até 100
   produtos por pedido (zod, e o corpo limitado a 4 KB). Usam a **mesma gravação do produto** (`gravarProdutoNaTransacao`,
   com as mesmas conferências), **todos numa transação só** (ou vai tudo ou nada; o erro diz qual produto travou), um
   registro de auditoria por produto com autor, horário, antes, depois e o número do lote. O que já estava como pedido não
   muda nem gera registro.
6. **Desfazer:** só a **última** ação em massa **da própria pessoa**, por até **10 minutos**, **uma vez**. Cada produto
   volta ao valor de antes (e ao **mesmo lugar na categoria**) com uma gravação nova, auditada (`em_massa_desfazer`, com o
   lote desfeito). Nada é apagado. Se algum produto mudou depois da ação, nada é desfeito (conflito, com o nome): vale o
   valor diferente **e também qualquer gravação do produto na auditoria depois do lote** (ex.: alguém desligou e religou;
   mudou de categoria, preço ou foto), mesmo que o valor tenha voltado ao mesmo. Assim o "Desfazer" de "Tirar de venda"
   nunca põe um produto que mudou de categoria no lugar que ele tinha na categoria antiga (e, por garantia, o lugar só
   é usado se a categoria ainda for a mesma). Dois "Desfazer" ao mesmo tempo: a trava das gravações de produto deixa
   passar um; o outro recebe conflito. O lote é lido da própria auditoria (só inserção), sem tabela nova.
7. **"Ajustar preço" em massa ficou de fora.** O preço de cada produto já muda com segurança (um por vez na gaveta, ou pela
   importação de planilha, numa transação), e o preço aplicado na venda continua versionado no pedido. Mas o ajuste em
   massa pede uma regra de dinheiro que não existe (percentual ou valor fixo, arredondamento para ",90", delivery e
   tamanhos juntos ou não): **pendência para o responsável decidir** antes de construir.
8. **Gaveta do produto** com as abas **Dados** (nome, categoria, é combo e as partes, setor e tempo, descrição, posição na
   categoria e a situação de venda), **Preço por canal** (preço, delivery, tamanhos, adicionais e a prévia "Quanto fica"),
   **Ficha técnica** (tem ou não, completa ou com pendência, custo e margem para quem vê custo, e o botão para abrir a ficha)
   e **Foto**. Os formulários, as conferências e as rotas são os mesmos; só o layout mudou. Os painéis ficam montados (trocar
   de aba não perde nada) e um erro de um campo de outra aba leva até ela.
9. **Celular:** cartões (foto, nome, preço, margem e o Vende), busca no topo, abas que rolam, filtros embaixo da busca, o
   "+" flutuante acima da barra de baixo e espaço no fim da lista; a gaveta vira a folha de baixo, com as abas. A seleção
   em massa fica no computador.
10. **Rotas novas** (na `matriz-api.teste.ts`): `GET /api/cadastros/produtos/lista` (`cadastros.ver`), `POST
    /api/cadastros/produtos/em-massa` e `POST /api/cadastros/produtos/em-massa/desfazer` (`cadastros.gerenciar`).

### Critério de aceite e evidência (parte 4)
- `packages/dominio/testes/lista-de-produtos.teste.ts` (PostgreSQL real): preço, ficha, situação por canal e custo de cada
  produto; contagens das visões (À venda + Fora de venda = Todos); motivo do "Sem estoque" com o Vende ligado; gerente com
  custo; supervisor e cozinheira **sem o campo de custo na resposta**; recusa de quem não vê cadastros; ação em massa com
  auditoria por produto e lote; desfazer volta ao lugar na categoria; mudar categoria e desfazer; tudo ou nada; só a última,
  só a própria, uma vez, e recusa quando outra pessoa mudou depois; janela de 10 minutos (lote de 11 minutos atrás
  recusado); dois "Desfazer" ao mesmo tempo (um desfaz, o outro conflito); desligar e religar depois do lote (conflito);
  mudar de categoria depois do lote (conflito, o produto fica onde está); permissão; limite de 100, repetidos e formato.
- `apps/gestao/testes/matriz-api.teste.ts`: as três rotas por cargo, a lista sem custo para o supervisor, 101 produtos
  recusados, corpo grande recusado.
- Testes de tela `produtos.spec.ts` (criar, posição, editar, Vende com Desfazer, supervisor sem custo, visões, ordem,
  colunas guardadas, seleção em massa com Desfazer, teclado, carregando, erro, celular com a folha e o "+"), e os ajustados
  `adicionais`, `combos`, `foto-do-produto`, `ajuda-nos-campos` e `importar`, mais `cascas`, `menu-agrupado`, `trilho`,
  `cargos` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; lista e gaveta aberta): `FOTOS_LAYOUT=<pasta> pnpm teste:tela
  fotos-parte-4.spec.ts`.

### Pendências da parte 4 (para o responsável decidir)
- **"Ajustar preço" em massa** (item 7): como ajustar (percentual ou valor), arredondamento, e se vale para o delivery e os
  tamanhos.
- As preferências da lista ficam no aparelho. Se o responsável quiser que acompanhem a pessoa de um aparelho para outro,
  passam para o banco (como o menu), com uma migração.

## Parte 5: ficha técnica, com revisar antes de salvar (07/12/2026)
Pedido aprovado pelo responsável (imagens `ficha-edicao-v1` e `ficha-revisao-v1`), com os dois ajustes do README da frente:
a revisão mostra **só o que mudou** ("4 itens sem mudança" recolhido) e avisa que a ficha nova vale para os pedidos a partir
de agora. **Só a tela e o fluxo de revisão mudaram:** a gravação é a mesma de antes (`POST /api/fichas` com `versaoBase`,
versão nova; a antiga fica no histórico), a receita aplicada na venda continua versionada no pedido e a baixa do estoque
continua uma vez só (RC-01). Nenhuma migração.

### Lista de fichas (`/cadastros/fichas`, aba Fichas)
1. **Lista padrão** (`ListaDeFichas.tsx`): busca, chip **Tipo** (produto, tamanho, adicional, preparo da casa), **Colunas**
   e as **visões**, todas com dado que já existe. Regra única em `@erp/dominio/fichas` (`fichaNaVisao`, `contarVisoesDeFichas`,
   `visoesDeFichas`), testada contra o banco:
   - **Todas** (as em uso primeiro; as desativadas e fora do cardápio no fim, esmaecidas);
   - **Sem custo ou incompletas**: ficha em uso com pendência, ou (só para quem vê custo) sem custo ou com custo parcial.
     Para quem não tem `custos.ver` a visão se chama **Incompletas** e não olha o custo;
   - **Custo acima do limite** (só com `custos.ver`): custo da porção acima do **limite que já existe** (Fichas › Custos,
     `ficha_config.limite_custo_pb`) na loja **ou** no delivery. Nenhuma constante nova;
   - **Alergênicos em conferência** (era um filtro; `?situacao=alergenicos` continua abrindo direto nela);
   - **Desativadas ou fora do cardápio** (era o bloco do fim da lista).
2. **Colunas:** ficha (abre a ficha), tipo, situação (Completa, Incompleta (n pendências), Desativada, Fora do cardápio, sempre
   com a palavra), versão, e escondidas no começo: atualizada em, alergênicos (os selos de antes) e margem no delivery. Para
   quem tem `custos.ver`: **custo da porção** (com `*` quando parcial) e **margem na loja** com o selo da mesma regra de
   Produtos ("62%, boa" ou "39%, baixa"). Sem `custos.ver`, o servidor **não manda** o custo (já era assim) e a tela não
   mostra as colunas, a visão de custo nem as opções no "Colunas". Preferências (visão, colunas, ordem) no aparelho, por pessoa.
3. **Sem ação em massa:** não existe gravação de várias fichas de uma vez (fora a importação de planilha). As outras abas
   (No cardápio sem ficha, Nomes parecidos, Alergênicos e Custos) ficaram como estavam. No celular: cartões, e "Importar fichas"
   e "Nova ficha" continuam no topo (a importação também se faz pelo celular).

### Edição (`/cadastros/fichas/[id]`, botão "Editar receita")
4. A edição troca a página da ficha (como na imagem, com os passos **1 Edição, 2 Revisão**), em vez da janela antiga.
   À esquerda: **ingredientes em linhas** (item, quantidade, unidade e **custo da linha**; "Mais" abre medida caseira, opcional
   e subir/descer; "Adicionar ingrediente" abre a busca), porção, tempo e validade, modo de preparo e equipamentos,
   pendências anotadas e observações (nada do que a janela antiga editava ficou de fora). À direita, **fixo ao rolar**: custo
   da porção (no preparo, o da receita inteira e o de 1 kg ou 1 L), **rendimento**, **preço de venda** (só mostra; muda em
   Produtos) e **margem** com o selo. Custo e margem só com `custos.ver`. Rodapé fixo com Cancelar e **"Revisar e salvar"**
   (o laranja). Sair com mudança pede confirmação na própria tela.
5. **Custo ao vivo pela prévia do servidor:** `POST /api/fichas/previa` (`previaDaFicha`, `cadastros.gerenciar`; custo e o
   limite do alerta só com `custos.ver`, senão os dois vêm nulos, como na lista de Produtos: `respostaDaPrevia`; corpo
   limitado a 128 KB, que cabe a maior receita aceita, ~95 KB com 80 itens e 40 etapas) usa a mesma validação e a mesma conta da gravação (`analisarFichas`, com os preparos da casa), **sem gravar
   nada** (nenhuma versão nova e nenhuma auditoria; o teste confere). A tela não refaz conta de dinheiro: mostra a do servidor.
   Escolha da construção: o custo de um preparo da casa por grama não cabe em centavos (a tela antiga já dizia isso), então
   uma conta na tela daria diferente da gravada.
6. **Embalagens:** a ficha não tem uma lista separada de embalagens (a imagem tinha). Caixa, papel e copo entram como itens da
   receita, como hoje; a ajuda do bloco diz isso. Separar exigiria marcar o que é embalagem no cadastro (mudança de regra e de
   banco): fica como pendência.

### Revisão antes de salvar
7. **Só o que mudou**, por parte, com o valor de antes: "Queijo mussarela: 80 g, era 60 g", "Entrou", "Saiu", ordem, opcional,
   medida caseira, e a unidade quando a quantidade é a mesma ("100 ml, era 100 g"); rendimento, porção, tempo e validade; etapas
   (comparadas por posição) e equipamentos; pendências anotadas, resolvidas e a ordem delas; observações.
   Regra única no domínio: `diferencaDaFicha` (`@erp/dominio/fichas`; quantidades comparadas como decimal exato, então "1" e
   "1.000" são iguais). Os itens iguais ficam num "N itens sem mudança" recolhido. Cada parte tem **"Alterar"**, que volta à
   edição naquela parte sem perder nada.
8. **Versionamento dito na tela:** "Os pedidos já feitos continuam com a receita antiga. Os pedidos novos usam esta, que vira a
   versão N. A versão de agora fica guardada no histórico." O resumo mostra a **variação do custo** ("+ R$ 0,36, de R$ 2,84
   para R$ 3,20") e a **margem anterior**. Se a receita nova deixa a ficha incompleta, a revisão avisa (não baixa o estoque até
   resolver). O campo **"O que mudou"** (para o histórico) fica na revisão.
9. **Nada mudou:** a revisão avisa "Nada mudou nesta ficha. Não há o que salvar." e **não oferece salvar** (só o "O que mudou"
   diferente não conta como mudança). A rota de gravação não mudou: quem chamar a API direto com a mesma receita ainda cria
   uma versão nova (como antes).
10. **"Salvar a ficha"** grava pela rota de sempre, com a `versaoBase` aberta: se outra pessoa gravou antes, o servidor recusa
    (conflito) e a tela oferece "Abrir a versão mais nova".
11. **Celular:** as linhas viram cartões (item em cima; quantidade e unidade lado a lado; custo e os botões embaixo) e o resumo
    do custo vira uma **faixa fixa embaixo**, com a margem e o botão ("Revisar e salvar", depois "Salvar a ficha"). Enquanto se
    edita, a barra de baixo da casca dá lugar a essa faixa. O resumo completo vem depois dos blocos.
12. **Nova ficha** continua na janela de antes (escolher o que a ficha descreve; versão 1, sem nada para comparar).

### Critério de aceite e evidência (parte 5)
- `packages/dominio/testes/fichas-revisao.teste.ts` (PostgreSQL real): diferença sem banco (igual, só o que mudou por parte,
  preparo com nome e rendimento em g, ficha sem receita); prévia com o custo antes e depois feito à mão, **sem gravar** (versões
  e auditoria iguais; a ficha continua na versão 1) e o custo da prévia igual ao gravado depois; mesma receita (e só o motivo
  diferente) = nada mudou; preparo dentro (custo da linha exato, item novo, custo parcial, 1 kg do preparo); permissão
  (cozinheira, atendente, financeiro e sem sessão recusados); recusa do que a gravação recusaria (ficha ou ingrediente que não
  existe, repetido, quantidade inválida, sem id, sem receita, preparo usando a si mesmo, nome em ficha que não é preparo);
  visões da lista contra o painel de verdade (gerente e cozinheira, que não vê custo).
- `apps/gestao/testes/matriz-api.teste.ts`: `POST /api/fichas/previa` por cargo; a maior receita aceita passa do limite de
  leitura e o corpo grande demais é recusado com a mensagem do limite. `respostaDaPrevia` testada com e sem `custos.ver`.
- Testes de tela `fichas.spec.ts` (lista com visões, Tipo e busca; edição com custo ao vivo; revisão com só o que mudou, "1 item
  sem mudança", variação do custo, frase do versionamento, Alterar, salvar a versão 2; item novo e tirado; quantidade inválida
  leva ao campo; nada mudou não grava; sair sem salvar; conflito com "Abrir a versão mais nova"; cozinheira sem custo, sem
  colunas e sem a visão de custo; prévia recusada para ela; celular com cartões e a faixa fixa), `alergenicos.spec.ts` e
  `ajuda-nos-campos.spec.ts` (a edição e a revisão), mais `cascas`, `menu-agrupado`, `trilho`, `cargos` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; lista, edição e revisão): `FOTOS_LAYOUT=<pasta> pnpm teste:tela
  fotos-parte-5.spec.ts`.

### Pendências da parte 5 (para o responsável decidir)
- **Embalagens separadas na ficha** (item 6): marcar no cadastro do ingrediente o que é embalagem, para a ficha mostrar
  "Ingredientes" e "Embalagens" em blocos e o custo de cada um, como na imagem.
- **Preço de venda editável na ficha:** a imagem tinha o campo; hoje o preço só muda em Produtos (preço é dinheiro e é de outro
  cadastro). Se o responsável quiser mudar o preço pela ficha, a revisão teria de mostrar as duas gravações.
- O topo da casca mostra "Início" na página de uma ficha aberta (o título vem só das telas do menu; a imagem tinha o caminho
  "Cardápio › Fichas técnicas › X-Salada"). Vale para todas as páginas de detalhe; fica para a conferência do casco.

## Parte 6: Estoque e Reposição (07/12/2026)
Pedido aprovado pelo responsável (imagem `reposicao-v1`), com o ajuste do README da frente: os itens marcados de
fornecedores diferentes geram **um pedido por fornecedor**. **Nenhuma regra de saldo mudou:** os dois locais (em uso e
guardado), o consumo do em uso e depois do guardado, o livre para venda `L = F - B - R` e a baixa uma vez só (RC-01)
continuam como estavam. Nenhuma migração.

### Reposição (`/estoque/compras`, primeira aba, antes "Para repor"; o endereço não mudou)
1. **Quem vê:** a mesma permissão de antes, `compras.gerenciar` (sócios, administrador e gerente). Rota nova
   `GET /api/estoque/reposicao` (`reposicao`, `packages/dominio/src/estoque-reposicao.ts`), que só lê.
2. **O que aparece:** só o que está abaixo do mínimo, que é a **linha saudável** de cada item (RC-09): os mesmos itens,
   na mesma ordem, de `itensParaRepor` (o teste confere). Abas **Cozinha** e **Salão** (bebidas, cafeteria e sorvete),
   com a contagem.
3. **Colunas:** ingrediente, em uso, guardado (o livre de cada local: sem bloqueado nem vencido; **antes das reservas dos
   pedidos**, o que a tela diz numa linha), mínimo, **situação** (a do servidor, com `SeloDeSituacao`: Esgotado e
   Emergência em vermelho, Repor em âmbar), **dias até acabar**, fornecedor, **"Pedir X"** (o `paraRepor` de sempre: quanto
   falta para voltar à linha saudável) com o valor embaixo, e a seleção. Área e "Desde" começam escondidas.
4. **Dias até acabar existe e é a mesma conta do "dura até"** da gaveta do item (`calcularSugestao`: livre ÷ consumo médio
   dos últimos 28 dias, dias inteiros para baixo). A consulta do consumo foi tirada de `sugerirLinhas` para uma função só
   (`consumoELivre`), usada pelos dois. Selo com a palavra: "Acaba hoje" (vermelho), "1 dia" e "2 dias"
   (âmbar), "N dias" sem cor e "Sem consumo" (cinza). No esgotado o prazo fica vazio (a situação já diz).
5. **Números do topo** (da aba aberta): **itens em falta** (esgotados), **acabam em até 2 dias** (não esgotados, no
   consumo dos últimos 28 dias) e **valor sugerido de compra** (só com `custos.ver`).
6. **Valor sugerido = a estimativa que já existia** para a entrada sem preço (E09): custo médio do estoque; sem saldo, o
   último custo de compra; sem ele, o custo de referência do ingrediente (Fichas › Custos). Virou uma função só
   (`estimarValor`, `estoque-comum.ts`), usada pela entrada e pela Reposição. A ordem está travada por teste nas duas:
   com saldo, vale o custo médio mesmo quando o último custo é outro. Sem nenhum custo, o item fica "sem custo
   conhecido" e fora da soma (a tela diz quantos). **Sem `custos.ver`, o servidor nem manda o campo**
   (`respostaDaReposicao`). Hoje todo cargo com `compras.gerenciar` tem `custos.ver`, então a regra está testada na
   função pura.
7. **"Gerar pedido de compra"** (com itens marcados; "Gerar 2 pedidos de compra" com dois fornecedores): abre uma gaveta
   com **um pedido por fornecedor** (`pedidosPorFornecedor`, `@erp/dominio/reposicao`), cada um com os itens, o total
   estimado e o botão para **baixar a planilha** do pedido. Item **sem fornecedor** no cadastro e item **sem mínimo** (sem
   quanto pedir) ficam de fora, com aviso.
   - **O pedido não é gravado.** Não existe "pedido de compra" no sistema: a única função de compras é a **entrada de
     mercadoria** (compra recebida), que põe a quantidade no estoque. Usá-la para o pedido lançaria estoque que não
     chegou. Fazer só o que é seguro (o que a delegação pedia nesse caso): o pedido é a planilha para mandar ao
     fornecedor, como a "lista de compras automática, agrupada por fornecedor" do RC-09 (seção 5, item 1; "compra nunca é
     automática"). A gaveta diz isso: "O sistema não guarda o pedido nem mexe no estoque. Quando a mercadoria chegar, use
     Dar entrada." Por isso não há auditoria nem transação nova (nada é gravado; o teste confere).
8. "Baixar lista" (a planilha de tudo da aba) continua: situação, dias até acabar, item, área, em uso, guardado, a
   receber, mínimo, pedir, unidade, fornecedor, prazo de entrega, desde e (só com `custos.ver`) o valor sugerido.

### Estoque da cozinha e do salão (`/estoque` e `/estoque/salao`, aba Itens)
9. **Lista padrão:** visões **Todos, Para repor e Vence logo** (antes os chips "Para repor" e "Só o que vence logo ou já
   venceu"), com contagem; busca (nome, código BAC ou etiqueta do pacote, como antes); chip **Área** quando a tela tem mais
   de uma (salão); **Colunas**: item, área (escondida na cozinha), em uso, guardado, livre, bloqueado, vencido e a receber
   (escondidas no começo), situação (Repor, Emergência, Esgotou, Tem vencido, Vence logo, Em contagem, Trazer do guardado,
   Sem saldo, sempre com a palavra), próxima validade e, só com `custos.ver`, valor e custo médio. A linha abre a **gaveta**
   do item (a mesma de antes, agora `lp-gaveta`: à direita no computador, de baixo no celular). No celular, cartões.
10. Contagem cega, "Dinheiro em risco", "A receber", Contagem e Dar entrada ficaram como estavam. Preferências (visão,
    colunas, ordem) no aparelho, por pessoa e por tela. **Na conferência final, as abas Contagem e Dar entrada também
    passaram para o layout novo** (seção "Conferência final — Estoque", no fim desta decisão).

### Compras do estoque (aba Entradas)
11. **Lista padrão:** visões **Todas** e **Custo estimado** (o antigo "Só as com custo estimado", pedido ao servidor), busca
    (nota, fornecedor, item, quem lançou), chips **Tipo** (compra ou saldo inicial) e **Fornecedor**, colunas (quando, tipo,
    fornecedor, nota, itens, custo com selo, fotos e quem lançou). A linha abre a **gaveta da entrada** com os itens, as
    fotos da nota, "Anexar foto da nota" e "Corrigir o custo" (a mesma gravação e as mesmas conferências). As visões não
    mostram número: a lista vem de 20 em 20 ("Mostrar mais antigas") e um número contaria só o que já veio.

### Critério de aceite e evidência (parte 6)
- `packages/dominio/testes/reposicao.teste.ts` (PostgreSQL real): mesma lista de `itensParaRepor`; em uso e guardado; dias
  até acabar igual ao "dura até" da sugestão, "Acaba hoje" e "1 dia"; valor pelo custo médio, pelo último custo, pelo custo
  de referência e sem custo; um pedido por fornecedor (com o total), sem fornecedor e sem mínimo de fora; resumo do topo;
  a ordem da estimativa (último custo diferente do custo médio: vale o médio, na Reposição e na entrada sem preço; o teste
  falha com a ordem trocada); o campo do valor fora da resposta sem `custos.ver`; permissão (cozinheira, supervisor, atendente e sem sessão recusados,
  com a recusa na auditoria); filtro por área; nada gravado. Os testes de estoque, reposição e sugestão que já existiam
  continuam passando (a sugestão usa a consulta nova).
- `apps/gestao/testes/matriz-api.teste.ts`: `GET /api/estoque/reposicao` por cargo e a resposta do gerente.
- Testes de tela `reposicao.spec.ts` (visão Para repor no estoque; Reposição com em uso, guardado, mínimo, fornecedor,
  Pedir, Esgotado e "Sem consumo"; abas Cozinha e Salão; Baixar lista; marcar e "Gerar pedido de compra" com a planilha do
  fornecedor e o sem fornecedor de fora, sem gravar nada; cozinheira recusada), os ajustados `estoque`, `etiqueta`,
  `validade` e `ajuda-nos-campos`, mais `cascas`, `menu-agrupado`, `trilho`, `cargos` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; Reposição, Entradas, Estoque da cozinha com e sem a gaveta e
  Estoque do salão): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-6.spec.ts`.

### Pendências da parte 6 (para o responsável decidir)
- **Pedido de compra gravado no sistema** (com situação "pedido feito", "a caminho", "recebido" e a ligação com a entrada
  de mercadoria): pede tabela nova, regra de quem pede e quem aprova, e o "a caminho" na reposição. Hoje o pedido é só a
  planilha.
- O "Pedir X" é exato (quanto falta para a linha saudável), sem arredondar para a embalagem do fornecedor (caixa, saco,
  fardo). Arredondar é regra nova.
- O valor sugerido usa a estimativa da entrada sem preço (custo médio do que há; sem saldo, o último custo). Se o
  responsável preferir sempre o **último preço pago**, troca-se só a ordem da estimativa da Reposição.
- O topo da casca diz "Compras do estoque" e a primeira aba "Reposição"; a imagem tinha o caminho "Cozinha e estoque ›
  Reposição". Se o responsável quiser a Reposição como item próprio do menu, é um endereço novo.

## Parte 7: Fechamentos do caixa e Cofre (07/12/2026)
Pedido aprovado pelo responsável (imagem `fechamentos-v1`), com os ajustes do README da frente: "Contagem surpresa" em cada
caixa aberto, o envelope do fechamento junto com os das sangrias, a situação da recontagem de cada envelope e "Para conferir"
como aba inicial. **Só o layout mudou.** As regras da decisão 0039 continuam iguais: apuração no fechamento, tolerância,
alertas, ninguém confere o próprio fechamento (código e banco), recontagem cega no Cofre, contagem surpresa às cegas,
permissões (`caixa.fechamentos_ver` para ver, `caixa.conferir` para conferir, recontar e contar) e dinheiro em centavos.
Nenhuma rota nova e nenhuma migração.

### Fechamentos do caixa (`/fechamentos-do-caixa`)
1. **Lista padrão** (`FechamentosDoCaixa.tsx`): abas **Para conferir (N)** (a inicial; a tela sempre abre nela) e **Todos**;
   busca por terminal ou operador; **Colunas** (Aberto em começa escondida). Colunas: terminal, operador, data (dia e hora),
   esperado, contado, **diferença** (selo com a palavra: "Sem diferença" verde, "Falta R$ 20,00" vermelho, "Sobra R$ 2,00"
   âmbar) e situação ("Para conferir" âmbar, "Conferido pelo gerente" azul, "Conferido pelo sistema" verde). Os números vêm
   prontos de `GET /api/caixa/fechamentos` (as duas listas, `situacao=para_conferir` e `todos`, como antes); a tela não faz
   conta. Colunas e ordem ficam no aparelho, por pessoa; a aba, não.
2. **Gaveta do relatório** (`lp-gaveta`; no celular, folha de baixo), com o que o relatório já trazia
   (`GET /api/caixa/fechamentos/relatorio`, leitura auditada): dinheiro na gaveta (fundo, o que ficou de troco, o quadro
   esperado, contado e diferença, e uma frase com a conta que o sistema faz, sem refazer a conta na tela), recebido por forma e
   bandeira (antes dos estornos, com o total), contas de funcionário quitadas, **sangrias com o envelope** e a situação da
   recontagem, **envelope do fechamento** com a situação da recontagem, estornos e descontos com **quem autorizou**, contagens
   surpresa, quitações estornadas, pendência e conferência.
   **Recontagem cega no relatório (correção da revisão):** quem confere também reconta, então enquanto o envelope espera no
   cofre o servidor não manda o número nem o valor da sangria (a tela mostra "Sangria (envelope no cofre, para recontar)") nem o
   valor declarado do envelope (`envelopes[].declaradoCentavos` vem `null`). Depois da recontagem vêm o número, o valor, o
   declarado e o selo. Esperado, contado e diferença do fechamento continuam aparecendo: são totais. Antes desta parte o
   relatório mandava o valor de cada sangria e o declarado de cada envelope (a tela antiga mostrava o valor da sangria); agora
   não manda mais.
3. **Justificativa e "Conferir o fechamento"** ficam na gaveta (o botão laranja no rodapé), só quando o servidor diz
   `podeConferir` (tem `caixa.conferir`, não é quem fechou e o fechamento espera). Para os outros, a frase de sempre ("nunca de
   quem fechou"). A gravação é a mesma (`POST /api/caixa/fechamentos/conferir`).
4. **Caixas abertos agora (N)**: uma linha por caixa (terminal, operador, desde quando, contagens surpresa feitas, selo
   "Aberto") e o botão **Contagem surpresa** em cada um, para quem tem `caixa.conferir`. A contagem abre na gaveta, às cegas
   como antes (`/api/caixa/fechamentos/surpresa/iniciar` e `/surpresa`; o esperado só aparece depois de gravar). Sem caixa
   aberto, o bloco diz "Nenhum caixa aberto agora".
5. O **Resumo do dia** (decisão 0039, item 24) continua, num bloco embaixo.
6. **Leitura nova no domínio:** cada sangria do relatório leva o número do envelope (`movimentos[].envelope`, `null` no
   suprimento) e `paraRecontar`, lidos do `caixa_envelope` da própria sangria e da recontagem, na mesma função e com a mesma
   permissão (`relatorioDoFechamento`, `caixa.fechamentos_ver`). Com o envelope para recontar, `envelope` e `valorCentavos`
   vêm `null`. Não é rota nova. O relatório só é lido pela gestão (Fechamentos do caixa e a resposta da conferência); o
   aplicativo do caixa usa outra leitura (`situacaoDoCaixa`, que já não manda valor nenhum ao operador), então nada fora desta
   tela dependia desses valores.

### Cofre (`/cofre`)
7. **Lista padrão** (`Cofre.tsx`): visões **Para recontar (N)** (a inicial, mais antigos primeiro, como o servidor manda) e
   **Todos**; busca por número, terminal ou operador; Colunas (Recontado por começa escondida). Colunas: envelope, origem
   (sangria ou fechamento), terminal, operador, data e recontagem (Para recontar, Sem diferença, Falta, Sobra, Não encontrado).
8. **Gaveta:** envelope esperando e quem pode recontar → a **recontagem cega** de sempre (contagem cédula por cédula, "não está
   no cofre", observação; `POST /api/caixa/envelopes/recontar`), com "Gravar a recontagem" no rodapé. Antes de gravar o
   servidor nem manda o valor do envelope. Envelope já recontado (ou quem não reconta) → gaveta só de leitura, com o resultado
   (contado, declarado, quem recontou, quando e a observação), o que a lista já mostrava antes.

### Critério de aceite e evidência (parte 7)
- `packages/dominio/testes/caixa-fechamento.teste.ts` (PostgreSQL real): com o envelope para recontar, a sangria vem sem
  número e sem valor, o envelope sem o declarado e nada na resposta liga um número a um valor (os totais continuam);
  depois da recontagem vêm o número, o valor e o declarado (e o envelope ainda não recontado continua cego); o suprimento
  vem com o valor e sem envelope; a leitura continua recusada ao caixa e ao supervisor; a lista do cofre continua sem valor. Os testes de fechamento, cofre e contagem surpresa que já existiam continuam passando.
- Testes de tela `caixa.spec.ts`: o caixa fecha às cegas; o financeiro vê o relatório sem justificativa nem botão; o gerente vê
  a aba "Para conferir" aberta, esperado, contado e "Falta R$ 20,00", o envelope do fechamento "Para recontar" sem valor, a
  sangria "envelope no cofre, para recontar" sem número e sem valor (e com os dois depois da recontagem),
  confere com justificativa e o fechamento passa para "Todos" como "Conferido pelo gerente"; no Cofre, a recontagem cega sem
  valor antes de gravar, o envelope sai de "Para recontar", aparece em "Todos" com "Sem diferença" e a gaveta só de leitura; o
  relatório passa a mostrar a recontagem; a contagem surpresa sem o esperado antes de gravar; celular com cartões e a folha de
  baixo. Mais `cascas`, `menu-agrupado`, `trilho`, `cargos`, `hoje`, `alertas-e-busca` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; Fechamentos com e sem a gaveta, Cofre com e sem a gaveta):
  `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-7.spec.ts`.

### Pendências da parte 7 (para o responsável decidir)
- **A conta do esperado em linhas** (como na imagem: fundo + recebido em dinheiro − sangria = esperado): a tela mostra o
  esperado gravado no fechamento e uma frase com a conta, sem refazê-la. Para mostrar cada parcela, o servidor teria de
  devolver a composição gravada na apuração (hoje só grava o total); refazer na tela poderia dar diferente.
- **Valor do envelope deduzível pelos totais** (limite já aceito na decisão 0039, item 16, como regra de processo "recontar
  antes de abrir o relatório"): a gaveta mostra contado, ficou de troco, esperado e diferença, então dá para deduzir o valor
  do envelope do fechamento (contado menos o troco). Com poucas parcelas (ex.: só fundo e uma sangria), o esperado também
  deixa deduzir o total das sangrias. Fechar isso exigiria esconder os totais até a recontagem, o que muda a conferência do
  fechamento: fica para o responsável decidir.
  O mesmo vale para um caminho que já existia antes desta parte: a auditoria e a lista de Autorizações mostram "Sangria de
  R$ X" com o caixa e a hora, e quem vê uma delas pode cruzar pelo horário com o envelope do Cofre.
  *Respondida pelo responsável em 17/12/2026 ("ESCONDER"): decisão 0069. Os totais da gaveta, a auditoria e as Autorizações
  não mostram o valor a quem pode recontar até a recontagem, e a conferência espera a recontagem dos envelopes.*
- A imagem tinha "Caixa 1 · Balcão" (nome do terminal e local); o terminal tem só o nome. O ponto do meio não entra no texto
  da gestão (decisão 0012).
- Fechamentos: a lista traz os 100 mais novos (como antes); a busca por dia continua só no Resumo do dia.

## Parte 8: Configurações num lugar só (07/12/2026)
Pedido aprovado pelo responsável (imagem `configuracoes-caixa-v1`), com os três ajustes do README da frente: o gerente vê o
desconto de funcionário só para leitura, com quem pode mudar; os terminais têm "Novo terminal" e "Desativar"; mudar a
tolerância avisa que o sócio investidor será alertado. **Nenhuma regra, rota, ação, permissão ou migração nova:** a tela
junta as telas que já existiam e cada gravação continua na rota de sempre, com autor e horário.

### O que foi decidido na construção (hipóteses reversíveis)
1. **Endereço:** uma tela só, `/configuracoes`, com `?secao=caixa|loja|cozinha|cardapio`. As seis telas antigas viraram
   **redirecionamento** para a seção e o ponto certos (`?tela=`, a tela rola até lá): `/ajustes-do-caixa` → Caixa;
   `/cadastros/horarios` e `/turnos` → Loja e horários; `/cadastros/tipos-producao` e `/estacoes` → Cozinha e previsão;
   `/site/precos` → Cardápio e site. O inventário acima marca as seis como "endereço antigo, redireciona" e soma a 53
   (`/configuracoes`). Os links internos que levavam a elas (alerta "Tolerância do caixa mudou", "Pausar venda" da tela
   Hoje e da busca geral) apontam direto para a seção.
2. **Catálogo:** `packages/dominio/src/configuracoes-comum.ts` (`@erp/dominio/configuracoes`): as seções, as telas antigas
   de cada uma e **a mesma ação que cada página antiga conferia**: Caixa = `caixa.configurar`; Horários de venda =
   `cadastros.ver` (mudar continua com `horarios.gerenciar` no servidor, como antes); Turnos = `horarios.gerenciar`; Tipos
   de produção = `cadastros.ver` (gerenciar = `cadastros.gerenciar`); Estações = `estacoes.ver` (gerenciar =
   `estacoes.gerenciar`); Preços no site = `site.precos`. `secoesDoCargo` mostra a seção só com as telas que o cargo já
   abria; seção sem tela some.
3. **Menu:** no grupo Configurações do menu agrupado (`menu-da-gestao.ts`), os itens Ajustes do caixa, Horários de venda,
   Tipos de produção e Estações, e também Turnos (de Pessoas) e Preços no site (de Cardápio), viraram **um item
   "Configurações"**. O item pede "uma das ações" (`acao` aceita uma lista; `temAcaoDoItem`): quem não tem nenhuma seção
   não vê o item. No aplicativo Cadastros (`aplicativos.ts`, o da cozinheira e do financeiro), Horários de venda e Tipos
   de produção viraram o item "Configurações" (`cadastros.ver`); no aplicativo Gestão saíram Turnos, Preços no site,
   Estações e Ajustes do caixa (nenhum cargo de função tinha essas ações; quem tem usa o menu agrupado). Favorito ou
   item escondido que apontava para uma tela antiga some sozinho das preferências (o menu só aceita itens do catálogo).
4. **A página confere no servidor:** a `Casca` aceita uma lista em `exige` (basta uma ação) e a página monta só as seções
   do cargo; o navegador nem pede as rotas das outras. Endereço antigo de uma tela que o cargo não abre (ex.: o supervisor
   em `/turnos`) mostra "Seu cargo não permite Turnos" e as seções que ele pode ver; o mesmo para uma seção pedida por
   `?secao=` ("Seu cargo não permite a seção Caixa").
5. **Bloco:** título e explicação à esquerda, o campo à direita (no celular, um embaixo do outro); listas e grades usam o
   bloco "largo" (conteúdo embaixo, largura toda). O campo é o `Campo` de sempre: a explicação é a do bloco, ligada ao
   campo para o leitor de tela, e o "Ver exemplo" continua (decisão 0012).
6. **Busca:** filtra os blocos pelo título e pela explicação, sem acento e sem diferença de maiúscula, em todas as seções
   ao mesmo tempo (o menu de seções mostra quantos achou em cada uma; nada achado diz isso). Limpar volta à seção aberta.
7. **"Alterações não salvas":** os campos entram na barra (`usarPendencia`): limite da gaveta, tolerância, lista do início
   do turno e desconto de funcionário (Caixa); semana da loja, horário da loja e do delivery e margem de troca de turno
   (Loja e horários); os cinco tempos da previsão (Cozinha e previsão); o preço em cada página do site (Cardápio e site).
   **Salvar chama só as rotas dos blocos que mudaram**, um por vez, pela rota de sempre, e diz o que salvou ("Salvo:
   Tolerância do fechamento."); o erro do servidor aparece **no próprio bloco** e a barra diz o que não salvou e leva até
   ele. **Descartar** volta tudo. O que vai em cada envio é o que a rota de sempre pede (nenhuma rota mudou):
   - **só o que mudou:** a **tolerância** (opcional na rota; só vai quando a pessoa a mudou, então salvar o limite não
     desfaz a tolerância que outra pessoa gravou nem gera alerta), o **desconto de funcionário**, a **margem de troca de
     turno** e o **preço de cada página do site** (uma página por envio; as que a pessoa não mexeu passam a mostrar o que
     o servidor devolveu);
   - **o conjunto inteiro daquele bloco, porque a rota exige:** **limite da gaveta e lista do início do turno** (vão os
     dois juntos, mesmo que só um tenha mudado), a **semana da loja** (os 7 dias), o **horário de cada canal** (os 7 dias)
     e os **cinco tempos da previsão**. Nesses, o valor que a tela carregou vai junto do que mudou: se outra pessoa gravou
     o mesmo bloco depois que a tela abriu, o salvar desta pessoa grava por cima (como já era nas telas antigas). Ver a
     pendência da conferência de versão abaixo.
   Os números são comparados em centavos ("2" e "2,00" são o mesmo valor; o aviso do alerta da tolerância só aparece se
   o valor mudou). O servidor só grava uma linha nova quando algo mudou. O que é cadastro com janela própria **grava na
   hora, como antes**, com o aviso e o "Desfazer": terminais, tipos de produção, capacidade por turno, datas especiais,
   pausas e estações.
8. **Sair com mudança pendente:** trocar de seção pergunta (Salvar e ir, Descartar e ir, Continuar aqui); clicar num link
   para outra tela (menu, marca) pergunta (Salvar e sair, Sair sem salvar, Continuar aqui); fechar ou recarregar a aba
   mostra o aviso do navegador. As seções ficam todas montadas (as outras escondidas), então buscar ou trocar de aba do
   canal não perde nada.
9. **Um só laranja:** o Salvar da barra. Os botões dos blocos ("Novo tipo", "Pausar agora", "Nova data especial",
   "Retomar", "Cadastrar este aparelho", "Salvar a tela" da estação) ficaram secundários dentro de Configurações (na tela de Categorias, a grade de
   horário continua como era).
10. **Caixa, os ajustes do README:**
    - **Desconto de funcionário só para leitura** para quem não tem `configuracao.gerenciar` (o gerente): mostra o valor e
      "Só para ler. Quem muda: Sócio investidor, Administrador ou Sócio gerente." Os nomes saem da matriz (`quemPode`), não
      são escritos à mão. O servidor já dizia `podeMudar` e já recusava a gravação.
    - **Terminais:** "Novo terminal" e "Desativar" **já existiam** (`POST /api/caixa/terminais` e `POST
      /api/caixa/terminais/ativo`, `caixa.configurar`) e foram ligados, com "Desfazer" e "Reativar" como antes. Desativar
      terminal com caixa aberto continua recusado pelo servidor. O "Editar" da imagem (trocar o nome) **não existe** no
      servidor: ficou de fora (pendência abaixo).
    - **Tolerância:** mudar a tolerância **já gerava alerta** para os dois sócios e o administrador (`caixa.tolerancia`,
      decisões 0039 e 0041). Antes de salvar, o bloco avisa: "Ao salvar, Sócio investidor, Sócio gerente e Administrador
      recebem um alerta com a tolerância de antes e a nova." A lista de cargos virou uma constante só
      (`CARGOS_AVISADOS_DA_TOLERANCIA`, em `caixa-comum.ts`), usada pelo servidor e pela frase (mesmo valor de antes).
11. **Celular:** uma coluna; as seções viram pílulas que rolam para o lado, abaixo da busca; com mudança pendente a barra de
    salvar fica fixa embaixo, no lugar da barra de baixo da casca, com botões de 48 px.

### Critério de aceite e evidência (parte 8)
- **Nenhuma permissão mudou:** `packages/dominio/testes/configuracoes.teste.ts` confere, escrito à mão, que cada tela antiga
  pede a mesma ação de antes e que cada cargo vê exatamente as telas que já abria (gerente: as 4 seções; supervisor:
  horários, tipos e estações; cozinheira e financeiro: horários e tipos; caixa, atendente, auxiliar, motoboy e contador:
  nada). Nenhuma rota nova: `matriz-api.teste.ts` não mudou e continua passando.
- `menu-da-gestao.teste.ts` (item "Configurações" só para quem tem alguma seção; as telas antigas fora do menu),
  `menu-exige.teste.ts` (a página pede a mesma lista do item), `aplicativos.teste.ts`, `central-de-alertas.teste.ts`,
  `menu-preferencias.teste.ts` e `inventario-das-telas.teste.ts` ajustados e verdes; `pnpm teste` inteiro verde.
- Teste de tela novo `configuracoes.spec.ts`: cada cargo vê só as suas seções (gerente, sócio investidor, sócio gerente,
  administrador, supervisor, cozinheira, financeiro pelo aplicativo Cadastros, caixa recusado e sem o item; cozinheira e
  supervisor recusados em `GET /api/caixa/ajustes`; seção pedida sem permissão avisa "Seu cargo não permite a seção
  Caixa"); salvar só o limite não leva a tolerância (a de outra pessoa fica e nenhum alerta nasce); "2" e "2,00" iguais;
  a página do site que outra pessoa mudou acompanha o servidor sem mudança fantasma; o gerente vê o desconto só para leitura e o sócio investidor muda; a barra
  aparece e some (e volta ao valor de antes tira a barra); Salvar grava só a rota do que mudou; erro da tela e do servidor
  no bloco; a tolerância avisa e o alerta nasce no banco; terminais com Novo, Desativar, Desfazer e Reativar sem apagar o
  que se digita em outro bloco; sair da seção e da tela pergunta; a busca filtra; os 6 endereços antigos levam à seção e
  à tela; Loja e horários (semana e delivery juntos na barra, margem); Cardápio e site (grava só a página que mudou);
  celular (uma coluna, barra fixa embaixo, 48 px, sem estouro). Ajustados: `horarios`, `tipos-producao`, `estimativa`,
  `caixa`, `avisos`, `site`, `ajuda-nos-campos`, `menu-agrupado`, `cargos` e `hoje`; mais `cascas`, `alertas-e-busca` e a
  suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; as seis telas antigas e, só no depois, a barra e a busca):
  `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-8.spec.ts`, comparação com `scripts/comparar-telas.ts`.

### Pendências da parte 8 (para o responsável decidir)
- **"Editar" terminal (trocar o nome),** que está na imagem: não existe no servidor. Pede uma rota nova e a regra (pode
  trocar o nome com caixa aberto? o histórico guarda o nome antigo?). Hoje dá para criar um novo e desativar o antigo.
- **Ordem da lista do início do turno** (a imagem tem a alça de arrastar): hoje dá para acrescentar e tirar itens; mudar a
  ordem é só tela, mas ficou para depois para não mexer no que o caixa já vê. Se quiser, entra sem regra nova.
- **Seções "Pessoas e cargos" e "Avisos"** da imagem: não existem como configurações hoje. Pessoas e cargos é a parte 9;
  a margem de troca de turno (que é sobre avisos) ficou em Loja e horários, junto dos turnos.
- **Conferência de versão no servidor (revisor, 07/12/2026):** as rotas de limite e lista do caixa, da semana da loja, do
  horário de cada canal e dos tempos da previsão recebem o bloco inteiro e não conferem se ele mudou desde que a tela
  abriu. Duas pessoas editando o mesmo bloco ao mesmo tempo: vale a última, e a mudança da outra some (fica na auditoria).
  A solução é a rota receber a versão que a tela leu e recusar com "outra pessoa mudou; recarregue" (como a ficha técnica
  faz com `versaoBase`). É regra nova no servidor: não foi feita agora, fica para o responsável decidir.
- **A busca geral (Ctrl+K) e o "Trocar cargo" não perguntam** antes de sair com mudança pendente (eles navegam por dentro do
  aplicativo, sem link). A mudança não se perde do banco (nada foi gravado), mas some da tela. Dá para ligar a mesma
  pergunta neles numa conferência do casco.
- O aviso de quem recebe o alerta da tolerância diz os três cargos que o servidor avisa hoje (os dois sócios e o
  administrador). Se o responsável quiser que só o sócio investidor seja avisado, é mudança de regra.

## Parte 9: Funcionários e cargos (07/12/2026)
Pedido aprovado pelo responsável (imagens `funcionarios-v1` e `cargos-v1`; o formato da tabela de cargos está aprovado, os
valores da imagem estavam errados). **Só o layout mudou e nasceu uma leitura.** Nenhuma permissão, cargo, regra de quem dá
cada cargo (decisão 0041: o sócio gerente dá todos menos o de sócio investidor), regra de senha, de segundo fator ou de
auditoria mudou. As rotas de antes continuam (`/api/usuarios`, `/api/usuarios/[id]/cargos`, `/codigo`,
`/desbloquear-codigo`, `/reiniciar-segundo-fator`, `/desligar`), com a mesma permissão. Nenhuma rota nova e nenhuma migração.

### O que foi decidido na construção
1. **Lista padrão** (`apps/gestao/app/funcionarios/Funcionarios.tsx`), aba **Funcionários**: visões **Todos, Ativos e
   Desligados** (com contagem; eram os chips de antes), busca por nome ou usuário (sem acento), chip **Cargo**, **Colunas** e
   ordem por coluna. Colunas: a pessoa (**iniciais** no lugar da foto, que o cadastro não tem; nome e usuário), **cargos em
   pílula**, **situação** com `SeloDeSituacao` ("Ativo" verde, "Desligado" cinza e, se o código da cozinha travou, "Código
   bloqueado" vermelho junto) e **último acesso** ("Hoje / 13h42", "Ontem", a data, ou "Nunca entrou"; só para quem tem
   `auditoria.ver`, item 4). Escondidas no começo:
   código da cozinha e segundo fator (este só para quem tem segundo fator, como antes). Colunas, visão e ordem ficam no
   aparelho, por pessoa. 50 por página. No celular, cartões, o "+" flutuante e a folha de baixo.
2. **Gaveta da pessoa** (`lp-gaveta`), com as abas **Dados** (nome, usuário, situação, último acesso), **Cargos** (os cargos
   com "Tirar", e "Dar cargo") e **Acesso** (código da cozinha com "Definir código" e "Desbloquear código", o segundo fator com
   "Reiniciar segundo fator"). Rodapé: **"Desligar"** (claro, com a letra vermelha), que pede a confirmação "Desligar corta o
   acesso na hora. Confirmar?" e só então mostra o botão forte "Sim, desligar". Desligado continua na lista (visão
   Desligados) e a gaveta fica só de leitura: nada é apagado (RC-17). "Novo funcionário" abre outra gaveta (nome, usuário,
   senha inicial e cargo, com a ajuda recolhida no "?"); com uma gaveta aberta, o botão do topo deixa de ser o laranja.
   Cada ação é gravada na hora pela rota de sempre (não há "Salvar" único, como antes).
3. **A tela só esconde o que o servidor recusaria** (hipótese reversível; o servidor continua conferindo tudo): "Dar cargo" e
   o cargo do "Novo funcionário" oferecem só os cargos que o cargo ativo dá (`QUEM_ATRIBUI`, mandado pela página); "Tirar",
   "Dar cargo", código, "Reiniciar segundo fator" e "Desligar" só aparecem para quem tem `usuarios.gerenciar` e pode mexer em
   **todos** os cargos da pessoa, e nunca na própria pessoa. No lugar, uma frase diz por quê ("Seu cargo não mexe nesta
   pessoa…", "Você não muda os seus próprios cargos…"). Antes a tela oferecia todos os cargos e o servidor recusava.
4. **Último acesso:** já era gravado; não nasceu tabela. É a entrada mais recente da pessoa com usuário e senha
   (`sessao.criada_em`) **ou** com o código no tablet da cozinha (`estacao_presenca.entrou_em`), lida em `listarUsuarios`
   (campo novo `ultimoAcesso`, só a data e a hora; nada de IP nem aparelho). A gaveta diz isso numa linha.
   - **Quem vê (regra, correção da revisão):** quem entrou e quando é dado de **auditoria**, então o último acesso só é
     montado para quem tem **`auditoria.ver`** (sócios, administrador e gerente). Para os outros que veem Funcionários (o
     supervisor) o servidor nem consulta e manda `null` de todos, inclusive dos sócios; a tela não mostra a coluna, o texto do
     cartão nem o campo da gaveta. Não muda a matriz: é a ação que já protegia esse dado na tela Auditoria.
   - **Segundo fator:** de quem tem cargo que exige segundo fator, só conta a sessão que passou dele (`sessao.segundo_fator_ok`).
     Senha certa parada no código do aplicativo não é acesso.
   - **Desempenho:** a consulta **não tem índice próprio**. Em `sessao` o índice `sessao_usuario` acha as sessões de cada
     pessoa, mas lê todas para achar a mais nova; em `estacao_presenca` só há índices parciais (presença aberta), que não
     servem. Com o volume de hoje (uma loja, poucas dezenas de pessoas) é rápido; os índices ficam como pendência.
5. **Aba Cargos, a tabela "Pode / Não pode"** (`TabelaDosCargos.tsx`), **só para leitura**, montada **no servidor, na
   própria página** (`tabelaDeCargos()`, `packages/dominio/src/tabela-de-cargos.ts`), sem rota nova: cada célula pergunta a
   `pode()` (o mesmo do servidor em cada rota), e a parte **"Dar cargos"** lê `QUEM_ATRIBUI`. Nenhum valor é escrito à mão.
   Colunas: os 12 cargos com o nome de exibição (Sócio investidor, Administrador, Sócio gerente, Gerente…), na ordem da
   matriz. Linhas: as ações em frases simples, em grupos (Pessoas e acesso, Vendas e atendimento, Caixa, Cozinha e estoque,
   Cardápio e site, Financeiro, Configurações e Dar cargos). As ações que só quem faz o trabalho tem (`ACOES_EXCLUSIVAS`: marcar
   Pago, operar o caixa, a fila da cozinha…) dizem "Só quem faz o trabalho (nem os sócios)". O topo diz quem entra também com
   o código do aplicativo (os cargos de `CARGOS_COM_SEGUNDO_FATOR`). Busca nas frases e "Colunas" para esconder cargos. Em
   1440 os 12 cargos cabem; em 1280 a tabela rola para o lado dentro do cartão, com a primeira coluna parada. No celular, uma
   aba por cargo e a lista do que ele pode.
6. **Catálogo das frases** (`FRASE_DA_ACAO`, junto da matriz, em `tabela-de-cargos.ts`): uma frase e um grupo por ação. O tipo
   é `Record<Acao, …>`, então ação nova sem frase não compila, e o teste falha se faltar ou sobrar frase. Mudar a matriz não
   pede mudar o catálogo, só acrescentar a frase da ação nova.
7. **Onde fica (hipótese reversível):** a tabela é uma **aba de `/funcionarios`** (como na imagem), não uma página própria:
   nenhum endereço novo, nenhum item novo no menu, o inventário continua com 53 telas. `?aba=cargos` abre direto nela.
   **Quem vê:** os mesmos de Funcionários, `usuarios.ver` (sócios, administrador, gerente e supervisor). A página só monta a
   tabela para quem tem a ação; para os outros a casca recusa e nada vai ao navegador.

### Critério de aceite e evidência (parte 9)
- `packages/dominio/testes/tabela-de-cargos.teste.ts`: toda ação da matriz tem frase e aparece uma vez (falha se nascer ação
  sem frase); frases sem código interno, sem repetir; cargos na ordem e com o nome de exibição; **cada célula igual a
  `PERMISSOES`** e a parte "Dar cargos" igual a `QUEM_ATRIBUI` (lidas direto, não pelo `pode()` da tabela); só o caixa marca
  Pago, o gerente não vê o faturamento, só a cozinha marca pronto, o sócio gerente não dá o cargo de sócio investidor. Contra o
  PostgreSQL real: último acesso vazio para quem nunca entrou, a hora da sessão depois de entrar, a do tablet quando é mais
  nova, e a resposta só com o resumo (sem hash, segredo, IP nem aparelho); **o supervisor recebe `null` de todos** e quem tem
  `auditoria.ver` recebe a data; de um administrador, a senha sem o segundo fator **não** vira último acesso, a sessão que
  passou dele vira, e uma nova entrada só com a senha não muda.
- Testes de tela `funcionarios.spec.ts`: colunas da imagem, visões que somam, busca sem acento, chip Cargo, Colunas guardadas,
  ordem; gaveta por teclado (Enter abre, setas nas abas, Esc fecha e o foco volta), um laranja só; o sócio gerente não mexe no
  sócio investidor nem em si; **a tabela de cargos comparada com `permissoes.ts`** (cada célula, as ações e o "Dar cargos");
  busca e Colunas da tabela; `?aba=cargos`; supervisor só lê e **não vê o último acesso** (nem coluna, nem campo, nem na
  resposta da API); **caixa, atendente e cozinheira recusados** (sem a tabela no
  HTML, e a API em 403); a resposta de `/api/usuarios` sem dado sensível; carregando e erro com "Tentar de novo"; celular com
  cartões, "+" e folha de baixo, e a aba Cargos por cargo. Ajustados: `gerente.spec.ts` (criar, só os cargos que dá, código
  só da cozinha, dar cargo, desligar com confirmação), `estacao.spec.ts` (desbloquear pelo Acesso), `ajuda-nos-campos.spec.ts`
  (as duas gavetas); mais `cascas`, `menu-agrupado`, `cargos`, `configuracoes` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; lista, pessoa aberta e a aba Cargos): `FOTOS_LAYOUT=<pasta> pnpm
  teste:tela fotos-parte-9.spec.ts`.

### Pendências da parte 9 (para o responsável decidir)
- **"Redefinir senha"** (botão da imagem): não existe no servidor: hoje o sistema não tem troca de senha (nem pela própria
  pessoa; a senha é a do cadastro). Pede rota nova e regra (quem pode, senha provisória, obrigar a trocar no próximo
  acesso, auditoria).
- **Editar nome e usuário de um funcionário:** também não existe no servidor (a tela antiga só criava). Pede rota nova.
- **Reativar quem foi desligado:** não existe; hoje desligar é definitivo (cria-se outro usuário). Pede regra.
- **Foto do funcionário:** o cadastro não tem foto; a lista usa as iniciais.
- **"Cargos por loja"** da imagem: o sistema tem uma loja; a gaveta diz "Cargos nesta loja".
- **"Bloqueado" na situação** (imagem): aqui é "Código bloqueado", só do código da cozinha. A senha bloqueada por erros (15
  minutos) não aparece na lista; mostrar seria uma leitura a mais.
- **Último acesso** conta a entrada com senha (com o segundo fator, para quem tem) e a do tablet; não conta só abrir o
  sistema com a sessão já aberta (o sistema não grava cada uso). Se o responsável quiser "último uso", pede gravação nova.
- **Índices para o último acesso** (pedem migração; não feita agora): `sessao (usuario_id, criada_em DESC)` e
  `estacao_presenca (usuario_id, entrou_em DESC)`, para a consulta ler só a entrada mais nova de cada pessoa quando o
  histórico crescer.

- **Último acesso olha os cargos de hoje, não os da época de cada entrada.** Quem deixou de ser sócio volta a ter contadas
  entradas antigas que pararam no segundo fator; quem virou sócio há pouco perde as antigas, que eram válidas, até entrar
  de novo. Só muda o que aparece na tela, para quem vê a Auditoria. Correção exata: gravar na sessão se ela exigia
  segundo fator (pede migração).

## Parte 10: Relatórios (Vendas) e as telas de painel (07/12/2026)
Pedido aprovado pelo responsável (imagem `relatorio-vendas-v1` e a prévia `relatorio-vendas-previa.html`), com a regra da
decisão 0041: os dois sócios veem tudo; o cargo `gerente` (não sócio) fica sem "Mês", "Personalizado" e "Lucro bruto".
**Nenhuma permissão, ação ou cargo mudou e nenhuma migração.** Nenhuma rota de API nova: a página é do servidor e chama o
domínio; trocar de período é um link (o Next troca sem recarregar a página e o servidor confere e recalcula de novo).

### Relatório de vendas (`/relatorios/vendas`, tela nova, modelo Painel)
1. **Quem vê (só ações que já existiam, conferidas no servidor por `relatorioDeVendas`, recusa na auditoria com
   `alvo_tipo = relatorio_vendas`):**

   | Parte | Ação da matriz | Quem tem |
   |---|---|---|
   | A tela (Hoje, Ontem e 7 dias) | `caixa.fechamentos_ver` (a mesma das vendas da tela Hoje) | sócios, administrador, gerente e financeiro |
   | Mês e Personalizado | `faturamento.ver` (como o Mês da tela Hoje) | sócios, administrador e financeiro |
   | Lucro bruto e margem por categoria | `custos.ver` **e** `faturamento.ver` (`podeVerLucroBruto`) | sócios, administrador e financeiro |
   | Quantidades: pedidos, tíquete médio, mais vendidos e pedidos e tíquete por canal | `pedidos.ver_todos` (a mesma regra dos pedidos da tela Hoje) | sócios, administrador e gerente |

   O gerente tem `custos.ver` (custo do prato da área dele, RC-16), mas não `faturamento.ver`: a combinação das duas é a que
   deixa só ele de fora, sem mudar nenhuma permissão (o teste confere cargo por cargo). O botão do período que o cargo não
   pode nem aparece; pedido pelo endereço é recusado e a tela volta ao Hoje com o aviso.
   **Quantidades (revisão):** o financeiro tem o dinheiro do dia (`caixa.fechamentos_ver`) mas não `pedidos.ver_todos`. Para
   ele o servidor nem monta a contagem: pedidos, tíquete médio (que revela a contagem), mais vendidos (nem a consulta dos
   produtos roda) e pedidos e tíquete por canal vêm `null`; ele vê as vendas, a linha e as vendas por canal só com o valor e
   a participação. A tela esconde os números e o bloco.
   **Supervisor (hipótese reversível):** não vê valor em dinheiro (regra da tela Hoje), então **não abre a tela** (sem item
   no menu, recusado pelo endereço). Mostrar só quantidades (pedidos do salão e mais vendidos em unidades) seria uma tela
   a mais para ele; se o responsável quiser, entra sem regra nova. Caixa, atendente, cozinha, motoboy e contador: recusados.
2. **"Vendas" é a mesma da tela Hoje:** a consulta das linhas vendidas virou uma só (`itensVendidos`,
   `packages/dominio/src/vendas-itens.ts`), usada pelas duas telas, e Hoje, Ontem, 7 dias e Mês usam os mesmos limites
   (`intervalosDoPainel`). Os itens enviados à produção, pelo preço aplicado no envio, sem as unidades canceladas, sem a taxa
   de serviço e antes de descontos; pedido cancelado não conta. Somas no banco (`bigint`), centavos inteiros; tíquete =
   vendas ÷ pedidos, arredondado ao centavo.
3. **Períodos e comparação:** Hoje (até agora, contra o mesmo dia da semana passada até a mesma hora), Ontem, 7 dias e Mês
   como na tela Hoje; **Personalizado** com dias inteiros, **até 366 dias**, a data final no máximo hoje, contra os mesmos
   tantos dias logo antes, **a partir de 01/01/2020** (antes disso não há venda no sistema; o ano 0000 derrubava a página).
   O dia é o da loja (`unidade.fuso_horario`). O período é validado com zod (período que não existe, campo a mais, datas fora
   do personalizado, data que não existe, antes de 01/01/2020, inicial depois da final, mais de 366 dias, final depois de
   hoje: recusados). "Comparar com o período anterior" liga e desliga as variações e a linha tracejada.
4. **O que a tela mostra** (como a imagem): Vendas, Pedidos e Tíquete médio com a variação em porcentagem com uma casa
   (décimos de ponto, inteiros: `variacaoEmDecimos`); a linha por hora (um dia) ou por dia, com a do período anterior
   tracejada; os **mais vendidos** em unidades (já sem as canceladas; o bloco mostra 5 e "Ver todos" abre os 20 primeiros);
   **vendas por canal** com pedidos, vendas, participação (décimos de ponto) e tíquete, mais o total. Os canais são os da
   busca de pedidos (Histórico): **Mesa, Balcão, Retirada e Delivery**.
5. **Tocar no número abre o detalhe** na gaveta (à direita; no celular, de baixo): o valor, o período, o que o número
   significa, o período anterior e a variação, a conta do tíquete e o valor por canal. "Baixar planilha" (o botão forte)
   gera a planilha (.csv) do que está na tela, com os valores formatados só com inteiros (`centavosNaPlanilha`,
   `decimosNaPlanilha`: divisão inteira e resto, sinal na frente); "Imprimir" usa a impressão do navegador (sem botões).
6. **Menu:** item "Relatório de vendas" no grupo Relatórios do menu agrupado (`caixa.fechamentos_ver`) e no aplicativo
   Financeiro (`aplicativos.ts`, com `faturamento.ver` para o gerente não ganhar o aplicativo Financeiro; a página confere
   `caixa.fechamentos_ver`).
7. **Desempenho:** a consulta usa o índice parcial da parte 2 (`pedido_rodada (enviada_em) WHERE estado = 'enviada'`); tudo
   (totais, linha, canais e produtos) sai de uma consulta só. Medido com 119 mil pedidos e 357 mil itens (mais que o dobro
   do movimento esperado) num personalizado de 105 dias mais o anterior: 1,4 s. Por isso nenhum índice novo. **Tempo
   máximo (revisão):** a leitura roda numa transação só de leitura com `SET LOCAL statement_timeout = 15s`; se passar, a tela
   diz "O período é grande demais para ler agora. Tente um período menor." (e mostra o de hoje), sem erro 500. A recusa e a
   auditoria ficam fora dessa transação.
8. **Dados fictícios:** o movimento de exemplo do `pnpm banco:semente` passou a ter **5 semanas** de vendas (hoje e os 34
   dias antes, balcão, retirada e delivery), com a mesma trava da parte 2; dia que já tem venda de exemplo não ganha outra.

### As telas de painel do inventário (parte 10)
9. **Custos do estoque** (`/estoque/custos`): pílulas de período (Este mês, Mês passado, 30 dias, Personalizado na gaveta,
   e a Área quando a pessoa cuida de mais de uma); números **Perdas** (com a variação contra o período anterior de mesmo
   tamanho: verde quando cai), **Faltou nas contagens** e **Sobrou nas contagens** e **Valor do estoque** (agora); tocar abre o
   detalhe; perdas por motivo em barras e por item; diferenças das contagens; valor por área em barras. **As mesmas rotas,
   regras e permissões de antes:** a comparação é o mesmo relatório pedido para o período anterior. As planilhas (.csv)
   continuam.
10. **Consumo dos funcionários** (`/consumo-funcionarios`): pílulas Este mês, Mês passado e Outro mês (na gaveta); números
    Consumo, Desconto e Na conta (contra o mês anterior, com o selo azul: subir não é bom nem ruim) e Deve hoje; consumo por
    funcionário e quem deve hoje em barras; a tabela de sempre embaixo; tocar no número abre a lista por pessoa. A mesma
    rota (`/api/funcionarios/consumo`), a mesma regra e a mesma permissão.
11. **Faturamento** (`/financeiro/faturamento`): **ficou como estava** (tela da E21, ainda "em construção"). O faturamento
    por dia e por forma de pagamento é regra do financeiro que não existe; a tela ganhou só o caminho para o Relatório de
    vendas. Pendência abaixo.
12. Peças novas do modelo Painel, para as próximas telas: `apps/gestao/app/painel/Painel.tsx` (`PeriodosDoPainel`,
    `NumerosDoPainel`, `NumeroDoPainel`, `BlocoDoPainel`, `GraficoDeLinha`, `BarrasDoPainel`, `LinhaDoDetalhe`,
    `TopoDaGaveta`) e `painel.css`.

### Critério de aceite e evidência (parte 10)
- `packages/dominio/testes/relatorio-vendas.teste.ts` (PostgreSQL real): somas de Hoje, 7 dias, Mês e Personalizado com o
  anterior; item cancelado, pedido cancelado, rodada não enviada e venda depois de agora fora; vendas por canal (pedidos,
  valor, participação, tíquete; a soma fecha com o total); mais vendidos sem as canceladas; linha por hora com as horas que
  não chegaram e por dia; **bate com a tela Hoje** (vendas, tíquete, pedidos, comparação e cada ponto da linha nos 4
  períodos); **fuso e meia-noite** (venda de 23h59 é de ontem às 00h30, 00h01 é de hoje, o personalizado usa o dia da loja,
  23h50 de sábado ainda é sábado); **13 pedidos inválidos recusados** (inclusive o ano 0000 e antes de 01/01/2020, com a
  mensagem clara) e 366 dias e 01/01/2020 aceitos; **o financeiro sem pedidos, tíquete, mais vendidos nem pedidos por canal**
  (e os sócios, o administrador e o gerente com eles); **o tempo máximo** (outra conexão trava a tabela das rodadas, a leitura
  passa do tempo e vira o aviso; depois funciona de novo e nada fica na conexão); a planilha com inteiros (negativos e o
  maior inteiro seguro); **permissão**: sócios, administrador e
  financeiro com todos os períodos, gerente sem Mês e Personalizado (recusa na auditoria), supervisor, caixa, atendente e sem
  sessão recusados (na auditoria), o lucro bruto só para quem tem `custos.ver` e `faturamento.ver` (o gerente de fora) e
  nenhum campo de custo, margem ou lucro na resposta; as contas de porcentagem.
- `painel-hoje.teste.ts` continua verde com a consulta das vendas tirada para `itensVendidos`.
- `menu-da-gestao.teste.ts`, `menu-exige.teste.ts` (o item pede a mesma ação da página), `aplicativos.teste.ts`,
  `inventario-das-telas.teste.ts` (linha 54) e `semente-movimento.teste.ts` verdes; `matriz-api.teste.ts` não mudou (nenhuma
  rota nova).
- Teste de tela novo `relatorio-vendas.spec.ts`: sócio investidor, sócio gerente e gerente (períodos de cada um, sem Lucro
  bruto; o gerente recusado no Mês e no Personalizado pelo endereço, com a recusa na auditoria), financeiro pelo aplicativo
  Financeiro (só o número das vendas, sem o bloco dos mais vendidos e a tabela por canal sem pedidos e tíquete), supervisor
  e caixa recusados e sem o item; o ano 0000 pelo endereço responde 200 com o aviso; trocar o período, Comparar, o detalhe (o mesmo valor do número; Esc
  fecha e o foco volta), a conta do tíquete, a planilha, o personalizado (datas conferidas, endereço com as duas datas),
  período inválido pelo endereço, o mesmo número da tela Hoje; celular (uma coluna, sem estouro, 48 px); Custos do estoque
  (pílulas, número com detalhe, personalizado), Consumo dos funcionários (pílulas, outro mês) e Faturamento (o caminho para
  o relatório). Ajustado `ajuda-nos-campos.spec.ts` (as datas de Custos e o mês do Consumo ficaram na gaveta do período);
  mais `estoque`, `cascas`, `menu-agrupado`, `hoje`, `cargos` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; o relatório em 7 dias e Mês do sócio, o detalhe e o Hoje do
  gerente; Custos, Consumo e Faturamento): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-10.spec.ts`.

### Pendências da parte 10 (para o responsável decidir)
- **Lucro bruto e margem por categoria (não construídos): falta dizer qual custo usar.** A permissão está decidida e
  testada (`podeVerLucroBruto`: sócios, administrador e financeiro). O sistema não guarda o custo de cada item vendido; há
  três caminhos, e cada um dá um número diferente:
  1. **Custo da baixa do estoque:** o custo médio que o estoque já grava no envio para a cozinha, dividido entre os itens
     pela quantidade de cada ingrediente. Fica de fora (ou sem custo) o produto sem ficha técnica e a parte vendida sem saldo
     (venda liberada sem estoque); item cancelado com o material perdido continua com custo e sem venda.
  2. **Custo da ficha técnica de hoje:** o custo do prato que a tela Fichas mostra, vezes o que foi vendido. Simples, mas
     muda o passado quando o preço do ingrediente muda.
  3. **Esperar a E32 (RC-16):** CMV real (com inventário de abertura e fechamento) e CMV teórico, que o RC-16 já prevê.
- **O supervisor não abre a tela** (hipótese desta parte). Se o responsável quiser que ele veja só quantidades (pedidos e
  mais vendidos, sem dinheiro), entra sem regra nova.
- **Nomes dos canais:** a imagem tinha Salão e iFood. O sistema não tem iFood; os canais são os do Histórico (Mesa, Balcão,
  Retirada e Delivery). Trocar "Mesa" por "Salão" é só o nome.
- **Faturamento por forma de pagamento** (E21): pede a regra do faturamento (recebido no caixa? por data do pagamento?
  estornos?). A tela continua "em construção", com o caminho para o Relatório de vendas.
- **Custos do estoque:** a comparação de "Sobrou nas contagens" aparece só como o valor do período anterior (sobrar não é
  bom nem ruim). O detalhe das perdas e das diferenças lista tudo o que o relatório traz (até 2.000 linhas, como antes).

## Parte 11a: os cadastros (07/12/2026)
A parte 11 (todas as telas restantes nos 4 modelos) foi dividida em duas: **11a, os cadastros** (esta) e **11b, as outras
listas** (depois). Telas: Ingredientes (`/cadastros`), Adicionais, Categorias, Embalagens e Fornecedores na **lista padrão
com gaveta**, e Importar planilha no modelo **gaveta** (edição na própria página com revisar antes de gravar). **Só o layout
mudou.** Nenhuma rota, ação da matriz, permissão, migração, regra de dinheiro, de estoque ou de auditoria mudou; os endereços
são os mesmos; cada gravação usa a rota de sempre, com as conferências de sempre. Nada se apaga (RC-17): desativar continua
sendo desativar.

### O que foi decidido na construção (hipóteses reversíveis)
1. **O mesmo molde em todas** (as peças de `apps/gestao/app/lista-padrao/`): topo com o título, a frase e o botão principal
   (com a gaveta aberta ele vira secundário: um laranja só); busca **sem acento**; chips; visões com a contagem (já com a busca e
   os filtros); "Colunas" com a escolha guardada no aparelho, por pessoa (`erp.lista.<tela>.<usuário>`); ordem por coluna; a
   linha (ou o nome, pelo teclado) abre a gaveta; carregando, vazio com o próximo passo e erro com "Tentar de novo"; situação
   com `SeloDeSituacao` e a palavra; no celular, cartões, o "+" flutuante e a gaveta como folha de baixo.
2. **Ingredientes:** visões **Todos, Ativos, Sem embalagem** (ativos sem embalagem de compra) e **Desativados**; chips **Área** e
   **Fornecedor**; colunas ingrediente (com o código da etiqueta), unidade do estoque, área, fornecedor, embalagens de compra
   (com a conta "saco 25 kg = 25 kg"; sem nenhuma, o botão "Adicionar embalagem"), situação e "Duplicar"; **validade mínima** e
   **alergênicos** (Conferidos / A conferir / Conferir de novo, dado que já existia) começam escondidas. 50 por página. A gaveta
   de adicionar tem as abas **Rápido** e **Comum** (a última fica lembrada, como antes; a tecla A continua); a de editar tem
   **Dados** (o formulário de antes, com validade, etiqueta e "Ativo"), **Embalagens** (o bloco de antes, que grava na hora) e
   **Alergênicos** (o bloco de antes, com "Conferido"). O "Salvar ingrediente" do rodapé só aparece na aba Dados (nas outras o
   forte é o da própria aba). "Adicionar embalagem" abre direto em Embalagens e "Conferir" das fichas (`?ingrediente=ID`)
   abre direto em Alergênicos. A gaveta dos ingredientes é mais larga (42rem) por causa do cadastro rápido.
3. **Adicionais:** visões **Todos, Em uso e Fora de uso**; chip **Escolha** (obrigatória ou opcional); busca no nome do grupo e
   dos itens; colunas grupo, escolha ("Opcional, até 3"), itens com preço, em quantos produtos ativos é usado, situação e o
   interruptor **"Em uso"** (o Desativar/Reativar de antes, `{ id, ativo }`, com "Desfazer"). Gaveta com as abas **Grupo** (os
   campos e os itens de antes) e **Produtos** (onde o grupo é usado, só para ler).
4. **Categorias:** visões **Todas, No cardápio e Desativadas**; colunas **ordem** ("2ª", a ordem do cardápio é a ordem padrão
   da lista; ordenar por outra coluna e voltar devolve a ordem do cardápio), categoria (com a descrição), **agora** (loja e
   delivery, com a palavra), situação e o interruptor **"Ativa"** (o Desativar/Reativar de antes, com "Desfazer"). A **posição no
   cardápio** continua na gaveta, aba **Dados** (a mesma `PosicaoNaLista`, que só manda a posição se a pessoa mudou). O **horário
   da categoria** foi para a aba **Horário** da gaveta (a mesma grade de 7 dias por canal, que grava pelo botão dela, na hora).
   **Quem só vê** (supervisor, cozinheira) também abre a gaveta, para ler os dados e o horário (antes abria o horário no cartão);
   o botão chama "Ver X" e não há campos nem Salvar. Sem filtro em chip: não há dado que ajude a filtrar poucas categorias.
5. **Embalagens:** os corredores recolhíveis por tipo viraram a tabela; os filtros de antes (tipo, fornecedor, medida) viraram
   chips; visões **Ativas** (a padrão), **Desativadas** e **Todas**; colunas embalagem (com a medida embaixo), tipo, medida
   (escondida no começo), fornecedor ("Padrão de X" ou "Qualquer fornecedor"), **em quais ingredientes é usada** (os nomes à vista,
   antes num botão que abria a lista), situação e o interruptor **"Ativa"**. A busca continua com o realce e os atalhos "/" e "N".
   Sem resultado, o vazio oferece **criar o que foi digitado**, como antes. A gaveta é o **painel de sempre** (`PainelDoModelo`, que
   o ingrediente também usa em "Criar nova embalagem"; fica num portal com o próprio formulário, por isso não virou a
   `JanelaModal`): ganhou a ordem do rodapé da lista padrão (Cancelar e, por último, o Salvar) e, ao editar pela aba, a lista dos
   ingredientes que usam.
6. **Fornecedores:** visões **Todos, Ativos e Desativados**; chip **Prazo de entrega** (no mesmo dia, 1 ou 2 dias, 3 ou mais, sem
   prazo); busca no nome, contato, e-mail e nos números do CPF ou CNPJ; colunas fornecedor (com o CPF ou CNPJ embaixo), contato,
   telefone (liga), e-mail e observação (escondidas no começo), prazo, endereço e situação. **Contato, telefone, e-mail, endereço e
   documento só para quem gerencia cadastros:** o servidor já mandava nulos para os outros e a tela agora nem mostra essas colunas
   (nem no "Colunas"). A gaveta é o formulário de antes (com a busca do CNPJ e a pergunta antes de trocar o que foi digitado), sem
   abas (os campos cabem num painel); "Ativo" continua no formulário (não ganhou interruptor na lista: a rota grava o fornecedor
   inteiro, e o interruptor pediria mandar tudo de novo).
7. **Importar planilha (modelo gaveta):** o mesmo endereço e os mesmos 5 passos. À esquerda, os passos 1 a 4; o filtro do resultado
   virou as **visões por situação** (Todas, Prontas, Com erro, Já cadastradas, Puladas, com a contagem); a situação de cada linha
   usa `SeloDeSituacao` (pronta = ok, com erro = urgente, já cadastrada = informação, pulada = inativo). À direita, o **resumo fixo**
   (tipo, arquivo e as contagens com a palavra) e o passo 5, com o **"Gravar"** (o botão forte), como a revisão da ficha. No celular
   (até 60rem) o resumo vem depois dos passos. Rotas, chave da conferência, Pular, "Corrigir aqui" e o relatório de erros: os de
   sempre.
8. **Ação em massa:** nenhuma. Não existe rota de ação em massa para estes cadastros e esta parte não cria regra nova.
9. **Custo:** nenhuma destas telas mostra custo (custo é da ficha, de Produtos e de Custos do estoque, com `custos.ver`). O teste
   confere que as respostas destas listas não trazem custo.
10. **Componentes comuns (melhorados com cuidado, sem mudar o que as outras telas fazem):** `NomeQueAbre` (a primeira coluna: o
    nome que abre a gaveta, com uma linha de apoio), `CartaoQueAbre` (o cartão do celular que abre a gaveta, com um lado à
    direita e uma linha de ações embaixo), `achaNaBusca` e `semAcento` (busca sem acento), `validadorDePreferencias` e o tipo
    `PreferenciasDaLista` (o que cada tela guardava com uma função própria); `BuscaDaLista` ganhou `id` e `atalho` opcionais e o
    `autoComplete="off"`; a rolagem da tabela (`.lp-tabela-rolagem`) ganhou `position: relative`, que prende o texto só para o
    leitor de tela das células (sem ela, esse texto escapava da rolagem e alargava a página no tablet). O gancho
    `usarHorarios` ganhou `erroDasCategorias` e `categoriasLidas` (antes, a falha ao ler as categorias aparecia como "Nenhuma
    categoria"). Conferidas as telas que já usam a lista padrão: Produtos, Fichas, Estoque, Fechamentos, Cofre e Funcionários
    (testes de tela abaixo), e Configurações (que usa `usarHorarios`).

11. **Ajustes da revisão (07/12/2026):** a coluna "Observação" de Fornecedores também é só de quem gerencia (o servidor já
    apagava para os outros); os atalhos de tecla ("A" em Ingredientes, "N" e "/" em Embalagens) não disparam com um menu
    aberto (filtro, Colunas) nem com popover, numa conferência comum (`atalhoLivre`, na lista padrão); em Ingredientes, mudar
    visão, filtro ou busca volta à página 1 e tira o destaque do que foi salvo; em Categorias, a releitura que falha com a lista
    na tela mostra o aviso com "Tentar de novo"; o horário mexido e não gravado faz a gaveta da categoria perguntar antes de
    fechar (a grade avisa pela `aoMudar`); gravar pela gaveta de Embalagens não troca a visão guardada da pessoa; e as visões
    nunca apontam (`aria-controls`) para um id que não existe: com a lista vazia, o aviso ganha o id dela
    (`EstadoDaLista id`), e na importação também.

### Critério de aceite e evidência (parte 11a)
- Teste de tela novo `cadastros-lista.spec.ts`: Ingredientes com as visões que somam, busca sem acento ("acucar" acha Açúcar), chip
  Fornecedor, "Colunas" guardada depois de recarregar, ordem, um laranja só (com a gaveta aberta, o forte é o Salvar), teclado
  (Enter abre na aba Dados, seta troca de aba, Esc fecha e o foco volta); **carregando e erro com "Tentar de novo" nas cinco
  listas**; celular com cartões, o "+" e a folha de baixo; **permissão**: supervisor e cozinheira só leem (sem criar, sem
  interruptor, sem Editar, sem "+"), Importar recusado para eles, gravações recusadas pelo servidor (403), nenhuma resposta com
  custo (também em `/api/cadastros/produtos` e `/api/horarios`, que estas telas leem); atendente recusado nas seis telas e nas
  APIs (403). Da revisão: atalho com menu aberto não abre nada; página 1 e sem destaque ao mudar visão ou busca (com 55
  ingredientes a mais só na resposta, nada no banco); releitura com erro e a lista na tela; horário não gravado pergunta antes
  de fechar; gravar pela gaveta não troca a visão; `aria-controls` sempre com alvo, também na lista vazia e na importação; e o
  "Desfazer" do interruptor de Adicionais.
- Ajustados: `cadastros` (visões, chip Área, "Desativado"), `ingredientes-janela` (topo, abas da gaveta, folha de baixo),
  `embalagens` (reescrito: visões, chips, Colunas, ordem, interruptor com Desfazer, uso à vista, criar pela busca vazia, atalhos,
  celular), `categorias` (ordem do cardápio e volta a ela, aba Horário, supervisor lendo pela gaveta, busca, Colunas, teclado,
  cozinheira e atendente, celular), `adicionais` (interruptor, visões, aba Produtos, busca pelo item, chip Escolha, Colunas,
  cozinheira e atendente, celular), `importar` (visões por situação e o resumo fixo), `alergenicos` (aba Alergênicos),
  `ajuda-nos-campos` (gavetas com abas; a busca da barra), `visual-resumos` (cartão do ingrediente e colunas do fornecedor por
  cargo, com a resposta da API sem contato para a cozinheira), `cadastro-rapido` (cartão do fornecedor no celular); mais
  `etiqueta`, `validade`, `capturas`, `cascas`, `menu-agrupado`, `produtos`, `fichas`, `estoque` e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; a lista e o cadastro aberto de cada tela, e a importação antes e depois
  de escolher a planilha): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-11a.spec.ts`, e a página
  `scripts/comparar-telas.ts`.

### Pendências da parte 11a (para o responsável decidir)
- **Ação em massa nos cadastros** (ex.: desativar vários ingredientes ou mudar o fornecedor de vários): não existe no servidor.
  Pede rota nova com a mesma regra de Produtos (zod, limite, uma transação, auditoria por item e "Desfazer" como gravação nova).
- **Interruptor "Ativo" na lista de Ingredientes e de Fornecedores:** hoje o "Ativo" fica no formulário da gaveta, porque as rotas
  gravam o cadastro inteiro. Um interruptor na lista pede uma rota que mude só o "ativo" (como a de categorias, adicionais e
  embalagens).
- **Importar planilha como gaveta aberta de Produtos e Ingredientes** (em vez da página própria): hoje é a página de sempre, com o
  resumo e o Gravar à direita. Abrir por cima da lista seria só layout, mas muda o caminho que o responsável já conhece.
- **Categorias com a contagem de produtos** (quantos produtos em cada uma): seria uma leitura a mais da lista de produtos na tela.

## Parte 11b: as outras listas e Minha conta (07/12/2026)
O resto da parte 11. Telas: Alterações de pedidos (`/alteracoes`) na **lista padrão**; Auditoria (`/auditoria`), Comunicados
(`/comunicados`), Empresas (`/empresas`) e o Clube E-MOTION (`/clube`, os prêmios e as campanhas) na **lista padrão com gaveta**;
Minha conta (`/minha-conta`) no modelo **Configurações** (da pessoa). **Só o layout mudou.** Nenhuma rota, ação da matriz,
permissão, migração, regra de dinheiro ou de auditoria mudou; os endereços são os mesmos; cada gravação usa a rota de sempre,
com as conferências de sempre. Nada se apaga (RC-17); a auditoria continua só de leitura. O inventário continua com 54 telas.

### O que foi decidido na construção (hipóteses reversíveis)
1. **O mesmo molde da parte 11a** (peças de `apps/gestao/app/lista-padrao/`, com `NomeQueAbre`, `CartaoQueAbre`, `achaNaBusca`
   e `validadorDePreferencias`): topo com o título e a frase; visões com a contagem (já com a busca e os filtros); busca sem
   acento; chips; "Colunas", visão e ordem guardadas no aparelho, por pessoa (`erp.lista.<tela>.<usuário>`); o nome abre a gaveta
   (Enter pelo teclado; Esc fecha e o foco volta); carregando, vazio com o próximo passo e erro com "Tentar de novo"; situação com
   `SeloDeSituacao` e a palavra; no celular, cartões, a gaveta como folha de baixo e, onde há o que criar, o "+".
2. **Alterações de pedidos** (só leitura, sem gaveta: a linha já mostra tudo o que a rota manda): os chips de motivo viraram as
   **visões** Todas, Lançado errado, Cliente trocou e Outro motivo; o período (7, 30 ou 90 dias, a mesma rota com `?dias=`) virou o
   chip **Período** (sem escolha = 7 dias); chip novo **Estoque** (voltou ou virou perda, dado que já vinha); colunas item (com a
   comanda), motivo, estoque, valor, quem tirou e quando, e o motivo escrito. A linha do resumo ("N alterações nos últimos X dias,
   R$ ... em itens tirados; R$ ... viraram perda") e o aviso de lista cortada continuam, agora sobre a visão escolhida.
3. **Auditoria** (só leitura): o filtro **Resultado** virou as **visões** Todos, Permitidos, Recusados e Falharam. Como a rota
   devolve de 50 em 50 ("Carregar mais", como antes), **as visões não têm contagem** (contar pediria rota nova; o mesmo das
   Entradas do estoque) e cada visão pede à rota o seu `resultado`. Os filtros de antes (**ação pelo nome exato, de e até**) ficaram
   na gaveta **"Ação e período"**, aberta por um botão na barra (no celular o topo esconde os botões); o filtro escolhido aparece
   no botão ("Filtro: ação usuarios.gerenciar, de 01/11/2026") com "Tirar o filtro". A busca procura nos registros já carregados
   (quem, ação, alvo e detalhes). A linha mostra até 2 detalhes; **a gaveta do registro mostra todos, sem cortar** (antes eram 4
   cortados em 80 letras; o detalhe que é objeto aparece formatado, quebrando a linha e rolando para baixo, nunca para o lado), com
   o aviso "Só para ler". Troca de visão ou de filtro mostra "carregando" na hora e ignora resposta
   atrasada de um pedido antigo.
4. **Comunicados**: visões **Todos, Esperando leitura** (alguém ainda não confirmou) e **Todos leram** (`confirmaram >= total`; sem
   ninguém para ler também conta, "0 de 0"); chips **Prioridade** e **Para** (cargo); busca no recado, em quem mandou e nos cargos.
   Colunas recado (com "De X"), para, prioridade (Urgente em vermelho, Normal em azul, Informativo em cinza, sempre com a palavra),
   vale (escondida no começo), quando e leitura ("1 de 3 confirmaram" com o selo). A linha abre a gaveta do comunicado: o recado
   inteiro, para, prioridade, até quando vale e **quem leu**, cada pessoa com a situação de antes (Confirmou, Viu e não confirmou,
   Recebeu e não abriu, Ainda não recebeu) e a hora. **"Novo comunicado"** (o botão forte; no celular, o "+") abre a gaveta com o
   formulário de antes e "Enviar comunicado" no rodapé; a rota (`POST /api/comunicados`) é a mesma, e o erro dela aparece na gaveta.
   A rota continua trazendo os 30 mais recentes.
5. **Empresas**: os chips de situação viraram as **visões** Todos, Novo, Em conversa, Proposta enviada, Fechado e Perdido, com a
   contagem. **De onde vêm as contagens (correção da revisão):** a tela lê `?situacao=todos` (a mesma rota, que traz até 500
   pedidos). Com menos de 500, essa lista tem tudo e as visões e os números saem dela, exatos. Com 500 (a rota cortou), um pedido
   antigo de uma situação ficaria de fora: então a visão escolhida pede a situação ao servidor (`?situacao=novo`, como antes da
   parte 11b), as visões **ficam sem número** (nenhum número enganoso; só a visão carregada mostra quantos achou, se forem menos de
   500) e a tela avisa "São mais de 500 pedidos". Chips **Serviço** e **Prazo** (curto ou no prazo do site); busca na empresa,
   no serviço e no pacote. Colunas pedido (empresa, serviço e pacote), data do evento, pessoas, chegou em e situação (Novo em âmbar,
   Em conversa e Proposta enviada em azul, Fechado em verde, Perdido em cinza; "Prazo curto" em vermelho). A gaveta é o detalhe de
   antes (o pedido, o contato com "Chamar no WhatsApp" e "Responder por e-mail", o consentimento, o histórico e a troca de situação),
   sem abas, com **"Mudar a situação"** como o botão forte do rodapé (só para quem gerencia, como antes).
6. **Clube E-MOTION**: o Clube é quase todo **regra** (desconto, pontos por real, presentes, limite de campanhas), que continua nas
   quatro abas, como estava. O que é **lista** virou lista padrão:
   - **Prêmios** (aba Pontos e prêmios): visões Todos, Ativos e Desativados; busca no nome, na descrição e no produto; colunas
     prêmio, pontos para trocar, produto, situação e o interruptor **"Ativo"** (o Desativar/Reativar de antes, `{ id, ativo }`, com
     "Desfazer"). O nome abre a gaveta do prêmio (o formulário de antes, com "Salvar alteração" no rodapé).
   - **Campanhas** (aba Campanhas): visões Todas, Agendadas, Enviadas e Canceladas; chip **Para quem**; busca no título, no texto, em
     quem criou e no motivo. Ordem padrão de antes (agendadas primeiro). Colunas campanha, quando sai, para quem, loja (só com mais
     de uma), situação, envio (para quantos saiu ou o motivo do cancelamento) e criada por (escondida no começo). A agendada (para
     quem gerencia) abre a gaveta de editar, com **"Cancelar esta campanha"** no fim (motivo obrigatório, como antes, que ficava no
     cartão; o "Cancelar campanha" trava enquanto grava, sem pedido em dobro, e o botão de fechar do rodapé se chama "Fechar", para
     não confundir com "Cancelar esta campanha"); enviada e cancelada abrem uma gaveta só de leitura.
   - **Um laranja por aba:** "Adicionar prêmio" e "Agendar campanha" são os fortes das listas; **"Salvar pontos" e o "Salvar" de cada
     presente passaram a secundários** (como o "Salvar limite", que já era). O selo Ligado/Desligado do Clube usa `SeloDeSituacao`. A
     primeira leitura ganhou carregando e erro com "Tentar de novo".
7. **Minha conta** (modelo Configurações, da pessoa): blocos com título e explicação à esquerda e o campo à direita (no celular, um
   embaixo do outro), usando o `Bloco` de Configurações: **Seus dados** (nome, usuário e cargos, só para ler, com quem muda), **Meu
   código** (o código do tablet da cozinha; **grava na hora pelo botão do bloco**, porque é um segredo, e não entra numa barra de
   "Alterações não salvas") e **Compras na conta do funcionário** (o extrato de antes, só quando há compras; erro com "Tentar de
   novo"). Sem menu de seções e sem busca: são dois ou três blocos (hipótese; se a tela crescer, ganha as duas peças de Configurações).
8. **Contas (`/financeiro`), Pacote contábil (`/financeiro/contabil`) e Compras de materiais (`/estoque/materiais`) continuam "em
   construção"**, como o Faturamento na parte 10: não têm dado nem rota (são das etapas do financeiro e das compras de materiais).
   Ficam com a mesma casca, a mesma permissão (financeiro fora para o caixa e o gerente não sócio, decisão 0041) e entram na lista
   padrão quando a etapa delas construir a regra e a rota.
9. **Ação em massa:** nenhuma. Nenhuma destas telas tem rota de ação em massa e esta parte não cria regra nova.
10. **Permissão:** cada tela pede a mesma ação de antes (`auditoria.ver` em Alterações e Auditoria, `comunicados.enviar`,
    `empresas.ver` (mudar a situação: `empresas.gerenciar`), `clube.ver` (gravar: `clube.gerenciar`); Minha conta, qualquer pessoa,
    só o que é dela). Os botões de gravar só aparecem para quem pode (como antes) e o servidor recusa os outros (403).
11. **Peças comuns:** nenhuma mudou. As telas usam o estilo da gaveta e dos cadastros (`cadastros/ingredientes.css`, `horarios.css`
    e `cadastros-lista.css`, importados pela página) e um CSS pequeno próprio (`auditoria.css`, `comunicados.css`, `empresas.css`,
    `minha-conta.css`); Minha conta usa `configuracoes.css` (o `Bloco`). As listas passam o `id` da lista ao `EstadoDaLista`
    (o `aria-controls` das visões sempre aponta para algo que existe) e, se uma releitura falha com a lista na tela, a lista fica,
    com o aviso e "Tentar de novo" (o mesmo ajuste da revisão da 11a). Nenhuma destas telas tem atalho de tecla (nem tinha antes);
    se ganhar, usa o `atalhoLivre` da lista padrão. Empresas e Alterações mostram 50 por página no computador (no celular, todas).

### O que mudou de lugar (nenhum comportamento saiu)
- Alterações: chips de motivo → visões; chips de período → chip Período; o resumo continua, sobre a visão.
- Auditoria: "Resultado" → visões; Ação, De e Até → gaveta "Ação e período" (botão na barra); o botão "Filtrar" → rodapé da gaveta;
  detalhes cortados na linha → inteiros na gaveta do registro; "Carregar mais" continua embaixo da lista.
- Comunicados: o formulário que ficava no alto da tela → gaveta "Novo comunicado"; os cartões dos enviados → tabela; "Ver quem leu"
  (que abria embaixo do cartão) → gaveta do comunicado; a mensagem "Comunicado enviado." → aviso rápido.
- Empresas: chips de situação → visões; o botão "Ver" → o nome da empresa (o mesmo nome para o leitor de tela, "Ver o pedido de X");
  "Mudar a situação" → rodapé da gaveta.
- Clube: "Editar", "Desativar" e "Reativar" dos cartões de prêmio → o nome abre a gaveta e o interruptor "Ativo"; "Editar" e
  "Cancelar" dos cartões de campanha → o nome abre a gaveta, com "Cancelar esta campanha" dentro dela.
- Minha conta: o cartão de dados e o cartão do código → blocos de Configurações.

### Critério de aceite e evidência (parte 11b)
- Teste de tela novo `telas-11b.spec.ts`: Alterações (visões que somam, busca sem acento, chips Estoque e Período com o `?dias=` na
  rota, Colunas e visão guardadas depois de recarregar, o resumo com os valores, carregando e erro com "Tentar de novo", celular em
  cartões, atendente e supervisor recusados com a API em 403); Auditoria (visão Recusados pedindo `resultado=recusado`, busca,
  filtro de ação na rota, gaveta do registro pelo teclado, só leitura, sem campo nem botão de mudar, carregando e erro, celular com
  a folha de baixo, supervisor e caixa recusados com 403); Comunicados (visões que somam, busca sem acento, chips, a gaveta de quem
  leu pelo teclado, um laranja só com e sem gaveta, o erro do servidor na gaveta sem gravar, o envio gravado, carregando e erro,
  celular com o "+" e a folha, supervisor e caixa recusados, ler e enviar em 403); Empresas (visões que somam, busca sem acento,
  chip Serviço, Colunas guardadas, gaveta pelo teclado com um laranja só, carregando e erro, celular, supervisor e caixa recusados,
  ler e mudar a situação em 403 sem gravar nada); Clube (prêmios: visões, busca, um laranja só, Colunas guardadas, gaveta pelo
  teclado; carregando e erro; celular; atendente recusado, gravar prêmio e cancelar campanha em 403); Minha conta (os blocos para a
  cozinheira, um laranja só, erro das compras com "Tentar de novo", celular um bloco embaixo do outro); Contas, Pacote contábil e
  Compras de materiais em construção para o financeiro e recusadas para o gerente.
- Ajustados: `alterar-pedido` (visões), `gerente` (auditoria pela visão Recusados, no celular), `avisos` (Novo comunicado e a gaveta
  de quem leu), `ajuda-nos-campos` (os campos de Comunicados e Auditoria nas gavetas), `clube` (interruptor do prêmio com Desfazer,
  visões, gaveta do prêmio; cancelar a campanha pela gaveta; a cancelada só de leitura; "Criada por" pelas Colunas), `empresas`
  (visões e busca); mais `cascas`, `menu-agrupado`, `cargos`, `visual-resumos`, `capturas` e a suíte inteira.
- `pnpm lint`, `pnpm tipos` e `pnpm teste` verdes; nenhuma rota nova (`matriz-api.teste.ts` não mudou).
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; a tela e um item aberto): `FOTOS_LAYOUT=<pasta> pnpm teste:tela
  fotos-parte-11b.spec.ts`, e a página `scripts/comparar-telas.ts`.

### Pendências da parte 11b (para o responsável decidir)
- **Contagem nas visões da Auditoria:** pede uma rota que conte por resultado (com os mesmos filtros). Hoje as visões não mostram
  número, porque a lista vem de 50 em 50.
- **Ação em massa** em Comunicados, Empresas e no Clube (ex.: mudar a situação de vários pedidos, desativar vários prêmios): não
  existe no servidor. Pede rota nova com a regra de Produtos (zod, limite, uma transação, auditoria por item, "Desfazer" como
  gravação nova).
- **Contagem das visões de Empresas com mais de 500 pedidos:** sem número (item 5). Mostrar o número de cada situação pede uma rota que
  conte por situação; ver mais de 500 de uma mesma situação pede a rota a paginar.
- **Comunicados mais antigos:** a rota traz os 30 mais recentes (como antes); "Ver mais antigos" pede rota com paginação.
- **Contas, Pacote contábil e Compras de materiais:** entram na lista padrão junto com a etapa que construir a regra e a rota.
- **Presentes do Clube:** continuam como três cartões, cada um com o seu "Salvar" (agora secundário). Se o responsável quiser,
  podem virar blocos de Configurações com a barra "Alterações não salvas".
- **Clube e Empresas "só para ver":** nenhum cargo tem `clube.ver` sem `clube.gerenciar` (nem `empresas.ver` sem
  `empresas.gerenciar`), e esta parte não muda a matriz. O caminho de quem só vê é testado sem cargo novo: em Empresas, o teste de tela
  troca no navegador a resposta do detalhe para `podeMudar: false` e confere que não há "Mudar a situação" nem campo; no Clube, onde o
  `podeGerenciar` vem da página (servidor), `apps/gestao/testes/clube-so-ver.teste.ts` monta as abas Pontos e prêmios e Campanhas fora do
  Next com `podeGerenciar` falso e confere que não há Salvar, Adicionar, Agendar, interruptor nem "Editar" (e que com verdadeiro eles
  aparecem). Se nascer um cargo só de leitura, vale um teste de tela com ele.

## Parte 12a: os aplicativos de função do caixa e do motoboy (07/12/2026)
A parte 12 (aplicativos de função no visual novo e a conferência final) foi dividida em duas: **12a, o caixa e o motoboy**
(esta) e **12b, o atendente, a produção, a estação, a entrada, o segundo fator e a conferência das 54** (depois). Telas:
Início do turno (`/caixa`), Receber (`/caixa/receber`), Mapa de mesas do caixa (`/caixa/mesas`), Motoboys (`/caixa/motoboys`),
Conta do funcionário (`/caixa/funcionario`) e Minhas entregas (`/entregas`). **Só o layout mudou.** Nenhuma rota, corpo, ação da
matriz, permissão, migração ou regra de dinheiro mudou: as mesmas chamadas, com as mesmas chaves de repetição. Só o caixa marca
Pago; a contagem do fechamento continua cega; o operador continua sem ver o fundo e o valor das sangrias depois de abrir.
**O menu continua o simples do aplicativo de função** (decisão 0012): o trilho no computador e no tablet e a barra de baixo no
celular, com os mesmos itens.

### O que foi decidido na construção (hipóteses reversíveis)
1. **A identidade da parte 1 nos aplicativos de função:** topo com o título (h1 para o leitor de tela) e a frase; um laranja só
   por área (com uma gaveta aberta, o forte é o dela e o da tela vira claro); situações com `SeloDeSituacao` e a palavra;
   gaveta à direita (`lp-gaveta`; no celular, folha de baixo) com o forte no rodapé fixo; carregando com o esqueleto e erro com
   "Tentar de novo" (`EstadoDaLista`); a ajuda dos campos das gavetas no "?" (`AjudaRecolhida`). Peças comuns usadas sem mudar o
   que fazem: `EstadoDaLista`, `AbasDeVisoes`, `BarraDaLista`, `BuscaDaLista`, `TabelaPadrao`, `CartoesDaLista`, `CartaoQueAbre`,
   `achaNaBusca`, `ordenarLinhas`, `usarCelular`, `NumerosDoPainel`/`NumeroDoPainel` e a `JanelaModal`. Nenhuma peça comum mudou.
2. **Início do turno, caixa fechado:** os 3 passos (Terminal, Lista do início do turno e Fundo de troco) em blocos numerados à
   esquerda e o **resumo fixo** à direita ("Para abrir o caixa": o terminal escolhido ou "Falta escolher", a lista "2 de 3
   conferidos" ou "Conferida" e o fundo contado, que é só a soma do que a pessoa digitou), com o **"Abrir o caixa"** (o forte),
   como a importação e a ficha. Até 60rem o resumo desce para depois dos passos. As conferências de antes (terminal, lista,
   números inteiros, motivo quando o servidor pede) continuam no envio e no servidor.
3. **Início do turno, caixa aberto:** selo **"Aberto"** (e **"Gaveta cheia"**, junto do aviso de sempre), os números do turno em
   cartões (terminal, aberto às, quantas sangrias e quantos suprimentos; **nenhum valor**) e os botões no alto: Suprimento,
   Sangria e o forte, **Fechar o caixa**. No celular os botões ficam à vista (dois em cima, o forte embaixo; a lista padrão esconde
   os botões do topo no celular, aqui não). As sangrias e os suprimentos viraram a tabela da lista padrão (no celular, cartões),
   com o motivo, quem autorizou e a hora, sem valor. Sangria, suprimento e **fechar às cegas** abrem na gaveta, com Cancelar e o
   forte no rodapé ("Lançar sangria", "Fechar o caixa"); o "Pedir ao gerente pelo celular" e a senha de quem está ao lado
   continuam no corpo, iguais.
4. **Receber:** os chips de antes viraram as **visões com a contagem** (Esperando pagamento, a inicial; Em atendimento; Pagas;
   Todas), a busca ficou **sem acento** (e continua achando pelo número do pedido), e a lista virou a tabela (no celular,
   cartões) com conta, situação (selo com a palavra; a cor segue a espera como antes: até 10 min azul, de 10 a 20 âmbar, 20 ou
   mais vermelho; a paga verde), esperando, total, **falta pagar** e o botão Receber (ou Ver, na paga). Só a conta que espera há
   mais tempo tem o botão forte (na visão "Esperando pagamento", na ordem do servidor), como o "Precisa de você" da tela Hoje.
   A ordem padrão é a do servidor; as colunas ordenam ao toque.
5. **A conta na gaveta:** no alto o nome e o selo ("Falta pagar" ou "Paga"); a conta em linhas com o **"Falta pagar" em
   destaque**; "Quem paga" e "Pagamentos" (o estornado com o selo cinza "Estornado"); Desconto ou cortesia e Dividir a conta como
   botões claros no corpo; o **troco num quadro** com o número grande. O botão forte de cada passo fica no **rodapé fixo**
   (Receber, Dividir, Aplicar, Estornar, Marcar Pago da conta zerada), com Voltar ao lado nos passos de desconto, divisão e
   estorno; conta paga, o rodapé some. O botão do rodapé leva `form=` (o formulário continua o mesmo, no corpo).
6. **Conta do funcionário:** a busca num bloco e a conta noutro (o nome, "deve R$ X" e o selo **"Deve"** ou **"Em dia"**, o
   extrato e o receber). Antes de achar uma conta com saldo, o forte é o "Ver a conta"; com ela, o "Receber". As **quitações deste
   caixa** ganharam a contagem e o selo "Estornada"; o **estorno da quitação** saiu do formulário dentro da lista e abre na
   gaveta (motivo e a senha de quem autoriza, com "Estornar a quitação" no rodapé). O extrato (`ExtratoDaConta`, que Minha conta
   também usa) não mudou.
7. **Mapa de mesas do caixa:** o mapa é o mesmo do Atendimento (`mesas/MapaDeMesas.tsx`) e já seguia o protótipo. Ganhou o aviso
   "Carregando a situação das mesas..." até a primeira leitura (antes, por um instante, todas apareciam livres) e o erro com
   "Tentar de novo". **Vale também para `/atendimento`** (parte 12b): a 12b deve manter isso.
8. **Motoboys e Minhas entregas:** as duas telas **ainda não existem** (são a página provisória do catálogo, etapas E18 e E29).
   Ganharam o topo de sempre e um aviso com o selo **"Em construção"**, a etapa e o que a tela vai fazer, no lugar do cartão
   antigo (`pagina-do-item.tsx`). A mesma página provisória também serve Contas, Pacote contábil e Faturamento (o Faturamento
   põe o painel dele embaixo do aviso) e Compras de materiais: elas ganharam o mesmo aviso novo, sem outra mudança.
9. **Bloqueio por inatividade:** o mesmo comportamento (camada sobre a tela, Esc e o voltar não tiram, recarregar não tira, a
   senha do próprio operador); o formulário ganhou o cartão e o botão "Desbloquear" na largura toda.
10. **A contagem por cédula e moeda** (`ContagemDeDinheiro`, também na contagem surpresa dos Fechamentos e na recontagem do Cofre)
    ganhou só acabamento no `caixa.css` (números alinhados à direita, o total maior, a largura toda no celular). Nenhum valor novo
    aparece: continua a soma do que a pessoa digita.

### O que mudou de lugar (nenhum comportamento saiu)
- Início do turno: "Abrir o caixa" foi para o resumo à direita (no celular, depois dos passos); Suprimento, Sangria e Fechar o
  caixa foram para o alto, ao lado do título; "Lançar sangria/suprimento" e "Fechar o caixa" da gaveta foram para o rodapé fixo.
- Receber: os filtros em chips viraram abas; a conta ganhou o rodapé com o forte; Desconto e Dividir subiram para logo depois da
  conta (antes ficavam ao lado do Receber, no fim); "Mostrar todos os exemplos" saiu da gaveta da conta (a ajuda de cada campo
  ficou no "?").
- Conta do funcionário: o estorno da quitação saiu da lista para a gaveta.
- Atalhos de teclado, leitura das cédulas, impressão e sons: o caixa não tinha atalho próprio além do Enter em "Acrescentar
  pessoa" (continua), nem impressão (a do QR da mesa, no Mapa de mesas, continua para quem numera as mesas) nem som; a vibração da
  barra de baixo é da casca e não mudou. A contagem por cédula é a mesma. Os avisos (sucesso e erro) continuam, agora com
  `role="status"` nos de sucesso.

### Critério de aceite e evidência (parte 12a)
- Teste de tela novo `apps-caixa-12a.spec.ts`: o **turno inteiro** no tablet (abrir com o resumo e um laranja só, caixa aberto com
  o selo e sem valor, sangria na gaveta com o forte no rodapé, **receber com pagamento misto** (Pix de R$ 5,00 e o resto em
  dinheiro) **e troco** conferido pela conta, a conta passa para "Pagas", e **fechar às cegas** sem esperado na tela); o
  **celular** (os botões do caixa à vista, a barra de baixo do aplicativo, a sangria em folha de baixo, Receber em cartões e o
  rodapé fixo com alvos de 48 px); **carregando e erro com "Tentar de novo"** no Início do turno e no Receber; a conta do
  funcionário (o forte muda, "Deve" e "Em dia", o estorno da quitação na gaveta); **permissões**: gerente, supervisor, atendente e
  motoboy recusados nas três telas do caixa, sem os itens no menu, e a API respondendo 403 (`/api/caixa`, `/api/caixa/contas`,
  abrir, movimento, receber, fechar, quitar e quitações); o motoboy só com "Minhas entregas" (celular e tablet) e recusado em
  Motoboys; o caixa recusado em Minhas entregas.
- `caixa.spec.ts` (o de antes, todo verde): só um ajuste, que era uma corrida do próprio teste: ele conferia se o servidor pedia o
  motivo do fundo antes de a resposta chegar; agora espera "caixa aberto" ou o campo do motivo.
- Mais `cascas`, `cargos`, `abas-prototipo` (mesas do caixa e do atendente) e a suíte inteira.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; caixa fechado e aberto, sangria e fechamento abertos, Receber com a
  conta e o troco, mesas, conta do funcionário, Motoboys e Minhas entregas): `FOTOS_LAYOUT=<pasta> pnpm teste:tela
  fotos-parte-12a.spec.ts`, e a página `scripts/comparar-telas.ts`.

### Pendências da parte 12a (para o responsável decidir)
- **"O motoboy só vê as entregas dele"** ainda não dá para conferir na tela: Minhas entregas (E29) e Motoboys (E18) não existem;
  hoje a regra é só a da matriz (`entregas.proprias` só para o motoboy; o caixa e os outros cargos são recusados). Quando a E29
  chegar, a lista dele precisa vir filtrada pelo servidor.
- **O resumo do Receber com o total esperando** (ex.: "3 contas, R$ 120,00 a receber"): seria uma conta a mais na tela ou uma
  leitura nova no servidor; não entrou.
- **Gaveta cheia:** hoje é o aviso e o selo. Um botão "Fazer a sangria" dentro do aviso seria só atalho, mas repetiria o botão
  Sangria do alto.
- **Contagem em duas colunas no computador** (cédulas ao lado das moedas, para caber sem rolar): mexe na `ContagemDeDinheiro`,
  que o Cofre e a contagem surpresa também usam; ficou para a conferência da 12b.
- **Senha local dos papéis do site nos testes em paralelo:** cada cópia do repositório sorteia a própria senha local do
  `erp_site` (`.env.site`), e o papel é um só no PostgreSQL; duas suítes de tela rodando ao mesmo tempo em cópias diferentes
  trocam a senha uma da outra (o site cai para a vitrine guardada). Combinado nas obras em paralelo: todo comando de teste
  exporta as mesmas senhas fictícias (`ERP_SENHA_SITE` e `ERP_SENHA_SITE_ORCAMENTO`). Um jeito fixo (ex.: no `CLAUDE.md` ou no
  próprio `papel-do-site.ts`) fica para decidir. Não é desta parte, mas apareceu aqui.

## Parte 12b: atendente, cozinha e as telas sem casca (07/12/2026)
A parte 12 (aplicativos de função no visual novo) foi dividida em duas: **12a, o caixa e o motoboy** (outra obra) e **12b,
esta**: o aplicativo do **atendente** (Mesas `/atendimento`, Novo pedido `/atendimento/novo-pedido`, Meus pedidos
`/atendimento/pedidos`), o da **cozinha** (Produção `/producao`, modelo painel; o tablet da estação `/estacao`, sem casca) e as
telas sem casca **Entrar** (`/entrar`) e **Segundo fator** (`/segundo-fator`). **Só o layout mudou.** Nenhuma rota, corpo de
rota, ação da matriz, permissão, migração, regra de dinheiro, de estoque, de pedido ou de produção mudou; os endereços são os
mesmos. O RC-01 está intocado: lançar, alterar com motivo, QR da mesa, comanda, Peguei/Entregue, situações por item,
elevador, temporizador, estimativa, sons e avisos da produção, tudo pelo caminho de sempre; a baixa continua uma só, no envio.
O atendente marca Entregue, nunca Pago. O inventário continua com 54 telas.

### O que foi decidido na construção (hipóteses reversíveis)
1. **O menu simples do aplicativo de função continua** (decisão 0012, item 1 desta decisão): trilho de ícones no computador e no
   tablet, barra de baixo no celular com o botão redondo "Novo pedido" do atendente. A casca, o trilho, a barra de baixo, a faixa
   de retiradas (Peguei) e o **mapa de mesas** (`mesas/MapaDeMesas.tsx` e `PaginaDeMesas.tsx`) são **peças comuns com o caixa**
   (`/caixa/mesas`, parte 12a) e **não mudaram** aqui, para não mexer nas telas da outra obra.
2. **Mesas (atendente):** nenhuma mudança nesta parte. O mapa já é o do protótipo A na identidade da parte 1: situação com a
   palavra (Livre, Ocupada com o tempo, Pedindo a conta) e legenda, filtros por situação, a mesa abre uma janela no meio (no
   celular, uma folha de baixo) com um botão forte ("Abrir pedido" ou "Ver a comanda"), claro e escuro pelas variáveis. O carregando
   ("Carregando a situação das mesas...") e o erro com "Tentar de novo" vieram da parte 12a, na peça comum, e valem aqui também
   (mantidos, conferidos pelos testes de Mesas do `abas-prototipo.spec.ts`).
3. **Novo pedido:** a busca é a da lista padrão (`BuscaDaLista`, **sem acento**: "pao" acha "Pão de queijo"); as categorias
   continuam em chips (no celular rolam para o lado numa linha); o cardápio tem **carregando** (esqueleto), **erro com "Tentar de
   novo"** (antes só o aviso) e vazio com o próximo passo, pelo `EstadoDaLista`; se uma releitura falha com o cardápio na tela, ele
   fica, com o aviso e "Tentar de novo". O selo do produto virou `SeloDeSituacao` com a palavra de antes (Últimas unidades =
   atenção; Esgotado e Acabou = urgente; "Volta às ..." e Fora do horário = inativo, cinza, antes vermelho). A fila de agora virou
   uma pílula de informação com o relógio. As janelas **Escolher** (tamanho, combo, adicionais, quantidade, observação),
   **Alterar** (o que já foi para a cozinha, com motivo) e **Conferir com o cliente** (QR da mesa) viraram a **gaveta da lista
   padrão** (`lp-gaveta`: à direita no computador, folha de baixo no celular), com o nome e o preço no alto e o rodapé fixo com o
   que falta escolher, o erro do servidor, "Cancelar" e o botão forte ("Lançar R$ ...", "Tirar Nx (R$ ...)", "Enviar os de ...")
   sempre à vista (`atendimento/novo-pedido/RodapeDaJanela.tsx`). **Comanda:** a mesma (rodadas, situação de cada item na produção
   com as cores das etapas, Marcar entregue com a confirmação, liberar com a senha, como receber, previsão, pedir a conta,
   desistir). **No celular**, o resumo fixo ("Mesa 7, 3 itens" e "Enviar") **some quando o total da comanda está à vista**: um
   botão forte por vez (antes os dois "Enviar" apareciam juntos no fim da página). A comanda continua na própria página no celular,
   embaixo do cardápio (ver pendências).
4. **Meus pedidos** virou a **lista padrão**: topo com a frase e o botão forte "Pedido no balcão" (no celular o topo esconde o
   botão: vale o "Novo pedido" redondo da barra); **visões por tipo** (Todos, Mesas, Balcão, Retirada) **com a contagem** (antes
   chips); busca sem acento (no nome, no número da comanda e em quem abriu); tabela com pedido (o nome é o link para a comanda,
   "Comanda N" embaixo), situação com a palavra (**"N itens sem enviar"** em âmbar, **"Tudo na cozinha"** em verde, "Sem itens" em
   cinza), aberta há, quem abriu (só para quem vê todos, como antes), o que está na cozinha (itens e valor) e "Abrir"; ordem por
   coluna. Visão e ordem guardadas neste aparelho, por pessoa (`erp.lista.meus-pedidos.<usuário>`). Carregando, erro com "Tentar de
   novo", vazio com o próximo passo ("Ver as mesas" ou "Limpar a busca"); a releitura de 15 em 15 s que falha deixa a lista na tela
   com o aviso. No celular, **cartões** com a situação ao lado e "Abrir" embaixo. A taxa de serviço (dono e administrador) continua
   embaixo, igual.
5. **Produção** no **modelo painel** (peças da parte 10): as três colunas ao vivo continuam (Na fila, Em preparo, Pronto, com as
   **mesmas cores fortes das etapas**, atualizando a cada 3 s); a legenda à parte saiu e **o que cada coluna quer dizer ficou
   embaixo do nome dela** ("Esperando começar.", "A cozinha está fazendo.", "Chamar o atendente."); o cartão atrasado ou perto do
   prazo leva a palavra num selo ("Atrasado", "Perto do prazo"), além da faixa de cor; o erro tem "Tentar de novo". **Fila de
   agora** virou um `BlocoDoPainel` com um número por área (Cozinha e Cafeteria: "12 min de fila" ou "sem fila") e a tabela por
   tipo. **Prometido x realizado** virou um bloco com o período em pílulas (`PeriodosDoPainel`: últimas 24 horas, 7 e 30 dias) e os
   números em cartões (No prazo "de N envios", Atrasadas com o atraso médio e o maior, Ainda na produção), mais as tabelas de antes
   (os mais atrasados, com o selo "Atrasou N min", e as sugestões de tempo de preparo). **O que está à venda agora** virou a lista
   padrão dentro de um bloco: visões Todos e Com aviso com a contagem, busca sem acento, tabela (produto com a categoria, situação
   com a palavra, estoque e quem marcou, "Acabou"/"Voltou" só para quem pode, como antes) e cartões no celular. Cada bloco tem
   carregando e erro com "Tentar de novo". A letra maior do tablet continua (`data-aparelho="tablet"`).
6. **Tablet da estação (sem casca):** o topo virou uma barra fina (o símbolo da marca, o nome da estação, quem está aqui com a foto
   menor e "(ativa)", e "Tela cheia" à direita), sem o filete colorido. Os cartões dos pedidos e os itens **mantêm as cores de
   situação da produção** (RC-10 §3: Novo branco, Na fila azul, Em preparo verde/amarelo/vermelho pelo tempo, Pronto verde forte,
   tirado riscado), agora como faixas por dentro (sem borda grossa), e **o cartão leva a palavra**: "Atrasado", "Atenção ao tempo",
   "Tudo pronto" e "Prioridade". O gargalo virou cartões pequenos com "Maior fila" na pior. A equipe: cartões com a situação num
   selo (Ativa agora / Está aqui em verde, Em outra estação em cinza, "Código bloqueado: chame o supervisor" em vermelho). O teclado
   do código: números grandes (76 px) claros em vez de laranja (um laranja só: as bolinhas preenchidas), Apagar e Cancelar mais
   discretos. O aviso "Som desligado" continua fixo embaixo, e a página ganhou um espaço fixo no fim para ele não cobrir a última
   linha (fixo de propósito: o aviso some no primeiro toque, e mudar a altura da página nesse toque faria o clique cair em outro
   botão). O erro antes da primeira leitura ganhou "Tentar de novo". Sons, campainha, sem conexão, desfazer em 30 s, elevador,
   prioridade, tela cheia e o aviso de desligamento (estender 30 min) são os mesmos.
7. **Entrar e Segundo fator (sem casca):** a marca em cima e um cartão só, no acabamento Balcão (campos de borda fina, botão forte
   de largura inteira, aviso com filete, "Mostrar todos os exemplos" discreto); no escuro aparece a logo de fundo escuro. Entrar
   ganhou embaixo do cartão a frase "Esqueceu a senha? Peça ao gerente para criar outra." (o mesmo que o exemplo do campo já dizia).
   **A segurança é a mesma:** o limite de tentativas e a mensagem única ("Usuário ou senha incorretos.", que não diz se o usuário
   existe) vêm do servidor; a senha e o código só vão no corpo do POST, nunca em preferência, registro ou endereço. O segundo fator
   é o **código do aplicativo autenticador** (QR na primeira vez, código à mão e os 6 números). A "aprovação pelo celular" que
   existe no sistema é a das autorizações do caixa (sangria, estorno; telas da parte 12a), não a da entrada: nada disso mudou aqui.
8. **Tema escuro sem sessão:** Entrar e o tablet da estação não têm pessoa com sessão; o tema vem da escolha da pessoa (decisão
   0030), então abrem no claro, como antes. As duas telas ficaram certas no escuro (só variáveis do tema), conferido nas fotos com
   o escuro ligado na página (ver pendências). O Segundo fator já segue o tema de quem está entrando.
9. **Correção junto (pedida pelo maestro): o toque antes de a comanda chegar.** Causa da falha intermitente do CI de 06/12/2026
   (`abas-prototipo.spec.ts`, "alvos de 44 px": 3 linhas em vez de 2): com a comanda da mesa (ou do pedido aberto pela lista) ainda
   chegando, o toque no produto não achava a linha que já estava na comanda e lançava **outra linha do mesmo produto** em vez de
   somar (o servidor reaproveita o pedido aberto da mesa, então o item entrava, só que repetido). O teste já esperava a comanda
   desde 06/12 ("Carregando a comanda…"), mas o defeito de uso continuava (o atendente abre a mesa e toca rápido). Agora **o
   cardápio fica travado até a comanda chegar** (os cartões ficam claros, como os que não vendem) e, **se a primeira leitura falha**
   (a da comanda ou a do pedido da mesa), continua travado com o erro e **"Tentar de novo"**: sem a comanda, não se lança no escuro.
   As releituras que falham depois continuam só avisando (a última comanda lida vale). Nenhuma rota nem regra do servidor mudou.
10. **Ajustes da revisão (08/12/2026):**
    - **Pedido da mesa que fecha com a tela aberta** (o caixa recebeu e foi entregue, ou desistiram em outro aparelho): antes a tela
      travava em "Pedido não encontrado." e o "Tentar de novo" pedia o mesmo pedido fechado. Agora, na mesa, a leitura da comanda
      que volta "não encontrado" (ou fechado, para quem vê todos) **volta a procurar a comanda aberta da mesa** (outra, ou a mesa
      livre), com o aviso "A comanda anterior desta mesa foi fechada."; vale na primeira leitura, na releitura de 10 em 10 s e no
      "Tentar de novo" (que, na mesa, sempre procura pela mesa). O próximo item abre outro pedido com uma **chave nova** (a de antes é
      do pedido fechado e cairia nele). Resposta atrasada de um pedido que já não é o da tela é ignorada.
    - **Sugestões de tempo de preparo** aparecem também quando o período não tem envio (vêm das medidas, não do período; o estado
      vazio do Prometido x realizado escondia as duas coisas).
    - **Senha e código nunca no endereço, mesmo sem JavaScript** (o problema já existia antes da 12b): antes de o JavaScript carregar,
      o Enter mandava o formulário de entrar (e o do código do segundo fator) pelo jeito padrão do navegador, um GET com
      `?login=...&senha=...` (ou `?codigo=...`) no endereço, que fica no histórico do aparelho. Agora os dois formulários são **POST**
      para a própria página com `?sem-js=1` (`/entrar?sem-js=1`, `/segundo-fator?sem-js=1`): a senha e o código vão no corpo, a página
      **não confere nada** e só mostra "A página ainda não tinha terminado de carregar... tente de novo". Quem entra continua sendo só a
      API de sessão (`POST /api/sessao` e `/api/sessao/segundo-fator`), com o limite de tentativas; nenhuma rota de API mudou. Os outros
      campos de senha da gestão (liberar venda, caixa, criar funcionário) só aparecem depois de o JavaScript carregar, numa gaveta ou
      num bloco aberto por um toque, e são enviados pelo próprio JavaScript (`onSubmit` com `preventDefault`): não vão para o endereço.
      A maioria não tem `name`; o de criar funcionário (`funcionarios/Funcionarios.tsx`) tem `name="senha"` porque o formulário é lido
      com `FormData`, mas a gaveta dele não existe sem o JavaScript.

### Peças
- **Nova:** `apps/gestao/app/sem-casca.css` (carregada no layout raiz): o acabamento de `balcao.css` (botões, campos, cartão,
  avisos, selos, ajuda dos campos) para as telas fora da casca, pela classe `sem-casca` no elemento de fora; e o estilo da entrada
  (marca, cartão, logo por tema). Usada em Entrar, Segundo fator e no tablet da estação.
- **Do tablet:** o estilo da estação, da produção no tablet, do teclado e do aviso de desligamento saiu de `gestao.css` para
  `apps/gestao/app/estacao/estacao.css` (importado pela própria tela), refeito sem borda grossa.
- **Comuns, sem mudança:** `lista-padrao/` (TopoDaLista, AbasDeVisoes, BarraDaLista, BuscaDaLista, TabelaPadrao, CartoesDaLista,
  CartaoQueAbre, NomeQueAbre, EstadoDaLista, usarPreferenciaDaLista, achaNaBusca), `painel/Painel.tsx` (BlocoDoPainel,
  NumerosDoPainel, NumeroDoPainel, PeriodosDoPainel), `JanelaModal`, `SeloDeSituacao`, a casca, o menu simples e o mapa de mesas.
  Nenhum atalho de tecla novo (as telas não tinham); se ganharem, usam o `atalhoLivre`.

### O que mudou de lugar (nenhum comportamento saiu)
- Novo pedido: o botão "Lançar"/"Gravar observação" da janela de escolher, o "Tirar Nx" da janela de alterar e os "Enviar" da
  conferência com o cliente → rodapé fixo da gaveta, com "Cancelar"; o "o que falta escolher" e o erro → o mesmo rodapé; a busca →
  antes das categorias; no celular, o resumo fixo some com o total da comanda à vista.
- Meus pedidos: chips por tipo → visões com a contagem; "Pedido no balcão" (que ficava ao lado da busca) → topo da lista; o cartão de
  cada pedido → linha da tabela (computador) ou cartão (celular); "Abrir" → o nome do pedido (e o "Abrir" no fim da linha).
- Produção: a legenda das cores → embaixo do nome de cada coluna; "Cozinha: 12 min de fila" → cartões do bloco Fila de agora; os
  números do prometido → cartões; os chips de período → pílulas (`aria-current` em vez de `aria-pressed`); os chips Todos e Com aviso
  → visões com a contagem; a lista de produtos → tabela (cartões no celular).
- Tablet: "Tela cheia" → o fim do topo; a palavra da cor do cartão → selo no cartão; o estado da pessoa → selo.
- Entrar e Segundo fator: nada saiu; o Segundo fator ganhou a marca em cima.

### Critério de aceite e evidência (parte 12b)
- Teste de tela novo `apps-12b.spec.ts`: o pedido inteiro (atendente no celular lança café e pão de queijo e envia; **altera com
  motivo** pela gaveta, que é a folha de baixo no celular, com o "Tirar" travado até escolher; a cozinha recebe no tablet com o item
  riscado, Iniciar, Pronto e "Tudo pronto"; a Produção mostra na coluna Pronto; o atendente recebe o aviso, Peguei e Entregue; a
  comanda mostra "Entregue às"; **Pago pela API do caixa recusado (403)** e nenhum pagamento gravado; **nenhuma baixa nova** depois
  do envio e **um ticket só**); Meus pedidos (erro com "Tentar de novo", visões que somam, situação com a palavra, busca sem acento,
  visão guardada depois de recarregar, um laranja só, cartões no celular que abrem a comanda); Novo pedido (erro do cardápio com
  "Tentar de novo", busca sem acento, a gaveta de escolher à direita com um laranja só, o que falta escolher no rodapé e o lançamento
  com a observação); **a comanda que demora** (o toque logo ao abrir a mesa espera e soma na mesma linha: 1 linha com 2, conferido no
  banco; este teste falha sem a correção do item 9, com 2 linhas), a leitura da comanda e a do pedido da mesa que falham (cardápio
  travado, erro e "Tentar de novo", depois soma de novo na mesma linha); Produção (erro com "Tentar de novo", os três blocos, o número da fila por área, o período em pílula, visões e
  "Acabou" da cozinheira, celular em cartões; **permissões**: cozinheira recusada em Meus pedidos e em `POST /api/pedidos` (403);
  atendente recusado na Produção, em `GET /api/producao/painel` e `POST /api/producao/acabou` (403); caixa recusado em Meus
  pedidos); Entrar e Segundo fator (sem menu, no celular e no tablet sem estouro; **a mesma mensagem para usuário inexistente e
  senha errada**; nada de senha no endereço; a logo do escuro; o dono configura pelo QR e entra; código errado recusado, sem ir para
  o endereço); o tablet sem menu, deitado e em pé sem estouro.
- Da revisão (08/12/2026), no mesmo `apps-12b.spec.ts`: a **baixa de verdade** (um bolo de teste com ficha e 2 kg de farinha na área
  da cafeteria: o envio baixa uma vez, e alterar, Iniciar, Pronto, Peguei e Entregue não baixam de novo); o **"Tentar de novo" da
  Produção e da comanda com os relógios da página parados** (`page.clock`): só o clique lê de novo, e a contagem de leituras sobe 1;
  com o botão quebrado de propósito, os dois testes falham; as **sugestões de tempo** com o período vazio (resposta da API com `total
  0` e uma sugestão); o **pedido da mesa que fecha** (antes da primeira leitura, na releitura de 10 em 10 s e com o "Tentar de novo"),
  que falha sem a correção; e **Entrar e Segundo fator com o JavaScript desligado** (`javaScriptEnabled: false`): o Enter leva a
  `/entrar?sem-js=1` e a `/segundo-fator?sem-js=1`, sem senha, usuário nem código no endereço, sem sessão aberta (na versão de antes
  o endereço ficava `/entrar?login=atendente&senha=...`).
- Ajustados: `abas-prototipo` (Meus pedidos pelo cartão; a Produção pelo que cada coluna quer dizer) e `estimativa` (o número da fila
  por área e o período com `aria-current`). Passaram sem mudança: `estacao`, `producao-telas`, `retiradas`, `alterar-pedido`,
  `disponibilidade`, `mesa-qr`, `historico`, `combos`, `ajuda-nos-campos`, `tela-cheia` e a suíte inteira.
- `pnpm lint`, `pnpm tipos` e `pnpm teste` verdes; nenhuma rota nova (`matriz-api.teste.ts` não mudou).
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; Mesas e a mesa aberta, Novo pedido da mesa, do balcão e a gaveta de
  escolher, Meus pedidos, Produção, o tablet e o teclado, Entrar, Entrar com erro e o Segundo fator):
  `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-12b.spec.ts`, e a página `scripts/comparar-telas.ts`.

### Pendências da parte 12b (para o responsável decidir)
- **Comanda como folha de baixo no celular:** hoje a comanda fica na página, embaixo do cardápio, com o resumo fixo que leva até ela.
  Numa folha de baixo o atendente veria a comanda por cima do cardápio, mas com um toque a mais para ver o que já lançou. Só layout;
  muda o caminho que a equipe já conhece.
- **Tema escuro no tablet da estação:** o tablet não tem pessoa com sessão, e o tema é da pessoa (decisão 0030). Ligar o escuro no
  tablet pede guardar a escolha por aparelho ou por estação (rota nova) ou seguir a pessoa ativa.
- **Item aberto do trilho dos aplicativos de função** ainda usa a brasa suave (`--cor-brasa-suave` com a letra laranja), não o marrom
  suave do menu agrupado (`--menu-ativo-*`). É peça comum com o caixa e o motoboy: vale decidir junto, na conferência final.

## Conferência final (08/12/2026)
Três revisores conferiram todas as telas no layout novo (grupos A, B e C; retratos e medidas na pasta da conferência). A
correção foi feita na branch `fix/layout-conferencia`, **só layout e acabamento**: nenhuma rota, migração nem regra de
negócio nova. As três exceções que mexem em dado ou em menu por permissão estão marcadas **(revisor)** abaixo. As quatro
telas nunca convertidas (Histórico, linha do tempo do pedido, Autorizações e `/gestao`) e as telas do Estoque ficaram com
outras obras.

### O que foi corrigido
**Grupo C**
1. **Configurações › Loja e horários no layout novo** (bloqueante): a faixa "Vendendo agora", os dias da grade, as datas
   especiais e as pausas viraram **linhas** com a linha fina (antes, cartões com filete laranja de 6 px dentro do cartão da
   seção); as escolhas (Aberta, Igual à loja, Fechado…) são pílulas de 1 px com a escolhida em marrom suave. A mesma grade
   serve a gaveta da categoria e o desconto do Clube. Teste: nenhuma borda de 2 px ou mais com cor e nenhum cartão dentro de
   cartão (1440 claro e escuro, 390 escuro).
2. **Tipos de produção** (bloqueante): o vão de ~115 px por tipo vinha de `grid-row: 1 / span 20` com `row-gap` na linha
   `hor-cat` (peça comum). A linha usa só a coluna das ações e o espaço entre os textos é margem; as outras telas com
   `hor-cat` (Categorias, Clube, quitações do caixa…) ficam iguais. Teste: cada linha com até 110 px (hoje 68).
3. Configurações: toda seção que falha ao ler mostra o aviso com **"Tentar de novo"** (`ErroDaLeitura`); em Estações, o
   "Carregando..." eterno junto do erro saiu.
4. A coluna da esquerda e a rolagem até o bloco respeitam a altura do topo (`--altura-topo`).
5. "Capacidade em cada turno" sem a tabela com sombra dentro do cartão; "Escolher a tela" do tamanho do texto; campos com
   "R$", "%" e "min" dentro da caixa (`Campo` com `prefixo`/`sufixo`); ícone novo do terminal.
6. Relatório de vendas: valor do detalhe com 22 px; no celular o nome do grupo aparece inteiro ou não aparece.
7. Alterações: "Quem tirou e quando" separados; lista vazia sugere 30 ou 90 dias.
8. Auditoria: o vazio diz o certo com e sem filtro e dá o próximo passo.
9. Clube: selos não quebram ("Cancelada"); "Clube desligado" diz de quê; Prêmios e Campanhas no molde da lista padrão (sem
   cartão dentro de cartão); "Desconto do app" no layout novo (sem bordas de 6 e de 2 px).
10. Minha conta: topo "Minha conta"; cargos em pílula neutra, como em Funcionários.
11. Funcionários: lista vazia com o próximo passo.
12. Menu: nomes compridos quebram em duas linhas; "Arrumar o menu" e a barra de baixo usam o nome curto; o topo do celular
    usa até duas linhas.
13. **Busca Ctrl+K pelos nomes de antes:** as seis telas que viraram Configurações ("turnos", "estações", "preços no site",
    "ajustes do caixa", "tipos de produção", "horários de venda"…), "cargos", "permissões" e "minha conta", **com a
    permissão da tela de destino** (o supervisor não acha Turnos nem Ajustes do caixa; o caixa não acha Configurações nem
    Cargos). Testes contra PostgreSQL em `busca-geral.teste.ts`.
14. Tela recusada: o menu e a barra de baixo do aplicativo da própria pessoa e o topo **"Sem acesso"**.
15. Fundo atrás da gaveta da lista padrão quase transparente (8%) também no escuro; a janela de pergunta segue com 45%.
16. "?" da ajuda com 44 px no computador e 48 no celular.

**Grupo A**
1. Topo das páginas fora do menu: a página informa `titulo` e/ou `pai` à `Casca` (ficha aberta acende "Fichas técnicas",
   Importar planilha, Minha conta, Alertas da cozinheira). O mecanismo é genérico; `/historico/[id]` fica com a obra das
   telas faltantes.
2. Hoje: os links dos blocos com alvo de 44/48 px. O **lançador** dos cargos com mais de um aplicativo passou ao visual novo
   (um cartão com uma linha por aplicativo: ícone, nome e para que serve), com a mesma função.
3. Alertas: carregando e erro com "Tentar de novo"; as contagens das abas só aparecem depois de ler.
4. Busca da lista padrão na largura toda no celular (a causa era o `space-between` da barra); saíram os remendos de
   Fechamentos e do Caixa (B11).
5. Alvos de 44/48 px no ordenar, no nome que abre e no "?".
6. **Gaveta de Embalagens** convertida para a gaveta padrão (também dentro do ingrediente): sem tipo pintado de laranja,
   sem bordas de 2 px, sem faixa laranja; no celular, folha de baixo com alça.
7. Ingredientes › Adicionar › Rápido: o "?" no lugar de "Ver exemplo", sem caixa dentro de caixa; o texto aponta o menu
   atual (Cardápio › Embalagens).
8. Produtos: vazio com o próximo passo. Fichas: busca "Buscar (ex.: …)".
9. Ficha aberta só para ler no visual novo (pílulas neutras, selo de situação, sem filete grosso); "Tamanho da porção
   (opcional)" alinhado aos outros campos.
10. Importar: opções em pílula de 1 px (a mesma peça das outras telas), resultado em linhas dentro do cartão do passo 4,
    introdução de uma frase.
11. Cargo de aplicativo de função numa tela recusada no celular: a barra de baixo continua (junto com o C14).
12. **(revisor)** `/api/fichas` não manda mais o limite do alerta de custo (`limiteCustoPb`) para quem não tem
    `custos.ver` (vai nulo), como Produtos e a prévia já faziam. Teste contra PostgreSQL em `fichas.teste.ts`.
13. Adicionais: cada item do grupo é uma linha (sem o cartão com faixa laranja), em Adicionais e em Produtos.

**Grupo B**
1. **(revisor)** O item **Custos do estoque** (antes "Custos da área"; o nome agora bate com o título da tela) do
   aplicativo **Estoque e compras** só aparece para quem tem uma área do estoque
   (`exigeUmaDe: ["estoque.cozinha", "estoque.salao"]`, o mesmo critério do servidor, `exigirAlgumaArea`); a regra do
   servidor não mudou. Para o financeiro, esse aplicativo fica só com Compras de materiais. Testes: domínio
   (`aplicativos.teste.ts`: os itens do Estoque para o financeiro) e tela (`conferencia-final.spec.ts`: o financeiro em
   Compras de materiais não vê Custos; sem o `exigeUmaDe` o teste falha, conferido).
2. Gaveta com estilo em toda tela (`janela.css` global; antes faltava no Consumo dos funcionários e no Relatório de vendas).
   Consumo: carregando e erro com "Tentar de novo"; cartões do painel alinhados no alto ("Deve hoje", "Perdas").
3. Fechamentos: "Caixas abertos agora" e "Resumo do dia" com erro e "Tentar de novo"; data do resumo do tamanho certo; a
   frase do topo segue a permissão (quem não confere não lê "esperam a sua conferência").
4. **(revisor, hipótese reversível)** O aplicativo Financeiro ganhou o item **Cofre** (só ver: a ação `financeiro.ver`,
   que o servidor já aceitava pelo endereço); a frase do Cofre segue a permissão (quem não reconta não lê "conte e
   registre"); exemplo da busca "Buscar (ex.: Caixa 1)". Recontar continua só de quem tem a ação (o servidor recusa o
   financeiro, `caixa-fechamento.teste.ts`); teste de tela curto: o financeiro vê o Cofre no menu, o envelope abre só
   para ver e não há "Recontar".
5. Caixa: na gaveta "Fechar o caixa" o botão de sair é "Voltar" (`JanelaModal` com `textoDoFechar`); ícones sem repetir
   (Turno, Contas, Vendas, Faturamento e Consumo com ícones próprios).
6. Receber: páginas de 50 como a lista padrão; espera longa em horas e dias ("há 34 dias", não "há 49687 min";
   `textoDaEspera`, com teste); no celular o selo fica embaixo do nome e o valor nunca quebra ("Falta pagar R$ 97,20").
7. Mapa de mesas (Caixa e Atendimento): sem a primeira leitura nenhuma mesa aparece "Livre": cinza com "Lendo..." ou "Não
   lida", o resumo diz só quantas mesas há e os filtros por situação esperam a leitura (a 12a dava como resolvido, mas o
   mapa ainda pintava tudo de livre).
8. Conta do funcionário: "Quitações feitas neste caixa" com erro e "Tentar de novo" (antes sumia calada).
9. Barra de baixo: o "Mais" mostra o nome curto da tela aberta; menu lateral sem nomes cortados (junto com o C12).
10. e 11. Iguais ao C14/A11 e ao A4.

**Pedidos extras do coordenador**
- **Aviso "Seu turno acabou"** (casca comum): ficava dentro da fileira de ícones do topo e, com o campo de senha, deixava
  a página com 931 px no celular de 390. Agora aparece no começo do conteúdo (um lugar na `Casca`), com o botão claro
  "Continuo no …". Teste que força o fim do turno só na sessão do teste (sem depender do relógio), no celular e no
  computador, com `semEstouroDeLargura`. **Hora do dia nos testes de tela:** a semente troca de turno às 12:00 e à
  meia-noite de São Paulo; quem entrava pouco antes via o aviso no meio do teste (a suíte desta branch falhou assim às
  12:00). No banco de tela (só nele, `preparar-banco.ts`), toda sessão nova fica no turno por um dia.
- **`cascas.spec.ts`:** a visita das telas foi dividida por aplicativo, em partes de até 5 telas (antes, um teste por cargo;
  o do sócio investidor visitava ~35 telas em 3 tamanhos e passava de 60 s). A mesma cobertura: o último teste confere
  que todo item do catálogo foi visitado.

Testes novos: `conferencia-final.spec.ts` (tela), `busca-geral.teste.ts` (sinônimos), `caixa-espera.teste.ts`,
`aplicativos.teste.ts` e `fichas.teste.ts` (ajustados). Fotos antes e depois: `FOTOS_LAYOUT=<pasta> pnpm teste:tela
fotos-conferencia.spec.ts` e `scripts/comparar-telas.ts`.

### Pendências da conferência final (para o responsável decidir)
- **O financeiro deve ver os custos do estoque?** Hoje o servidor exige uma área do estoque para os relatórios de custo; o
  item saiu do menu do financeiro até a decisão. Se sim, muda a regra do servidor (permissão) e o item volta.
  **Respondida em 15/12/2026: sim.** Feito na decisão 0064 (`custos.ver_estoque`, só para ler); o item voltou ao menu dele.
- **Cofre no aplicativo Financeiro, só para ver:** hipótese reversível; se o financeiro não deve ver o cofre, tira-se o item
  e a ação do servidor numa mudança de permissão.
- **Receber no celular:** os cartões seguem em sequência, sem páginas, como em toda lista padrão. Com centenas de contas a
  página fica longa; páginas (ou "ver mais") nos cartões seriam para todas as listas de uma vez.
- **Mapa sem leitura:** a mesa abre a janela com "Abrir a mesa", que leva ao novo pedido daquela mesa (a página confere se já
  há comanda). Se preferir, a mesa pode ficar sem toque até a leitura chegar.

## Conferência final — Estoque (08/12/2026)
A conferência final do layout novo (grupo B) achou problemas nas telas do Estoque. A promessa ao responsável é que **toda
aba** fica no layout novo: as abas **Contagem** e **Dar entrada**, que a parte 6 (item 10) tinha deixado "como estavam",
também passaram para o layout novo. **Só layout e estados.** Nenhuma regra de estoque, de contagem ou de entrada, rota de
API, corpo, ação da matriz, permissão ou migração mudou: as mesmas chamadas, com os mesmos corpos (a entrada com a mesma
chave contra toque duplo). A contagem continua cega e cada cargo vê o mesmo de antes (valor e custo só com `custos.ver`).

### O que mudou em cada tela (hipóteses reversíveis)
1. **Estoque da cozinha e do salão** (`/estoque`, `/estoque/salao`): carregando com o **esqueleto** e erro com **"Tentar de
   novo"** (`EstadoDaLista`, a peça da lista padrão), no lugar da palavra "Carregando..." e do aviso sem saída. Se uma recarga
   falha com a lista já na tela (depois de um lançamento), o erro aparece em cima e o resto continua (nada do que foi
   digitado se perde). Como nos Custos, sem "Tentar de novo" quando o servidor recusa por permissão (403) ou o pedido é
   inválido (`podeTentarDeNovo`). **Vazio com o próximo passo:** "Cadastre os ingredientes da área e depois dê entrada no que chegou",
   com o botão **"Abrir Ingredientes"** só para quem cadastra (`cadastros.gerenciar`, a ação de criar ingrediente; a tela de
   Ingredientes confere de novo); quem não cadastra (cozinheira, supervisor) lê "Peça ao gerente para cadastrar os
   ingredientes da área". No bloco **A receber**, os botões "Confirmar X" e "Recusar X" ficam claros também com o formulário
   aberto (antes viravam laranja ao lado do "Confirmar o recebimento": dois laranjas).
2. **Aba Contagem — um laranja só:** na cozinha (uma área), o **"Contar hoje"**; com itens marcados, o **"Começar a contar N
   itens"** (e o "Contar hoje" fica claro); no salão (três áreas, nenhuma é a principal) os três "Contar hoje" ficam claros até
   marcar um item. Na **tela de contar**, o forte é o **"Fechar e acertar o estoque"** (o "Gravar" de cada linha ficou claro)
   e, cancelando, o forte é o da confirmação (vermelho). Contagem rápida e Inventário lado a lado no computador; os campos na
   largura certa, com a ajuda no "?"; os **itens para contar em pílulas de borda fina** (1 px; marcado, o fundo marrom suave):
   a aba **não usa mais a peça `hor-escolha` da tela de horários** (o estilo agora é do estoque, `est-escolha`). As contagens
   viraram linhas no mesmo bloco (linha fina entre elas, sem cartão dentro de cartão), com carregando (o esqueleto sem virar
   outro cartão dentro do bloco) e erro com "Tentar de novo" e o vazio "Nenhuma contagem ainda. Comece pela contagem rápida do dia.". Sem item na área ou na busca, a frase no
   lugar das pílulas. A escolha dos itens volta ao começo depois de abrir uma contagem, como antes. Na tela de contar, o nome
   da linha saiu da letra grande (15 px) e os campos ficaram na largura certa.
3. **Aba Dar entrada** (no Estoque e nas Compras, o mesmo componente), no molde da ficha técnica e do início do turno: os
   blocos à esquerda (**Nota da compra** e **Itens que chegaram**) e o **resumo fixo à direita** ("Para dar entrada":
   fornecedor, nota e quantos itens, só o que a pessoa escolheu, **nenhuma conta**) com o **único botão forte** ("Dar entrada
   em N itens") e o erro do servidor junto dele. Cada item é uma parte do bloco, com uma linha fina entre eles (**sem cartão
   dentro de cartão**) e "Tirar o item N" claro no alto do item. **Campos na largura certa**, em duas linhas por item
   (ingrediente, quantidade, unidade e valor pago; onde está, área, validade e código do lote), com a ajuda no "?". Até 1024
   px o resumo desce para depois dos blocos; no celular, campos dois a dois e o botão na largura toda. Carregando e erro da
   lista de ingredientes com "Tentar de novo" (sem ela não dá para lançar). Se só a **lista de fornecedores** falha, o
   formulário abre assim mesmo (o fornecedor é opcional): o aviso com "Tentar de novo" fica embaixo do campo Fornecedor e dá
   para lançar "Sem fornecedor". Depois de gravar, o mesmo de antes (aviso, etiquetas, foto da nota e "Dar entrada em outra
   compra").
4. **Custos do estoque** (`/estoque/custos`): **um nome só**, o do menu: "Custos do estoque" no título e nas gavetas (antes
   "Custos da área"). A **Área virou pílulas** do painel, como o período (antes um campo com "Ver exemplo" solto à direita).
   **Carregando** com o esqueleto nos números e em cada bloco; trocar de período ou de área volta tudo ao carregando (nada do
   período anterior fica com o nome do novo) e só vale a resposta do último pedido (também na leitura do valor do estoque).
   **Erro de cada bloco com "Tentar de
   novo"**, menos quando o servidor recusa por permissão (403) ou o pedido é inválido (400, 404): ler de novo não muda nada,
   e a tela mostra só a mensagem (`podeTentarDeNovo`). Número que não chegou não aparece (antes ficava "Perdas —"). O
   **detalhe** ganhou a frase quando a parte está vazia ("Nenhuma perda no período." em Por motivo e em Por item; "Nada
   faltou/sobrou nas contagens do período."; "Nada no estoque agora.").

### O que mudou de lugar (nenhum comportamento saiu)
- Dar entrada: "Dar entrada em N itens" e o erro do servidor foram para o resumo à direita (no celular, depois dos itens); o
  valor pago foi para a primeira linha do item; "Tirar o item N" subiu para o alto do item; "Mostrar todos os exemplos" saiu
  (a ajuda de cada campo ficou no "?").
- Contagem: o Inventário subiu para o lado da Contagem rápida; "Mostrar todos os exemplos" saiu da escolha dos itens (a ajuda
  ficou no "?"; a tela de contar continua com a ajuda à vista).
- Custos: a área passou do campo de escolher para as pílulas; o aviso "Carregando o período..." virou o esqueleto.

### Critério de aceite e evidência
- Teste de tela novo `estoque-conferencia.spec.ts`: Estoque da cozinha com o esqueleto, o erro e o "Tentar de novo" (e o
  salão também), a recusa por permissão sem "Tentar de novo", o vazio com o próximo passo (o gerente com "Abrir
  Ingredientes"; a cozinheira com a quem pedir, sem o botão); Contagem com um laranja só (cozinha: "Contar hoje"; marcado:
  "Começar a contar"; tela de contar: "Fechar e acertar o estoque"; cancelando: nenhum laranja; salão: nenhum até marcar),
  as pílulas com 1 px e sem `hor-escolha`, os campos na largura certa, a contagem continua cega, e a lista com o carregando
  sem cartão dentro do bloco, o erro e "Tentar de novo"; Dar entrada com o erro dos ingredientes e "Tentar de novo", a
  lista de fornecedores falhando sem travar o formulário (lança sem fornecedor; o aviso no campo lê de novo), a entrada
  gravada com a releitura do estoque falhando (o erro em cima, a tela e o aviso da entrada continuam), um laranja só no resumo à direita, os itens sem fundo nem sombra e com a linha fina, as larguras dos
  campos, gravar com o resumo (fornecedor, nota e itens) e "Dar entrada em outra compra" como o único forte, a aba das
  Compras e o celular (resumo depois dos itens, sem rolagem para o lado); Custos com um nome só (topo e título), nenhum
  laranja, a área em pílulas (a leitura vai com a área), o detalhe de um período sem perda com a frase nas duas partes, o
  esqueleto nos números e nos blocos (sem outro cartão dentro do bloco), o erro de um bloco com "Tentar de novo", a recusa
  por permissão sem "Tentar de novo", uma resposta antiga (de "Este mês") chegando depois da nova ("Mês passado") sem trocar
  o número, e o celular.
- Ajustados: `estoque.spec.ts` (A receber: um laranja só com o formulário aberto) e `ajuda-nos-campos.spec.ts` (Custos: a
  área virou pílulas; sobram as duas datas do período personalizado).
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; os estados no claro): `FOTOS_LAYOUT=<pasta> pnpm teste:tela
  fotos-layout-estoque.spec.ts` na main e na branch, e a página `scripts/comparar-telas.ts`.

### Pendências (para o responsável decidir ou para outra obra)
- **Financeiro em Custos do estoque:** o item do aplicativo de função ainda se chama "Custos da área"
  (`packages/dominio/src/aplicativos.ts`, arquivo da obra `fix/layout-conferencia`, que tira o item do menu do financeiro
  até o responsável decidir). Trocar o texto lá para "Custos do estoque" fecha o "um nome só" para quem usa o menu do
  aplicativo. O financeiro abre a tela (`custos.ver`), mas os relatórios respondem "Seu cargo não permite esta ação." (eles
  conferem a área do estoque, que o financeiro não tem): é a regra de antes, não mudou; agora a tela mostra a mensagem sem
  "Tentar de novo". Decidir se o financeiro deve ver os custos (regra nova, no servidor) ou ficar sem o item.
  **Atualização (fix/layout-conferencia, 08/12/2026):** o item já se chama "Custos do estoque" e não aparece para quem não tem
  área do estoque (o financeiro); a decisão sobre o financeiro continua com o responsável (seção "Conferência final").
- **Dar entrada no tablet (1280):** o resumo fica à direita e os campos cabem em duas linhas por item; nomes de área longos
  ("Potes de sorvete (60 Sabores)") aparecem cortados no campo fechado (a lista aberta mostra inteiro).

## Telas faltantes (conferência final, 08/12/2026)
A conferência final do layout novo achou quatro telas do inventário que nunca tinham sido convertidas (partes 2 e 3): o
Histórico de pedidos (`/historico`), o pedido aberto com a linha do tempo (`/historico/[id]`), Autorizações (`/autorizacoes`) e
o Resumo da Gestão (`/gestao`). **Só layout e navegação:** nenhuma rota de API, ação da matriz, permissão, regra de negócio ou
migração mudou, e o domínio (`packages/`) não mudou: as leituras, os corpos das gravações e os parâmetros do endereço são os de
sempre. Nenhuma peça comum mudou (`lista-padrao/`, `balcao.css`, `lista-padrao.css`, `horarios.css`, `Casca.tsx` e o topo
ficaram como estavam; outra obra cuida deles).

### O que foi feito (hipóteses reversíveis)
1. **Histórico de pedidos na lista padrão, montada no servidor.** A página continua do servidor e chama o domínio
   (`buscarPedidos`, `opcoesDaBusca`), com o mesmo alcance de cada cargo (quem vê todos vê a loja, o supervisor só o salão, o
   atendente só os dele), sem rota nova. A lista (`historico/ListaDoHistorico.tsx`) só troca o endereço: o Next pede a página de
   novo, sem recarregar, e a tela mostra "carregando".
   - **Abas pela situação** (Todos, Abertos, Entregues, Fechados, Cancelados): é o filtro `situacao` de antes, no endereço.
   - **O número das abas:** o domínio devolve a busca de 50 em 50, como antes. Para contar, a página lê a busca sem a situação,
     de 50 em 50, **até 200 pedidos** (`historico/leitura.ts`, com a mesma permissão). **Leituras por abertura da página:** de 1
     a 4 (uma por página de 50 até a busca acabar, no máximo 4); cabendo, a tela tem todos os pedidos dos filtros, conta cada aba
     (já com a busca da barra) e mostra 50 por página com o total ("1–50 de 111 pedidos"); a página escolhida vai no endereço
     (`?pagina=`) **sem nova leitura** ("voltar" e o link guardado caem nela). Passando de 200, como antes: a aba Todos usa as
     páginas já lidas (até a 4ª); só a aba de uma situação, ou uma página depois da 4ª, faz uma 5ª leitura, que é a lista
     mostrada (nenhuma leitura é jogada fora); a página diz "Pedidos 51 a 100 (há mais)" e as abas ficam sem número (só a aberta
     mostra quantos achou, se couber numa página), como em Empresas. Nenhum número pela metade. Um pedido novo entre uma leitura
     e outra não aparece duas vezes.
   - **Chips no lugar do formulário:** "Período" (diz "Período: hoje", o dia, o intervalo ou "todos os dias") e "Mais filtros"
     abrem a gaveta "Filtros do histórico" com os campos de antes (de, até, número, cliente, mesa, produto, aberto a partir das e
     até as, valor a partir de e até), com a ajuda recolhida no "?" e os mesmos textos de explicação e exemplo; **Canal,
     Atendente e Cozinha** viraram chips de escolha (Atendente e Cozinha só para quem vê todos, como antes). "Filtrar" põe tudo no
     endereço, como o "Buscar" de antes (o link continua dando para guardar e mandar); "Tirar os filtros" volta a hoje (a aba
     fica). O chip "Mais filtros" diz o que está valendo ("Mais filtros: número 1234, cliente Ana").
   - **Busca da barra, sem acento,** nos pedidos carregados (nome, número, quem abriu e canal). Sem achar, oferece o filtro de
     sempre: "Procurar o pedido 1234 em todos os dias" (para um número) ou "Procurar "ana" no nome do cliente".
   - **Colunas** pedido (o nome que abre a gaveta e o número), canal, aberto em, aberto por, itens, situação (com
     `SeloDeSituacao` e a palavra, nas cores dos selos de antes) e valor; colunas e ordem guardadas no aparelho, por pessoa
     (`erp.lista.historico.<usuário>`); a aba fica no endereço. No celular, cartões.
   - **Estados:** carregando (ao trocar de aba, de filtro ou de página), vazio com as mensagens de antes ("Nenhum pedido hoje
     ainda. Mude a data para ver os de outros dias."; "Nenhum pedido com esses filtros. Tire um filtro ou mude a data."; e por
     aba, "Nenhum pedido cancelado hoje."), a recusa do domínio com a mensagem de sempre ("Data inválida.", "A data inicial é
     depois da data final (ou depois de hoje).", "Escolha um período de até um ano.") e o botão "Mudar os filtros", e a falha ao
     ler com "Tentar de novo". **Mudança pequena de comportamento:** antes, uma falha que não era recusa do domínio (ex.: o banco
     não respondeu) virava a página de erro do Next; agora fica no registro do servidor (sem dado pessoal além do id) e a tela diz
     "Não deu para ler os pedidos agora." com "Tentar de novo", dentro da casca.
   - As datas aparecem montadas à mão (dia, mês, ano, hora e minuto, no fuso da loja), para o texto do servidor e o do navegador
     serem iguais (`historico/comum.ts`).
2. **O pedido (linha do tempo) na gaveta.** O nome do pedido (ou o cartão, no celular) abre a gaveta à direita (no celular, a
   folha de baixo) com tudo o que a página tinha: o resumo (canal, quem abriu e quando, valor enviado e a situação), Imprimir e
   Baixar planilha (a mesma planilha), os tempos de cada parte com o padrão e o atraso, e cada evento com a hora gravada, quem,
   onde, a parte e o tempo desde o anterior. A gaveta fica no endereço (`/historico?pedido=N`, junto dos filtros da lista):
   **o endereço antigo `/historico/N` continua** (a busca geral leva para ele, e links guardados também) e vai para a lista com
   a gaveta aberta. Assim o topo diz "Histórico de pedidos" e o item do menu fica aceso (antes, "Início"), sem mexer no topo
   comum. A leitura continua no servidor (`linhaDoTempo`, a mesma permissão; fora dela, "Pedido não encontrado."). **Fechar** a
   gaveta, e abrir de novo o mesmo pedido, só troca o endereço (sem ler a página de novo). **Abrir outro pedido ainda relê a
   página inteira** (a lista e o pedido): não existe rota que leia só a linha do tempo, e criar uma (ou uma ação do servidor) é
   rota nova com permissão, fora desta obra; ficou como pendência. **Imprimir**
   imprime só o pedido (sem o menu, o topo, a lista e os botões), em quantas folhas precisar. Esc fecha e o foco volta ao nome.
3. **Autorizações em cartões com ação** (as peças da lista padrão; nada depende do `horarios.css`, então as bolinhas sumiram):
   abas com a contagem **Esperando** (a inicial), **Respondidos** (aprovados, recusados, vencidos e usados; antes, a lista
   "Respondidos nas últimas 24 horas" embaixo) e **Todos**. Esperando vem do que vence primeiro ao último; **um laranja só: o
   "Aprovar" do primeiro** (o mais antigo), como o "Precisa de você" da tela Hoje (antes, cada pedido tinha o seu laranja).
   **Toque rápido:** quando um pedido sai de Esperando (alguém respondeu, ele venceu ou a releitura de 5 s o tirou) e os de
   baixo sobem, os botões ficam travados por 1 segundo, para o toque que ia no de cima não aprovar o que subiu. O
   cartão mostra quem pediu, no caixa, quando e até quando vale; o respondido mostra quem respondeu. Carregando e erro com
   "Tentar de novo"; a releitura (a cada 5 segundos) que falha deixa a lista na tela com o aviso e "Tentar de novo". As mesmas
   rotas e corpos (`GET /api/caixa/autorizacoes/pendentes`, `POST /api/caixa/autorizacoes/responder { id, aprovado }`), as
   mesmas permissões e a mesma lista para cada cargo (a rota devolve os 50 mais novos das últimas 24 horas: vindo 50,
   Respondidos e Todos ficam sem número). Quem acompanha sem aprovar (sócio investidor e administrador) vê "Esperando
   resposta", sem botões, e a frase do topo diz quem libera (os nomes saem de `CARGOS_QUE_LIBERAM`).
4. **`/gestao` leva à tela Hoje.** O endereço continua: é a entrada (`start_url`) do atalho instalado da Gestão, com o escopo
   "/". Quem tem a tela Hoje (a mesma condição dela: o menu agrupado; sócios, administrador, gerente e supervisor) vai para `/`
   (redirecionamento temporário, 307), dentro do escopo do atalho. Os outros cargos continuam com a recusa de sempre ("Seu
   cargo não permite esta tela"; a ação do item, `usuarios.ver`, que eles não têm). O item "Resumo" continua no catálogo do aplicativo Gestão (é o endereço
   do atalho; o menu agrupado já não o mostrava).

### O que mudou de lugar (nenhum comportamento saiu)
- Histórico: o formulário → os chips (Canal, Atendente, Cozinha) e a gaveta "Mais filtros" (o Período e os campos de digitar);
  Situação → as abas; "Buscar" → "Filtrar" (no rodapé da gaveta); "Limpar" → "Tirar os filtros"; "Ver mais pedidos" → as
  páginas (anterior e seguinte); os cartões da lista → a tabela (no celular, cartões); a página do pedido → a gaveta; "Voltar ao
  histórico" → "Fechar" (ou Esc). Na gaveta de filtros, as datas não vêm mais preenchidas com hoje (antes, procurar só pelo
  número com as datas preenchidas procurava só em hoje); sem data, vale a regra do domínio (hoje; com o número, todos os dias), e
  a gaveta diz isso numa frase.
- Autorizações: a lista "Respondidos nas últimas 24 horas" → a aba Respondidos; o "Aprovar" laranja de cada pedido → um só.
- `/gestao`: a lista de atalhos → a tela Hoje.

### Critério de aceite e evidência (telas faltantes)
- Teste de tela novo `telas-faltantes.spec.ts`: Histórico (abas que somam, também com a busca; busca sem acento e a oferta de
  procurar no servidor; chips e a gaveta dos filtros com o foco certo; Período; "Tirar os filtros"; Colunas guardadas depois de
  recarregar; "Data inválida." com "Mudar os filtros"; vazio com a mensagem de sempre; carregando ao trocar de aba; a falha ao ler
  com "Tentar de novo"; mais de 200 pedidos com as páginas do servidor e as abas sem número, e até 200 com o total e a página no
  endereço, sem nova leitura, com "voltar" e recarregar; celular com cartões e a folha de baixo); a gaveta do pedido (clique,
  Enter, Esc com o foco de volta, fechar e abrir de novo sem nova leitura, `/historico/N`
  levando à lista com a gaveta, topo e menu no Histórico, imprimir só o pedido, a planilha, "Pedido não encontrado."); quem vê o
  quê (o supervisor sem o pedido do delivery, nem pela gaveta, nem pelo número, e com as abas sem contar o delivery; a cozinheira
  recusada, também pelo endereço do pedido); Autorizações (sem bolinha, os números de cada aba conferidos contra o que havia
  antes, a ordem de vencer com um pedido criado depois que vence antes, um laranja só nele, a trava de 1 segundo quando o de
  baixo sobe, recusar e aprovar com os mesmos corpos,
  Respondidos sem botão, carregando, erro e a releitura que falha, celular com botões de 48 px, o administrador sem botões, e
  atendente, caixa e cozinheira recusados com a API em 403); `/gestao` (gerente e supervisor na tela Hoje com 307, o manifesto
  com o escopo "/", o caixa recusado).
- Ajustados: `historico.spec.ts` (os filtros na gaveta e nos chips; o pedido na gaveta), `caixa.spec.ts` (o cartão da
  autorização) e `ajuda-nos-campos.spec.ts` (os campos do Histórico na gaveta "Mais filtros"); mais `cascas`, `menu-agrupado`,
  `cargos`, `hoje`, `avisos`, `clube` e a suíte inteira. `menu-exige.teste.ts` e `inventario-das-telas.teste.ts` continuam
  verdes (nenhuma tela nova; as linhas 8, 45, 46 e 47 do inventário foram atualizadas).
- **A falha de leitura no teste (correção da revisão):** antes o teste tirava a permissão de leitura de uma tabela (`REVOKE`),
  o que não vale com superusuário (o banco do CI é criado com `POSTGRES_USER=erp`, superusuário) e prendia o nome do papel.
  Agora a unidade fica, só durante o teste, com um fuso que o PostgreSQL não conhece (a consulta da busca usa o fuso e falha);
  é um dado da unidade do banco de teste, volta no `finally`, vale com qualquer papel e não mexe em permissão nem no esquema (a
  suíte de tela roda um arquivo por vez, cada parte do CI no seu banco). A gaveta não usa o fuso na consulta: o estado de falha
  dela e o registro sem dado pessoal estão em `apps/gestao/testes/historico-leitura.teste.ts` (sem o Next e sem banco). Os dois
  specs foram rodados também com um papel superusuário local.
- Fotos antes e depois (1440, 1280 e 390; claro e escuro; a lista, o pedido aberto, os filtros, Autorizações, a aba
  Respondidos e `/gestao`): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-telas-faltantes.spec.ts` e `scripts/comparar-telas.ts`.

### Pendências das telas faltantes (para o responsável decidir)
- **Número exato nas abas do Histórico com mais de 200 pedidos** (ex.: um mês inteiro): pede uma leitura no domínio que conte
  por situação, com o mesmo alcance de cada cargo (o supervisor só o salão, o atendente só os dele). Hoje, até 200 o número é
  exato; acima, só a aba aberta mostra quantos achou, se couber numa página.
- **Filtro de cliente e de produto sem acento:** no domínio, "joao" não acha "João" (a busca da barra é sem acento, mas só nos
  pedidos carregados). Igualar pede mudar a consulta do domínio.
- **Autorizações com mais de 50 pedidos em 24 horas:** a rota devolve os 50 mais novos (como antes); vindo 50, as abas
  Respondidos e Todos ficam sem número e a tela avisa. Ver os mais antigos pede a rota a paginar.
- **Abrir um pedido sem reler a lista do Histórico:** pede uma leitura só da linha do tempo pelo navegador (rota nova ou ação
  do servidor, com a permissão de `linhaDoTempo`). Hoje abrir outro pedido relê a página (até 4 leituras da lista mais o
  pedido); fechar e abrir de novo o mesmo não relê. **Fica como está** (decisão para depois, sem rota nova agora).

### Observações aceitas na revisão (telas faltantes)
- **Contagem das abas do Histórico não é um único retrato do banco:** as até 4 leituras de 50 são consultas separadas. Se um
  pedido sair de um filtro no meio delas (ex.: com o filtro de valor, um item cancelado muda o total), as abas podem mostrar um
  a menos até a próxima leitura. Raro e passageiro; aceito.
- **Mensagem de vazio por aba:** só com a aba escolhida e nenhum outro filtro, a tela diz "Nenhum pedido cancelado hoje." (antes,
  "Nenhum pedido com esses filtros. Tire um filtro ou mude a data."). Mudança aceita.

## Segunda conferência (08/12/2026)
Três revisores conferiram de novo as telas depois das correções da conferência final (retratos nas pastas `a2/`, `b2/` e `c2/`
da conferência). A correção foi feita na branch `fix/layout-acabamentos-finais`, **só layout e textos**: nenhuma rota, corpo,
permissão, ação da matriz ou migração mudou.

### O que foi achado e corrigido
1. **Barra de baixo do atendente no celular (bloqueante).** O botão redondo "Novo pedido" ficava no meio da tela (x ≈ 195 px
   em 390) e não no vão (194 a 291 px): cobria metade de "Meus pedidos", os rótulos se sobrepunham e o toque na metade direita
   de "Meus pedidos" abria o Novo pedido. **Origem:** nem a parte 12b nem o PR 274 mexeram na barra; o defeito vem da E15 parte
   2 (PR 195, 04/12/2026), que pôs o Histórico no aplicativo Atendimento. O atendente passou a ter 3 espaços na barra (Mesas,
   Meus pedidos e Histórico, sem "Mais"); a barra põe o vão depois da metade arredondada para cima (2 de um lado, 1 do outro), e
   o botão ficava no meio da tela, que só coincide com o vão quando o número de espaços é par. **Correção** (`BarraDeBaixo.tsx`
   e `gestao.css`): a barra informa ao CSS quantas colunas há e qual é o vão (`--colunas`, `--vao`), e o botão fica em cima da
   coluna do vão, com a largura dela. Só a barra com botão grande (o aplicativo Atendimento) muda; a do caixa e a dos outros
   cargos ficam iguais.
2. Configurações › Cardápio e site: a leitura que falha mostra o aviso com **"Tentar de novo"** (`ErroDaLeitura`), como as
   outras seções.
3. **Título igual ao item do menu de quem vê:** a Produção diz "Produção agora" para quem usa o menu agrupado (o h1 dizia "Visão
   geral") e continua "Visão geral" para a cozinheira e o auxiliar (`nome-da-tela.ts`, a mesma escolha do topo). No aplicativo
   Estoque e compras os itens passaram a ter o nome inteiro, igual ao título da tela: **"Estoque da cozinha"** e **"Estoque do
   salão"** (os curtos "Cozinha" e "Salão" ficam na barra de baixo).
4. **Menu lateral dos aplicativos de função com o nome inteiro** (regra C12: os nomes compridos quebram em duas linhas, nunca
   no meio da palavra; o curto é só da barra de baixo e do "Arrumar o menu"). O curto "Insumos" virou **"Ingred."**, abreviação
   do mesmo nome, nos dois catálogos (o inteiro "Ingredientes" não cabe na coluna da barra de 390 px).
5. **Tela recusada no celular para quem tem mais de um aplicativo** (ex.: a cozinheira em `/historico`): sem aplicativo aberto
   não há barra de baixo; a recusa agora diz "As telas do seu cargo estão no início." e tem o botão **"Voltar ao início"**
   (com um aplicativo só, continua a barra do aplicativo dele, como no A11).
6. Novo pedido, gaveta de escolher: a ajuda de Tamanho, das partes do combo, dos adicionais e da Observação virou o **"?"**,
   como nas outras gavetas (`AjudaRecolhida`).
7. Importar planilha, passo 1: o grupo das opções se chama "Tipo da planilha" (não repete "1. O que vai importar").
8. Ingredientes › Adicionar › Rápido: uma frase de introdução só (a da aba, com "Para um ingrediente só, use a aba Comum.").
9. Ficha aberta no celular: o cabeçalho da tabela nunca quebra no meio da palavra; a coluna da quantidade aparece como
   **"Qtd."** no celular (o nome inteiro fica para o leitor de tela) e a quantidade fica numa linha só ("400 g").
10. Lista vazia com o próximo passo (Produtos e as outras listas da lista padrão): o botão fica centrado, como o texto.
11. `conferencia-final.spec.ts`: os casos "escuro" ligam o escuro de verdade, pela preferência da pessoa (`usuario.tema`;
    `emulateMedia` não liga, decisão 0030), conferem o `data-tema` e voltam ao claro no fim.

### Critério de aceite e evidência
- Teste de tela novo `acabamentos-finais.spec.ts`: a barra do atendente em Mesas, Novo pedido, Meus pedidos e Histórico (390,
  claro e escuro): nenhum rótulo sobre outro, o botão grande sem cobrir ícone, rótulo ou item, o botão entre "Meus pedidos" e
  "Histórico", alvos de 48 px, o toque no meio e nas duas metades de cada item vai para o próprio item, e o clique de verdade no
  meio de "Meus pedidos" abre Meus pedidos; a barra do caixa sem botão grande e com os itens da mesma largura; os itens 2 a 10
  acima (o "Tentar de novo" do Cardápio lê de novo uma vez; títulos da Produção e do Estoque para o gerente e para a
  cozinheira; nenhuma palavra quebrada no menu lateral nem no cabeçalho da ficha; "Voltar ao início"; o "?" na gaveta; o
  passo 1 sem repetição; uma frase no Rápido; o botão do vazio centrado).
- Fotos antes e depois (1440 e 390, claro e escuro): `FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-acabamentos.spec.ts` na main e
  na branch, e a página `scripts/comparar-telas.ts`.

## Fotos de antes e depois: o que ficou (26/12/2026)
Os arquivos `fotos-*.spec.ts` das partes e conferências citados acima e o `capturas.spec.ts` só tiravam foto quando pedidos (não
conferiam regra) e o CI sempre os pulava. Com o layout entregue, saíram do código com o ok do responsável (faxina, item 69);
quem precisar refazer uma comparação antiga os encontra no histórico do Git. **Ficou o `fotos-do-layout.spec.ts`**, que a skill
`tela-da-gestao` e o `docs/visual-balcao.md` usam em toda tela nova, junto com `scripts/comparar-telas.ts`.
