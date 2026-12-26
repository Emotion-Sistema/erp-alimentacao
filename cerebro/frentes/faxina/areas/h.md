# Faxina, letra H: worker, filas, infra, scripts e CI
Medidas: banco erp_faxina_h_teste com volume fictício (100 mil inscrições de aviso da loja e 30 mil do Clube já encerradas, 400 mil eventos na outbox, 300 mil avisos, 100 mil pagamentos). Scripts: h/volume.sql, h/laco.mts, h/falha.mts, h/fome.mts. Máquina dividida com 7 agentes: os tempos são ordem de grandeza.

## Itens

### H1. Limpeza dos avisos do Clube e da loja olha só quem ainda tem dados do aparelho
- Onde: packages/dominio/src/clube-avisos-envio.ts (limparOfertasDoClube, 1º comando); packages/dominio/src/loja-avisos.ts:357 (encerrarELimparAvisos, 1º comando). Cada um roda 2 vezes por volta, a cada 5 s.
- Hoje: lê TODAS as inscrições da história para achar as que faltam encerrar. Ficaria: acrescentar "limpa_em IS NULL" (o índice parcial *_com_dados já existe nas migrações 0087 e 0108; sem migração).
- Prova: EXPLAIN ANALYZE. Clube, 30 mil encerradas: 254 ms -> 0,02 ms. Loja, 100 mil: 68 ms -> 0,02 ms. Só há um lugar que grava limpa_em (nos dois arquivos), e só com o fim já gravado; na loja um gatilho do banco também exige.
- Melhora: velocidade, e não piora com os anos. Risco: baixo. Regra crítica: dados pessoais (limpeza LGPD), revisor. Tamanho: P (2 linhas + teste do plano). Conflito: livre. Muda comportamento: não.
- Recomendação: FAZER. Maior ganho por linha da área.

### H2. Um só "temporizador do worker" no lugar de 14 cópias
- Onde: apps/worker/src/index.ts:217-549 (vitrine, Google, financeiro, Pix, online, pedidas, devoluções, fiscal, limpeza, teto do orçamento, códigos, totens, avisos, pontos) e o encerramento em 552-593.
- Hoje: cada tarefa repete 3 variáveis, "pula se a anterior não acabou", erro no máximo 1 por minuto, setInterval; e no encerramento um clearInterval e uma linha na espera. Tarefa nova mexe em 5 pontos; esquecer um deixa a tarefa fora do encerramento. Ficaria uma função "repetir(nome, a cada, fazer, contar)" e uma lista.
- Prova: contei 15 "EmAndamento" (14 tarefas + o laço da entrega); as 14 estão hoje nas duas listas (nenhuma esquecida). Não existe NENHUM teste do worker (procurei em packages/*/testes e apps/*/testes); a função separada permite testar.
- Cuidado: 4 tarefas (limpeza, teto, códigos, pontos) registram todo erro, sem o limite de 1 por minuto; 4 (Pix, online, pedidas, devoluções) NÃO rodam ao subir. Manter essas diferenças como opção. O laço da entrega (RC-01) fica como está.
- Melhora: menos código e menos erro. Risco: médio (dispara dinheiro e fiscal; a regra não muda). Regra crítica: sim, indireta, revisor. Tamanho: M (somem ~200 a 250 linhas). Conflito: livre. Muda comportamento: não.
- Recomendação: FAZER, em etapas: função + teste; depois as tarefas sem dinheiro; por fim Pix, devolução e fiscal.

### H3. As 8 filas agendadas viram uma tabela
- Onde: apps/worker/src/index.ts:77-156 (reposição, subir avisos, tempos, vigia do caixa, resumo, conta do funcionário, validade, potes).
- Hoje: createQueue + work + schedule repetidos 8 vezes. Ficaria uma lista (nome, horário, fazer, roda ao subir, missed).
- Melhora: menos código; é o lugar natural para corrigir o defeito D1. Risco: baixo. Regra crítica: não. Tamanho: P/M (somem ~40). Conflito: livre. Muda comportamento: não (o registro de erro do D1 é mudança à parte).
- Recomendação: FAZER, junto do D1.

