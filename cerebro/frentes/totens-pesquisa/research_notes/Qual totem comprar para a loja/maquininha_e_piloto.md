# Maquininha Mercado Pago Point ao lado do totem e kit de piloto barato (pesquisa de 25/12/2026)

Preços observados em 25/12/2026 nas páginas indicadas. Preço de loja muda todo dia: conferir no dia da compra.
"Não confirmado" quer dizer que não achei fonte que prove. Contexto do cérebro: a loja já recebe no Itaú, no
Mercado Pago e na Unicred (`cerebro/00-estado-atual.md`, item E19), então o Mercado Pago já é uma conta existente.

## 1. Quais modelos Point podem ser comandados pelo nosso sistema, e existe "modo autoatendimento" no Brasil?

### Takeaway
No Brasil, a documentação oficial da integração (API de Orders) lista só **Point Smart 1, Point Smart 2, Point Pro 2
e Point Pro 3**, e só no **modo PDV**. O **modo SELF_SERVICE** (autoatendimento para totens e quiosques) existe na
documentação, mas aparece marcado só para Argentina, México e Chile. Na página brasileira ele não aparece.
Point Air e Point Mini não constam como integráveis.

### Cited Findings
- A página brasileira da integração lista como terminais compatíveis Point Smart 1, Point Smart 2, Point Pro 2 e
  Point Pro 3, todos com modo de operação "PDV (Ponto de Venda)". Os termos totem, quiosque, autoatendimento e
  SELF_SERVICE não aparecem nela — [Mercado Pago Developers BR, visão geral](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview); [landing BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/landing)
- Na página brasileira "Configurar terminal", o único valor aceito para `operating_mode` na configuração é `PDV`. A
  consulta pode devolver `PDV`, `STANDALONE` (padrão quando o terminal não está integrado) ou `UNDEFINED` — [Configurar terminal, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal)
