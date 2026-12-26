# Área B: estoque, fichas técnicas e cozinha (só leitura; origin/main e1098b4)

Medidas próprias em erp_faxina_b_teste, com a máquina dividida por 8 agentes: os números valem para comparar, não como meta.
Scripts em SCRATCH/b: `medir.mts` (envio, disputa, comanda, tablet), `medir2.mts` (defeito B-D1 e 1 ano de histórico), `medir3.mts` (gravar em lote).
"Livre" = o arquivo não está em arquivos-prs.txt. Atenção: o responsável citou `estoque.ts` e `pedidos.ts` como "em PR ou em construção"; `estoque.ts` não aparece na lista, confirmar com o outro chat antes.

## B1. Envio à cozinha: gravar em lote, em vez de linha por linha
- **Onde:** estoque.ts:299 (`mexer`), 402 (`fechar`), 1071 (`consumirNaTransacao`), 1177 (`gastarDaArea`); estoque-reposicao-estado.ts:143 (`avaliarReposicao`); pedidos.ts:662 (`pedido_item_consumo`) e 694 (`producao_ticket_item`).
- **Hoje / ficaria:** cada insumo gera cerca de 9 consultas com o estoque travado. Ficaria: ler saldo, reserva, margem e linhas de todos os itens de uma vez, decidir em memória com a mesma conta, gravar em poucos comandos.
- **Prova:** envio de 3 lanches com 13 insumos = 199 consultas, 142 depois da trava; 76 dos 102 ms com a trava na mão. 10 envios ao mesmo tempo: p50 758 ms, p95 1.030 ms (1 por vez: 71 ms). Só as 34 linhas de inserção: 13,5 ms uma a uma, 2,1 ms em 2 comandos.
- **Melhora:** velocidade. Estimativa (não medida no todo): trava de 76 para 20 a 30 ms. **Risco:** alto (RC-01, custo médio, ordem das linhas e dos avisos).
- **Regra crítica:** estoque. **Tamanho:** G, em 3 PRs: (a) detalhamento do pedido e itens do ticket em lote, P, risco baixo/médio; (b) linhas e resumo do movimento, M; (c) reposição em lote, M.
- **Conflito:** pedidos.ts = PR 473; o resto livre. **Muda comportamento?** Não deve; ids, linhas, valores e avisos têm de sair iguais (é o que a foto do comportamento confere).
- **Recomendação:** fazer (a) depois do 473; (b) e (c) talvez, junto da obra do G3.

## B2. G3 (fila na trava do estoque_item): é obra própria, não faxina
- **Onde:** estoque.ts:220 (`travarItens`); packages/banco/src/conexao.ts (10 conexões fixas); docs/portao3/carga-2026-12-25.md.
- **Dimensão:** a trava é necessária (é ela que impede vender duas vezes). O problema é o tempo com ela na mão (B1) e os que esperam ocuparem as 10 conexões. Na carga de 25/12: enviar p50 de 1,5 s (1x) a 11,8 s (5x), sem nenhum erro de saldo.
- **Separação honesta:** só a parte (d) da carga, "encurtar o que roda com a trava", é faxina (B1). As outras três mudam comportamento: (a) recusar cedo sem trava; (b) `lock_timeout` com "tente de novo"; (c) tamanho do pool e pool separado para leitura.
- **Risco:** alto. **Regra crítica:** estoque, pagamento (Pix confirmado usa o mesmo caminho). **Tamanho:** 3 a 5 PRs P/M. **Conflito:** 473 e 470.
- **Recomendação:** não vale como faxina; abrir obra própria com medição antes e depois. Ordem sugerida: B1(a), (c), (b), B1(b), B1(c), (a).

## B3. Comanda do atendente: 106 consultas para 10 itens, a cada 2 a 10 segundos
- **Onde:** pedidos-consulta.ts:114-160 (`montarComanda`, laço dos itens abertos); estimativa.ts:294-318 (`unidadesDaRodadaAberta` calcula o mesmo preço de novo); preco-do-item.ts:14. Relógio em NovoPedido.tsx:64-66 e 271 (10 s; 2 s com celulares na mesa).
- **Hoje / ficaria:** preço, impedimento e área item por item, e o preço calculado duas vezes. Ficaria: carregar produtos, grupos e impedimentos uma vez para a comanda e reaproveitar o preço na previsão.
- **Prova:** `verPedido` com 10 itens = 106 consultas, 64 ms.
- **Melhora:** velocidade (estimo 20 a 30 consultas). **Risco:** médio: cada item tem de manter a sua mensagem de problema. **Regra crítica:** só leitura, mas mostra dinheiro (o preço que vale é relido no envio).
- **Tamanho:** M (cerca de 120 linhas). **Conflito:** livre. **Muda comportamento?** Não. **Recomendação:** fazer. Melhor ganho por risco da área.