### H4. Fila "verificacao" que ninguém usa
- Onde: apps/worker/src/index.ts:68-72. Manda uma tarefa a si mesma ao subir e escreve "verificação recebida".
- Prova: busca no repositório inteiro: ninguém lê a fila nem a mensagem (o ensaio só confere que a tabela fila.job existe, e as outras filas já a criam). Ela ainda consulta o banco a cada 2 s.
- Risco: baixo. Regra crítica: não. Tamanho: P (5 linhas). Conflito: livre. Muda comportamento: some uma linha do registro ao ligar.
- Recomendação: FAZER (dentro do H3).

### H5. O envio ao celular escrito 3 vezes
- Onde: packages/dominio/src/loja-avisos-envio.ts, equipe-avisos-envio.ts, clube-avisos-envio.ts: enviarDeVerdade, tempo máximo, PEGO_POR_S, montagem do cabeçalho, try/catch do envio e cálculo da espera entre tentativas.
- Ficaria: um "mandarPush(chaves, aparelho, conteúdo, opções) -> código da resposta" e um "esperaDaTentativa". O que cada um faz com 404, 401 e desistência FICA separado (a loja tem a prova da chave; o Clube e a equipe não, de propósito: decisões 0071 a 0073).
- Prova: li os três inteiros; as partes citadas são iguais. Há servidor de push falso para testar.
- Melhora: uma correção de segurança do envio em 1 lugar e não em 3. Risco: baixo/médio. Regra crítica: dados pessoais (endereço do aparelho), revisor. Tamanho: M (somem ~50). Conflito: livre. Muda comportamento: não.
- Recomendação: FAZER.

### H6. "Pegar lote, travar, processar, anotar": um esqueleto único para tudo?
- Onde: producao-entrega.ts (entregarOutbox), financeiro.ts (lancarFechamentosConferidos), fiscal.ts (4 filas), pix.ts, loja-pagamento.ts, loja-estorno.ts, 3 de avisos.
- O que vi: parecem iguais, mas cada um difere no que importa: janela (12 h, 30 dias, sem limite), o que marca como feito (outbox_tratado ou o próprio lançamento), ordem da fila (acertada caso a caso no PR 461), teto de pulos, chamada externa fora da transação, trava do pedido.
- Risco: alto. Regra crítica: dinheiro, fiscal, RC-01. Tamanho: G.
- Recomendação: NÃO VALE. Ganho estimado de ~100 linhas contra o risco de baixa, nota ou devolução em dobro; e desmancharia o PR 461.

### H7. Só o pedaço "anotar a falha e desistir na 5ª" da outbox
- Onde: registrarFalha em producao-entrega.ts:112, financeiro.ts (~271) e fiscal.ts (~683).
- Hoje: 3 cópias (gravar em outbox_falha, contar, marcar "falhou", alertar). Ficaria 1 função; cada fila passa o consumidor e o alerta.
- Risco: médio. Regra crítica: sim (RC-01, financeiro, fiscal), revisor. Tamanho: P/M (somem ~35). Conflito: livre. Muda comportamento: não. Diferenças a preservar: a hora injetada nos testes (produção) e a limpeza de segredo no texto (fiscal).
- Recomendação: TALVEZ (depois de H1 a H5).

### H8. pg-boss pergunta ao banco a cada 2 s por tarefas de 5 em 5 minutos
- Onde: os boss.work do worker, sem intervalo definido. Ficaria pollingIntervalSeconds 30 nas filas agendadas.
- Prova: 9 filas paradas = 6,3 transações/s; o worker inteiro parado = 19/s.
- Melhora: ~4 transações/s a menos; são consultas de menos de 1 ms: ganho pequeno. Risco: baixo. Regra crítica: não. Tamanho: P. Conflito: livre. Muda comportamento: sim, a tarefa agendada pode começar até 30 s depois.
- Recomendação: TALVEZ (barato se feito junto do H3).

