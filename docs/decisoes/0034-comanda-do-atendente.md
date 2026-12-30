# 0034: comanda no aparelho do atendente (E13)

- Data: 03/12/2026
- Status: aceita (ok do responsável em 03/12/2026: "Faça E13 completa agora mesmo")
- Assunto da sessão: E13 aplicativo do atendente

## Contexto
A E11 deixou pronta no servidor a regra do pedido (abrir, lançar, tirar, enviar com baixa única,
reserva, venda sem saldo liberada, cancelar item enviado), sem nenhuma tela. A E12 deixou o cardápio
com a situação de venda. A E13 liga isso no aparelho do atendente (roteiro: "Mesas, comanda virtual,
lançar pedido, tudo junto ou por partes, alterar pedido"; pronto quando "pedido lançado no aparelho
chega ao servidor uma única vez"), mais os critérios do RC-20 (comanda pelo QR da mesa) e da decisão
0011 (alterar com motivo e aviso). Dividida em 3 partes: (1) comanda gravada pelo atendente;
(2) alterar pedido; (3) comanda pelo QR da mesa.

## Decisão: parte 1, comanda gravada (migração 0037)
1. **Grava a cada toque.** O pedido nasce no primeiro item (mesa, balcão ou retirada); cada item vai
   para a rodada aberta no servidor. Não existe "comanda só na tela": o que está na comanda e não foi
   enviado fica guardado (é o "guardar sem enviar"), e qualquer aparelho da loja vê a mesma comanda.
2. **Uma vez só, mesmo com internet ruim.** Abrir e lançar levam uma chave criada uma vez por ação;
   sem resposta, o aparelho repete a MESMA chamada (até 3 vezes) e o servidor devolve o que já gravou.
   Mudar quantidade e observação manda o valor final (`mudarItem`), então repetir não soma; a tela manda
   junto de quanto partiu (`de`) e, se outro aparelho mudou no meio, o servidor recusa para conferir
   (o "–" do último não apaga o que outro aparelho aumentou). Limite conhecido: dois aparelhos que viam
   a mesma quantidade e tocam "+" ao mesmo tempo pedem o mesmo valor final, e isso conta como um toque
   só (é o que torna a repetição pela internet segura); a comanda atualiza e a pessoa vê. Aumentar a quantidade passa pela mesma conferência de venda
   do lançamento (horário, "acabou"). Enviar é
   seguro de repetir pela própria rodada (já era, E11). Testado com chamadas simultâneas.
3. **Produto simples soma na mesma linha**; produto com tamanho, adicionais ou combo abre a janela de
   escolher (o obrigatório trava o botão; o preço mostrado é estimativa, o servidor confere e grava o
   dele no envio). O cardápio (`GET /api/cardapio`) passa a trazer as escolhas: nomes, preços da loja e
   o que está esgotado; nada de delivery, ficha ou custo.
4. **Observação por item** (vai para o ticket da cozinha). A observação geral do pedido saiu.
5. **Enviar tudo ou por partes.** Cada item da comanda aberta tem "Enviar agora" (marcado). Desmarcado,
   ele fica para depois: na transação do envio o item sai da rodada enviada e volta, igual (mesmo autor,
   hora, cliente, escolha e observação), na rodada seguinte, como cópia que aponta para o original
   (`pedido_item.veio_de`). A rodada enviada guarda só o que foi. Falhou o envio, nada muda.
   A tela sempre manda a lista do que mostra: item lançado por outro aparelho depois da última
   atualização não vai sem ser visto. Se a rodada já foi enviada, o servidor só responde "enviado" se
   tudo o que foi pedido agora foi junto; senão responde "a comanda mudou, confira" (dois aparelhos
   enviando partes diferentes ao mesmo tempo nunca ouvem "enviado" por um item que ficou para trás).
   Mexer (mudar ou tirar) pelo id antigo do item que ficou para depois mexe na cópia. Para relatório:
   o original tem `removido_por` de quem enviou; o que tem cópia (`veio_de`) não foi "tirado".
6. **Falta de saldo:** a tela mostra o motivo e, na loja, pede login e senha do supervisor ou do
   gerente para liberar (regra da E11, decisão 0031).
7. **Balcão e retirada:** "Nome para chamar" (obrigatório na retirada, opcional no balcão; mesa não leva
   nome). Título do pedido: "Mesa 5", "Balcão: Ana", "Retirada: João", "Balcão 123".
8. **Quem vê:** quem lança (pedidos.lancar) vê qualquer comanda ABERTA da sua loja (qualquer atendente
   atende qualquer mesa); quem vê todos (supervisor, caixa) vê também as fechadas. "Meus pedidos" traz,
   para o atendente, os pedidos que ele abriu ou em que lançou; para quem vê todos, todos (a aba pede
   `pedidos.lancar`, para o supervisor entrar; os totais descontam o que foi cancelado). Outra
   unidade responde "não encontrado".
9. **Mesas:** o mapa mostra Ocupada quando a mesa tem comanda aberta, com o tempo desde que abriu, e se
   atualiza a cada 15 s; o popup diz quantos itens estão na cozinha e quantos sem enviar e leva à
   comanda. "Pedindo a conta" chega com o caixa (E17).
10. **Taxa de serviço** (resposta de 25/11/2026: a casa não cobra, mas o sistema deixa ligar):
    configuração por loja (`pedido_servico_config`, histórico; vale a última), de 0 a 20%, só na mesa.
    O pedido grava a taxa de quando abriu (`pedido.servico_porcento`); mudar a taxa não mexe em pedido
    aberto. Hipótese: só dono e administrador mudam (`configuracao.gerenciar`), em Atendimento, Meus
    pedidos. O valor do serviço é arredondado ao centavo sobre o total dos itens.
11. **Atualização:** comanda a cada 10 s, cardápio a cada 30 s, mapa e lista a cada 15 s. O tempo real
    de verdade (2 s, RC-20) vem com a parte 3.

## Decisão: parte 2, alterar pedido (migração 0038; decisão 0011)
1. **Alterar = tirar o que já foi para a cozinha.** Botão "Alterar" no item enviado: quantas unidades,
   o motivo (Lançado errado, Cliente trocou ou Outro motivo, que pede o texto), se a cozinha já começou
   (não: volta ao estoque; sim: vira perda) e um detalhe opcional. Para trocar, tira e lança o novo. A
   regra de estoque e o histórico são os da E11 (`cancelarItemEnviado`, compensatório, nada apagado);
   o tipo do motivo fica em `pedido_item_cancelamento.motivo_tipo`.
2. **Atendente só altera o próprio:** o pedido que abriu ou o item que lançou. Supervisor, gerente,
   dono e administrador alteram qualquer um. A recusa fica na auditoria.
3. **Aviso aos supervisores** a cada alteração: quem, qual pedido, o quê, estoque ou perda e o motivo.
4. **Aba "Alterações de pedidos"** em Gestão (quem vê a auditoria: dono, administrador, gerente geral):
   cada item tirado nos últimos 7, 30 ou 90 dias, com chips pelo motivo, busca, valor e quanto virou perda.
5. **Desistir da comanda:** só quando nada foi para a cozinha (não há baixa nem conta), só na loja e só
   quem abriu a comanda (ou quem vê todos: supervisor, gerente); fecha o pedido como cancelado, com
   autor e hora. Depois de enviar, só o caixa fecha. O motivo do alterar é obrigatório no servidor.
6. **Pedido fechado no meio:** toda ação trava o pedido e só DEPOIS confere se ele tem fim, em outra
   consulta; assim um envio que esperava a trava enquanto outro aparelho desistia vê o pedido fechado e
   recusa (nunca vai para a cozinha um pedido cancelado). Testado com desistir, enviar e lançar juntos.

## Decisão: parte 3, comanda pelo QR da mesa (RC-20; migração 0039)
1. **QR da mesa:** gerado na gestão (Mesas, tocar na mesa, "Gerar QR Code da mesa") por quem numera as
   mesas (`mesas.numerar`: supervisor e acima). Código aleatório de 32 caracteres; o banco guarda só o
   resumo (SHA-256). Gerar de novo troca o código: o QR impresso antes e os celulares que entraram por ele
   param de valer. O link é o da loja (`ENDERECO_DA_LOJA` ou o endereço da gestão com `loja.`).
2. **Mesa sem comanda aberta:** o celular só vê o cardápio e pode chamar o atendente. Quem abre a comanda
   é sempre o atendente (hipótese: evita mesa aberta por foto do QR).
3. **Cada celular é um cliente** ("Ana" ou "Cliente 2"), com segredo próprio num cookie HttpOnly (12 h);
   o banco guarda só o resumo (o IP não é guardado). Entrar de novo com o mesmo celular não cria outro
   cliente. No máximo 30 celulares ativos por comanda (o atendente libera vaga com "Tirar da mesa"); os
   tirados não contam desde 26/12/2026 (B2 do Portão 3, parte A, abaixo), com no máximo 12 entradas por minuto.
4. **O cliente marca, muda e tira só o que ELE marcou**, na rodada aberta, até tocar Encerrei. Vê os
   itens dos outros (rotulados "Ana", "Atendente"), sem botões. Nunca vê nome de funcionário, custo,
   estoque nem outra mesa. **Só o atendente envia** (RC-01 igual: baixa e ticket só no envio).
5. **No aparelho do atendente:** a lista de celulares (Marcando ou Encerrou), o selo "Do cliente: Ana" no
   item, o chamado com "Atendi", Voltar ao cardápio (destrava o Encerrei), Tirar da mesa (os itens não
   enviados dele saem) e **Conferir**: os itens do cliente em letra grande para ler em voz alta, com
   "Enviar os de Ana" ou "Enviar junto com os outros marcados" (quem ainda marca não vai junto). Item de quem ainda está marcando fica fora do envio por
   padrão (a caixa "Enviar agora" vem desmarcada). Com celulares na mesa a comanda atualiza a cada 2 s.
6. **Chamar o atendente:** motivos Ajustar o pedido, Pedir a conta, Outra coisa; aviso urgente ao
   atendente e ao supervisor, um por motivo até alguém tocar "Atendi". Sem ter entrado (mesa fechada ou
   foto do QR), no máximo um aviso por mesa e motivo a cada 5 minutos.
7. **Proteção da página pública:** limite de toques por minuto por celular, por mesa e por IP (tabela
   `limite_publico`, contador que a loja pode limpar; um contador por grupo de rota desde 25/12/2026, ver
   "Atualização: Portão 3" abaixo); POST só da própria origem; corpo até 8 KB;
   erros sem detalhe interno; `no-store` e `noindex`. A loja usa o papel `erp_app` (sem DDL; só no
   contador pode apagar).
8. **Fica para depois:** foto e alérgenos na página da mesa; etapas do preparo para o cliente (E14/E16);
   dividir a conta e derrubar o celular quando a conta for paga (E17).

## Atualização: Portão 3, limite por grupo de rota e cardápio na memória (25/12/2026)
O teste de carga do Portão 3 (`docs/portao3/carga-2026-12-25.md`, gargalos G1 e G2) achou dois problemas na página da mesa.

1. **G1, limite (defeito):** todas as rotas da mesa somavam no mesmo contador (`ip`, `mesa`, `cel`); só o máximo mudava.
   Como a página lê a cada 2 s, em ~20 s o celular não conseguia mais "Chamar o atendente" e, depois de 1 minuto de
   leitura, a próxima pessoa não entrava na mesa (42 de 88 entradas recusadas com 429 já no 1x). **Agora cada grupo de
   rota tem o próprio contador** (`mesa:<grupo>:cel`, `mesa:<grupo>:ip`, `mesa:<grupo>:mesa`), como a loja online
   (`loja:<rota>:ip`), e a conta vai do mais particular ao mais geral (celular, IP, mesa): quem passou do próprio
   limite para ali e não gasta o contador da mesa inteira.
   **O contador da mesa só conta quem está nela** (revisão do PR 464, M2): pedido sem sessão valendo nesta mesa (sem
   cookie, cookie inventado, de outra mesa, de comanda fechada ou paga, celular tirado) conta só por celular e por IP;
   antes, alguém de fora esgotava o contador e o cliente da mesa recebia 429 ao chamar (20 POSTs) ou a página parava de
   atualizar (1800 GETs). Duas exceções, em que a mesa conta todos: **entrar** (ainda não há sessão; por isso lá o limite
   por IP, 20, fica abaixo do da mesa, 30, e um IP sozinho não fecha a entrada da mesa) e **sem IP conhecido** (fora do
   nosso proxy, `CONFIAR_PROXY` diferente de 1: só desenvolvimento e testes; homologação e treino usam 1), para o pedido
   sem sessão nunca ficar sem limite nenhum. Conferir a sessão custa uma consulta a mais por pedido com cookie, depois
   de passar pelos limites de celular e IP. Limites por minuto (`LIMITES_DA_MESA` em
   `apps/loja/src/servidor/mesa.ts`), com as hipóteses da carga (47 lugares, ~26 celulares no almoço cheio, leitura a
   cada 2 s = 30 por minuto por celular, ~4 comandas novas no pior minuto, o salão inteiro podendo estar num IP só pelo
   Wi-Fi da loja). **Confirmado: a loja tem Wi-Fi aberto aos clientes (responsável, 25/12/2026)**, então todo o salão pode
   chegar por um IP só; os números abaixo já partem disso e ficam como estão:

   | Grupo (rotas) | Celular | IP | Mesa | Hipótese |
   |---|---|---|---|---|
   | ler (`GET`) | 90 | 3600 | 7200 | 30 por celular; 90 = 3 abas. IP: 26 × 30 = 780 no 1x, folga até ~4,5x (antes 1800). Mesa: o dobro do IP (antes 1800). |
   | entrar | 10 | 20 | 30 | Cria linha no banco. IP: ~4 comandas × 2 a 3 celulares no mesmo Wi-Fi (até 12), com folga (antes 5, que barraria o Wi-Fi da loja no pior minuto). |
   | marcar (itens, mudar, tirar, encerrei, Clube) | 60 | 300 | 600 | Um toque por segundo por celular. Mesa: o dobro do IP (antes 300). |
   | chamar | 10 | 20 | 40 | Toque raro; o domínio ainda junta os repetidos (um aviso por motivo até "Atendi"). Mesa: o dobro do IP (antes 20). |

   **A mesa acima do IP em todo grupo** (revisão do PR 464, B4): o IP é conferido antes da mesa e quem passa dele para ali,
   então num minuto um IP sozinho conta na mesa no máximo o limite do IP, por mais vezes que tenha entrado (cada entrada é
   um celular novo, com o próprio limite). Com chamar 20 por IP e 20 por mesa, quem entrava 2 vezes (2 × 10 chamados)
   fechava o "Chamar o atendente" da mesa. Com a mesa no dobro do IP (ler, marcar, chamar), um IP sozinho nunca fecha a
   mesa. No ler: 20 entradas × 90 = 1800, e a comanda cheia (30 celulares) × 90 = 2700, os dois abaixo dos 3600 do IP e
   dos 7200 da mesa. No entrar a mesa conta todos, e o IP (20) também fica abaixo da mesa (30).
   **Risco que sobra, aceito:** dois IPs no máximo já bastam para fechar a mesa no chamar e no marcar (2 × o IP é
   exatamente o máximo da mesa, e o pedido seguinte, de qualquer celular, é barrado por até 1 minuto). Para isso é preciso
   estar em 2 redes diferentes e entrar várias vezes na mesa (cada celular conta só o próprio limite), e cada entrada
   aparece para o atendente na lista de celulares como "Cliente N", que ele pode tirar da mesa.
   **Feito em 26/12/2026 (B1 do Portão 3, parte A, abaixo):** o fusível geral de cada grupo, `mesa:<grupo>:todos`.

2. **G2, cardápio:** cada leitura recalculava o cardápio inteiro com a disponibilidade (p95 298 ms no 1x, 12,6 s no 5x).
   **Agora o servidor da loja guarda o cardápio de cada unidade na memória pelo mesmo prazo da loja online
   (`LOJA_CACHE_SEGUNDOS`, padrão 5 s, no máximo 60; 0 desliga, como nos testes de tela).** Leituras que chegam juntas
   esperam o mesmo cálculo; um cálculo que falhou não fica guardado. Consequência aceita: a página pode mostrar por até
   5 s um item que acabou de esgotar ou de "acabou" (RC-09). Nunca vende por isso: lançar pelo celular e enviar pelo
   atendente conferem a venda de novo no banco, na transação (RC-01); o guardado é só para a leitura. O domínio continua
   sem memória: `verMesaPublica` recebe de onde vem o cardápio (padrão: calcula na hora). Um guardado por unidade: a
   mesa de outra loja nunca vê o cardápio da primeira.

3. **Riscos aceitos, anotados na revisão do PR 464 (baixos):**
   - **B1:** a loja tem Wi-Fi aberto aos clientes (confirmado pelo responsável em 25/12/2026: o salão inteiro pode chegar
     por um IP só). Um aparelho nessa rede que insista no entrar (20 por minuto) barra a entrada de todo o salão por até
     1 minuto. Continua como risco aceito. **Sugestão para depois:** contar os códigos inválidos (QR que não existe ou não
     vale mais) num contador separado, para quem erra o código não gastar o limite de entrar do salão.
     **Feito em 29/12/2026 (G4, item 17, abaixo):** o contador `mesa:invalido`.
   - **B2:** 3600 leituras por minuto por IP deixam uma rede abusiva ler muito mais que antes. Cada leitura agora é barata
     (cardápio na memória) e o contador da mesa só conta quem está nela; medir de novo no cenário (c) da carga.
   - **B5:** a exceção "sem IP conhecido" (a mesa conta todos) só fica fora da produção se o serviço da loja no ar tiver
     `CONFIAR_PROXY: "1"`. Sem ele, a loja não sabe o IP de ninguém, e a mesa volta a contar todos os pedidos, como antes
     do Portão 3: alguém de fora fecharia a mesa. A conferência está no procedimento de publicação (skill `publicar`,
     item "Loja online"), que já exigia o mesmo para o "Pagar".
   - **B3:** o guardado vence pelo horário em que o cálculo COMEÇOU: com o banco lento, se um cálculo passar do prazo,
     a leitura seguinte começa outro, e por um tempo dois cálculos andam juntos. Só perde desempenho, nunca dá dado errado.

Testes: `apps/loja/testes/mesa-api.teste.ts` (PostgreSQL real), com sabotagem de cada parte. Os testes do limite usam um
relógio fixo para a janela do minuto (`usarRelogioDoLimite`, só nos testes), então não dependem do segundo em que começam, e
usam uma loja (unidade) só do arquivo, então não dependem da ordem dos arquivos (revisão do PR 464, N1).

## Atualização: Portão 3, parte A, achados baixos da loja (26/12/2026)
A revisão de segurança da área pública (Portão 3, parte A) deixou 6 achados baixos. O B6 (CSP) entrou no PR 469. Os
outros cinco ficam assim (H-B2 APROVADA pelo responsável em 25/12/2026; H-B1, refeita depois da revisão do PR 486, APROVADA pelo responsável em 26/12/2026, "ok"):

1. **B1, código inventado e fusível geral:** a rota da mesa recusa o código fora do formato (32 letras, números, "-" ou
   "_") com o mesmo 404 do QR que não existe, **antes** de contar o limite, sem tocar no banco (`exigirFormatoDoQr`). Antes,
   50 GETs com códigos inventados gravavam 50 linhas novas no contador. E cada grupo de rota ganhou um **fusível geral**,
   `mesa:<grupo>:todos`, somando todas as mesas de todas as lojas, contado por último (quem foi barrado antes não gasta o
   fusível), como o `loja:<rota>:todos` da loja online. **H-B1 (APROVADO pelo responsável em 26/12/2026):** dezenas de vezes acima do pico de uma loja cheia (carga
   de 25/12/2026, 1x):

   | Grupo | Pico de uma loja (1x, por minuto) | Fusível (por minuto) | Redes para disparar |
   |---|---|---|---|
   | ler | 780 | 60.000 | 17 |
   | entrar | ~12 | 3.000 | 150 |
   | marcar | ~30 | 30.000 | 100 |
   | chamar | ~5 | 3.000 | 150 |

   **Refeito depois da revisão do PR 486 (M2 e um baixo):**
   - **quem já está sentado na mesa não passa pelo fusível.** Antes, 17 redes inventando códigos esgotavam o do ler, e a
     página parava em todas as mesas de todas as lojas, até para quem estava pedindo. O celular com sessão valendo já tem o
     próprio limite (90 leituras por minuto) e o teto de 30 celulares por comanda;
   - **sem sessão valendo, o IP é contado antes do celular.** Antes, um cookie inventado gravava a linha do celular mesmo
     com o IP já barrado. O celular com sessão continua contando o celular antes do IP, para quem abusa no próprio celular
     não gastar o IP do Wi-Fi da loja. Para saber se a sessão vale, a rota faz uma leitura pelo índice antes dos contadores,
     mais barata que as gravações deles.
   **Risco que sobra, aceito (APROVADO pelo responsável em 26/12/2026 junto com a H-B1):**
   - com 17 redes (ler) ou de 100 a 150 redes (marcar, entrar, chamar), um ataque barra por até 1 minuto, de cada vez, quem
     **ainda não está** em uma mesa: a pessoa que acabou de mirar o QR não vê o cardápio nem entra. Quem já está sentado
     segue lendo, marcando e chamando, e o atendente continua lançando pelo aparelho dele;
   - um código no formato certo, mas inventado, ainda grava a linha do contador da mesa no entrar (lá a mesa conta todos),
     limitado pelo fusível do entrar.
2. **B2, os tirados não contam mais:** antes a comanda aceitava 50 celulares **contando os tirados**, e quem tinha a foto
   do QR esgotava a comanda: ninguém mais entrava, mesmo com o atendente tirando os falsos. Agora:
   - continuam no máximo **30 celulares ativos** (o atendente libera vaga com "Tirar da mesa");
   - os tirados **não contam** no teto. O número "Cliente N" continua na ordem de chegada e vai até 9999 (migração 0136;
     antes 50);
   - **teto novo de entradas por minuto na comanda: 12 (H-B2, APROVADO pelo responsável em 25/12/2026).** Conta só as entradas que deram certo, na mesma transação
     (a recusada desfaz a conta), no minuto do relógio do banco (`limite_publico`, chave `mesa:entrou:<pedido>`). Quem já
     está na mesa e entra de novo com o mesmo celular não conta nem é barrado. Hipótese: uma mesa de até 12 pessoas
     entrando no mesmo minuto ainda cabe (a maior mesa tem 6 lugares; a carga viu ~4 comandas novas × 2 a 3 celulares no
     pior minuto da loja inteira). Passou disso, a resposta é "Muitas entradas seguidas nesta mesa. Espere um minuto e
     tente de novo." (429).
   **Risco que sobra, aceito:** quem tem a foto do QR ainda ocupa as 30 vagas em menos de 3 minutos. O atendente vê cada
   entrada na lista ("Cliente N") e tira; se a foto continuar sendo usada, "Gerar QR Code da mesa" de novo invalida o QR
   antigo e todos os celulares que entraram por ele (parte 3, item 1). **Fica para depois:** avisar o atendente quando a
   comanda passar de X celulares, e tirar vários de uma vez.
3. **B3, caracteres invisíveis e de direção:** o nome do celular na mesa, a observação do item (lançar pela mesa e pelo
   atendente, mudar pela mesa), e os textos da loja online e do totem (nome, endereço, observação, nome para chamar)
   recusam também os caracteres de formato (Unicode Cf): os de direção (U+202A a U+202E, U+2066 a U+2069, U+200E, U+200F,
   U+061C), os de largura zero (U+200B, U+2060, U+FEFF), o hífen invisível (U+00AD) e os demais do grupo. Antes passavam
   (o convidado "Ana" com o texto invertido ficava gravado igual no pedido e aparecia nas telas da equipe e da cozinha). É
   uma função só, no servidor (`packages/dominio/src/texto-invisivel.ts`), usada pelos esquemas da loja online (que o
   totem também usa), da mesa e do lançar. **Emoji e acento passam:** o "junta emoji" (U+200D) entre dois emojis
   (família, bandeira do arco-íris, tom de pele) e as letras-etiqueta só dentro da bandeira de região (Inglaterra,
   Escócia); acento, combinado ou não, não é Cf. Recusar (e não limpar calado) segue o que o sistema já fazia com os de
   controle: a pessoa vê "caractere inválido" e corrige.
   **Acrescentado depois da revisão do PR 486:** recusa também os que não são Cf mas não aparecem (separador de linha e de
   parágrafo U+2028 e U+2029, os preenchimentos do coreano U+115F, U+1160, U+3164 e U+FFA0, o braile vazio U+2800) e mais de
   4 marcas de acento seguidas (o texto "derretido" que cobre as linhas vizinhas). Dos espaços, só o separador de linha e o
   de parágrafo (U+2028 e U+2029) são recusados; os outros espaços visíveis (como o espaço que não quebra, U+00A0) passam.
   Na loja e no totem, todo espaço, inclusive esses dois, já vira um espaço comum antes da conferência, então lá eles
   chegam como espaço; na mesa, que não faz essa troca, U+2028 e U+2029 são recusados. Aceita o "não junta" (U+200C) e o "junta"
   (U+200D) entre duas letras do árabe (persa) e das escritas indianas, e o "junta emoji" depois do seletor de texto
   (U+FE0E, como em "❤︎‍🔥"). O e-mail da conta também passa pela conferência (decisão 0053).
4. **B4, o cardápio da mesa igual ao da loja online:** a página da mesa entregava o item inteiro do cadastro, com o tempo
   de preparo. Agora vai só o que a loja online mostra: id, nome, categoria, preço, situação, "volta às" e escolhas
   (`ItemDoCardapioNaMesa`; sem foto, que a mesa ainda não mostra). Os ids de rodada e de item continuam: a página precisa
   deles para mudar e tirar o próprio item e para a previsão.
5. **B5, o "mandar código" da conta:** na decisão 0053 (H-B5).

Testes (PostgreSQL real, cada um com sabotagem que o deixa vermelho; o B3 também em `apps/totem/testes/rotas.teste.ts`): `apps/loja/testes/mesa-api.teste.ts` (B1, B2, B3,
B4), `packages/dominio/testes/mesa-qr.teste.ts` (B2), `apps/loja/testes/loja-online-api.teste.ts` (B3),
`packages/dominio/testes/texto-invisivel.teste.ts` (B3, a lista de casos e o esquema do totem) e
`apps/loja/testes/conta-api.teste.ts` (B5).

## Atualização: G4, limites da mesa e origem do POST da loja (29/12/2026)
Três sugestões guardadas da revisão (itens 17, 20 e 18 do G4). A hipótese nova H-G4-1 **aguarda o "ok" do responsável**;
a H-G4-2 (o chamado do garçom) foi **decidida pelo responsável em 29/12/2026** (item 2, abaixo).

1. **Item 17, o QR que não vale num contador só dele.** Antes, o código no formato certo mas que não existe (ou de um QR já
   trocado) contava no limite do grupo: um celular no Wi-Fi da loja insistindo num QR velho gastava o entrar (20 por IP) do
   salão inteiro, e ainda gravava a linha do contador da mesa inventada (risco do item 1 acima). Agora a rota olha o código
   primeiro, numa leitura só (`situacaoNaMesa`, no domínio: o QR vigente e, se houver cookie, a sessão), e o que não vale
   conta só em `mesa:invalido:ip` e no fusível `mesa:invalido:todos`; responde o mesmo 404 ("Este QR Code não vale mais").
   Nunca toca o limite do grupo, o da mesa nem o fusível do grupo: o IP barrado no QR inválido ainda entra, lê e chama na
   mesa de verdade. **H-G4-1:** 600 por minuto por IP (a página com um QR velho pergunta a cada 2 s, 30 por minuto: cabem
   20 celulares assim numa rede, uma mesa cheia cujo QR foi trocado com a página aberta) e 30.000 no fusível (como o do
   marcar). Passou, 429 só para o código que não vale.
   **O teto geral para todas as rotas da mesa já existia:** é o fusível de cada grupo (`mesa:<grupo>:todos`, item 1 acima,
   26/12/2026), como o `loja:<rota>:todos` da loja online, que também é por rota. Um teto único somando os grupos não foi
   criado: abaixo da soma dos fusíveis (96.000), um ataque só ao ler (17 redes) passaria a barrar o entrar de quem ainda
   não está na mesa, que hoje exige 150 redes; igual à soma, não muda nada. O código que não vale ganhou o fusível dele.
   **Limite conhecido (revisão do PR 710, L3):** o fusível do QR inválido não poupa o banco. Antes de recusar, a rota já leu o
   código (`situacaoNaMesa`) e gravou o contador; ele só limita o que vem depois (a regra da rota). Contra um ataque grande, o
   que poupa o banco é o limite na frente da loja (o proxy).
2. **Item 20, o chamado do garçom (H-G4-2, refeita na revisão do PR 710; DECIDIDA PELO RESPONSÁVEL em 29/12/2026).** Antes só o mesmo motivo repetido era juntado;
   trocar (conta, ajustar, outro, conta) gerava um aviso urgente novo a cada toque. A 1ª versão calava demais: o chamado
   gravado sem aviso virava o "último motivo" e calava as repetições até o "Atendi", e o "Pedir a conta" podia nunca chegar
   ao atendente (o cliente lia "Ele já vem"). **Regra (decidida na revisão):**
   - (a) a repetição só é calada se **aquele motivo** já gerou um aviso que ainda está **em aberto**: ninguém tocou "Li e
     entendi" nele (com o "Desfazer" contando), o atendente não tocou "Atendi" na comanda depois dele, e ele não venceu;
   - (b) motivo diferente até **2 minutos** (`CHAMADO_DO_CELULAR_MINUTOS`) de um aviso em aberto desse celular é gravado sem
     aviso novo; o toque seguinte, passados os 2 minutos (do mesmo motivo ou de outro), ou a volta do worker (d), avisa com
     os motivos pendentes juntos num aviso só (regra 3 do responsável, abaixo), na ordem dos toques; "Pedir a conta" nunca
     espera (regra 2);
   - (c) o aviso já resolvido ("Li e entendi") não segura o próximo;
   - (d) **ninguém fica calado sem aviso** (revisão do PR 710, 2ª rodada; decisão do coordenador): o último chamado de um
     celular gravado sem aviso pela regra (b) que fique sem nenhum aviso em aberto que o segure (o anterior foi resolvido,
     atendido ou venceu, ou passaram os 2 minutos) ganha o aviso com o motivo dele, o mais novo, mesmo que o cliente não toque
     de novo. Quem faz é o worker, a cada 30 s (`avisarChamadosCalados`): as mesmas regras do toque, conferidas de novo sob a
     trava do celular; o aviso guarda o chamado que cobre (`chamadoId`), então nem dois workers, nem a volta e um toque ao
     mesmo tempo, nem o aviso já resolvido fazem repetir. Celular que saiu da mesa (tirado, comanda fechada ou paga, QR
     trocado) e chamado já atendido na comanda não avisam. Demora: até 30 s depois do "Li e entendi", ou dos 2 minutos.
   **Decisão do responsável (29/12/2026)**, a regra inteira do chamado: (1) o primeiro chamado da mesa avisa na hora;
   (2) **"Pedir a conta" sai sempre na hora**, mesmo dentro dos 2 minutos de outro aviso (feito neste PR); (3) outro motivo em
   menos de 2 minutos **junta num aviso só, com os motivos juntos** ("Mesa 5: Ana chamou o atendente (ajustar o pedido + outra
   coisa)"), que sai assim que não houver aviso em aberto daquele celular ou passados os 2 minutos (a regra d; feito neste
   PR): o aviso leva, na ordem dos toques e sem repetir, os chamados depois do último "Atendi" que têm aviso em aberto ou que
   nenhum aviso cobriu ainda (os já vistos não), e guarda os motivos (`motivos`), e a função da 0196 devolve uma linha por
   motivo; (4) sem resposta em 3 minutos, reaviso ao atendente e aviso ao supervisor ou ao gerente do salão; (5) sem resposta
   em 6 minutos, o aviso vira urgente; (6) toques repetidos no mesmo motivo são um chamado só (a regra a); (7) o cliente vê o
   estado verdadeiro em vez de "Ele já vem": "Chamado enviado às HH:MM", "A equipe viu seu chamado" e, passados 3 minutos,
   "A casa está cheia, reforçamos seu chamado". Os itens 4, 5 e 7 ficam para um PR próprio (migração reservada 0199), com
   os tempos (2, 3 e 6 minutos) em constantes fáceis de ajustar.
   **Feito no PR da 0199 (abaixo).** **Para o PR da 0199 (decisão do coordenador, 3ª rodada do PR 710, L4):** a regra 2 vale também para quem só abriu a página
   do QR, sem entrar na comanda (hoje lá vale um aviso por mesa e motivo a cada 5 minutos, também para a conta).
   **Aceito como está (3ª rodada):** o "Atendi" da comanda não passa pela trava do celular; um "Atendi" no mesmo instante de
   uma volta do worker pode gerar um aviso a mais (o atendente vê de novo o chamado que acabou de atender), nunca um a menos.
   **O aviso de antes desta versão** (sem `chamadoId`) cobre o chamado do mesmo motivo nascido na mesma transação (3ª rodada,
   L1): o chamado antigo já visto não avisa de novo ao subir o worker novo. E a volta já escolhe só celulares que ainda estão
   na mesa (L2), para os de comandas fechadas ou pagas, tirados ou de QR trocado não ocuparem a fila de 200.
   A repetição do motivo que tem aviso em aberto (a) não é gravada de novo: o último chamado gravado, se for outro motivo ainda
   sem aviso, continua sendo o que a regra (d) avisa (e o que a comanda mostra).
   Todo chamado novo fica gravado (a comanda mostra o último gravado; o histórico guarda todos, RC-17). Cada celular tem a
   própria conta, e os toques do mesmo celular ao mesmo tempo esperam numa trava (`mesa_chamado_cel:<sessão>`; antes, 9 toques
   juntos davam 3 avisos). Sem ter entrado (foto do QR) continua um aviso por mesa e motivo a cada 5 minutos.
   A loja não lê quem recebeu nem quem resolveu o aviso: a **migração 0196** cria `mesa_chamados_em_aberto(sessão)` (e um índice dos chamados pela hora, para a volta do worker), função
   estreita (SECURITY DEFINER; executam a loja, por permissão própria, e a gestão e o worker, pela regra geral de que eles executam todas as funções), que devolve só o motivo e a hora dos avisos em aberto do celular.
