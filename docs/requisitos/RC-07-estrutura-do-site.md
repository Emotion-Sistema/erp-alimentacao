# RC-07: estrutura completa do site (planejamento, sem código)

05/12/2026, frente `site`. Pedido do responsável: **"não crie nada do site agora, é somente vermos
possibilidades e estruturarmos tudo"**. Este documento organiza o que já foi decidido no RC-07 v2,
o que o sistema já tem pronto e pode alimentar o site, as possibilidades novas e as decisões que
faltam. Nenhuma linha de código até o "ok" do responsável.

Base: `RC-07-site-institucional.md` (o quê), `RC-07-sugestoes-no-dia-a-dia.md` (S1 a S13),
`RC-21-app-do-cliente-e-clube.md` (conta do cliente), `cerebro/agenda-de-sugestoes.md`.

## 1. O que o sistema já tem e o site pode usar (desde 18/11)
| Já pronto no sistema | Etapa | No site vira |
|---|---|---|
| Produtos com descrição, categoria, ordem e **foto** | E07, migração 0016 | Cardápio com foto |
| **Alergênicos calculados da ficha** (S1) | E08, decisão 0026 | Selos de alergênico em cada prato |
| Horários por categoria e canal, segunda fechado | E07, decisão 0016 | "Aberto agora · cozinha até 23h" e horário de cada categoria |
| **Disponibilidade calculada do estoque** ("acabou") | E12, decisão 0033 | "Acabou por hoje" (sem mostrar quantidade) |
| Pedidos reais com linha do tempo | E11 a E15 | "Mais pedidos da semana" (só o nome do produto, nunca números) |
| **Estimativa de tempo pela fila real** | E16, decisão 0037 | S13 "espera de cerca de 15 min" (após semanas de dados) |
| Comanda pela mesa por QR | E13, RC-20 | Link "Ver o cardápio na mesa" já existe na loja |
| Funcionários com cargo e situação | E03 | Equipe no site (com autorização) |
| Avisos no sino por cargo | E05 | Aviso de orçamento novo de empresa |
| Prato do dia escolhido à mão (resposta de 19/11) | — | S2 "Hoje no almoço" precisa só da tela de escolha |

## 2. Mapa do site (endereços e conteúdo)
| Endereço | Página | Blocos (de cima para baixo) | De onde vem |
|---|---|---|---|
| `/` | Início | Faixa principal com foto e frase · selo "Aberto agora" · Hoje no almoço · as 4 frentes · destaques · mais pedidos · faixa Para empresas · faixa 60 Sabores · depoimentos · mapa e horário | CMS + sistema |
| `/cardapio` | Cardápio | Busca e filtros (selos, alergênicos) · categorias com horário · produtos com foto, descrição, selos, "acabou por hoje" · aviso de imagem ilustrativa · botões de pedido | Sistema (vitrine) |
| `/cardapio/<produto>` | Um produto | Foto grande, descrição, alergênicos, horário da categoria, "combina com", compartilhar no WhatsApp | Sistema |
| `/para-empresas` | Para empresas | Os 3 serviços · como funciona em 4 passos · portfólio · depoimentos · perguntas · formulário de orçamento · kit em PDF | CMS + formulário |
| `/para-empresas/coffee-break` | Coffee break e café | Formatos, o que inclui, mínimo de pessoas, antecedência, fotos, perguntas, orçamento | CMS |
| `/para-empresas/almoco-corporativo` | Almoço corporativo | Avulso e convênio (S9), cardápio da semana, entrega ou na casa | CMS + sistema |
| `/para-empresas/eventos` | Eventos no espaço | Tipos, capacidade, fotos do espaço, reserva (S6) | CMS |
| `/quem-somos` | Quem somos | Missão, visão, valores · história em linha do tempo · como trabalhamos · equipe por setor | CMS + funcionários |
| `/visite` | Visite e contato | Endereço, mapa (abre só ao tocar), como chegar, horário com feriados, WhatsApp, Instagram, formulário de contato | Sistema + CMS |
| `/agenda` | Agenda (S7) | Eventos futuros com data, foto e texto | CMS |
| `/sorvetes-60-sabores` | 60 Sabores | Apresentação pela regra da franquia | CMS (só com autorização) |
| `/trabalhe-conosco` | Trabalhe conosco | Vagas abertas e formulário com currículo | CMS + formulário (evolução) |
| `/privacidade`, `/termos` | Textos legais | Versão com data | CMS |
| `/sitemap.xml`, `/robots.txt` | Para o Google | Gerados sozinhos | Sistema |
| qualquer outro | Página não encontrada | Atalhos para cardápio e contato | Fixo |

