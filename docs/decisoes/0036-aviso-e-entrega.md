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

## Ficou para depois
- "Estes itens antes" e "iniciar em X min" no pedido (agenda).
- Aviso de atraso ao atendente (E16).
- Caixa vendo o pedido entregue como "aguardando pagamento" (E17).
- Ajustar os 60 s pela tela, sem programação (agenda).
