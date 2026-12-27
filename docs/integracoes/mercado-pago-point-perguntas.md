# Mercado Pago Point: o que a nossa porta de cartão presencial precisa e o que a documentação oficial diz

Levantamento de 26/12/2026, para a decisão 0066 (totens), hipóteses H80 a H87. Nada aqui foi testado: é leitura da
documentação. Pela H80, o adaptador do Mercado Pago só será construído com as respostas **por escrito** (com o link) e
com o aparelho **testado na loja** (RC-04). Este documento não escolhe a adquirente.

A nossa porta é `ProvedorCartaoPresencial` (`packages/dominio/src/cartao-presencial-provedor.ts`) e o contrato de testes
que todo adaptador precisa passar é `packages/dominio/testes/contrato-cartao-presencial.ts`. As perguntas ★ ao Mercado
Pago vêm do relatório `cerebro/frentes/totens-pesquisa/compra-do-totem/relatorio.html` (16 e 17) e da lista
`cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md`.

Assuntos comerciais (taxas, comodato, preço) ficam fora deste documento.

## Como ler

- **CONFIRMADO na doc**: a página oficial diz isso com todas as letras (link e trecho abaixo).
- **NÃO ENCONTRADO**: procurei nas páginas listadas e não achei. Não quer dizer que não existe; quer dizer que não podemos
  contar com isso.
- **Precisa de resposta por escrito do Mercado Pago**: a doc não responde, é ambígua ou se contradiz. Vai para a mensagem
  do fim.

Todos os links são da documentação oficial em `mercadopago.com.br/developers/pt`. Algumas páginas mostram uma parte só
depois de clicar (as abas "Com SDKs" e "Sem SDKs"); para essas usei a versão "Exibir como Markdown" da própria página
(o mesmo endereço terminado em `.md`), que vem em inglês: nesses casos o trecho está em inglês, com a tradução ao lado.
Uma página é da documentação do México (`mercadopago.com.mx`), dito no item.

## Resumo

| # | O que a porta precisa | Situação |
|---|---|---|
| 1 | Criar a cobrança num terminal pela internet (`iniciarCobranca`) | CONFIRMADO |
| 2 | Cancelar (`cancelarCobranca`) | CONFIRMADO, com limite: com o cliente já na maquininha, só Point Smart 1 e 2. Point Pro 3: precisa de resposta |
| 3 | Consultar a situação (`consultarCobranca`) | CONFIRMADO pelo número da ordem deles. Pela nossa referência: NÃO ENCONTRADO |
| 4 | Aviso autenticado e como conferir a assinatura (`conferirAviso`) | CONFIRMADO. Achado: a assinatura não cobre o corpo do aviso |
| 5 | Idempotência (mesma referência nunca cobra duas vezes) | CONFIRMADO por 24 horas. Depois disso: precisa de resposta |
| 6 | Prazo da cobrança | CONFIRMADO (30 segundos a 3 horas; 15 minutos se não mandar) |
| 7 | Modo do terminal e uso ao lado de totem sem atendente no Brasil | Brasil: só PDV, "com atendente". Uso em totem sem atendente: NÃO ENCONTRADO, precisa de resposta |
| 8 | Vale-refeição e alimentação na Point | CONFIRMADO que a API tem o tipo "vale". Bandeiras pela API: NÃO ENCONTRADO |
| 9 | Credencial de teste e terminal de teste | CONFIRMADO (terminal virtual e simulação de situações). Há uma contradição na doc: precisa de resposta |
| 10 | Estorno (devolução do valor inteiro, `devolver`) | CONFIRMADO (só valor inteiro, até 90 dias). Vale: NÃO ENCONTRADO |
| 11 | Situação "exige confirmação no terminal" | Achado novo, sem lugar nas nossas cinco situações: precisa de resposta |
| 12 | Queda de internet no meio e aprovação sem internet | NÃO ENCONTRADO |

## Páginas lidas (26/12/2026)