3. **Item 18, todo POST da loja exige a origem.** A mesa e o "revisar" da loja online aceitavam o POST sem o cabeçalho
   Origin. Agora todas as rotas POST da loja passam `exigir` em `conferirOrigem` (`apps/loja/src/servidor/http.ts`):
   - sem Origin e sem `Sec-Fetch-Site`: recusado (403, "Requisição sem origem recusada.");
   - `Sec-Fetch-Site` diferente de `same-origin` (outro site, outro subdomínio, `none`): recusado, com ou sem Origin;
   - sem Origin mas com `Sec-Fetch-Site: same-origin` (o navegador diz que é da própria loja): passa.
   Conferido antes: o service worker da loja (o "Não quero mais ofertas" da notificação) já mandava Origin e já era exigido;
   o push não faz POST na loja; **a loja não recebe webhook** (o aviso do Pix chega à gestão), então nada legítimo é
   barrado. O script de carga já manda Origin. Uma guarda (`apps/loja/testes/origem-das-rotas.teste.ts`) lê cada rota POST
   da loja e falha se alguma não exigir a origem antes do banco, do corpo e do limite, ou se for webhook.

Testes (PostgreSQL real; cada item com sabotagem que o deixou vermelho e depois desfeita): `apps/loja/testes/mesa-api.teste.ts`
(17, 18 e 20 pela API; os testes dos limites dos grupos passaram a usar QRs de verdade, porque o código inventado agora vai para o
contador dele), `packages/dominio/testes/mesa-qr.teste.ts` (20, com o relógio de teste, e `situacaoNaMesa`),
`apps/loja/testes/loja-online-api.teste.ts` e `apps/loja/testes/origem-das-rotas.teste.ts` (18). Também no servidor da loja de
verdade (`next dev`, papel `erp_loja`): 40 entradas com QR velho e inventado do mesmo IP deram 404 e a entrada certa desse IP
deu 200; POST sem Origin deu 403 e com `Sec-Fetch-Site: same-origin` deu 200; três motivos seguidos deram 1 aviso.

