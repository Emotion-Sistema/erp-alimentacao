# 0031: pedido e baixa única (E11, RC-01)

- Data: 03/12/2026
- Status: aceita (ok do responsável para iniciar a E11 e respostas em 03/12/2026)
- Assunto da sessão: E11 pedido e baixa

## Contexto
O RC-01 é a condição de aceite da primeira versão: todo pedido chega sozinho à produção e baixa o
estoque pela ficha técnica, uma única vez, na mesma transação do pedido e do evento outbox. Já existe:
`consumirNaTransacao` (E09, sai do em uso e traz do guardado sozinho, com chave contra repetição),
`consumoDaFicha` (E08, fração exata por unidade vendida; ficha com pendência não baixa),
`calcularPrecoDoItem` (decisão 0021, o servidor relê preço, tamanho, adicionais e combo) e os tipos
de produção (decisão 0017, cada produto vai para a tela do seu tipo; combo não tem tipo, cada opção
vai para a tela da sua). O RC-20 (ideia nº 11) pede que o pedido já nasça com comanda e rodada.
As telas (atendente, produção) são da E13 e da E14; a E11 é a regra no servidor, testada contra
PostgreSQL real.

## Decisão
A E11 sai em partes, cada uma com revisor:

**Parte 1, enviar para a produção (migração 0031):**
1. **Pedido = a comanda** (mesa, balcão, retirada; delivery próprio vem na E26 com pagamento
   online). Nasce aberto, com unidade, tipo, mesa (código do mapa de mesas) e quem abriu. Uma mesa
   tem no máximo um pedido aberto (garantido no "abrir", sob a trava da mesa); a mesa tem de
   existir no mapa da loja.
2. **Rodada** = um envio para a produção. Estados do RC-20: aberta -> cliente encerrou -> em
   conferência -> enviada (ou volta para aberta). Só a rodada aberta recebe ou perde itens. Um pedido
   tem no máximo uma rodada aberta.
3. **Item**: produto, quantidade, escolhas (tamanho, adicionais, opções do combo), observação,
   origem (atendente ou cliente pelo QR, com o rótulo do cliente) e quem lançou. Na rodada aberta é
   rascunho: não reserva nem baixa.
4. **Enviar a rodada** (`enviarRodada`, ação `pedidos.lancar`) é a única passagem para a produção,
   numa transação só: trava a rodada; relê preço de cada item no servidor e grava o preço aplicado;
   monta o consumo (ficha do tamanho ou do produto, mais a de cada adicional; no combo, a do produto
   de cada opção) e multiplica pela quantidade em fração exata; chama `consumirNaTransacao` uma vez,
   com a chave `pedido_rodada:<id>`; grava o detalhamento por item e a versão da ficha usada; cria um
   ticket por tipo de produção; grava um evento na outbox por ticket; marca a rodada como enviada.
   Se qualquer passo falha, nada é gravado.
5. **Repetição:** enviar de novo a rodada já enviada devolve o mesmo resultado (mesmo pedido, mesmos
   tickets), sem nova baixa nem novo ticket, venha de quem vier (dois toques, dois aparelhos).
6. **Item sem ficha ou com ficha pendente** (confirmado pelo responsável em 03/12/2026): vai para a produção e não baixa
   estoque; o detalhamento registra "sem baixa: ficha pendente" para o relatório de teórico x contado.
   Motivo: as fichas reais entraram com pendências (decisão 0025) e a cozinha não pode parar por isso.
7. **Falta de saldo:** como manda o RC-01, não envia; diz quais ingredientes faltam (sem dizer quanto
   há a quem não é da gestão, regra da contagem cega). **Vender sem saldo** (responsável, 03/12/2026):
   o supervisor ou o gerente libera na hora, com a senha dele; o sistema baixa o que há e registra o
   que faltou (aparece na contagem). Entra na parte 3.

