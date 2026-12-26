# Escolha o totem pelo navegador, não pela tela

*Pesquisa de 26/12/2026. Preços vistos nas lojas nesse dia. Preço de loja muda todo dia: confira antes de comprar. Nada aqui é compra feita nem contrato.*

A compra que faz mais sentido para a E-MOTION em 2026 é um **totem de pé com Windows, tela de 21,5" e impressora de 80 mm com guilhotina**. A escolha principal é o **Elgin MK 21.5 Windows (código 46TKW2100200)**, à venda hoje por **R$ 10.284,78 no Pix** na KaBuM ([KaBuM](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200)). A alternativa é o **TAS PTB200 com Windows**, fabricado em Minas Gerais, o único que escreve na ficha a tela **1080 x 1920 em pé**, igual ao protótipo, e que tem versão de 27" com pedestal de chão de fábrica ([catálogo PTB200](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf)). Ao lado do totem fica uma **Mercado Pago Point Pro 3** (R$ 109,90 de adesão), que aceita **Alelo, VR, Ticket e Pluxee**, o melhor conjunto de vales da linha ([Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)). O Pix continua na tela do totem, pelo Itaú, gerado no nosso servidor, sem aparelho extra. O motivo da escolha não é a tela: é que o sistema da E-MOTION é um site, e **no Android o navegador não imprime sozinho na impressora interna do totem** ([Chrome, Web Printing](https://groups.google.com/a/chromium.org/g/blink-dev/c/6MmqQj3mzcY/m/QvgBDBytAwAJ); [Sunmi](https://file.cdn.sunmi.com/SUNMIDOCS/%E5%95%86%E7%B1%B3%E5%86%85%E7%BD%AE%E6%89%93%E5%8D%B0%E6%9C%BA%E5%BC%80%E5%8F%91%E8%80%85%E6%96%87%E6%A1%A3EN-0224.pdf)). No Windows, o Chrome é um programa comum, e esse é o caminho mais previsível. Para testar antes, um **piloto de cerca de R$ 3.100** (tablet Samsung de 11", pedestal com chave e as duas maquininhas Point) mostra se o cliente usa o totem e se os vales passam, sem arriscar R$ 10 mil. Duas coisas pesam contra qualquer compra hoje e precisam de resposta por escrito: no Brasil a Point só funciona no **modo PDV**, sem o bloqueio total de autoatendimento que existe no México ([Mercado Pago, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal); [Mercado Pago, MX](https://www.mercadopago.com.mx/developers/pt/docs/mp-point/configure-terminal)), e nenhum fabricante confirma que o site imprime na impressora interna sem janela de confirmação.

## O site da E-MOTION decide o aparelho, e isso tira o PDV de caixa da disputa

O totem da E-MOTION não vai rodar um aplicativo do fabricante. Vai abrir o nosso próprio sistema num navegador, travado em tela cheia (o chamado **modo quiosque**). Isso muda a pergunta de compra. Não basta o aparelho ter tela grande e impressora: o navegador precisa conseguir **imprimir a senha sem perguntar nada** e o aparelho precisa **ficar preso no nosso site**, sem o cliente conseguir sair.

No Android, a impressão é o ponto fraco. O Google respondeu "não" para Android no recurso que deixaria um site imprimir sem a janela do sistema ([Chrome, Web Printing API](https://groups.google.com/a/chromium.org/g/blink-dev/c/6MmqQj3mzcY/m/QvgBDBytAwAJ)). A Sunmi, maior marca de totem Android, escreve na própria documentação que a impressora dela "não é uma impressora de rede" e que a página web **precisa de um aplicativo no aparelho** para receber o pedido de impressão ([Sunmi, documentação da impressora](https://file.cdn.sunmi.com/SUNMIDOCS/%E5%95%86%E7%B1%B3%E5%86%85%E7%BD%AE%E6%89%93%E5%8D%B0%E6%9C%BA%E5%BC%80%E5%8F%91%E8%80%85%E6%96%87%E6%A1%A3EN-0224.pdf)). A Sunmi oferece esse aplicativo ("JS USDK", que o site chama por dentro do próprio aparelho) ([npm, sunmi-js-sdk](https://www.npmjs.com/package/sunmi-js-sdk)). Só que o Chrome passou a pedir permissão para esse tipo de chamada interna desde 2025 ([Chrome, Local Network Access](https://developer.chrome.com/blog/local-network-access)), e uma empresa brasileira de totens já viu a impressão quebrar depois de uma atualização do Chrome ([ConnectPlug](https://manual.cplug.com.br/books/etiquetadoras/export/pdf)). Gertec, Elgin e TAS não publicam nenhum caminho para imprimir a partir de um site no Android. O mercado brasileiro resolve isso com aplicativo próprio no totem, não com site: é o que fazem a ConnectPlug e a iHungry ([ConnectPlug](https://manual.cplug.com.br/books/autoatendimento-v2/page/guia-completo-de-utiliza%C3%A7%C3%A3o---totem-de-autoatendimento-v2/export/pdf); [iHungry](https://www.ihungry.com.br/smart-totem)).

No Windows, o quadro é outro. O totem é um computador comum, a impressora interna aparece como uma impressora do Windows e o Chrome tem modo quiosque. Isso é conhecimento geral de informática, não veio de fonte desta pesquisa, e por isso a impressão silenciosa entra na lista de testes antes de pagar. Mesmo assim, é o caminho com menos peças inventadas. A pesquisa de balcão chegou à mesma conclusão: para rodar um app web próprio, a versão Windows "é a aposta mais previsível".

Essa lógica responde à pergunta do responsável sobre **PDV, tablet ou PC all-in-one**. Os PDV touch mais vendidos, como o **Elgin M10 Pro** (Android, 10,1", R$ 2.417 a R$ 2.790) e o **Tanca TPT-900** (Windows, 14,1" deitada, R$ 4.946,58 no Pix), foram feitos para o **funcionário do caixa**: tela deitada, impressora virada para o operador e nenhuma ficha que fale em uso em pé ([Magalu, M10 Pro](https://www.magazineluiza.com.br/mini-pdv-posgo-android-101-polegadas-m10pro-elgin/p/kjj5gdehbe/pi/pdvv/); [KaBuM, TPT-900](https://www.kabum.com.br/produto/728592/all-in-one-tanca-touch-screen-tpt-900-impressora-006966)). Girar um deles exige suporte próprio e impressora separada, e o desenho 1080 x 1920 ficaria pequeno. Eles servem melhor **no caixa** do que como totem. O **tablet** num pedestal com chave é barato e ótimo para o piloto, mas é aparelho de consumo, sem impressora, e não tem o padrão de acabamento da proposta da loja. O **totem de verdade** junta tela em pé, impressora, leitor de QR, suporte de maquininha e corpo fixado no chão. É ele que se compra para ficar.

## Seis totens grandes têm ficha pública, e só dois passam em tudo

A tabela abaixo reúne todos os totens de pé ou de parede de 21,5" a 27" com ficha técnica pública e venda no Brasil, mais os de balcão que valem como plano B. O "veredito" leva em conta, nesta ordem: rodar o nosso site com folga, imprimir em 80 mm com guilhotina, ter cabo de rede, aceitar uma maquininha ao lado, ter tela em pé, ter marca com assistência e poder ser comprado hoje.

| Modelo | Tela e sistema | Impressora e rede | Preço visto (26/12/2026) | Veredito |
|---|---|---|---|---|
| **Elgin MK 21.5 Windows** (46TKW2100200) | 21,5" Full HD capacitiva; Windows 11 IoT (listado como "opcional"); Celeron J4125, 4 GB, SSD 128 GB | 43 a 80 mm, guilhotina; cabo de rede gigabit; leitor de QR com sensor de presença; suporte de pin pad entre os acessórios | **R$ 10.284,78 no Pix** (KaBuM/GIGANTEC), compra ativa | **Escolha principal** ([KaBuM](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200)) |
| **TAS PTB200 Windows** (21,5" ou 27") | **1080 x 1920 em pé** escrito na ficha; Windows 10 IoT LTSC (J6412) ou Windows 10 (i5-1135G7); 4 GB, até 32/64 GB; SSD 128 GB | 80 mm, cortador automático, 250 mm/s; rede gigabit; Wi-Fi opcional; suporte de pin pad | Só por orçamento | **Alternativa** ([catálogo](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf); [TAS](https://www.tasautoatendimento.com.br/)) |
| **Sunmi K2** (23,8", Restaurant ou Retail) | Full HD; **só a versão F4E02 tem Android 13**; as outras vêm com Android 9 ou 7 | 80 mm, guilhotina, bobina de 80 mm; rede gigabit e Wi-Fi | Sem preço no Brasil; € 1.386 a € 2.056 na Europa | Considerar só se quiser Android com Google ([ficha oficial](https://file.cdn.sunmi.com/newebsite/products/k2/specs/k2.pdf); [Jarltech](https://jarltech.com/en/sunmi-k2)) |
| **TAS JTZ270** (27") | Full HD; Android 11 ou Windows/Linux | 80 mm, guilhotina, 200 mm/s; rede gigabit | Só por orçamento | Considerar na versão Windows ([ficha](https://www.validcode.com.br/wp-content/uploads/2025/05/JTZ270.pdf)) |
| Elgin MK21 Android (46TKT2100221) | 21,5"; versão do Android não informada | Largura da impressora não informada; vem com pin pad de TEF (inútil com Mercado Pago) | Esgotado | Evitar ([KaBuM](https://www.kabum.com.br/produto/1085643/terminal-de-auto-atendimento-elgin-mk21-21-5-android-pin-pad)) |
| TCK22A / TCK22AR (G-fire) | 21,5"; anúncio diz Android 11 e Android 13 ao mesmo tempo | 80 mm, corte; só mesa ou parede | R$ 7.090 a R$ 7.590; esgotado na KaBuM | Evitar: fabricante e Anatel não identificados ([KaBuM](https://www.kabum.com.br/produto/1020408/totem-autoatendimento-21-5-android-13-wifi-impressora-leitor-mesa-parede-tck22ar); [Amazon](https://www.amazon.com.br/Totem-Terminal-Atendimento-TCK22A-Android/dp/B0DPNFGN61)) |
| Aurola 21,5" Windows | 1080 x 1920; **toque infravermelho**, não capacitivo; i5, 8 GB | Largura não informada | R$ 7.500 | Evitar: garantia contraditória de 90 dias ([Aurola](https://totem.aurola.com.br/products/totem-autoatendimento-digital-21-5)) |
| Megaview 21" Windows | i3, 8 GB | **Só 57 mm** | R$ 10.199,99 | Evitar: 3 meses de garantia ([KaBuM](https://www.kabum.com.br/produto/999288/totem-21-kiosk-i3-8-8gb-ssd-256-wifi-scan-e-impressora-megaview)) |
| Elgin MK15 Windows (balcão, 15,6") | Full HD; mesma placa do MK 21.5 | 43 a 80 mm, guilhotina; rede gigabit; **suporte de pin pad incluso** | R$ 7.928,16 no Pix (KaBuM); R$ 12.022,54 na Extra | Plano B de balcão ([KaBuM](https://www.kabum.com.br/produto/1065196/terminal-de-atendimento-elgin-mini-kiosk-mk-15-windows-15-6-46mkw1500200)) |
| Gertec SK315 (balcão, 15,6") | Android 15 com Google | Impressora; câmera de reconhecimento facial | Loja oficial | Só se a impressão web for resolvida ([loja Gertec](https://loja.gertec.com.br/totem-de-autoatendimento-sk315/p)) |
| Gertec SK210 (balcão, 10,1") | 1280 x 800, Android | **Só 58 mm, opcional** | Esgotado na KaBuM | Evitar: tela pequena para cardápio com fotos ([KaBuM](https://www.kabum.com.br/produto/779362/terminal-de-autoatendimento-gertec-sk210-wi-fi-e-bluetooth)) |

Gertec, Positivo e Tanca não têm totem de 21,5" ou mais nas fontes achadas; os maiores da Gertec e da Positivo têm 15,6" ([Gertec SK315](https://loja.gertec.com.br/totem-de-autoatendimento-sk315/p); [SEGS, Positivo Tupi](https://segs.com.br/info-ti/417639-positivo-tecnologia-lanca-na-autocom-2025-uma-linha-de-solucoes-de-pagamento-que-une-inovacao-seguranca-e-brasilidade/amp)). Totens de banco ou de sistema, como o **PagTotem** do PagBank e o pacote **Yooga com Nayax** (R$ 9.900 mais R$ 599 por mês), ficam fora: não informam como se ligam a outro sistema, e comprá-los traria um segundo cardápio e um segundo estoque, contra a regra de que tudo passa pelo ERP ([PagBank](https://blog.pagbank.com.br/conheca-o-pagtotem); [Yooga](https://lp-totem.yooga.com.br/)).

O Sunmi K2 merece uma explicação, porque no papel é o mais completo. É o único que junta tela grande, Android 13, versão com Google Play (códigos **P05074037** e **P05074035**), um caminho de impressão para sites documentado e gestão remota por empresas como Scalefusion e Hexnode ([POS Hardware UK](https://www.pos-hardware.co.uk/collections/all/products/sunmi-k2-wall-mounted-self-service-kiosk); [Scalefusion](https://help.scalefusion.com/docs/enrolling-sunmi-devices-with-scalefusion); [Hexnode](https://www.hexnode.com/marketplace/?p=2484)). A Sunmi também abriu operação própria no Brasil em 26/06/2026 ([Teletime](https://teletime.com.br/26/06/2026/sunmi-brasil-tiago-cabral/)). Mesmo assim, ele fica atrás por quatro motivos. Não tem preço nem loja no Brasil. A versão com Google só aparece num revendedor do Reino Unido. Um K2 "barato" pode chegar com **Android 7** ([ficha oficial](https://file.cdn.sunmi.com/newebsite/products/k2/specs/k2.pdf)). E a impressão pelo site depende de um aplicativo que nenhum módulo público testou no K2. Se a Sunmi Brasil responder por escrito a essas quatro dúvidas, ele passa a disputar com o Elgin.

## A escolha principal, a alternativa e o piloto

### Principal: Elgin MK 21.5 Windows, porque dá para comprar hoje e tem marca nacional

O Elgin MK 21.5 Windows é o único totem grande com **preço público e botão de compra ativo** no Brasil. Ele traz o que o totem da E-MOTION precisa sem peça improvisada. Tem **impressora de até 80 mm com guilhotina** a 250 mm/s, **cabo de rede gigabit** e leitor de QR com sensor de presença. Tem também suporte de pin pad, 12 meses de garantia e 6,5 kg, com pedestal e suporte de parede vendidos à parte ([KaBuM](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200)). A Elgin é marca nacional e dona da Bematech desde 2019 ([Baguete](https://www.baguete.com.br/noticias/10/05/2019/totvs-vende-bematech-para-elgin)); quem faz a assistência em Juiz de Fora precisa ser perguntado (pergunta 12). Ele custa mais que os genéricos de R$ 7 mil, e essa diferença paga a marca, o Windows e a assistência.

Há três cuidados antes de fechar. O anúncio lista o **Windows 11 IoT como "opcional"**: é preciso exigir na nota que a licença vem instalada. A memória de **4 GB** é justa para Windows com Chrome: vale pedir 8 GB, se a Elgin oferecer. E a ficha diz 1920 x 1080 sem dizer a orientação: pelo formato do corpo, a tela é em pé, mas isso não está escrito e precisa vir confirmado.

| Kit principal (por totem) | Preço visto | Fonte |
|---|---|---|
| Elgin MK 21.5 Windows | R$ 10.284,78 no Pix (ou 10x de R$ 1.105,88) | [KaBuM](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200) |
| Pedestal de chão da Elgin para o MK 21.5 | Sob consulta | Pedir à Elgin ou à revenda |
| Mercado Pago Point Pro 3 (comodato) | R$ 109,90 de adesão | [Mercado Pago](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3) |
| Suporte de autoatendimento para Point Pro 3 (Pixmaq) | Sob consulta | [Manual Pixmaq](https://pixmaq.com.br/manual/downloads/Furacao_Suporte_Point_Pro_3.pdf) |
| Cabo USB-C de 3 m para manter a Point ligada | R$ 35,19 | [KaBuM](https://www.kabum.com.br/produto/1032086) |
| Switch de rede de 5 portas (se faltar ponto de rede) | R$ 78,59 | [KaBuM](https://www.kabum.com.br/produto/568560) |
| **Total sem pedestal e sem suporte** | **cerca de R$ 10.510** | Soma dos preços acima |

### Alternativa: TAS PTB200 Windows, para quem quer 27" ou pedestal de fábrica

O PTB200 é a alternativa certa por dois motivos. É o **único totem grande cuja ficha diz 1080 x 1920 em pé**, exatamente o tamanho do protótipo. E vem com **pedestal de chão de fábrica** (base de 600 x 450 mm) e versão de **27"** para quem quer mais presença no salão ([catálogo PTB200](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf)). A versão Windows tem duas opções de placa: a J6412 com Windows 10 IoT LTSC, ou um Intel i5-1135G7, bem mais forte que o Celeron do Elgin. Impressora de 80 mm com cortador e rede gigabit estão na ficha. A TAS, dona da marca, fica no sul de Minas (telefones com DDD 35), cita assistência "em todo o Brasil" e vende por WhatsApp, telefone ou revenda ([TAS](https://www.tasautoatendimento.com.br/)). A Simpress e a Validcode publicam a mesma ficha. O ponto fraco é que **não há preço público** nem prazo de garantia escrito. O orçamento decide: se o PTB200 Windows com pedestal sair perto do Elgin com pedestal, ele vence pela tela em pé declarada e pelo processador.

Evite a **versão Android do PTB200**. Ela vem com Android 12, **sem Wi-Fi**, e a ficha reserva uma porta serial interna (COM5) para a impressora; o Chrome no Android ainda não alcança porta serial com fio ([catálogo PTB200](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf); [Chrome, Web Serial](https://groups.google.com/a/chromium.org/g/blink-dev/c/HBJ-uYFvkpM)).

### Piloto: tablet de 11" num pedestal com chave, por cerca de R$ 3.100

O piloto não serve para testar o aparelho final. Serve para responder às perguntas que valem mais que o aparelho: o cliente usa o totem no almoço? O vale passa na Point integrada? A fila do caixa diminui? O fluxo de pagamento confirmado aguenta a vida real? Para isso, um tablet Android com Google num pedestal com chave basta.

| Kit de piloto | Preço visto | Fonte |
|---|---|---|
| Samsung Galaxy Tab A11+ 11", 6/128 GB, Android 16 | R$ 1.623,55 no Pix | [KaBuM](https://www.kabum.com.br/produto/994395) |
| Pedestal antifurto Ajsom, altura de 725 a 1200 mm, gira 90° | R$ 1.089,99 | [Ajsom](https://www.ajsom.com.br/produtos/pedestal-antifurto-para-tablet-ipad-e-samsung-suporte-de-chao-ajustavel-para-lojas-pdv-autoatendimento-e-quiosques-4yg5c) |
| Point Pro 3 (para testar os 4 vales) | R$ 109,90 | [Mercado Pago](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3) |
| Point Smart 2 (imprime a senha comandada pelo servidor) | R$ 199,90 | [Mercado Pago](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart) |
| Cabo USB-C de 3 m | R$ 35,19 | [KaBuM](https://www.kabum.com.br/produto/1032086) |
| **Total** | **cerca de R$ 3.060** | Soma dos preços acima |

O tablet Samsung é o mais seguro porque um fabricante de pedestal recomenda a linha Samsung de 11" ([CKS Totem](https://www.ckstotem.com.br/product-page/totem-para-tablet)), mas o encaixe do A11+ precisa ser confirmado. O **Ajsom regula a altura**, o que ajuda a testar o alcance de quem usa cadeira de rodas. Outras opções de pedestal são o **Fóton TTAV18** (R$ 1.888, com tomada interna e chave) e o **Savion TC10** em acrílico (R$ 1.987,60) ([Fóton](https://foton.com.br/loja/ttah18-totem-tablet-posicao-horizontal/); [Savion](https://acrilico.savion.com.br/totem-em-acrilico-para-tablet-e-ipad-de-9-a-10-1-polegadas-savion-acrilicos)).

O piloto evita de propósito o problema da impressão. A **Point Smart 2 imprime imagem comandada pela API**, ou seja, o nosso servidor manda a senha direto para a maquininha, sem passar pelo navegador ([Mercado Pago, impressões](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-printing)). A outra saída é não imprimir: mostrar a senha na tela e um QR para acompanhar no celular. Uma impressora térmica de rede, como a **Elgin i9 Full 2** (R$ 732,75), não resolve no piloto: ela fica na rede da loja, e o nosso servidor, na nuvem, não a alcança sem um programa extra na loja ([KaBuM](https://www.kabum.com.br/produto/1074765)). Para travar o tablet no site, o Google documenta o modo "dispositivo dedicado": o Chrome fica instalado à força, só a URL da E-MOTION abre e o resto fica bloqueado ([Google, dispositivos dedicados](https://developers.google.com/android/management/policies/dedicated-devices)). A tela do tablet tem outro formato que o desenho 1080 x 1920, então o cardápio precisa se ajustar a ela. Isso é trabalho de tela, não de compra.

## A Point Pro 3 cobre quatro vales, mas no Brasil só funciona em modo PDV

A maquininha ao lado do totem é a parte que decide se o almoço usa o totem. O próprio Mercado Pago escreve que "um totem que não aceita vale-refeição vai mandar esse público para o caixa convencional" ([Mercado Pago, blog](https://www.mercadopago.com.br/blog/totem-autoatendimento-checkout-lanchonete)). Pela documentação brasileira, só quatro modelos podem ser comandados pelo nosso sistema: **Point Smart 1, Point Smart 2, Point Pro 2 e Point Pro 3**. A Point Air e a Point Mini ficam fora ([Mercado Pago, visão geral](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview)). A integração aceita débito, crédito, **vale-refeição e vale-alimentação** e QR, com chip, aproximação e tarja ([Mercado Pago, processamento](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing)).

Entre os dois modelos atuais, a **Point Pro 3 vence para o almoço**. A página oficial lista **Alelo, VR, Ticket e Pluxee** ([Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3)). Para a Point Smart 2, o blog do Mercado Pago de 31/07/2026 diz **só Alelo e VR** ([blog MP](https://www.mercadopago.com.br/blog/point-smart-2-vale-alimentacao-refeicao)). Cada bandeira de vale exige credenciamento próprio, com CNPJ do ramo de alimentação, e a ativação leva "geralmente até 2 dias úteis" ([blog MP, guia de vale](https://www.mercadopago.com.br/blog/como-aceitar-vale-alimentacao-point)). **Ben, Caju e Flash não aparecem em nenhuma página oficial.** Se esses vales forem comuns entre os clientes do almoço, é preciso perguntar antes.

O aparelho é quase de graça perto do totem: fica em **comodato** (a E-MOTION paga só a adesão), com garantia de 3 anos. As taxas são iguais nos dois modelos e caem conforme o faturamento do mês. O Pix na maquininha custa 0,49%, o débito vai de 1,69% a 1,14% e o crédito à vista de 3,86% a 2,81% ([Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3); [Point Smart 2](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart)). **A taxa do vale não é publicada** e precisa vir por escrito.

O **Pix fica fora da maquininha**. O totem mostra o QR grande na tela, gerado no nosso servidor pela conta do Itaú, e a confirmação do banco libera o pedido para a cozinha. Esse caminho já tem a parte 1 construída no ERP (E19) e espera o acesso do Itaú para a parte 2. Assim, a Point recebe só cartão e vale, e o sistema pode mandar o tipo certo de cobrança (`voucher_card` para vale, por exemplo). A Unicred não apareceu nesta pesquisa como opção para o totem.

Agora, o ponto que pesa. A documentação do México descreve um **modo SELF_SERVICE** "para quiosques e totens": ele bloqueia operações manuais e o menu do aparelho ([Mercado Pago, MX](https://www.mercadopago.com.mx/developers/pt/docs/mp-point/configure-terminal)). No Brasil, o único modo aceito é o **PDV**, e o texto brasileiro manda o terminal estar "configurado no modo PDV" ([Mercado Pago, BR](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal)). Na prática, a Point funciona ao lado do totem, mas sem o travamento de fábrica. Sobra uma **senha de restrição**, que protege brilho e rede, e a fixação física com abraçadeira. A boa notícia está na regra de cobrança: a API exige **chave de idempotência** e aceita a nossa referência de pedido, o que combina com a regra do ERP de uma cobrança por pedido, sem cobrança dupla no reenvio ([Mercado Pago, processamento](https://www.mercadopago.com.br/developers/pt/docs/mp-point/integrate-payment-processing)).

## Os acessórios que transformam o aparelho em totem

Nenhum totem traz encaixe próprio para a Point. A única peça específica achada é o **suporte da Pixmaq para a Point Pro 3**, impresso em 3D, com gabarito de furação, três parafusos, cabo USB-C em ângulo e abraçadeira "para evitar desconexões e dificultar a remoção da maquininha" ([manual Pixmaq](https://pixmaq.com.br/manual/downloads/Furacao_Suporte_Point_Pro_3.pdf)). Ele pode ser parafusado na lateral de qualquer totem ou numa peça de serralheria.

| Acessório | Para quê | Onde achar |
|---|---|---|
| Pedestal de chão do próprio fabricante | Fixar o totem no piso, na altura certa | Elgin (opcional do MK 21.5) ou TAS (de fábrica no PTB200) |
| Suporte para Point Pro 3 | Prender a maquininha ao lado da tela | [Pixmaq](https://pixmaq.com.br/pagamento_maquina_cartao_vending_machine) |
| Cabo USB-C de 3 m e tomada no pedestal | Point ligada o dia todo, sem bateria acabar | [KaBuM](https://www.kabum.com.br/produto/1032086) |
| Ponto de rede com cabo até o totem; switch de 5 portas | Rede estável (os totens Windows citam só cabo) | [KaBuM, TP-Link LS1005G](https://www.kabum.com.br/produto/568560) |
| Bobinas térmicas de 80 mm | Senha e comprovante no totem | Papelaria ou distribuidor (as bobinas grátis da Point Smart 2 são só para a maquininha) |
| Suporte antifurto genérico de pin pad (plano B) | Se a Pixmaq não vender avulso | [Mercado Livre](https://lista.mercadolivre.com.br/suporte-maquina-de-cartao) |
| Licença Fully Kiosk (só em Android) | Travar o navegador sem Google; 8,90 € por aparelho, uma vez | [Fully Kiosk](https://www.fully-kiosk.com/en/) |
| Gestão remota (MDM), só em Android | Travar e atualizar à distância | [Scalefusion](https://scalefusion.com/ja/integrations/uem/sunmi/); [Hexnode](https://www.hexnode.com/marketplace/?p=2484) |

Dois itens da proposta de acessibilidade dependem do aparelho, e não do software. O primeiro é a **altura**. A NBR 9050 tem itens de alcance manual e de altura de comandos para quem está em pé, sentado ou em cadeira de rodas ([Canoas, NBR 9050](https://canoas.rs.gov.br/norma-abnt-nbr-9050-2015-emenda-1-2020)). As medidas exatas não foram lidas, porque a norma é paga. O totem precisa permitir que a parte de baixo da tela e a maquininha fiquem ao alcance de quem está sentado. O segundo é a **saída de fone**. O PL 6997/25, aprovado em comissão em 11/11/2026, quer ao menos um totem acessível por loja, com áudio guiado, entrada de fone e teclado tátil ([Câmara](https://www.camara.leg.br/noticias/1318323-comissao-aprova-exigencia-de-recursos-de-acessibilidade-em-totens-de-autoatendimento)). Ainda não é lei, mas nenhuma ficha lida diz se o totem tem entrada de fone. Por último, a **câmera**: vários totens a oferecem como opcional, e a recomendação é não comprar, porque rosto é dado sensível na LGPD ([Cescon Barrieu](https://cesconbarrieu.com.br/anpd-instaura-processo-sancionador-contra-a-seed-pr-por-reconhecimento-facial-de-cerca-de-1-milhao-de-estudantes/)).

## Vinte perguntas para fazer por escrito antes de pagar

Mande as perguntas por e-mail ou WhatsApp e peça resposta por escrito. Resposta só falada não vale para decidir. As marcadas com ★ são eliminatórias: se a resposta for "não", o aparelho não serve.

| # | Para o fabricante ou revenda do totem (Elgin, TAS ou Sunmi) |
|---|---|
| 1 ★ | A licença do Windows (ou o Android com Google Play) vem **instalada e inclusa** no preço? Qual versão exata, e até quando recebe atualização de segurança? |
| 2 ★ | A tela fica **em pé (1080 x 1920)**? Dá para girar no sistema sem perder o toque? |
| 3 ★ | O **Google Chrome** abre em tela cheia travada (modo quiosque) e **liga sozinho** quando o totem é ligado? |
| 4 ★ | Um **site aberto no Chrome** imprime na impressora interna **sem janela de confirmação** e com corte automático? Vocês já viram isso funcionar? |
| 5 ★ | Vocês aceitam um **teste de bancada** (ou devolução em 7 a 15 dias) com o nosso site antes de fecharmos? |
| 6 | A impressora interna é ligada por USB ou por porta serial? Qual marca e modelo? Qual o diâmetro da bobina? |
| 7 | Qual o preço do **pedestal de chão**, a altura final da tela e a altura da área de toque mais baixa? |
| 8 | Há **entrada de fone** (P2) e alto-falante? Dá para ligar um teclado tátil por USB? |
| 9 | Há tomada USB ou de energia no corpo para alimentar uma **Mercado Pago Point Pro 3**? A Point cabe no suporte de pin pad de vocês? |
| 10 | Dá para comprar **sem câmera** e sem reconhecimento facial? |
| 11 | Qual o número de **homologação na Anatel**? |
| 12 | Garantia: quantos meses, **na loja (on-site) ou por envio**? Quem atende em Juiz de Fora (MG) e em quanto tempo? Há aparelho reserva durante o conserto? |
| 13 | Dá para ter **8 GB de memória** (ou o processador i5, no PTB200)? Quanto muda o preço? |
| 14 | O vidro é temperado? Qual a proteção contra líquido e poeira? A tela aguenta uso o dia todo? |
| 15 | Há cobrança de mensalidade, software obrigatório ou bloqueio para instalar outro programa? |

| # | Para o Mercado Pago |
|---|---|
| 16 ★ | A **Point Pro 3 integrada pela API de Orders** aceita **vale-refeição e vale-alimentação** em modo PDV? Quais bandeiras (Alelo, VR, Ticket, Pluxee, Ben, Caju, Flash)? |
| 17 ★ | O **modo SELF_SERVICE** (autoatendimento) vai chegar ao Brasil? Quando? Enquanto não chega, como impedir o cliente de mexer no menu da maquininha? |
| 18 | Qual a **taxa do vale** por bandeira? |
| 19 | O que acontece se a internet cair no meio do pagamento? Como consultamos o resultado depois? |
| 20 | Quais as regras do comodato: troca por defeito, aparelho reserva e devolução? |

A lista completa para adquirentes, com 26 perguntas técnicas e de conferência, está em `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md`.

## O que ainda não está confirmado

| Ponto | Situação | O que fazer |
|---|---|---|
| Site imprimir na impressora interna sem janela | Nenhum fabricante confirma, nem no Windows nem no Android | Teste de bancada antes de pagar (pergunta 4) |
| Tela em pé no Elgin MK 21.5, no K2 e no JTZ270 | A ficha diz 1920 x 1080 sem orientação; só o PTB200 e o Aurola escrevem 1080 x 1920 | Pergunta 2 |
| Windows incluso no Elgin MK 21.5 | Anúncio lista como "opcional" | Exigir na nota (pergunta 1) |
| Preço do pedestal Elgin, do PTB200, do JTZ270 e do K2 no Brasil | Não publicado | Pedir orçamento |
| Sunmi K2 com Google vendido no Brasil, e onde comprar | Só revendedor do Reino Unido cita a versão com Google | Perguntar à Sunmi Brasil |
| Anatel do PTB200, do JTZ270, do K2 e do TCK22 | Não achado | Pergunta 11 |
| Garantia on-site da TAS e da Sunmi Brasil | Não publicada | Pergunta 12 |
| Vale em modo PDV integrado, por modelo | A API aceita `voucher_card`, mas não há confirmação por modelo | Pergunta 16; teste na loja |
| Ben, Caju e Flash na Point | Não aparecem nas páginas oficiais | Pergunta 16 |
| Modo SELF_SERVICE no Brasil | Só existe na documentação de Argentina, México e Chile | Pergunta 17 |
| Taxa do vale | Não publicada | Pergunta 18 |
| Encaixe da Point Smart 2 em suporte pronto | Nenhum anúncio confirma | Usar a Point Pro 3 no totem |
| Preço do suporte Pixmaq e venda avulsa | Loja não abriu | Perguntar à Pixmaq |
| Medidas exatas de alcance da NBR 9050 | Norma paga, não lida | Conferir com arquiteto ou com a norma |
| Entrada de fone nos totens | Nenhuma ficha cita | Pergunta 8 |
| Preços da Amazon, do Magalu, do Mercado Livre e da G-fire | Só vistos no resumo do buscador | Conferir na hora da compra |

## Todos os links num só lugar

| O quê | Link |
|---|---|
| Elgin MK 21.5 Windows (principal) | [KaBuM 1064372](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200) |
| TAS PTB200 (alternativa): ficha | [Simpress](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf); [Validcode](https://www.validcode.com.br/wp-content/uploads/2025/05/PTB200.pdf) |
| TAS (fabricante, orçamento) | [tasautoatendimento.com.br](https://www.tasautoatendimento.com.br/) |
| TAS JTZ270 (27"): ficha | [Validcode](https://www.validcode.com.br/wp-content/uploads/2025/05/JTZ270.pdf) |
| Sunmi K2: ficha e página | [ficha oficial](https://file.cdn.sunmi.com/newebsite/products/k2/specs/k2.pdf); [sunmi.com/k2](https://www.sunmi.com/en/k2) |
| Sunmi K2 com Google (códigos) | [POS Hardware UK](https://www.pos-hardware.co.uk/collections/all/products/sunmi-k2-wall-mounted-self-service-kiosk) |
| Sunmi Brasil (notícia da operação local) | [Teletime](https://teletime.com.br/26/06/2026/sunmi-brasil-tiago-cabral/) |
| Elgin MK15 Windows (balcão) | [KaBuM](https://www.kabum.com.br/produto/1065196/terminal-de-atendimento-elgin-mini-kiosk-mk-15-windows-15-6-46mkw1500200); [Extra](https://www.extra.com.br/terminal-compacto-elgin-mk15-156-quot-sso-j4125-46mkw1500200/p/1582518753) |
| Gertec (loja oficial; SK315) | [loja.gertec.com.br](https://loja.gertec.com.br/totem-de-autoatendimento-sk315/p); [Mercado Livre Gertec](https://www.mercadolivre.com.br/loja/gertec) |
| Elgin MK21 Android (evitar) | [KaBuM](https://www.kabum.com.br/produto/1085643/terminal-de-auto-atendimento-elgin-mk21-21-5-android-pin-pad) |
| TCK22A/TCK22AR (evitar) | [KaBuM](https://www.kabum.com.br/produto/1020408/totem-autoatendimento-21-5-android-13-wifi-impressora-leitor-mesa-parede-tck22ar); [Amazon](https://www.amazon.com.br/Totem-Terminal-Atendimento-TCK22A-Android/dp/B0DPNFGN61); [G-fire](https://www.gfire.com.br/totem) |
| Aurola e Megaview (evitar) | [Aurola](https://totem.aurola.com.br/products/totem-autoatendimento-digital-21-5); [KaBuM Megaview](https://www.kabum.com.br/produto/999288/totem-21-kiosk-i3-8-8gb-ssd-256-wifi-scan-e-impressora-megaview) |
| PDV de caixa (não usar como totem) | [Elgin M10 Pro, Magalu](https://www.magazineluiza.com.br/mini-pdv-posgo-android-101-polegadas-m10pro-elgin/p/kjj5gdehbe/pi/pdvv/); [Tanca TPT-900, KaBuM](https://www.kabum.com.br/produto/728592/all-in-one-tanca-touch-screen-tpt-900-impressora-006966) |
| Point Pro 3 e Point Smart 2 (loja oficial) | [Point Pro 3](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-pro-3); [Point Smart 2](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point/point-smart); [todas as Point](https://www.mercadopago.com.br/ferramentas-para-vender/maquininhas-point) |
| Documentação da integração Point | [visão geral](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview); [configurar terminal](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal); [impressões](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-printing) |
| Vale na Point (guia) | [blog Mercado Pago](https://www.mercadopago.com.br/blog/como-aceitar-vale-alimentacao-point) |
| Suporte Point Pro 3 (Pixmaq) | [Pixmaq](https://pixmaq.com.br/pagamento_maquina_cartao_vending_machine); [manual](https://pixmaq.com.br/manual/downloads/Furacao_Suporte_Point_Pro_3.pdf) |
| Tablets do piloto | [Galaxy Tab A11+](https://www.kabum.com.br/produto/994395); [Redmi Pad 2](https://www.kabum.com.br/produto/1061673); [Lenovo Idea Tab](https://www.kabum.com.br/produto/1085853); [Positivo Vision Tab 11](https://www.kabum.com.br/produto/1026064) |
| Pedestais para tablet | [Ajsom](https://www.ajsom.com.br/produtos/pedestal-antifurto-para-tablet-ipad-e-samsung-suporte-de-chao-ajustavel-para-lojas-pdv-autoatendimento-e-quiosques-4yg5c); [Fóton](https://foton.com.br/loja/ttah18-totem-tablet-posicao-horizontal/); [Savion](https://acrilico.savion.com.br/totem-em-acrilico-para-tablet-e-ipad-de-9-a-10-1-polegadas-savion-acrilicos); [CKS Totem](https://www.ckstotem.com.br/product-page/totem-para-tablet) |
| Impressoras de rede 80 mm (caixa ou cozinha) | [Elgin i9 Full 2](https://www.kabum.com.br/produto/1074765); [Elgin i8](https://www.kabum.com.br/produto/579596); [Bematech MP-4200 HS](https://www.kabum.com.br/produto/519107); [Epson TM-T20X-II](https://www.kabum.com.br/produto/931256) |
| Rede e energia | [Switch TP-Link](https://www.kabum.com.br/produto/568560); [Cabo USB-C 3 m](https://www.kabum.com.br/produto/1032086) |
| Travar o navegador (quiosque) | [Google, dispositivos dedicados](https://developers.google.com/android/management/policies/dedicated-devices); [Fully Kiosk](https://www.fully-kiosk.com/en/) |
| Acessibilidade | [PL 6997/25, Câmara](https://www.camara.leg.br/noticias/1318323-comissao-aprova-exigencia-de-recursos-de-acessibilidade-em-totens-de-autoatendimento); [NBR 9050, Canoas](https://canoas.rs.gov.br/norma-abnt-nbr-9050-2015-emenda-1-2020) |

## Conclusão

A pesquisa inverteu a ordem natural da compra. Quem compra totem costuma escolher pela tela e pelo preço, e depois descobre se o software roda. Para a E-MOTION, que tem sistema próprio aberto no navegador, a ordem certa é a contrária: primeiro provar que o site **trava em tela cheia, imprime sem perguntar e conversa com a Point**, e só depois escolher o corpo. Por isso o Windows ganha de aparelhos Android mais modernos e até mais bonitos. Não é a melhor tecnologia em geral, mas é a que deixa menos coisa para inventar. E por isso a cláusula mais valiosa da compra não é desconto: é o **teste de bancada com devolução**.

A segunda lição é que o gargalo do totem de alto padrão no Brasil, hoje, está no pagamento, e não no aparelho. A maquininha certa custa R$ 109,90. Mas o modo de autoatendimento do Mercado Pago ainda não chegou ao país, e a lista de vales depende do modelo. Um piloto de R$ 3 mil, com as duas Point e os vales credenciados, responde no balcão às perguntas que nenhuma ficha técnica responde. Feito o piloto, a compra de R$ 10 mil deixa de ser aposta.
