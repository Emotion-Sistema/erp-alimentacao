# Teste de carga do Portão 3

Mede como o sistema aguenta o movimento de pico e, principalmente, **se continua certo sob carga**: estoque baixado uma vez
só por pedido (RC-01), um ticket por rodada, um Pago por pagamento, nada negativo, nenhum deadlock, nenhum erro 500.

**Só na máquina local.** Nunca contra a homologação ou a produção (os endereços e o banco são conferidos e recusados se não
forem locais). Só dados inventados.

## Como rodar (um comando)

```bash
service postgresql start                       # na sessão na nuvem, se estiver parado
export ERP_SENHA_LOJA=... ERP_SENHA_SITE=... ERP_SENHA_SITE_ORCAMENTO=... ERP_SENHA_TOTEM=...
bash scripts/carga/rodar.sh
```

As quatro senhas são as **locais** dos papéis restritos do banco (o papel é do servidor PostgreSQL inteiro): use as mesmas
das outras obras da máquina, senão o papel troca de senha e derruba as outras. O teste nunca lê `.env.site`.

O `rodar.sh`:

1. apaga e recria o banco **próprio** `erp_carga_teste` (só aceita nomes `erp_carga..._teste`; nunca `erp` nem `erp_teste`)
   e cria os dados fictícios (`preparar.ts`): 7 produtos com ficha técnica, estoque de sobra, um insumo escasso zerado
   (o "molho especial"), um conjunto de 5 tablets por nível (Geral, Hambúrgueres, Pratos e grelhados, Elevador, Cafeteria),
   atendentes, caixas com o caixa aberto, a loja online com Pix simulado, o QR de cada mesa, contas do Clube e os totens e
   as TVs de retirada pareados;
2. faz o build de produção da gestão, da loja, do site e do totem (`CARGA_SEM_BUILD=1` pula, se já fez);
3. sobe gestão **:3580**, loja **:3581**, site **:3582**, totem **:3583** (`next start`) e o worker, longe das portas do `pnpm dev`;
4. roda os cenários (`carga.ts`) em cada nível e confere a consistência no banco depois de cada um;
5. gera o relatório (`relatorio.ts`) e derruba só o que subiu (pelos PIDs).

Saídas em `$CARGA_SAIDA` (padrão `/tmp/erp-carga`, fora do repositório): `estado.json`, `resultados.json`,
`relatorio.md`, os logs de cada app, `postgres.log` (só as linhas do banco de carga) e `erros-dos-apps.log`.
O relatório da rodada que vale vai para `docs/portao3/carga-<data>.md`
(`pnpm exec tsx scripts/carga/relatorio.ts docs/portao3/carga-AAAA-MM-DD.md`).

## Ajustes

| Variável | Padrão | Para quê |
|---|---|---|
| `CARGA_NIVEIS` | `1,2,5` | Múltiplos da hipótese |
| `CARGA_CENARIOS` | `a,b,c,d,e,f` | Quais cenários |
| `CARGA_SEGUNDOS` | `90` | Duração da chegada de cada cenário |
| `CARGA_ESCOAR` | `75` | Espera para a cozinha, a entrega e o caixa terminarem |
| `CARGA_SAIDA` | `/tmp/erp-carga` | Pasta das saídas |
| `CARGA_SEM_BUILD` | vazio | `1` pula o build |
| `CARGA_TOTEM_JUNTO` | vazio | `1` roda o totem (e) junto com cada um dos outros cenários |

As **hipóteses de volume** ficam em `config.ts` (`HIPOTESES`), com o porquê de cada uma. Quando o responsável trouxer os
números reais (pico do almoço, pedidos por minuto, delivery da noite), troque lá e rode de novo.

## Cenários

- **(a) Almoço no salão:** atendentes abrem comandas (mesa ou balcão), lançam e enviam rodadas (às vezes repetindo o
  toque), os tablets da cozinha consultam a cada 2 s e marcam preparo e pronto, o elevador envia, o atendente marca
  Entregue, pede a conta e o caixa marca Pago (às vezes repetindo com a mesma chave).
- **(b) Loja online:** cardápio, revisar, Pagar com Pix simulado (às vezes clique duplo), e três caminhos do pagamento:
  o botão do simulador; o aviso assinado do "banco" na rota pública da gestão (às vezes repetido 3 vezes, como provedor
  faz); e o aviso perdido, que só a conferência do worker (30 s) acha. O link de acompanhamento é lido a cada 5 s.
- **(c) QR da mesa:** vários celulares na mesma mesa lendo a mesa a cada 2 s (como a página: o estado, `?cardapio=0`, e o
  cardápio inteiro ao abrir e a cada 30 s), marcando itens, pedindo para confirmar;
  30% ligam o Clube (conta fictícia). O atendente envia, entrega e o caixa fecha (com o desconto do Clube na conta).
