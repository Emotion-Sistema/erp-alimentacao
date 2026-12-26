# Faxina, letra G: TESTES (levantamento, só leitura; main e1098b4, 26/12/2026)

## Os números de hoje (média das 4 últimas rodadas verdes do CI da main: 51838684518, 51844908120, 51854330398, 51872323902)
- Rodada inteira do CI: cerca de 22 min (51872323902: 00:41 a 01:03). Quem segura é a **tela parte 2: 19,3 min**; tela parte 1: 16,6 min; ensaio Docker 8,7; testes 4,7 a 6,1; base 3,4; treino 3,2; totem 2,8.
- Vitest: 234 arquivos, 3.352 testes, 937 s somando as 3 partes (o banco leva 143 s nos 33 arquivos de migração).
- Mais lentos do vitest (s, média): loja-convenio 45; clube-entradas 37; sangria-cega 23; clube-premios 21; sangria-cega-desempenho 20; entregas-prestacao 19; funcionario-desconto 19; totem-pedido 17; so-socio-da-socio 16; entregas 15; entregas-na-entrega 14; clube-membro 14; matriz-api 14.
- Mais lentos da tela (s): loja-acompanhar 129; entregas 79; cascas 70; ajuda-nos-campos 52; roteiros do treino 41; loja-aplicativo 40; telas-faltantes 40; telas-11b 39; loja-clube 36.
- CI desde 23/12: 36 verdes, 14 vermelhos, 25 cancelados. Dos 14, vários em PR só de texto (docs/) ou na main: teste frágil, não defeito do sistema.

Aviso: os PRs 485 e 486 abriram depois do arquivos-prs.txt; conferi os arquivos deles agora (o 485 mexe no apoio.ts; o 486 traz a migração 0136).

## Itens

### G1. Dividir os testes de tela em 4 partes, em vez de 2
Onde: .github/workflows/ci.yml (matrix do trabalho `tela`, "1","2","treino","totem"; e `--shard=${{ matrix.parte }}/2`).
Hoje: 2 partes de 16,6 e 19,3 min. Ficaria: 4 partes. Preparo por parte medido no registro: 86 a 132 s até o primeiro teste.
Prova: soma dos testes por parte (cerca de 850 s e 990 s) + preparo. Conta: 1.840/4 = 460 s + 130 s de preparo + 40 s de instalação = perto de 10 a 11 min. É estimativa, não medi.
Melhora: velocidade. CI de cerca de 22 para 11 a 12 min (o ensaio Docker passa a ser o segundo mais lento). Também reduz os "cancelados" da main.
Risco: baixo a médio. O banco é um só por parte e os arquivos rodam em ordem; mudar a divisão muda quem roda antes de quem. Rodar 2 ou 3 vezes no PR antes de juntar. Gasta mais minutos de máquina do GitHub (+2 preparos, cerca de 6 min por rodada).
Regra crítica: não. Tamanho: P (cerca de 5 linhas e os comentários). Conflito: livre. Muda comportamento: não. **FAZER** (o maior ganho da área).

### G2. Convênio de teste que fica ligado deixa os testes seguintes cada vez mais lentos
Onde: packages/dominio/testes/loja-convenio.teste.ts:158 (convenioComConta); mesmos restos em loja-preco, loja-preco-revisao, cliente-conta, clube-premios, clube-membro, clube-presentes, retiradas-corrida e apps/gestao/testes/dados-do-cliente.
Hoje: cada teste cria um convênio e o deixa ativo. Ligar uma conta calcula um resumo lento (scrypt, de propósito) PARA CADA convênio ativo (packages/dominio/src/convenios.ts:876-920). O teste nº 37 paga pelos 36 de antes, e os arquivos seguintes também. Ficaria: uma ajuda no apoio.ts que desativa, no afterEach, os convênios criados pelo arquivo (por versão nova, nada apagado).
Prova: (1) medi o arquivo aqui com os convênios desativados depois de cada teste (configuração só no scratchpad): soma dos testes de 60,0 s para 25,1 s, 37 de 37 passando nas duas; (2) no CI, loja-preco leva 2,8 e 3,8 s quando roda antes do loja-convenio e 12,8 e 13,8 s quando roda depois; cliente-conta 7,3 a 15,3; clube-membro 7,9 a 16,3.
Melhora: velocidade (loja-convenio pela metade, cerca de 20 s, e até 10 s em cada um dos outros) e menos fragilidade.
Risco: baixo. Nenhum teste sai. Cuidado: os testes que contam convênios (cliente-conta "20 em paralelo", "mesmo CPF em dois convênios") criam os seus dentro do próprio teste.
Regra crítica: só teste (dinheiro). Tamanho: P. Conflito: **470** (loja-convenio, loja-preco, loja-preco-revisao, clube-*, retiradas-corrida, apoio.ts) e **485** (apoio.ts). Muda comportamento: não. **FAZER** depois do 470 e do 485.

