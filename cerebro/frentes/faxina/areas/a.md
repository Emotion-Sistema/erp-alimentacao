# Faxina, letra A: caixa, contas e dinheiro (origin/main e1098b4)

Nenhum arquivo do repositório mudou. Medidas no banco erp_faxina_a_teste, com a máquina dividida com outros agentes (carga ~5): os
tempos servem de ordem de grandeza; a contagem de consultas é exata. Scripts: SCRATCH/a/g4.mts, conv.mts, canc2.sql.
Caminhos: `dom/` = packages/dominio/src/ ; `gestao/` = apps/gestao/app/.

## Itens

### A1. Painel do caixa: ler todas as contas de uma vez (gargalo G4)
- **Onde:** dom/caixa-conta.ts:519-546 (`painelDeContas`), 119-226 (`calcularConta`), 486-504 (`tudoEntregue`), 548-552; tela gestao/caixa/receber/Receber.tsx (relê a cada 15 s).
- **Hoje / ficaria:** para cada conta aberta (até 300) faz a conta completa, uma depois da outra, e joga fora quase tudo (divisão, linhas, pagamentos). Ficaria: as mesmas leituras em lote (`= ANY(ids)`) para todas as contas, com a MESMA conta em TypeScript por cima. `calcularConta` continua igual para a conta aberta.
- **Prova (medido):** 15 consultas por conta + 1 (mais 1 por conta já entregue). 10 contas: 151 consultas, p50 80 ms; 30: 451, 194 ms; 60: 901, 469 ms; 100: 1.501, 633 ms (pior 919 ms). O nome das mesas é lido de novo para cada conta, sempre igual. Bate com docs/portao3 (p95 596 ms com ~30 comandas, no 5x).
- **Melhora:** velocidade (de 15 x N para cerca de 15 consultas fixas, estimativa) e menos conexões ocupadas, o que alivia o G3.
- **Risco:** alto se a conta for reescrita em SQL (duas contas de dinheiro que podem divergir); médio com leitura em lote e a mesma conta por cima.
- **Regra crítica:** dinheiro. **Tamanho:** M (150 a 300 linhas; não some código). **Conflito:** PR 473 (caixa-conta.ts).
- **Muda comportamento?** Não deve. Cuidado: o painel também FECHA o pedido pago e entregue que ficou aberto (linhas 535-536); manter.
- **Recomendação:** fazer, depois do 473. Teste: painel em lote igual a `calcularConta` em cada tipo de conta (convênio, Clube, cortesia, dividida, estornada, cancelada).

### A2. Primeiro passo barato do A1: não repetir o nome das mesas e a leitura das entregas
- **Onde:** dom/caixa-conta.ts:203 (`nomesDasMesas`), 502 e 550 (`entregasDoPedido` duas vezes na conta entregue).
- **Hoje / ficaria:** passar a lista de mesas já lida como opção de `calcularConta` e reaproveitar as entregas.
- **Prova:** contagem acima (100 leituras iguais de mesa_numero com 100 contas).
- **Melhora:** velocidade (cerca de 7% das consultas; 2 em 16 na conta entregue). **Risco:** baixo. **Regra crítica:** dinheiro (só leitura). **Tamanho:** P. **Conflito:** 473. **Muda comportamento?** Não.
- **Recomendação:** talvez. Só se o A1 demorar; o A1 já resolve.

