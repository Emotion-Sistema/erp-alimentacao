# 2026-12-29: teste do limite da TV caiu por tempo no CI da main

- Assunto da sessão: falha do `painel-rotas.teste.ts` no CI da main (commit 19ec2ad3, run 52550256031, parte 1 de 3).
- Branch / PR: `fix/teste-painel-rotas-limite`.

## O que foi pedido
Achar a causa da falha "limite: 30 por minuto por TV ... outra TV não é afetada" e corrigir sem esconder.

## O que foi feito
- Erro exato: `Test timed out in 20000ms` (semente 1798558114399). Os `driver has already been destroyed` em volta vêm do
  laço do teste, que continuou depois do tempo e bateu no banco já fechado pelo afterAll: consequência, não causa.
- Causa: a consulta da fila da TV (`painel_fila`) fica mais lenta quanto mais contas de balcão do dia, com senha, estão
  abertas na unidade. No banco da suíte, os outros arquivos deixam essas contas na primeira unidade, e o teste do limite
  chama a fila 35 vezes seguidas. Medido no PostgreSQL local (papel erp_totem): 267 abertas, 0,1 s por chamada; 1.017,
  0,3 s; 3.017, 5,5 s. No CI o mesmo teste levou 0,3 s, 4,2 s e (na falha) mais de 20 s, conforme o que rodou antes.
- O limite em si está certo (janela começa no primeiro pedido, não na virada do minuto; chave por TV; nova TV a cada teste).
- O PR 691 (loja não marca pago) não tem relação: só mudou a lista de arquivos e, com ela, a ordem sorteada.
- Correção: o arquivo roda num banco só dele (`abrirBancoSoDoTeste`, a semente e nada mais); `bancoDoTotem` aceita a URL.
- Prova: com 3.000 contas abertas postas no banco da suíte, o arquivo de antes cai igual ao CI (20 s e os "driver
  destroyed"); o de agora passa (limite em 0,5 s). Sabotagem (limite por IP em vez de por TV): o teste fica vermelho.

## O que ficou pendente
- Para o coordenador decidir: o custo da `painel_fila` cresce mais que proporcional às contas abertas do dia (as CTEs
  `rodada` e `item` são relidas por conta). Num dia normal da loja não pesa; com milhares de contas esquecidas abertas, sim.

## O que deu errado ou surpreendeu
- Numa das 26 repetições locais, os 6 testes ficaram "skipped" (o beforeAll falhou). O log não foi guardado. Coincidiu com
  falta de memória na máquina compartilhada (OOM às 16:45) e uma conexão caída no meio de uma transação; as 20 seguintes
  passaram.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
checklist-pr.
