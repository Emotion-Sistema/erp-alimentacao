# Faxina, área f: BANCO DE DADOS (levantamento, nada foi alterado)

Base: origin/main e1098b4. Banco erp_faxina_f_teste com as 121 migrações, a semente e cerca de 1 ano de massa fictícia
(82 mil pedidos, 165 mil itens, 378 mil toques da cozinha, 482 mil linhas de estoque, 1,4 GB). Medidas feitas na máquina
dividida por 8 agentes: valem como ordem de grandeza (variam uns 30%). Só 1 pessoa usando por vez: não medi carga simultânea.
Scripts: massa.sql, medir.mts, explicar.py, alternativas.sql, usos.py, tabelas.py (nesta pasta).

Quadro geral: o banco está saudável. Das cerca de 70 leituras medidas, a maioria responde em menos de 30 ms.
As exceções que importam são as que PERGUNTAM SEM PARAR e ficam mais lentas a cada mês: F1, F2 e F3.

## Itens

### F1. "Quais pedidos estão abertos?" relê a história inteira da loja
- Onde: packages/dominio/src/pedidos-consulta.ts:217-239 (abertosDaUnidade; usada por listarPedidosAbertos:243 e mesasOcupadas:265); mesma pergunta em caixa-conta.ts:519-531 (painelDeContas) e caixa.ts:672.
- Hoje: para achar os abertos, o banco compara TODOS os pedidos já feitos com TODOS os já fechados. Ficaria: uma lista curta "pedido_aberto", mantida pelo próprio banco (entra quando o pedido nasce, sai quando termina), como já existe para entregas (entrega_pedido_aberto, migração 0099:136-168, criada por este mesmo motivo).
- Prova: com 82 mil pedidos, mesasOcupadas 28 a 54 ms (EXPLAIN: lê a tabela pedido inteira, com 2 processos extras); lista do caixa 29 a 36 ms; só a busca dos abertos 37 a 39 ms, contra 0,9 ms com a lista curta simulada. Quem pergunta: ChamadosDaMesa.tsx a cada 4 s em cada aparelho de atendente; MapaDeMesas e MeusPedidos a cada 15 s; Receber a cada 15 s. Cresce com o total de pedidos.
- Melhora: velocidade (cerca de 40 vezes na busca) e para de piorar com o tempo.
- Risco: médio (gatilho novo em pedido e pedido_fim; lista errada esconderia um pedido). Manter o "NOT EXISTS pedido_fim" junto, como na entrega.
- Regra crítica: pedidos e permissões (quem lê e quem não grava a lista; nova tabela em papeis-regras). Passa pelo revisor.
- Tamanho: M (cerca de 150 a 250 linhas com migração, volta e testes); não some código.
- Conflito: pedidos-consulta.ts livre; papeis-regras.ts nos PRs 470 e 481; caixa-conta.ts e caixa.ts no 473. Começar por pedidos-consulta.ts.
- Muda comportamento? Não.
- Recomendação: FAZER, depois do F2. Não é urgente hoje; é para antes de completar meses de uso real.

### F2. A lista "Meus pedidos" do atendente é 4 vezes mais lenta que a do caixa por um detalhe da pergunta
- Onde: packages/dominio/src/pedidos-consulta.ts:246-249 (filtro) e 231.
- Hoje: a condição "abriu OU lançou item" faz o banco juntar todos os itens de todos os pedidos antes de descobrir quais estão abertos. Ficaria: primeiro os abertos, depois o filtro (mesmo resultado).
- Prova: atendente 137 a 190 ms; caixa 28 a 36 ms (mesma função). EXPLAIN: varre pedido_item (165 mil) e pedido_rodada (82 mil). Com os abertos primeiro (WITH ... MATERIALIZED): 190 ms para 57 ms; com o F1, 1 a 3 ms. A cada 15 s por atendente (MeusPedidos.tsx:42).
- Melhora: velocidade. Risco: baixo (só a forma da consulta, sem migração). Regra crítica: permissões (o filtro define o que cada um vê): teste que fotografa a lista por cargo.
- Tamanho: P (cerca de 10 linhas mais teste). Conflito: livre. Muda comportamento? Não. Recomendação: FAZER.

### F3. O painel do caixa faz 16 consultas por conta aberta
- Onde: packages/dominio/src/caixa-conta.ts:519-546 (painelDeContas chama calcularConta por pedido:119-222 e depois ultimaEntrega:548); a consulta de entregas (retiradas.ts:502-536) roda 2 vezes por conta.
- Hoje: 66 contas abertas = 1.057 consultas e 709 a 765 ms, a cada 15 s por tela Receber (Receber.tsx:95). Uma consulta por conta para cada pedaço (itens, desconto, pagamentos, entregas, nomes das mesas...). As 66 são um dia cheio; com 15 abertas seriam cerca de 240 consultas (proporção, não medi).
- Ficaria, em dois passos: (a) aproveitar o que já foi lido (entregas e nomes das mesas uma vez só); (b) talvez, depois, buscar os pedaços de todas as contas de uma vez.
- Melhora: velocidade. Risco: passo (a) baixo a médio; passo (b) ALTO, porque calcularConta é a regra única do dinheiro: não criar segunda conta do total.
- Regra crítica: dinheiro. Tamanho: (a) P; (b) G. Conflito: caixa-conta.ts no PR 473.
- Muda comportamento? Não. Recomendação: (a) FAZER depois do 473; (b) TALVEZ, só se o caixa sentir lentidão. Juntar com o achado da área (a).