Menu do topo: Cardápio · Para empresas · Quem somos · Visite · botão **Peça agora**. Rodapé:
endereço, horário, redes, privacidade.

## 3. Como as peças se ligam (arquitetura, decisão 0003 mantida)
- **Três aplicativos, um banco:** `site` (vitrine, este RC), `loja` (pedido, mesa, delivery e conta
  do cliente, RC-08/20/21) e `gestao` (onde se edita tudo). O botão "Peça agora" leva à `loja`
  quando o delivery existir; até lá, iFood e WhatsApp.
- **Vitrine só de leitura:** o site lê o banco por um papel próprio (`erp_site`) que só enxerga
  visões públicas (produto público, categoria com horário, disponibilidade sim/não, alergênicos,
  conteúdo publicado do CMS, cartões de equipe autorizados). Sem acesso a preço, custo, estoque,
  pedidos, pessoas. A loja hoje usa `erp_app` (pendência anotada na E13); o site já nasce separado.
- **O que o site grava:** só formulários (orçamento, contato, currículo) e medição de visitas, por
  rotas próprias com limite de envios, campo-armadilha, chave contra envio duplo e consentimento.
  Gravação por função do banco restrita, não por acesso livre às tabelas.
- **Páginas prontas com antecedência e cache:** o site continua no ar com a gestão em manutenção;
  mudança publicada aparece em até 1 minuto.
- **Fotos:** guardadas no servidor, com tamanhos gerados sozinhos e entram no backup (E22).

## 4. O CMS por dentro (tipos de conteúdo)
| Tipo | Campos principais | Quem edita / publica |
|---|---|---|
| Página | título, endereço, menu, blocos em ordem, título e descrição para o Google, imagem de compartilhar | edita: dono, adm, gerente geral · publica: dono e adm |
| Bloco | tipo (faixa, texto, galeria, vídeo, cartões, depoimentos, perguntas, equipe, valores, linha do tempo, botão, mapa, formulário, destaques) e conteúdo | igual |
| Foto/vídeo | arquivo, texto alternativo, corte para celular, créditos, autorização | igual |
| Aviso/campanha | texto, onde aparece, entra em, sai em | igual |
| Serviço para empresas | nome, o que inclui, mínimo, antecedência, perguntas, fotos | igual |
| Trabalho do portfólio | evento, mês, nº de pessoas, fotos, empresa (só com autorização) | igual |
| Depoimento | texto, nome mostrado, autorização | igual |
| Evento da agenda | data, hora, texto, foto | igual |
| Valores, missão, visão, história | textos e marcos com ano | igual |
| Cartão da equipe | vem do funcionário; frase, prato preferido, foto, autorização | funcionário propõe, dono e adm aprovam |

Todo tipo tem rascunho, prévia, publicar/agendar, versões com autor e horário e arquivo (nada se
apaga).

## 5. Na gestão (telas novas, visual Balcão)
- **Site:** Páginas · Fotos e vídeos · Avisos · Agenda · Quem somos · Equipe no site · Ajustes (links,
  textos legais, Google).
- **Empresas:** Oportunidades (Nova · Em conversa · Proposta enviada · Fechada · Perdida), detalhe
  com histórico, responder pelo WhatsApp, proposta em PDF (S10), relatório por mês e serviço.