### A3. A conta soma TODOS os cancelamentos da história da loja a cada leitura
- **Onde:** dom/caixa-conta.ts:141 e dom/fiscal.ts:405.
- **Hoje / ficaria:** a subconsulta `SELECT ... FROM pedido_item_cancelamento GROUP BY pedido_item_id` não tem filtro: o banco lê a tabela inteira para uma conta de 4 itens. Ficaria: somar só os cancelamentos dos itens do pedido (`LEFT JOIN LATERAL`), que usa o índice já existente (pedido_item_cancelamento_item).
- **Prova (medido, EXPLAIN ANALYZE, desfeito no fim):** com 20 mil cancelamentos, 7,8 ms por conta hoje e 0,08 ms com LATERAL (cerca de 100 vezes). Com a tabela vazia, 0,3 ms.
- **Melhora:** velocidade que hoje PIORA com o tempo, em toda conta, recebimento, Pix, loja online, QR da mesa e painel (x número de contas).
- **Risco:** baixo (mesma soma, uma linha de SQL em cada lugar). **Regra crítica:** dinheiro (leitura) e fiscal.
- **Tamanho:** P (2 linhas). **Conflito:** 473 (caixa-conta.ts); fiscal.ts livre. **Muda comportamento?** Não.
- **Recomendação:** fazer. É o melhor ganho com menor risco desta área.

### A4. A nota fiscal lê de novo os itens que a conta acabou de ler
- **Onde:** dom/fiscal.ts:396-417 (`vendaDoPedido`) e dom/caixa-conta.ts:135-144.
- **Hoje / ficaria:** a mesma consulta de itens escrita duas vezes, só porque a linha da conta não traz o número do produto. Ficaria: `LinhaDaConta` com `produtoId` e a nota usa `conta.linhas`.
- **Prova:** lidas lado a lado: mesmos JOINs, filtros e ordem. Mudar a regra de "o que está na conta" obriga a mexer nas duas; se uma ficar para trás, a nota não fecha com a conta.
- **Melhora:** menos erro, menos código (~15 linhas), 1 consulta a menos por nota. **Risco:** médio (nota fiscal; e o campo novo iria também para a tela do caixa e, talvez, para a mesa pelo QR: conferir antes).
- **Regra crítica:** fiscal, dinheiro. **Tamanho:** P. **Conflito:** 473. **Muda comportamento?** A resposta da conta ganha um campo, a não ser que ele seja retirado antes de responder.
- **Recomendação:** fazer, depois do A3.

### A5. Aplicar desconto: três funções quase iguais com conferências diferentes
- **Onde:** dom/caixa-conta.ts:887-947 (`aplicarDesconto`), 1067-1121 (`aplicarDescontoFuncionario`), dom/convenios.ts:734-863 (`aplicarConvenio`).
- **Hoje / ficaria:** as três repetem: chave repetida, pedido da loja, trava, conta fechada/paga/sem itens, prêmio do Clube, pagamento na fatura, total abaixo do já pago. Ficaria uma função de conferências comuns antes de gravar; cada desconto mantém só a regra dele.
- **Prova:** as cópias JÁ divergiram: convênio não confere "quem já pagou ficaria com parte menor" (D2) e o desconto comum não confere o dono da chave na segunda leitura (D3).
- **Melhora:** menos erro, ~50 linhas a menos. **Risco:** médio (dinheiro; a ordem das recusas decide qual mensagem aparece).
- **Regra crítica:** dinheiro. **Tamanho:** M. **Conflito:** 473. **Muda comportamento?** Não, se as diferenças atuais forem mantidas de propósito; corrigi-las é decisão à parte (D2, D3).
- **Recomendação:** talvez. Vale quando D2 e D3 forem decididos.

### A6. Chave repetida (toque duplo): a mesma conferência escrita 12 vezes
- **Onde:** dom/caixa-conta.ts:637-643, 648-654, 890-894, 1070-1074, 1082-1086, 1173-1177, 1180-1184; dom/caixa-funcionario.ts:150-154, 161-165; dom/convenios.ts:737-741, 759-763; dom/convenios-fatura.ts:311-315.
- **Hoje / ficaria:** "SELECT por, pedido_id ... se outro dono, Chave já usada". Ficaria um ajudante pequeno `chaveJaUsada(banco, tabela, chave, dono)` com lista fechada de tabelas.
- **Prova:** 12 blocos lidos. As duas leituras (fora e dentro da trava) são de propósito e ficam.
- **Melhora:** menos código (~30 linhas), menos erro. **Risco:** médio (é a proteção contra cobrar duas vezes).
- **Regra crítica:** dinheiro. **Tamanho:** P. **Conflito:** 473 (parte). **Muda comportamento?** Não.
- **Recomendação:** talvez. Só junto do A5; sozinho não paga o risco.