- **(d) Site:** visitantes nas páginas principais, o formulário de orçamento (8 envios seguidos do mesmo endereço: o
  limite de 5 por minuto tem de barrar) e uma rajada de 330 páginas de um endereço só (o limite de 300 por minuto tem de
  dar 429).
- **(e) Totem:** o fluxo real do totem (decisão 0066) e da TV de retirada (decisão 0077), no app do totem na :3583, pelo
  papel `erp_totem`. 2 totens e 1 TV por nível, pareados no preparo (o gerente gera o código, o aparelho troca pelo token) e
  um totem novo pareado pela rota `POST /api/totem/parear` no começo de cada nível. Uma pessoa de cada vez em cada totem:
  cardápio, "Combina com" de cada item, revisar, Pagar com Pix simulado (às vezes toque duplo, com a mesma chave), a tela do
  Pix perguntando a cada 2 s, o "banco" paga (aviso na rota pública da gestão, às vezes 3 vezes, ou perdido, que só a
  conferência do worker acha), a senha do dia e o QR do Acompanhe; 5% desistem e cancelam. Cada totem bate a cada 30 s e
  relê o cardápio a cada 2 min parado; a TV lê a fila a cada 5 s e o relatório conta as senhas que apareceram prontas. Todos
  saem pelo mesmo IP da loja. A cozinha da equipe faz os pedidos.
  Com `CARGA_TOTEM_JUNTO=1`, o (e) roda ao mesmo tempo que cada um dos outros cenários (sem equipe própria), para ver se
  atrapalha: por exemplo `CARGA_CENARIOS=a,b,c,d,f CARGA_NIVEIS=5 CARGA_TOTEM_JUNTO=1`.
- **(f) Disputa:** o insumo escasso recebe N unidades (metade em uso, metade guardada) e 3N pedidos do produto dele saem
  ao mesmo tempo pelo atendente, pelo celular da mesa e pela loja online. No máximo N vão para a cozinha; o resto recebe
  409 (nunca 500) e nada fica negativo. As comandas da disputa são fechadas no fim. O "Enviar" recusado com "Toque em
  Enviar de novo" (motivo `estoque_ocupado`, a espera máxima da trava do estoque, plano G3 PR 3; ou `fila_do_envio`, PR 2)
  é tocado de novo, até 5 vezes com 300 ms entre os toques, como a pessoa faria; o relatório conta os toques de novo. O
  "Pagar" da loja online recusado com "Toque em Pagar de novo" (espera máxima do estoque no Pagar, PR 5; ou fila do envio
  cheia) também é tocado de novo, com o mesmo carrinho (a rota mostra só a frase, sem motivo).

## O que é medido

- p50, p95 e p99 de cada rota, taxa de erro (resposta que não era a esperada), 429 onde o limite deve barrar;
- conexões ao banco por papel (`erp` = gestão + worker + o próprio teste; `erp_loja`; `erp_site`...), a cada 1 s;
- o worker: da criação do ticket até a entrega às telas (outbox) e do Pix pago até confirmado;
- a **consistência** (`conferir.ts`): `conferirEstoque` limpo; baixa de cada insumo = soma das fichas dos itens enviados;
  uma baixa por rodada; um ticket por tipo em cada rodada; outbox toda entregue; um Pago por pagamento; nenhum Pix a
  devolver; pontos do Clube uma vez; pedido fechado só com Pago e Entregue; nada negativo; deadlocks (pelo
  `pg_stat_database` do banco de carga e pelo registro do PostgreSQL); a senha do dia (uma por pedido pago do totem,
  nenhuma repetida, o contador do dia sem buraco). Um cenário sem nenhuma requisição aparece como **não medido**, nunca
  com ✅.

## Limites de requisições e os IPs fictícios

A gestão e a loja só usam o IP do cabeçalho `X-Forwarded-For` com `CONFIAR_PROXY=1` (atrás do Caddy, na homologação e
na produção). O teste liga essa variável e dá a cada aparelho um IP fictício das faixas de documentação (RFC 5737) e de
testes (RFC 2544). Assim o limite por IP vale por aparelho, como na loja de verdade, e a vazão não é cortada por um IP
só. O site conta pelo `X-Forwarded-For` sempre (o Caddy o sobrescreve). Os limites que o teste exercita de propósito são
os do site (geral e do orçamento); os das rotas da loja e da mesa aparecem no relatório se algum aparelho comum os bater.

## Cuidados

- A máquina da sessão na nuvem é dividida com outras obras: tempos absolutos saem pessimistas. Compare os níveis entre si
  e dê prioridade à consistência.
- As conexões por processo do Next são a fila geral (`ERP_BANCO_CONEXOES`, padrão 10) e a do envio (`ERP_BANCO_CONEXOES_ENVIO`,
  padrão 4); o teste usa os padrões e mede, não muda.
- Correção de gargalo encontrado aqui vai em PR próprio, um por correção.