### H9. preparar-servidor.sh repete o que o atualizar.sh faz logo depois
- Onde: infra/homologacao/preparar-servidor.sh, linhas "grep -q ... || echo ... >> erp.env" (9 variáveis para servidor antigo) e atualizar.sh (cria as mesmas).
- Hoje: o preparo cria a chave que falta e, em seguida, liga o atualizador, que criaria a mesma. Para servidor novo elas já saem no arquivo inicial. Ficaria só o arquivo inicial + atualizador.
- Prova: entre as duas partes só o ERP_DOMINIO é usado. A conferência da CI (conferir-variaveis.sh) aceita a variável no arquivo inicial. Só li, não rodei.
- Risco: médio (script de servidor). Regra crítica: segredos, revisor. Tamanho: P (somem ~18). Conflito: livre. Muda comportamento: não no resultado final.
- Recomendação: TALVEZ.

### H10. CI: preparação repetida em 3 trabalhos
- Onde: .github/workflows/ci.yml (base, testes, tela): checkout, pnpm, Node, instalar. Ficaria uma ação local (.github/actions/preparar). O bloco do PostgreSQL continua repetido (o GitHub não permite dividir).
- Risco: baixo. Regra crítica: não. Tamanho: P (somem ~15). Conflito: livre. Muda comportamento: não.
- Recomendação: TALVEZ (ganho pequeno; trocar a versão de uma ação passa a ser em 1 lugar).

### H11. Dependência sem uso: @types/react-dom em packages/interface
- Onde: packages/interface/package.json:18. Prova: nenhum arquivo do pacote usa react-dom; o knip também aponta.
- Risco: baixo. Regra crítica: não. Tamanho: P (1 linha + lockfile). Conflito: livre. Muda comportamento: não. Recomendação: FAZER, conferindo tipos e build.

### H12. Cabeçalho do worker repete os comentários de dentro
- Onde: apps/worker/src/index.ts:1-40; a frase "as filas reais vêm com as etapas E05 e E11" está vencida.
- Recomendação: FAZER só junto do H2 (P, risco baixo, não muda comportamento).