- **Hoje no almoço** (S2): escolher os pratos do dia (aparece no site, na TV e no delivery).
- **Painel do site:** visitas por página, cliques em iFood e WhatsApp, orçamentos, de onde vieram.

Ações novas na matriz: `site.editar`, `site.publicar`, `empresas.ver`, `empresas.gerenciar`,
`equipe.site`, `almoco.escolher` (hipótese: quem já pode `cadastros.gerenciar`).

## 6. Possibilidades novas (além das S1 a S13, para o responsável escolher)
| # | Possibilidade | Por que vale | Depende de |
|---|---|---|---|
| P1 | **Mais pedidos da semana** calculado das vendas reais | Vitrine que se atualiza sozinha | E11 (feita) |
| P2 | **"Combina com"** no produto (o que mais se pede junto) | Ajuda a escolher; depois vira sugestão no delivery | E11 |
| P3 | **Ingredientes do prato** (só os nomes, da ficha técnica, sem quantidades) | Transparência; combina com os alergênicos | E08 (feita) |
| P4 | **Horário especial de feriado** no site e no Google, vindo da exceção do cadastro | Ninguém chega com a loja fechada | horários (feito) |
| P5 | **"Cozinha fecha em 40 min"** perto do fim do dia | Evita cliente frustrado às 22h50 | horários (feito) |
| P6 | **Selo "Imagem ilustrativa"** nas fotos feitas com IA (aceitas em 19/11) | Evita reclamação de "veio diferente da foto" | fotos (feito) |
| P7 | **Letra grande e alto contraste** no site, como já existe na gestão | Acessível para todos | — |
| P8 | **Prévia bonita no WhatsApp** de cada produto e página | Cliente compartilha e vira divulgação | — |
| P9 | **Página de cada serviço para empresas pensada para o Google** ("coffee break em Juiz de Fora") | É assim que a empresa procura | E25.3 |
| P10 | **Formulário de orçamento que calcula a antecedência** e já avisa se a data é curta | Menos ida e volta | E25.3 |
| P11 | **Cardápio da semana do almoço corporativo** publicado pela tela do S2 | Empresas planejam o pedido | S2 |
| P12 | **QR Code do site no balcão e nas embalagens** levando ao cardápio e ao Clube | Traz o cliente para o canal próprio | E25.2 / RC-21 |

## 7. Ordem de construção (mantida, com ajustes)
| Parte | Entrega | Pede ao responsável |
|---|---|---|
| E25.1 | Casca, Início (sem dados), Quem somos e Visite com texto provisório, privacidade, 404, mapa do site, P7, P8 | endereço, links |
| E25.2 | Vitrine só de leitura (`erp_site`), Cardápio e produto, "Aberto agora", horários, alergênicos, "acabou", P1, P3 a P6 | — |
| E25.3 | Para empresas, formulário → oportunidades, sino, P9, P10 | mínimos, capacidade, área |
| E25.4 | CMS base | — |
| E25.5 | CMS completo, S2, S7, P11, lembrete S4 | — |
| E25.6 | Equipe no site | modelo de autorização |
| E25.7 | Medição própria, dados para o Google, kit em PDF, teste de carga leve | — |
| Depois | S10, S3, P2, P12; S6/S8 já liberados pela E17 (agenda) | — |

## 8. Ir ao ar
1. Domínio comprado (o responsável). 2. Servidor de produção com os cadastros reais (hoje só existe
a homologação; ver E23). 3. "Publique tudo". **Decisão futura:** colocar o site no ar antes do
resto do sistema (produção só com cadastros e site) ou esperar a E23 completa.

