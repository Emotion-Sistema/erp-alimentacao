# Letra E: gestão (telas, rotas e permissões)
Base: origin/main e1098b4. Medidas com o banco erp_faxina_e_teste e a gestão compilada em modo produção (porta 3850, já desligada).

## Medidas gerais
- **Permissões das rotas: nenhum furo achado.** rotas.ts tem 379 exports, 374 deles rotas (os outros 5 são números de limite); app/api tem 331 arquivos route.ts. Um script seguiu cada rota até o domínio.
  Sem `exigir` ficaram só as que são de "quem entrou" ou públicas por desenho: entrar, sair, quem sou eu, preferências, menu, trocar cargo, segundo fator, meu extrato (as conferem sessão). Saúde e aviso do Pix são públicas (Pix confere assinatura e limite).
  O teste `matriz-api.teste.ts` já quebra o CI se surgir rota sem linha na matriz. Limite do script: ele acha a chamada no texto, não prova que cada ramo passa por ela.
- **Mudança espalhada.** `rotas.ts` mudou em 99 commits; 88 deles também criaram ou mudaram route.ts (média 4,0 por commit). Nos 8 PRs recentes conferidos com ação nova, 36 a 55 arquivos por PR.
  A parte fixa de uma ação + rota nova: permissoes.ts, tabela-de-cargos.ts, index.ts do domínio, rotas.ts, 1 route.ts por endereço, matriz.teste.ts, matriz-api.teste.ts e decisão 0011 = 8 arquivos. Com aba no menu, mais aplicativos.ts, menu-da-gestao.ts, menu-da-gestao.teste.ts, page.tsx e o inventário da 0042 = 13. Seção de Configurações: configuracoes-comum.ts e TelaDeConfiguracoes.tsx.
  Das partes fixas, só os itens E3 e E7 têm o que tirar; as outras são travas propositais (ver E12).
- **Consultas ao banco por chamada das telas que perguntam sozinhas** (20 repetições): avisos 4, turno 3, retiradas 5, mesas 4; de 3 a 5 ms cada. Um atendente com a tela aberta parada gera cerca de 188 consultas por minuto. Sem N+1 e sem lentidão com dados fictícios.

## Itens

### E1. Estilo base das telas num arquivo sempre carregado (conserta tela que muda conforme o caminho)
- Onde: a base (`hor-tela`, `hor-abas`, `hor-form`) mora em cadastros/horarios/horarios.css:12-18 e 114-119; o aviso rápido (`emb-toast`) em cadastros/embalagens/embalagens.css:133-158; `est-painel` em estoque/estoque.css:6-7. Quem usa importa à mão: 18 arquivos importam "../cadastros/ingredientes.css", 15 "../cadastros/horarios/horarios.css", 13 "../cadastros/cadastros-lista.css". 132 arquivos de tela usam classes `hor-`.
- Hoje: cada página tem de lembrar de importar o estilo de outra tela. Várias esqueceram (defeito D1). Ficaria: essas regras num arquivo carregado pelo layout raiz, como já é lista-padrao.css.
- Prova: 13 telas abertas direto e depois pelo menu; 10 ficaram diferentes (lista em D1). Reproduzido.
- Melhora: menos erro. Risco: médio (a ordem dos estilos muda; conferir por foto de tela em todas as páginas). Regra crítica: não. Tamanho: M (move cerca de 60 linhas, some com imports). Conflito: livre.
- Muda comportamento? SIM, só visual: a tela aberta direto passa a ter o espaçamento da aberta pelo menu (ex.: 12 para 16 px em Funcionários).
- Recomendação: **fazer**, com aviso ao responsável de que o espaçamento muda.

### E2. Apagar estilos que nenhuma tela usa
- Onde: gestao.css (39 regras, 52 linhas), embalagens.css (45, 56), balcao.css (31, 38), estoque.css (14, 15), ingredientes.css (8, 12), janela.css (7, 10), horarios.css (4, 4), fichas.css (3, 3), clube.css, painel.css (1 cada). Famílias: `emb-aba*`, `emb-corredor*`, `emb-filtros*`, `emb-grade*`, `embalagem__*`, `rapido__topo/detalhe/problemas`, `janela__aba*`, `est-repor*`, `cnpj__*`, `acoes__*`.
- Prova: script procurou cada classe em gestão, loja, site, totem, interface e domínio, descontando nomes montados na hora; amostra de 20 conferida à mão com grep. A amostra mostrou que `est-itens` É usada, então ficou fora. Cada classe precisa de novo grep antes de apagar.
- Melhora: menos código (cerca de 192 linhas, 16 KB antes de compactar). Risco: baixo. Regra crítica: não. Tamanho: P/M. Conflito: livre. Muda comportamento? Não.
- Recomendação: **fazer** (depois ou junto do E1, em PR separado).

