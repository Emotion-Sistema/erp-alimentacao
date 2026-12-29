# 29/12/2026: caixa, sangria e suprimento sem lançar em dobro

**Pedido:** achado na revisão do PR 711. Na janela de sangria e suprimento (`InicioDoTurno.tsx`), a chave do envio
trocava também na recusa (4xx). Depois do 409 "O lançamento anterior já tinha entrado...", um novo toque com o valor
corrigido gravava outro movimento. No suprimento entrava em dobro; na sangria o envelope repetido segurava.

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

**Pendente:** nada. Sem migração.