## 9. Conteúdo que precisa existir (inventário)
| Conteúdo | Quem | Situação |
|---|---|---|
| Endereço, links iFood, WhatsApp, Instagram | responsável | falta |
| Missão, visão, valores, marcos da história | dono | falta (o Claude lapida) |
| Fotos da casa, do espaço e de eventos | marketing | falta |
| Fotos dos produtos | marketing | no sistema (parte com IA) |
| Serviços para empresas: mínimos, antecedência, capacidade, área | dono | falta |
| Depoimentos e logos de empresas (com autorização) | dono | falta |
| Modelo de autorização de imagem | jurídico ou contador | falta |
| Privacidade e termos | o Claude rascunha, o cliente valida | falta |
| Autorização da franqueadora para a página 60 Sabores | responsável | falta |

## 10. Decisões que faltam (do responsável)
1. ~~Quais possibilidades P1 a P12 entram.~~ **Todas, em 05/12/2026.**
2. Site no ar antes do resto do sistema ou junto (seção 8).
3. Foto com IA: mostrar o selo "Imagem ilustrativa" (P6)?
4. "Mais pedidos" (P1) pode aparecer, mesmo sem números?
5. Quando começar a construir (e em qual ordem com o delivery).

## 11. Cardápio fácil de achar e pedido pelo site (ideia nº 17, 05/12/2026)
Pedido do responsável: **"quero um fácil acesso ao cardápio ou um subdomínio para o cardápio, pois
deverá ser possível fazer pedido pelo site também. Não temos limites aqui, quero o mais completo."**
Respostas anteriores: P1 a P12 **todas aprovadas** (05/12/2026).

### 11.1 Um cardápio só, para ver e para pedir
O cardápio do site e o do delivery são **a mesma página**. Hoje ela mostra os produtos; quando o
delivery próprio (E26 a E29) estiver pronto, os mesmos produtos ganham o botão **Adicionar** e o
carrinho aparece, sem trocar de site nem de cardápio. Por isso o cardápio da E25.2 é construído já
como parte da `loja` (o aplicativo que faz pedido, mesa e conta do cliente), e o site o mostra no
mesmo domínio.

### 11.2 Endereços (recomendação)
| Endereço | Para quê |
|---|---|
| **`emotionjf.com.br/cardapio`** | O cardápio principal, para ver e pedir. É o link que vai no Instagram, no Google, nas embalagens e nos QR Codes |
| `emotionjf.com.br/pedir` | Atalho curto para falar ("peça em emotionjf.com.br/pedir"); abre o cardápio já no modo de pedido |
| `cardapio.emotionjf.com.br` e `pedir.emotionjf.com.br` | Também funcionam: levam ao endereço principal (quem digitar qualquer um chega) |
| `emotionjf.com.br/mesa/<código>` | A comanda pela mesa (RC-20), que já existe |
| `emotionjf.com.br/conta` | Conta do cliente e Clube (RC-21) |

Por que tudo no mesmo domínio em vez de um subdomínio separado: o cliente entra uma vez só (a conta
vale no site, no pedido e na mesa), o Google junta a força do site e do cardápio, e é um endereço
só para divulgar. Os subdomínios existem só como atalho.

### 11.3 Preço (decisão nova)
O cardápio é sem preço (18/11/2026), mas **quem pede precisa ver o preço**. Proposta: o preço
aparece no cardápio assim que o pedido pelo site estiver ligado (antes disso continua sem preço).
Alternativa: sem preço até a pessoa tocar em "Fazer pedido". **Responsável decide.**