### A7. `validar` copiado em 40 arquivos
- **Onde:** 40 arquivos de packages/dominio/src (2 deles já a exportam; na área: caixa.ts:38, caixa-conta.ts:63, caixa-funcionario.ts:25, convenios.ts:66, convenios-fatura.ts:40, financeiro.ts:64, fiscal.ts:109). Alguns lugares ainda escrevem o mesmo à mão (caixa-fechamento.ts:137, 325, 500, 649).
- **Hoje / ficaria:** a mesma função de 5 linhas em cada arquivo; ficaria uma só (ex.: em erros.ts ou um `validar.ts`), importada.
- **Prova:** comparei os corpos: 35 fazem exatamente o mesmo; 5 (como cadastros.ts:114) NÃO tiram mensagem repetida.
- **Melhora:** menos código (~170 linhas). **Risco:** baixo. **Regra crítica:** não muda regra, só a função de conferir formato.
- **Tamanho:** M (muitos arquivos, troca mecânica). **Conflito:** 473 (caixa.ts, caixa-conta.ts, pedidos.ts), 481 (producao-telas.ts); os outros livres.
- **Muda comportamento?** Não nos 35. Nos 5, mensagem repetida apareceria uma vez só: deixar esses 5 de fora ou decidir.
- **Recomendação:** fazer, em 2 ou 3 PRs (livres primeiro).

### A8. Tirar as cópias do "R$ 1.234,56"
- **Onde:** oficial dom/caixa-comum.ts:31 (`reais`). Cópia exata: dom/produtos-comum.ts:293 (`textoDosCentavos`, usada em cerca de 30 arquivos). Variações: dom/convenios-comum.ts:222 (`reaisSimples`), dom/loja-pagamento-comum.ts:110 (`reaisDe`), dom/clube-comum.ts:205 (na hora, sem ponto de milhar), apps/totem/app/comum.tsx:9. Ficam: gestao/estoque/comum.ts:28 (centavos em texto, BigInt) e as do site.
- **Hoje / ficaria:** um arquivo leve `dinheiro-comum.ts` com `reais`, `parteEmCentavos` e `centavosDoTexto`; os outros nomes passam a apontar para ele (`export const textoDosCentavos = reais`), sem trocar os usos.
- **Prova:** li os corpos; para valor inteiro positivo dão o mesmo texto (o do Clube difere a partir de R$ 1.000).
- **Melhora:** menos erro (uma regra só), ~25 linhas. **Risco:** baixo. **Regra crítica:** dinheiro (só texto).
- **Tamanho:** P. **Conflito:** livre nesses arquivos (a letra C cuida da loja; a D, do totem). **Muda comportamento?** Não, menos o do Clube ("R$ 1000,00" viraria "R$ 1.000,00"): deixar de fora ou aprovar.
- **Recomendação:** fazer.

### A9. Porcentagem com arredondamento escrita 4 vezes
- **Onde:** oficial dom/caixa-comum.ts:244 (`parteEmCentavos`); cópias dom/convenios-comum.ts:175 (`parte`), dom/convenios.ts:812, dom/cardapio-comum.ts:113 (com `Math.round`).
- **Prova:** as duas primeiras cópias são idênticas; a do cardápio dá o mesmo para valores positivos (conferi pela conta, não testei todos). No SQL a conta aparece à parte (caixa-funcionario.ts:284, banco): isso fica.
- **Melhora:** menos erro. **Risco:** baixo. **Regra crítica:** dinheiro. **Tamanho:** P (4 linhas). **Conflito:** livre. **Muda comportamento?** Não.
- **Recomendação:** fazer, junto do A8.