## B4. Montar o consumo do pedido: carregar as fichas de uma vez
- **Onde:** pedidos.ts, `montarConsumo` (757-850) e `fichaAtiva` (chamada 2 vezes por tamanho); fichas.ts:1281 `consumoDaFicha` e 1301 `consumosDiretosDasFichas` (já faz em lote para a disponibilidade).
- **Hoje / ficaria:** cerca de 17 consultas por item antes da trava. Ficaria uma leitura em lote que devolve também o motivo da pendência.
- **Prova:** 56 consultas e 25 ms antes da trava com 3 itens. **Melhora:** velocidade do envio e do "Pagar"; não reduz a fila da trava.
- **Risco:** médio (o texto da pendência vai para `pedido_item_consumo.motivo`; tem de ficar idêntico). **Regra crítica:** estoque. **Tamanho:** M. **Conflito:** 473. **Muda comportamento?** Não.
- **Recomendação:** talvez, depois de B1 e B3.

## B5. Tablet da cozinha lê a mesma fila duas vezes a cada 2 segundos
- **Onde:** rotas.ts:621-627 (`producaoDaEstacao`); producao-telas.ts:312 (`filaDaTela`); estimativa.ts:400 (`gargaloDaEstacao`, que confere o aparelho e relê a fila com `lerCenario`).
- **Hoje / ficaria:** duas leituras nas telas Geral e Tudo; ficaria a segunda conta usando as linhas já lidas.
- **Prova:** 6 + 6 consultas por atualização; Producao.tsx:31 atualiza a cada 2 s. **Melhora:** velocidade (evita a leitura mais pesada repetida).
- **Risco:** baixo/médio: as duas leituras não têm os mesmos filtros (o gargalo lê a unidade toda, a tela Geral só a cozinha). **Regra crítica:** não. **Tamanho:** P. **Conflito:** 467 e 481. **Muda comportamento?** Não.
- **Recomendação:** fazer, depois dos dois PRs.

## B6. Aviso na tela: quatro cópias do "consulta, lembra o que já viu, apita"
- **Onde:** Retiradas.tsx:19-72 e 110-135; ChamadosDaMesa.tsx:21-105; entregas/MinhasEntregas.tsx:133-185; CentralDeAvisos.tsx:29-150 (todos em apps/gestao/app).
- **Hoje / ficaria:** dois auxiliares (consulta com aba escondida; conhecidos guardados na aba) e um bipe com a nota por parâmetro.
- **Prova:** jscpd: 27+27, 26 e 20 linhas; li os quatro. Diferenças a manter: intervalos, `focus` só na Central, 403 não para a Central, notas do som, MinhasEntregas com fila sem internet.
- **Melhora:** menos código (cerca de 130 linhas), menos erro. **Risco:** baixo/médio. **Regra crítica:** não. **Tamanho:** M. **Conflito:** livre. **Muda comportamento?** Não.
- **Recomendação:** fazer. Começar por Retiradas e ChamadosDaMesa. Estacao.tsx e Producao.tsx ficam de fora (som diferente; 481).

## B7. Estoque: as mesmas validações escritas em cinco arquivos
- **Onde:** estoque.ts:50-109; estoque-reposicao.ts:35-51; estoque-contagem.ts:26-47; estoque-recebimento.ts:28-41; potes.ts:85-122. `somarDias`: estoque.ts:2062 e estoque-reposicao.ts:621. Leitura de "n/d": pedidos.ts:809, pedidos-cancelar.ts:214, disponibilidade.ts:149, estoque.ts:2057.
- **Hoje / ficaria:** id, área, chave, textos, "um ingrediente ou um preparo" num `estoque-esquemas.ts`; `Fracao.deTexto` no lugar das 4 leituras.
- **Prova:** jscpd (estoque.ts:74-90 = potes.ts:106-122) e leitura. **Armadilha:** `textoCurto` da contagem exige texto e o do estoque aceita vazio: não juntar. `validar` do estoque, da reposição e dos potes repete mensagens iguais; o da contagem e do recebimento tira a repetição: manter cada um.
- **Melhora:** menos código (cerca de 90 linhas), menos erro. **Risco:** baixo. **Regra crítica:** estoque (só validação). **Tamanho:** M. **Conflito:** livre, menos pedidos.ts (473). **Muda comportamento?** Não.
- **Recomendação:** fazer. (`validar` existe em 38 arquivos do domínio, em 3 variações: item geral, fora só desta área.)