### 11.4 Para ser o mais completo (O1 a O24, propostas)
| # | O quê | Como fica no dia a dia | Entra em |
|---|---|---|---|
| O1 | **Formas de receber:** entrega, retirada no balcão, comer no local (mesa por QR, pronto), agendado | O cliente escolhe na primeira tela | E26 |
| O2 | **Pedido agendado** (hoje mais tarde ou outro dia) e pedido feito com a loja fechada vira agendado para a abertura | Almoço de amanhã pedido hoje à noite | E26 |
| O3 | **Cafeteria Express:** pede pelo celular e retira no balcão sem fila (combina com o "Express" da marca) | Café pronto quando a pessoa chega | E26 |
| O4 | **"Estou chegando"** na retirada: a cozinha embala no tempo certo | Nada esfria esperando | E28 |
| O5 | **Retirar no carro:** placa e cor do carro, o atendente leva | Para quem não quer estacionar | E28 |
| O6 | **Pedido em grupo:** link do carrinho compartilhado, cada um põe o seu e paga a sua parte (reaproveita a comanda da mesa, RC-20) | Escritório pede junto | depois da E27 |
| O7 | **Tamanhos, adicionais, combos e observação** por item | Igual ao balcão | E26 |
| O8 | **Filtro por alergênico** ("sem glúten", "sem leite") e "acabou por hoje" | Escolha segura | E25.2 / E26 |
| O9 | **Endereço por CEP**, ponto no mapa, complemento e referência; vários endereços na conta | Motoboy acha de primeira | E26 |
| O10 | **Área e taxa por bairro ou distância**, pedido mínimo, frete grátis acima de um valor (configurável) | Calculado no servidor | E26 |
| O11 | **Pagamento:** Pix e cartão online; pagar na entrega (dinheiro com troco ou cartão), se a casa quiser; carteiras do celular só se o provedor oferecer | Sem cobrar errado | E27 (provedor a escolher) |
| O12 | **Desconto de funcionário, cupom, Clube e vale-presente** no mesmo pedido (vale o maior desconto, RC-13) | Regra única | E26, RC-21, S11 |
| O13 | **Gorjeta opcional para o entregador**, repassada na prestação de contas (RC-14) | Transparente | E29 |
| O14 | **Acompanhamento ao vivo** com etapas, previsão pela fila real e "saiu para entrega" | Menos ligação "cadê meu pedido" | E28 |
| O15 | **Notificações no celular** (avisos do navegador, sem custo) a cada etapa | O cliente não precisa ficar olhando | E28 |
| O16 | **Código de entrega** de 4 dígitos | Acaba o "não recebi" | E29 |
| O17 | **"Algo errado?"** dentro do pedido: motivo, foto, resposta do gerente, estorno ou cortesia registrados | Problema resolvido com rastro | depois da E28 |
| O18 | **Avaliação do pedido e de cada item** (liga ao S8) | Qualidade medida por prato | depois da E28 |
| O19 | **"Pedir de novo", favoritos e carrinho salvo** na conta | Pedido em 2 toques | E26 / RC-21 |
| O20 | **"Combina com"** (P2) e bebida sugerida no carrinho | Ticket maior sem forçar | E26 |
| O21 | **A loja controla a demanda:** pausar, aumentar o prazo, limite de pedidos por faixa de horário, tirar um item só do delivery | Cozinha nunca afoga | E26 |
| O22 | **Botão "Pedir on-line" no perfil do Google** e link na bio do Instagram apontando para o cardápio | Cliente pede de onde já está | 👉 responsável, após E26 |
| O23 | **Proteção contra fraude:** primeiro pedido com limite, pagar na entrega só para quem já pediu, telefone ou e-mail confirmado | Sem pedido falso | E26 / E27 |
| O24 | **Pedido de empresa:** CNPJ, data marcada, nota em nome da empresa e, se for convênio, na fatura do mês (S9) | Empresas pedem pelo site | depois da E21 e da E27 |

Já previstos no RC-08 e no RC-21 (não repetidos acima): pagamento confirmado antes da cozinha,
reserva de estoque, um pedido = uma cobrança = uma baixa, estorno automático, aplicativo instalável,
conta do cliente com CPF protegido e Clube.

### 11.5 Dependências para o pedido pelo site funcionar
1. E19 (Pix integrado) e escolha do provedor de pagamento com conta de testes (👉 responsável).
2. E20 (nota fiscal) para emitir a nota do pedido online.
3. E26 a E29 (loja online, pagamento, acompanhamento, entregas) e RC-21 (conta do cliente).
4. Área de entrega, taxa e regras do motoboy (pendências do roteiro).
Até lá, o cardápio do site funciona só para ver, com os botões iFood e WhatsApp.
