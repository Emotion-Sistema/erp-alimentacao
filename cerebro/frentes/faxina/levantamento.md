# Faxina do código, fase 1: levantamento

Data: 25/12/2026. Base: `main` e1098b4. Nada do sistema foi alterado. Oito levantamentos por área e um revisor, todos no Opus 5.6.
Detalhe e prova de cada item: `areas/<letra>.md` (a caixa, b estoque, c loja, d totem, e gestão, f banco, g testes, h worker) e
`areas/parecer-do-revisor.md` (diz também que **teste-fotografia** é indispensável em cada item crítico: ler antes de mexer).
Onde uma área e o parecer discordam, **vale o parecer e esta lista**. Os números daqui são os que o responsável usa para aprovar.
A coluna "Situação" foi calculada contra os PRs abertos em 25/12; **refazer antes de cada PR**.
Já resolvido por outro chat: painel do caixa em lote (A1, A2, F3), no PR 485. Tamanho: P até 100 linhas, M até 400, G acima.

## Fazer (44); os 10 primeiros são os de maior ganho com menor risco

1. **Limpeza dos avisos no celular relê a história toda a cada 5 segundos** (H1)
   - Onde: loja-avisos.ts:357; clube-avisos-envio.ts:49
   - O que é: Acrescentar uma condição que usa um índice que já existe.
   - Melhora: Velocidade: 254 ms para 0,02 ms (Clube) e 68 ms para 0,02 ms (loja), com volume fictício
   - Risco: baixo | Regra crítica: dados pessoais | Tamanho: P (2 linhas) | Situação: livre | Recomendação: fazer

2. **Testes de tela do CI em 4 partes, em vez de 2** (G1)
   - Onde: .github/workflows/ci.yml:103 e 177
   - O que é: A parte mais lenta leva 19 minutos e segura toda entrega.
   - Melhora: Velocidade do trabalho: cada PR de cerca de 22 para 11 a 12 min (estimativa). Gasta mais uns 6 min de máquina do GitHub por rodada
   - Risco: baixo a médio | Regra crítica: não | Tamanho: P (5 linhas) | Situação: livre | Recomendação: fazer

3. **Lista "Meus pedidos" do atendente faz a pergunta na ordem errada** (F2)
   - Onde: pedidos-consulta.ts:217-249
   - O que é: Primeiro achar os abertos, depois filtrar os da pessoa. O limite de 300 tem de continuar depois do filtro.
   - Melhora: Velocidade: de 190 para 57 ms com 1 ano de dados; roda a cada 15 s por atendente
   - Risco: baixo | Regra crítica: permissões (quem vê o quê) | Tamanho: P (10 linhas) | Situação: livre | Recomendação: fazer

4. **"Minhas entregas" do motoboy relê todas as entregas que já fez** (C1)
   - Onde: entregas.ts:484
   - O que é: Escolher antes só as recentes e as em andamento.
   - Melhora: Velocidade: 44 ms com 12 mil entregas; a escolha antecipada leva 0,1 ms. Roda a cada 5 s
   - Risco: baixo a médio | Regra crítica: dados pessoais | Tamanho: P (20 linhas) | Situação: livre | Recomendação: fazer

5. **Cada conta soma os cancelamentos da história inteira da loja** (A3)
   - Onde: caixa-conta.ts:141; fiscal.ts:405
   - O que é: Somar só os cancelamentos daquele pedido.
   - Melhora: Velocidade: 7,8 ms para 0,08 ms por conta, com 20 mil cancelamentos. O revisor comparou 20 mil linhas: nenhuma diferença
   - Risco: baixo | Regra crítica: dinheiro e fiscal | Tamanho: P (2 linhas) | Situação: parte livre; o resto espera 473, 485 | Recomendação: fazer

6. **As 8 tarefas agendadas do worker viram uma tabela; sai uma fila que ninguém usa** (H3, H4)
   - Onde: apps/worker/src/index.ts:68-156
   - O que é: O mesmo trecho escrito 8 vezes vira uma lista. A fila "verificacao" sai.
   - Melhora: Menos código (45 linhas) e menos erro; é o lugar do conserto do defeito 4
   - Risco: baixo | Regra crítica: não | Tamanho: P/M | Situação: livre | Recomendação: fazer