### G3. Testes de migração: copiar um banco pronto em vez de refazer as migrações do zero
Onde: packages/banco/src/migrar.ts:129 (recriarBancoDeTeste), scripts/testes-preparar.ts, 36 arquivos packages/banco/testes/migracao-*.teste.ts e comBancoSoDoTeste (packages/dominio/testes/apoio.ts:77).
Hoje: cada arquivo aplica todas as 121 migrações num banco novo. Ficaria: o globalSetup deixa um banco molde migrado, sem ninguém conectado, e cada arquivo faz CREATE DATABASE ... TEMPLATE.
Prova: medi: do zero 1,9 a 2,0 s; cópia do molde 0,10 a 0,16 s. Voltar da 0135 até a 0082 leva 2,3 s (essa parte é o que se testa e fica). No CI são 143 s nos 33 arquivos e o custo cresce a cada migração nova.
Melhora: velocidade. Estimativa: 60 a 80 s somando as 3 partes (20 a 27 s por parte).
Risco: baixo. A ida e a volta continuam com o executor de verdade. O molde precisa de nome próprio por banco (terminado em _teste) e ser recriado a cada rodada. O globalSetup continua aplicando tudo do zero.
Regra crítica: não. Tamanho: P/M. Conflito: migrar.ts livre; apoio.ts 470 e 485; migracao-0097 e 0133 (470), 0130 (467), 0123 (481). Dá para começar sem eles. Muda comportamento: não. **FAZER** (junto do G4).

### G4. O preparo dos testes de migração é uma cópia repetida em 36 arquivos
Onde: packages/banco/testes/migracao-*.teste.ts, até o describe (cerca de 86 linhas em média por arquivo, 3.097 no total); o trecho comum tem 25 a 60 linhas (URL própria, papéis, recriar, voltar até a versão, apagar o banco, `ida()`).
Hoje: a cada papel novo no banco, o bloco muda em cada arquivo novo e os antigos ficam diferentes (28 dos 36 criam papéis). Ficaria: `bancoDaMigracao("0125")` num apoio de packages/banco/testes.
Prova: jscpd (22 a 25 linhas iguais entre dezenas de pares); diff entre 0125 e 0135: só o número e os testes mudam.
Melhora: menos código (estimativa 1.000 a 1.400 linhas) e cada migração nova nasce certa. Não tirar o que cada arquivo confere.
Risco: baixo a médio: alguns arquivos (0121, 0098) voltam migrações no meio do teste; migrar aos poucos.
Regra crítica: não. Tamanho: G em linhas mexidas, em 3 ou 4 PRs. Conflito: 467, 470 e 481 só nos arquivos deles. Muda comportamento: não. **FAZER** em etapas (primeiro a ajuda, usada pelos próximos).

### G5. Consertar os testes que procuram um número solto no texto (falham por acaso)
Onde e prova:
- packages/dominio/testes/entregas-prestacao.teste.ts:264 procura 700 (valor da regra) na resposta inteira. Falhou no CI de 26/12 (PR só de texto, 51878244443): saiu `"pedidoId":699` e, na mesma resposta, o pedido de número 700. O conserto de antes só tratou a hora.
- packages/dominio/testes/totem-conta.teste.ts:384 procura o número da conta em `{"primeiroNome":"Joana","pontos":150}`. Falhou em 25/12 (51860888073) quando a conta era a 50. Falha também com 1, 5, 15 e 150. **Continua igual na main.**
- packages/dominio/testes/clube-alteracoes.teste.ts:290 procura o número da casa (sorteado de 1000 a 8999) num texto que tem data: falha se sair 2026. Só li, não vi falhar.
Hoje: procura no texto. Ficaria: conferir campo por campo (chaves exatas e valores), como já faz a ajuda da resposta pública em apoio.ts.
Melhora: menos erro. Este tipo aparece em 8 das falhas de CI que abri (22 a 26/12: 700, 50, VAZOU, atendente, contaId/cpf, 925, 777 e as fotos); a maioria já foi corrigida, estes três não.
Risco: baixo, desde que o novo teste continue pegando o vazamento (sabotar: pôr o valor na resposta e ver falhar).
Regra crítica: permissões e dados pessoais (só teste). Tamanho: P. Conflito: totem-conta livre; entregas-prestacao **473**; clube-alteracoes **470**. Muda comportamento: não. **FAZER** já o totem-conta; os outros dois depois.