### A10. Código morto no caixa cego
- **Onde:** dom/caixa-cego.ts:14 (`recontaNaLoja`) e :19 (`envelopeEsperando`).
- **Prova:** busca em todo o repositório (código, testes, scripts, docs): só aparecem na própria definição. `leitorDoCaixa` já faz o papel da primeira. O knip não as listou porque o index exporta tudo.
- **Melhora:** menos código (~12 linhas com comentário). **Risco:** baixo (a explicação de quem pode recontar deve ir para `leitorDoCaixa`). A função do banco caixa_envelope_esperando fica.
- **Regra crítica:** não (não é usado). **Tamanho:** P. **Conflito:** livre. **Muda comportamento?** Não.
- **Recomendação:** fazer. (Também sem uso fora do próprio arquivo, só tirar o `export`: `somar` em gestao/fechamentos-do-caixa/comum.tsx:55, `EXPLICACAO_DO_CONTADOR`, `cifrarCpf`; ganho mínimo.)

### A11. Tolerância e lista da gerência repetidas
- **Onde:** dom/caixa-fechamento.ts:637-638 (`tolerancia`, com o número 200 escrito à mão) x dom/caixa.ts:90-98 (`configDaUnidade`, com TOLERANCIA_PADRAO). Lista "gerência, sócio, administrador": oficial PARA_A_GERENCIA em caixa-cego.ts:32; repetida em caixa.ts:507, 738, 764; caixa-fechamento.ts:572, 801; caixa-vigia.ts:30; pix.ts:36; loja-pagamento.ts:85; loja-estorno.ts:51.
- **Prova:** lido; mesmos cargos, mesma ordem. Se o padrão da tolerância mudar num lugar, a contagem surpresa fica com o antigo.
- **Melhora:** menos erro. **Risco:** baixo. **Regra crítica:** dinheiro (tolerância), permissões (quem recebe alerta). **Tamanho:** P. **Conflito:** 473 (caixa.ts); loja-pagamento.ts no 470; o resto livre.
- **Muda comportamento?** Não. **Recomendação:** fazer.

### A12. Consultas do caixa que ficam lentas com o passar dos meses
- **Onde e o quê (nada disso é lento hoje; só li, não medi com volume):**
  1. dom/caixa-vigia.ts:93-104: a cada desconto ou estorno, lê a tabela de descontos inteira 2 vezes e a de estornos 1 vez (não há índice por operador e hora; confirmei em pg_indexes).
  2. dom/caixa-fechamento.ts:695-737: o resumo do dia procura pagamentos pela hora; o comentário diz "usa os índices por data", mas esse índice não existe em pedido_pagamento.
  3. dom/financeiro.ts:472-545 (`origemDoFaturamento`): lê os pagamentos de TODOS os caixas já lançados e só depois filtra o período.
  4. dom/financeiro.ts:712-765 (`avisarContasDosFuncionarios`, a cada 5 min): refaz a conta de todos e abre uma transação por funcionário acima do limite, mesmo já avisado.
  5. dom/caixa-funcionario.ts:261-306: passa por todos os descontos da história e busca o saldo funcionário por funcionário.
- **Ficaria:** 1 e 2 com índice (migração); 3 limitando aos caixas que estiveram abertos no período; 4 tirando da lista quem já foi avisado; 5 filtrando o período primeiro e lendo os saldos juntos.
- **Melhora:** velocidade no futuro. **Risco:** baixo em 1, 2 e 4; médio em 3 e 5 (os números não podem mudar).
- **Regra crítica:** dinheiro (leitura). **Tamanho:** P cada. **Conflito:** livre. **Muda comportamento?** Não.
- **Recomendação:** 1 e 3 fazer; 2, 4 e 5 talvez. Medir com volume antes (combinar os índices com a letra F).