7. **Apagar código, estilo e dependência que ninguém usa** (C11, A10, B11, D6, D7, F9, H11)
   - Onde: casca.tsx:24; EmConstrucao.tsx; ItemDeLista.tsx:10; clube-comanda.ts:49, 52, 228, 376; caixa-cego.ts:14, 19; pix-comum.ts:18; tabelas.ts (9 tipos) e outros (lista completa nas áreas)
   - O que é: Conferido por busca no repositório inteiro: ninguém chama.
   - Melhora: Menos código: cerca de 300 linhas
   - Risco: baixo | Regra crítica: não | Tamanho: P/M | Situação: livre | Recomendação: fazer

8. **"Fuso horário da loja" copiado 14 vezes nas consultas** (F5)
   - Onde: 8 arquivos; ex.: estoque.ts:524, 1892; potes.ts:484, 823
   - O que é: Um pedaço de consulta só, usado nos 14 pontos. O texto enviado ao banco fica igual.
   - Melhora: Menos erro
   - Risco: baixo | Regra crítica: não muda regra (telas de estoque) | Tamanho: P (30 linhas) | Situação: livre | Recomendação: fazer

9. **Um só jeito de escrever "R$ 1.234,56" e de calcular porcentagem** (A8, A9, D11)
   - Onde: oficial: caixa-comum.ts:31 e 244; cópias em produtos-comum.ts:293, convenios-comum.ts:175 e 222, convenios.ts:812, loja-pagamento-comum.ts:110, cardapio-comum.ts:113
   - O que é: As cópias passam a apontar para a oficial. O texto do Clube fica de fora (escreve sem o ponto do milhar).
   - Melhora: Menos erro: a conta do dinheiro num lugar só. O revisor comparou 300 mil valores e 9 milhões de porcentagens: iguais
   - Risco: baixo | Regra crítica: dinheiro | Tamanho: P (30 linhas) | Situação: parte livre; o resto espera 486 | Recomendação: fazer

10. **O site tem uma segunda memória de fotos feita à mão** (C10)
   - Onde: conteudo-do-site.ts:27 e 118
   - O que é: Usar a peça pronta que o próprio site e a loja já usam, com o mesmo limite de 24 MB.
   - Melhora: Menos código (18 linhas)
   - Risco: baixo | Regra crítica: área pública (só foto) | Tamanho: P | Situação: livre | Recomendação: fazer

11. **Comanda do atendente faz 106 consultas para 10 itens** (B3)
   - Onde: pedidos-consulta.ts:114-160; estimativa.ts:294
   - O que é: Ler os produtos uma vez e não calcular o preço duas vezes.
   - Melhora: Velocidade: 64 ms por leitura, a cada 2 a 10 s; a estimativa é cair para 20 a 30 consultas
   - Risco: médio (cada item mantém a sua mensagem) | Regra crítica: mostra dinheiro (só leitura) | Tamanho: M (120 linhas) | Situação: livre | Recomendação: fazer

12. **Apagar estilos que nenhuma tela usa** (E2)
   - Onde: gestao.css, balcao.css, embalagens.css, estoque.css e outros 6
   - O que é: Regras de tela antigas que sobraram.
   - Melhora: Menos código: cerca de 190 linhas
   - Risco: baixo | Regra crítica: não | Tamanho: P/M | Situação: livre | Recomendação: fazer

13. **Testes de migração copiam um banco pronto** (G3)
   - Onde: migrar.ts:129; scripts/testes-preparar.ts; apoio.ts:77
   - O que é: Hoje cada arquivo refaz as 121 migrações.
   - Melhora: Velocidade dos testes: 2,0 s para 0,1 s por arquivo
   - Risco: baixo | Regra crítica: não | Tamanho: P/M | Situação: parte livre; o resto espera 470, 485 | Recomendação: fazer