### G6. Esperas fixas nos testes de tela
Onde: loja-acompanhar.spec.ts:186 e 216 (8 s e 7 s, duas vezes cada), :443 (12 s), :740; retiradas.spec.ts:88, 140 e 193 (4 s cada); entregas.spec.ts:289 (6 s); mesa-qr.spec.ts:75 (4,5 s); loja-avisos.spec.ts:243 (3,5 s).
Hoje: provam que algo NÃO acontece ("escondida, a página não pergunta"). Não dá para tirar: sem a espera, o teste não provaria nada. Ficaria: relógio do navegador adiantado (page.clock do Playwright) ou esperar a consulta seguinte (waitForResponse) em vez de segundos.
Prova: somam perto de 65 a 75 s dos cerca de 1.700 s da tela.
Risco: médio: relógio falso pode esconder o que o teste vê hoje; exige sabotagem em cada um.
Regra crítica: não. Tamanho: P/M. Conflito: livre. Muda comportamento: não. **TALVEZ**, depois do G1 (com 4 partes o ganho é de uns 20 s).

### G7. Ajudas copiadas em dezenas de arquivos de teste
Onde: `erroDe` em 109 arquivos (95 com a mesma assinatura); `telefone` sorteado, a mesma linha em 14; `bancoDoPapel` em 7 além do apoio.ts; `cpfSorteado` em 4 (já existe cpfFicticio); `req` em 22 e `entrarComo` em 15 arquivos de API; preparo de caixa e estoque (jscpd: 60 linhas entre clube-alteracoes e clube-entradas; 36 entre estoque-reposicao e estoque).
Hoje: cada arquivo copia. Ficaria: importar do apoio.ts.
Atenção: os 7 `bancoDoPapel` locais NÃO são iguais ao do apoio: não forçam o plano genérico, que faz a permissão que falta aparecer cedo. Trocar deixa o teste mais exigente: pode revelar permissão faltando (bom, mas é achado, não faxina).
Melhora: menos código (estimativa 1.200 a 1.500 linhas só com erroDe, telefone e req). O telefone sorteado também pode repetir por acaso; o `telefoneDeTeste` do apoio, em sequência, não repete na rodada.
Risco: baixo. Regra crítica: não. Tamanho: G em arquivos, P em cada um. Conflito: **470 e 485** (apoio.ts), e 25 dos 109 arquivos com erroDe estão em PR aberto. Muda comportamento: não. **TALVEZ**: criar as ajudas depois do 470, usar nos testes novos e trocar os antigos quando forem mexidos. Um PR com 109 arquivos agora daria conflito com quase tudo.

### G8. Fotos de antes e depois do layout: 19 arquivos que o CI só pula
Onde: apps/gestao/testes-tela/fotos-*.spec.ts (18) e capturas.spec.ts: 2.247 linhas.
Hoje: só rodam com FOTOS_LAYOUT; serviram às partes 2 a 12 do layout (decisão 0042), entregues em 07 e 08/12. No CI, 36 testes de tela aparecem como pulados.
Prova: não provam regra nenhuma (tiram foto). Mas são citados em docs/visual-balcao.md:275, na decisão 0042 e na skill tela-da-gestao (fotos-do-layout).
Ficaria: guardar fotos-do-layout (a skill usa) e uma lista única de telas; tirar as outras.
Melhora: menos código (cerca de 1.900 linhas). Nenhum ganho de tempo. Risco: baixo; perde-se refazer a comparação antiga, que fica no git.
Regra crítica: não. Tamanho: G (só remoção). Conflito: livre na lista de hoje. Muda comportamento: não. **TALVEZ**: pergunta para o responsável; a mudança pede ajustar os documentos.

### G9. Dados da tela criados por um programa novo a cada chamada
Onde: `execFileSync("pnpm", ["exec","tsx", ...-dados.ts])` em loja-acompanhar, entregas, entregas-p4, entregas-prestacao, entregas-na-entrega, loja-aplicativo, loja-pagamento, notas-fiscais, totens, convenios, financeiro.
Hoje: cada chamada abre um Node e carrega o domínio inteiro: 1,7 s medido aqui. Ficaria: uma porta no conferente.ts (já ligado durante os testes) que atende os mesmos comandos.
Prova: 1,7 s por chamada; pelo menos 24 chamadas escritas, várias em laço. Não contei as que rodam de fato: ganho provável de 40 a 100 s, a confirmar.
Risco: médio: o processo hoje nasce limpo a cada vez. Regra crítica: não. Tamanho: M. Conflito: livre. Muda comportamento: não. **TALVEZ**, depois do G1.