- Visão geral: https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview
- Criar aplicação (credenciais): https://www.mercadopago.com.br/developers/pt/docs/mp-point/create-application
- Configurar terminal: https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal
- Integrar o processamento de pagamentos: https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing
- Configurar notificações de orders: https://www.mercadopago.com.br/developers/pt/docs/mp-point/notifications
- Webhooks (geral): https://www.mercadopago.com.br/developers/pt/docs/your-integrations/notifications/webhooks
- Testar a integração: https://www.mercadopago.com.br/developers/pt/docs/mp-point/integration-test
- Contas de teste: https://www.mercadopago.com.br/developers/pt/docs/mp-point/resources/test-accounts
- Situações de uma order e de uma transação: https://www.mercadopago.com.br/developers/pt/docs/mp-point/resources/status-order-transaction
- Solução de problemas: https://www.mercadopago.com.br/developers/pt/docs/mp-point/resources/troubleshooting
- Subir em produção: https://www.mercadopago.com.br/developers/pt/docs/mp-point/go-to-production
- Referência, criar order: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/create-order/post
- Referência, obter order: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/get-order/get
- Referência, cancelar order: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/cancel-order/post
- Referência, reembolsar order: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/refund-order/post
- Referência, simular situação da order: https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/orders/simulate-order/post
- Configurar terminal, documentação do México: https://www.mercadopago.com.mx/developers/pt/docs/mp-point/configure-terminal
- Página comercial da Point Pro 3: https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3
- Blog do Mercado Pago sobre vale na Point: https://www.mercadopago.com.br/blog/como-aceitar-vale-alimentacao-point
  (o blog recusou a leitura automática nesta sessão; usei a cópia salva na pesquisa de 26/12/2026, endereço conferido)

---

## 1. Criar a cobrança num terminal pela internet

**O que a porta precisa.** `iniciarCobranca({ terminal, referencia, valorCentavos, validadeSegundos, descricao })`: o
nosso servidor manda o valor a um terminal escolhido, com a nossa referência; o resultado volta pelo servidor deles,
nunca pela maquininha ao totem (H85).

**O que a doc diz.**
- Endereço: `POST https://api.mercadopago.com/v1/orders`. "Para pagamentos com Mercado Pago Point, o único valor possível
  é `point`" (campo `type`). Fonte: referência "criar order".
- "No modo PDV, o vendedor cria uma order, que é enviada automaticamente ao terminal Point indicado para que o comprador
  realize o pagamento." Fonte: "Integrar o processamento de pagamentos".
- O terminal vai em `config.point.terminal_id`, no formato "tipo de terminal + "__" + número de série do terminal" (ex.:
  `NEWLAND_N950__N950NCB123456789`); a lista de terminais da conta sai em `GET /terminals/v1/list`. Fontes: referência
  "criar order" e "Configurar terminal".
- O valor vai como texto: `"amount": "24.00"`, e "Pode conter duas casas decimais ou nenhuma". Fonte: referência "criar
  order".
- A nossa referência vai em `external_reference`: "Deve ser um valor único para cada order e não pode conter dados PII. O
  limite máximo permitido é de 64 caracteres e os permitidos são: letras maiúsculas e minúsculas, números e os símbolos
  de hífen (-) e sublinhado (_)." Fonte: "Integrar o processamento de pagamentos".
- Um terminal só aceita uma ordem esperando: erro 409 `already_queued_order_for_terminal`, "O terminal já tem uma order em
  espera. É necessário finalizar ou cancelar para enviar novas orders." Fonte: referência "criar order".
- "Lembre-se de que o terminal deve estar configurado no modo PDV." Fonte: "Integrar o processamento de pagamentos".