## Atualização: o escalonamento do chamado do garçom (migração 0199, 29/12/2026)
As regras 4, 5 e 7 do responsável (29/12/2026; a regra inteira no item 2 da atualização G4, acima) e o L4 da revisão do PR 710.

1. **A resposta.** Um chamado está respondido quando alguém toca "Li e entendi" em qualquer aviso da **cadeia** dele, ou quando
   o atendente toca "Atendi" na comanda (regra decidida na revisão do PR 710). A cadeia começa na hora do aviso: os avisos do
   mesmo celular nascidos desde então (o aviso que juntou os motivos depois traz os pendentes), os reforços dele e, sem
   celular (quem só abriu a página do QR), só o próprio aviso e os reforços dele. O "Desfazer" conta (vale a última resolução
   de cada pessoa). Uma função só diz isso (`mesa_chamado_respondido_em`), e vale para tudo: o escalonamento, as regras (a) e
   (c) do toque (o aviso respondido pela cadeia não segura o próximo chamado) e a central de alertas, onde o cartão do chamado
   e os dos reforços **saem para todos** que os receberam quando a cadeia é respondida (resolvido pelo sistema, como o
   "Chamar atendente" do totem).
2. **Regra 4 (3 minutos sem resposta):** o worker, na mesma volta de 30 s dos chamados calados, manda o **reforço**
   (`mesa.chamado_reforco`, "Mesa 5: Ana espera há 3 min sem resposta (pedir a conta)") ao **atendente, ao supervisor e ao
   gerente** da loja (o cargo `gerente`; o sócio gerente geral não). Só recebe quem está no turno: os avisos operacionais já
   são entregues assim. Com celular, o tempo conta do aviso **mais antigo em aberto** dele (a âncora): quem troca o motivo de
   2 em 2 minutos não adia o reforço, e o reforço leva os motivos pendentes juntos. Celular que saiu da mesa não é reforçado.