- A mesma página no site do México descreve `SELF_SERVICE` como "modo de autoatendimento para quiosques e totens
  integrados via API". Ele só se ativa pela API, bloqueia operações manuais e o menu "Mais opções". Para mudar o
  Wi-Fi é preciso voltar ao PDV pela API, e "a equipe de Suporte não" faz essas trocas — [Configurar terminal, MX](https://www.mercadopago.com.mx/developers/pt/docs/mp-point/configure-terminal)
- O código-fonte da página brasileira de processamento separa o texto por país:
  - o bloco `----[mlb]----` (Brasil) diz "o terminal deve estar configurado no modo PDV";
  - o bloco `----[mla, mlm, mlc]----` (Argentina, México, Chile) diz "no modo PDV ou SELF_SERVICE" e descreve o modo
    SELF_SERVICE como "processada em tempo real entre o totem utilizado pelo comprador e o Mercado Pago".

  Lido no HTML da página em 25/12/2026 — [Integrar processamento de pagamentos, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing)
- A API antiga do Point está sendo descontinuada, e a documentação recomenda a API de Orders para integrações novas — [Point legado, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point-legacy/landing)
- Para totem, a Pixmaq (empresa de vending) vende o próprio controlador e suportes para Point Air, Point Air 2,
  Point Pro 2 e Point Pro 3. A integração com Mercado Pago custa R$ 15,00 por máquina por mês, mais a mensalidade do
  controlador. É outro sistema, não a API de Orders — [Pixmaq](https://pixmaq.com.br/pagamento_maquina_cartao_vending_machine)

### Inferences
- Para a E-MOTION, hoje, a maquininha ao lado do totem seria **Point Smart 2 ou Point Pro 3 em modo PDV**. Nesse
  modo, o sistema manda o valor e o terminal mostra a cobrança. O bloqueio total do menu, próprio do SELF_SERVICE,
  não está disponível no Brasil pela documentação. Sobra a senha de restrição do terminal (ver seção 3).
- Point Air e Point Mini não servem para o nosso totem: não estão na lista de integração da API de Orders.
- Vale perguntar ao Mercado Pago por escrito se o SELF_SERVICE chega ao Brasil e quando (pergunta 8 da lista para
  adquirentes).

### Gaps
- Não achei data nem anúncio de liberação do SELF_SERVICE no Brasil.
- A página não diz qual `id` de terminal corresponde a cada modelo comercial. O exemplo `NEWLAND_N950` aparece junto
  da descrição "Point Smart 2", mas a correspondência não foi confirmada.
- Não sei se em modo PDV o cliente consegue sair da tela de cobrança e mexer em outras funções do aparelho. Isso
  exige teste na loja.

## 2. Quais formas de pagamento a Point aceita integrada (crédito, débito, Pix, aproximação, vale) e quais bandeiras de vale?

### Takeaway
A API de Orders aceita **débito, crédito, vale-refeição/alimentação (`voucher_card`) e QR/Pix (`qr`)**, com chip,
aproximação e tarja. As bandeiras de vale mudam por modelo. A **Point Pro 3** tem na página oficial **Alelo, VR,
Ticket e Pluxee**. Na **Point Smart 2**, o blog do próprio Mercado Pago diz **só Alelo e VR**. Ben, Caju e Flash não
aparecem em nenhuma página oficial lida. Cada bandeira exige credenciamento próprio, com CNPJ e CNAE de alimentação.

### Cited Findings
- O campo `config.payment_method.default_type` da order aceita estes valores (se não for enviado, o terminal aceita
  todos):
  - `debit_card`;
  - `credit_card`;
  - `voucher_card`, que "aceita apenas pagamentos com vale-refeição ou vale-alimentação";
  - `qr`, pagamento com código QR.

  — [Integrar processamento, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing)
- A documentação cita "Débito, crédito e pré-pagos, com tecnologia de chip, NFC e faixa magnética", "cartões de
  alimentação e refeição" e "QR Code e Pix". Para Pix, a conta precisa ter chaves Pix cadastradas — [Landing BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/landing)
- Página de venda da Point Pro 3: "Principais bandeiras de cartões do mercado: Visa, Mastercard, Elo e Amex.
  Vouchers: Alelo, VR, Ticket e Pluxee. Pix na maquininha através de QR Code", com aproximação (NFC), Apple Pay,
  Google Pay e Samsung Pay — [Point Pro 3, loja oficial](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)
- O blog do Mercado Pago (31/07/2026) diz que a Point Smart 2 "aceita vales das bandeiras Alelo e VR",
  exclusivamente para CNPJ do ramo de alimentação e só depois do credenciamento em cada bandeira — [Blog MP, Point Smart 2 e vale](https://www.mercadopago.com.br/blog/point-smart-2-vale-alimentacao-refeicao)
- O guia de habilitação (12/09/2026) diz que a Point Pro 3 é o "modelo mais completo da linha em termos de aceitação
  de vouchers" (Alelo, VR, Ticket e Pluxee). Sobre o credenciamento, o mesmo guia diz:
  - o cadastro se faz no site de cada bandeira (cita Alelo, Ticket, Sodexo, VR e Ben Visa Vale);
  - a ativação leva "geralmente até 2 dias úteis";
  - a taxa de vale "pode ser diferente", porque cada bandeira tem política própria.

  — [Blog MP, guia de vale na Point](https://www.mercadopago.com.br/blog/como-aceitar-vale-alimentacao-point)
- Resumos de busca de outros artigos do blog dão listas diferentes para a Smart 2: às vezes Alelo, VR e Pluxee,
  às vezes só Alelo e VR. A Point Mini "não aceita" vale — [busca no blog MP](https://www.mercadopago.com.br/blog/maquininhas-point-aceitam-vouchers). Conflito: o texto completo lido (31/07/2026) diz só Alelo e VR.
- O Mercado Pago escreve que "um totem que não aceita vale-refeição vai mandar esse público para o caixa
  convencional" (já citado na pesquisa anterior) — [Blog MP, totem](https://www.mercadopago.com.br/blog/totem-autoatendimento-checkout-lanchonete)

### Inferences
- Para o almoço, a **Point Pro 3** cobre mais vales (4 bandeiras) que a Smart 2 (2 confirmadas). Se Ticket e Pluxee
  forem comuns entre os clientes, isso pesa a favor da Pro 3.
- No totem, o sistema pode mandar a order sem `default_type`, e o cliente escolhe no aparelho. Ou o totem pergunta
  antes ("cartão, vale ou Pix") e manda o tipo certo.

### Gaps
- Não achei confirmação oficial de que o vale (`voucher_card`) passa no modo PDV integrado em cada modelo, nem de
  que Pix por QR na maquininha funciona pela API em todos os modelos. Na tabela da landing há "-" na linha do Pix,
  mas o texto achatado não deixa ver em qual modelo.
- Ben, Caju, Flash, Up/Verocard: não confirmado em nenhuma página oficial.
- Taxas dos vales: não publicadas pelo Mercado Pago (cada bandeira cobra a sua).
- Pix por aproximação na Point: não confirmado.

## 3. O que é preciso para ativar a integração (conta, pareamento, modo PDV) e o que a API faz

### Takeaway
São quatro passos:
1. Criar a aplicação no painel de desenvolvedor.
2. Criar loja e caixa (um terminal por caixa).
3. Vincular o terminal pelo app Mercado Pago, lendo o QR que ele mostra.
4. Mudar o modo para PDV pela API e reiniciar o terminal.

A API tem chave de idempotência obrigatória, referência nossa (`external_reference`), prazo de validade da order,
cancelamento, reembolso e impressão personalizada (esta só na Point Smart 1 e 2).

### Cited Findings
- Passos, segundo a página "Configurar terminal" (BR):
  - criar loja (`POST /users/{user_id}/stores`) e caixa (`POST /v2/pos`); "cada caixa permite apenas um terminal
    associado";
  - associar o terminal pelo app Mercado Pago lendo o QR mostrado no aparelho;
  - listar com `GET /terminals/v1/list` e trocar o modo com `PATCH /terminals/v1/setup` (`operating_mode: "PDV"`);
  - reiniciar e conferir "Mais opções > Configurações > Modo de vinculação = Ponto de Venda (PDV)";
  - uma senha de restrição, pedida no fim da associação, protege brilho e rede;
  - os dados de localização da loja precisam estar certos, porque afetam o cálculo de impostos.

  — [Configurar terminal, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal)
- Pré-requisitos: conta de vendedor Mercado Pago ou Mercado Livre, app Mercado Pago no celular e chave Pix para
  aceitar Pix — [Visão geral BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview)
- `POST https://api.mercadopago.com/v1/orders` com `"type": "point"`. Os campos principais:
  - `X-Idempotency-Key`: obrigatório; "garante que cada solicitação seja processada apenas uma vez";
  - `external_reference`: até 64 caracteres;
  - `expiration_time`: de PT30S a PT3H;
  - tempo das telas do terminal: de PT5S a PT5M, padrão PT15S; a tela de leitura do cartão fica no máximo 60 s;
  - `print_on_terminal`: no PDV, aceita `seller_ticket` (padrão) ou `no_ticket`;
  - parcelas pré-escolhidas: só na Point Pro 2 e Pro 3.

  A integração permite "criar, processar e cancelar orders, além de realizar reembolsos e consultar" o status — [Integrar processamento, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing)
- "As impressoras dos terminals Point Smart 1 e 2 permitem imprimir o ticket da compra e integrar impressões
  personalizadas através da API de Terminals". A chamada é `POST /terminals/v1/actions` com `"type": "print"`, que
  aceita imagem, também com chave de idempotência — [Configurar impressões, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-printing)
- A página de notificações apresenta a integração "ao seu sistema de ponto de venda (PDV) ou totem de autoatendimento
  (SELF_SERVICE)". Esse texto aparece num bloco marcado `[mla]` (Argentina) — [Notificações, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-notifications)
- Pix com credenciais de teste do Mercado Pago não funciona (anotado na E19) — `cerebro/00-estado-atual.md`

### Inferences
- `X-Idempotency-Key` e `external_reference` combinam com a regra do ERP: uma cobrança por pedido e reenvio sem
  cobrança dupla.
- Com a **Point Smart 2**, o próprio terminal pode imprimir a senha ou o comprovante do pedido pela API de impressão.
  No piloto, isso pode dispensar a impressora separada. A Point Pro 3 não tem essa função na documentação.
- Um caixa por terminal: cada totem precisa do seu caixa no Mercado Pago.

### Gaps
- Não li a página de notificações por inteiro (formato da assinatura do aviso, eventos da order). Isso fica para a
  etapa técnica.
- Comportamento sem internet no meio do pagamento, no modo PDV: não confirmado.

## 4. Preço, onde comprar e taxas (Point Smart 2 e Point Pro 3)

### Takeaway
Na loja oficial, em 25/12/2026: **Point Smart 2 a R$ 199,90 à vista** (ou 12x R$ 16,65; preço cheio R$ 840,80) e
**Point Pro 3 a R$ 109,90** (ou 12x R$ 9,15; preço cheio R$ 718,00). O valor é uma **taxa de adesão**: o aparelho
fica em **comodato**. Não há aluguel. A garantia é de 3 anos. A taxa por venda é igual nos dois modelos e cai conforme
o faturamento do mês. O dinheiro cai na hora.

### Cited Findings
- **Point Smart 2**:
  - R$ 840,80 riscado, "76% OFF", "12x R$ 16,65 ou R$ 199,90 à vista", frete grátis com Pix;
  - especificações: 440 g, bateria de 3300 mAh ("3 dias de bateria"), chip 4G e Wi-Fi, Android 12, 2+16 GB,
    garantia de 3 anos, bobinas grátis "para sempre", carregador USB-C;
  - "Você paga a taxa de adesão ao pedir a maquininha e usa a Point Smart 2 em comodato";
  - "Você receberá seu dinheiro na hora, todos os dias da semana".

  — [Point Smart 2, loja oficial](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart)
- **Point Pro 3**:
  - R$ 718,00 riscado, "84% OFF", "R$ 109,90 ou 12x de R$ 9,15";
  - "teclado físico e tela touch", "Até 48 horas de bateria";
  - 380 g, chip 4G e Wi-Fi, sistema Linux, 512 MB + 256 MB, garantia de 3 anos, também em comodato.

  — [Point Pro 3, loja oficial](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)
- **Taxas** (iguais nas duas páginas; "Taxas iguais para todas as bandeiras"; mudam mensalmente pelo faturamento):
  - Promoção: débito 0,74%, crédito à vista 0,74% e crédito em 12x 8,99%, "por 30 dias ou até vender R$ 5 mil".
  - Faixas de faturamento mensal (até 3 mil, 3 a 6 mil, 6 a 10 mil, 10 a 20 mil, 20 a 50 mil, 50 a 100 mil, mais de
    100 mil):
    - Pix: 0,49% em todas as faixas (0,00% ou "Grátis" na promoção);
    - débito: 1,69%, 1,39%, 1,32%, 1,22%, 1,19%, 1,16%, 1,14%;
    - crédito à vista: 3,86%, 3,34%, 3,25%, 3,02%, 2,85%, 2,82%, 2,81%.

  — [Point Smart 2](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart); [Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)
- Página de todas as maquininhas — [Maquininhas Point](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point)
- Um comparador de terceiros mostra a Smart 2 "a partir de R$ 229,90" (diferente da loja oficial) — [Mobills](https://www.mobills.com.br/maquininhas-de-cartao/point-smart-2/)

### Inferences
- O custo do aparelho é pequeno perto de um totem. Dá para comprar uma Smart 2 e uma Pro 3 e testar as duas no
  piloto (R$ 309,80 juntas, no preço de 25/12/2026).
- Para o almoço, a taxa que mais pesa é a do vale, que não está publicada. Precisa vir por escrito.

### Gaps
- Taxa de vale-refeição e vale-alimentação: não publicada.
- Termos do comodato (devolução, troca por defeito, aparelho reserva): não lidos.
- A Point Smart 1 e a Point Pro 2 aparecem como "legado" (link com `code=POINT_ORG_LEGACY`); preço não pesquisado.

## 5. Suportes para fixar a Point no totem ou no balcão

### Takeaway
Não achei suporte oficial do Mercado Pago para fixar a Point. Há suportes de terceiros:
- Pixmaq (vending), com modelos para Point Pro 2, Pro 3, Air e Air 2, sem preço público;
- anúncios no Mercado Livre;
- suportes genéricos antifurto de pinpad.

Nenhum anúncio lido confirma o encaixe da Point Smart 2.

### Cited Findings
- A Pixmaq lista "Suporte Point Pro 3", "Suporte Point Pro 2", "Suporte Point Air" e "Suporte Point Air 2", com
  manual e vídeo. No guia da Smart 2 da PagSeguro, o suporte vem com parafusos e abraçadeiras de nylon "para evitar a
  retirada da máquina" — [Pixmaq](https://pixmaq.com.br/pagamento_maquina_cartao_vending_machine); [Fórum Pixmaq](https://forum.pixmaq.com.br/t/guia-de-instalacao-do-suporte-pixmaq-para-moderninha-smart-2-em-vending-machines/826)
- O Mercado Livre tem anúncio "Totem Autoatendimento Para Maquininha Smart P2"; preço e compatibilidade não
  confirmados (o Mercado Livre bloqueou a leitura automática) — [Mercado Livre](https://www.mercadolivre.com.br/totem-autoatendimento-para-maquininha-smart-p2/up/MLBU2963379783)
- Resumos de busca citam "Antifurto Para Pin Pad De Mesa Pdv-01" por cerca de R$ 177,89 e suportes de balcão
  genéricos de R$ 39,99 a R$ 190, sem compatibilidade com a Point confirmada — [Mercado Livre, suporte máquina de cartão](https://lista.mercadolivre.com.br/suporte-maquina-de-cartao)
- Totens prontos de outras marcas trazem suporte de pinpad: o kit Gertec SK210 inclui suporte para pinpad, e o totem
  da ProtectM aceita "maquininha de cartão parafusada à frente" — [Gertec](https://loja.gertec.com.br/automacao-comercial/totem-de-autoatendimento); [ProtectM](https://www.protectm.com.br/produtos/totem-autoatendimento)

### Inferences
- Para o piloto, o mais simples é um suporte de balcão antifurto ao lado do pedestal, com cabo de energia fixo. O
  terminal fica ligado na tomada o dia todo. Os fabricantes de pedestal (seção 7) fazem corte sob medida: dá para
  pedir um nicho para a Point no mesmo móvel.

### Gaps
- Nenhum suporte com encaixe confirmado para a Point Smart 2.
- Preços da Pixmaq e do anúncio do Mercado Livre: não confirmados.

## 6. Tablet Android de 10" a 13" para o piloto

### Takeaway
Opções com Google Play na KaBuM em 25/12/2026, de R$ 1.481 a R$ 1.803 no Pix:
- **Samsung Galaxy Tab A11+ 11"** (R$ 1.623,55);
- **Xiaomi Redmi Pad 2 11"** (R$ 1.619);
- **Lenovo Idea Tab 11"** (R$ 1.803,12);
- **Positivo Vision Tab 11** (R$ 1.481,05).

Um fabricante de pedestal recomenda Samsung (Tab A9+ 11"), o que favorece a linha Samsung por encaixe.

### Cited Findings
- Samsung Galaxy Tab A11+, 11", 6 GB/128 GB, Wi-Fi, Android 16: R$ 1.623,55 no Pix (R$ 1.709,00 cheio) — [KaBuM 994395](https://www.kabum.com.br/produto/994395)
- Xiaomi Redmi Pad 2, 11" 2.5K 90 Hz, 4 GB/128 GB, bateria de 9000 mAh: R$ 1.619,00 — [KaBuM 1061673](https://www.kabum.com.br/produto/1061673)
- Lenovo Idea Tab 11", 4 GB/128 GB, Android 15, com caneta e capa: R$ 1.803,12 no Pix — [KaBuM 1085853](https://www.kabum.com.br/produto/1085853)
- Positivo Vision Tab 11, 4 GB/128 GB, 4G, 11" Full HD: R$ 1.481,05 no Pix — [KaBuM 1026064](https://www.kabum.com.br/produto/1026064)
- Samsung Galaxy Tab A11 Enterprise Edition, 8,7", com 1 ano de Knox Suite e 2 anos de garantia: R$ 1.399,01 no Pix
  (tela pequena para cardápio) — [KaBuM 1018054](https://www.kabum.com.br/produto/1018054)
- Lenovo Idea Tab Plus 12,1" 2.5K: R$ 3.999,00 no Pix — [KaBuM 1075017](https://www.kabum.com.br/produto/1075017)
- A CKS Totem recomenda "tablets da SAMSUNG, nos modelos TAB A9 (8,7 polegadas) e TAB A9+ (11 polegadas)" — [CKS Totem](https://www.ckstotem.com.br/product-page/totem-para-tablet)

### Inferences
- O Tab A11+ 11" é o mais seguro para o piloto: mesmo tamanho do A9+ que os fabricantes de pedestal já conhecem.
  O encaixe exato precisa ser confirmado (o A11+ pode ter medidas diferentes do A9+).
- A versão Enterprise da Samsung (com Knox) ajuda a travar o tablet numa só tela (modo quiosque). Só achei em 8,7".

### Gaps
- Medidas do Tab A11+ comparadas às do A9+: não confirmado.
- Qualidade do toque em uso contínuo e modo retrato o dia todo: não testado. Exige teste na loja.

## 7. Pedestal antifurto de chão ou de balcão para tablet

### Takeaway
Pedestais nacionais de chão com chave, para tablet de 8" a 12,9", custam de **R$ 1.090 a R$ 1.988**. Um suporte
antifurto de balcão custa R$ 159. A CKS Totem fabrica sob orçamento (vertical, com filtro de linha incluso).

### Cited Findings
- **Ajsom**, pedestal antifurto ajustável, R$ 1.089,99:
  - tablets de 7" a 12,9";
  - altura ajustável de 725 a 1200 mm, inclinação de 180°, rotação de 90°;
  - aço, base com furos para fixação.

  — [Ajsom](https://www.ajsom.com.br/produtos/pedestal-antifurto-para-tablet-ipad-e-samsung-suporte-de-chao-ajustavel-para-lojas-pdv-autoatendimento-e-quiosques-4yg5c)
- **Fóton TTAV18** (vertical) e **TTAH18** (horizontal), só a estrutura, R$ 1.888,00:
  - aço carbono, 142 cm × 40 cm × 45 cm, 20 kg;
  - tomada interna e externa, fechadura com chave;
  - "fabricados sob medida para cada tablet".

  — [Fóton TTAH18](https://foton.com.br/loja/ttah18-totem-tablet-posicao-horizontal/)
- **Savion TC10**, acrílico, R$ 1.987,60:
  - 130 cm × 35 cm × 40 cm, tablets de 8" a 11", só na vertical;
  - fechadura com chave e passagem para o cabo.

  — [Savion](https://acrilico.savion.com.br/totem-em-acrilico-para-tablet-e-ipad-de-9-a-10-1-polegadas-savion-acrilicos)
- **CKS Totem, modelo econômico**, preço sob orçamento:
  - aço carbono, 1,5 m, 15 kg, tablet só na vertical, berço de EVA;
  - fechadura e chave, filtro de linha bivolt, furos para fixar no piso, desmontável.

  — [CKS Totem](https://www.ckstotem.com.br/product-page/totem-para-tablet)
- **Central Suportes TBM-5**, suporte antifurto articulado de balcão ou parede, para tablets de 7,9" a 10,5": R$ 159,12
  (vendido por Central Suportes). Pode não caber tablet de 11" — [KaBuM 580255](https://www.kabum.com.br/produto/580255)

### Inferences
- Para o piloto em pé, Ajsom (R$ 1.089,99, altura regulável, bom para acessibilidade) ou CKS (pedir orçamento).
  Somando o tablet de R$ 1.624, o totem de piloto fica em torno de **R$ 2.700 a R$ 3.600**, sem maquininha e sem
  impressora.
- A altura regulável de 725 a 1200 mm do Ajsom ajuda a testar a altura de alcance para cadeirante (NBR 9050).

### Gaps
- Nenhum pedestal tem nicho pronto para a Point. Precisa pedir ao fabricante.
- Prazo de fabricação e frete para Juiz de Fora: não pesquisados.

## 8. Impressora térmica de 80 mm com rede (Ethernet)

### Takeaway
Na KaBuM (25/12/2026), modelos de 80 mm com Ethernet e guilhotina custam de **R$ 497 a R$ 914** no Pix:

| Modelo | Preço no Pix |
|---|---|
| Elgin i9 Full 2 | R$ 732,75 |
| Elgin i8 | R$ 712,98 |
| Bematech/Elgin MP-4200 HS | R$ 696 a R$ 702 |
| Tanca TP-650 | R$ 546 a R$ 860 |
| Control iD Print iD Touch | R$ 639,75 |
| Epson TM-T20X-II USB/Ethernet | R$ 913,90 |

### Cited Findings
- Elgin i9 Full 2, USB, serial, Ethernet, guilhotina: R$ 732,75 no Pix (R$ 787,90 cheio), disponível — [KaBuM 1074765](https://www.kabum.com.br/produto/1074765)
- Elgin i8, térmica, serial, USB, Ethernet, guilhotina, não fiscal: R$ 712,98 no Pix — [KaBuM 579596](https://www.kabum.com.br/produto/579596). Outro anúncio da i8 (R$ 529,90) estava indisponível — [KaBuM 212625](https://www.kabum.com.br/produto/212625)
- Bematech MP-4200 HS, USB, serial, Ethernet: R$ 696,48 no Pix — [KaBuM 519107](https://www.kabum.com.br/produto/519107). Elgin MP-4200 HS com guilhotina: R$ 702,15 — [KaBuM 728679](https://www.kabum.com.br/produto/728679)
- Tanca TP-650, USB, serial, Ethernet: R$ 545,82 no Pix — [KaBuM 177403](https://www.kabum.com.br/produto/177403). Com guilhotina: R$ 860,00 — [KaBuM 402922](https://www.kabum.com.br/produto/402922)
- Control iD Print iD Touch 2,4", não fiscal, guilhotina, HDMI, USB, Ethernet: R$ 639,75 no Pix — [KaBuM 179048](https://www.kabum.com.br/produto/179048)
- Epson TM-T20X-II USB/Ethernet: R$ 913,90 (vendedor parceiro "MIRANDA") — [KaBuM 931256](https://www.kabum.com.br/produto/931256). A TM-T20X comum só tem USB e serial: R$ 629 — [KaBuM 172380](https://www.kabum.com.br/produto/172380)
- Mais baratas com Ethernet: Elgin i7 Plus, R$ 512,34 ([KaBuM 679213](https://www.kabum.com.br/produto/679213)); HPRT TP80K, R$ 496,53 ([KaBuM 708646](https://www.kabum.com.br/produto/708646))
- Bematech é da Elgin desde 2019 (pesquisa anterior) — [Baguete](https://www.baguete.com.br/noticias/10/05/2019/totvs-vende-bematech-para-elgin)

### Inferences
- **Atenção à arquitetura.** Uma impressora de rede fica na rede da loja. O nosso servidor fica na nuvem e não a
  alcança direto, a não ser que haja um programa na loja (o próprio tablet ou um pequeno agente) que receba o pedido
  e mande para a impressora. Outra opção é a impressão pela API da Point Smart 2 (seção 3).
- Para o piloto, a i9 Full 2 ou a MP-4200 HS: marca com assistência no Brasil e Ethernet com guilhotina, por cerca
  de R$ 700 a R$ 730.

### Gaps
- Protocolo de rede de cada modelo (ESC/POS pela porta TCP 9100, impressão direta pelo Android): não confirmado. Ver
  o manual de cada fabricante antes da compra.
- Garantia: os anúncios divergem (3 anos ou 6 meses).

## 9. Rede e energia

### Takeaway
Itens pequenos e baratos: switch de 5 portas (R$ 79) e cabo USB-C de 3 m (R$ 35). O pedestal CKS já traz filtro de
linha.

### Cited Findings
- Switch TP-Link LS1005G, 5 portas gigabit: R$ 78,59 no Pix — [KaBuM 568560](https://www.kabum.com.br/produto/568560)
- Cabo USB-C para USB-C, 3 m, 100 W: R$ 35,19 no Pix — [KaBuM 1032086](https://www.kabum.com.br/produto/1032086)
- O pedestal CKS inclui "filtro de linha bivolt com tomadas e extensão" e passagem para o cabo do carregador — [CKS Totem](https://www.ckstotem.com.br/product-page/totem-para-tablet)
- A Point Smart 2 e a Point Pro 3 vêm com chip 4G e Wi-Fi e carregador USB-C — [Point Smart 2](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart); [Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)

### Inferences
- Soma estimada de um kit de piloto, com os preços de 25/12/2026:
  - tablet Tab A11+: R$ 1.624;
  - pedestal Ajsom: R$ 1.090;
  - Point Smart 2: R$ 200;
  - impressora i9 Full 2: R$ 733;
  - switch e cabos: cerca de R$ 115.

  Total: **cerca de R$ 3.760**, sem frete. Sem a impressora, usando a da Point Smart 2: cerca de R$ 3.030.

### Gaps
- Nobreak e estabilizador: não pesquisados.
- Mercado Livre, Amazon e Magalu bloquearam a leitura automática dos preços. Os preços desta nota são da KaBuM, da
  loja oficial do Mercado Pago e dos sites dos fabricantes.
