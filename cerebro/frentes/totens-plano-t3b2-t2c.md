# Plano técnico: T3b parte 2 (desconto e pontos no totem) e T2c (sobremesa depois)

Feito em 25/12/2026 por um agente de planejamento (só leitura), sobre `origin/main` 447955d e a branch
`feat/totem-t2a-motor` 3335292 (ainda em revisão). **[T2a]** = conferir como o T2a saiu da revisão antes de começar.
Migrações previstas: 0127 (T3b-2a), 0128 (T3b-2b), 0129 (T2c). Conferir a próxima livre na hora.

## Fatos que mudam o trabalho
- O `erp_totem` não lê conta, Clube, funcionário nem convênio; `descontoDaConta` (`cliente-conta.ts:608`) lê tudo e chama
  `conveniosAprovados` antes de olhar `opcoes.convenio` (quebraria no papel do totem).
- A 0120 recusa conta/desconto no pedido do totem (`loja_pedido_do_totem`, `totem_pedido_confere`: soma dos itens = subtotal).
- Os gatilhos de desconto e pontos de `loja_pedido` não dependem do canal (0080, 0094, 0095, 0098, 0107, 0117); presente e
  troca exigem `receber='retirada'` (o totem já é). `descontoDaContaNosItens` (PR 428) trata o totem pelo ramo online.
- `totem_conta_conexao.confirmada_em` é o "Sou eu" (0124). Travas da 0124: celular = conta → totem; totem = só totem.
- Sobremesa: `pedido_rodada_uma_aberta` (uma não enviada por pedido); `calcularConta` soma só enviadas; reserva ≤ 1 h
  por linha (0035); sem devolução parcial (0058 H4); `ProvedorPix.devolver` já aceita valor.

## A) T3b-2: desconto e pontos (dividir em 2a conta+pontos, 2b confirmação no celular+desconto, 2c carrinho+repetir+troca)
1. **Uma regra, duas leituras:** separar `descontoDaConta` em `escolherDescontoDaConta` (pura) + `entradasDaConta(db)`;
   para o totem, `entradasDaContaNoTotem` via **uma** função SECURITY DEFINER `totem_conta_entradas(token)` que só responde
   para conexão aberta e confirmada. Teste "as duas leituras dão o mesmo".
2. **Vale o maior** entre funcionário, Clube e presente; convênio nunca (domínio e banco). Prêmio por pontos **soma** com o
   Clube (H178); presente **não soma** (H125/H201).
3. **Congelado no `loja_pedido`** (imutável); colunas novas `totem_conexao_id`, `totem_autorizacao_id`. Itens sempre no
   preço inteiro da loja.
4. **Banco aceita o desconto:** refazer `loja_pedido_do_totem` (NOT VALID + VALIDATE), `totem_pedido_confere` com
   `subtotal + resgate`, gatilho `loja_pedido_conta_do_totem` que exige conexão confirmada e, havendo desconto/troca, a
   autorização do celular (uso único em `totem_conta_autorizacao_uso`). Fecha também o servidor do totem adulterado.
5. **Confirmação no celular** (regra do PR 442): o totem pede (`totem_conta_pedir_confirmacao`), a página `/totem` da loja
   recalcula com `descontoDaConta` e o cliente toca "Usar" (`totem_conta_autorizar`); vale 1 vez e 10 min. Ganhar pontos
   não precisa de confirmação.
6. **Pontos:** calculados no "Pagar", ganhos no Pago com a cozinha (0094), estornados no cancelamento.
7. **Carrinho único (H12):** `totem_carrinho_versao` só de inserção, com versão; 1ª versão: o celular mostra o mesmo Pix.
8. **Repetir o último pedido:** só depois do "Sou eu"; sem prêmio, observação nem valores; passa pela revisão do totem.
9. Nota por item: só o texto "(totem)".
- **Ordem das travas no "Pagar":** chave do pedido → `totem_pedido:<totem>` → trava da conta (0124) → totem FOR SHARE →
  reler conexão/autorização → `clube_regras` → pedido → estoque (ordem de id) → `loja_pedido`. **Não desconectar dentro da
  confirmação do Pix** (cruzaria estoque × conta = 40P01).
