# 0039: fechamento do caixa, conferência do gerente e alertas (E18)

- Data: 05/12/2026
- Status: aceita (partes 1 a 4)
- Assunto da sessão: E18, fechamento (RC-13 §4 a §6, critérios 5 e 6)

## Contexto
Dito pelo responsável (05/12/2026):
- só gerentes para cima veem os valores movimentados no dia;
- o fechamento é cego: quem fecha conta só o dinheiro em espécie e não vê mais nada;
- qualquer inconsistência alerta os gerentes pelo aplicativo;
- hoje quem fica no caixa é o supervisor. Por isso a segunda contagem é do gerente, depois, no envelope lacrado do cofre;
- o reforço opcional de foto da maquininha e registro para a câmera ("etapa 5") não entra;
- Pix e cartão virão conectados aos provedores, e o caixa não os conta (E19 e a maquininha integrada).

Perguntas ainda abertas, no roteiro de testes (13 a 20): qual maquininha, qual banco do Pix, quem guarda o cofre, de quantos em quantos dias o gerente reconta, se as autorizações também vão a outro supervisor, a tolerância e o que o gerente geral vê.

## Decisão
O trabalho é dividido em quatro partes, um PR cada.

### Parte 1: conferência do fechamento (migração 0048)
1. **O caixa fecha às cegas e deixa de ver valores.** Ele conta o dinheiro e diz o que fica de troco. Depois de abrir o caixa, a tela não mostra mais o fundo nem o valor das sangrias e suprimentos. Mostra só o que foi lançado, a hora e quem autorizou. Ele nunca vê o esperado, a diferença nem as vendas.
2. **Apuração no mesmo instante.** Na transação do fechamento, o sistema grava:
   - o dinheiro esperado: fundo, mais suprimentos, menos sangrias, mais o recebido em dinheiro, menos estornos em dinheiro, mais quitações de funcionário em dinheiro;
   - a diferença (contado menos esperado);
   - a tolerância vigente.

   Fechamentos de antes desta etapa foram apurados pela migração com a mesma conta.
3. **Tolerância.** É configurada pelo gerente em Ajustes do caixa; a hipótese é R$ 2,00 (pergunta 19). Com tolerância R$ 0,00, qualquer centavo espera o gerente.
   - **Dentro da tolerância:** o próprio sistema confere.
   - **Acima:** o fechamento fica "Para conferir" e vai um **alerta urgente** para o gerente geral, o dono e o administrador.
4. **Alerta** é uma natureza nova de aviso (`alerta`).
   - Chega a quem tem o cargo na loja quando abre o aplicativo, mesmo fora do turno: o gerente e o dono nem sempre estão na loja.
   - Fica na caixa de avisos por até 7 dias.
5. **Quem vê.** A ação `caixa.fechamentos_ver` saiu do grupo financeiro: agora a têm dono, administrador, gerente geral e financeiro.
   - O gerente geral continua sem o financeiro do mês: contas, faturamento e contábil (hipótese da pergunta 20).
   - *Alterado pela decisão 0041 (06/12/2026):* o gerente geral virou Sócio gerente e vê também o financeiro do
     mês; o gerente que não é sócio (cargo novo `gerente`) vê o movimento do dia e confere, sem o financeiro do mês.
   - Caixa, supervisor e atendente não veem.
   - Na Gestão a tela é **Fechamentos do caixa**. O financeiro acha a mesma tela no aplicativo Financeiro.
   - A tela mostra a lista com filtro "Para conferir" ou "Todos". Cada fechamento abre um relatório com:
     - abertura (fundo e diferença para o fechamento anterior, com motivo);
     - esperado, contado e diferença, e o que ficou de troco;
     - recebido por forma de pagamento e bandeira;
     - quitações de funcionário, estornos, descontos e cortesias, sangrias e suprimentos, cada um com quem autorizou e a hora.

     A leitura do relatório fica na auditoria.
6. **Quem confere.** A ação nova `caixa.conferir` é de dono, administrador e gerente geral.
   - A justificativa é obrigatória.
   - Quem fechou não confere o próprio fechamento: o código recusa, e o banco também.
   - O banco também recusa conferência "automática" acima da tolerância.
   - O toque duplo vale uma vez só.
   - Conferido não muda mais, e nada se apaga.
7. **Financeiro (critério 6).** Quando o fechamento fica conferido, pelo sistema ou pelo gerente, nasce um evento único `caixa.fechamento_conferido` no outbox. Repetir não duplica (chave única do outbox). O financeiro (E21) lê esse evento para lançar sem digitação.
8. **Mudar a tolerância** manda um alerta ao dono e ao administrador (o gerente não afrouxa sem eles saberem).
9. **Relatório:** o recebido é o bruto da sessão (como no esperado gravado) e os estornos feitos naquele caixa
   vêm à parte, mesmo que o pagamento seja de outro caixa (o dinheiro sai da gaveta de quem estorna). Assim o
   relatório de um fechamento não muda depois.