14. **Preparo copiado em 36 testes de migração** (G4, F6)
   - Onde: packages/banco/testes/migracao-*.teste.ts
   - O que é: Uma ajuda única. O que cada teste confere continua escrito.
   - Melhora: Menos código: 1.000 a 1.400 linhas (estimativa)
   - Risco: baixo a médio | Regra crítica: não | Tamanho: G, em 3 ou 4 PRs | Situação: parte livre; o resto espera 470 | Recomendação: fazer

15. **"Avisar no celular" escrito três vezes nas telas** (C6, D2)
   - Onde: OfertasNoCelular.tsx:17; AvisarNoCelular.tsx:31; AvisosNoCelular.tsx:16
   - O que é: Um arquivo de apoio; cada tela mantém textos e rotas.
   - Melhora: Menos código (45 a 70 linhas) e menos erro
   - Risco: baixo a médio | Regra crítica: área pública | Tamanho: P/M | Situação: livre | Recomendação: fazer

16. **Envio do aviso ao celular escrito três vezes no servidor** (C7, H5)
   - Onde: loja-avisos-envio.ts:70; clube-avisos-envio.ts:32; equipe-avisos-envio.ts:39
   - O que é: Um envio só; as regras de repetir e desistir ficam separadas.
   - Melhora: Menos erro (segurança do envio num lugar) e 35 a 50 linhas
   - Risco: baixo a médio | Regra crítica: segredo e dados pessoais | Tamanho: P/M | Situação: livre | Recomendação: fazer

17. **Quatro cópias do "pergunta de tempos em tempos e apita"** (E4, B6)
   - Onde: CentralDeAvisos.tsx:128; Retiradas.tsx:19-135; ChamadosDaMesa.tsx:21-105; MinhasEntregas.tsx:133-268
   - O que é: Duas peças comuns; tempos e sons de cada tela ficam como são.
   - Melhora: Menos código: 100 a 130 linhas
   - Risco: médio (aviso de pedido pronto) | Regra crítica: não | Tamanho: M | Situação: livre | Recomendação: fazer

18. **14 temporizadores copiados no worker** (H2, H12)
   - Onde: apps/worker/src/index.ts:217-593
   - O que é: Uma função "repetir" e uma lista. O worker não tem teste nenhum: o teste vem antes. Dinheiro e fiscal por último, em PR próprio.
   - Melhora: Menos código (200 a 250 linhas) e menos erro
   - Risco: médio | Regra crítica: sim: dispara Pix, devolução e nota | Tamanho: M, em 3 etapas | Situação: livre | Recomendação: fazer

19. **A função "validar" copiada em 40 arquivos** (A7, C8)
   - Onde: 40 arquivos de packages/dominio/src
   - O que é: Uma só para os 35 iguais; 5 são diferentes e ficam de fora.
   - Melhora: Menos código: cerca de 170 linhas
   - Risco: baixo | Regra crítica: não muda regra | Tamanho: M, em 2 ou 3 PRs | Situação: parte livre; o resto espera 473, 485, 486 | Recomendação: fazer

20. **Peças de rede copiadas entre loja e totem** (D1)
   - Onde: loja http.ts:9-111; totem http.ts:8-74
   - O que é: Juntar só a leitura do corpo com limite, a resposta e os códigos. Origem, frase de erro e IP ficam separados.
   - Melhora: Menos erro: correção de segurança num lugar só; 55 linhas
   - Risco: médio (porta pública) | Regra crítica: área pública | Tamanho: P | Situação: livre | Recomendação: fazer

21. **Nome do carrinho guardado repetido em três telas da loja** (C12)
   - Onde: Loja.tsx:59 e 115; Acompanhar.tsx:24; guardados.ts:23
   - O que é: Uma chave só, para não esquecer dados de quem saiu no aparelho.
   - Melhora: Menos erro; 20 linhas
   - Risco: baixo | Regra crítica: dados pessoais no aparelho | Tamanho: P | Situação: livre | Recomendação: fazer