### F4. Reposição: a conta de "quanto se gasta" lê todo o histórico para olhar 28 dias
- Onde: packages/dominio/src/estoque-reposicao.ts:601 (consumoELivre; usada na lista de reposição e em sugerirLinhas).
- Hoje: a data é convertida para o fuso linha por linha e o índice de data não é usado. Ficaria: a mesma condição mais uma faixa folgada (1 dia antes, 2 depois), que usa o índice estoque_movimento_quando.
- Prova: reposicao 113 ms (108 numa consulta), sugerirLinhas 106 ms. Consulta isolada: 48 a 64 ms para 26 a 29 ms; na conferência, mesmas 37.189 linhas e mesma soma antes e depois.
- Melhora: velocidade (metade), e cresce menos. Risco: baixo. Regra crítica: estoque (só leitura; não mexe em saldo). Tamanho: P (2 linhas mais teste de borda de dia).
- Conflito: livre. Muda comportamento? Não. Recomendação: TALVEZ. É tela aberta poucas vezes por dia; fazer junto do F5 se for mexer no arquivo.

### F5. A frase "fuso horário da loja" está copiada 14 vezes
- Onde: clube-avisos-envio.ts:98; clube-presentes.ts:47, 244; estoque-importar.ts:324; estoque-relatorios.ts:36, 129; estoque-reposicao.ts:425, 601; estoque-validade.ts:204; estoque.ts:524, 1892, 1893; potes.ts:484, 823 (todos em packages/dominio/src). O banco já tem hoje_na_loja() com a mesma regra.
- Hoje: a mesma expressão SQL escrita por extenso. Ficaria: um pedaço de SQL só (constante), usado nos 14 pontos.
- Prova: git grep "fuso_horario FROM unidade ORDER BY id LIMIT 1".
- Melhora: menos erro (se a segunda loja chegar, muda em um lugar) e menos código (poucas linhas). Risco: baixo (o texto da consulta fica igual).
- Regra crítica: toca telas de estoque, sem mudar a regra. Tamanho: P (cerca de 30 linhas). Conflito: livre (o PR 470 mexe só no teste clube-presentes).
- Muda comportamento? Não. Recomendação: FAZER.

### F6. Testes de migração: 36 arquivos com a mesma preparação copiada
- Onde: packages/banco/testes/migracao-*.teste.ts (36 dos 39 arquivos; exemplo migracao-0105.teste.ts:12-47).
- Hoje: cada arquivo repete criar banco, voltar as migrações até a sua, consultar e apagar (cerca de 35 linhas). Ficaria: um apoio só (packages/banco/testes/apoio.ts) com "banco no ponto da migração X"; as conferências de cada migração continuam escritas por extenso.
- Prova: as linhas de `q`, `calado` e `URL` são idênticas nos 36; `depois` em 35. migracao-0099.teste.ts já foi alterado 7 vezes porque migrações novas mexeram nele. Um arquivo (0085) levou 13 s, quase tudo voltar e refazer as migrações.
- Melhora: menos código (cerca de 1.000 linhas, estimativa) e correção em um lugar só. Não acelera sozinho.
- Risco: baixo (só teste), com sabotagem para provar que ainda pegam. Regra crítica: não. Tamanho: G em linhas, mecânico; fazer em lotes.
- Conflito: migracao-0097 no PR 470; os PRs 467, 470 e 481 trazem arquivos novos no formato antigo (migrar depois).
- Muda comportamento? Não. Recomendação: FAZER, combinado com a área (g).

### F7. Prova automática de que a ordem das migrações não importa
- Onde: novo teste em packages/banco/testes, ou passo no CI (.github/workflows/ci.yml).
- Hoje: 13 das 121 migrações entraram na main com número MENOR que o de uma já juntada (0063, 0070, 0080, 0081, 0085, 0087, 0110, 0112, 0117, 0118, 0120, 0121, 0132). O servidor (atualizado a cada junção) tende a aplicá-las na ordem de chegada; os testes, na ordem do número. Se duas mexessem na mesma função, o servidor ficaria diferente do testado, sem aviso.
- Prova: montei dois bancos, um em cada ordem, e comparei o esquema completo: IDÊNTICO (39 mil linhas). Também com as migrações dos PRs abertos 481 (0123), 467 (0130) e 470 (0133): IDÊNTICO. Hoje não há problema.
- Ficaria: esse mesmo teste rodando sozinho. Melhora: menos erro. Risco: baixo. Regra crítica: não (protege todas). Tamanho: P a M. Conflito: livre.
- Muda comportamento? Não. Recomendação: TALVEZ. É proteção nova, não faxina; vale porque a numeração reservada continua acontecendo.