10. **Migração:** os fechamentos antigos são apurados, os que estão dentro da tolerância ficam conferidos e geram o
   evento para o financeiro. Voltar a migração guarda apuração e conferência em tabelas de arquivo e mantém os
   alertas (nada se apaga).
11. **Pix e cartão** aparecem no relatório como o sistema registrou, por forma e bandeira. A conferência com o provedor vem com as integrações (E19 e a maquininha), porque o caixa não os conta.

### Parte 2: cofre e envelopes (migração 0049)
12. **Envelope numerado.**
    - Cada sangria pede o número do envelope, que vem impresso nele.
    - No fechamento, o dinheiro que não fica de troco vai num envelope; o número é obrigatório se houver dinheiro.
    - O número não se repete na loja (maiúscula ou minúscula contam igual): envelope reaproveitado é recusado.
13. **Sangria além do esperado não é mais recusada.** A recusa contava ao operador quanto havia na gaveta, como apontou a revisão da parte 1. Agora a sangria entra, com envelope, e vira alerta urgente para gerente, dono e administrador.
14. **Cofre** (Gestão → Cofre).
    - A tela lista os envelopes "Para recontar", mais antigos primeiro e sem o valor.
    - O gerente (`caixa.conferir`, nunca quem fez a sangria ou fechou o caixa) conta cédula por cédula ou marca "não está no cofre". Só depois de gravar ele vê o valor declarado e a diferença.
    - Diferença pede observação, e a recusa não diz o valor. Diferença e envelope sumido alertam gerente, dono e administrador.
    - Cada envelope é recontado uma vez só, e nada se apaga. O banco confere a conta da diferença e recusa o operador.
    - O relatório do fechamento mostra os envelopes.
15. **Correções da revisão.**
    - **Mesma sangria lançada de novo** (resposta perdida, mesmo envelope, mesmo valor, mesmo operador e sessão): não lança outra vez. Outro valor com o mesmo número é recusado, e a mensagem manda conferir a lista, não trocar de envelope. A mesma chave com outro envelope é recusada.
    - **Teto da sangria** em 10 vezes o limite da gaveta, sem depender do esperado. A apuração aceita esperado negativo grande, e o fechamento continua possível.
    - **Quem autorizou a sangria não reconta o envelope dela.** O código e o banco recusam.
    - **Recontagem sem observação:**
      - a resposta só diz "não bate";
      - cada erro vai para a auditoria;
      - depois de 2 tentativas, só grava com observação, mesmo batendo.

      Assim ninguém acha o valor por tentativa.
    - **O alerta de sangria além do esperado** não traz o valor.
    - **"Para recontar"** mostra os mais antigos primeiro já na consulta.
16. **Limite conhecido, para o responsável decidir.** A recontagem é cega na tela do Cofre, mas o gerente geral pode ver o valor declarado no relatório do fechamento e na auditoria. A auditoria guarda o valor de cada sangria e também o da conferência da senha de quem autoriza. Esconder isso é possível sem perder nada, porque o valor fica guardado em `caixa_movimento` e `caixa_envelope`: a auditoria passaria a gravar só o número do movimento, ou a tela esconderia o valor até a recontagem. Hoje a regra é de processo: recontar antes de abrir o relatório. A escolha vai ao responsável junto com as perguntas 16 e 17 do roteiro.
    - **Respondida (17/12/2026): ESCONDER.** Ver a decisão 0069: ninguém que possa recontar vê o valor declarado antes da
      recontagem (Autorizações com "Ver o valor" para quem aprova, auditoria, relatório e totais); a conferência do
      fechamento passa a esperar a recontagem dos envelopes.

### Parte 3: autorização pelo celular e alertas de padrão (migração 0050)
17. **Pedir ao gerente pelo celular.**
    - Quem fica no caixa é o supervisor, e nem sempre há outra pessoa ao lado. Então, em sangria, suprimento, desconto ou estorno, o caixa toca "Pedir ao gerente pelo celular".
    - O pedido leva a operação exata (valor, pagamento, comanda, itens). O resumo é escrito pelo servidor, não pelo caixa.
    - O pedido chega como alerta urgente ao supervisor e ao gerente geral da loja. Hipótese da pergunta 18: os dois recebem.
    - Eles aprovam ou recusam em Atendimento → Autorizações.
    - Aprovado, vale uma vez, só para aquela operação, por 10 minutos. Quem pede não aprova.
    - O código e o banco recusam outro valor, resposta vencida, segunda resposta, segundo uso e uso por outro caixa.
    - A tela do caixa espera e lança sozinha quando chega a aprovação. Se o lançamento falhar, aparece "Lançar com a aprovação", porque a aprovação continua valendo.
    - A senha de quem está ao lado continua valendo.
    - **Correções da revisão:**
      - A aprovação é conferida antes e só é gasta na transação da própria operação: se a operação falhar, a aprovação continua valendo. O uso fica ligado ao que foi gravado (movimento, desconto ou estorno), e a auditoria leva o número da autorização.
      - A aprovação fica presa ao caixa aberto em que foi pedida.
      - O resumo da cortesia traz os itens e o valor; o da porcentagem traz o valor aproximado.
      - A mesma chave com outra operação é recusada.
      - Dono e administrador veem a lista, mas não aprovam. Aprovam o supervisor e o gerente geral, como na senha ao lado.
      - O alerta de pedido continua na caixa de avisos depois de respondido (fica para depois).
