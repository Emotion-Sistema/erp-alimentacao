# 0036: aviso ao atendente, Peguei e Entregue (E15)

- Data: 04/12/2026
- Status: aceita (ok do responsável em 04/12/2026: "Faça a E15 completa"); os itens marcados como
  hipótese podem ser trocados por ele sem mexer no resto
- Assunto da sessão: E15 aviso e entrega (RC-10 §5 e §6, critérios 4 a 6; RC-17)

## Contexto
A E14 deixou a produção marcando Pronto e o Elevador enviando. Faltava o outro lado: o atendente saber
que o pedido está pronto, dizer "vou buscar" (Peguei) e marcar Entregue na mesa, sem dois buscarem a
mesma coisa e sem ninguém esquecer o pedido no elevador. O RC-17 pede tudo registrado, com autor e hora.

## Decisão
1. **Como o cliente quer receber (RC-10 §5).** Quando o envio vai para a cozinha e a cafeteria, a
   comanda pergunta: "Tudo junto" (padrão) ou "O que ficar pronto, pode trazer". Só antes do envio
   (o banco recusa depois); vale a última escolha, todas ficam gravadas (`pedido_rodada_receber`).
2. **Retirada = o aviso de pronto (migração 0041).** No "tudo junto" nasce **um** aviso quando todas
   as áreas da rodada acabam, com todos os lugares de busca ("Buscar em: Elevador e Cafeteria"). No
   "pode trazer", **um por área**. Uma retirada por rodada e parte (chave única no banco): toque duplo,
   dois tablets e o worker repetido não avisam em dobro (critério 6).
3. **Quando a área conta como pronta.** Cafeteria: itens Prontos. Cozinha: quando o **Elevador envia**;
   se a unidade não tem tablet com a tela Elevador, quando fica Pronta (lugar de busca: Cozinha). Itens
   tirados do pedido por inteiro não contam; item que ninguém tocou segura o aviso; rodada sem item de
   produção (ex.: bebida da geladeira) não gera aviso. Se a produção **desfaz** o Pronto (ou o Enviar),
   o aviso ganha o registro "desfeito" e sai da faixa; quando ficar pronto de novo, sai um aviso novo,
   de novo para quem enviou (mesmo que outra pessoa tivesse tocado Peguei no aviso desfeito).
4. **Para quem vai (RC-10 §6).** Primeiro para quem enviou a rodada. Sem "Peguei" em **60 s** (hipótese,
   ajustável), sobe para todos os atendentes da unidade e o supervisor (o worker confere a cada
   segundo). Se quem enviou não está no turno, ou o cargo dela não pega (supervisor, gerente), o aviso
   já nasce para todos.
5. **Peguei.** Quem recebeu toca Peguei; depois de subir, qualquer atendente pode. O primeiro fica com
   ele; o outro ouve "Fulano já pegou". Repetir não muda nada. O supervisor e o gerente **veem** o que
   subiu (para chamar alguém), mas não pegam: Peguei e Entregue são de quem atende (atendente e
   motoboy, ação exclusiva da matriz).
6. **Entregue.** Só quem pegou marca Entregue daquela retirada. Também há "Marcar entregue" na
   comanda, para a rodada inteira (ex.: o atendente levou da geladeira), com confirmação; depois disso
   não sai aviso. Pedido fechado ou cancelado não aceita Peguei nem Entregue.
   A rodada fica entregue quando foi marcada na comanda ou quando todas as partes esperadas foram
   entregues; a comanda mostra "Entregue às HH:MM por Fulano".
7. **Entregue não é Pago.** Entregue encerra o atendimento da rodada; Pago continua só do caixa (E17).
8. **No aparelho do atendente:** faixa fixa no alto de todas as telas ("Pronto para buscar" e "A
   entregar"), janela do aviso com a mesa, os itens e onde buscar, dois bipes e vibração. A consulta
   é a cada 3 s (10 s com a tela apagada); sem conexão permanente.
9. **Nada se apaga (RC-17).** As quatro tabelas novas só aceitam inserção (gatilho recusa alterar,
   apagar e esvaziar). Cada evento tem quem e quando, para a linha do tempo do pedido.
10. **Estoque:** Peguei e Entregue não baixam estoque nem criam ticket (RC-01). Testado.

## Parte 2: Histórico de pedidos e linha do tempo (RC-17)
11. **Busca.** Aba "Histórico de pedidos" com filtros por número, mesa, data (de/até), hora de
    abertura, atendente (quem abriu, lançou ou enviou), cozinha (quem tocou no tablet), cliente,
    produto, canal, situação e valor do que foi enviado. Sem data, mostra os de hoje (só "de": até
    hoje; só "até": aquele dia); pelo número, qualquer data. Período de até um ano; data impossível
    é recusada. 50 por vez. A busca usa o índice por unidade e data (migração 0042, só índice).
    Os filtros vão no endereço da página (dá para guardar ou mandar o link). Datas e horas no fuso
    da unidade. Filtro "caixa" e situação "pago" chegam com o caixa (E17); motoboy, com o delivery.
12. **Quem vê.** Atendente: só os pedidos que abriu, lançou, enviou, pegou ou entregou (no app
    Atendimento). Supervisor: os do salão (canal loja), como pede o RC-17; o delivery não, porque
    traz dados pessoais do cliente. Gerente e dono: todos da unidade (na Gestão). Caixa: todos da unidade, no app Caixa
    (para não ter de abrir a Gestão). Outra unidade nunca. Pedido de outro atendente aparece como
    "Pedido não encontrado" (não revela que existe).
13. **Linha do tempo.** Cada evento do pedido de cima para baixo, com hora (a mesma gravada no
    banco), quem, onde (tablet) e o tempo desde o anterior: abertura, itens lançados e tirados,
    como receber, liberação, envio, baixa de estoque, cozinha recebeu, Iniciar/Pronto/Desfazer,
    alterações, aviso (e a 2ª vez, quando a produção desfez o Pronto), subiu, Peguei, Entregue,
    comanda pelo QR (cliente entrou, terminou, chamou; reabrir, enviar, atender, tirar o celular),
    avisos ao supervisor (tela não confirmou, pedido parado), fim. O aviso que já nasce para todos
    (quem enviou não estava disponível para pegar) não conta como atraso. Embaixo do título, os **tempos** de cada parte
    (até a cozinha ver, espera, preparo, elevador, até pegar, até entregar); passou do padrão
    (prazo de preparo do produto; 2 min até a cozinha ver; 60 s até pegar) ganha "Atraso".
14. **Imprimir e planilha.** Imprimir esconde menus e botões. "Baixar planilha" gera CSV (abre no
    Excel e no Google Planilhas), com proteção contra fórmula na célula.
15. **Só leitura.** A busca e a linha do tempo não gravam nada; as tabelas de origem já recusam
    alterar registro antigo (critério 2 do RC-17, testado nas etapas anteriores e de novo aqui).

## Ficou para depois
- "Estes itens antes" e "iniciar em X min" no pedido (agenda).
- Aviso de atraso ao atendente (E16).
- Caixa vendo o pedido entregue como "aguardando pagamento" (E17).
- Ajustar os 60 s pela tela, sem programação (agenda).
- Filtro por caixa e forma de pagamento, situação "Pago" (E17); motoboy (delivery).