### E3. Catálogo de aplicativos: tirar o campo "etapa" que ninguém lê
- Onde: packages/dominio/src/aplicativos.ts:23 e as linhas `etapa:`. Lido só em app/pagina-do-item.tsx:42, por 2 telas (/estoque/materiais e /financeiro/contabil).
- Hoje: 18 itens têm etapa ("E13", "E09"...); 16 já têm tela pronta. Ficaria só nas 2 em construção.
- Prova: grep de `.etapa` na gestão e no domínio. Melhora: menos código (16 linhas) e menos engano. Risco: baixo. Regra crítica: não. Tamanho: P. Conflito: livre. Muda comportamento? Não.
- Recomendação: **fazer** (carona em outro PR do arquivo).

### E4. Um "perguntar de tempos em tempos" só, no lugar de quatro cópias
- Onde: app/CentralDeAvisos.tsx (~128-150), app/Retiradas.tsx (~110-135), app/ChamadosDaMesa.tsx (~80-105), app/entregas/MinhasEntregas.tsx (~244-268). O bipe com vibração e a memória da aba também são cópia em Retiradas.tsx:21-73 e MinhasEntregas.tsx:133-185.
- Ficaria: um gancho `usarConsultaPeriodica(consultar, tempo, tempoEscondida)` e um `aviso-sonoro.ts`.
- Prova: abri os quatro; o laço é igual. Diferenças a manter: CentralDeAvisos também reage ao foco da janela e tem outro som; tempos 15/30 s, 3/10 s, 4/12 s. CentralDeAlertasTela.tsx e NotasFiscais.tsx têm variações que não comparei a fundo: ficam de fora.
- Melhora: menos código (cerca de 100 linhas) e conserto num lugar só. Risco: médio (é o aviso de pedido pronto e o do motoboy). Regra crítica: não. Tamanho: M. Conflito: livre. Muda comportamento? Não.
- Recomendação: **fazer**.

### E5. Listas: usar o conferidor de preferências e a busca sem acento que já existem
- Onde (cópias): validador em ListaDeProdutos.tsx:87, ListaDeFichas.tsx:61, Cofre.tsx:41-49, Funcionarios.tsx:105-114, FechamentosDoCaixa.tsx:47-55, PainelDoEstoque.tsx:101, Reposicao.tsx:68, ListaDeEntradas.tsx:49. `semAcento` igual em ListaDeProdutos:94, ListaDeFichas:67, Cofre:50, Funcionarios:117, TabelaDosCargos:24, FechamentosDoCaixa:56, Reposicao:74, ListaDeEntradas:55. O original está em lista-padrao/preferencias.ts:63 e 77-90.
- Hoje: 23 arquivos já citam o comum; estes 8 (telas mais antigas) têm cópia. Atenção: Cofre e Fechamentos NÃO guardam a visão de propósito (abrem sempre em "Para recontar"); precisam de um validador sem visão.
- Melhora: menos código (cerca de 70 linhas). Risco: baixo. Regra crítica: não. Tamanho: P/M. Conflito: Funcionarios.tsx no 473; o resto livre. Muda comportamento? Não.
- Recomendação: **fazer** (Funcionários depois do 473).

### E6. Listas: botão Colunas e volta à página 1 prontos na lista padrão
- Onde: 28 arquivos usam `<BotaoColunas` com o mesmo par de linhas (`escondidas: visivel ? ...` aparece 27 vezes; ex.: Convenios.tsx:149, NotasFiscais.tsx:169, Cofre.tsx:154); 11 arquivos repetem o bloco `filtroAnterior` (ex.: NotasFiscais.tsx, EntradasDoClube.tsx:171-176, MembrosDoClube.tsx).
- Ficaria: `usarColunas(colunas, prefs, setPrefs)` e `usarPagina(linhas, filtro)` em lista-padrao.
- Melhora: menos código (cerca de 200 linhas) e tela nova mais curta. Risco: baixo/médio (muitas telas; migrar aos poucos). Regra crítica: não. Tamanho: G, em 3 ou 4 PRs. Conflito: 473 e 481 (Funcionários e Histórico). Muda comportamento? Não.
- Recomendação: **talvez**: ganho real só para telas futuras. Não criar uma "tela de lista genérica": as diferenças entre telas são muitas.