18. **Alertas de padrão** (`caixa-vigia.ts`). Vão para gerente geral, dono e administrador, cada fato uma vez só. Os limites são hipóteses fáceis de mudar:
    - **diferença repetida:** 3 fechamentos acima da tolerância em 30 dias, do mesmo operador;
    - **muitos descontos:** 5 descontos ou estornos no dia, do mesmo operador (sem contar o desconto de funcionário nem "tirar o desconto");
    - **estorno rápido:** estorno até 10 minutos depois do pagamento;
    - **caixa aberto demais:** mais de 12 horas aberto, o fechamento esquecido;
    - **conta sem pagar:** conta pedida e não paga há 30 minutos. Conta só a partir de "conta pedida", porque na mesa é normal comer depois de o prato chegar. Para o responsável confirmar.

    Os três primeiros nascem na hora do fato. Os dois últimos vêm do worker, a cada 5 minutos.

### Parte 4: o restante do caixa (migração 0051)
19. **Conferência surpresa** (RC-13, sugestão 5).
    - Em Fechamentos do caixa, a seção "Caixas abertos agora" lista os caixas abertos. O gerente (`caixa.conferir`) conta a gaveta de um deles.
    - O sistema compara com o esperado naquele instante, com a sessão travada, e mostra a diferença só ao gerente.
    - Acima da tolerância, alerta.
    - O operador não faz a contagem do próprio caixa. O código e o banco recusam.
    - O relatório do fechamento mostra as contagens surpresa.
20. **Passagem de caixa.** Ao fechar, o operador marca "Passagem de caixa". Todo o dinheiro contado fica para o próximo operador, sem envelope, e quem assume abre contando o mesmo. Se a contagem de quem entra bater, a abertura não pede motivo; se não bater, pede (regra da E17). A apuração do fechamento compara o contado com o esperado, como sempre.
21. **Contas abertas no fechamento** (RC-13 §5).
    - Conta que recebeu pagamento neste caixa e ainda não está paga por inteiro impede o fechamento. O operador recebe o resto, estorna ou escreve a pendência. A pendência fica gravada, com as comandas e o motivo, e alerta o gerente.
    - Se o último caixa da loja fecha com comandas abertas, o gerente é avisado, mas o fechamento não é impedido. Impedir dependeria de quem mais está aberto no momento.
22. **Estorno de quitação da conta do funcionário.**
    - Exige motivo e a senha do supervisor ou do gerente (outra pessoa).
    - Só no mesmo caixa aberto em que a quitação foi feita.
    - O saldo do funcionário volta. Em dinheiro, o valor sai da gaveta, e precisa haver dinheiro para isso.
    - O esperado, o extrato, o relatório do mês e o do fechamento já descontam a quitação estornada.
23. **Bloqueio por inatividade** (RC-13 §6).
    - Com 5 minutos parada, a tela do caixa fica coberta (hipótese de tempo).
    - Volta com a senha do próprio operador, conferida no servidor, com o limite de tentativas do login.
    - Recarregar a página não tira o bloqueio.
    - É um bloqueio da tela: a sessão de login continua valendo, como no celular.
24. **Resumo do dia.**
    - Em Fechamentos do caixa, para qualquer dia: recebido por forma, descontos, estornos, fechamentos e a soma das diferenças, quantos esperam conferência e quantos envelopes esperam recontagem.
    - Às 23h40 o worker manda esse resumo como alerta informativo ao gerente geral, ao dono e ao administrador, uma vez por dia e por loja.