22. **Leitura de cookie, IPv6 e ações da conta repetidas** (C13)
   - Onde: conta.ts:80 e 157; mesa.ts:80; site limite.ts:32
   - O que é: Uma peça comum.
   - Melhora: Menos erro; 35 linhas
   - Risco: baixo | Regra crítica: área pública e limites | Tamanho: P | Situação: parte livre; o resto espera 486 | Recomendação: fazer

23. **Data, hora e valor de campo repetidos nas telas** (A13, E8)
   - Onde: cerca de 25 telas; o lugar comum é app/formatar.ts
   - O que é: Usar sempre as mesmas ajudas. Muda uma coisa: aparelho com fuso errado passa a mostrar a hora certa.
   - Melhora: Menos erro; 35 linhas
   - Risco: baixo | Regra crítica: não | Tamanho: P | Situação: parte livre; o resto espera 473 | Recomendação: fazer

24. **Validações do estoque escritas em 5 arquivos** (B7)
   - Onde: estoque.ts:50; estoque-reposicao.ts:35; estoque-contagem.ts:26; estoque-recebimento.ts:28; potes.ts:85
   - O que é: Um arquivo comum, mantendo as diferenças que existem.
   - Melhora: Menos código: 90 linhas
   - Risco: baixo | Regra crítica: estoque (só a conferência dos campos) | Tamanho: M | Situação: livre | Recomendação: fazer

25. **Regra da etiqueta do lote copiada na tela** (B13)
   - Onde: app/estoque/comum.ts:147; etiquetas.ts:178
   - O que é: Um arquivo comum, como o projeto já faz em outros casos.
   - Melhora: Menos erro; 35 linhas
   - Risco: baixo | Regra crítica: não | Tamanho: P | Situação: parte livre; o resto espera 473 | Recomendação: fazer

26. **8 listas antigas com cópia da busca sem acento e das preferências** (E5)
   - Onde: Produtos, Fichas, Cofre, Funcionários, Fechamentos, Estoque, Reposição, Entradas
   - O que é: Usar o original que 23 telas já usam.
   - Melhora: Menos código: 70 linhas
   - Risco: baixo | Regra crítica: não | Tamanho: P/M | Situação: parte livre; o resto espera 473 | Recomendação: fazer

27. **Miudezas do totem** (D4, D5)
   - Onde: Totem.tsx:119, 504 e 524; Painel.tsx:60; Pronto.tsx:18
   - O que é: "Recomeçar" e "Cancelar" são a mesma ação escrita duas vezes; ajuste de escala e hora repetidos.
   - Melhora: Menos código (30 linhas)
   - Risco: baixo | Regra crítica: não | Tamanho: P | Situação: livre | Recomendação: fazer

28. **A fonte real do totem depende do arquivo de exemplo** (D8)
   - Onde: fonte/servidor.ts:11; ficticia.ts:76
   - O que é: Separar o cálculo do turno antes de ligar a fonte real.
   - Melhora: Menos erro
   - Risco: baixo | Regra crítica: não | Tamanho: P | Situação: livre | Recomendação: fazer

29. **Campo "etapa" do catálogo de aplicativos quase sem uso** (E3)
   - Onde: aplicativos.ts:23
   - O que é: Fica só nas 2 telas em construção.
   - Melhora: Menos código (16 linhas)
   - Risco: baixo | Regra crítica: não | Tamanho: P | Situação: livre | Recomendação: fazer

30. **Tolerância do caixa e lista "quem da gerência é avisado" repetidas** (A11, C9 (parte))
   - Onde: caixa-fechamento.ts:637; caixa.ts:90; caixa-cego.ts:32 e 8 cópias
   - O que é: Usar a oficial.
   - Melhora: Menos erro
   - Risco: baixo | Regra crítica: dinheiro e avisos | Tamanho: P | Situação: parte livre; o resto espera 470, 473 | Recomendação: fazer

