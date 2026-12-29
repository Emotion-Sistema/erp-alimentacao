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
- **Limite conhecido:** a pendência fica só na memória da tela. Recarregar a página (F5) a perde; depois do F5, um
  lançamento com o valor corrigido vai com chave nova e pode entrar em dobro. A lista do caixa relida mostra o que entrou.
- L2: "Lance de novo" virou "Feche esta janela e lance de novo." (turno passado, `caixa.ts`).
- L3: a sangria que troca de envelope com a mesma chave agora recebe a mesma frase do 409 de conteúdo diferente ("O
  lançamento anterior já tinha entrado, com outro valor, motivo ou envelope..."), em vez de "Chave já usada." (que fica
  para outra pessoa ou outro tipo).
- L4: o teste da sangria confere `numero-sangrias` depois de "Fechar e conferir".
- Testes: tela do cenário do revisor (cancelar e descartar, reabrir, lançar R$ 60,00: um movimento só, de R$ 50,00, com o
  aviso) e da troca de envelope (um movimento só). Sabotagem: reabrir com chave nova deixou o teste vermelho (entraram R$
  50,00 + R$ 60,00). Domínio do caixa: 165 testes verdes.

**Pendente:** o teste `caixa.spec.ts:541` ("o caixa parado bloqueia...") falha às vezes (falhou aqui sob carga, sem relação
com esta mudança): vai num PR separado (`fix/teste-caixa-parado-relogio`). Sem migração.