25. **Correções da revisão da parte 4.**
    - **Bloqueio.** É uma camada própria sobre a tela, com o resto da página inerte, e fecha as janelas abertas. Esc não a tira. O voltar do Android sai das telas do caixa para outras páginas da gestão (o bloqueio cobre só as telas do caixa) e o bloqueio volta ao entrar de novo no caixa.
    - **Contagem surpresa.**
      - O servidor grava o início quando o gerente abre a contagem e devolve um número. O envio só leva esse número, e o banco recusa um início que não seja o gravado.
      - Compara com o esperado daquele instante: o que o caixa recebe enquanto o gerente conta não vira diferença.
      - A contagem vale até 30 minutos depois de aberta.
      - Reenviar, mesmo ao mesmo tempo, devolve a mesma contagem.
    - **Resumo do dia.**
      - O "Recebido" já vem sem estornos, sem a venda na conta do funcionário (que aparece à parte) e com as quitações.
      - O filtro por dia usa um intervalo de horas (falta índice por data nos pagamentos: medir com a loja cheia).
      - Regra: um pagamento estornado num dia seguinte sai do "Recebido" do dia em que foi pago. O alerta das 23h40 mostra o dia como estava naquela hora.
      - O resumo inclui lojas com caixa aberto desde a véspera.
    - **Fechamento.** As contas pela metade são conferidas de novo com o caixa travado.
    - **Travas.** Quitação e estorno de quitação travam na mesma ordem.

### Fica para depois (E18)
- **Reabrir uma conta já fechada (Pago e Entregue).** Depende do documento fiscal (E20): reabrir uma conta com nota emitida pede cancelar ou corrigir a nota, e isso é regra fiscal a combinar com o contador. Até lá, conta paga e não entregue se corrige com o estorno, e conta fechada não se reabre.
- O alerta do pedido de autorização continua na caixa depois de respondido.
- Os limites dos alertas e os 5 minutos do bloqueio são hipóteses, que vão ao responsável com as perguntas 13 a 20 do roteiro.
- Contagem surpresa: o início marca quando a janela abriu, não quando a contagem física começou. Até 30 minutos depois, um gerente mal-intencionado ainda poderia ajustar a gaveta. Início e gravação ficam registrados. Melhoria: gravar também o dinheiro que entrou e saiu no intervalo.
- O estorno de quitação não entra na vigia de "muitos estornos". O extrato do funcionário esconde a quitação estornada, em vez de mostrar os dois lançamentos.
- A passagem de caixa só aparece na auditoria, não no relatório. Senha errada no desbloqueio conta para o limite de tentativas do login: 5 erros bloqueiam o usuário por 15 minutos.
- Se os dois últimos caixas fecham juntos, o aviso de "loja sem caixa aberto" pode não sair. O fuso do resumo é fixo em São Paulo, e um resumo repetido depois da meia-noite sai com o dia novo.

### Fica para depois (parte 1)
- A recusa "sangria maior do que a gaveta" e o aviso de gaveta cheia ainda deixam o operador estimar o esperado
  por tentativa (cada tentativa fica na auditoria); revisar na parte 2, com o envelope.
- Lista de fechamentos limitada aos 100 mais novos (o filtro por dia já existe na API; falta na tela).
- O alerta continua na caixa de quem o recebeu depois de o gerente conferir; chega também a quem ganhou o cargo
  depois de criado.
- Itens cancelados no relatório do fechamento (o RC-13 pede; hoje vêm estornos e descontos).

## Alternativas descartadas
- **Contagem dupla na hora, caixa e supervisor:** quem fica no caixa é o próprio supervisor. A segunda contagem passa a ser do gerente, no envelope (parte 2).
- **Mostrar ao operador "conferido" ou "com diferença" depois de fechar:** isso diria a ele se a conta bateu, e o fechamento deixaria de ser cego.
- **Alerta como aviso de turno:** some no fim do turno e não chega ao dono fora da loja.
- **Deixar os fechamentos no grupo financeiro:** contraria o pedido de que o gerente veja o movimento do dia.

## Consequências
- O gerente passa a ser o único a ver o resultado do caixa.
- O operador não consegue fazer a conta de cabeça.
- O financeiro (E21) já tem o evento de que precisa.
- A tolerância é por loja e fica gravada em cada apuração, então mudá-la depois não muda fechamentos antigos.

## Critério de aceite e evidência
- `packages/dominio/testes/caixa-fechamento.teste.ts` (PostgreSQL real), que cobre:
  - exato e dentro da tolerância conferem sozinhos;
  - acima da tolerância espera o gerente, com alerta para gerente, dono e administrador;
  - justificativa obrigatória, toque duplo e conferir de novo recusado;
  - evento único para o financeiro;
  - tolerância R$ 0,00;
  - caixa, supervisor e atendente sem acesso; financeiro vê e não confere;
  - o banco recusa o operador conferindo o próprio e a conferência automática acima da tolerância;
  - nada se apaga.
- `apps/gestao/testes-tela/caixa.spec.ts` confere pela tela:
  - o caixa não vê valores depois de abrir;
  - a API recusa os fechamentos ao caixa;
  - o gerente vê a diferença, confere com justificativa, e o fechamento sai de "Para conferir".