### G10. Rodar vários arquivos do vitest ao mesmo tempo, cada um com seu banco
Onde: vitest.config.ts:11 (fileParallelism: false).
Ideia: 3 ou 4 processos por parte, cada um com uma cópia do molde (G3). Os testes cairiam de 5 ou 6 para uns 2 ou 3 min (estimativa).
Contra: papéis e pg_locks são do servidor inteiro, não do banco; há testes que medem tempo e corridas; o CI não é segurado pelo vitest (6 min contra 19 da tela). **NÃO VALE agora.** Só se a tela cair e o vitest virar o gargalo.

### G11. O que parece lento ou repetido, mas é de propósito: **NÃO VALE** mexer
- clube-entradas (37 s): cada recusa espera 1 s porque o SISTEMA tem o piso de 1 s que esconde qual dado bateu (clube-membro.ts:187). Encurtar no teste mudaria o que ele prova.
- sangria-cega-desempenho (20 s): monta 365 caixas; guarda o limite de tempo da decisão 0069. As novas tentativas com espera estão explicadas.
- Corridas com 10 a 15 rodadas (entregas, pix-concorrencia, entregas-prestacao): pegam impasse. Não reduzir.
- loja-convenio, virada da meia-noite (3,6 e 6,5 s): espera de verdade, já encurtada de 5 min para 2,5 s.
- conferirEstoque depois de cada teste (42 arquivos): confere a soma do estoque. Não tirar.
- matriz-api por cargo e cascas: cada cargo é um caso de permissão.

## Defeitos suspeitos (não são de teste; achados medindo os testes)
D1. **O PostgreSQL gasta tempo compilando uma consulta pequena (JIT)**. Onde: packages/dominio/src/disponibilidade.ts:320 (impedimentoDeVenda, usada para lançar item e no Pagar). O banco supõe 1.000 linhas por produto em situacao_de_venda (migração 0010, função sem ROWS) e liga o JIT.
   Medido (EXPLAIN ANALYZE no banco de teste): 12 produtos 39 ms com JIT e 11 sem; 30 produtos 39 e 4 ms; 45 produtos 136 ms, 120 deles só compilando. Até 6 produtos não liga. Nada no repositório desliga o JIT (procurei "jit" no código, nos compose e nos scripts); não olhei o servidor.
   Consequência: pedido com 12 produtos diferentes ou mais fica dezenas de ms mais lento; não dá resultado errado. Gravidade: baixa. Conserto possível: `ROWS 1` na função (migração) ou jit=off. **Passar para a área F (banco).** No loja-convenio, desligar o JIT baixou de 60 para 49 s (uma medida só, com a máquina dividida).
D2. Ligar a conta ao convênio custa um cálculo lento por convênio ativo (convenios.ts:900). É conhecido e comentado no código. Com 30 a 50 convênios de verdade, cada tentativa ocupa o processador da loja por mais de 1 s, e dois pedidos juntos tomam as 4 linhas de trabalho do Node. Gravidade: baixa hoje (poucos convênios). Só registro.
Não achei teste do sistema que esconda defeito de dinheiro ou estoque.

## Testes que não provam nada
Varri os 3.739 testes procurando os que não conferem nada (seguindo as funções de ajuda do próprio arquivo): só apareceram os de foto (G8 e fotos do totem) e roteiros.spec.ts:183, que confere dentro de passos.ts. Não há `it.only` nem teste pulado à toa. Não li um por um: um laço sobre lista vazia passaria por esta varredura.

## Ordem sugerida
G1 e G5 (totem-conta) já; G3 e G4 em seguida; G2 e o resto do G5 depois que o 470, o 473 e o 485 entrarem; G7 aos poucos.

## O que NÃO olhei
- Não rodei a suíte inteira nem os testes de tela; não testei a divisão em 4 partes.
- Não li por dentro a maioria dos 234 arquivos do vitest nem dos 117 de tela; olhei os mais lentos, os que falharam e os repetidos.
- Ensaios Docker (8,7 min) e de backup: só o tempo, não o motivo.
- Tempos do CI variam até 50% entre rodadas; as médias são de 4 rodadas (arquivos novos, menos).
- Os tempos locais foram medidos com a máquina dividida com outros agentes.