## B8. "Item em contagem" (contagem cega) escrito em nove lugares
- **Onde:** estoque.ts:573, 1438, 1922; estoque-recebimento.ts (consulta dos pendentes); estoque-reposicao.ts:167; estoque-validade.ts:233; estoque-compras.ts (arquivo da foto); avisos.ts:235; central-de-alertas.ts:139.
- **Hoje / ficaria:** um trecho de SQL único, "há contagem aberta deste item nesta área". **Prova:** grep por `estoque_contagem_fim` e leitura.
- **Melhora:** menos erro: é regra de sigilo e hoje mudar exige acertar nove pontos. **Risco:** baixo/médio (formas diferentes: EXISTS, lista, por área). **Regra crítica:** estoque e permissão. **Tamanho:** P. **Conflito:** avisos.ts = 467; resto livre. **Muda comportamento?** Não.
- **Recomendação:** fazer, deixando avisos.ts para depois.

## B9. Perda, bloqueio e transferência: o mesmo roteiro três vezes
- **Onde:** estoque.ts:804 (`transferir`), 906 (`registrarPerda`), 967 (`mudarSituacao`).
- **Hoje / ficaria:** chave, garantir, travar, movimento, quantidade, pedaços, tirar, recusar; ficaria um auxiliar para lançamento de um item só.
- **Melhora:** cerca de 50 linhas a menos. **Risco:** médio (ordem das travas e mensagens). **Regra crítica:** estoque. **Tamanho:** M. **Conflito:** livre. **Muda comportamento?** Não.
- **Recomendação:** talvez. O código de hoje é claro e lê-se de cima para baixo; o ganho é pequeno.

## B10. Rotas que nenhuma tela usa
- **Onde:** `GET /api/estacao/tickets` (`filaDaEstacao`, producao-entrega.ts:275-325, rotas.ts:612); `GET /api/estoque/repor` (rotas.ts:1246); `GET /api/pedidos/estimativa` (rotas.ts:888, `verEstimativaDoPedido` em estimativa.ts:383).
- **Prova:** busca em apps, packages e scripts: só testes chamam. A tela usa `/api/estacao/producao`, `/api/estoque/reposicao` e a comanda. `itensParaRepor` continua em uso por dentro (Reposição e painel Hoje): só a rota sai. `POST /api/estacao/tickets/recebidos` está em uso.
- **Melhora:** menos código (cerca de 90 linhas) e menos portas abertas. **Risco:** baixo. **Regra crítica:** permissões (matriz da API). **Tamanho:** P, mais testes a trocar. **Conflito:** rotas.ts e matriz-api = 467, 473. **Muda comportamento?** Sim, pequeno: os três endereços passam a responder "não existe".
- **Recomendação:** talvez: as decisões 0031 (item 11) e 0029 citam duas delas; precisa do ok do responsável e de nota nas decisões.

## B11. Funções que só os testes chamam (ou ninguém)
- **Onde, sem nenhum uso:** `NOME_DA_SITUACAO_DE_REPOSICAO` (estoque-reposicao-estado.ts:23), `potesEmTexto` (potes.ts), `NOME_DO_LUGAR_DO_POTE` (potes-comum.ts), tipo `TipoDePedido` (pedidos.ts).
- **Onde, só em testes:** `reservarRodada` e `soltarReserva` com o esquema delas (pedidos.ts, cerca de 90 linhas; a loja e o totem usam `reservarRodadaNaTrx`), `registrarSaldoInicial` (estoque.ts:655), `alergenicosDoProduto` (fichas.ts:1367), `normalizarEtiqueta` (etiquetas.ts:213), `avisosDoCargo` (avisos.ts:300), `avisarFilasLongas` (estimativa.ts:759).
- **Prova:** `mortos2.py` (procura cada nome exportado em apps, packages, infra e scripts) e busca à mão.
- **Melhora:** menos código (cerca de 10 linhas sem risco; cerca de 130 com as de teste). **Risco:** baixo nas sem uso; médio na reserva. **Regra crítica:** a reserva é estoque; as outras não. **Tamanho:** P. **Conflito:** pedidos.ts = 473, avisos.ts = 467, resto livre. **Muda comportamento?** Não.
- **Recomendação:** fazer as sem nenhum uso. As de teste, talvez: os testes de reserva cobrem regra real e teriam de passar para `reservarRodadaNaTrx` antes. Conferir com o outro chat se a reserva pela equipe está nos planos.

## B12. A tela decide pelo texto da mensagem
- **Onde:** NovoPedido.tsx:67 e 466 (abre "Liberar" se a mensagem contém a frase); pedidos.ts:432 (`startsWith("Não dá para enviar")`, decide a auditoria) e 651 (`startsWith("Sem saldo")`).
- **Hoje / ficaria:** trocar uma palavra quebra a liberação ou a auditoria sem erro. `ErroDeRegra` já tem o campo `dados`: usar um sinal ali.
- **Melhora:** menos erro. **Risco:** baixo/médio. **Regra crítica:** estoque e permissões. **Tamanho:** P. **Conflito:** pedidos.ts = 473. **Muda comportamento?** Quase não: a resposta da API ganha um campo.
- **Recomendação:** fazer, depois do 473.