31. **Duas consultas do caixa e do financeiro que vão ficar lentas com os meses** (A12 (1 e 3))
   - Onde: caixa-vigia.ts:93; financeiro.ts:472
   - O que é: Índice novo (migração) e olhar só o período pedido. Medir com volume antes.
   - Melhora: Velocidade no futuro (não medida)
   - Risco: baixo a médio | Regra crítica: dinheiro (só leitura) | Tamanho: P cada | Situação: livre | Recomendação: fazer

32. **O banco gasta tempo "compilando" uma consulta pequena ao lançar item e ao pagar** (G-D1)
   - Onde: disponibilidade.ts:320 (função da migração 0010)
   - O que é: Dizer ao banco o tamanho certo do resultado (migração de uma linha). Medir de novo antes.
   - Melhora: Velocidade: 45 produtos em 136 ms, dos quais 120 são desperdício
   - Risco: baixo | Regra crítica: estoque (só leitura) | Tamanho: P, com migração | Situação: livre | Recomendação: fazer

33. **Fila de entregas faz uma consulta a mais por pedido** (C2)
   - Onde: entregas.ts:227
   - O que é: Usar a leitura em lote que o PR 485 cria.
   - Melhora: Velocidade: 20 pedidos, 30 consultas
   - Risco: baixo | Regra crítica: não | Tamanho: P (1 linha depois do 485) | Situação: espera 485 | Recomendação: fazer

34. **A nota fiscal lê de novo os itens que a conta acabou de ler** (A4)
   - Onde: fiscal.ts:396; caixa-conta.ts:135
   - O que é: A nota usa os itens da conta.
   - Melhora: Menos erro: a nota nunca desencontra da conta
   - Risco: médio | Regra crítica: fiscal e dinheiro | Tamanho: P (15 linhas) | Situação: espera 473, 485 | Recomendação: fazer

35. **Envio à cozinha grava o detalhamento linha por linha** (B1a)
   - Onde: pedidos.ts:662 e 694
   - O que é: Gravar em lote só o detalhamento do pedido e os itens do ticket.
   - Melhora: Velocidade: 34 gravações de 13,5 para 2,1 ms
   - Risco: baixo a médio | Regra crítica: estoque (RC-01) | Tamanho: P | Situação: espera 473, 486 | Recomendação: fazer

36. **Tablet da cozinha lê a mesma fila duas vezes a cada 2 segundos** (B5)
   - Onde: rotas.ts:621; producao-telas.ts:312; estimativa.ts:400
   - O que é: Reaproveitar a primeira leitura.
   - Melhora: Velocidade
   - Risco: baixo a médio | Regra crítica: não | Tamanho: P | Situação: espera 467, 481 | Recomendação: fazer

37. **A tela decide pelo texto da mensagem de erro** (B12)
   - Onde: NovoPedido.tsx:67 e 466; pedidos.ts:432 e 651
   - O que é: Trocar por um sinal próprio: hoje mudar uma palavra quebra o "Liberar".
   - Melhora: Menos erro
   - Risco: baixo a médio | Regra crítica: estoque e permissões | Tamanho: P | Situação: espera 473, 486 | Recomendação: fazer

38. **Cardápio online recalculado por várias pessoas ao mesmo tempo** (C3)
   - Onde: loja-online.ts:179
   - O que é: Quem chega junto espera o mesmo cálculo, como já é nas fotos e na mesa.
   - Melhora: Velocidade no pico (o pico não foi medido)
   - Risco: baixo | Regra crítica: área pública | Tamanho: P/M | Situação: espera 470 | Recomendação: fazer

39. **Conferência dos itens do carrinho copiada na loja e no totem** (C4)
   - Onde: loja-online.ts:362; totem-pedido.ts:193
   - O que é: Uma função só, mantendo a ordem dos impedimentos de cada canal.
   - Melhora: Menos erro: regra nova num lugar; 55 linhas
   - Risco: médio | Regra crítica: dinheiro, estoque e área pública | Tamanho: M, sozinho num PR | Situação: espera 470, 481 | Recomendação: fazer

