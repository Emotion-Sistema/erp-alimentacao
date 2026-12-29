# Aparelho que liga cada TV ao sistema (pesquisa de 29/12/2026)

**Para quê:** 3 TVs que já existem na cafeteria (Juiz de Fora, MG).
- TV maior: senhas dos pedidos prontos (página web do sistema).
- 2 TVs menores: vídeos e imagens sem som (página web do sistema; o player guarda os vídeos
  no aparelho para tocar sem internet).

**O que o aparelho precisa fazer:** Chrome atualizado (ou navegador baseado em Chromium); modo
quiosque (abre sozinho na página certa, sem barra de endereço, volta se fechar); ligado o dia todo;
guardar cookie, IndexedDB e Cache Storage depois de reiniciar; Wi-Fi bom e, de preferência, cabo de
rede; ligar sozinho quando a energia volta.

**Como ler este relatório:** ✅ = confirmado em fonte; ⚠️ = NÃO confirmado (precisa testar ou
perguntar à loja); ❌ = confirmado que não atende. Preços são de páginas de loja ou de matérias
que citam lojas; mudam todo dia. Confira na hora de comprar.

---

## Resumo em 5 linhas
1. **Escolha principal: mini PC com processador Intel N100, cabo de rede e Chrome em modo quiosque.**
   É o único caminho com o Chrome de verdade, atualizado, e com muito espaço para os vídeos.
   Cerca de R$ 1.900 a R$ 2.050 cada.
2. **Alternativa: Intelbras Izy Play 4K + app Fully Kiosk Browser.** Marca brasileira,
   homologada na Anatel, com porta de rede, vendida na loja oficial da Intelbras por R$ 449,26 no Pix.
   Bem mais barato, mas usa o "WebView" do Android (Chromium embutido), não o Chrome. Tem pouco
   espaço (8 GB).
3. **Descartados:** Fire TV Stick (os modelos novos não instalam apps de fora e o fabricante do
   Fully não recomenda Fire TV em produção); Google TV Streamer (não é vendido oficialmente no Brasil);
   Chromecast com Google TV (fora de linha, sem porta de rede).
4. **Total estimado para as 3 TVs:** cerca de R$ 6.300 a R$ 6.500 na escolha principal; cerca de
   R$ 1.700 na alternativa.
5. **Comprar 1 unidade primeiro** e testar na TV das senhas com o sistema (roteiro de teste no fim).

---

## 1. Chromecast com Google TV e Google TV Streamer

