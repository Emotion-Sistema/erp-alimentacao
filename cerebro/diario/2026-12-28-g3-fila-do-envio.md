# 2026-12-28: fila própria do envio (plano G3, PR 2)

- Assunto da sessão: a fila na trava do estoque (`estoque_item ... FOR UPDATE`) no pico. Só as partes (c') e (d) do plano
  G3: uma fila pequena de conexões só para o envio e o "Pagar", e o tamanho das filas por variável.
- Branch / PR: `feat/g3-pr2-estoque`. Worktree `/home/user/wt-g3pr2`, banco `erp_g3pr2_teste`. Sem migração.

## O que foi pedido
Na disputa pelo mesmo item, os envios parados na trava não podem ocupar as conexões das outras telas. Fila separada e
pequena para o envio, espera máxima de ~5 s por uma conexão, tamanhos por `ERP_BANCO_CONEXOES` e `ERP_BANCO_CONEXOES_ENVIO`.
Sem juntar com os PRs 3 a 5 (espera máxima na trava, trava mais curta, Pagar do totem) e sem mudar o RC-01.

## O que foi feito
- `packages/banco/src/conexao.ts`: `criarBanco` aceita `esperaPorConexaoMs` (o `connectionTimeoutMillis` do pg-pool);
  `conexoesDoBanco` lê e confere as duas variáveis (geral 1 a 50, padrão 10; envio 1 a 20, padrão 4); `bancoDoEnvio` (gestão).
  `LIMITE_DE_CONEXOES_DA_LOJA` (20) em `papeis-regras.ts`, usado pelo `papeis.ts` (o valor não mudou).
- `packages/dominio/src/fila-do-envio.ts`: `transacaoNaFilaDoEnvio` abre a transação na fila dada; só os dois erros do
  pg-pool de falta de conexão a tempo, e só antes de a transação começar, viram "Muitos pedidos ao mesmo tempo. Toque em
  Enviar (ou Pagar) de novo." (conflito, motivo `fila_do_envio`, com uma linha de aviso no log).
- `pedidos.ts`: `enviarRodada` ganhou `opcoes.filaDoEnvio`, usada SÓ na transação. `loja-pagamento.ts`: `pagarPedidoOnline`
  ganhou `opcoes.filaDoEnvio`, também só na transação; o provedor, a cobrança em "aguardando", soltar a reserva e ler o
  pedido continuam na fila geral.
- Rotas: a gestão passa `bancoDoEnvio()` no `POST /api/pedidos/enviar`; a loja passa `bancoDoEnvioDaLoja()` no `pedir`.
  `usarBanco` dos testes troca a fila do envio junto (como a das fotos); `usarBancoDoEnvio` troca só ela.
- `instrumentation.ts` da gestão e da loja: confere as variáveis (e, na loja, a soma das filas contra o limite do erp_loja)
  ao ligar; errado, o servidor não sobe e diz o que fazer (como o totem faz com a unidade).
- Nota na decisão 0027 ("fila própria do envio"), com as hipóteses.
- Testes novos (20, contra PostgreSQL real, nos papéis erp_app e erp_loja, cada um terminando com `conferirEstoque` vazio
  no arquivo do domínio): `packages/dominio/testes/fila-do-envio.teste.ts` (10), `apps/gestao/testes/fila-do-envio-api.teste.ts`
  (2), `apps/loja/testes/fila-do-envio-api.teste.ts` (4), `packages/banco/testes/conexoes-do-banco.teste.ts` (4).
- Suítes `pedidos*`, `loja-pagamento*`, `loja-pago*`, `pix-concorrencia`, `totem-pedido`, `estoque*`, `clube-mesa*`,
  `disponibilidade`, todas as da loja, `api`, `matriz-api` e `pix-api` da gestão, `conexao` do banco: 48 arquivos, 849
  testes, verdes. Depois de juntar a main nova (PR 553, envio em lote e sinais `recusaPorFalta`/`podeLiberar`, por merge,
  sem conflito): 49 arquivos, 858 testes, verdes. `pnpm lint` e `pnpm tipos` (um pacote por vez) verdes.

## Sabotagens (todas vermelhas, restauradas com `git checkout`)
1. O envio ignora a fila do envio (transação na geral): casos 1 a 4 do domínio e a rota da gestão.
2. Sem a tradução (sai o erro cru do pg-pool): casos 1, 2, 4, 5 e a rota da loja.
3. A tradução sem a guarda "a transação ainda não começou": o teste do erro depois de começar.
4. A cobrança em "aguardando" (depois da transação) na fila do envio: o caso 6 (ficaria pela metade).
5. `criarBanco` sem a espera máxima: o pool de verdade, os dois erros do pg-pool e os casos 1, 2, 4 e 5.
6. Só um dos dois erros do pg-pool reconhecido: o caso "a conexão nova não abre a tempo".
7. A loja sem a conta da soma contra o limite do erp_loja: o teste das filas da loja.
8. A rota `pedir` da loja sem a fila do envio: o teste da rota.
9. A rota de envio da gestão sem a fila do envio: o teste da rota.
10. O aviso do Pix pela fila do envio: o teste "a confirmação do Pix não passa pela fila do envio".
- Tentada e NÃO contada: tirar a ordenação dos ids em `buscarItens` ficou verde, porque o próprio SELECT tem `ORDER BY e.id`
  com `FOR UPDATE` (a ordem das travas tem duas garantias).

## O que foi decidido (e por quê)
- Confirmação do Pix (gestão e worker) fora da fila do envio: lá uma recusa vira devolução do dinheiro (mesma regra da
  recusa cedo).
- Totem fora: o erp_totem tem limite de 10 conexões e a fila dele já usa as 10; poucos aparelhos. A espera do totem é o PR 5.
- Só a transação na fila do envio (e não a função inteira): uma falta de conexão depois do COMMIT deixaria o Pix gerado no
  provedor com a cobrança em "criando".

## Revisão do PR 559 (código aprovado; 4 ajustes)
- B1: teto de 40 conexões por aplicativo (geral + envio), conferido ao ligar, com a frase da soma (`conexao.ts`,
  `TETO_DE_CONEXOES_POR_APLICATIVO`); antes a gestão aceitava 70, e o PostgreSQL aceita 100 para tudo. Teste novo. Sabotagem
  (sem o teto): o teste da soma fica vermelho.
- B2: dois testes novos no `fila-do-envio.teste.ts`: (7) as conferências de antes do envio (quem lança, a senha do
  supervisor) rodam na fila geral, com a fila do envio cheia; (8) a auditoria do "sem saldo" vai pela fila geral e não se
  perde com a fila do envio cheia no instante dela (alguém já esperava na fila; ela pega a conexão quando o envio solta).
  Sabotagens (os nomes s4 e s8 do revisor, refeitas aqui pelo que descrevem): s4 "as conferências na fila do envio" deixa
  o 7 vermelho (sai o erro cru do pg-pool); s8 "a auditoria na fila do envio" deixa o 8 vermelho (a auditoria some, porque
  o `.catch(() => undefined)` engole a falta de conexão).
- B3: o toque de novo do "Pagar" conta no limite por minuto da rota; anotado na nota da 0027 (não mudado: o limite é
  contado no banco antes do trabalho; descontar depois é gravação a mais no pico e conta nova com a janela do minuto).
- B4: o comentário do `apps/loja/src/servidor/banco.ts` diz as três filas (e não "uma conexão por processo").

## O que ficou pendente
- Revisão do `revisor` (estoque e concorrência) e o CI.
- Medida da carga (cenário f, 1x e 5x, main e branch): não rodada nesta sessão, porque o `scripts/carga/rodar.sh` usa
  portas fixas (3580 a 3583) e o banco `erp_carga_teste`, que não são desta sessão. Fazer numa sessão sozinha na máquina
  e, se precisar, ajustar `ERP_BANCO_CONEXOES_ENVIO`. As variáveis não estão no compose da homologação (vale o padrão).
- PRs 3 a 6 do plano G3.

## O que deu errado ou surpreendeu
- O 1º CI ficou vermelho em `apps/gestao/testes/limites-portao3-api.teste.ts` (A2, "varre todas as rotas exportadas"): o
  teste chama toda função exportada de `rotas.ts` como rota, e a nova `usarBancoDoEnvio` (troca de banco dos testes, como a
  `usarBanco`) não devolve resposta. Causa minha, não instabilidade: ela entrou na lista das que não são rota. Rodados de
  novo todos os testes da gestão, do totem e do worker: 45 arquivos, 593 testes, verdes. Depois, a main nova (PRs 555, 556
  e 557, da loja) juntada por merge sem conflito: as suítes relacionadas, com a varredura das rotas, 49 arquivos e 860
  testes, verdes; lint e tipos verdes.
- O teste "outros erros não" pegou na primeira rodada: um ErroDeRegra com o mesmo texto do pg-pool contava como falta de
  conexão. Agora só Error simples, sem código do PostgreSQL.

## 👉 Ficou para o responsável
- Nada desta vez.

## Skills usadas / skill que valeria criar
- `teste-idempotencia-estoque`, `checklist-pr`.
