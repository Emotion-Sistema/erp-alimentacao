# 0035: telas da produção (E14)

- Data: 04/12/2026
- Status: aceita (ok do responsável em 04/12/2026: "faça E14 inteira"); os itens marcados como
  hipótese podem ser trocados por ele sem mexer no resto
- Assunto da sessão: E14 telas de produção (RC-10)

## Contexto
A E11 já cria um ticket por tipo de produção a cada envio (baixa única, RC-01) e entrega o ticket às
telas; a E13 ligou o atendente. Faltava a cozinha trabalhar no tablet: ver os pedidos do seu tipo,
marcar o andamento e o tempo, com cores e sons (RC-10). O roteiro pede os critérios 1 a 3, 6 e 10.

## Decisão
1. **Andamento por item, só por inserção (migração 0040).** Cada item do ticket anda Novo → Na fila →
   Em preparo → Pronto e, na cozinha, → No elevador (enviado). Cada toque é uma linha nova em
   `producao_item_evento` com quem (a pessoa ativa no tablet, RC-12), o tablet e a hora do banco; nada
   se altera nem se apaga (RC-17). Pular a fila vale; "Tudo pronto" do cartão também.
2. **Toque duplo e dois tablets.** Tocar numa situação que já passou não muda nada (sem erro). Os itens
   são travados em ordem, então dois tablets ao mesmo tempo gravam um toque só. Testado contra o banco.
3. **Desfazer** o último toque do item: só no mesmo tablet, em até 30 s e se nada veio depois. Grava
   uma linha "desfeito" (o histórico fica).
4. **Relógio pelo servidor (critério 10).** No Iniciar grava-se o tempo de preparo do produto naquele
   momento; o tablet calcula com a hora do servidor. Tablet que desliga e volta mostra o tempo certo, e
   mudar o tempo do produto depois não muda o prazo de quem já começou.
5. **Telas por tipo (critério 1), escolhidas em Estações** por quem cuida das estações: "Tudo" (ainda
   não escolhida), "Geral da cozinha" (todos os tipos da cozinha), "Por tipo" (os tipos marcados) e
   "Elevador". A **cafeteria é uma tela "Por tipo" com o tipo da cafeteria** (não há tela à parte). A
   escolha também é só por inserção (`estacao_tela`; vale a última).
6. **Elevador (critério 6):** os pedidos da cozinha agrupados por mesa, com "Completo: pode enviar" e o
   botão Enviar (manda o que está pronto; repetir não faz nada). A tela do Elevador não toca Fila,
   Iniciar nem Pronto e não confirma recebimento de ticket. A cafeteria não passa pelo elevador.
7. **Cores (critério 3), hipótese com limites ajustáveis depois:** Novo branco, Na fila azul; esperando
   há mais de 3 min amarelo e mais de 6 min vermelho; Em preparo verde até 70% do tempo, amarelo até
   100%, vermelho acima; Pronto verde forte. Cartões ordenados pelo mais urgente.
8. **Sons:** campainha quando chega pedido e de novo a cada 20 s enquanto houver item Novo sem ninguém
   tocar Fila ou Iniciar; bipe quando um item fica vermelho; som próprio quando o atendente tira item
   depois do envio (o item aparece com "Mudou: N a menos" ou riscado "Tirado do pedido: não faça", e
   não aceita toque); som de pedido completo no Elevador. O navegador só libera som depois de um toque:
   aviso fixo "Som desligado" com o botão Ativar som até alguém tocar na tela.
9. **Sem conexão:** faixa vermelha grande no alto quando o tablet passa 7 s sem resposta do servidor.
   A tela busca a fila a cada 2 s (sem conexão permanente; o PostgreSQL segue como única dependência).
10. **Pedido parado (hipótese):** ticket com item em Novo há mais de 5 min (ninguém tocou Fila nem
    Iniciar) gera aviso urgente ao supervisor, uma vez por ticket (o worker confere a cada segundo).
11. **Quem toca:** cozinheira e auxiliar de cozinha (`producao.operar`), ativas no tablet. Na tela da cafeteria, também o
    atendente, o supervisor e os gerentes (`producao.cafeteria`; respostas do responsável em 15 e 16/12/2026, decisão
    0064), só no tablet da cafeteria. O supervisor e o gerente veem a produção ao vivo na gestão (aba Produção, colunas Na
    fila, Em preparo e Pronto), sem tocar. O atendente vê na comanda em que pé está cada item enviado ("Enviado à cozinha", "Na
    fila", "Em preparo", "Pronto"; num combo vale a parte mais atrasada).
12. **Pedido encerrado** (entregue e pago, ou cancelado inteiro) sai das telas.
13. **Estoque:** nada disto baixa estoque nem cria ticket; a baixa continua uma só, no envio (RC-01).
    Testado: tocar, desfazer e enviar não mudam movimentos nem tickets.

## Ficou para depois
- "Peguei" do atendente e aviso de pronto ao atendente (E15).
- Etapa do preparo na página do QR da mesa (agenda de sugestões).
- Ajustar os limites das cores e do pedido parado pela tela, sem programação (agenda).
- Mostrar a cafeteria e a cozinha juntas numa tela mista de outra forma, se o responsável pedir.

## Pergunta ao responsável
Respondida em 15/12/2026: "cozinha, atendente e gerentes"; em 16/12/2026, "supervisor também" (decisão 0064). Era: quem opera a tela da cafeteria: hoje é quem tem o cargo da cozinha (cozinheira ou auxiliar). Se a
cafeteria tiver outra pessoa (ex.: barista), vira um cargo ou permissão nova (RC-12).
