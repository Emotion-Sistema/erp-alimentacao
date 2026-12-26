# 2026-12-26: trava do estoque mais curta no envio (plano G3, PR 4)

- Assunto da sessão: a fila na trava do estoque (`estoque_item ... FOR UPDATE`) no pico. Só a opção (e1) do plano G3.
- Branch / PR: `fix/envio-trava-mais-curta`. Worktree `/home/user/wt-g3pr4`, banco `erp_g3pr4_teste`. Sem migração.

## O que foi pedido
Tirar o detalhamento do consumo, os tickets e o evento `producao.ticket_criado` de dentro do trecho com a trava do estoque
presa, sem mudar o RC-01 (tudo na mesma transação; se precisasse sair da transação, parar e perguntar). Medir antes e depois.

## O que foi feito
- A trava de linha só solta no COMMIT; então "encurtar" é gravar o que não depende da baixa ANTES da trava, na mesma
  transação. Não precisou tirar nada da transação.
- `estoque.ts`: `consumirNaTransacao` aceita `antesDaTrava` (roda depois da recusa cedo, logo antes de `travarItens`; na
  baixa já gravada, antes de devolver o gravado).
- `pedidos.ts`: `enviarRodadaNaTrx` monta os tickets antes da baixa e passa `gravarAntesDaTrava` (detalhamento, tickets e
  evento de cada ticket, uma vez só); sem baixa (nada com ficha), grava no mesmo ponto.
- Conferido que os inserts movidos não criam impasse (nota da 0027): só `FOR KEY SHARE` nas linhas das chaves estrangeiras;
  quem trava essas linhas com `FOR UPDATE` (edições do ingrediente) não trava estoque, pedido nem rodada.
- Nota "trava do estoque mais curta" na 0027; linha no plano G3.
- Testes novos (PostgreSQL real, `conferirEstoque` vazio depois de cada um): `packages/dominio/testes/envio-trava-curta.teste.ts`
  (6). `pedidos-envio-lote.teste.ts`: a fotografia da ordem dos inserts agora tem a baixa depois dos tickets.

## Medida (sem carga real; PostgreSQL local da sessão)
- Instruções com a trava presa: 1 ticket de 1 item 24 -> 20; 4 tickets de 3 itens 33 -> 20.
- Tempo com a trava presa, medido de fora (mediana de 15 envios; 3 rodadas antes, 3 depois): 1 ticket ~18 ms -> 14 a 16 ms;
  4 tickets 19 a 22 ms -> 12 a 13 ms. É indicativo (máquina compartilhada); o cenário f da carga mede o pico.

## Sabotagens (todas vermelhas, desfeitas com `git checkout`)
1. O envio sem o gancho (grava depois da baixa, como antes): a contagem e a ordem do `pedidos-envio-lote`.
2. O gancho depois da trava: a contagem.
3. Sem a guarda de "uma vez só": 12 testes (tickets e detalhamento em dobro).
4. Sem a gravação no fim para a rodada sem baixa: 3 testes do `pedidos.teste.ts` (rodada sem ficha sem ticket).
5. O gancho antes da recusa cedo: ficou VERDE na primeira rodada; teste novo "a recusa cedo vem antes da gravação"; agora
   vermelho.

## O que ficou pendente
- Revisão do `revisor` (estoque, concorrência, RC-01) e o CI.
- Medida da carga (CARGA_CENARIOS=a,f CARGA_NIVEIS=1,5): precisa da máquina sozinha. Medir também a mesa do QR.
- PR 5 (espera máxima no Pagar loja/totem) e PR 6 do plano G3.

## O que deu errado ou surpreendeu
- Na primeira versão do teste da medida, o tipo da cafeteria baixava da área da cafeteria (sem saldo): erro meu no teste.
- O relatório padrão do vitest não mostra o console de teste que passa: as medidas saem com `--silent=false`.

## 👉 Ficou para o responsável
- Nada desta vez.

## Skills usadas / skill que valeria criar
- `teste-idempotencia-estoque`, `checklist-pr`.