**Situação: CONFIRMADO na doc.** Encaixa na porta: a nossa referência (`[A-Za-z0-9]{1,35}`) cabe no `external_reference`;
o nosso identificador de terminal (`[A-Za-z0-9_-]{1,64}`) aceita o formato deles; o valor em centavos vira o texto
"34.50" sem passar por número com vírgula flutuante (regra do projeto). A H83 ("antes de mandar outra cobrança ao mesmo
terminal, o sistema cancela a que está esperando") bate com o erro `already_queued_order_for_terminal`.

**Precisa de resposta por escrito:** se o Mercado Pago **recusa** um `external_reference` repetido ou só recomenda que seja
único (NÃO ENCONTRADO).

## 2. Cancelar

**O que a porta precisa.** `cancelarCobranca(referencia)`: o cliente desistiu no totem; cancela no terminal. Se o cliente
aprovou antes, nada é cancelado e volta "aprovado" (H83).

**O que a doc diz.** Fonte: "Integrar o processamento de pagamentos", seção "Cancelar uma order", e referência "cancelar
order".
- Endereço: `POST /v1/orders/{order_id}/cancel`, com `X-Idempotency-Key` obrigatório.
- Ordem ainda em `created` (não chegou ao aparelho): "o cancelamento é síncrono e a API retorna HTTP 200, com a order em
  status=canceled e o pagamento em status_detail=canceled_by_api".
- Ordem já no aparelho (`at_terminal`): precisa do cabeçalho `x-allow-cancelable-status: at_terminal`, e "o recurso está
  disponível em terminals Point Smart 1 e Point Smart 2 que estejam com a versão de software atualizada para a última
  disponível". Sem isso: 409 `cannot_cancel_order`.
- Nesse caso a resposta é assíncrona: "A resposta HTTP 202 confirma apenas que a solicitação foi aceita. Considere a order
  cancelada somente após receber a confirmação por meio das notificações Webhooks."
- "Se o pagamento já estiver em processamento, o terminal poderá priorizá-lo e não concluir o cancelamento".
- O cliente também pode cancelar no próprio aparelho (`canceled_on_terminal`).

**Situação: CONFIRMADO na doc**, com um limite importante: a Point Pro 3 (o aparelho que o relatório de compra indica)
**não está** na lista de aparelhos que cancelam pela internet uma ordem que já está na tela da maquininha. A regra "vale o
que a adquirente registrar primeiro" (H83) bate com o texto "o terminal poderá priorizá-lo".

**Precisa de resposta por escrito:** a Point Pro 3 cancela pela API uma ordem em `at_terminal`? Se não, como o totem
desfaz uma cobrança que o cliente abandonou na maquininha (só esperando o prazo vencer?).

## 3. Consultar a situação

**O que a porta precisa.** `consultarCobranca(referencia)`: o nosso servidor pergunta ao deles quando o aviso se perde
(H85, perguntas 6 e 12).

**O que a doc diz.**
- Endereço: `GET /v1/orders/{order_id}`. "Esta solicitação está disponível apenas para orders criadas há menos de 3
  meses." Fonte: "Integrar o processamento de pagamentos" e referência "obter order".
- As situações da ordem: `created`, `at_terminal`, `processed`, `action_required`, `failed`, `canceled`, `expired`,
  `refunded`, cada uma com `status_detail` (ex.: `accredited`, `rejected_by_issuer`, `canceled_by_api`). Fonte: "Situações
  de uma order e de uma transação".

**Situação: CONFIRMADO na doc**, mas só pelo **número da ordem deles** (`order_id`, que começa com `ORD`). Consulta pela
nossa referência (`external_reference`): **NÃO ENCONTRADO**. Consequência para o adaptador: guardar o `order_id` assim que a
ordem é criada; se a resposta da criação se perder, repetir a criação com a mesma chave de idempotência devolve a mesma
ordem (item 5) e com ela o `order_id`.

Tradução das situações para as cinco da porta (H82), a conferir no teste: `created` e `at_terminal` = aguardando;
`processed` = aprovado; `failed` = recusado; `canceled` = cancelado; `expired` = expirado; `refunded` = aprovado com
devolução. `action_required` não tem lugar: ver item 11.

**Precisa de resposta por escrito:** existe consulta ou busca por `external_reference` para a Point?

## 4. Aviso (webhook) autenticado e como conferir a assinatura

**O que a porta precisa.** `conferirAviso(aviso)`: aviso servidor a servidor, com prova de que veio deles; aviso falso,
mexido ou velho demais é recusado (H82, H85; pergunta 5, eliminatória).

**O que a doc diz.** Fontes: "Configurar notificações de orders" (Point) e "Webhooks" (geral).
- Configuração no painel "Suas integrações": "Selecione o evento Order (Mercado Pago) para receber notificações, que serão
  enviadas em formato JSON através de um HTTPS POST". "Uma chave secreta exclusiva será gerada para a aplicação".
- Avisos que chegam: processada (`order.processed`), cancelada (`order.canceled`), reembolsada (`order.refunded`), exige
  confirmação no terminal (`order.action_required`), falhou (`order.failed`), expirada (`order.expired`).
- A assinatura vem no cabeçalho `x-signature`, como `ts=1742505638683,v1=ced36ab6...`, junto com o cabeçalho
  `x-request-id`.
- Como conferir (aba "Sem SDKs", versão Markdown da página, em inglês):
  - montar o texto `id:[data.id_url];request-id:[x-request-id_header];ts:[ts_header];`, em que `data.id` vem dos
    **parâmetros da URL** do aviso;
  - "If `data.id` is returned with uppercase alphanumeric characters, convert it to lowercase" (se vier com letras
    maiúsculas, passar para minúsculas);
  - "compute an HMAC with the `SHA256 hash` function in hexadecimal base, using the secret key as the key" (calcular um
    HMAC SHA-256, em hexadecimal, com a chave secreta);
  - "compare the generated key with the key extracted from the header" (comparar com o `v1`);
  - tolerância de horário: "you can use the timestamp extracted from the header [...] to establish a delay tolerance"
    (podemos usar o `ts` para recusar aviso atrasado; o limite é escolha nossa).
- Resposta: "HTTP STATUS 200 (OK) ou 201 (CREATED)"; "O tempo de espera para essa confirmação será de 22 segundos. Se essa
  confirmação não for enviada, [...] realizará uma nova tentativa de envio a cada 15 minutos".

**Situação: CONFIRMADO na doc.**

**Achado que muda o adaptador:** a assinatura cobre só o número da ordem (`data.id`, da URL), o `x-request-id` e o
horário. **O corpo do aviso não entra na assinatura.** Então o corpo não prova nada: depois de conferir a assinatura, o
adaptador precisa perguntar a situação ao Mercado Pago (`GET /v1/orders/{data.id}`) e usar só essa resposta. Duas coisas a
decidir antes do adaptador (não agora):
- o tipo `AvisoRecebido` (`pix-provedor.ts`) guarda só corpo e cabeçalhos, e diz "a assinatura é sobre ele [o corpo]".
  Para o Mercado Pago a rota do aviso precisará entregar também o `data.id` da URL;
- o teste do contrato "corpo mexido é recusado" supõe assinatura sobre o corpo. Com o Mercado Pago, um corpo mexido com
  assinatura válida não muda nada (a verdade vem da consulta), mas o aviso não seria "recusado". O contrato terá de ser
  ajustado para "corpo mexido não muda a situação", com novo registro de decisão.

**Precisa de resposta por escrito:** a unidade do `ts` (o exemplo da Point tem 13 dígitos, milissegundos; o exemplo da
página geral tem 10 dígitos, segundos) e se o corpo do aviso pode ser usado ou se a consulta é obrigatória.

## 5. Idempotência

**O que a porta precisa.** A mesma referência de novo (queda de rede, toque duplo, dois pedidos ao mesmo tempo) devolve a
MESMA cobrança e nunca cobra duas vezes; a mesma referência com outro valor ou outro terminal é recusada (H81).

**O que a doc diz.** Fonte: referência "criar order".
- `X-Idempotency-Key` é obrigatório. "Caso utilize um valor já atribuído a outra requisição, você receberá em resposta
  informações correspondentes a esse recurso criado, e não a esta nova requisição."
- 409 `idempotency_key_already_used`: o valor "já foi utilizado em uma solicitação diferente em um período menor que 24
  horas".
- 423 `resource_locked`: "Idempotency Key Locked. Please retry after some time." (duas chamadas ao mesmo tempo).
- 400 `invalid_idempotency_key_length`: mais de 128 caracteres.
- Cancelar e reembolsar também exigem `X-Idempotency-Key` (referências "cancelar order" e "reembolsar order").

**Situação: CONFIRMADO na doc**, por 24 horas. Encaixa: a nossa referência pode ser a chave de idempotência; a mesma chave
com outro valor ou terminal dá 409 (a porta já espera erro); duas chamadas ao mesmo tempo dão 423 e o adaptador repete
depois de um instante.

**Precisa de resposta por escrito:** depois de 24 horas, a mesma chave cria uma ordem nova? (Para o totem não pesa, porque
a cobrança vence em minutos, mas o adaptador precisa saber.)

## 6. Prazo da cobrança

**O que a porta precisa.** `validadeSegundos` (hoje de 1 a 3600) e a situação "expirado" quando o prazo vence (H82).

**O que a doc diz.** Fonte: "Integrar o processamento de pagamentos" e referência "criar order".
- `expiration_time`, no formato de duração (ex.: `PT30S`, `PT10M`): "O valor mínimo permitido é de 30 segundos (PT30S) e o
  máximo é de 3 horas (PT3H)."
- "Se você não preencher o parâmetro expiration_time, a order expirará 15 minutos após sua criação."
- Ao vencer, "caso não seja processada dentro do prazo especificado, expirará automaticamente e não poderá ser utilizada,
  sendo necessário gerar uma nova order".

**Situação: CONFIRMADO na doc.** O adaptador recusa prazo abaixo de 30 segundos; no contrato de testes,
`validadeCurtaSegundos` será 30 para o Mercado Pago.

**Precisa de resposta por escrito:** o prazo continua valendo depois que o cliente já encostou o cartão (ordem em
`at_terminal`)? (NÃO ENCONTRADO.)

## 7. Modo do terminal: PDV ou autoatendimento, e uso ao lado de totem sem atendente no Brasil

**O que a porta precisa.** O cliente sozinho no totem, sem mexer no menu da maquininha (pergunta ★ 17 do relatório;
perguntas 1 e 8 da lista).

**O que a doc diz.**
- Brasil, "Configurar terminal": "O modo Ponto de Venda (PDV) permite operar com atendimento presencial realizado por um
  atendente." Os modos da consulta são PDV ("modo Ponto de Venda para atendimento tradicional por meio de uma integração
  via API"), STANDALONE e UNDEFINED. Para mudar o modo (`PATCH /terminals/v1/setup`) o único valor listado é `PDV`.
- Brasil, "Visão geral": os quatro aparelhos (Point Smart 1, Point Smart 2, Point Pro 2, Point Pro 3) têm "Modo de
  operação PDV (Ponto de Venda)".
- México (outra página oficial): "Você também pode usar o modo Autoatendimento (SELF_SERVICE) em quiosques, totens e
  outros pontos de venda sem atendente". "Uma vez ativado, o terminal fica bloqueado para operações manuais: não é possível
  acessar o menu Mais opções nem alterar configurações como a rede Wi-Fi no terminal."
- A página do Brasil não fala de autoatendimento, quiosque nem totem.

**Situação:**
- No Brasil só existe o modo PDV: **CONFIRMADO na doc**.
- O modo SELF_SERVICE no Brasil: **NÃO ENCONTRADO** (só na doc do México).
- Se é permitido usar a Point em PDV ao lado de um totem **sem atendente** no Brasil: **NÃO ENCONTRADO**. O texto
  brasileiro descreve o PDV como "atendimento presencial realizado por um atendente". **Precisa de resposta por escrito**
  (eliminatória, pergunta 1 da lista).

## 8. Vale-refeição e vale-alimentação na Point

**O que a porta precisa.** Vale pelo mesmo comando do sistema (pergunta ★ 16 do relatório; pergunta 4 da lista).

**O que a doc diz.**
- "Visão geral": a integração "permite processar pagamentos presenciais com cartões, incluindo alimentação e refeição"; a
  tabela dos quatro aparelhos lista "Pagamentos com cartões de alimentação e refeição".
- "Integrar o processamento de pagamentos": `config.payment_method.default_type` aceita `debit_card`, `credit_card`,
  "`voucher_card` (aceita apenas pagamentos com vale-refeição ou vale-alimentação)" e `qr`. Sem o campo, o aparelho aceita
  todos.
- Página comercial da Point Pro 3: "Vouchers: Alelo, VR, Ticket e Pluxee." (é página de venda, não documentação técnica).
- Blog do Mercado Pago: o vale depende de "cadastro na bandeira" antes da "ativação no app"; a Point Smart 2 "aceita vales
  das bandeiras Alelo e VR".

**Situação:**
- A API tem o tipo "vale" e os quatro aparelhos integráveis aceitam vale: **CONFIRMADO na doc**.
- Quais bandeiras passam **pela API, em modo PDV**, em cada aparelho (Alelo, VR, Ticket, Pluxee, Ben, Caju, Flash):
  **NÃO ENCONTRADO** na documentação técnica. **Precisa de resposta por escrito.**
- Como o aviso e a consulta mostram que foi vale (o exemplo de aviso traz `payment_method.type`, com `debit_card`; o valor
  para vale não aparece): **NÃO ENCONTRADO**.

## 9. Credencial de teste e terminal de teste

**O que a porta precisa.** Ambiente de teste com terminal, aprovação, recusa e avisos de teste, para o adaptador passar no
MESMO contrato do simulador (H87; pergunta 14).

**O que a doc diz.**
- "Criar aplicação": depois de criar a aplicação em "Suas integrações", aparecem as credenciais de teste (Public Key e
  Access Token), que "não permitem processar pagamentos reais".
- "Testar a integração": "Se você não tiver um dispositivo físico, utilize o dispositivo virtual padrão, identificado pelo
  serial SBX0000001. Para construir seu ID, combine um poi_type válido para o país com esse serial, por exemplo:
  NEWLAND_N950__SBX0000001." E: "Não é possível processar pagamentos reais em um terminal físico utilizando contas de
  teste".
- Simular as situações: `POST /v1/orders/{order_id}/events` com `processed`, `failed`, `refunded`, `canceled`, `expired` ou
  `action_required`; a mudança "pode levar até 10 segundos [...] ou até 40 segundos no caso de simular o status
  action_required" (referência "simular situação da order").
- "Antes de iniciar os testes, certifique-se de que as notificações Webhooks estejam configuradas." Para avisos com
  credencial de teste, a página de notificações manda entrar com o usuário da conta de teste e configurar os avisos "em
  modo produção para essa conta".
- "Contas de teste": até 15 contas; "Para validar sua integração, utilize as credenciais de teste da aplicação."

**Situação: CONFIRMADO na doc** que existem credencial de teste, terminal virtual e simulação das situações. A credencial
de teste a própria conta gera no painel "Suas integrações" (não precisa pedir).

**Precisa de resposta por escrito:**
- a referência da API traz o erro `invalid_credentials`: "Test credentials are not supported, use test users with
  production credentials to sandbox environment" (credencial de teste não aceita; usar usuário de teste com credencial de
  produção). Isso contradiz a página "Testar a integração". Qual vale para a Point no Brasil?