40. **Pagamento, Pix e devolução dependem um do outro em círculo** (C9)
   - Onde: pix.ts:26; loja-pagamento.ts:63; loja-estorno.ts:44
   - O que é: Mover duas peças para um arquivo neutro.
   - Melhora: Menos erro
   - Risco: baixo | Regra crítica: encosta em pagamento | Tamanho: P | Situação: espera 470, 481 | Recomendação: fazer

41. **Autor técnico repetido e comentários que dizem o contrário do código** (C14, C16, a-D5)
   - Onde: loja-pagamento.ts:200 e 1158; caixa-conta.ts:164; Loja.tsx:7
   - O que é: Reaproveitar a peça e corrigir os comentários.
   - Melhora: Menos erro de quem lê
   - Risco: baixo | Regra crítica: permissões (autor do sistema) | Tamanho: P | Situação: espera 470, 473, 485 | Recomendação: fazer

42. **Convênios de teste que ficam ligados deixam os testes lentos** (G2)
   - Onde: loja-convenio.teste.ts:158
   - O que é: Desligar no fim de cada teste.
   - Melhora: Velocidade dos testes: 60 para 25 s num arquivo, todos passando
   - Risco: baixo | Regra crítica: não (só teste) | Tamanho: P | Situação: espera 470, 485 | Recomendação: fazer

43. **Testes que falham por acaso ao achar um número solto no texto** (G5)
   - Onde: totem-conta.teste.ts:384; entregas-prestacao.teste.ts:264; clube-alteracoes.teste.ts:290
   - O que é: Conferir campo por campo. Dois já derrubaram o CI.
   - Melhora: Menos erro
   - Risco: baixo | Regra crítica: dados pessoais (só teste) | Tamanho: P | Situação: parte livre; o resto espera 470, 473 | Recomendação: fazer

44. **Trechos repetidos no arquivo das rotas da gestão** (E7 (ajudas))
   - Onde: rotas.ts:490, 856, 1186, 1530, 1693
   - O que é: Três ajudas pequenas.
   - Melhora: Menos código: 60 linhas
   - Risco: baixo | Regra crítica: permissões (só mover) | Tamanho: P | Situação: espera 467 | Recomendação: fazer


## Talvez (29)

45. **Lista curta de pedidos abertos mantida pelo banco** (F1): Tabela e gatilho novos no pedido para ganhar uns 30 ms com 82 mil pedidos. Só com volume real.
46. **Juntar as três funções de desconto e a conferência da chave repetida** (A5, A6): Dinheiro, risco médio. Depois do 485.
47. **Dividir a janela da conta (1.040 linhas)** (A14): Só quando houver obra nela.
48. **Outras consultas do caixa que crescem com o tempo** (A12 (2, 4 e 5)): Medir antes.
49. **Resto da gravação em lote no envio à cozinha** (B1b, B1c, B4): Junto da obra própria da fila do estoque (G3 da carga).
50. **Regra da contagem cega repetida em 10 lugares** (B8): O revisor achou um 10º ponto com regra diferente.
51. **Roteiro de perda, bloqueio e transferência** (B9): O código de hoje é claro.
52. **5 endereços que nenhuma tela chama** (B10, E10): Muda comportamento e as decisões 0029 e 0031 citam dois.
53. **"Último toque que vale" em 7 arquivos** (B14): Consultas afinadas; ganho pequeno.
54. **"Pagar" calcula o preço três vezes** (C5): Ganho de cerca de 11% no coração do pagamento.
55. **Dividir a tela do cardápio (1.456 linhas)** (C15): Só organização.
56. **Janela "Escolher" repetida no cardápio e na mesa** (D3): Só a lógica; tela pública.
57. **Formato do servidor copiado na fonte do totem** (D9): Afrouxa uma trava de teste. Depois do 481.
58. **Dividir o arquivo principal do totem** (D10): Logo antes de ligar a fonte real, com os defeitos já corrigidos.
59. **Estilo base num arquivo sempre carregado** (E1): Muda o visual: há duas medidas em disputa (12 e 16). Decisão sua.
60. **Botão Colunas e volta à página 1 prontos** (E6): 28 telas; ganho só para telas futuras.
61. **Dividir o arquivo das rotas (1.697 linhas)** (E7): Num dia sem PR aberto nele.
62. **Peças comuns fora da pasta de uma tela** (E9): Nenhuma linha some.
63. **Dois catálogos de menu** (E11): Risco médio por cargo.
64. **Reposição lê tudo para somar 28 dias** (F4): Tela aberta poucas vezes por dia.
65. **Teste automático da ordem das migrações** (F7): Proteção nova: 13 migrações entraram fora de ordem, hoje sem efeito.
66. **5 índices repetidos no banco** (F8): De carona em outra migração.
67. **Esperas fixas nos testes de tela** (G6): Depois do item 2.
68. **Ajudas copiadas em 109 arquivos de teste** (G7): Trocar aos poucos, para não conflitar com tudo.
69. **19 arquivos de fotos do layout que o CI só pula** (G8): Cerca de 1.900 linhas. Pergunta para você.
70. **Dados de tela criados por um programa novo a cada chamada** (G9): Depois do item 2.
71. **Anotar falha e desistir na 5ª vez (3 cópias)** (H7): Depois dos itens 6 e 18.
72. **Tarefas agendadas perguntam ao banco a cada 2 s** (H8): Ganho pequeno; podem começar até 30 s depois.
73. **Preparo repetido no servidor da homologação e no CI** (H9, H10): Ganho pequeno.