### Chromecast com Google TV (HD e 4K)
| Ponto | Situação |
|---|---|
| Chrome atualizado | ❌ O Chrome não tem versão oficial para TV na loja do Google TV; os guias falam em instalar "por fora" (APK), com relatos de bugs e falhas ([MakeUseOf](https://www.makeuseof.com/tag/install-chrome-android-tv/), [Beebom](https://beebom.com/install-google-chrome-on-android-tv/)). Dá para usar um app de quiosque (Fully Kiosk) sobre o WebView, que é baseado em Chromium (ver item 5). |
| Modo quiosque | ⚠️ Só com app de quiosque (Fully). No Google TV, deixar o app como tela inicial "costuma falhar" e pode precisar de comando ADB, que uma atualização do sistema pode desfazer ([Fully, FAQ de TV](https://www.fully-kiosk.com/docs/en/faq/tv)). |
| Abre sozinho ao ligar | ⚠️ Há relato de uso com Fully no Chromecast, mas sem confirmação de início automático ([Home Assistant](https://community.home-assistant.io/t/chomecast-with-google-tv-works-with-home-assistant-app-fully-kiosk-catt-browser-mod-navigate/238207)). |
| Porta de rede | ❌ Não tem. Precisaria de adaptador; não achei adaptador oficial à venda no Brasil (⚠️). |
| Espaço | 8 GB (geração anterior ao Streamer, segundo o [Canaltech](https://canaltech.com.br/tv/google-tv-streamer-e-lancado-com-ethernet-e-funcoes-de-casa-inteligente/)). |
| Preço e loja | ⚠️ Fora de linha desde 2024 ([Tecnoblog](https://tecnoblog.net/noticias/fim-da-linha-google-ja-nao-vende-mais-o-chromecast/)). Ainda aparece em varejo, sem preço atual confiável; referência antiga de R$ 400 a R$ 450 ([Tecnoblog](https://tecnoblog.net/noticias/google-anuncia-fim-do-chromecast-com-chegada-do-tv-streamer/)). Há muitos "sticks" genéricos com nome parecido. |
| Riscos | Produto descontinuado; sem cabo de rede; atualização do WebView às vezes falha no Chromecast ([comunidade Google Nest](https://www.googlenestcommunity.com/t5/Streaming/Can-t-update-Android-System-WebView-on-Chromecast-with-TV/m-p/317690)). |

**Veredito:** não recomendado.

### Google TV Streamer (sucessor do Chromecast)
| Ponto | Situação |
|---|---|
| Chrome atualizado | ❌ Mesma situação do Chromecast: sem Chrome oficial; usar Fully sobre o WebView. |
| Modo quiosque / abre sozinho | ⚠️ Mesmas limitações de Google TV descritas pelo Fully ([FAQ de TV](https://www.fully-kiosk.com/docs/en/faq/tv)). |
| Porta de rede | ✅ Ethernet 10/100/1000 Mbps; 4 GB de memória, 32 GB de espaço; Wi-Fi 802.11ac ([Google Store, ficha técnica](https://store.google.com/product/google_tv_streamer_specs)). |
| Preço e loja | ❌ Não tem lançamento oficial no Brasil ([Canaltech](https://canaltech.com.br/tv/google-tv-streamer-e-lancado-com-ethernet-e-funcoes-de-casa-inteligente/), [Tecnoblog](https://tecnoblog.net/noticias/google-anuncia-fim-do-chromecast-com-chegada-do-tv-streamer/)). Só importado: guia do [TechTudo](https://www.techtudo.com.br/guia/2025/03/google-tv-streamer-4k-veja-preco-e-tudo-sobre-o-sucessor-do-chromecast-edinfoeletro.ghtml) citou cerca de R$ 1.250 no Mercado Livre (março/2025); outras fontes citam de R$ 730 a R$ 900. |
| Riscos | ⚠️ Homologação Anatel do aparelho importado NÃO confirmada; sem garantia nacional; preço de importação instável. |

**Veredito:** seria um bom aparelho Android, mas fica fora pela regra de só comprar o que é vendido
oficialmente e homologado no Brasil.

---

## 2. TV boxes Android de marca, homologadas na Anatel

Lista de modelos homologados citada pelo [TechTudo (ago/2026, atualizado em 27/11/2026)](https://www.techtudo.com.br/listas/2026/08/melhor-tv-box-homologada-pela-anatel-edqualcomprarie.ghtml).
Antes de comprar, confira o número de homologação no site da Anatel (www.gov.br/anatel).

Em todos estes, o Chrome **não** é oficial: o caminho é o Fully Kiosk sobre o WebView (item 5).

### Intelbras Izy Play 4K (a melhor opção desta categoria)
| Ponto | Situação |
|---|---|
| Sistema | ✅ Android TV 11, Amlogic S905Y4, 2 GB de memória, 8 GB de espaço ([Intelbras, datasheet](https://backend.intelbras.com/sites/default/files/2023-08/Datasheet_IZY%20PLAY%204K.pdf); [loja Intelbras](https://loja.intelbras.com.br/smartbox-android-izy-play-4k/p)). |
| Chrome / Chromium | ⚠️ Chrome não; Fully Kiosk sobre WebView (Chromium). O guia do aparelho cita Google Assistente e "Ok Google", o que indica Android TV com serviços Google, mas **não achei confirmação de que é certificado pelo Google** (isso importa para o WebView receber atualização pela Play Store). |
| Modo quiosque / abre sozinho | ⚠️ Pelo Fully, com as limitações de Android TV (pode precisar de ADB para virar tela inicial) ([FAQ de TV do Fully](https://www.fully-kiosk.com/docs/en/faq/tv)). |
| Porta de rede | ✅ Ethernet 10/100 Mbps (porta LAN) e Wi-Fi 5 ([guia Intelbras 01/2026](https://backend.intelbras.com/sites/default/files/2026-01/Guia_Izy_Play_4K_01-26_site.pdf); [loja Intelbras](https://loja.intelbras.com.br/smartbox-android-izy-play-4k/p)). |
| Homologação | ✅ Linha Izy Play homologada na Anatel ([Tecnoblog](https://tecnoblog.net/noticias/izy-play-box-tv-da-intelbras-e-homologada-em-novas-versoes-4k-stick-e-hd/)). |
| Fonte | ✅ Inclusa, 12 V / 1 A, consumo máximo 12 W ([loja Intelbras](https://loja.intelbras.com.br/smartbox-android-izy-play-4k/p)). |
| Liga sozinho com a energia | ⚠️ Não tem botão de liga; em geral liga quando recebe energia, mas não achei isso escrito pelo fabricante. Testar. |
| Preço e loja | ✅ **R$ 449,26 no Pix** (ou 9 × R$ 52,54) na [loja oficial Intelbras](https://loja.intelbras.com.br/smartbox-android-izy-play-4k/p). O TechTudo citou R$ 364 no Mercado Livre (ago/2026). |
| Riscos | Só 8 GB de espaço: sobra pouco para guardar vídeos (⚠️ espaço livre real não confirmado); Android TV 11 é antigo; aparelhos Android "muitas vezes não são feitos para ficar ligados 24 h" segundo o próprio Fully ([problemas conhecidos](https://www.fully-kiosk.com/docs/en/features/known-issues)). |

### Xiaomi TV Box S (3ª geração)
| Ponto | Situação |
|---|---|
| Sistema | ✅ Google TV, 2 GB de memória, **32 GB de espaço**, Wi-Fi 6 ([Xiaomi, ficha técnica](https://www.mi.com/global/product/xiaomi-tv-box-s-3rd-gen/specs/)). |
| Porta de rede | ❌ Não tem. Só 1 USB 2.0. Adaptador USB de rede: a Xiaomi diz que a 2ª geração aceita ([Xiaomi, 2ª geração](https://www.mi.com/cl/product/xiaomi-tv-box-s-2nd-gen/)); para a 3ª geração ⚠️ NÃO confirmado. |
| Homologação | ✅ Anúncio na KaBuM mostra código Anatel 026211909185 ([KaBuM](https://www.kabum.com.br/produto/957231/xiaomi-tv-box-s-4k-ultra-hd-3-geracao-mdz-32-aa-wi-fi-6-2-gb-de-ram-32-gb-de-memoria-)), mas o vendedor é terceiro e estava esgotado. |
| Preço e loja | R$ 619 no Mercado Livre segundo o [TechTudo](https://www.techtudo.com.br/listas/2026/08/melhor-tv-box-homologada-pela-anatel-edqualcomprarie.ghtml); anúncios de R$ 593 a R$ 699 no Mercado Livre. ⚠️ Lançamento oficial no Brasil não confirmado; KaBuM informa garantia de só 3 meses do fornecedor. |
| Riscos | Sem cabo de rede; venda por terceiros; mesmas limitações de Google TV para quiosque. |

### Aquário STV-3000 Plus
| Ponto | Situação |
|---|---|
| Sistema | Android 11, 2 GB, 16 GB ([Showmetech](https://www.showmetech.com.br/melhores-aparelhos-smart-tv-box/)). ⚠️ Certificação Google NÃO confirmada; há relato de usuário dizendo que é "Android de celular adaptado", não Android TV ([Pelando](https://www.pelando.com.br/d/tv-box-aquario-stv-3000-plus-4k-16gb-5-geracao-3682)). |
| Porta de rede | ✅ RJ45 ([Showmetech](https://www.showmetech.com.br/melhores-aparelhos-smart-tv-box/)). |
| Homologação | ✅ Aparece na lista de homologados do [TechTudo](https://www.techtudo.com.br/listas/2026/08/melhor-tv-box-homologada-pela-anatel-edqualcomprarie.ghtml). |
| Preço | R$ 359 no Mercado Livre (TechTudo, ago/2026). |
| Riscos | Sem certeza sobre atualização do WebView. Não recomendado. |

---

## 3. Amazon Fire TV Stick

| Ponto | Situação |
|---|---|
| Modelos novos (Fire TV Stick 4K de 2026, 4K Select, HD) | ❌ Usam o **Vega OS**, sistema da Amazon baseado em Linux, não Android. Só instalam apps da loja da Amazon; APK não roda ([AFTVnews](https://www.aftvnews.com/amazon-launches-vega-os-for-fire-tv-heres-how-it-affects-new-old-fire-tvs-apps-and-sideloading/); [KaBuM, 4K Select](https://www.kabum.com.br/produto/1041525/amazon-fire-tv-stick-4k-select-lancamento-2026-2025-8gb-vega-os-baseado-em-linux-bluetooth-5-0-e-wi-fi-5-)). Logo, nem Chrome nem Fully. O novo Fire TV Stick 4K custa R$ 579 no Brasil ([Tecnoblog](https://tecnoblog.net/noticias/novo-amazon-fire-tv-stick-4k-traz-mais-desempenho-e-melhora-controle-remoto/)); o HD com Vega OS, R$ 379 sugerido. |
| Modelos antigos com Fire OS (ex.: 4K Max 2ª geração, R$ 649 a R$ 699 em varejo, sem data) | ⚠️ Aceitam APK, então o Fully instala. Mas o próprio fabricante do Fully diz: **"não podemos de jeito nenhum recomendar aparelhos Fire OS em produção"**; o WebView não atualiza separado do sistema e fica desatualizado; a Amazon "caça" apps que substituem a tela inicial ([Fully, FAQ Fire](https://www.fully-kiosk.com/docs/en/faq/fire)). |
| Silk | Navegador da Amazon; não serve como Chrome/Chromium completo para o nosso uso (não testado aqui). |
| Porta de rede | ❌ Não tem embutida. |
| Riscos | Estoque dos modelos com Fire OS acabando; atualização pode quebrar o quiosque. |

**Veredito:** descartado.

---

## 4. Mini PC com Windows ou Linux e Chrome em modo quiosque

| Ponto | Situação |
|---|---|
| Chrome atualizado | ✅ É o Chrome normal de computador, que se atualiza sozinho. Única opção com Chrome de verdade. |
| Modo quiosque | ✅ Chrome aberto com `--kiosk` e o endereço da página: tela cheia, sem barra. Recomendado usar uma pasta de perfil própria (`--user-data-dir`), senão o Chrome pode ignorar o modo quiosque ([ManageEngine](https://www.manageengine.com/mobile-device-management/articles/chrome-kiosk-mode.html), [Scalefusion](https://blog.scalefusion.com/chrome-kiosk-mode-on-windows/)). |
| Abre sozinho ao ligar | ✅ Windows: login automático + atalho na pasta de inicialização (`shell:startup`) ([Juuno](https://help.juuno.co/article/286-setting-up-your-windows-mini-pcs-in-kiosk-mode)). Linux (Ubuntu): login automático + serviço que reabre o Chrome se ele fechar (preparamos o script no teste). |
| Volta para a página se fechar | ✅ Com um pequeno "vigia" que reabre o Chrome (script nosso). O `--kiosk` sozinho fecha com Alt+F4 ([ManageEngine](https://www.manageengine.com/mobile-device-management/articles/chrome-kiosk-mode.html)); sem teclado ligado, ninguém fecha por acidente. |
| Guarda cookie, IndexedDB e Cache Storage | ✅ Perfil normal do Chrome guarda no disco (não é aba anônima). Pedir "armazenamento persistente" na página evita o navegador apagar por falta de espaço ([web.dev](https://web.dev/learn/pwa/offline-data)). Espaço de sobra: 256 GB ou mais. |
| Porta de rede | ✅ Os modelos citados têm (confirmar no anúncio). |
| Liga sozinho com a energia | ⚠️ Depende da BIOS ter a opção "Restore on AC Power Loss / Power On" ([ASUS](https://www.asus.com/support/faq/1051747), [MSI](https://us.msi.com/faq/11250)). **Há relato de mini PC Beelink sem essa opção** ([fórum Beelink](https://bbs.bee-link.com/d/5395)). Confirmar com o vendedor **antes** de comprar. |
| Preço e loja (anúncios, sem data, conferir) | Anozmview F30 (N100, 16 GB, 512 GB, Windows 11) cerca de **R$ 1.868** no Magazine Luiza; GMKtec NucBox G3 (N100, 16 GB, 1 TB) cerca de **R$ 2.038 a R$ 2.054** no Magazine Luiza; Dell OptiPlex 3040 Micro usado (i5-6500T, 16 GB, 256 GB) cerca de **R$ 1.949** no Mercado Livre. |
| ChromeOS Flex (Google) | ❌ Para quiosque precisa de licença anual paga (Kiosk & Signage Upgrade, cerca de US$ 25 a 50 por aparelho/ano) ([Google, ChromeOS Flex](https://support.google.com/chromeosflex/answer/13007418)). Não compensa. |
| Riscos | Preço 4 vezes maior que o box; Windows faz atualização e reinicia sozinho (precisa configurar horário); marcas chinesas pequenas têm suporte e garantia fracos; não liga a TV pelo HDMI (CEC) como os aparelhos Android costumam fazer. |

---

## 5. Apps de quiosque para Android TV (Fully Kiosk Browser e outros)

| Ponto | Situação |
|---|---|
| Motor | ✅ O Fully **não tem motor próprio**: usa o Android System WebView, baseado em Chromium, do próprio aparelho ([Fully](https://www.fully-kiosk.com/docs/en/faq/badweb)). Então ele é tão atual quanto o WebView do aparelho. O WebView do Google recebe atualização frequente (v160 em 09/12/2026, [notas do Google](https://support.google.com/product-documentation/answer/14343500)). |
| Abre sozinho / reinicia | ✅ "Início automático ao ligar" (grátis); "reiniciar o Fully depois de travamentos" e "reiniciar depois de atualização do WebView" (PLUS) ([lista de recursos](https://www.fully-kiosk.com/docs/en/features/all), [problemas conhecidos](https://www.fully-kiosk.com/docs/en/features/known-issues)). |
| Em Android TV | ⚠️ "Recursos cortados sem documentação"; virar tela inicial "costuma falhar" e pode exigir ADB; alguns aparelhos exigem permissão de início por ADB ([FAQ de TV](https://www.fully-kiosk.com/docs/en/faq/tv)). |
| IndexedDB e Cache Storage | ⚠️ **NÃO confirmado pelo fabricante.** A documentação do Fully não fala de IndexedDB nem Cache Storage; só tem opções de apagar cache e "webstorage" ao recarregar (devem ficar **desligadas**). O WebView do Android aceita service workers desde a versão 24 da API ([Android Developers](https://developer.android.com/reference/android/webkit/ServiceWorkerController)), mas há relato antigo de que o pedido de "armazenamento persistente" não funciona no WebView ([Chromium](https://groups.google.com/a/chromium.org/g/chromium-discuss/c/AWMgYFD_gJs)). Só o teste com reinício confirma. |
| Preço | ✅ Licença PLUS: 8,90 euros por aparelho + impostos, pagamento único ([Fully](https://www.fully-kiosk.com/docs/en/legal/fully-plus-license)). Em reais, ⚠️ cerca de R$ 55 a R$ 70 conforme o câmbio (estimativa). Pode testar grátis (com marca d'água). |
| Outros apps | Existem outros (ex.: WebView Kiosk no F-Droid, Kiosk Browser Lockdown), também sobre WebView; não pesquisados a fundo. |

---

## Recomendação

### Escolha principal: mini PC Intel N100 (16 GB, SSD, porta de rede) + Chrome em modo quiosque
Por quê: é o único que cumpre **todos** os requisitos com folga e sem gambiarra: Chrome de verdade e
atualizado, IndexedDB e Cache Storage no disco com centenas de GB livres para os vídeos, cabo de rede,
e quiosque controlado por nós (abre ao ligar e reabre se fechar). Sugestão de sistema: Ubuntu (grátis,
sem atualização que reinicia no meio do dia), ou o Windows 11 que já vem, configurado.
**Condição para comprar:** o vendedor confirmar que a BIOS tem "ligar ao voltar a energia".

### Alternativa: Intelbras Izy Play 4K + Fully Kiosk Browser PLUS
Por quê: marca brasileira, homologada, porta de rede, loja oficial, R$ 449. Usa Chromium pelo WebView.
Fraquezas: 8 GB de espaço (pouco para vídeos), Android TV 11, quiosque em Android TV pode exigir ADB, e a
guarda de IndexedDB/Cache Storage depois de reiniciar **precisa ser testada**. Serve bem para a TV das
senhas (página leve, sem vídeo), se o orçamento pesar.

### Lista de compras para as 3 TVs (estimativa)

**Escolha principal (mini PC)**
| Item | Qtd | Preço unitário | Total |
|---|---|---|---|
| Mini PC Intel N100, 16 GB, SSD 512 GB, porta de rede, fonte inclusa (ex.: Anozmview F30 ou GMKtec G3, Magazine Luiza) | 3 | R$ 1.870 a R$ 2.050 | R$ 5.610 a R$ 6.150 |
| Cabo HDMI 2.0, 2 m (KaBuM, cerca de R$ 12 a R$ 16) | 3 | R$ 16 | R$ 48 |
| Suporte VESA para prender atrás da TV (muitos mini PCs já trazem; Magazine Luiza R$ 38 a R$ 102) | 3 | R$ 75 | R$ 225 |
| Cabo de rede Cat6, 5 a 10 m (⚠️ preço não pesquisado) | 3 | R$ 30 | R$ 90 |
| **Total estimado** | | | **R$ 6.000 a R$ 6.500** |

**Alternativa (Izy Play 4K)**
| Item | Qtd | Preço unitário | Total |
|---|---|---|---|
| Intelbras Izy Play 4K, fonte inclusa (loja Intelbras, Pix) | 3 | R$ 449,26 | R$ 1.347,78 |
| Licença Fully Kiosk PLUS (8,90 euros) | 3 | ⚠️ R$ 55 a R$ 70 | R$ 165 a R$ 210 |
| Cabo HDMI 2.0, 2 m (⚠️ confirmar se vem na caixa) | 3 | R$ 16 | R$ 48 |
| Cabo de rede Cat6, 5 a 10 m (⚠️ preço não pesquisado) | 3 | R$ 30 | R$ 90 |
| Fixação atrás da TV (velcro ou fita dupla face) (⚠️ estimativa) | 3 | R$ 20 | R$ 60 |
| **Total estimado** | | | **cerca de R$ 1.700** |

Não entra na conta, mas vale pensar: tomada perto de cada TV, e ponto de rede com cabo até cada TV
(se não houver, o Wi-Fi resolve, com menos estabilidade).

### Comprar 1 unidade primeiro
Comprar **1 mini PC** e ligar na **TV das senhas** (a mais crítica). Só comprar as outras 2 depois que
passar neste teste com o nosso sistema:
1. Liga na tomada e, sem ninguém tocar, abre a página das senhas em tela cheia.
2. Fechar o Chrome à força: ele volta sozinho em poucos segundos.
3. Tirar da tomada por 30 segundos e religar: o aparelho liga sozinho e volta para a página.
4. A **TV** também volta ligada e na entrada HDMI certa depois da falta de energia (⚠️ depende do
   modelo da TV, não confirmado; ver no menu da TV).
5. Player de vídeos: baixar os vídeos, desligar a internet, reiniciar o aparelho: os vídeos tocam sem
   internet (prova de que IndexedDB e Cache Storage ficaram guardados).
6. Ficar 24 horas ligado sem travar nem apagar a tela.
7. Funcionar pelo cabo de rede e pelo Wi-Fi.

Se o mini PC falhar no item 3 (BIOS sem "ligar ao voltar a energia"), trocar pelo modelo de outro
vendedor ou testar a alternativa (Izy Play 4K + Fully), repetindo o mesmo roteiro.

---

## O que NÃO foi confirmado (resumo)
- Preço atual e estoque dos mini PCs (dados de anúncios sem data; Mercado Livre e Magazine Luiza bloquearam a leitura direta).
- Se cada mini PC tem na BIOS a opção de ligar quando a energia volta.
- Se o Izy Play 4K é certificado pelo Google (atualização do WebView pela Play Store) e quanto espaço livre sobra.
- Se o Fully guarda IndexedDB e Cache Storage depois de reiniciar em Android TV.
- Se cada TV da loja liga sozinha e volta na entrada HDMI depois da falta de energia.
- Homologação Anatel do Google TV Streamer importado.
- Preço do cabo de rede e do fixador (estimativas).