- a simulação "não gera eventos ou interações com o terminal Point": ela manda o aviso assinado (webhook) igual ao real?
- qual `poi_type` usar no terminal virtual para o Brasil e para a Point Pro 3;
- existe forma de testar o **cancelamento com a ordem já na maquininha** e a **recusa** sem aparelho físico?

## 10. Estorno (devolução do valor inteiro)

**O que a porta precisa.** `devolver({ idPagamento, valorCentavos, chave })` e `consultarDevolucao(chave)`: só valor
inteiro (H84), com chave de idempotência, e a devolução também chega por aviso e por consulta (perguntas 19 e 21).

**O que a doc diz.** Fonte: "Integrar o processamento de pagamentos" e referência "reembolsar order".
- Endereço: `POST /v1/orders/{order_id}/refund`, "sem enviar o body na requisição", com `X-Idempotency-Key` obrigatório.
- "o reembolso será sempre uma devolução total do valor da order. Uma order poderá ser reembolsada via API até 90 dias
  após o pagamento ter sido realizado."
- Erros 409: `order_already_refunded`, `cannot_refund_order`, `refund_period_exceeded`, `idempotency_key_already_used`.
- Aviso `order.refunded`; a consulta da ordem mostra `refunded` ("o valor da transação foi integralmente devolvido ao
  pagador").

**Situação: CONFIRMADO na doc** (devolução inteira, pela API, até 90 dias, com aviso e consulta). Encaixa na H84. O
adaptador devolve pelo `order_id` (não pelo número do pagamento) e consulta a devolução pela própria ordem.

- O estorno não é só pela API (conferido em 27/12/2026, versão "Exibir como Markdown" da página
  https://www.mercadopago.com.br/developers/pt/docs/mp-point/resources/status-order-transaction, em inglês, no diagrama do
  fluxo da ordem): `processed --> refunded: Full refund via API, activity, or terminal` (devolução total pela API, pela
  "activity" ou pela maquininha; o que é "activity" a página não explica, e a leitura de que seja a atividade da conta no
  painel é nossa, não conferida). Por isso o sistema só aceita como devolução a que ele mesmo pediu (decisão
  0066, H260); a pergunta 10 da mensagem pede a confirmação.

**Precisa de resposta por escrito:**
- devolução de **vale** pela API funciona igual à de crédito e débito? (NÃO ENCONTRADO);
- a mesma página diz "sempre uma devolução total", mas a lista de erros cita reembolso parcial
  (`unsupported_partially_refunds`, `partial_refund_forbidden_with_tips`). Não usamos parcial; só pedimos confirmação de
  que a chamada sem corpo é sempre o valor inteiro.

## 11. Achado: "exige confirmação no terminal" (`action_required`)

**O que a doc diz.** Fonte: "Situações de uma order e de uma transação": "A transação associada à order precisa ser
confirmada. Verifique a terminal para identificar o status final e certifique-se de atualizar seu sistema com base nessa
informação, pois esse status não será modificado." E `check_on_terminal`: "A transação requer uma confirmação na terminal
para verificar se o pagamento foi aprovado ou recusado."

**Por que importa.** A H85 diz que "aprovado" só vale vindo do servidor do provedor, nunca da maquininha. Se a ordem pode
parar em `action_required` para sempre, com o resultado só na tela do aparelho, o totem não teria como saber sozinho.

**Situação: precisa de resposta por escrito:** quando isso acontece na Point, com que frequência, e se existe um jeito de
o nosso servidor saber o resultado final pela API.

## 12. Queda de internet no meio e aprovação sem internet

**O que a porta precisa.** Perguntas 12 e 13 (e ★ 19 do relatório): o resultado sempre consultável depois; aprovação sem
internet DESLIGADA.

**O que a doc diz.** "Solução de problemas": se a ordem não chega ao aparelho "devido a problemas de conexão na sua rede",
"você deverá pressionar o botão Atualizar em seu terminal". Nada sobre a internet cair durante o pagamento nem sobre
aprovação sem internet.

**Situação: NÃO ENCONTRADO.** Precisa de resposta por escrito.

---

## Mensagem pronta para o Mercado Pago

Para mandar pelo canal de desenvolvedores do Mercado Pago ou pelo gerente de conta. Não tem nenhum dado da empresa além de
"uma cafeteria em MG" e nenhum segredo.

> Olá! Somos uma cafeteria em MG e estamos desenvolvendo um sistema próprio de pedidos. Queremos usar uma maquininha Point
> integrada pela API de Orders (`POST /v1/orders`, `type: point`) ao lado de um **totem de autoatendimento**, em que o
> próprio cliente faz o pedido e paga, **sem atendente** junto à maquininha. O nosso servidor cria a ordem, e o resultado
> chega por webhook e por consulta à API.
>
> Lemos a documentação de Mercado Pago Point em developers/pt/docs/mp-point. Pedimos, **por escrito e com o link da
> documentação de cada ponto**, as respostas abaixo:
>
> 1. No Brasil a documentação só traz o modo PDV, descrito como "atendimento presencial realizado por um atendente". É
>    permitido usar a Point em modo PDV ao lado de um totem sem atendente? O modo SELF_SERVICE, que aparece na
>    documentação do México, existe ou vai existir no Brasil? Enquanto não existe, como impedir que o cliente mexa no menu
>    da maquininha?
> 2. Quais bandeiras de vale-refeição e vale-alimentação são aceitas **pela API**, com `default_type: voucher_card`, em
>    modo PDV, na Point Pro 3 e na Point Smart 2 (Alelo, VR, Ticket, Pluxee, Ben, Caju, Flash)? Como o webhook e a
>    consulta da ordem mostram que o pagamento foi com vale? A devolução pela API (`/refund`) funciona igual para vale?
> 3. A Point Pro 3 aceita cancelar pela API uma ordem que já está em `at_terminal` (cabeçalho
>    `x-allow-cancelable-status: at_terminal`)? A documentação cita só Point Smart 1 e 2. Se não aceitar, como desfazer
>    uma cobrança que o cliente abandonou na maquininha?
> 4. Quando a ordem fica em `action_required` / `check_on_terminal`, o nosso servidor consegue saber pela API se o
>    pagamento foi aprovado ou recusado? Com que frequência isso acontece? O nosso sistema não aceita resultado só pela
>    tela do aparelho.
> 5. Se a internet cair no meio do pagamento (na maquininha ou no nosso servidor), o que acontece com a ordem? A Point
>    aprova sem internet em algum caso? Dá para deixar isso desligado?
> 6. Webhook: o `ts` do cabeçalho `x-signature` é em milissegundos ou em segundos? A assinatura não cobre o corpo; podemos
>    usar o corpo do aviso ou devemos sempre consultar `GET /v1/orders/{id}` depois de conferir a assinatura?
> 7. Idempotência: depois de 24 horas, a mesma `X-Idempotency-Key` cria uma ordem nova? O `external_reference` repetido é
>    recusado pela API ou só recomendado como único? Existe consulta de ordem Point pelo `external_reference`?
> 8. O `expiration_time` continua valendo depois que a ordem está em `at_terminal` (cliente com o cartão na maquininha)?
> 9. Testes: a página "Testar a integração" manda usar as credenciais de teste da aplicação, mas a referência da API traz o
>    erro `invalid_credentials` ("Test credentials are not supported, use test users with production credentials"). Qual
>    é o jeito certo para Point no Brasil? A simulação (`POST /v1/orders/{id}/events`) envia o webhook assinado igual ao
>    real? Qual `poi_type` usar no terminal virtual `SBX0000001` para o Brasil e para a Point Pro 3? Dá para testar recusa
>    e cancelamento em `at_terminal` sem aparelho físico?
> 10. Estorno fora da API: dá para estornar uma ordem Point pelo painel ou na própria maquininha? Dá para fazer isso antes de
>     a ordem chegar a `processed`? Como isso aparece na ordem (`status`, `status_detail`, `transactions.refunds`) e no
>     webhook? O nosso sistema só aceita como devolução a que ele mesmo pediu pela API (o resto vai para conferência).
> 11. Credencial: o Access Token da aplicação vale para a conta inteira. Existe uma credencial só para Point (criar,
>     consultar e cancelar ordens), sem poder de estorno nem de ler os outros pagamentos? Ela ficaria no servidor do totem.
>
> Também pedimos, se for preciso algo além das credenciais de teste que o painel "Suas integrações" gera, **uma credencial
> de teste e um terminal de teste para Mercado Pago Point no Brasil**, e a indicação de quem pode acompanhar a nossa
> integração.
>
> Obrigado!