8. **Detalhes (revisão de 03/12/2026):** o consumo soma por ingrediente/preparo e área antes da baixa
   (mesa grande cabe num lançamento); o que arredonda para zero fica só no detalhamento; adicional sem
   ficha também é registrado ("sem ficha"); a recusa por falta de saldo vai para a auditoria; toda
   rodada enviada gera o evento `pedido.rodada_enviada` (mesmo sem ticket); o banco recusa item, ticket
   ou detalhamento numa rodada já enviada; a mesa tem de existir no mapa da loja.
9. **Hipóteses (reversíveis):** o servidor aceita enviar a rodada em qualquer estado não enviado (a
   conferência com o cliente do RC-20 é exigida pela tela na E13); a mensagem de falta diz quanto o
   pedido precisa (variando o pedido daria para aproximar o saldo: aceito, cada recusa fica na auditoria).

**Parte 2, entrega à produção (migração 0032; feita em 03/12/2026):**
10. O worker trata a outbox a cada segundo, um evento por transação. Cada consumidor (hoje
    "producao") marca o evento uma vez só (`outbox_tratado`, chave consumidor + evento; dois workers
    juntos não tratam em dobro). Para o ticket: registra a oferta às telas e avisa em tempo real pelo
    canal `producao_ticket` do PostgreSQL (a E14 escuta). Nada disso mexe no estoque. Evento com erro
    não segura os outros e volta na vez seguinte; no 5º erro o worker desiste e avisa supervisor e
    gerente (aviso urgente com o número do pedido). Só olha eventos das últimas 12 horas (a outbox só
    cresce; a busca usa índice).
11. **Recuperação (critério 5):** o ticket já está gravado desde o envio; a tela que abre ou volta a
    conectar busca a fila gravada (`GET /api/estacao/tickets`) e o worker que volta entrega o que ficou
    pendente.
    **Nota (26/12/2026, faxina, item 52):** desde a E14 a tela busca a fila por `GET /api/estacao/producao` (decisão 0035), que
    também lê o que está gravado. `GET /api/estacao/tickets` ficou sem uso e saiu; a confirmação abaixo continua.
12. **Confirmação do terminal** (`POST /api/estacao/tickets/recebidos`, pelo token da estação, corpo
    até 8 KB): "entregue ao terminal", diferente de "visto pelo operador" (botão Fila, E14). Confirmar
    de novo não muda nada.
13. **Sem confirmação:** o mesmo ticket é oferecido de novo depois de 10 s, 20 s, 40 s... até 5
    minutos entre uma e outra, no máximo 8 ofertas (uns 15 minutos; depois a tela o acha na fila ao
    voltar). Ticket sem confirmação 30 s depois de criado (mesmo que o worker nem o tenha oferecido)
    gera aviso urgente para supervisor e gerente geral da unidade: no máximo um aviso novo por unidade a
    cada 5 minutos (os atrasados desse tempo entram nele) e cada ticket alerta uma vez. A procura traz
    só os vencidos, em lotes até acabar: muitos pendentes numa unidade não seguram as outras. O timeout
    nunca desfaz a baixa.
14. **Hipóteses (reversíveis):** enquanto a E14 não define quais tipos cada tela mostra, toda estação
    da unidade recebe todos os tickets da unidade e a confirmação de qualquer uma vale. Risco aceito
    até lá: se a tela da cafeteria confirma, a cozinha desligada não alerta; a E14 passa a exigir a
    confirmação da tela do tipo do ticket. Os tempos (10 s, 30 s, 5 min, 12 h) são ajustáveis depois de
    medir na loja (meta do RC-01: 3 s). Limite de requisições nas rotas da estação segue pendente da E06.

**Parte 3a, vender sem saldo liberado (migração 0033; feita em 03/12/2026):**
15. `enviarRodada` aceita `liberacao: { login, senha }`. Quem libera digita login e senha no aparelho de
    quem lança, com o MESMO controle de tentativas do login (5 erros bloqueiam o login dele por 15
    minutos). Só vale cargo vigente de **supervisor ou gerente geral** na unidade do pedido (decisão do
    responsável); dono e administrador entram com segundo fator e não liberam só com a senha. Senha
    errada responde "sem permissão" (não desconecta quem lança). Toda tentativa, certa ou errada, fica
    na auditoria com quem pediu e qual pedido e rodada. Rodada já enviada devolve o gravado sem conferir
    a senha. Pode ser a própria pessoa que lança, se tiver o cargo (digita a senha do mesmo jeito).
