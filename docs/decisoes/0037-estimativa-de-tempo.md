# 0037: estimativa de tempo (E16)

- Data: 04/12/2026
- Status: aceita (ok do responsável em 04/12/2026: "Faça a E16 completa"); os itens marcados como
  hipótese podem ser trocados por ele sem mexer no resto
- Assunto da sessão: E16 estimativa de tempo (RC-10 §7, critério 7; sugestões 1, 2, 4 e 8 do §11)

## Contexto
A E14 e a E15 deixaram a produção andando item a item e o atendente avisado quando fica pronto.
Faltava dizer **quanto tempo** antes de o cliente pedir ("cozinha com 25 min de fila"), ao enviar
("20 a 30 min, previsto para 20:15") e enquanto espera, sem esconder atraso. O roteiro pede: fila,
capacidade, faixa e horário previstos; pronto quando o valor bate com a conta manual.

## Decisão
1. **A conta (RC-10 §7), a mesma que se faz à mão** (`estimativa-comum.ts`):
   - espera de cada tipo = soma do que falta dos itens à frente ÷ capacidade do tipo (itens ao mesmo
     tempo). Novo ou Na fila conta o tempo inteiro; Em preparo, o que falta no relógio; **atrasado
     conta 1 minuto** (pelo lado seguro). Cada unidade conta (2 hambúrgueres = 2 itens);
   - o próprio pedido no tipo: até a capacidade, ao mesmo tempo (vale o maior); passando dela, o maior
     primeiro, cada um no primeiro lugar que vagar;
   - área = o tipo mais demorado dela + a etapa fixa (cozinha: **conferência e elevador, 2 min**,
     hipótese); pedido = a área mais demorada ("tudo junto"); na **retirada, + embalagem 2 min**
     (hipótese). Delivery e deslocamento entram com o delivery.
2. **Quem está à frente.** O que já está Em preparo (ocupa a cozinha, mesmo que tenha chegado depois) e
   o que chegou antes. **Prioridade manual** (sugestão 4): na tela Geral da cozinha (ou "Tudo"), quem
   está ativo no tablet liga ou tira a prioridade do pedido (ex.: mesa que já reclamou); ele passa à
   frente dos sem prioridade, fica registrado com autor e tablet (`pedido_prioridade`, migração 0043) e
   na auditoria. A ordem dos cartões e o destaque no tablet vêm com as telas (parte 2).
3. **Capacidade por turno** (sugestão 2). Cada tipo tem a capacidade de sempre (Tipos de produção) e
   pode ter outra em cada turno da loja (ex.: Hambúrgueres 2 no Turno 2). Vale a do turno em andamento;
   fora de turno, a do tipo. Quem gerencia os cadastros muda (gerente geral, dono); fica registrado.
   Hipótese: ajuste fixo por turno, e não "só hoje"; se a casa preferir informar quem está na
   cozinha a cada dia, vira outra opção sem mexer na conta.
   **Mudou pela decisão 0065 (resposta do responsável em 15/12/2026, "vai de acordo com quem está logado"):** a
   capacidade de agora é quantas pessoas estão nos tablets que mostram o tipo (no mínimo 1); a do turno e a do tipo
   viram a reserva, para quando ninguém está nos tablets da área.
4. **Tempo real medido, pelo lado seguro.** O worker mede, em cada loja, cada item de **1 unidade** do
   Iniciar ao Pronto (sem os desfeitos; um lote de 3 tocado de uma vez não é o tempo de um), nas últimas **8 semanas**, e grava por produto o tempo que a cozinha cumpre **em 9 de
   cada 10 vezes** (não a média): geral e por dia da semana e turno. Precisa de **20 medidas**; com menos,
   vale o tempo do cadastro. Medida abaixo de 20 s ou acima de 3 vezes o cadastro (Pronto esquecido) não
   conta. Recalcula no máximo a cada 6 horas e só grava o que mudou (`produto_tempo_medido`). Todas
   são hipóteses ajustáveis. A estimativa usa: medido no dia e turno, senão medido geral, senão cadastro
   (também no que falta de um item Em preparo). O cálculo roda numa tarefa agendada de hora em hora, fora
   do laço que leva os tickets à cozinha; dois workers não calculam juntos. Turno que já tem capacidade
   ajustada ou tempo medido fica guardado (o sistema não apaga turnos).