### F8. Cinco índices repetidos
- Onde: entrega_pedido (0099:46), pedido_clube_conta (0106:131), convenio_versao_atual (0064:71), sorveteria_fechamento_dia (0063:47), estoque_nota_foto_movimento (0022:16).
- Hoje: cada um é coberto por outro índice da mesma tabela que começa pelas mesmas colunas. Ficaria: uma migração nova que os remove (as antigas não se editam).
- Prova: comparação no catálogo do PostgreSQL; nenhum é parcial; nada no código cita os nomes. As voltas da 0063 e da 0064 renomeiam os seus: a volta da migração nova precisa recriá-los.
- Melhora: mínima (tabelas pequenas). Risco: baixo. Regra crítica: não. Tamanho: P. Conflito: livre. Muda comportamento? Não.
- Recomendação: TALVEZ, de carona em outra migração; sozinho não compensa.

### F9. Sobras pequenas de código morto no banco
- Onde e prova: função clube_ganho_da_comanda (0106:423), sem nenhum uso desde que a 0112 passou a usar clube_ganho_da_comanda_da_conta (a volta da 0112 ainda a usa); 9 tipos em packages/banco/src/tabelas.ts nunca usados pelo construtor de consultas (aviso_ciencia, aviso_repeticao, aviso_resolucao, estoque_linha_mudanca, estoque_reposicao_estado, etiqueta_sequencia, perfil, sorvete_estado, sorvete_sabor_mudanca: cerca de 70 linhas); comentário em papeis-regras.ts:4 cita um teste que não existe (papeis-permissoes.teste.ts).
- Melhora: menos código. Risco: baixo. Regra crítica: não. Tamanho: P. Conflito: papeis-regras.ts nos PRs 470 e 481; o resto livre. Muda comportamento? Não.
- Recomendação: tipos e comentário, FAZER (rápido); a função, NÃO VALE uma migração só para ela.

## Conferido e NÃO VALE mexer
- F10. Migrações antigas repetidas (o topo do jscpd): já aplicadas, não se editam; a repetição é a função inteira em cada versão.
- F11. 280 chaves estrangeiras sem índice: quase todas são "quem fez" (por/autor). Índice aí só ajudaria ao apagar o registro pai, e o sistema não apaga (RC-17); os DELETE do domínio são poucos e nenhum depende delas. Criar índices só deixaria a gravação mais lenta.
- F12. Funções de segurança (SECURITY DEFINER): TODAS têm search_path com pg_temp por último. Nenhum gatilho solto, nenhuma função de corpo igual com nome diferente.
- F13. Tabelas, visões e colunas "sem uso" apontadas pela busca (empresa_orcamento_*, site_publicacao_vigente, vitrine_preco_pagina, unidade.fim_turno, tentativa_id...): são usadas por funções, visões ou gatilhos do banco.
- F14. Juntar as listas de permissão da loja e do totem num gerador só: formatos diferentes de propósito (o totem é por coluna); é área de segurança e ganharia poucas linhas.
- F15. Consultas pesadas e raras: calcularTemposMedidos 1,9 s (a cada 6 h, no worker), relatório de vendas do ano 0,8 s (30 dias: 0,13 s), relatorioDosTempos 0,13 s, painel Hoje no mês 0,22 a 0,25 s, membros do Clube 75 ms com mil membros. Aceitáveis.
- F16. tabelas.ts cobre 83 das 314 tabelas; o resto é SQL direto. Comparei com o banco: nenhuma coluna faltando ou sobrando nas 83. Completar ou trocar de estilo seria obra grande sem ganho.

## Defeitos suspeitos
Nenhum defeito que produza resultado errado foi encontrado nesta área. O que chega mais perto:
- D1 (risco latente, reproduzido como inofensivo hoje): migrações fora de ordem, ver F7. Gravidade: baixa agora, alta se duas migrações da mesma função se cruzarem.
- D2 (degradação com o tempo, medida): F1 e F2. Gravidade: baixa hoje, média após 1 a 2 anos.

## O que NÃO olhei
- Permissão sobrando tabela por tabela: a loja e o totem carregam quase todo o domínio (pelo índice do pacote), então a busca por nome não prova que uma permissão é inútil. O teste foi inconclusivo; precisaria registrar o uso real de cada papel.
- Índices nunca usados: listei os sem leitura na medição, mas ela cobre só parte das telas; não recomendo remover nenhum por isso (só os 5 repetidos). A resposta certa vem das estatísticas do servidor (pg_stat_user_indexes) depois de um mês de uso.
- Carga com vários aparelhos ao mesmo tempo, gravações (custo dos gatilhos no envio) e a fila pg-boss.
- verPedido e buscarPedidos por texto: minha massa e meus parâmetros não serviram para medi-las.
- Travas do estoque (área b), o conteúdo das regras de dinheiro (área a) e o servidor real (só ambiente local).