16. Com liberação, a baixa usa `permitirFalta`: tira o que há (nunca negativo) e o que faltou fica no
    movimento (aparece na contagem). Grava `pedido_rodada_liberacao` (quem, com qual cargo, quando,
    faltas) e a auditoria `caixa.autorizar`. Com saldo suficiente, a liberação é ignorada (nada gravado).
17. O resultado mostra quem liberou e só os NOMES do que faltou (quanto faltou revelaria o saldo a quem
    conta às cegas). A recusa sem liberação diz que o supervisor ou o gerente pode liberar.
18. Delivery não é liberado (canal rígido, decisão 0006).
19. **Hipótese (reversível):** supervisor e gerente geral já entram só com a senha; a liberação também.
    Se o responsável preferir, o código pessoal entra depois.

**Parte 3b, cancelar item enviado (migração 0034; feita em 03/12/2026):**
20. `cancelarItemEnviado` (ação `pedidos.alterar`: atendente, supervisor e gerente; o supervisor é
    avisado, decisão 0011) cancela parte ou todo um item de rodada já enviada. Nada se apaga: grava
    `pedido_item_cancelamento` (quantas unidades, se o material serve, motivo, quem, quando). Item de
    rodada ainda aberta não se cancela: tira-se da rodada. O banco recusa passar da quantidade do item.
21. **Material serve** (antes do preparo, ou o separado volta): o que a venda baixou daquelas unidades
    volta num movimento novo `devolucao` (origem: o pedido), para o em uso do mesmo lote e área de onde
    saiu (o último tirado volta primeiro), com a parte proporcional do valor com que saiu. Volta só o
    que a venda tirou: na venda liberada sem saldo, a falta se reparte entre os itens da rodada (pediu
    300 g, saíram 100 g: cada um dos dois pratos tem 50 g de baixa; cancelar um devolve 50 g e o outro
    continua com a sua parte). A conta é acumulada (cancelar unidade por unidade devolve exatamente a
    quantidade e o valor que saíram, sem sobra de arredondamento; a unidade que virou perda nunca volta
    depois por tabela; entre itens diferentes da mesma rodada pode sobrar 0,0001 da unidade, aceito). Lote com algo bloqueado na área
    recebe a devolução bloqueada (recolhimento, quarentena: não volta à venda). A devolução não se
    desfaz pelo "desfazer" do estoque (erro corrige-se com perda ou ajuste). Pedido fechado não muda.
22. **Material não serve** (já preparado, caiu): o estoque fica como está; é perda física, registrada no
    cancelamento. O estorno do dinheiro é outro registro, do caixa (E15/E17).
23. A mesma chave devolve o gravado (dois toques, reenvio); cancelamentos ao mesmo tempo esperam a trava
    do pedido. Cada cancelamento gera o evento `pedido.item_cancelado` (a tela da produção mostra na E14),
    aviso ao supervisor e auditoria. A mesma chave com outro item, outra quantidade ou outro "material
    serve" é recusada.
24. **Hipóteses (reversíveis):** alterar item enviado = cancelar e lançar o novo na próxima rodada (sem
    "revisão pela diferença", que mexeria na ficha gravada); cancelar o pedido inteiro (`pedidos.cancelar`)
    fica para quando a conta e o pagamento existirem (E15/E17). Devolução conta como consumo negativo na
    média de consumo da reposição, como o estorno.
25. **Trava até a E14:** a tela da produção ainda não mostra o cancelamento (o ticket não muda). Por
    isso nenhuma rota ou tela chama o cancelamento antes da E14: senão a cozinha prepararia o prato que
    o sistema já devolveu ao estoque. "Antes ou depois do preparo" hoje é a palavra de quem cancela; na
    E14 o estado do ticket passa a valer. Risco anotado para a E15: a atendente cancela item de pedido
    de outra atendente e declara sozinha que o material serve (o supervisor é avisado).

