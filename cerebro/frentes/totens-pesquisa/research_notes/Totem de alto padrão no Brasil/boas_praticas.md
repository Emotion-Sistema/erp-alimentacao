# Boas práticas e evidências para totem de autoatendimento de alto padrão (mundo, com foco no Brasil)

Pesquisa feita em 22/12/2026. Legenda de confiabilidade usada abaixo:
**[INDEP]** = estudo acadêmico ou levantamento independente; **[EMPRESA]** = número divulgado pela própria rede (balanço, teleconferência); **[FORNECEDOR]** = material de quem vende totem/software (marketing); **[IMPRENSA]** = resumo de imprensa setorial sobre fonte primária.

## 1. UX: o que separa um totem excelente de um mediano (atração, navegação, produto, carrinho, pagamento, erro)

### Takeaway
A evidência disponível sobre UX de totem é quase toda de fornecedores (Acrelec, Tillster), não de estudos independentes. Os princípios convergem: legibilidade acima da marca, foto clara com texto, carrinho sempre visível, sequência de etapas indicada, sair e editar sempre possível, e dois caminhos (quem já sabe o que quer e quem quer explorar). Não encontrei referências públicas confiáveis de tempo de pedido, número de toques ou tempo de inatividade ideal.

### Cited Findings
- Guia "10 Guiding Principles for Kiosk Interactions and Experiences" (Acrelec, 2024) **[FORNECEDOR]**. Método declarado: 275 observações em 3 lanchonetes, cerca de 50 entrevistas rápidas e 16 entrevistas presenciais. A amostra é pequena e o próprio texto diz que as observações têm "mais de 15 anos". Princípios — [Acrelec PDF](https://acrelec.com/wp-content/uploads/2024/03/10-Guiding-Principles-for-Kiosk-UX_2024.pdf):
  - **Legibilidade acima da marca:** visual muito "de marca" parece poluído e aumenta a sensação de pressa. Recomenda **fundo branco**, que os usuários preferiram.
  - **Fotos:** o produto precisa ficar claro na foto, sempre com chamada para ação e texto simples. Não existe tamanho único: depende da tela.
  - **Categorias com ícone genérico ou rótulo de texto**, não com foto de um produto específico. Com foto, quem não conhece a marca se confunde.
  - **Promoções e combos não incomodam** quando mostram economia real, têm botão claro e **a saída está sempre visível**. Recomenda nunca "prender" o cliente.
  - **Fidelidade sem exagero:** botão de fidelidade menor que o de concluir o pedido, opção de pular bem visível para quem não é membro, e convite para o programa **depois** da compra, não antes.
  - **Checklist de retorno visual:** carrinho que enche à medida que o cliente pede; indicador de etapas (Pedido > Pagamento > Recibo); opção de alterar ou cancelar sempre disponível; tela de resumo; foto e texto juntos no resumo.
  - **Carrinho sempre visível** (o usuário espera no canto superior direito). Esconder o carrinho aumenta o tempo de pedido, os erros e o abandono. Evitar rolagem que tire o carrinho da vista.
  - **Reduzir o estresse** (a pessoa sente a fila atrás): setas e rolagem precisam ser bem visíveis, porque "tela de totem não se comporta como celular".
  - **O cliente desconfia do totem** quando acha que o produto que quer está indisponível, que o aparelho vai travar ou que não vai conseguir usar.
  - **Deixar errar:** sempre um botão para modificar o item ou o pedido.
  - Escala de desconforto de 0 a 3 para auditar a jornada (3 = obriga o usuário a repetir a tarefa).
- Tillster, 2025 Phygital Index **[FORNECEDOR, pesquisa com 1.500 consumidores dos EUA de fast food e fast casual, abril de 2025]**:
  - 61% dos usuários de totem querem mais totens nos restaurantes (57% em 2024 e 36% em 2023).
  - 42% pedem em totem pelo menos uma vez por semana.
  - Recomenda caminhos rápidos para os "beeliners" (sabem o que querem) e navegação livre, sem excesso, para os "explorers".
  - O consumidor espera que pedido, fidelidade e pagamento funcionem quase igual em todos os canais.
  - Fontes: [Restaurant Dive, abr/2025](https://www.restaurantdive.com/news/tillster-phygital-report-2025-kiosks-preference-increasing-us-consumers/745162); [PDF Tillster](https://static1.squarespace.com/static/55d63b21e4b042e96ce8f926/t/67fc5d440a96f00864e04d66/1744592215232/2025+Phygital+Index+Tillster.pdf); [Food On Demand, abr/2025](https://foodondemand.com/04142025/the-2025-phygital-index-report-points-to-kiosk-comfort-and-loyalty-confusion/)
- Conforto e preferência **[FORNECEDOR, sem fonte primária indicada]**: 72% dos consumidores se dizem confortáveis com totens (eram 59% um ano antes); cerca de dois terços preferem o totem a esperar o caixa; mais de 80% da geração Z se diz confortável. Ano e fonte originais não informados — [Katalyst, jun/2026](https://www.katalystos.com/blog/do-self-order-kiosks-actually-pay-off)
- Como um especialista brasileiro do setor resume **[IMPRENSA BR]**: o totem sozinho não aumenta o ticket. O resultado depende do cardápio, dos adicionais, do preço e da experiência de compra. Indicadores a acompanhar: ticket médio, itens por pedido e participação do totem nas vendas — [Food Connection](https://www.foodconnection.com.br/tecnologia/totem-de-autoatendimento-como-tecnologia-impacta-o-food-service/)

### Inferences
- Para um negócio com ERP próprio que decide sozinho o que está à venda (RC-09), "o cliente acha que o produto está indisponível" (princípio 9 da Acrelec) é um ponto forte: o totem só mostra o que existe de verdade. Item esgotado deve sumir ou aparecer "esgotado hoje" antes do clique, nunca no pagamento.
- "Alto padrão" no visual combina com o princípio de legibilidade: fundo claro, muito respiro, foto profissional padronizada (mesmo ângulo, luz e fundo) e a marca discreta. Excesso de marca tende a parecer poluído.
- Dois caminhos desde o primeiro toque: "Repetir meu pedido / Favoritos" (para o "beeliner", via QR do app) e "Ver cardápio" (para o "explorer").

### Gaps
- Não encontrei estudo independente com tempo médio de pedido em totem, número ideal de toques, tempo de inatividade (idle timeout) recomendado nem padrão técnico de foto. Os números que circulam em blogs não têm fonte primária.
- Não encontrei pesquisa sobre a percepção de higiene da tela de toque depois de 2022.
- Não encontrei dado de abandono de pedido publicado por rede ou estudo independente.

## 2. Venda adicional (upsell e cross-sell): quanto o ticket sobe, quais ofertas funcionam e onde parar

### Takeaway
A única medição independente encontrada (Universidade de Hamburgo, 20 restaurantes) mostra gasto de **14 a 16% maior** no totem do que no balcão. Os 20 a 35% citados por fornecedores e o "+30% do McDonald's" são números de empresa ou de marketing. Parte do efeito vem da menor pressão social: o cliente se sente menos observado e pede mais, inclusive itens mais calóricos. Isso traz uma questão ética e a necessidade de limitar a quantidade de ofertas. Não existe limite validado de quantas ofertas incomodam: o caminho certo é testar (A/B) e medir receita por pedido iniciado, não aceitação de oferta.

### Cited Findings
- **Universidade de Hamburgo (2023) [INDEP, acadêmico]:** com dados de transações de 20 restaurantes de fast food, quem pede no totem gastou em média **14% e 16%** mais (dois estudos) do que no balcão. Os pedidos tinham **32% mais açúcar e 42% mais gordura trans**. Os autores apontam duas causas: o totem oferece complementos com mais persistência, e há menos pressão social, porque a pessoa se sente menos observada e julgada — [Uni Hamburg, ago/2023](https://www.uni-hamburg.de/en/newsroom/forschung/2023/0816-fv-24-bwl-marketing.html)
- **Duke/McDevitt [INDEP, acadêmico, dados de 2007 a 2011]:** mais de 160 mil pedidos de uma pizzaria da Carolina do Norte. Pedidos online tiveram 14% mais instruções especiais (personalização) e cerca de 100 kcal a mais do que os pedidos por telefone. O efeito é a mesma lógica da menor interação social — [Duke Fuqua](https://www.fuqua.duke.edu/duke-fuqua-insights/mcdevitt-self-service)
- **USF, Journal of the Academy of Marketing Science [INDEP]:** mais de 23 mil pedidos; 61% dos pedidos digitais foram classificados como não saudáveis, mais de 3 pontos acima dos não digitais — [Yahoo News/USF](https://news.yahoo.com/news/more-likely-order-more-unhealthy-172058468.html)
- **Contraponto [INDEP, tese de mestrado, UNT 2019]:** num experimento 2x2, o totem foi mais rápido mas vendeu **menos** do que o caixa. É um estudo isolado, com desenho de laboratório — [UNT Torres Thesis 2019](https://digital.library.unt.edu/ark%3A/67531/metadc1505242/m2/1/high_res_d/TORRES-THESIS-2019.pdf)
- **Shake Shack [EMPRESA, teleconferência do 1º tri/2024, maio de 2024]:** o ticket no totem fica "high teens" (perto de 17 a 19%) acima dos outros canais da loja, graças a melhorias recentes nas ofertas. O totem virou o **maior canal de pedidos** da rede. Pedidos no totem incluem mais itens premium por tempo limitado e adicionais — [Restaurant Dive, mai/2024](https://www.restaurantdive.com/news/shake-shack-kiosks-largest-order-channel/714991/); [NRN](https://www.nrn.com/fast-casual/shake-shack-benefits-from-improved-kiosk-operations)
- **McDonald's [EMPRESA, antigo]:** alta de cerca de 30% no valor médio do pedido nos primeiros testes de totem, número divulgado pela rede e não independente. Uma estimativa conservadora, atribuída a medições independentes, fica em **8 a 15%**. O autor trabalha para um fornecedor de totens e não cita a fonte — [Katalyst, jun/2026](https://www.katalystos.com/blog/do-self-order-kiosks-actually-pay-off)
- **Tillster 2025 [FORNECEDOR]:** 76% dos usuários de totem já compraram mais do que pretendiam pelo menos algumas vezes; 62% já se surpreenderam com um item ou personalização que não conheciam — [Restaurant Dive, abr/2025](https://www.restaurantdive.com/news/tillster-phygital-report-2025-kiosks-preference-increasing-us-consumers/745162)
- **Faixas de fornecedores [FORNECEDOR]:** Future Ordering diz +35%; INFI diz +25%; Tillster é citada com +20% no valor do pedido; a faixa comum em blogs é de 10 a 30% — [Future Ordering](https://www.futureordering.com/news/elevate-your-qsr-business-with-self-service-kiosks---the-path-to-increased-revenue-and-customer-satisfaction); [7shifts](https://www.7shifts.com/blog/self-order-technology-and-the-customer-experience/)
- **Relatório global da RBR (2024) [IMPRENSA sobre consultoria]:** redes de fast food relatam aumento do ticket médio como efeito direto do totem (sem percentual no resumo). O parque de totens em restaurantes cresceu 43% de 2021 a 2023, chegando a 350 mil, e deve dobrar até 2028 — [QSRweb](https://www.qsrweb.com/news/restaurant-kiosks-surge-43-from-2021-to-2023-to-350k-will-double-by-2028/)
- **Brasil [FORNECEDOR, não confirmado]:** um guia de software brasileiro diz que o ticket no totem fica 10 a 15% acima da venda tradicional e atribui o dado à Abrasel. **Não encontrei a publicação original da Abrasel** — [Sisfood](https://www.sisfood.com.br/saiba-mais/autoatendimento/guia-autoatendimento-restaurante). Fornecedores brasileiros prometem 20 a 30% sem dados verificáveis — [Zip Automação](https://blog.zipautomacao.com.br/totem-de-autoatendimento-em-restaurantes/); [Yooga](https://lp-totem.yooga.com.br/)
- **Quantas ofertas antes de incomodar [FORNECEDOR, regra prática sem dados]:** redesenhar se houver **mais de 3 ofertas por pedido**, botões assimétricos (o "não" escondido) ou abandono acima de 8%. Exemplo do texto: 15% de aceitação com 12% de abandono pode render menos do que 8% de aceitação com 3% de abandono. Recomenda medir pedidos concluídos sobre pedidos iniciados e cruzar o abandono com o número de ofertas exibidas — [SeenLabs](https://seenlabs.com/blog/pop-up-fatigue-how-aggressive-upselling-backfires-on-kiosk-conversions)
- **Ofertas aceitas sem parecer insistência [FORNECEDOR]:** quando mostram economia real, têm botão claro e a saída é sempre visível — [Acrelec 2024](https://acrelec.com/wp-content/uploads/2024/03/10-Guiding-Principles-for-Kiosk-UX_2024.pdf)
- **Efeito colateral operacional [IMPRENSA]:** quando o cliente explora e personaliza mais, o volume pedido cresce e pressiona a cozinha no pico — [Kiosk Marketplace](https://www.kioskmarketplace.com/blogs/how-self-service-retail-kiosks-change-consumer-behavior)
- **Shake Shack [IMPRENSA]:** um analista notou que o uso do totem piorou levemente o mix de cardápio, por causa das ações de marketing direcionadas. Ou seja, empurrar itens pode mexer na margem — [Restaurant Dive](https://www.restaurantdive.com/news/shake-shack-kiosks-largest-order-channel/714991/)

### Inferences
- Para planejar, use 8 a 15% de aumento de ticket. Acima disso é promessa de fornecedor. Hamburgo (14 a 16%) e Shake Shack ("high teens") ficam no topo dessa faixa e já incluem ofertas bem afinadas.
- Totem de alto padrão: no máximo 1 oferta no item (por exemplo "fazer combo" ou "adicionar bacon") e 1 no fim do pedido (bebida ou sobremesa compatível com o horário), botões "Sim" e "Não, obrigado" do mesmo tamanho, sem tela cheia bloqueando o caminho. Isso respeita a regra prática de no máximo 3 ofertas e evita padrões enganosos.
- Ofertas inteligentes sem IA complexa: o ERP já sabe o horário (café da manhã, almoço, lanche), o estoque livre (RC-09) e as fichas técnicas. Dá para sugerir só o que existe em quantidade, e até "desovar" o que está perto do vencimento, com regras simples. Sugestão por clima (bebida gelada no calor) é comum em material de fornecedor, mas **não encontrei evidência independente do ganho**.
- Por causa do achado de Hamburgo (mais açúcar e gordura), a postura "alto padrão" e ética pede mostrar calorias e alérgenos com clareza e oferecer também versões leves (salada, água, suco) entre as sugestões.

### Gaps
- Não há estudo independente sobre a posição da oferta (no item ou no fim do pedido) nem sobre ofertas por clima ou por IA com grupo de controle.
- Não encontrei dado brasileiro independente de aumento de ticket. O número atribuído à Abrasel não foi localizado na fonte original.
- Wendy's, Taco Bell e Panera não têm, nas fontes encontradas, número público de ticket no totem (a Taco Bell tem dado de voz no drive-thru, ver seção 5).

## 3. Acessibilidade: leis, processos e o que um totem acessível precisa ter

### Takeaway
Nos EUA, o risco jurídico é real: há processos e acordos (eatsa, Labcorp, CVS) e os processos da ADA Title III não param de crescer. Na Europa, o European Accessibility Act vale desde 28/06/2025 para terminais de autoatendimento (EN 301 549 + WCAG 2.1 AA). O padrão de mercado vem do McDonald's dos EUA: fone de ouvido com leitor de tela e teclado tátil, modo ampliado e "modo alcance" (interface rebaixada). No Brasil, a LBI (Lei 13.146/2015) e a NBR 9050:2020, que tem item sobre equipamentos de autoatendimento, são a base. Não encontrei norma brasileira específica de software de totem.

### Cited Findings
- **eatsa (EUA) [IMPRENSA jurídica]:** o totem foi configurado de forma que o leitor de tela não funcionava. No acordo, a eatsa se comprometeu a incluir recursos de acessibilidade no software e no hardware. Applebee's e o fabricante E la Carte aparecem num caso parecido — [Kiosk Industry, casos jurídicos](https://kioskindustry.org/legal-decisions/); [LFLegal](https://www.lflegal.com/2018/01/kiosks18/)
- **Labcorp (EUA) [IMPRENSA jurídica]:** em fev/2024, o Tribunal do 9º Circuito manteve a ação coletiva nacional (American Council of the Blind) sobre totens de check-in inacessíveis. Um caso foi a julgamento, com vitória do autor e pedido de honorários acima de US$ 10 milhões. Há recurso — [Kiosk Industry](https://kioskindustry.org/quest-diagnostics-legal-opinion/)
- **CVS MinuteClinic (EUA) [IMPRENSA jurídica]:** acordo de 2024 com a National Federation of the Blind (NFB) para tornar acessíveis os totens de check-in — [Kiosk Industry](https://kioskindustry.org/legal-decisions/)
- **Tendência [IMPRENSA jurídica]:** 3.117 processos da ADA Title III na justiça federal em 2025, alta de 27% sobre 2024 (o número é citado por fonte secundária). A regra específica de totens do Access Board foi enviada à Casa Branca em maio/2024 e retirada em 29/01/2025. Mesmo assim, o Departamento de Justiça (DOJ) mantém que o serviço oferecido por totem exige comunicação efetiva — [XPR POS](https://www.xprpos.com/posts/ada-compliance-self-order-kiosks-liability-gap); [Seyfarth ADA Title III blog](https://www.adatitleiii.com/2025/01/our-2024-ada-title-iii-recap-and-predictions-for-2025/)
- **McDonald's EUA (2021-2022 em diante) [EMPRESA + NFB]:**
  - fone de ouvido com o leitor de tela JAWS Kiosk (Vispero), conector do fone no próprio teclado, setas táteis e botão central para adicionar ao carrinho;
  - volume e velocidade da fala ajustáveis;
  - etiquetas em braille no leitor de QR, na entrada do fone, na saída do recibo e na maquininha;
  - "Magnification Mode" (ampliação) e "Reach Mode" (alcance), que leva a interface para a parte de baixo da tela.
  - O trabalho foi feito em parceria com a NFB. Depois, a NFB criticou totens novos inacessíveis, como os da loja-conceito da Times Square, ou seja, a cobertura é desigual.
  - Fontes: [McDonald's EUA, acessibilidade](https://www.mcdonalds.com/us/en-us/about-us/accessibility.html); [Restaurant Dive](https://www.restaurantdive.com/news/mcdonalds-enhances-kiosks-for-visually-impaired/606866/); [NFB](https://nfb.org/node/14691); [Vispero](https://vispero.com/?p=5207)
- **Europa, European Accessibility Act [IMPRENSA técnica]:**
  - cobre terminais de pagamento, caixas eletrônicos e terminais interativos de autoatendimento desde **28/06/2025**;
  - software avaliado pela WCAG 2.1 AA via EN 301 549 (capítulo 11); hardware pelo capítulo 8;
  - exige suporte a fone pessoal para ouvir em privacidade;
  - versão em vigor da EN 301 549: V3.2.1 (2021). Há minuta V4.1.0 (nov/2025), e espera-se que uma versão futura adote a WCAG 2.2;
  - a faixa de alcance de cerca de 38 a 122 cm citada por uma fonte secundária **não foi conferida no texto da norma**.
  - Fontes: [accessible.org](https://accessible.org/eaa-self-service-terminals/); [Digital Accessibility Centre](https://digitalaccessibilitycentre.org/blogs/Self-service-Terminals.html); [ETSI EN 301 549 v4.1.0](https://www.etsi.org/deliver/etsi_en/301500_301599/301549/04.01.00_20/en_301549v040100ev.pdf); [TetraLogical, mar/2025](https://tetralogical.com/blog/2025/03/19/understanding-the-eaa/); [TPGi](https://www.tpgi.com/are-your-self-service-kiosk-devices-and-websites-eaa-compliant)
- **Brasil:**
  - A **ABNT NBR 9050:2020** é a versão vigente e tem item sobre equipamentos de autoatendimento. O texto do item não foi acessado, porque a norma é paga — [laudo de acessibilidade da AGU que a cita](https://www.gov.br/agu/pt-br/acesso-a-informacao/acoeseprogramas/acessbilidade-nas-edificacoes-da-agu/sc-laudo-joinville-psf_psu-pdf.pdf)
  - A **LBI (Lei 13.146/2015)** adota o desenho universal como regra geral e inclui tecnologia assistiva — [guia de acessibilidade, Saúde SP](https://saude.sp.gov.br/resources/centro-pioneiro-em-atencao-psicossocial-ajje/homepage/downloads/deficiencia-e-acessibilidade/guiapraticodeacessibilidade.pdf)
  - A **NBR 16537** (sinalização tátil no piso) aparece em laudos e é relevante para o caminho até o totem — [mesmo laudo AGU](https://www.gov.br/agu/pt-br/acesso-a-informacao/acoeseprogramas/acessbilidade-nas-edificacoes-da-agu/sc-laudo-joinville-psf_psu-pdf.pdf)

### Inferences
- Um totem "altíssimo padrão" no Brasil hoje se diferencia por acessibilidade, porque quase nenhum fornecedor nacional, nas buscas feitas, divulga isso. Itens mínimos sugeridos: modo alcance (cardápio na metade de baixo da tela, para cadeirantes e pessoas baixas); modo ampliado e alto contraste; textos com contraste WCAG AA; alvos de toque grandes; leitura em voz pelo fone (conector P2 ou teclado tátil) ou, como alternativa mais simples, **continuar o pedido no próprio celular via QR** (o celular já tem o leitor de tela do cliente); botão "chamar atendente" sempre visível; e nunca depender só de cor, como o vermelho de "esgotado".
- Instalação física: conferir na NBR 9050:2020 a altura do alcance, a área livre para cadeira de rodas e o piso tátil até o totem antes de comprar o hardware.
- Ofertas com tempo limite (contagem regressiva) e tela que expira rápido prejudicam quem usa leitor de tela ou lê devagar. O tempo de inatividade deve avisar e permitir "preciso de mais tempo" (WCAG, critério 2.2.1, ajuste de tempo).

### Gaps
- O conteúdo exato do item de autoatendimento da NBR 9050:2020 (alturas, alcance) não foi obtido: norma paga.
- Não encontrei processo ou TAC brasileiro sobre totem inacessível em restaurante.
- Não encontrei acordo específico de restaurante com valor em 2024-2025 nos EUA (os maiores casos são de saúde: Labcorp e CVS).
- As medidas da ADA (alcance de 15 a 48 polegadas, seção 308) e as exigências de saída de voz dos caixas eletrônicos (seção 707) são referência conhecida, mas **não foram conferidas nesta rodada**. Ver [ADA Standards, Access Board](https://www.access-board.gov/ada/).

## 4. Operações: cozinha, estoque em tempo real, capacidade, monitoramento, métricas

### Takeaway
As fontes encontradas reforçam que o totem só gera valor se estiver ligado de ponta a ponta: o que está esgotado precisa sumir na hora, o pedido precisa cair na cozinha e a cozinha precisa aguentar o volume extra (pedidos maiores e mais personalizados). Para dimensionar a cozinha e os indicadores, a evidência é sobretudo de fornecedores.

### Cited Findings
- **Fornecedor [FORNECEDOR]:** totens aumentam de 10 a 20% a capacidade no horário de pico; economia de US$ 500 a 1.050 por semana em mão de obra por loja ("estudos de caso" sem fonte); 45% dos operadores dizem não ter funcionários suficientes (sem fonte) — [Katalyst, jun/2026](https://www.katalystos.com/blog/do-self-order-kiosks-actually-pay-off)
- **Personalização e exploração aumentam o volume e pressionam a cozinha no pico [IMPRENSA]** — [Kiosk Marketplace](https://www.kioskmarketplace.com/blogs/how-self-service-retail-kiosks-change-consumer-behavior)
- **Medir conversão, não clique em oferta [FORNECEDOR]:** pedidos concluídos sobre pedidos iniciados, abandono por etapa e abandono cruzado com o número de ofertas exibidas — [SeenLabs](https://seenlabs.com/blog/pop-up-fatigue-how-aggressive-upselling-backfires-on-kiosk-conversions)
- **Indicadores sugeridos no Brasil [IMPRENSA BR]:** ticket médio, itens por pedido e participação do totem nas vendas — [Food Connection](https://www.foodconnection.com.br/tecnologia/totem-de-autoatendimento-como-tecnologia-impacta-o-food-service/)
- **Escala no Brasil [EMPRESA]:**
  - Arcos Dorados (McDonald's na América Latina): canais digitais (app, delivery, totens e pedido antecipado) foram **61% das vendas do sistema em 2025** (US$ 3,7 bilhões) — [Arcos Dorados, 20-F 2025, SEC](https://www.sec.gov/Archives/edgar/data/0001508478/000162828026028950/arco-20251231.htm)
  - O presidente da divisão Brasil disse (jan/2026) que **70% dos pedidos do McDonald's no Brasil começam numa tela** — [Meio & Mensagem](https://www.meioemensagem.com.br/nrf/mcdonalds-a-estrategia-de-converter-dados-em-ofertas)
  - Uma reportagem cita 32% de digital no faturamento Brasil no 3º tri/2025. O número diverge dos 61% (talvez outra metodologia) e precisa ser conferido — [Saipos notícia](https://saipos.com/noticia/mc-donalds-abaixo-da-inflacao)

### Inferences
- Já previstos no projeto (RC-01, RC-09, RC-10), estes itens são o "padrão alto" que muita rede não tem:
  - item esgotado some do totem em segundos;
  - o pedido do totem cai sozinho no setor certo com baixa única;
  - a estimativa de tempo aparece ao cliente na confirmação.
- Propostas operacionais de alto padrão, sem evidência numérica nas fontes encontradas:
  - **controle de capacidade** (quando a fila da cozinha passar de X minutos, o totem mostra o tempo estimado maior, ou esconde temporariamente itens demorados como porções);
  - **"pagar no caixa"** como opção, com pedido só liberado para a cozinha depois do caixa marcar Pago, coerente com "só o caixa marca Pago";
  - **número de mesa / plaquinha** para entrega na mesa;
  - **painel de "pedido pronto"** com número ou nome;
  - **monitoramento remoto** (totem offline, impressora sem papel, maquininha desconectada);
  - **cardápio atualizado pelo ERP**, sem reinstalar nada;
  - **funil de conversão por etapa** no painel do gestor.

### Gaps
- Não encontrei estudo independente sobre controle de capacidade (order throttling), armários de retirada (pickup lockers) em restaurante de loja única, ou testes A/B de totem com resultados publicados.
- Não pesquisei a fundo gerenciamento de dispositivos (MDM) e quiosque Android (modo de app fixo), por limite de tempo; fica para a pesquisa de fornecedores.

## 5. Fidelidade, app, identificação do cliente e tecnologias emergentes (voz, IA, rosto)

### Takeaway
O consumidor espera que fidelidade, pedido e pagamento funcionem igual em todos os canais (Tillster 2025), mas a fidelidade não deve atrapalhar o pedido (Acrelec). O reconhecimento facial é a opção mais arriscada: processos nos EUA (PopID/Steak 'n Shake, lei BIPA), críticas da EFF e, no Brasil, biometria é **dado sensível** na LGPD (art. 11), com fiscalização ativa da ANPD. A IA de voz da Taco Bell mostrou erros em 2025 e melhora pequena de vendas (+1,5% atribuído às ofertas automáticas). Identificar o cliente por QR do app é o caminho de menor risco.

### Cited Findings
- **Fidelidade [FORNECEDOR]:** botão menor que o de concluir o pedido, pular deve ser óbvio, convite ao programa depois da compra; "a maioria dos clientes não é membro" — [Acrelec 2024](https://acrelec.com/wp-content/uploads/2024/03/10-Guiding-Principles-for-Kiosk-UX_2024.pdf)
- **Experiência igual em todos os canais [FORNECEDOR]:** um terço dos clientes trocou de restaurante favorito em 12 meses. Os motivos principais foram comida melhor (46%) e melhor custo-benefício (40%) — [Business Wire / Tillster, abr/2025](https://www.businesswire.com/news/home/20250414535235/en); [Restaurant Dive](https://www.restaurantdive.com/news/tillster-phygital-report-2025-kiosks-preference-increasing-us-consumers/745162)
- **McDonald's Brasil [IMPRENSA]:** estratégia de "converter dados em ofertas" a partir do app e das telas (jan/2026) — [Meio & Mensagem](https://www.meioemensagem.com.br/nrf/mcdonalds-a-estrategia-de-converter-dados-em-ofertas)
- **Reconhecimento facial nos EUA:**
  - a PopID instalou totens de pagamento pelo rosto em mais de 300 lojas Steak 'n Shake, e a manchete fala em ação coletiva com base na BIPA (lei de biometria de Illinois), cujos detalhes não verifiquei — [Biometric Update, set/2024](https://www.biometricupdate.com/202409/steak-n-shake-face-pay-kiosks-from-popid-draw-bipa-class-action)
  - a EFF chamou a PopID de "pesadelo de privacidade" e disse que o pagamento pelo rosto não é mais higiênico — [EFF, set/2020](https://eff.org/deeplinks/2020/09/exposing-your-face-isnt-more-hygienic-way-pay)
  - uma pesquisa citada indica que só 32% dos consumidores se sentem confortáveis em ter o rosto escaneado por empresa privada (fonte original não verificada) — [Biometric Update, ago/2023](https://www.biometricupdate.com/202308/biometrics-in-retail-sparks-concerns-among-consumers-privacy-advocates)
- **Brasil, LGPD e ANPD:**
  - dado biométrico é dado pessoal sensível, e o art. 11 limita as bases legais (consentimento específico e destacado, prevenção à fraude com respeito aos direitos do titular etc.) — [Tomada de subsídios ANPD sobre biometria, 2025](https://www.gov.br/participamaisbrasil/ts-dados-biometricos); [Nota Técnica 23/2025 ANPD](https://www.gov.br/anpd/pt-br/acesso-a-informacao/participacao-social/outras-acoes/ts-01-2025/nota-tecnica-no-23-2025-con1-cgn-anpd.pdf)
  - a ANPD abriu processo sancionador contra a Secretaria de Educação do Paraná pelo reconhecimento facial de cerca de 1 milhão de estudantes, e afastou o argumento de conveniência ("ganho de tempo" não comprovado) — [Cescon Barrieu](https://cesconbarrieu.com.br/anpd-instaura-processo-sancionador-contra-a-seed-pr-por-reconhecimento-facial-de-cerca-de-1-milhao-de-estudantes/)
  - análise doutrinária: biometria no varejo exige contrato com o fornecedor, testes de acurácia e viés, prazo de retenção e plano de incidentes — [Migalhas](https://www.migalhas.com.br/depeso/447652/reconhecimento-facial-no-varejo-e-os-limites-juridicos-da-vigilancia)
- **IA de voz (drive-thru, a referência mais próxima de "assistente de voz" em pedido):**
  - a Taco Bell disse em ago/2025 que estava repensando a IA de voz depois de erros e de um trote viral (pedido de 18 mil copos de água), com mais de 2 milhões de pedidos já processados por IA — [PYMNTS, 2025](https://www.pymnts.com/artificial-intelligence-2/2025/taco-bell-reconsiders-voice-ai-after-seeing-mixed-results/); [MH Education, set/2025](https://www.mheducation.com/highered/blog/2025/09/taco-bell-reconsiders-ai-at-the-drive-thru)
  - **[EMPRESA]** mesmo assim, expandiu para mais de 890 lojas (parceria com a Omilia); nas lojas com IA, a satisfação subiu 6% e as vendas 1,5% por ofertas automáticas; meta de 1.500 lojas até o fim de 2026 (não confirmada) — [Restaurant Business](https://www.restaurantbusinessonline.com/technology/ready-or-not-here-comes-drive-thru-ai); [TNW](https://thenextweb.com/news/taco-bell-voice-ai-drive-thru-expansion)
  - **[INDEP, cliente oculto, 2025]:** a Intouch Insight mostrou intervenção de funcionário em 30% dos pedidos na Taco Bell e 33% na Wendy's (3% no Bojangles); interação "fácil e tranquila" em 57% na Taco Bell e 23% na Wendy's — [TNW](https://thenextweb.com/news/taco-bell-voice-ai-drive-thru-expansion)
  - a Wendy's (FreshAI com Google) tinha 36 lojas em out/2024, sem resultados públicos de vendas — [Fortune, out/2024](https://fortune.com/2024/10/15/wendy-google-ai-drive-thru-expansion)

### Inferences
- Para identificar o cliente com privacidade:
  - **QR mostrado pelo app do cliente** (ou QR na tela do totem lido pelo celular) traz o nome, os favoritos, "repetir último pedido" e os pontos;
  - **CPF ou telefone** como alternativa, com máscara na tela, porque outras pessoas na fila veem;
  - **nada de rosto**: no Brasil seria dado sensível, com risco de sanção da ANPD e baixa aceitação. Não há ganho comprovado que justifique.
- Na tela de um totem, sempre mostrar só o primeiro nome e nunca dados de compra sensíveis. Sair sozinho por inatividade apaga a sessão (outra pessoa chega logo em seguida).
- Voz e IA conversacional em 2026 ainda erram demais em ambiente barulhento, e o dado de ganho é pequeno e de empresa. Para alto padrão, a IA cabe melhor "nos bastidores": ofertas por horário, estoque e histórico, busca por texto tolerante a erro ("x bacom"), e tradução de cardápio. Assistente de voz fica como recurso opcional de acessibilidade, não como canal principal.
- Sustentabilidade, nas práticas de mercado (sem evidência numérica encontrada): perguntar "precisa de talheres, canudo e sacola?" (opt-in), recibo digital por QR em vez de papel, e "comer aqui" com louça.

### Gaps
- Não encontrei dado público sobre a adesão de clientes ao login por QR em totem, nem sobre o efeito de "repetir pedido" no tempo e no ticket.
- Não encontrei casos brasileiros de restaurante com reconhecimento facial em totem, nem decisão da ANPD específica sobre varejo ou restaurante.
- Não achei estudo independente sobre ofertas por clima ou por IA generativa em totem com grupo de controle.
- Não pesquisei fornecedores brasileiros de totem nem seus recursos (fica com o pesquisador de concorrentes).
