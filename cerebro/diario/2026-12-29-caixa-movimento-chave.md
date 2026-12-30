# 29/12/2026: caixa, sangria e suprimento sem lançar em dobro

**Pedido:** achado na revisão do PR 711. Na janela de sangria e suprimento (`InicioDoTurno.tsx`), a chave do envio
trocava também na recusa (4xx). Depois do 409 "O lançamento anterior já tinha entrado...", um novo toque com o valor
corrigido gravava outro movimento. No suprimento entrava em dobro; na sangria, o envelope repetido só segurava quando era
o MESMO envelope (trocar o envelope também lançava de novo).

**Feito:**
- A chave troca só quando o servidor grava (2xx). Na recusa e sem resposta, fica a mesma (mesma regra do estoque, PR 711).
- Depois do 409 que vem logo após uma tentativa sem resposta, a janela mostra a frase do servidor e o botão principal vira
  "Fechar e conferir a lista" (fecha e relê o caixa). O "Lançar" fica em segundo plano e, se tocado, vai com a mesma chave e
  é recusado de novo.
- Abrir e fechar caixa não mudaram (não regravam: índice único de caixa aberto e "Não há caixa aberto para fechar").

**Testes:** `caixa-resposta-perdida.spec.ts` ganhou dois cenários reais (suprimento e sangria): a 1ª chamada grava e a
resposta é cortada; a pessoa corrige 50,00 para 60,00 e vem o 409; toca de novo e é recusado; no banco, um movimento só e o
saldo certo (R$ 200,00 no suprimento; R$ 100,00 na sangria). Sabotagem (trocar a chave no 4xx): os dois ficaram vermelhos
(no suprimento entrou R$ 50,00 + R$ 60,00). Um teste antigo passou a esperar a mesma chave depois da senha errada.

**Revisão do PR 732 (leves):**
- L1: ainda lançava em dobro se a pessoa fechava a janela (ou "Fechar e conferir"), reabria e lançava o valor corrigido
  (chave nova, 200). Agora a janela do mesmo tipo, reaberta com um envio sem resposta pendente, volta com o MESMO conteúdo e
  a MESMA chave e avisa "O lançamento anterior (R$ X às HH:MM) pode ter entrado. Toque em Lançar para conferir: se já
  entrou, nada é lançado de novo." Mesmo conteúdo: devolve o já gravado. Outro valor: 409 e "Fechar e conferir". A
  pendência some quando o servidor responde sobre a chave (2xx ou 409); dado inválido (400) não a apaga.
- Limite conhecido nesta rodada (resolvido depois, ver abaixo): a pendência ficava só na memória da tela (o F5 a perdia).
- L2: "Lance de novo" virou "Feche esta janela e lance de novo." (turno passado, `caixa.ts`).
- L3: a sangria que troca de envelope com a mesma chave agora recebe a mesma frase do 409 de conteúdo diferente ("O
  lançamento anterior já tinha entrado, com outro valor, motivo ou envelope..."), em vez de "Chave já usada." (que fica
  para outra pessoa ou outro tipo).
- L4: o teste da sangria confere `numero-sangrias` depois de "Fechar e conferir".
- Testes: tela do cenário do revisor (cancelar e descartar, reabrir, lançar R$ 60,00: um movimento só, de R$ 50,00, com o
  aviso) e da troca de envelope (um movimento só). Sabotagem: reabrir com chave nova deixou o teste vermelho (entraram R$
  50,00 + R$ 60,00). Domínio do caixa: 165 testes verdes.

**Conferência do PR 732 (reprovado em 9daefaff, dois caminhos de lançamento em dobro):**
- B1: fechar a janela durante "Lançando..." (o servidor gravou, a resposta presa) e reabrir abria vazio, com chave nova: R$
  50,00 + R$ 60,00. Agora a pendência (chave e conteúdo) é guardada ANTES de enviar; fechar durante o envio a mantém e relê
  o caixa; ao reabrir vale o aviso, com a mesma chave.
- B2: só havia lugar para uma pendência; a sangria sem resposta apagava a do suprimento. Agora é uma por tipo.
- Resposta atrasada (de uma janela já fechada): só age se a chave é a da pendência atual daquele tipo; um 2xx (ou 409) limpa
  a pendência e relê a lista, sem fechar nem mexer na janela nova aberta.
- A pendência some com 2xx ou 409; outra recusa (senha errada, dado inválido) só a apaga se a chave nunca ficou sem
  resposta (nada pode ter entrado com ela).
- Testes de tela novos: B1, B2 e a resposta atrasada com a janela nova aberta, cada um com sabotagem.

**Última rodada do assunto (reprovado em 43fa34c2):**
- B3: sair pelo menu (ex.: "Receber") e voltar apagava a pendência (a tela desmonta; a limpeza do turno rodava ao montar,
  com o turno ainda vazio). Agora as pendências (uma por tipo) ficam no `sessionStorage` da aba, com o turno e a chave, e
  só o conteúdo do lançamento (valor, motivo, envelope), nunca a senha. A limpeza compara o turno guardado com o que o
  servidor disse (o "vazio" de quando a tela monta não apaga nada); pendência de turno que já fechou é descartada. Isso
  também resolve o F5.
- B4: uma recusa atrasada (403) apagava a pendência de um envio mais novo com a mesma chave. A pendência conta os envios
  da chave; uma recusa que não é 409 só a apaga com um envio só (contado na hora da resposta).
- **Limite conhecido (atualizado):** outra aba ou outro aparelho não veem a pendência (o F5 deixou de ser limite).
- Testes de tela: B3 (com R$ 60,00 e com os mesmos R$ 50,00, indo a "Receber" e voltando), F5 com pendência e B4 (403
  atrasado), todos exigindo 1 movimento no banco, com sabotagem.

**Mais dois casos raros (reprovado em e7c44a63):**
- B5: a tela antiga (desmontada, esperando uma resposta atrasada) gravava no `sessionStorage` uma cópia velha por cima
  (apagava a sangria pendente; ou contava 1 envio quando já eram 2). Agora cada leitura e gravação vai ao `sessionStorage`
  na hora e muda só o tipo em questão; a memória é só reserva quando o navegador não deixa guardar.
- B6: trocar de operador na mesma aba apagava a pendência do primeiro. Agora é uma chave por turno
  (`erp-caixa-pendencias:<turno>`), com o operador dele; cada operador lê só a do próprio turno; a do turno que fechou é
  descartada quando o operador dele volta e o turno aparece fechado (um caixa aberto por operador).
- 401 (sessão vencida) não apaga a pendência.
- Testes de tela: B5 caso 1 (resposta do suprimento chega depois da sangria pendente: 1 sangria), B5 caso 2 (B4 com troca
  de tela: 1 suprimento) e B6 (A, B na mesma aba, A volta: 1 suprimento), cada um com sabotagem. O B6 usa um terminal
  fictício a mais (desativado no fim) e devolve as telas visitadas do programador ao que eram.

**Pendente:** o teste `caixa.spec.ts:541` ("o caixa parado bloqueia...") falha às vezes (falhou aqui sob carga, sem relação
com esta mudança): corrigido no PR 738 (já na main, juntada aqui). Sem migração.