### E7. rotas.ts: dividir por assunto e juntar os pedaços repetidos
- Onde: apps/gestao/src/servidor/rotas.ts (1.697 linhas, 37 blocos de import, o arquivo mais mexido: 98 na lista). Repetidos: "id do endereço" escrito 15 vezes tendo `idDaUrl` pronto (por volta da linha 1530); resposta de arquivo com os mesmos cabeçalhos de segurança 4 vezes (:856, :1186, :1633, :1693; a de :1693 usa image/webp fixo); recusa de "outro site" 3 vezes (:490, :507, :531).
- Ficaria: `rotas/caixa.ts`, `rotas/estoque.ts`, `rotas/site.ts` etc., com rotas.ts só reexportando (os 331 route.ts e os testes não mudam); e 3 ajudas pequenas.
- Melhora: menos conflito entre PRs, leitura; só cerca de 60 linhas somem. Risco: baixo no texto, mas toca todas as rotas. Regra crítica: SIM (permissões, dinheiro): só mover, com revisor. Os testes trocam banco e provedores por `usarBanco`, `usarProvedorPix`...: esse estado precisa ficar num módulo só. Tamanho: G. Conflito: **467**. Muda comportamento? Não.
- Recomendação: ajudas pequenas **fazer** depois do 467; divisão **talvez**, num dia sem PR aberto mexendo no arquivo.

### E8. Hora e "hoje" num lugar só, sempre no fuso de São Paulo
- Onde: `hora`/`quando` SEM fuso: NovoPedido.tsx:70, InicioDoTurno.tsx:29, JanelaDaConta.tsx:44, Expedicao.tsx:63, RetiradasDoIfood.tsx:14, ExtratoDaConta.tsx:6, TemposDaProducao.tsx:24, MeuDia.tsx:13, MinhasEntregas.tsx:133, CentralDeAvisos.tsx:76. COM fuso: PrestacaoDeContas.tsx:26, DinheiroDosClientes.tsx:29, SecaoLojaOnline.tsx:29, LigarContaDaLoja.tsx:18, Faturamento.tsx:37 e outros. `hoje`/`mesAtual` iguais: GavetaDoConvenio:43, ResumoDoDia:14, Faturamento:28, Faturas:70, ContasAReceber:52, ConsumoDosFuncionarios:19. O lugar comum já existe: app/formatar.ts.
- Melhora: menos erro (D3) e cerca de 15 linhas. Risco: baixo. Regra crítica: não (só texto na tela). Tamanho: P. Conflito: JanelaDaConta no 473; o resto livre.
- Muda comportamento? Só em aparelho com o fuso errado, que passa a mostrar a hora certa.
- Recomendação: **fazer**.

### E9. Peças comuns fora da pasta de uma tela
- Onde: cadastros/JanelaModal.tsx, cadastros/embalagens/AvisoComDesfazer.tsx, estoque/Abas.tsx (usada por Funcionários e 3 telas do site). 45 linhas de import em telas de fora de cadastros/estoque.
- Ficaria: uma pasta `app/pecas/` (ou lista-padrao). Melhora: achar mais fácil; nenhuma linha some. Risco: baixo. Regra crítica: não. Tamanho: M (muitos arquivos, 1 linha cada). Conflito: 473. Muda comportamento? Não.
- Recomendação: **talvez**: só junto do E1.

### E10. Rotas que nenhuma tela chama
- Onde: GET /api/estoque/repor (a tela usa /api/estoque/reposicao), GET /api/pedidos/estimativa, GET /api/treino/acompanhamento (a página lê o domínio direto), GET /api/site/pagina/versao. Cada uma tem route.ts, linha em rotas.ts e linha na matriz.
- Prova: procurei o endereço inteiro e os endereços montados na hora (as de clube, retiradas e "acabou" apareciam sem uso e SÃO usadas assim). As funções do domínio `itensParaRepor` e `acompanhamentoDoTreino` continuam em uso; `verEstimativaDoPedido` e `verVersaoDoSite` só têm uso pela rota e por testes. A decisão 0029 (item 12) cita /api/estoque/repor.
- Melhora: menos portas abertas; cerca de 40 linhas sem contar testes. Risco: baixo. Regra crítica: permissões (só tira acesso). Tamanho: P. Conflito: 467 (rotas.ts) e 467/473 (matriz-api). Muda comportamento? O endereço deixa de existir.
- Recomendação: **talvez**: perguntar antes se a previsão por pedido e a versão antiga da página ainda vão para a tela.

### E11. Dois catálogos de menu com o mesmo item (aplicativos.ts e menu-da-gestao.ts)
- Onde: 18 dos 22 commits que mexeram em menu-da-gestao.ts mexeram também em aplicativos.ts. 23 dos 58 itens de aplicativos.ts só são visíveis para quem já usa o menu agrupado (os 18 do aplicativo Gestão, 4 do Estoque e Autorizações).
- Prova: script cruzou os cargos com os dois catálogos. Os itens ainda servem de reserva para o título na Casca, para a recusa em /gestao e para o atalho instalado; e ícone, nome e ação diferem de propósito em vários (comentários da 0042, 0044 e 0048).
- Melhora: até 150 linhas e um arquivo a menos por aba nova. Risco: médio: se um cargo sem menu agrupado ganhar uma dessas ações, o item não apareceria. Regra crítica: não dá acesso, mas é a tela de cada cargo. Tamanho: M. Conflito: livre. Muda comportamento? Não deveria; exige teste por cargo.
- Recomendação: **talvez** (baixa prioridade).

