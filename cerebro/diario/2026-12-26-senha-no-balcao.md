# 2026-12-26: senha do dia no pedido do balcão (ideia 28, PR 1)

- Assunto da sessão: o PR 1 do plano "senha para todo pedido" (`cerebro/frentes/plano-senha-para-todos.md`, branch
  `docs/ideia-28-senha-para-todos`): só banco e domínio, sem telas.
- Branch / PR: `feat/senha-no-balcao`. Worktree `/home/user/wt-senha1`, banco `erp_senha1_teste`. Migração **0155** (a 0154 é
  da sobremesa, PR 611).

## O que foi pedido
O pedido do balcão (canal da loja, balcão ou retirada, lançado pelo atendente ou caixa, sem `loja_pedido`) ganha a senha do
dia, na mesma sequência do totem e do app, no 1º envio à cozinha (D1); mais rodadas, a mesma senha (D3); cancelado antes do
envio não gasta número; só pedidos abertos depois da migração. Mesa, delivery e iFood não ganham (D2). O gatilho novo é o
último adiado a travar o contador. Alerta do teto com texto geral. `senhasDoDiaNoPainel` com o balcão (origem `balcao`).

## O que foi feito
- `0155_senha_do_dia_no_balcao` (ida e volta): gatilho adiado `ultima_trava_senha_do_balcao` em `pedido_rodada` (mesmo evento
  e condição dos outros três adiados da rodada; o nome vem depois de `totem_rodada_sem_falta`), função SECURITY DEFINER com
  caminho de busca fixo e sem PUBLIC; o miolo `pedido_senha_dar` ganhou só o texto geral do alerta do teto. A volta tira o
  gatilho e devolve o miolo da 0123 letra por letra; as senhas dadas ficam.
- `pedido-origem.ts`: `senhasDoDiaNoPainel` traz o balcão (origem `balcao`, modo pelo tipo, sem o nome: H160).
- Testes novos: `packages/dominio/testes/senha-do-balcao.teste.ts` (13) e `packages/banco/testes/migracao-0155.teste.ts`.
  Reescritos: em `senha-do-dia.teste.ts`, "só o totem ganha" (agora o totem e o balcão), a lista da ordem das travas (agora com
  os adiados da rodada e as tabelas gravadas depois do envio, e conferindo que todos são adiados), o "(a) o balcão não espera"
  (agora o balcão espera o COMMIT, como outro totem), o "(b)" e a cozinha; em `senha-do-app.teste.ts`, a concorrência (35
  senhas com os 5 balcões).
- `migracao-0149.teste.ts`: o teste do "desiste em 5 segundos" supunha que a volta da migração mais nova sempre esbarra na
  venda parada (era a 0152). A volta da 0155 não esbarra (só mexe na rodada) e o teste ficava pela metade. Agora as de depois
  voltam antes da venda parada, e o limite é conferido só na volta da 0149.
- Adendo na 0066 com H154 a H160.

## Medida (PostgreSQL local da sessão, máquina compartilhada; só indicativo)
- Envio do balcão sozinho, numa conexão aquecida (3 vezes 60, mediana): sem a 0155 20 a 24 ms; com 24 a 28 ms (**+2 a 5 ms**).
  Espalhado por conexões novas, a diferença foi maior (+6 a 14 ms), provavelmente a primeira chamada da função em cada
  conexão (o PL/pgSQL prepara a função uma vez por conexão).
- Trava do estoque presa (envio-trava-curta, mediana de 15): 1 ticket 10,9 -> 12,7 ms; 4 tickets 8,2 -> 10,4 ms (+2 ms: a
  senha roda no COMMIT, com a trava do estoque ainda pega). Instruções com a trava presa: 20 e 20, igual.
- 40 envios juntos em 10 conexões e 20 balcões junto com 20 confirmações do totem: o ruído da máquina (de 270 a 670 ms no
  total) foi maior que a diferença.
- Com o contador preso por outra transação, o balcão espera o COMMIT dela: terminou de 2 a 8 ms depois do COMMIT nos testes.

## Sabotagens (todas vermelhas, desfeitas; o arquivo conferido byte a byte)
1. Sem a guarda "aberto depois da 0155": 2 vermelhos (o pedido aberto antes ganhou senha atrasada; o teste da migração).
2. Gatilho não adiado: 3 vermelhos, um deles com **impasse de verdade** (`deadlock detected`, 40P01) no teste do Clube.
3. Senha também na mesa: 6 vermelhos.