## Não vale

- Um esqueleto único para todas as filas (risco de baixa, nota ou devolução em dobro).
- Juntar as conferências repetidas do pagamento, da permissão e das travas do estoque: são de propósito.
- Dividir estoque.ts; reescrever usuários, sessão e segundo fator.
- Editar migrações antigas; criar índice para as 280 ligações "quem fez".
- Juntar cabeçalhos de segurança dos aplicativos ou as cores do tema escuro.
- Apagar o cartão presencial, a fonte fictícia e o painel fictício: esperam etapa planejada.
- Encurtar testes lentos de propósito (corridas, piso de 1 segundo, desempenho).

## Defeitos encontrados (não são faxina: corrigir muda o comportamento)

- **Defeito 1: Qualquer pessoa na internet enche a auditoria do totem** (DF9a). Cada acesso sem o cookie do totem grava uma linha que nunca é apagada, sem limite. Gravidade: média. Vale hoje na homologação: SIM. Prova: reproduzido: 300 acessos, 300 linhas. Onde: `apps/totem/servidor/rotas.ts:112`
- **Defeito 2: Suprimento do caixa pode entrar duas vezes** (a-D1). A resposta do servidor se perde; o operador tenta de novo e a tela usa outra chave. O fechamento acusa falta. Gravidade: média. Vale hoje na homologação: SIM. Prova: servidor reproduzido; a tela foi lida. Onde: `app/caixa/InicioDoTurno.tsx:394`
- **Defeito 3: Abrir um pedido antigo apaga o carrinho novo do cliente** (c-D3). A pessoa monta outro carrinho, abre "Meu pedido" e perde o que montou. Gravidade: média. Vale hoje na homologação: SIM. Prova: lido no código. Onde: `apps/loja/app/pedido/[segredo]/Acompanhar.tsx:104`
- **Defeito 4: Tarefa agendada que falha não deixa rastro** (h-D1). Vigia do caixa, validade, reposição e resumo do dia podem parar sem ninguém saber. Gravidade: média. Vale hoje na homologação: SIM. Prova: reproduzido. Onde: `apps/worker/src/index.ts:77-156`
- **Defeito 5: Venda liberada sem saldo dá erro do sistema** (b-D1). Só com produto sem tipo de produção e preparo nunca produzido. Nada é gravado. Gravidade: baixa/média. Vale hoje na homologação: SIM. Prova: reproduzido. Onde: `pedidos.ts:1018`
- **Defeito 6: Aviso urgente mostra "Mesa m7", não o nome da mesa** (b-D2). No aviso de pedido que não chegou à cozinha. Gravidade: baixa/média. Vale hoje na homologação: SIM. Prova: lido no código. Onde: `producao-entrega.ts:175`
- **Defeito 7: Aviso "Comunicado enviado" sem estilo ao abrir a tela direto** (e-D1). E o espaçamento de outras 9 telas muda conforme o caminho. Gravidade: baixa/média. Vale hoje na homologação: SIM. Prova: visto no navegador. Onde: `app/comunicados`
- **Defeito 8: Pix online pago pode sumir sem devolução nem alerta** (c-D1). O cliente paga, o aviso do banco se perde e o banco está fora do ar no vencimento. Ninguém pergunta de novo. Gravidade: ALTA. Vale hoje na homologação: não (só há simulador). Prova: reproduzido duas vezes, em separado. Onde: `loja-pagamento.ts:1207-1229`
- **Defeito 9: O mesmo ao cancelar no totem** (c-D2). Cancelou, pagou o QR depois e o aviso falhou: o dinheiro não volta. Contraria a H42. Gravidade: ALTA. Vale hoje na homologação: não. Prova: reproduzido. Onde: `totem-pedido.ts:448`
- **Defeito 10: Totem: "Gerar novo Pix" nunca funciona, e quem pagou lê "Nada foi cobrado"** (DF1 + DF3). Têm de ser corrigidos JUNTOS: hoje o primeiro defeito impede a cobrança em dobro do segundo. Gravidade: ALTA no piloto. Vale hoje na homologação: não (tela usa dados de exemplo). Prova: servidor do DF1 reproduzido; telas vistas no navegador com servidor imitado. Onde: `apps/totem/fonte/servidor.ts:300; Totem.tsx`
- **Defeito 11: Totem: a internet pisca no Pix e quem pagou fica sem a senha** (DF2). O pedido vai para a cozinha e ninguém sabe a senha. Gravidade: ALTA no piloto. Vale hoje na homologação: não. Prova: visto no navegador com servidor imitado. Onde: `apps/totem/app/Totem.tsx`
- **Defeito 12: Totem fica "fora do ar" até alguém reiniciar** (DF4, DF5). Ligado com a loja fechada, ou depois de qualquer erro ao revisar o pedido. Gravidade: média/alta no piloto. Vale hoje na homologação: não. Prova: visto no navegador; parte lida. Onde: `Totem.tsx:127 e 231`
- **Defeito 13: Totem: frase de alergia sem sentido e observação cortada** (DF6, DF7). "Contém Conforme a escolha se pedir leite"; e o texto de 200 letras chega com 140 à cozinha, sem aviso. Gravidade: obrigatório antes do piloto. Vale hoje na homologação: não. Prova: visto no navegador. Onde: `apps/totem/fonte/servidor.ts:165 e 183`
- **Defeito 14: Totem: adicional opcional não desmarca e continua cobrado** (DF8). Só sai voltando ao cardápio. Gravidade: média. Vale hoje na homologação: não. Prova: visto no navegador. Onde: `app/telas/Produto.tsx`
- **Defeito 15: Campanha do Clube atrasa o aviso de "pedido pronto"** (h-D2). Os três tipos de aviso dividem a mesma vez. Gravidade: média quando ligar campanhas. Vale hoje na homologação: não (campanhas nascem desligadas). Prova: reproduzido com envio falso. Onde: `apps/worker/src/index.ts:485`
- **Defeito 16: 12 menores** (outros). Convênio depois de alguém pagar; "r$" minúsculo; IPv6 contado diferente; botões sem estilo no Receber; hora em aparelho com fuso errado; encerramento do worker; item com erro que segura os seguintes; resumo das 23h40 perdido e outros. Gravidade: baixa. Vale hoje na homologação: em parte. Prova: detalhes nas áreas. Onde: `cerebro/frentes/faxina/areas/`

## O que não foi olhado
Cada área termina com a sua lista. Em resumo: a suíte inteira não foi rodada; volume real e servidor real não foram medidos; os tempos vêm de uma máquina dividida e servem para comparar, não como meta.
