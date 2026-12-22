# Totem de alto padrão no Brasil: hardware, pagamento presencial e regras (fiscal, acessibilidade, LGPD)

Pesquisa feita em 22/12/2026. Contexto da empresa: Juiz de Fora (MG), portanto NFC-e pelas regras da SEF/MG (SAT/MFE não se aplica a MG). Tudo o que não tem fonte está em "Lacunas". Itens com data antiga estão marcados.

## 1. Hardware: fabricantes, modelos e especificações de totens vendidos no Brasil

### Conclusão
O mercado nacional se divide em (a) totens Android compactos "tudo em um" com impressora e leitor (Gertec SK210/SK315, PagTotem do PagBank) e (b) totens de tela grande, 21,5" a 27", Android ou Windows, com impressora de 80 mm e suporte para pinpad (Elgin MK21, Simpress PTB200, Sunmi K2 24"). Nenhum totem traz o pagamento com cartão "embutido" sem um terminal certificado (pinpad ou POS) e a homologação da adquirente.

### Achados com fonte
- **Gertec SK210 (ficha oficial):** tela 10,1" 1280x800, Cortex A53 OctaCore 2,0 GHz, Android 13, impressora térmica de 60 mm, scanner 1D/2D, câmera 5 MP, Wi-Fi, 4G, Bluetooth 5.0, 429,5 x 190,2 x 79,7 mm, garantia 12 meses — [Gertec, ficha SK210](https://www.gertec.com.br/wp-content/uploads/2024/07/SK210-1.pdf); versão de 2025 da ficha em [Gertec SK210 (2025)](https://www.gertec.com.br/wp-content/uploads/2025/03/SK210.pdf). Variante com NFC vendida na loja oficial — [Loja Gertec SK210 NFC](https://loja.gertec.com.br/totem-de-autoatendimento-smart-sk210-nfc-gms/p).
- **Gertec SK315 (mais novo):** Android 15 com GMS, OctaCore 2,0 GHz, até 4 GB RAM/64 GB; versão de 3 GB com NFC integrado, impressora, sinalizador luminoso e câmera 5 MP com reconhecimento facial — [Loja Gertec SK315](https://loja.gertec.com.br/totem-de-autoatendimento-sk315/p); [SK315 3GB](https://loja.gertec.com.br/totem-de-autoatendimento-sk315-3gb/p).
- Conflito: um blog de revenda diz que o SK210 tem tela de 21,5"; a ficha do fabricante diz 10,1" — [Zip Automação (blog)](https://blog.zipautomacao.com.br/totem-de-autoatendimento-em-restaurantes/) contradito por [Gertec](https://www.gertec.com.br/wp-content/uploads/2024/07/SK210-1.pdf). Vale a ficha do fabricante.
- **Elgin MK21 (21,5", Android, com pinpad):** anunciado com tela de 21,5", impressora de cupom, leitor de código de barras e pinpad incluído (aparecia esgotado) — [KaBuM, Elgin MK21 Android](https://www.kabum.com.br/produto/1085643/terminal-de-auto-atendimento-elgin-mk21-21-5-android-pin-pad).
- **Elgin MK 21,5" Windows:** tela Full HD capacitiva de 21,5" e impressora que aceita bobina de 43 a 80 mm — [KaBuM, Elgin MK 21,5 Windows](https://www.kabum.com.br/produto/1064372/terminal-de-atendimento-elgin-mk-21-5-windows-21-5-46tkw2100200).
- **Elgin linha compacta:** MK15 (15,6", Android, impressora com guilhotina) — [Casas Bahia, MK15](https://www.casasbahia.com.br/terminal-compacto-elgin-mk15-156-quot-android-46mkt1500221/p/1581093166); MK11 (11,6") — [Ponto Frio, MK11](https://www.pontofrio.com.br/terminal-compacto-elgin-mk11-116-quot-android-46mkt1100111/p/1582519223); MK156 (15,6" Full HD, impressora integrada, 5,5 kg, 240 x 210 x 580 mm, suporte para pinpad incluso, "não acompanha sistema de autoatendimento"), anunciado de R$ 5.499 a R$ 7.565 — [i9 Automação, Elgin MK156](https://www.i9automacaocomercial.com.br/totem-de-autoatendimento-elgin-mk156-touch-screen-15-6/).
- **Bematech hoje é Elgin:** a TOTVS vendeu a Bematech Hardware à Elgin por R$ 25 milhões em maio de 2019 (tinha comprado em 2015 por R$ 550 milhões) — [Convergência Digital](https://convergenciadigital.com.br/mercado/totvs-desiste-de-hardware-e-vende-unidade-da-bematech-para-a-elgin); [Baguete, 10/05/2019](https://www.baguete.com.br/noticias/10/05/2019/totvs-vende-bematech-para-elgin).
- **Simpress PTB200:** catálogo de totem de 21" e 27" (agosto de 2025) — [Simpress, catálogo PTB200](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf) (especificações detalhadas não extraídas).
- **Sunmi K2 (24"):** Qualcomm octa-core até 2,7 GHz, 6 GB RAM/128 GB, tela Full HD 24" com 10 pontos de toque, impressora térmica Seiko 80/58 mm com corte automático, montagem em piso ou parede; para aceitar cartão precisa combinar com um terminal da série P da Sunmi — [Sunmi K2 (oficial)](https://www.sunmi.com/en/k2); [catálogo de quiosques Sunmi](https://file.cdn.sunmi.com/newebsite/support/material/data/kiosk-en-new.pdf). A Sunmi anunciou subsidiária própria no Brasil (CEO Tiago Cabral) com manufatura, engenharia e suporte locais — [Teletime, 26/06/2026](https://teletime.com.br/26/06/2026/sunmi-brasil-tiago-cabral/).
- **PagBank PagTotem:** totem Android com leitor de pagamento integrado, impressora, câmera frontal (reconhecimento facial), scanner de QR, alto-falantes, Wi-Fi; aceita débito, crédito, voucher, Pix, QR e aproximação; o post não informa API para sistema de terceiros nem preço (post de 21/06/2022, atualizado 21/02/2024) — [Blog PagBank, PagTotem](https://blog.pagbank.com.br/conheca-o-pagtotem).
- **Ingenico (pagamento não assistido):** catálogo brasileiro de janeiro de 2025 lista as famílias "Self All-in-One" (Tetra), "Axium SX" (Android), "Auto Modular" (com teclado físico) e "leitores abertos"; venda via parceiros (VARs, integradores, PSPs, programa PartnerIN) — [Ingenico, Self service BR (jan/2025)](https://ingenico.com/sites/default/files/resource-document/2025-03/BR-Self%20service-PT%20-JAN25.pdf).
- **Pinpad Gertec PPC930:** pinpad para TEF; o uso "requer habilitação pelas redes adquirentes, soluções TEF ou cooperativas"; um documento TOTVS diz que Pix por QR foi homologado no PPC930 numa integração específica — [Gertec PPC930 (ficha)](https://www.gertec.com.br/wp-content/uploads/2025/08/PPC930-1.pdf); [KaBuM PPC930](https://www.kabum.com.br/produto/629553/pin-pad-gertec-ppc930-v5-usb-tecnologia-nfc-preto-e-fume-705-0003-5); [TOTVS TDN](https://tdn.totvs.com/x/gdKZPw).
- Tanca: um blog de revenda cita um "TTC-1000" de 19" com scanner e impressora, sem ficha oficial — [Zip Automação (blog)](https://blog.zipautomacao.com.br/totem-de-autoatendimento-em-restaurantes/). Não confirmado.

### Inferências
- Para "alto padrão" num restaurante, o formato mais citado é tela de 21,5" a 24" em pé (piso) ou de parede, com impressora de 80 mm e suporte para pinpad ou POS; os compactos de 10" a 15" servem como balcão.
- Como o ERP é próprio (web), um totem Android com navegador em modo quiosque ou app próprio é o caminho natural; Windows só se a solução TEF escolhida exigir.

### Lacunas
- Não encontrado: fichas oficiais da Elgin (só anúncios de varejo), da Tanca, da Positivo (totem) e da Itautec/Diebold para food service; preços oficiais de 21,5"/24"/32".
- Não encontrado: modelos para área externa (IP, brilho alto) específicos para restaurante no Brasil.
- Não encontrado: distribuidor brasileiro oficial do Sunmi K2 e se ele tem homologação Anatel.

### Contexto de mercado (food service)
- Água Doce instala totens nas unidades Express (mar/2026) — [Mercado & Consumo](https://mercadoeconsumo.com.br/09/03/2026/noticias/agua-doce-aposta-em-totens-de-autoatendimento-para-reduzir-tempo-nas-filas/amp/).
- Pesquisa Abrasel/99Food: 69% dos estabelecimentos não usam sistema para organizar a produção — [Central do Varejo](https://centraldovarejo.com.br/foodtech-avanca-no-delivery-mas-cozinha-dos-restaurantes-segue-sem-sistema/).
- Relatório Sebrae-SP sobre totens de autoatendimento (nov/2023, antigo) — [Sebrae-SP](https://datasebrae.com.br/wp-content/uploads/2023/11/Sebrae-SP_Totens-de-Autoatendimento_Relatorio.pdf).
- Não encontrado: número da Abrasel de adoção de totens em 2025-2026.

## 2. Cartão no totem: TEF com pinpad certificado vs. SmartPOS / terminal integrado pela nuvem

### Conclusão
Há três caminhos documentados: (1) **TEF** (SiTef, PayGo, Auttar etc.) com pinpad homologado ligado ao totem; (2) **terminal da adquirente comandado pela nuvem** (Mercado Pago Point com API de Orders; Cielo Conecta; Stone Connect), em que o ERP cria a cobrança e o terminal ao lado do totem a recebe; (3) **app no SmartPOS** (Stone deeplink, PagBank PlugPag). Só Mercado Pago e Cielo têm documentação pública e oficial que cita autoatendimento/totem; Stone, Rede e Getnet exigem parceria e não têm documentação pública de totem encontrada.

### Achados com fonte
- **Mercado Pago Point (API de Orders):** o ERP cria a order na "API unificada", o terminal Point a recebe e o sistema "recebe a notificação sobre o status do pagamento"; terminais: Point Smart 1, Point Smart 2, Point Pro 2 e Point Pro 3; aceita débito, crédito, pré-pago (chip, NFC, tarja), vale-refeição/alimentação e "QR Code e Pix" — [Mercado Pago, visão geral Point](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview).
- Mercado Pago, estados e cancelamento: order `created` (cancela por API, síncrono) e `at_terminal` (cancelamento assíncrono, HTTP 202, header `x-allow-cancelable-status`, só Point Smart 1 e 2); "considere a order cancelada somente após receber a confirmação por meio das notificações Webhooks" — [Mercado Pago, processamento de pagamentos](https://www.mercadopago.com.br/developers/pt/docs/mp-point/payment-processing). Endpoints de referência — [Mercado Pago, referência Point](https://www.mercadopago.com.br/developers/pt/reference/in-person-payments/point/overview); configurar terminal (modo PDV) — [Mercado Pago, configurar terminal](https://www.mercadopago.com.br/developers/pt/docs/mp-point/configure-terminal).
- Mercado Pago, modo SELF_SERVICE (autoatendimento com senha de restrição): aparece no resumo do buscador sobre a documentação oficial, mas **não foi confirmado** na leitura das páginas de visão geral e de processamento, que citam só o modo PDV — [Mercado Pago, visão geral](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview). A API legada (Point Smart) será descontinuada; quem integra agora deve usar a API de Orders — [Mercado Pago, legado](https://www.mercadopago.com.br/developers/pt/docs/mp-point-legacy/overview).
- **Cielo Conecta:** caso de uso oficial "Varejo, autoatendimento (totem)": o "terminal ou Pin Pad é acionado pelo sistema do totem"; pinpad precisa de "versão 2.12 Abecs ou superior", mapa de chaves com posição da Cielo e DUKPT 3DES; "para uso em produção, o terminal precisa estar homologado com a Cielo"; fora da lista da Cielo, o integrador paga certificação de bandeiras em laboratório; terminal precisa ter "certificações PCI, L1/L2 válidas"; exige equipe de desenvolvimento ou software house. Aviso: o portal antigo "não é atualizado desde 24/06/2026"; documentação nova em docs.cielo.com.br — [Cielo, manual Cielo Conecta](https://developercielo.github.io/manual/cielo-conecta).
- **Stone Connect 2.0:** o portal tem seções de fluxos transacionais, autenticação e "retorno via webhook", mas a página aberta era só modelo — [Stone Connect (referência)](https://connect-stone.stone.com.br/reference/getting-started-with-your-api). Acesso ao Connect por time de parcerias (fonte de terceiros) — [API Evangelist, Stone](https://providers.apievangelist.com/providers/stone-co/). No SmartPOS, a Stone descreve integração por deeplink ("tipo de pagamento e valor e nós retornamos se o pagamento foi efetuado") — [Stone, API e SDK](https://conteudo.stone.com.br/api-sdk-como-utilizar/). Relato de desenvolvedor: comportamento real do Positivo D400 diferente dos exemplos; backend deve ser a fonte da verdade — [TabNews](https://www.tabnews.com.br/codevjuan/desenvolvendo-um-app-android-para-uma-maquininha-stone-o-que-parecia-simples-acabou-dando-um-trabalho-interessante).
- **Rede:** o "Smart TEF" em POS Rede é solução de terceiro (ConnectPlug), renomeado "CPlug Pay" a pedido da Rede; apps entram pela Rede Store — [CPlug, manual Rede](https://manual.cplug.com.br/books/adquirente-rede/page/smart-tef/export/pdf); [Alterdata](https://ajuda.alterdata.com.br/isxpu/instalar-pdvup-na-smartpos-227601123.html).
- **Getnet:** a página de parcerias lista "Solução TEF" e homologação da Auttar (TEF e conciliador); não cita modo quiosque nem SDK; a antiga página "POS Digital" (que mencionava modo quiosque) hoje redireciona — [Getnet, parcerias](https://www.getnet.net/br/parcerias).
- **PagBank:** SDK oficial (PlugPag Service Wrapper) para apps Android na Moderninha Smart — [GitHub PagSeguro](https://github.com/pagseguro/pagseguro-sdk-plugpagservicewrapper); PlugPag compatível com Windows e Android (post antigo) — [Blog PagBank, PlugPag](https://blog.pagbank.com.br/plugpag-solucao-simplificada-automacao-comercial).
- **TEF:** SiTef (Software Express) tem SDK CliSiTef e emulador SitDemo para homologação; homologação exige envio de arquivo .dmp das transações à Software Express (relato de fórum) — [ACBr, CliSiTef autoatendimento](https://www.projetoacbr.com.br/forum/topic/39273-clisitef-autoatendimento/); [ACBr, arquivos TEF](https://www.projetoacbr.com.br/forum/files/category/66-acbr-tef/). PayGo comprou a Setis e integra o grupo C6 — [Machado Meyer](https://www.machadomeyer.com.br/pt/imprensa-ij/paygo-se-expande-en-brasil-con-la-compra-de-setis). Pinpads "devem estar compatíveis com a adquirente escolhida", pois cada adquirente atualiza a criptografia no firmware — [TOTVS TDN](https://tdn.totvs.com/x/D55n).
- **PCI (oficial PCI SSC):** o padrão PTS POI cobre terminais não assistidos (UPT) e EPPs para integração — [PCI SSC, PTS POI](https://www.pcisecuritystandards.org/standards/pts-point-of-interaction-poi/). Terminal aprovado no PTS **não reduz sozinho** o escopo PCI DSS; qualquer interação do terminal com o ambiente do lojista entra no escopo; redução vem de terminal SRED dentro de solução P2PE listada; PCI DSS não exige PTS, mas bandeiras exigem — [PCI SSC, FAQ terminais](https://www.pcisecuritystandards.org/faq/articles/Frequently_Asked_Question/How-should-payment-terminals-be-considered-during-a-PCI-DSS-assessment). PTS POI v7.0 em maio de 2025 e aprovações v5 estendidas até 30/04/2027 (fonte secundária) — [nhimg.org](https://nhimg.org/pci-pts-poi-device-security-guide).

### Inferências
- Com terminal da adquirente comandado pela nuvem (Mercado Pago Orders, Cielo Conecta, Stone Connect), o dado do cartão fica só no terminal certificado; o ERP só envia valor e recebe o resultado, o que deixa o escopo PCI do ERP mínimo (mesmo assim, o FAQ da PCI SSC lembra que a ligação do terminal ao ambiente entra no escopo).
- Para o RC do projeto ("pedido pago só vai à cozinha com confirmação autenticada do provedor"), o modelo order + webhook + consulta de status (Mercado Pago) encaixa direto; o deeplink no SmartPOS devolve o resultado ao app local, então o ERP precisa reconciliar no servidor.

### Lacunas
- Não encontrado: documentação pública e oficial de autoatendimento da Stone, Rede, Getnet e SafraPay; conteúdo do novo portal docs.cielo.com.br/conecta.
- Não confirmado: modo SELF_SERVICE do Mercado Pago (texto exato e se exige terminal específico).
- Não encontrado: lista oficial de pinpads homologados por adquirente nem página oficial da ABECS com requisitos de pinpad para totem.

## 3. Pix no totem

### Conclusão
O padrão é QR Code **dinâmico** (cobrança imediata da API Pix) mostrado na tela, com confirmação por webhook do PSP; o Banco Central regula isso no Manual de Padrões para Iniciação do Pix. Pix por aproximação (NFC) existe desde fevereiro de 2025 e, desde 01/10/2026, não tem mais o teto de R$ 500 por transação.

### Achados com fonte
- O Manual de Padrões para Iniciação do Pix tem seção de "QR Code dinâmico" e "QR Code Dinâmico na API Pix", com casos de pagamento imediato e com vencimento — [BCB, Manual de Padrões para Iniciação do Pix](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf); versão candidata 2.11 — [BCB, versão 2.11 rc](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/versoes_futuras/II_ManualdePadroesparaIniciacaodoPix-versao2-11-rc.pdf). IN BCB 630/2025 divulgou a versão 2.8.2 e alterou seções do QR dinâmico — [LegisWeb, IN BCB 630/2025](https://www.legisweb.com.br/legislacao/?id=479303).
- A API Pix padronizada tem endpoints de "location" do payload e de configurar/consultar/desvincular webhook (layout de banco, fonte secundária) — [Bradesco, Layout API Pix](https://wspf.banco.bradesco/wsValidadorUniversal/Content/Pdf/Layout_API_PIX.pdf). Requisitos mínimos de experiência do usuário — [BCB, Requisitos Mínimos v7.4](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/versoes_futuras/IV_RequisitosMinimosparaExperienciadoUsuario-versao7-4.pdf).
- Pix por aproximação: lançado em fevereiro de 2025, NFC, regulado pela Resolução BCB nº 482 de 05/06/2025 — [Exame](https://exame.com/tecnologia/examelab/pix-automatico-e-pix-por-aproximacao-como-funcionam-e-como-usar/). Fim do teto de R$ 500 a partir de 01/10/2026 pela IN BCB 746/2026 — [Agência Brasil, set/2026](https://agenciabrasil.ebc.com.br/economia/noticia/2026-09/pix-por-aproximacao-deixa-de-ter-teto-de-r-500-partir-desta-quinta); [Tecnoblog](https://tecnoblog.net/noticias/pix-por-aproximacao-nao-tera-mais-limite-de-r-500-por-transacao/). Datas de publicação da IN divergem entre veículos (16 a 18/06/2026).
- Pix Automático (recorrente) disponível desde 16/06/2025 — [BCB, Voto 68/2025](https://normativos.bcb.gov.br/Votos/BCB/202568/Voto_do_BC_68_2025.pdf) (pouco relevante para totem).
- Terminais de adquirente também cobram Pix: Mercado Pago Point aceita "QR Code e Pix" — [Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/mp-point/overview); PagTotem aceita Pix e aproximação — [Blog PagBank](https://blog.pagbank.com.br/conheca-o-pagtotem); TEF PayGo ativa Pix com C6, Itaú, Cielo, Sicoob, Sipag e Sicredi (fórum, pode estar desatualizado) — [ACBr](https://www.projetoacbr.com.br/forum/files/category/66-acbr-tef/).

### Inferências
- Duas opções para Pix no totem: (a) QR dinâmico gerado pelo ERP via API Pix do banco/PSP e mostrado na tela grande (melhor experiência visual, webhook direto no ERP); (b) Pix no terminal da adquirente (um só fornecedor e uma só conciliação). Pix por aproximação depende de o terminal/adquirente suportar.

### Lacunas
- Não encontrado: lista oficial de adquirentes/terminais com Pix por aproximação habilitado em totem.
- Não lido: texto integral da Resolução BCB 482/2025 e da IN 746/2026 no site do BCB.

## 4. Fiscal: NFC-e emitida pelo totem (MG)

### Conclusão
Em MG a NFC-e segue o Anexo V do RICMS/2023 (Decreto 48.589/2023) e o Ajuste SINIEF 19/16. O DANFE NFC-e pode, por opção do consumidor, ser substituído por envio eletrônico ou da chave de acesso, ou impresso em forma resumida; CPF só é obrigatório em venda a partir de R$ 10.000 ou entrega em domicílio, ou quando o cliente pedir. A impressão é em impressora comum (não fiscal), o que permite a impressora térmica do totem.

### Achados com fonte
- Base: Ajuste SINIEF 19/2016, cláusula décima (DANFE-NFC-e conforme o Manual de Especificações Técnicas do DANFE-NFC-e e QR Code) — [Estratégia Concursos, resumo do Ajuste 19/16](https://www.estrategiaconcursos.com.br/blog/ajuste-sinief-19-2016-nfce-2/) (fonte secundária; texto oficial no Confaz não lido).
- MG, Resolução SEF 5.874/2025: NFC-e também segue o Anexo V do Decreto 48.589/2023 e o Ajuste SINIEF 19/16 (art. 1º, par. único); CSC garante autoria e autenticidade do DANFE (art. 4º, §2º); dispensa para ME com receita até R$ 120 mil — [SEF/MG, Resolução 5.874/2025](https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/resolucoes/2025/rr5874_2025.html).
- MG, Anexo V do RICMS/2023 (consolidado, atualizado até Decreto 49.261 de 21/07/2026) — [SEF/MG, Anexo V parte 2](https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/ricms_2023_seco/anexov2023_2.html):
  - art. 39, §1º: DANFE só depois da Autorização de Uso;
  - art. 39, §2º, I, "a": por opção do adquirente, impressão substituída "pelo envio em formato eletrônico ou pelo envio da chave de acesso"; "b": consulta em programa de cidadania fiscal se o adquirente informar o CPF; II: DANFE "de forma resumida, sem identificação detalhada das mercadorias";
  - art. 37: emitente dispensado de enviar o XML, salvo pedido do consumidor antes da emissão;
  - art. 29, VIII: identificação do destinatário obrigatória em operação de R$ 10.000 ou mais, quando o adquirente pedir, ou com entrega em domicílio (com endereço); §2º: por CPF ou CNPJ;
  - art. 42 e 43: contingência sem autorização prévia, mensagem "Emitida em Contingência - Pendente de Autorização", uma via à disposição do Fisco, transmissão até o primeiro dia útil seguinte.
  - O art. 39, §2º, I foi alterado pelo Decreto 48.927/2024 — [SEF/MG, Decreto 48.927/2024](https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/decretos/2024/d48927_2024.html).
- MG: impressão da NFC-e feita pelo aplicativo do contribuinte em impressora comum (não fiscal) — [Governo de MG, serviço NFC-e](https://www.mg.gov.br/servico/obter-nota-fiscal-eletronica-de-consumidor-eletronica-nfc-e).
- QR Code no DANFE serve para o consumidor consultar o documento; legibilidade mínima de seis meses — [SEFAZ-RJ, Manual NFC-e](https://portal.fazenda.rj.gov.br/dfe/wp-content/uploads/sites/17/2023/01/DF-e_NFC-e.pdf) (outro estado, só referência).

### Inferências
- No totem dá para oferecer: "receber a nota por e-mail/WhatsApp ou QR na tela" (substitui a impressão, por opção do cliente) ou "imprimir resumida"; o campo CPF fica opcional, salvo delivery/entrega.
- A emissão deve ficar no servidor do ERP (não no totem), e o totem só exibe/imprime; a contingência precisa de numeração separada.

### Lacunas
- Não lido: texto oficial do Ajuste SINIEF 19/16 no Confaz e o Manual do DANFE NFC-e vigente; regras de SAT (SP) e MFE (CE) não pesquisadas a fundo por não se aplicarem a MG.
- Não verificado: Ajuste SINIEF 12/2026 (citado por fonte gaúcha, sobre CNPJ do destinatário) — [Receita RS, dúvidas NFC-e](https://atendimento.receita.rs.gov.br/duvidas-gerais-nfc-e).

## 5. Acessibilidade em totens

### Conclusão
Hoje não há lei federal específica para totem de autoatendimento fora de banco: valem os princípios gerais da Lei Brasileira de Inclusão (acessibilidade, desenho universal, atendimento prioritário com recursos tecnológicos) e a NBR 9050 para alcance. A NBR 15250:2005 é para caixa bancário, mas é usada como referência por leis locais. O PL 6997/25, aprovado em comissão em 10-11/11/2026, quer obrigar ao menos um totem acessível por estabelecimento aberto ao público (áudio guiado, fone, teclado tátil etc.), mas ainda não é lei.

### Achados com fonte
- LBI (Lei 13.146/2015): art. 3º, I (acessibilidade com "segurança e autonomia" a equipamentos e serviços abertos ao público), II (desenho universal), III (tecnologia assistiva); art. 9º, III ("recursos, tanto humanos quanto tecnológicos, que garantam atendimento em igualdade de condições") e V (comunicação acessível); art. 55 (equipamentos abertos ao público seguem desenho universal); art. 57 (edificações existentes acessíveis "em todas as suas dependências e serviços"); art. 63 (sites); art. 69 (informação acessível ao consumidor). Nenhum artigo cita "autoatendimento" — [Planalto, Lei 13.146/2015](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13146.htm).
- **PL 6997/25** (dep. Duda Ramos; relatora Clarissa Tércio): aprovado substitutivo na Comissão de Defesa dos Direitos das Pessoas com Deficiência (notícia de 11/11/2026); ao menos um equipamento acessível por estabelecimento público ou privado de acesso ao público; exige áudio guiado com botão, entrada de fone, teclado físico com identificação tátil, sinalização tátil, contraste ajustável, comando para modo acessível, estrutura para cadeirante e baixa estatura; manutenção e reparo imediato; penalidades: advertência, multa, interdição do equipamento; segue para CCJ (conclusivo) e Senado — [Câmara, comissão aprova](https://www.camara.leg.br/noticias/1318323-comissao-aprova-exigencia-de-recursos-de-acessibilidade-em-totens-de-autoatendimento); [Câmara, projeto](https://www.camara.leg.br/noticias/1318321-projeto-torna-obrigatorios-recursos-de-acessibilidade-em-totens-de-autoatendimento).
- NBR 15250:2005 "Acessibilidade em caixa de autoatendimento bancário" — [Câmara, normas ABNT](https://www2.camara.leg.br/a-camara/estruturaadm/gestao-na-camara-dos-deputados/responsabilidade-social-e-ambiental/acessibilidade/normas-da-abnt-1); texto (2005) — [MPRJ, NBR 15250](https://www.mprj.mp.br/documents/20184/74453/nbr_15250_2005_caixa_auto_atendimento.pdf). Lei de Roraima 1.530/2021 exige ao menos um terminal adaptado conforme a norma — [LegisWeb](https://www.legisweb.com.br/legislacao/?id=422097).
- NBR 9050 (2015, emenda 1 de 2020): itens 4.6.1 (alcance manual) e 4.6.9 (altura de comandos e controles), com figuras de alcance frontal para pessoa em pé, sentada e em cadeira de rodas — [Canoas, NBR 9050:2015 Emenda 1:2020](https://canoas.rs.gov.br/norma-abnt-nbr-9050-2015-emenda-1-2020).

### Inferências
- Para "alto padrão" e para ficar à frente do PL 6997/25: ao menos um totem com área de toque ao alcance de cadeirante, modo acessível com um toque, áudio guiado com saída de fone, contraste/tamanho de letra ajustável e um teclado ou botões táteis; e sempre a alternativa de pedir no caixa.

### Lacunas
- Não confirmado: valores exatos de altura (ex.: faixa 0,40 m a 1,20 m) da NBR 9050:2020; texto pago da ABNT não acessado.
- Não verificado: Lei nº 13.367 de 18/05/2026 (esfera e teor) citada num resultado — [Taxes Brasil](https://taxesbrasil.com.br/boletins-diarios/lei-n-13-367-de-18-de-maio-de-2026/).
- Não pesquisado: lei municipal de Juiz de Fora ou estadual de MG sobre totens acessíveis.

## 6. LGPD no totem (câmera, CPF, fidelidade)

### Conclusão
Biometria (reconhecimento facial) é dado pessoal sensível e exige base legal do art. 11 da LGPD; a ANPD tratou o tema em tomada de subsídios em 2025 e já suspendeu um uso de reconhecimento facial (Paraná, 2025). Para totem de restaurante, o mais seguro é não usar reconhecimento facial e pedir CPF só quando o cliente quiser (nota/fidelidade).

### Achados com fonte
- Dados biométricos são sensíveis (LGPD art. 5º, II) e as hipóteses de tratamento estão no art. 11 — [ANPD, Nota Técnica 23/2025](https://www.gov.br/anpd/pt-br/acesso-a-informacao/participacao-social/outras-acoes/ts-01-2025/nota-tecnica-no-23-2025-con1-cgn-anpd.pdf); tomada de subsídios sobre dados biométricos — [Participa + Brasil, TS dados biométricos](https://www.gov.br/participamaisbrasil/ts-dados-biometricos).
- ANPD e reconhecimento facial em escolas do Paraná (2025) — [ANPD, Nota Técnica 4](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/documentos-tecnicos-orientativos/nota_tecnica_4_versao_publica-educacao_parana.pdf/@@display-file/file).
- Artigo (maio/2026) diz que o Radar Tecnológico da ANPD sobre biometria aponta irrevogabilidade, desvio de finalidade, viés, e pede teste de acurácia e prazo de retenção no varejo — [Migalhas](https://www.migalhas.com.br/depeso/447652/reconhecimento-facial-no-varejo-e-os-limites-juridicos-da-vigilancia) (fonte secundária).
- Totens à venda já vêm com câmera de reconhecimento facial (Gertec SK315, PagTotem) — [Gertec SK315 3GB](https://loja.gertec.com.br/totem-de-autoatendimento-sk315-3gb/p); [Blog PagBank](https://blog.pagbank.com.br/conheca-o-pagtotem).
- CPF na NFC-e em MG só obrigatório em casos específicos (art. 29, VIII do Anexo V) — [SEF/MG, Anexo V](https://www.fazenda.mg.gov.br/empresas/legislacao_tributaria/ricms_2023_seco/anexov2023_2.html).

### Inferências
- Se o totem tiver câmera, desligar o reconhecimento facial ou usá-la só para leitura de QR; CPF e telefone para fidelidade com consentimento claro na tela, finalidade e prazo; aviso de privacidade acessível no próprio totem.

### Lacunas
- Não encontrado: guia final publicado da ANPD sobre biometria no varejo (só tomada de subsídios e notas técnicas).