## Revisão do PR 624 (reprovado por falta de teste; o código estava certo)
- **B1** A guarda "sem `loja_pedido`" é o que mantém o contador por último no totem e no app: a ordem pelo nome só vale dentro
  do mesmo evento, e na confirmação deles a rodada vira 'enviada' antes de a cobrança virar 'pago' (os adiados da rodada
  rodam antes dos do Clube). Trocada por `AND true`, nenhum teste falhava (os de "impasse com o Clube" usavam uma conta
  sorteada, diferente da do pedido). Novos: em `senha-do-balcao.teste.ts`, a rodada do totem e do app enviada com a cobrança
  não paga não faz o contador andar; em `totem-conta-pontos.teste.ts`, o totem da MESMA conta com pontos confirma enquanto
  outra transação segura a trava da conta e depois pega o contador (como a confirmação do app), sem 40P01. Sabotagem
  (`AND true`): 2 vermelhos, um com `deadlock detected` de verdade. Cabeçalho da 0155 (H158) e adendo da 0066 ajustados.
- **L1** `SET LOCAL lock_timeout = '5s'` na ida e na volta da 0155, com o teste "venda parada, desiste em 5 s" (ida e volta).
  Sabotagens (sem o limite na volta; sem o limite na ida): vermelhas (o teste fica preso até estourar o tempo).
- **L2** O mesmo teste em `migracao-0152.teste.ts` (a cobertura que o teste da 0149 dava sem querer). Sabotagem (sem o limite
  na volta da 0152): vermelha.
- L3 (o contador disputado pelo balcão): a coordenação anota para medir na carga antes de publicar.
- `senha-do-balcao.teste.ts` uma vez falhou com "too many clients" (o PostgreSQL compartilhado tem 100 conexões; outra suíte
  rodava junto e o arquivo abria 40 da gestão). Agora são 10 conexões da gestão com 2 cada.

## Merge do PR 625 (nome na TV, 0156)
- A main com o 625 entrou por merge (sem rebase nem force). Conflitos só em `pedido-origem.ts` e na 0066; nada em `apps/totem`
  (os arquivos de lá vieram prontos da main).
- `senhasDoDiaNoPainel`: fica o `CASE WHEN p.nome_na_tv THEN p.nome END` do 625, fica o `LEFT JOIN loja_pedido` com o filtro
  do balcão, e saiu a proteção `x.ponto === null ? null :` (com ela, o "sim" do atendente no balcão nunca valeria). H160
  reescrita: o balcão mostra o nome só com o "sim".
- Teste novo em `nome-na-tv.teste.ts`: balcão sem o "sim" não mostra o nome; com o "sim", só o primeiro nome. Sabotagem (o
  `CASE` de volta para `p.nome`): 3 vermelhos, o do balcão entre eles.
- A 0156 chegou na main antes da 0155: o teste da ordem das migrações passou nas duas ordens.

## O que foi decidido (e por quê)
- O tipo do alerta do teto continua `totem.senha_no_teto` (chave do "um por unidade e dia"; nenhuma tela filtra por ele); só o
  texto mudou.
- O nome do balcão na leitura da TV segue a 0156: só com o "sim" do atendente (antes do 625, o balcão ficava sempre sem nome).
- O balcão cancelado na mesma transação do envio também não ganha (barato e coerente com "cancelado antes do envio").

## O que ficou pendente
- Revisor (pedido pelo plano: banco, concorrência, migração).
- PR 2 (a senha visível nas telas do balcão). A cozinha e o Histórico já mostram a senha do balcão sem mudança de tela.

## O que deu errado ou surpreendeu
- Dois que esperam o mesmo COMMIT (outro totem e o balcão) acordam juntos: a ordem entre eles não é fixa. O teste confere só que
  pegaram os dois números seguintes.
- A semente de teste só tem 12 mesas: o arquivo novo encerra os pedidos ao fim de cada teste.

## 👉 Ficou para o responsável
Nada neste PR (as decisões D1 a D3 já foram aprovadas). As hipóteses H154 a H160 estão na 0066 para o "ok".

## Skills usadas / skill que valeria criar
migracao-segura, teste-idempotencia-estoque, checklist-pr. Valeria a skill "sabotagem": aplicar, rodar, conferir vermelho e
devolver o arquivo (repetida em vários PRs).