**Parte 4, reserva (migração 0035; feita em 03/12/2026):**
26. `reservarRodada` (ação `pedidos.lancar`) segura o que a rodada vai consumir por um prazo (padrão
    15 minutos, até 60), sem baixar: pedido que espera confirmação (pagamento online, E26). O consumo é
    montado igual ao do envio (mesma ficha, mesma soma). O físico não muda; o reservado (R) é a soma das
    reservas ativas por item do estoque e área. **Livre para venda: L = F - B - R** (em uso + guardado,
    sem bloqueado nem vencido, menos o reservado). Sem L suficiente, recusa e diz o que falta (a quem
    não é da gestão, sem dizer quanto há). Reservar de novo devolve a reserva ativa.
27. A venda (envio da rodada) não gasta o que outros reservaram. A liberação sem saldo também não: se a
    falta vem do que está reservado, recusa dizendo "reservado para pedido aguardando pagamento" (o
    material existe, mas é de outro pedido já pago ou pagando). Uso interno, produção de preparo, perda e
    bloqueio não olham a reserva (são fatos físicos); por isso o livre pode ficar menor que o reservado
    e o pedido reservado ser recusado no envio (risco para tratar na E26).
28. No envio, a reserva da própria rodada vira a baixa na mesma transação (`estoque_reserva_fim`
    "convertida", com o movimento): o livre não cai de novo. Exemplos do RC-01 viram testes.
29. A reserva vence sozinha quando o prazo passa (a conta só considera as ativas; não depende do
    worker). Vencida, a rodada ainda pode ser enviada, disputando o livre como qualquer outra.
    `soltarReserva` encerra antes (desistiu, pagamento recusado). Rodada reservada não aceita lançar nem
    tirar item: solte antes. Tudo fica registrado (reserva, linhas, fim, auditoria) e nada muda depois.
30. **Hipóteses (reversíveis):** prazo de 15 minutos; quem chama a reserva é o delivery (E26) ao gerar o
    pagamento, e o webhook confirmado chama o envio; o painel do estoque passa a mostrar o reservado na
    E12 (disponibilidade). "Expirada" fica no esquema para o worker registrar depois, se for útil. Se a
    ficha mudar entre reservar e enviar, o envio monta o consumo de novo e a diferença disputa o livre.
31. **Antes de qualquer rota ou tela chamar a reserva (E26), fechar** (revisão de 03/12/2026): quem pode
    reservar e soltar (hoje `pedidos.lancar`, qualquer atendente da unidade, qualquer canal: dá para
    travar a venda dos outros ou soltar a reserva de um delivery pagando); chave contra repetição na
    reserva; limite de reservas; e não usar reservar/soltar para descobrir o saldo de quem conta às cegas.

## Alternativas descartadas
- Baixa no início do preparo: o RC-01 pede na liberação (pendência 6 só se o responsável decidir).
- Pedido e comanda separados: o RC-20 trata a mesa como uma conta com várias rodadas; um pedido por
  comanda simplifica a conta dividida (E17).
- Recusar item com ficha pendente: travaria a venda enquanto as fichas reais não estão completas.

## Consequências
- A E13 liga as telas já prontas (Mesas, Novo pedido) nestas funções; a E14 lê os tickets.
- O relatório de teórico x contado passa a ter a lista do que saiu sem baixa.
- Disponibilidade (o que pode ser vendido) é da E12; até lá o envio confere só o saldo.

## Critério de aceite e evidência
Testes contra PostgreSQL real dos critérios 1 a 7 do RC-01, por parte: pedido com itens de três
setores (tickets certos, baixa pela versão da ficha); exemplos numéricos do RC-01; última porção
disputada por envios simultâneos; o mesmo envio repetido gera uma baixa e um ticket; preparo
intermediário, adicionais e passagem do guardado com unidades e custo certos.