### A13. Data, mês e hora de São Paulo repetidos nas telas de dinheiro
- **Onde:** "hoje": gestao/financeiro/faturamento/Faturamento.tsx:28, financeiro/faturas/Faturas.tsx:70, fechamentos-do-caixa/ResumoDoDia.tsx:14, convenios/GavetaDoConvenio.tsx:43, estoque/comum.ts:61. "Mês de agora": consumo-funcionarios/ConsumoDosFuncionarios.tsx:19, financeiro/ContasAReceber.tsx:52, Faturas.tsx:71. Valor para o campo (`emTexto`, sem "R$"): caixa/receber/JanelaDaConta.tsx:42, SecaoCaixa.tsx:24, SecaoMotoboys.tsx:25, SecaoLojaOnline.tsx:28, GavetaDoConvenio.tsx:44, JanelaDoProduto.tsx:56, JanelaDoGrupo.tsx:35, clube/textos.ts:265.
- **Ficaria:** três ajudantes em gestao/formatar.ts (`hojeNaLoja`, `mesNaLoja`, `reaisNoCampo`).
- **Melhora:** menos código (~20 linhas), menos erro. **Risco:** baixo. **Regra crítica:** não. **Tamanho:** P. **Conflito:** só JanelaDaConta.tsx (473); o resto livre.
- **Muda comportamento?** Não, se a `hora` sem fuso (a do aparelho) ficar como está: trocar mudaria o texto num aparelho com o fuso errado.
- **Recomendação:** fazer.

### A14. JanelaDaConta.tsx com 1.040 linhas
- **Onde:** gestao/caixa/receber/JanelaDaConta.tsx (receber, desconto, convênio, dividir, estorno no mesmo arquivo). O bloco "usuário e senha de quem autoriza" existe também em InicioDoTurno.tsx (fieldset cx-autoriza da `JanelaDoMovimento`), igual.
- **Ficaria:** um arquivo por formulário e um só `Autorizacao`.
- **Prova:** lido; os formulários já são funções separadas, é só mudar de arquivo. **Melhora:** leitura; ~25 linhas. **Risco:** baixo a médio (tela do dinheiro; só os testes de tela protegem).
- **Regra crítica:** não muda regra. **Tamanho:** G em linhas movidas, P em lógica. **Conflito:** 473. **Muda comportamento?** Não.
- **Recomendação:** talvez: o `Autorizacao` único vale; dividir o arquivo só quando houver obra nele.

### A15. O que parece repetido e NÃO vale mexer
- **Receber calcula a conta 2 vezes (3 na fatura da empresa) e faz 39 consultas** (medido): conferir dentro da trava e reler depois de gravar é de propósito.
- **Os três laços do worker fiscal** (enviar, consultar, cancelar; fiscal.ts) **e o laço do financeiro** se parecem, mas cada um tem ordem, trava e motivo de pular próprios, vindos de revisões (S5, Q3, PR 461). Juntar arrisca nota em dobro. No máximo unir `registrarFalha` (financeiro.ts:270 e fiscal.ts:683, ~12 linhas).
- **`daUnidade`** (15 cópias): cada uma limita quais permissões aceita; juntar perde essa trava de tipo.
- **Limite do convênio** no caixa (convenios.ts:815-835) e na loja (`passaDoLimiteDoConvenio`): mesma regra, textos diferentes para público diferente; as duas usam `usadoNoPeriodo`, que é a parte que importa.
- **Passos "conferir na tela e de novo no servidor"** e recusas repetidas no banco: segurança.

## Defeitos suspeitos