- **Conferir no papel real** se os gatilhos que gravam no Clube são SECURITY DEFINER (mesma classe do bug B1 do T2a).
- Testes: maior desconto, convênio forjado, prêmio+Clube, presente×Clube, pontos só no Pago, QR roubado, link de golpe,
  autorização de outra conexão/vencida/valor mudado, desconto duas vezes, conexão que acaba no meio, concorrência sem 40P01,
  servidor adulterado. Sabotagens: sem conferir a autorização, `confirmada_em` nulo, presente somando, esquecer o resgate.

## B) T2c: sobremesa depois (dividir em T2c-1 banco e motor, com revisor; T2c-2 telas)
1. `pedido_rodada.estado` ganha `'guardada'`; índices refeitos; só em pedido do totem com conta confirmada e "Comer aqui",
   só categorias marcadas (`categoria.pode_ficar_para_depois`), só passa para `enviada`. Revisar os ~27 lugares com
   `estado <> 'enviada'`.
2. `calcularConta` soma `enviada` e `guardada`; `tudoEntregue` falso com rodada guardada.
3. Reserva: no "Pagar" igual à principal (tetos somados); na confirmação, `estoque_reserva_renovar` copia as linhas e vale
   55 min (dentro da 0035). Uma renovação só.
4. "Pode preparar" vale uma vez (`pedido_rodada_guardada_fim`, chave primária), envia na hora; RC-01 não muda.
5. Prazo de 45 min (`pago_em + 45`), worker de minuto em minuto; atendente pode "Enviar agora".
6. "Chamar atendente" pede a mesa na 1ª vez (`totem_pedido_mesa`); alerta com só o primeiro nome e a senha (T2b).
7. Se a sobremesa acabar: alerta urgente e a rodada fica guardada; decisão do responsável (abaixo).
8. Cancelamento: devolve tudo, solta a reserva, estorna os pontos. 9. Nota com a sobremesa no pagamento (H23, contador).
- **Ordem das travas:** `loja_pagamento` FOR UPDATE → pedido → rodada → reserva → estoque → outbox (toque, prazo e atendente
  pegam o pagamento primeiro, como `cancelarPedidoOnlinePago`).
- Testes: uma baixa por rodada em toque duplo/prazo/atendente/cancelamento; conta = valor pago; reserva renovada; prazo com
  relógio simulado; falta no envio; cancelamento; regras de quem pode; chamar atendente.

## Perguntas para o responsável (com recomendação) — perguntadas em 25/12
- T3b-2: (1) conferência por número de 2 dígitos contra golpe, para funcionário e troca de pontos: **sim**; (2) funcionário
  em serviço com a própria conta: desconto de funcionário vale, Clube e pontos não; (3) teto de pontos no totem: sem teto,
  alerta aos sócios acima de 3 pedidos/dia; (4) "repetir": último pedido pago em qualquer ponto, sem observação;
  (5) pagar no celular com cartão online: depois; (6) carrinho ligado à conta: lista do jurídico.
- T2c: (1) sobremesa acabou: supervisor pode "enviar mesmo assim" + devolução parcial feita à mão e registrada, até o Pix
  real; (2) desistir da sobremesa pelo app: não na 1ª versão; (3) pontos na devolução parcial: estorno proporcional,
  arredondado a favor da casa; (4) sobremesa depois no "Levar": não; (5) H23: contador.

## Dependências
T3b-2 depende do T2a. T2c depende do T2a, do T3b-2a e do T2b. As rotas `/api/totem/conta/*` ainda precisam ser ligadas no
servidor do totem (T3a ou 1º commit do T3b-2).