3. **Regra 5 (6 minutos sem resposta):** o mesmo reforço, **urgente** (dois bipes). **H-G4-3 (DECIDIDA PELO RESPONSÁVEL em
   30/12/2026: "Normal no começo"):** para a regra 5 ter efeito, o primeiro aviso do chamado e o reforço dos 3 minutos saem "normal" (Atenção:
   um bipe, vibração e notificação), e não mais urgentes como antes. Os tempos ficam em `CHAMADO_REFORCO_MINUTOS` (3) e
   `CHAMADO_URGENTE_MINUTOS` (6), em `mesa-qr.ts`.
4. **Uma vez só por degrau:** a tabela `mesa_chamado_degrau` (chave: o chamado e o degrau; só inserção, RC-17; só o worker
   grava; a loja não lê nem grava). Sob a trava do celular (a mesma do toque e dos calados), e travando as linhas de quem
   recebeu os avisos da cadeia, as mesmas que o "Li e entendi" trava: dois workers não mandam o mesmo degrau, e um "Li e
   entendi" no mesmo instante ou vem antes (nada sai) ou depois (o reforço saiu e sai junto da central, respondido). O
   "Atendi" continua sem essa trava (aceito na 3ª rodada do PR 710: no máximo um aviso a mais, que já nasce respondido).