## B13. Etiqueta do lote: regra copiada na tela
- **Onde:** apps/gestao/app/estoque/comum.ts:147-181 e packages/dominio/src/etiquetas.ts:178-210.
- **Hoje / ficaria:** a cópia existe porque a tela não pode importar o domínio inteiro; o repositório já resolve isso com arquivos "-comum". Ficaria `etiquetas-comum.ts`.
- **Melhora:** cerca de 35 linhas, menos erro. **Risco:** baixo. **Regra crítica:** não. **Tamanho:** P. **Conflito:** as duas pontas livres; package.json do domínio = 473. **Muda comportamento?** Não.
- **Recomendação:** fazer.

## B14. "O último toque que vale" (sem os desfeitos) em sete arquivos
- **Onde:** producao-telas.ts:190, 485, 520; retiradas.ts:113; estimativa.ts:577, 583, 735, 816; painel-hoje.ts:198; loja-estorno.ts:528. Mesma ideia: "quantas unidades já foram canceladas" em cerca de 25 consultas.
- **Melhora:** menos erro. **Risco:** médio: são consultas afinadas para o índice. **Regra crítica:** não direta. **Tamanho:** M. **Conflito:** 481, 467. **Muda comportamento?** Não.
- **Recomendação:** talvez, só o trecho "não foi desfeito"; o dos cancelamentos não vale.

## B15. Olhei e não vale mexer
- **Dividir estoque.ts (2.288 linhas):** bem organizado por seções e muito citado; mover tudo só cria conflito com o outro chat. Não vale agora.
- **Índice novo por item no histórico do estoque:** medi com 728 mil linhas (1 ano): Reposição 188 a 209 ms, com índice 159 ms; sugestão 84 para 64 ms. Não compensa.
- **Lista de entradas:** 370 a 478 ms no pior caso (nenhuma compra em um ano); com compras diárias para cedo. Não vale.
- **Painel do estoque (5 ms), relatório de perdas (14 a 18 ms), disponibilidade:** já em lote, sem N+1.
- **`compararVersoes` e `diferencaDaFicha` (fichas-comum.ts):** parecem repetidas, mas os textos das telas são diferentes; juntar muda o que a pessoa lê.
- **Quatro travas e releituras de estacao.ts e `naTelaTravada`:** repetição proposital (decisão 0064).
- **Blocos `{ {` sobrando** em `gravarFichaNaTransacao` (fichas.ts:931), `traduzirErroDaFicha` e `enviarRodadaNaTrx`: só recuo; tirar junto de outra mudança.

# Defeitos suspeitos (lista separada; corrigir muda comportamento, então não é faxina)

**B-D1. Venda liberada sem saldo falha com erro do banco (reproduzido).** pedidos.ts:1018 (`areasDosItens`) e 662 (gravação do detalhamento).
Cenário: produto SEM tipo de produção, cuja ficha usa um preparo que nunca foi produzido nem teve entrada (sem linha em `estoque_item`). Sem liberar: recusa certa. Com a senha do supervisor: erro 23514 `pedido_item_consumo_um` (a área vai vazia). Com tipo de produção, funciona.
Consequência: a liberação não passa e a pessoa vê erro genérico; nada é gravado, o estoque fica certo. Gravidade: baixa/média (caso raro). Correção P: área "cozinha" quando o preparo ainda não tem linha, como `areasPadrao` já faz. Conflito: 473.

**B-D2. Aviso urgente ao supervisor mostra o código da mesa, não o nome (só li).** producao-entrega.ts:175 (e 302, na rota sem uso): `'Mesa ' || p.mesa`, e os códigos são "m1" a "m11" (mesas.ts:41-55).
Consequência: "Um pedido não chegou à tela da produção: Mesa m7 (pedido 12)"; se as mesas foram renumeradas, o número também está errado. Gravidade: baixa/média (é aviso de pedido perdido). Correção P com `nomesDasMesas`. Livre.

# O que NÃO olhei
- estoque-importar.ts, fichas-importar.ts e pedidos-historico.ts: só a parte inicial ou trechos.
- potes.ts (sorvete): só a validação; produtos.ts, adicionais.ts, cadastros.ts: só o que o preço usa.
- Das telas, li os avisos, `estoque/comum.ts` e trechos de Producao, NovoPedido e sorvete; não li por inteiro Ingredientes.tsx, EdicaoDaFicha.tsx, DetalheDoItem.tsx nem os CSS.
- A repetição com loja-online/totem (revisão do carrinho) é da área (c)/(d).
- Não rodei testes do repositório nem refiz a carga; o ganho total de B1 e o de B3 são estimativas.