### E12. Travas de permissão repetidas (permissoes, frase, teste da matriz, matriz da API, decisão 0011): manter
- É repetição proposital: o teste escrito por extenso pega erro no catálogo, e o TypeScript exige a frase. Juntar tiraria a segunda conferência. Recomendação: **não vale**.

### E13. usuarios.ts, sessao.ts e segundo-fator.ts: não mexer
- 721, 403 e 237 linhas, com muito comentário, mas cada passo veio de revisão de segurança (PRs 320 e 366) e a ordem das travas importa. `atorDaSessao` faz 2 consultas onde caberia 1; o ganho seria menor que 1 ms. Conflito: 467 (os três). Recomendação: **não vale**.

### E14. "Uma consulta só" para avisos, turno, retiradas e mesas
- Reduziria cerca de 188 consultas por minuto por atendente parado, mas juntaria permissões e tempos diferentes numa rota. Cada chamada leva 3 a 5 ms. Recomendação: **não vale** agora; medir com carga real antes.

### E15. Telas de horário (GradeDeVenda.tsx:150-184 e SemanaDaLoja.tsx:105-146) e carregamento das seções (SecaoFiscal:51-68, SecaoMotoboys:56-73)
- Parecidas, mas com campos e regras diferentes; juntar criaria um componente cheio de opções. Recomendação: **não vale**.

### E16. knip: exports sem uso na gestão
- São quase todos funções usadas dentro do próprio arquivo com um `export` sobrando; não há dependência sem uso em apps/gestao (conferi as do package.json; as de tipos são usadas pelo TypeScript). sw.js e os *-dados.ts são usados por endereço ou processo separado. Recomendação: **não vale** um PR; tirar de passagem.

## Defeitos suspeitos

- **D1. A mesma tela tem aparência diferente aberta direto (favorito, F5, aplicativo instalado) ou pelo menu.** REPRODUZIDO, gestão em modo produção, login gerente. O caminho "menu" passou antes por Configurações, Cadastros e Estoque. Causa: estilo importado só em outra tela (E1).
  Diferentes: /comunicados, /cofre, /fechamentos-do-caixa, /site, /site/visitas, /site/almoco, /funcionarios, /atendimento/pedidos, /avisos, /relatorios/vendas. Iguais: /, /clube, /atendimento.
  Na maioria é só espaçamento (gravidade baixa). A pior é **/comunicados**: aberta direto, o "Comunicado enviado" não flutua embaixo da tela; sai sem estilo no fim da página, e em lista longa pode passar sem ser visto. Conferi a posição (static em vez de fixed) e a foto com um aviso colocado à mão, sem enviar um comunicado de verdade. Gravidade: média/baixa.
- **D2. No Receber do caixa, botões sem estilo.** JanelaDaConta.tsx:449 e :609 usam `np-item__link`, definido só em novo-pedido.css:104, que as telas do caixa não importam. O cargo caixa não abre Novo pedido, então veria sempre o botão padrão do navegador. SÓ LI (achado pelo script de estilos; não abri a janela). Gravidade: baixa. Arquivo no PR 473.
- **D3. Hora errada se o aparelho estiver com o fuso errado.** Os 10 pontos sem fuso do E8. Cenário: tablet em outro fuso mostra o horário do turno, do pagamento ou da saída do motoboy deslocado; na mesma área do caixa, outras telas mostram certo. O banco guarda certo. SÓ LI. Gravidade: baixa.
- **D4. Corpo de requisição sem limite em 69 leituras (`corpoJson`), inclusive no login.** SÓ LI. JÁ ESTÁ SENDO RESOLVIDO no PR 467 (teto de 64 KB): não abrir outro.

## O que NÃO olhei
- Regras de caixa (a), estoque (b) e testes (g). Não rodei a suíte.
- Por dentro: telas grandes de Ingredientes, Produtos, Fichas, Loja online, Cadastro rápido e Site; delas vi só as repetições apontadas. usuarios.ts li até "dar cargo" e segundo-fator.ts só em parte.
- Celular e tema escuro; as demais telas além das 13 abertas; outros cargos além de gerente (telas) e atendente (consultas).
- Consultas com volume real: o banco só tinha os dados fictícios.
- CSS morto do pacote interface.