5. **Regra 7, o que o cliente vê** (na página da mesa, no lugar de "Ele já vem"): "Chamado enviado às HH:MM (motivo)"; "A
   equipe viu seu chamado" depois da resposta; "A casa está cheia, reforçamos seu chamado" depois do reforço sem resposta;
   "Chamado registrado às HH:MM" enquanto o motivo novo espera para sair junto. Só a situação, a hora no fuso da loja e os
   motivos (`mesa_chamado_situacao`, SECURITY DEFINER, caminho de busca fixo, só para a loja; nada de funcionário nem de id), lido na
   hora a cada leitura (fora do retrato guardado da comanda). Depois do "Atendi", a página não mostra mais o chamado. Ao
   tocar, a página diz só "Chamado enviado.".
6. **L4, a conta sem ter entrado:** "Pedir a conta" de quem só abriu a página do QR também sai na hora; os toques da mesma
   mesa se juntam por `CONTA_SEM_ENTRAR_SEGUNDOS` (30 s), para um robô não inundar a central (o limite de requisições da rota
   continua na frente). Os outros motivos sem ter entrado continuam um aviso por mesa e motivo a cada 5 minutos. A regra 6
   (toques repetidos, um chamado só) continua.

7. **Revisão do PR 735 (reprovado com 2 bloqueantes; decisões do coordenador):**
   - **B1:** o aviso que já recebeu o urgente (degrau 2) deixa de ser a âncora: o próximo aviso em aberto do celular passa a
     ser a âncora e ganha os degraus dele, contando dele. Antes, depois do urgente sem resposta, o chamado novo do mesmo
     celular nunca era reforçado.
   - **B2:** sem ter entrado, com um aviso da conta da mesa ainda em aberto (sem resposta, não vencido), o toque novo é o
     mesmo chamado (regra 6), e o escalonamento cuida dele; respondido, o próximo toque avisa na hora (L4). A janela de 30 s
     continua só para juntar toques seguidos. Antes, tocar a cada 31 s por 5 minutos dava 30 cartões. A loja pergunta por uma
     função estreita (`mesa_sem_entrar_em_aberto`, só sim ou não; desde a 2ª rodada, para qualquer motivo).
   - **L1:** o que o cliente lê é sempre de um mesmo chamado (a situação, a hora e os motivos). O chamado guardado, ainda sem
     aviso, aparece como "Chamado registrado às HH:MM (motivo)".
   - **L2:** a cadeia do chamado vai da hora dele até 12 horas depois (e não as 12 horas antes de agora): o cartão resolvido
     continua resolvido depois de 12 horas.
   - **L3:** só o worker grava os degraus; a gestão só lê (na migração e em `papeis-regras.ts`).
   - **L5:** o aviso que já passou dos 6 minutos sem nenhum degrau (o worker parado, a atualização) recebe só o urgente, uma
     vez, e não o "há 3 min" seguido do "há 6 min".
   - **L6:** a volta trava as linhas de quem recebeu os avisos na ordem (aviso, pessoa), e o "marcar vistos" passou a travar
     na mesma ordem: nunca se esperam em ordens trocadas.