### H13. Não vale mexer
- Consultas das filas: já usam índice. Com o volume acima, quase todas ficaram abaixo de 20 ms. Exceções: H1; notas fiscais (71 ms a cada 5 s, relê os eventos de 30 dias) e cartão incerto (13 ms a cada 30 s, sem índice). Rever só se crescer.
- Chamada externa com transação aberta: li Pix, pagamento online, devolução, fiscal e os três de avisos; nenhuma. Também não achei uso de uma segunda conexão dentro de transação nas tarefas do worker (a reserva dele é de 2 conexões).
- atualizar.sh (blocos de "criar a chave se falta") e a cópia de chaves-web-push.sh nele: proposital, o arquivo roda sozinho e se troca sozinho (decisão 0067).
- Compose da homologação e do treino parecidos: separação proposital (decisão 0050).
- "Sem uso" do knip em infra/backup/vigia.ts, ensaio/movimento.ts, packages/banco/src/papeis.ts, scripts/carga/* e comparar-telas.ts: falso alarme, são chamados por scripts ou documentados.

## Defeitos suspeitos (corrigir muda comportamento: decisão à parte)

### D1. Tarefa agendada que falha não deixa rastro. Gravidade média. REPRODUZIDO na biblioteca
- Onde: apps/worker/src/index.ts, as 8 filas agendadas. O pg-boss tenta 3 vezes, marca "failed" na tabela dele e NÃO avisa o ouvinte de erro.
- Prova (h/falha.mts): tarefa que sempre falha: 3 chamadas, 0 mensagens. Ninguém no sistema lê fila.job, nem o vigia da operação.
- Consequência: vigia do caixa, avisos de validade, reposição, resumo do dia ou conta do funcionário podem parar por semanas sem ninguém saber.
- Correção: registrar o erro e relançar (P), dentro do H3.

### D2. Campanha do Clube atrasa o "pedido pronto" e a saída do motoboy. Gravidade média. REPRODUZIDO com envio falso
- Onde: apps/worker/src/index.ts, voltaDosAvisos. Loja, equipe e campanha dividem a mesma trava; a próxima volta só começa quando a campanha acaba. São até 100 envios, um por vez, cada um com até 10 s de limite.
- Prova (h/fome.mts, o próprio trecho do worker): campanha de 2 s fez os avisos da loja e da equipe pularem de 0 para 2.004 ms, com intervalo de 200 ms.
- Consequência: conta, não medida: a 0,2 s por envio, uns 20 s de atraso por lote; com o serviço de push fora do ar, até ~16 min. O comentário do código promete que a falha de um não atrasa o outro; vale para falha, não para lentidão.
- Correção: a campanha num temporizador próprio.

### D3. Encerramento em 10 s, mas o worker pede até 20 s. Gravidade baixa. Só li
- Onde: infra/homologacao/compose.yml e treino/compose.yml (worker sem stop_grace_period; o padrão do Docker é 10 s); index.ts usa timeout de 20000; os lotes de chamadas externas não param quando chega o aviso de encerrar.
- Consequência: numa troca de versão com provedor lento, o worker é morto no meio. As filas se recuperam (devolução "ocupada", nota "sem resposta"), com atraso e talvez aviso repetido no celular. Parado e sem trabalho, encerrou em 0,1 s.
- Correção: stop_grace_period de 30 s e parar entre um item e outro.

### D4. Um item com erro segura os seguintes nos avisos e no vigia. Gravidade baixa/média. Só li
- Onde: loja-avisos.ts (prepararAvisos), retiradas.ts (abrir e revisar), caixa-vigia.ts (vigiarCaixa), financeiro.ts (avisarContasDosFuncionarios). Os laços não tratam erro por item, ao contrário do que o PR 461 deixou no pagamento online.
- Cenário: uma inscrição cujo preparo sempre dá erro; por ordem de número, ela para a volta e nenhum aviso posterior é criado ou enviado. O erro fica no registro.
- No laço da entrega, um erro repetido em avisarParados impede os avisos de retirada da mesma volta (os tickets já saíram antes).

### D5. Resumo do caixa das 23h40 não é recuperado. Gravidade baixa. Só li
- Onde: index.ts, fila caixa-resumo-do-dia, sem "missed: once"; enviarResumosDoDia só olha o dia de hoje. Worker fora do ar às 23h40: o resumo daquele dia não sai. Só pôr "missed" não basta: depois da meia-noite ele olharia o dia novo.

### D6. Evento da outbox com dados inválidos para a fila. Gravidade baixa. Só li
- Onde: financeiro.ts e fiscal.ts: o erro acontece antes de guardar qual é o evento, então ele não é pulado nem conta tentativa, e volta primeiro em toda volta. Os eventos nascem do próprio sistema, por isso é improvável.

## O que NÃO olhei
- Regra de pagamento em si (letra c) e testes (letra g). Não rodei a suíte nem os ensaios com Docker.
- Li por cima, sem procurar repetição linha a linha: ensaio-local.sh, ensaio-atualizador.sh, restaurar.sh, ensaio-falhas.sh, scripts/carga/* e gerar-marca.py.
- Limpezas chamadas por função do banco (Clube, orçamento, totens): vi a chamada, não o SQL por dentro. Tarefas de reposição, validade e potes: só medi, não li inteiras.
- Provedores reais (Pix, cartão, fiscal, push): só existem simuladores.
