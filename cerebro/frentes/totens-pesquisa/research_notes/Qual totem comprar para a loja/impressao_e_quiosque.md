# Impressão no papel térmico interno e travamento em quiosque: site Next.js no Chrome de um totem Android (situação em dez/2026)

Legenda usada nestas notas:
- **documentado** = está na documentação do fabricante, do Google ou do Chrome.
- **relato de terceiros** = aparece em módulos, anúncios ou fóruns de terceiros.
- **não confirmado** = dedução minha a partir de fontes, sem teste nem relato direto.

## 1. Caminhos para imprimir a partir do navegador: qual funciona no Android

### Takeaway
No Android, o `window.print()` do Chrome **não** é um caminho confiável para a impressora térmica interna: nenhuma marca pesquisada documenta um plugin do serviço de impressão do Android para ela. Os caminhos que funcionam são: (a) um serviço local do fabricante que o site chama por WebSocket em `localhost` (a Sunmi documenta isso com o app "JS USDK"); (b) um navegador de quiosque com ponte JavaScript (Fully Kiosk); (c) WebUSB, quando a impressora interna aparece ao Android como dispositivo USB; (d) impressora de rede (Ethernet, ESC/POS) acionada pelo servidor. Web Serial por cabo ainda não funciona no Android.

### Cited Findings
**(1) `window.print()` e o serviço de impressão do Android**
- O Chrome (API Web Printing, `navigator.printing`) respondeu "No" para Android no pedido de lançamento. Não há API web no Android para imprimir sem a caixa de diálogo do sistema. — [Intent to Ship: Web Printing API (blink-dev)](https://groups.google.com/a/chromium.org/g/blink-dev/c/6MmqQj3mzcY/m/QvgBDBytAwAJ)
- A documentação oficial da impressora interna da Sunmi lista só 3 caminhos: o serviço interno por AIDL (app nativo), a impressora Bluetooth virtual "InnerPrinter" e a ponte JS numa WebView de app próprio. **Não cita** plugin do serviço de impressão do Android, nem `window.print()`. — [Sunmi, Developer documentation for SunmiPrinter (PDF)](https://file.cdn.sunmi.com/SUNMIDOCS/%E5%95%86%E7%B1%B3%E5%86%85%E7%BD%AE%E6%89%93%E5%8D%B0%E6%9C%BA%E5%BC%80%E5%8F%91%E8%80%85%E6%96%87%E6%A1%A3EN-0224.pdf)
- Citação da Sunmi: "SUNMI printer itself is not a network printer, which means that the webpage application can not directly communicate with the printer and an app to receive data on Andriod is needed." — [mesmo PDF da Sunmi](https://file.cdn.sunmi.com/SUNMIDOCS/%E5%95%86%E7%B1%B3%E5%86%85%E7%BD%AE%E6%89%93%E5%8D%B0%E6%9C%BA%E5%BC%80%E5%8F%91%E8%80%85%E6%96%87%E6%A1%A3EN-0224.pdf)

**(2) WebUSB e Web Serial**
- O WebUSB existe desde o Chrome 61, mas o site precisa pedir o aparelho numa janela de escolha mostrada à pessoa (`requestDevice`). Depois disso, `getDevices()` devolve os aparelhos já autorizados. — [Chrome for Developers, Access USB Devices on the Web](https://developer.chrome.com/docs/capabilities/usb)
- Nas discussões do lançamento, o WebUSB vale "em todas as plataformas, exceto Android WebView", e o Chrome no Android usa a API USB host do Android. São comentários de lista de discussão, não documentação formal. — [Intent to Ship: WebUSB (blink-dev)](https://groups.google.com/a/chromium.org/g/blink-dev/c/KuXx_k2KIis)
- A página oficial do WebUSB não diz nada sobre limitações no Android, nem sobre a classe de impressora (0x07) ser protegida. — [Chrome for Developers, USB](https://developer.chrome.com/docs/capabilities/usb)
- Bibliotecas abertas que imprimem ESC/POS por WebUSB a partir do Chrome existem (ex.: WebUSBReceiptPrinter), mas foram testadas em Windows e Mac, não em totem Android. — [NielsLeenheer/WebUSBReceiptPrinter](https://www.github.com/NielsLeenheer/WebUSBReceiptPrinter); [drffej/webusb.printer](https://github.com/drffej/webusb.printer)
- Web Serial **por Bluetooth (RFCOMM)** chegou ao Chrome para Android na versão 137 (pedido de abril de 2025). A política para USB serial por cabo ficou adiada "até o Android ter suporte de sistema a portas seriais com fio". — [Intent to Ship: Web serial over Bluetooth on Android (blink-dev)](https://groups.google.com/a/chromium.org/g/blink-dev/c/BqUGCcurReE)
- Web Serial no Android: o Chrome 148 beta (abril de 2026) acrescentou suporte. Só aparelhos "configurados para expor portas seriais com fio" (Android 17) devolvem portas, e os demais devolvem lista vazia. — [Notebookcheck, Chrome 148 Beta for Android](https://www.notebookcheck.net/Chrome-148-Beta-for-Android-adds-Web-Serial-SharedWorker-support.1269721.0.html); [Intent to Ship: Web Serial API on Android (blink-dev)](https://groups.google.com/a/chromium.org/g/blink-dev/c/HBJ-uYFvkpM)

**(3) Ponte local (app no próprio aparelho que recebe o pedido do site)**
- O SDK JavaScript oficial da Sunmi (`sunmi-js-sdk`, versão 1.0.53, atualizado em 22/12/2025) diz: "Third-party software developers can obtain this plugin by searching for 'JS USDK' in Sunmi App Store". O código do pacote abre `new WebSocket("ws://localhost:7070/ws")` e acorda o serviço com o link `sunmi://com.sunmi:8888/websdk`. A API inclui texto, colunas, QR, código de barras, imagem, comandos ESC/POS crus (`sendEscCommand`), consulta de status e informação do cortador (`PrinterInfo.CUTTER`). — [npm: sunmi-js-sdk](https://www.npmjs.com/package/sunmi-js-sdk) (pacote baixado e inspecionado por mim; texto em [registry.npmjs.org/sunmi-js-sdk](https://registry.npmjs.org/sunmi-js-sdk))
- Módulos de terceiros para o Odoo usam esse caminho: o ponto de venda web manda a impressão "through an on-device WebSocket that is handled by the Sunmi Inner Printer service". O app "JS USDK" é instalado pela loja da Sunmi (cerca de 12 MB). Os modelos citados são V2, V3, T2 e D2/D3, e as listas variam de um módulo para outro. — [Odoo Apps, grev_od_sunmi_direct_print](https://apps.odoo.com/apps/modules/19.0/grev_od_sunmi_direct_print); [Odoo Apps, pos_sunmi_direct_print_pyb](https://apps.odoo.com/apps/modules/18.0/pos_sunmi_direct_print_pyb) (relato de terceiros)
- O RawBT é um app Android que funciona como "impressora virtual" ESC/POS e pode ficar disponível pela rede (portas 9100, 9102 a 9108) ou por Bluetooth. — [GitHub 402d/Virtual_POS_printer](https://github.com/402d/Virtual_POS_printer)
- **Risco do Chrome com `localhost`:** desde o Chrome 141/142 (2025), pedidos de sites públicos à rede local e ao loopback (`localhost`) passam a depender de uma permissão (Local Network Access). Em 2025 o WebSocket "ainda não" era barrado, e havia previsão de entrar "em breve". A política corporativa `LocalNetworkAccessAllowedForUrls` libera sites de antemão, mas as fontes só confirmam essa política no Chrome para Windows. — [Chrome for Developers, Local Network Access (atualizado em 29/09/2025)](https://developer.chrome.com/blog/local-network-access); [Samsung Internet, política LocalNetworkAccessAllowedForUrls](https://developer.samsung.com/browser/policy/local-network-access-allowed-for-urls.html)
- Um integrador brasileiro (ConnectPlug) relata que uma atualização do Chrome removeu a opção "Block insecure private network requests" e, com isso, as impressões que dependem do "Cprint" (ponte local) deixaram de funcionar. — [Manual ConnectPlug, etiquetadoras (PDF)](https://manual.cplug.com.br/books/etiquetadoras/export/pdf) (relato de terceiros)

**(4) SDKs JavaScript ou web dos fabricantes**
- Sunmi: sim, documentado (JS USDK + `sunmi-js-sdk`, ver acima). A impressora Bluetooth virtual "InnerPrinter" já vem pareada e "supports SUNMI esc/pos instructions", inclusive o corte de papel (`0x1d 0x56 0x42 0x00`). — [PDF Sunmi](https://file.cdn.sunmi.com/SUNMIDOCS/%E5%95%86%E7%B1%B3%E5%86%85%E7%BD%AE%E6%89%93%E5%8D%B0%E6%9C%BA%E5%BC%80%E5%8F%91%E8%80%85%E6%96%87%E6%A1%A3EN-0224.pdf)
- Elgin: o "E1_Bridge" **não é** uma ponte de impressão para navegador. É um componente "para comunicação entre ambientes desktop e terminais SmartPOS Elgin Pay" por TCP/IP (vendas e operações administrativas), com uma seção de "Funções de Impressão" no terminal Elgin Pay. — [Plataforma de Comunicação Elgin: E1_Bridge](https://elgindevelopercommunity.github.io/group__g12.html); [Módulos](https://elgindevelopercommunity.github.io/modules.html)
- Elgin no GitHub: os repositórios fixados são ElginTEFHUB, PDV_Android_Elgin ("Mini PDV Android M8 Elgin"), Impressoras, IntentDigitalHUB e SmartDFeElgin. Não achei SDK JavaScript ou web para impressora de totem. — [GitHub ElginDeveloperCommunity](https://github.com/ElginDeveloperCommunity)
- Gertec: não achei SDK web/JS oficial. O que aparece é plugin Flutter de terceiros para o GPOS720 (`gpos720_printer`), com ESC/POS cru "não implementado" e dependente de bibliotecas .aar obtidas à parte. — [pub.dev gpos720_printer](https://pub.dev/packages/gpos720_printer)

**(5) Impressora de rede acionada pelo servidor**
- Impressoras térmicas brasileiras de balcão têm Ethernet e emulação ESC/POS. A Tanca TP-620+ tem "Emulação: ESC / POS, comunicação USB e Ethernet", e a Elgin i8/i9 tem USB, Serial e Ethernet. — [KaBuM, Tanca TP-620+](https://www.kabum.com.br/produto/587321/impressora-termica-tanca-tp-620-006228); [KaBuM, Elgin i9 Full](https://www.kabum.com.br/produto/177587)
- Fully Kiosk tem `fully.sendHexDataToTcpPort(hexData, host, port)`, que manda bytes a uma porta TCP (ex.: 9100 de uma impressora de rede). — [Fully Kiosk, JavaScript Interface](https://www.fully-kiosk.com/docs/en/api/javascript)

### Inferences
- **não confirmado:** a impressora interna da Sunmi é a Bluetooth virtual "InnerPrinter", do tipo serial SPP. O Chrome para Android tem Web Serial por Bluetooth RFCOMM desde a versão 137. Em tese, então, um site no Chrome de um aparelho Sunmi poderia imprimir por `navigator.serial.requestPort()` sem app extra, depois de uma autorização manual única. Não achei relato de alguém fazendo isso. Precisa de teste.
- O caminho mais robusto e independente da marca é o (5): o servidor do ERP manda ESC/POS por TCP para uma impressora térmica de rede, ou o totem tem impressora acessível pela rede. A impressão deixa de depender do navegador, só que a impressora deixa de ser "a interna" do totem.
- Totens genéricos com placa Rockchip (RK3568/RK3399) costumam ligar a impressora por USB interna ou por serial (COM). Por USB, o WebUSB é plausível. Pela serial, o Chrome não alcança hoje (Web Serial com fio exige Android 17 configurado). Ver a seção 2 (Simpress PTB200).
- O `ws://localhost` funciona hoje, mas pode passar a pedir permissão no Chrome. Num aparelho gerenciado, isso se resolve com política, mas falta confirmar que a política vale no Chrome para Android.

### Gaps
- Nenhuma fonte confirma que algum totem vendido no Brasil traz um plugin do serviço de impressão do Android para a impressora interna (o que faria `window.print()` funcionar). Teria de ser testado no aparelho, em Configurações > Impressão.
- Não confirmei se a classe USB de impressora (0x07) fica liberada ao WebUSB no Chrome para Android, nem se a política `WebUsbAllowDevicesForUrls` (que dispensa a janela de escolha) vale no Android.
- Não consegui abrir a página do RawBT na Play Store para confirmar se ele tem esquema `rawbt:` ou servidor local para páginas web (fica não confirmado).

## 2. Situação por marca e família de modelo

### Takeaway
A **Sunmi** é a única marca com caminho web documentado para a impressora interna (JS USDK por WebSocket local) e com versões com Google (GMS/EDLA) de totem. A **Gertec, a Elgin e a Simpress** (totens Rockchip genéricos) não têm caminho web documentado: imprimir por site depende de teste (WebUSB ou Fully Kiosk) ou de app nativo. Para **Positivo, Bematech, Tanca (totem) e PagBank (totem)** não achei totem Android com documentação de impressão.

### Cited Findings
**Sunmi (K2, K2 MINI e família de POS de mesa T2/D3)**
- K2: tela de 24" Full HD com toque em 10 pontos e impressora térmica de 80 mm. Há versões varejo, restaurante e extensível. — [Sunmi K2](https://www.sunmi.com/en/k2); [Jarltech, ficha do K2](https://jarltech.com/sites/default/files/documents/product/datasheet/en/K2_EN.pdf)
- K2 com e sem Google: modelos GMS (P05074035, P05074037) são citados como certificados EDLA, com Play Store. Modelos "NOT GMS" (ex.: P05074008) dependem de APK próprio ou da loja da Sunmi. **É preciso exigir o código do modelo GMS na compra.** — [Etiden, P05074008 (NOT GMS)](https://www.etiden.com/EN/p05074008-sunmi.html); [POS Hardware UK, Sunmi K2](https://www.pos-hardware.co.uk/collections/all/products/sunmi-k2-wall-mounted-self-service-kiosk) (revendedores, relato de terceiros)
- A documentação de impressão do K2 publicada pela Sunmi descreve só o acesso por AIDL (`com.sunmi.extprinterservice`, `ExtPrinterService`, com `sendRawData` para ESC/POS cru e `getPrinterStatus` com códigos de sem papel e superaquecimento), ou seja, app nativo. — [Sunmi K2 Print Service Development Documentation (PDF)](https://file.cdn.sunmi.com/SUNMIDOCS/Sunmi-k2-Print-Service-Development-Documentation.pdf)
- A Sunmi virou Google Android Enterprise Gold Partner (set/2025). O POS L3 recebeu certificação AER. — [Sunmi, notícia 468](https://www.sunmi.com/en/news/468); [PR Newswire Brasil](https://www.prnewswire.com/br/comunicados-para-a-imprensa/a-sunmi-foi-nomeada-google-android-enterprise-gold-partner-e-ganhou-a-certificacao-aer-estabelecendo-uma-referencia-global-para-dispositivos-comerciais-inteligentes-302568807.html)
- A Sunmi abriu operação própria no Brasil (fabricação, engenharia, suporte), com CEO local. — [Teletime, 26/06/2026](https://teletime.com.br/26/06/2026/sunmi-brasil-tiago-cabral/)

**Gertec (SK210, SK100)**
- SK210: tela de 10.1" (1280x800), processador Cortex-A53 octa-core de 2.0 GHz, "térmica de 2" polegadas – 58mm de largura (opcional)". **Não é 80 mm.** — [KaBuM, Gertec SK210](https://www.kabum.com.br/produto/779362/terminal-de-autoatendimento-gertec-sk210-wi-fi-e-bluetooth)
- A ficha da Gertec cita Android 13 e impressora de 75 mm/s no SK210. — [Gertec, SK210 (PDF)](https://www.gertec.com.br/wp-content/uploads/2025/03/SK210.pdf) (resumo da busca; o PDF deu erro 503 quando tentei abrir)
- Não achei SDK de impressão web/JS da Gertec. — [pub.dev gpos720_printer](https://pub.dev/packages/gpos720_printer) (só plugin Flutter de terceiros, para outro aparelho)

**Elgin (MK21, MK15, MK11)**
- MK21: 21.5", Android, "Impressora de cupom de alta performance", pin pad incluso. A página não informa versão do Android, GMS nem largura do papel. — [KaBuM, Elgin MK21 (46TKT2100221)](https://www.kabum.com.br/produto/1085643/terminal-de-auto-atendimento-elgin-mk21-21-5-android-pin-pad)
- MK15: 15.6", Android, impressora térmica com guilhotina. — [Ponto Frio, Elgin MK15](https://www.pontofrio.com.br/terminal-compacto-elgin-mk15-156-quot-android-46mkt1500221/p/1581093166)
- O app de totem da ConnectPlug roda no MK15 e no MK21. O manual diz que o Elgin M11 é homologado só para o módulo de impressão "por limitações impostas pela Elgin". — [ConnectPlug, Autoatendimento V2 (PDF)](https://manual.cplug.com.br/books/autoatendimento-v2/page/autoatendimento-v2---beta-aberto/export/pdf) (relato de terceiros)

**Simpress (PTB200, marca TAS Autoatendimento)**
- PTB200 Android: RK3399, Android 12, 4 GB, eMMC de 32 GB, impressora "Térmico de 3", Sem Enrosco, Máx. 250mm/s, Cortador Automático" (80 mm). As portas USB internas são "Reservado para ... Printer", com "COM5 Reservado para Impressora". Na versão Android, "Wifi (Opcional) ... Não Disponível". A ficha não fala de GMS. — [Simpress, Catálogo PTB200 (PDF)](https://simpress.com.br/wp-content/uploads/2025/08/Catalogo-PTB200-Totem-de-21-e-27-Polegadas.pdf)

**Totens genéricos nacionais/importados (G-Fire TCK12A/TCK22A, Postech, Validcode, ISD Tech)**
- TCK22A: 21.5", Android 13, Wi-Fi, impressora térmica de 80 mm com corte automático. O TCK12A tem 15.6", Android 11 e RK3568. — [KaBuM, TCK22AR](https://www.kabum.com.br/produto/1020408/totem-autoatendimento-21-5-android-13-wifi-impressora-leitor-mesa-parede-tck22ar); [GFire, TCK12A](https://www.gfire.com.br/terminal-de-auto-atendimento-tck12a-156-android-11-cpu-quad-core-rk3568-232gb-com-suporte-base-e-parede)
- Postech POS-K156A: Android 11, impressora de 58/80 mm. — [Ponto Frio, Postech POS-K156A](https://www.pontofrio.com.br/totem-autoatendimento-postech-156-quot-pos-k156a/p/1576794864)

**Tanca, Positivo, Bematech, PagBank**
- Tanca: achei impressoras de balcão ESC/POS com Ethernet (TP-620+, TP-650) e o all-in-one TPT-900 com impressora, sem sistema operacional informado. Não achei totem Android da Tanca. — [KaBuM, Tanca TP-620+](https://www.kabum.com.br/produto/587321/impressora-termica-tanca-tp-620-006228); [KaBuM, Tanca TPT-900](https://www.kabum.com.br/produto/728592/all-in-one-tanca-touch-screen-tpt-900-impressora-006966)

### Inferences
- Em totens Rockchip genéricos (Simpress PTB200, G-Fire, Postech), a impressora costuma estar em USB ou serial interna. Se for USB, o WebUSB no Chrome é candidato. Se for serial (COM5 no PTB200), o Chrome não alcança, e seria preciso uma ponte nativa ou o Fully Kiosk (que também não documenta serial). **não confirmado** em qualquer modelo específico.
- Entre os aparelhos pesquisados, o Sunmi K2 em versão GMS é o único que junta, por documentação: 80 mm com corte + Chrome pela Play Store + caminho de impressão a partir de página web (JS USDK). Mesmo assim, o JS USDK precisa ser testado no K2, porque as listas de modelos dos módulos de terceiros não citam o K2.

### Gaps
- Não confirmei se o app JS USDK roda no K2 (os módulos citam V2, V3, T2 e D2/D3). Precisa de pergunta à Sunmi Brasil ou de teste.
- Gertec SK210/SK100, Elgin MK21/MK15 e Simpress PTB200: nenhuma fonte diz se têm GMS (Play Store e Chrome com atualização automática), nem como a impressora interna está ligada (USB ou serial).
- Positivo, Bematech e PagBank: não achei totem Android com impressora interna documentado. Fica não confirmado se existem.

## 3. Travar o aparelho em um único site (modo quiosque) e a questão do Google (GMS)

### Takeaway
Com GMS, o caminho oficial é o Android Enterprise em "dispositivo dedicado": a política deixa o Chrome instalado à força, libera só a URL do site e bloqueia o resto, e o site vira o app de quiosque. Dá para fazer com a Android Management API do Google ou com um MDM comercial (Scalefusion, Hexnode e outros). Sem GMS, o Chrome não vem pela Play Store nem se atualiza sozinho, e o caminho passa a ser a loja ou o portal do fabricante (no caso da Sunmi, o Sunmi Partner Portal) com um navegador de quiosque como o Fully Kiosk.

### Cited Findings
- Android Management API, quiosque de página web: "Using a web app's package name, designate it as the device's kiosk app by setting its `installType` to `KIOSK`", e "Because web apps require Google Chrome to launch, you should also add Chrome to `applications`". O exemplo põe o Chrome (`com.android.chrome`) como `FORCE_INSTALLED`, com `managedConfiguration` `URLBlocklist` = tudo e `URLAllowlist` = a URL do site. `statusBarDisabled` e `lockTaskAllowed` estão obsoletos e deram lugar a `installType KIOSK` ou `kioskCustomLauncherEnabled`. — [Google, Android Management API, Dedicated devices](https://developers.google.com/android/management/policies/dedicated-devices)
- O mecanismo de base é o "lock task mode": o app de gestão (DPC) libera os pacotes com `DevicePolicyManager.setLockTaskPackages()`. — [Android Developers, Lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode)
- Exemplo de terceiro: Chrome `FORCE_INSTALLED` com lista de URLs permitidas e bloqueio de "*", e o Chrome como atividade preferida do botão Home. — [Applivery, Sample policies](https://docs.applivery.com/en/device-management/android/policies/sample-policies/)
- Sunmi com MDM (Scalefusion): aparelhos com GMS entram por "Zero-touch, 6-times tap" (Android Enterprise). Aparelhos sem GMS entram pelo **Sunmi Partner Portal**: a Sunmi registra os números de série e os apps do MDM são publicados e instalados automaticamente (exige Sunmi App Store 6.1.41 ou superior). — [Scalefusion, Enrolling Sunmi devices](https://help.scalefusion.com/docs/enrolling-sunmi-devices-with-scalefusion)
- Scalefusion diz transformar aparelhos Sunmi em quiosque de um app ou de vários. — [Scalefusion, integração Sunmi](https://scalefusion.com/ja/integrations/uem/sunmi/); [Blog Scalefusion PT, gerenciamento Sunmi POS](https://blog.scalefusion.com/pt/gerenciamento-de-dispositivos-sunmi-pos/)
- Hexnode lista o Sunmi K2 e o K2 MINI no seu catálogo. — [Hexnode Marketplace, Sunmi K2](https://www.hexnode.com/marketplace/?p=2484); [Hexnode, K2 MINI](https://www.hexnode.com/marketplace/?p=3405)
- K2 sem GMS depende de "APK privado ou da SUNMI App Store". — [Etiden, P05074008](https://www.etiden.com/EN/p05074008-sunmi.html) (revendedor)
- Fully Kiosk: "Kiosk Mode, Fullscreen ... Remote Admin", "Fast Device Provisioning" e EMM em nuvem para "Fully Managed Devices". — [Fully Kiosk Browser](https://www.fully-kiosk.com/en/)

### Inferences
- Com GMS e um MDM, o site pode rodar no Chrome com atualização automática pela Play Store e travado no quiosque. O próprio Chrome cuida da segurança da web.
- Sem GMS, o Chrome teria de ser instalado por APK e não se atualizaria sozinho, o que é ruim para segurança e compatibilidade. Na prática, o caminho vira o Fully Kiosk (que usa a WebView do sistema) ou o navegador do fabricante. **não confirmado** para cada modelo.
- O "screen pinning" (fixar tela) do Android sozinho não serve para totem de cliente: qualquer pessoa sai dele com um gesto, enquanto o lock task do MDM não deixa sair. (Dedução minha a partir da documentação do lock task.)

### Gaps
- Não achei documentação pública de quiosque ou MDM próprio da Gertec, da Elgin ou da Simpress.
- Não confirmei se as políticas do Chrome que liberam `localhost` ou USB sem perguntar (`LocalNetworkAccessAllowedForUrls`, `WebUsbAllowDevicesForUrls`) funcionam no Chrome para Android por `managedConfiguration`.

## 4. Fully Kiosk Browser: impressão e licença

### Takeaway
O Fully Kiosk avisa que `window.print()` não funciona nele e oferece `fully.print()`, PDF A4 sem diálogo, envio de bytes crus por Bluetooth SPP e envio de bytes por TCP. Não documenta USB nem serial com fio, nem integração com impressoras internas de marca. A licença PLUS custa 8,90 € (ou US$ 10,99) + impostos por aparelho, em pagamento único.

### Cited Findings
- Recursos da interface JavaScript (marcada "PLUS", precisa ligar "Advanced Web Settings >> Enable JavaScript Interface"):
  - `fully.print()`, com a nota "window.print() doesn't work";
  - `fully.print2Pdf(String filename)`, que imprime "A4 paper w/o prompt";
  - Bluetooth serial (SPP): `fully.btSendStringData`, `fully.btSendHexData`, `fully.btSendByteData` (GATT não é suportado), com exemplo "Print on Bluetooth Printer";
  - `fully.sendHexDataToTcpPort(hexData, host, port)`;
  - nenhuma função de USB ou serial com fio.
  
  A documentação avisa que ligar a interface é "potentially insecure" e recomenda lista de URLs permitidas. — [Fully Kiosk, JavaScript Interface (PLUS)](https://www.fully-kiosk.com/docs/en/api/javascript)
- Licença PLUS: "8.90 € (or 10.99 US$) + tax per device", "One-time payment", com desconto por volume a partir de 10 aparelhos. — [Fully Kiosk Browser](https://www.fully-kiosk.com/en/)
- O site do Fully Kiosk não menciona Sunmi, Elgin, Gertec nem impressoras térmicas. — [Fully Kiosk Browser](https://www.fully-kiosk.com/en/)

### Inferences
- **não confirmado (promissor):** a impressora interna da Sunmi aparece como Bluetooth virtual "InnerPrinter", já pareada e com ESC/POS. O Fully Kiosk tem `btSendByteData` por SPP. Fully Kiosk + aparelho Sunmi pode, então, imprimir ESC/POS direto pelo site, sem app extra. Sem relato encontrado.
- Num totem cuja impressora seja de rede (ou que tenha o RawBT ou outro app ouvindo na porta 9100), o `sendHexDataToTcpPort` permite imprimir sem diálogo.
- `fully.print()` provavelmente abre o serviço de impressão do Android, que não tem plugin para a térmica interna (seção 1). Não é caminho confiável para cupom. **não confirmado.**

### Gaps
- A documentação não diz se `fully.print()` usa o serviço de impressão do Android, nem se mostra diálogo.
- Não achei relato de uso do Fully Kiosk com impressora interna de Sunmi, Gertec ou Elgin.

## 5. Projetos e documentação brasileiros de quiosque web nesses aparelhos

### Takeaway
Não achei projeto público brasileiro de totem **web** (site no Chrome) imprimindo na impressora interna desses aparelhos. O que existe no Brasil são apps nativos de totem (ConnectPlug, iHungry) e pontes locais de impressão que já quebraram com mudanças do Chrome.

### Cited Findings
- ConnectPlug (Autoatendimento V2): app de totem homologado em Elgin MK15/MK21. A impressora USB é configurada pela área administrativa do totem. — [ConnectPlug, Guia do Totem V2 (PDF)](https://manual.cplug.com.br/books/autoatendimento-v2/page/guia-completo-de-utiliza%C3%A7%C3%A3o---totem-de-autoatendimento-v2/export/pdf)
- ConnectPlug relata que uma mudança do Chrome em pedidos à rede privada quebrou a impressão pelo "Cprint". — [Manual ConnectPlug, etiquetadoras (PDF)](https://manual.cplug.com.br/books/etiquetadoras/export/pdf)
- iHungry (Smart Totem) lista impressoras USB externas compatíveis: Elgin i7, Elgin i9 e Epson TM-T20X, todas de 80 mm. — [iHungry, Smart Totem](https://www.ihungry.com.br/smart-totem)
- Odoo (fora do Brasil): módulos de impressão direta para Sunmi a partir do ponto de venda web, via JS USDK por WebSocket local. É o exemplo público mais próximo do nosso caso. — [Odoo Apps, grev_od_sunmi_direct_print](https://apps.odoo.com/apps/modules/19.0/grev_od_sunmi_direct_print); [Odoo Apps, grev_od_universal_android_pos_print](https://apps.odoo.com/apps/modules/19.0/grev_od_universal_android_pos_print)

### Inferences
- O padrão do mercado brasileiro é app nativo no totem. Totem 100% web com impressão interna é terreno pouco trilhado, e a compra deve vir com teste de bancada antes de fechar quantidade.

### Gaps
- Não achei relato brasileiro de site no Chrome imprimindo em Sunmi K2, Gertec SK210 ou Elgin MK21.