8. **Com a conferência dos avisos da loja (migração 0198, PR 715):** o gatilho `aviso_confere_loja` exigia o chamado
   "urgente" e, sem ter entrado, um por mesa e motivo a cada 5 minutos. A 0199 o recria com as regras daqui: o chamado sai
   "normal" (H-G4-3) e, sem ter entrado, "Pedir a conta" junta só os toques de 30 s e não repete com a conta da mesa ainda em
   aberto (B2). O resto é o da 0198 letra por letra, e a volta devolve o dela inteiro.
9. **Revisão do PR 735, 2ª rodada (aprovado com 4 leves; decisões do coordenador):**
   - **L1, a loja de antes com o banco novo:** o atualizador migra o banco antes de trocar os apps, e a loja de antes grava o
     chamado "urgente". O gatilho da 0199 aceita "normal" ou "urgente" no `mesa.chamado` da loja; o código novo grava
     "normal". **Risco aceito:** a loja pode gravar um chamado urgente; o resto da conferência (cargos, texto, dados, janela)
     continua igual.
   - **L2:** o aviso do celular que já existia quando o urgente de um mais antigo saiu fica coberto por ele (o urgente levou
     os motivos dele) e não ganha degraus próprios. Antes, "ajustar" e "outra coisa" junto davam dois pares de reforço.
   - **L3, sem ter entrado, qualquer motivo:** com um chamado da mesa sem celular ainda em aberto (de qualquer motivo), um
     toque novo não cria outro aviso (é o mesmo chamado; `mesa_sem_entrar_em_aberto`, antes só da conta). Sem o celular não
     há onde guardar o motivo novo para juntar: quem atende vai à mesa do mesmo jeito, e o reforço e o urgente cuidam dele.
     Respondido, o próximo toque avisa (a conta na hora; os outros, passados os 5 minutos do mesmo motivo).
   - **L4:** o "visto" (e o "resolvido") nunca fica antes da entrega (`greatest(now(), entregue_em)`): a entrega gravada por
     uma transação que começou depois deixava o "marcar vistos" violar o CHECK da migração 0004.
