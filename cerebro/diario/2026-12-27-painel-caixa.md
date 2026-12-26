# 2026-12-27: o painel do caixa calcula as contas em lote (G4 do teste de carga)

- Assunto da sessão: gargalo G4 do relatório de carga (`docs/portao3/carga-2026-12-25.md`): o painel de contas do caixa
  calculava a conta pedido por pedido.
- Branch / PR: `fix/painel-caixa-em-lote`. Worktree `/home/user/wt-painel-caixa`, banco `erp_painelcx_teste`.

## O que foi pedido
O painel calcular todas as contas de uma vez, com poucas consultas, e com exatamente os mesmos valores de hoje (nem 1
centavo de diferença; descontos, Clube, taxa e divisão iguais), reaproveitando a regra da conta que já existe. Provar a
igualdade contra o PostgreSQL real com uns 40 pedidos variados, fazer uma sabotagem e medir antes e depois com 30 e 60
comandas abertas.

## O que foi feito
- `caixa-conta.ts`: a regra da conta saiu para uma função só, `montarConta`, sem consulta ao banco (Clube na mesa,
  prêmio, desconto, taxa de serviço, taxa de entrega, pago, divisão). `calcularConta` continua lendo um pedido com as
  consultas de sempre e chama `montarConta`. O novo `calcularContas(db, ids)` lê a lista inteira com cerca de 16 consultas
  (`= ANY(lista)`, `DISTINCT ON` para "o último de cada pedido", `LATERAL` para a função do Clube) e chama a mesma
  `montarConta`. As colunas, junções e condições ("linha vale", pagamentos, desconto, rodada com item) ficaram em trechos de
  SQL comuns aos dois caminhos; só o filtro dos pedidos muda.
- `painelDeContas` usa o lote. O caso raro "pago e entregue que ficou aberto" continua igual: fecha, e se não fechar lê a
  conta de novo.
- `retiradas.ts`: `entregasDosPedidos(ids)`, com a mesma consulta de `entregasDoPedido` (que agora usa a mesma função).
- Teste `caixa-painel-lote.teste.ts` (roda sempre): 49 pedidos variados; `calcularContas` = `calcularConta` em cada um, com
  `toStrictEqual` (o objeto inteiro: linhas, desconto, pagamentos, divisão, quem paga quanto). Também confere o painel novo
  contra o painel de antes (o algoritmo antigo copiado no teste), o nome da pessoa do convênio de quando entrou e que o
  número de consultas do painel não cresce com 10 comandas a mais.
- Teste de tempo `caixa-painel-tempo.teste.ts` (desligado; liga com `ERP_MEDIR_PAINEL=1`).
- Uma linha de situação no G4 do relatório de carga.

## Revisão (PR 485): aprovado, sem ALTO nem MÉDIO; três ajustes pequenos feitos
- B1: pedido dividido duas vezes no teste (vale a última divisão). Sabotagem `pedido_divisao` em ordem crescente: vermelho.
- B2: pedido que pediu a conta duas vezes (com uma rodada enviada entre as duas). Sabotagem `pedido_conta_pedida` em ordem
  crescente: vermelho.
- B3: o lote (e, no painel, a lista dos pedidos abertos) numa transação REPEATABLE READ READ ONLY, uma foto só do banco;
  dentro de uma transação de quem chama, usa a dela. Teste: outra conexão grava um pagamento logo depois da 1ª consulta do
  lote, e o lote mostra a conta inteira de antes. Sabotagem (transação comum, sem a foto): vermelho. O papel `erp_loja` (mesa
  do QR) não chama o lote; os testes dele (Clube na mesa, mesa-qr, totem) passaram.
- Merge da origin/main (conflito só em `testes/apoio.ts`: duas funções novas no fim, ficaram as duas).

## Números (o mesmo teste de tempo, na mesma máquina)
| | antes | depois |
|---|---|---|
| Consultas, 30 comandas | 461 | 17 |
| Consultas, 60 comandas | 921 | 17 |
| 30 comandas, um caixa, p50 / p95 | 254 / 304 ms (máquina livre); 297-304 / 388-590 ms (carregada) | 81-88 / 107-115 ms (carregada) |
| 60 comandas, um caixa, p50 / p95 | 500 / 594 ms (livre); 462-485 / 619-658 ms (carregada) | 128-199 / 181-265 ms (carregada) |
| 60 comandas, 5 caixas juntos, p50 / p95 | 702 / 798 ms (livre); 1571-1608 / 1861-1905 ms (carregada) | 277-315 / 326-400 ms (carregada) |

"Carregada": outras sessões na mesma máquina (carga de 22 a 35 em 4 processadores). Para comparar sob a mesma carga, o
antes e o depois foram medidos em sequência, duas vezes cada, trocando só os dois arquivos do domínio.

## O que foi decidido (e por quê)
- `calcularConta` mantém as consultas de um pedido (é a referência do teste de igualdade); a regra (a conta em si) é uma só.
- Não pular a função do Clube nos pedidos sem Clube: hoje ela é o que mais pesa (~1,5 ms por pedido), mas o atalho dependeria
  de saber por dentro de onde a função tira o desconto. Uma migração futura que mudasse isso faria o lote errar em silêncio.
  Fica como próximo passo (ou uma versão em lote da função, no banco, com migração).
- O nome da pessoa do convênio no lote: o horário do desconto vai como parâmetro, igual ao de um pedido só (o driver corta
  em milissegundos; comparar direto no SQL poderia, em tese, trocar o nome por uma versão gravada no mesmo milissegundo).

## O que ficou pendente
- O próximo ganho do painel: a função do Clube na mesa chamada só para quem tem Clube, ou em lote no banco.
- G3 (conexões presas) é de outro PR.

## O que deu errado ou surpreendeu
- O vitest esconde o `console.log` do teste: a medida vai para um arquivo (`ERP_MEDIR_PAINEL_ARQUIVO`).
- Exportar um ajudante de um arquivo de teste faria o outro registrar os testes dele: o contador de consultas foi para
  `apoio.ts`.
- A máquina ficou sem memória duas vezes por processos de outras sessões; nenhum teste daqui caiu por isso.
- 4 sabotagens no lote, todas vermelhas: desconto mais antigo em vez do último (R$ 45,50 virou R$ 40,95 num pedido com desconto
  tirado), "quitada" mais antiga em vez da última (conta reaberta aparecia paga), nome da pessoa sem o horário, regras da
  divisão fora de ordem.

## 👉 Ficou para o responsável
Nada desta vez: o PR passa pelo revisor antes de juntar.

## Skills usadas / skill que valeria criar
`checklist-pr`, `teste-idempotencia-estoque` (só como guia; não há baixa de estoque aqui). Valeria a skill
"prova-de-igualdade-em-lote" (montar a referência um a um, comparar com `toStrictEqual`, sabotar o lote) se outro N+1 (como o
tablet da cozinha) for corrigido do mesmo jeito.