### D1. Suprimento pode ser lançado duas vezes quando a resposta se perde (gravidade: média; dinheiro)
- **Onde:** gestao/caixa/InicioDoTurno.tsx:393-396 (`JanelaDoMovimento`); o mesmo em abrir (:232-236) e fechar (:539-543).
- **Cenário:** o operador lança suprimento de R$ 50,00 com a senha do supervisor. O servidor grava, mas a resposta não volta (internet caiu durante as 4 tentativas, ou veio erro 500/502 depois de gravar). A tela troca a chave em QUALQUER falha; o supervisor digita a senha de novo e entra outro suprimento.
- **Consequência:** o sistema espera R$ 50,00 a mais na gaveta e o fechamento acusa falta. A sangria não duplica (o número do envelope protege) nem o pedido aprovado pelo celular (uso único). Abrir e fechar não duplicam, mas o operador recebe erro ("não há caixa aberto para fechar") com o caixa já fechado.
- **Correção:** a regra já usada em Receber (JanelaDaConta.tsx:379): só trocar a chave quando o servidor respondeu 200 ou 4xx.
- **Reproduziu?** Em parte: no servidor, dois envios iguais com chaves diferentes gravaram 2 suprimentos (g4.mts). A troca da chave na tela foi só lida. Livre de PR. Correção muda comportamento, de propósito.

### D2. Convênio aplicado depois de alguém já ter pago deixa essa pessoa "pagando a mais" (gravidade: baixa)
- **Onde:** dom/convenios.ts:734-863 (falta a conferência `pagouAMais` que existe em caixa-conta.ts:933 e 1108 e pedidos-cancelar.ts:153).
- **Cenário (reproduzido, conv.mts):** Ana e Beto, R$ 50,00 cada; Ana paga a parte dela; aplica-se convênio de 20% no item do Beto (R$ 10,00). O desconto é repartido entre os dois: Ana fica com parte de R$ 45,00 e pago R$ 50,00 (saldo -5,00) e Beto com parte de R$ 45,00, mas a conta só falta R$ 40,00. O desconto comum, no mesmo caso, é recusado com mensagem.
- **Consequência:** o total cobrado fica certo; a lista "Quem paga" fica estranha. Decidir: recusar como os outros, ou deixar o desconto só no Beto.

### D3. Desconto comum: segunda conferência da chave não olha de quem é (gravidade: muito baixa; só li)
- **Onde:** dom/caixa-conta.ts:900. Os outros lugares recusam "Chave já usada"; aqui, se a mesma chave tiver sido gravada em outro pedido no mesmo instante, a função responde como se tivesse aplicado, sem aplicar. A chave é sorteada, então quase não acontece. Conflito: 473.

### D4. "r$" minúsculo no texto do convênio (gravidade: só texto; reproduzido)
- **Onde:** dom/convenios-comum.ts:241 (histórico e auditoria) e a mesma ideia em JanelaDaConta.tsx ("convenio-regra"): `.toLowerCase()` transforma "Até R$ 1.000,00" em "até r$ 1.000,00".

### D5. Comentários que dizem o contrário do código (sem efeito no sistema)
- dom/caixa-conta.ts:164 (e a migração 0112:22): "desconto do caixa, maior ou igual, substitui o do Clube". O código (923) e a decisão H173 pedem MAIOR; no empate, recusa.
- dom/caixa.ts:659-662: a explicação de `fecharCaixa` ficou em cima de `comandasAbertasNoFechamento`.
- dom/caixa-fechamento.ts:696: "usa os índices por data" (não há; ver A12).

Já conhecidos, não contam como novos: crédito da fatura negativa que não passa ao mês seguinte (0047, H8); fuso fixo de São Paulo no resumo (0039) e no relatório de consumo (0044, H5).

## O que NÃO olhei
- Loja online, Pix e cartão online, estorno online (C); estoque (B); testes (G); worker e filas por dentro (H).
- painel-hoje.ts, entregas-prestacao*.ts e a tela Motoboys do caixa: só passei pelos trechos citados. relatorio-vendas.ts: li e não achei nada que valha.
- fiscal.ts: li a maior parte; não li o fim do arquivo (o resto de descartar, cancelar e emitir de novo) nem o simulador e o emissor. fiscal-comum.ts, financeiro-comum.ts, relatorio-vendas-comum.ts e as telas de Faturamento, Faturas, Convênios, Notas fiscais, Cofre e Fechamentos: só buscas e trechos.
- Regras no banco (gatilhos, caixa_motivo_cego e cadeia do terminal). Não rodei a suíte nem testes de tela. Não medi A12 com volume.