A migração 0199 também cria o índice `aviso_mesa_chamado_em` (a volta de 30 s não varre todos os avisos), com `lock_timeout`
de 5 s, e troca a `mesa_chamados_em_aberto` da 0196 (a volta a devolve letra por letra; com degraus gravados, a volta é
recusada). Testes (PostgreSQL real, com sabotagens): `packages/dominio/testes/mesa-qr.teste.ts`,
`apps/loja/testes/mesa-api.teste.ts` e `packages/banco/testes/migracao-0199.teste.ts`.
**Fica para depois:** o cartão do reforço não abre direto a comanda daquela mesa (abre o atendimento, como o do chamado).

## Consequências
- A tela Produção ainda não mostra os pedidos enviados: isso é a E14 (o ticket e a outbox já nascem).
- Testes de tela que lançam abrem a loja o dia todo durante o arquivo (o horário volta no fim) e fecham
  os pedidos abertos antes de cada teste.
- Rotas novas: `GET/POST /api/pedidos`, `GET /api/pedidos/comanda`, `/mesa`, `/mesas`,
  `POST /api/pedidos/itens`, `/itens/mudar`, `/itens/tirar`, `/enviar`, `GET/POST /api/pedidos/servico`,
  todas na matriz de cargos pela API. Parte 2: `POST /api/pedidos/itens/alterar`, `/desistir` e
  `GET /api/pedidos/alteracoes`. Parte 3: `POST /api/mesas/qr` e `/api/pedidos/clientes/voltar`, `/atendido`, `/tirar` (gestão) e
  a API pública da loja `/api/mesa/<código>` (`GET`, `entrar`, `itens`, `itens/mudar`, `itens/tirar`,
  `encerrei`, `chamar`).