5. **Faixa e horário arredondados.** O fim da faixa é o tempo arredondado para cima de 5 em 5 min
   (mínimo 5); o começo, 10 min antes (5 antes até 15 min): "20 a 30 min", "até 5 min". O horário
   previsto é agora + o fim da faixa: o cliente nunca espera mais que o prometido.
6. **Prometido x realizado.** No envio (na hora, e o worker confere nos 3 minutos seguintes) grava-se o
   prometido da rodada, uma vez só (`rodada_estimativa`, chave única); rodada que já ficou pronta ou
   enviada há mais tempo (worker parado) fica sem, para não sujar o relatório. O relatório compara com a hora em que ficou pronta.
7. **Recalcula ao vivo e não esconde atraso.** A cada 5 s o worker refaz a conta das rodadas na
   produção. Se o momento previsto para ficar pronta piorar **5 min** (hipótese) ou mais em relação ao
   último avisado, avisa quem enviou (urgente), com a nova previsão, e grava a nova como referência. No
   máximo **3 avisos de piora por rodada** (item esquecido não vira aviso a cada 5 minutos).
8. **Tudo junto: parte esperando a outra** (RC-10 §5). Uma área pronta há **5 min** (hipótese) e a outra
   não: avisa quem enviou para perguntar ao cliente se quer a parte pronta agora. Uma vez por rodada.
9. **Proteção: fila longa.** Fila da cozinha ou da cafeteria acima de **60 min** (hipótese, a pendência
   36 diz 60) avisa o gerente geral e o supervisor, no máximo uma vez a cada 30 min por área, dizendo o
   tipo mais demorado. Pausar a loja online fica com o delivery (RC-08).
10. **Ajustes pela tela.** Elevador, embalagem, piora, fila longa e parte esperando ficam por unidade
    (`estimativa_config`, só por inserção; vale a última); quem gerencia os cadastros muda; registrado.
11. **Quem vê.** A estimativa do pedido: quem lança ou vê todos os pedidos (como a comanda). A fila de
    agora: quem lança, quem vê a produção e quem vê todos os pedidos. Cozinha não vê a estimativa do
    pedido (não precisa); o cliente vê pela página da mesa sem nomes nem dados internos (parte 2).
12. **Estoque e tickets.** Nada disto baixa estoque nem cria ticket (RC-01). Testado.

## Simplificações conhecidas (pelo lado seguro)
- Item do próprio pedido já Em preparo ainda conta a fila dos outros tipos à frente: a previsão pode
  sair um pouco maior que a conta feita à mão nesse caso.
- Quando a cozinha marca tudo Pronto, a área conta como pronta e os 2 min de conferência e elevador saem
  da conta (o pedido já está a caminho).

## Ficou para depois
- "Estes itens antes" e "iniciar em X min" na cafeteria para terminar junto (agenda).
- Pausar a loja online quando a fila passa do limite e o tempo de deslocamento (delivery, RC-08).
- Tempo de espera no site (S13, depois de semanas de dados reais).
- Previsão com demanda (evolução do RC-10).

## Critério de aceite e evidência
`packages/dominio/testes/estimativa.teste.ts` (PostgreSQL real): a conta sem banco (exemplos feitos à
mão), a mesma conta com o banco (fila conhecida e tempos definidos), item concluído à frente muda a
previsão, pedido com prioridade aumenta a espera de quem estava antes (critério 7), em preparo conta o
que falta, atrasado conta 1 min, retirada com embalagem, capacidade por turno, tempos medidos (9 de
cada 10, mínimo de medidas, desfeito tira a medida), prometido gravado uma vez (também com dois workers ao
mesmo tempo, e não para rodada já pronta), aviso de piora (um só com dois workers, no máximo 3), parte
esperando, fila longa, tempo de cada loja, lote fora da medida, pedido e tablet de outra loja, permissões
e nada no estoque (com ficha técnica: o envio baixa uma vez, a estimativa não mexe).
