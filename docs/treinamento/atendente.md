# Roteiro do atendente

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `atendente` (quem treina junto: `atendente2`, `atendente3`). **Senha:** `treino1234`.

**Aparelho:** Celular da loja.

O atendente abre a mesa, lança e envia o pedido, busca o que fica pronto e marca Entregue. Faça junto com quem treina a cozinha: a tarefa 3 espera a cozinha marcar Pronto.

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Abrir uma mesa e enviar o pedido para a cozinha

1. Abra **Mesas** no menu.
2. Toque numa mesa **Livre**.
3. Toque em **Abrir pedido**.
4. Toque em **X-Salada**.
5. Em Ponto da carne, marque **Ao ponto**.
6. Toque em **Lançar**.
7. Toque em **Café expresso**.
8. Toque em **Enviar**.

**Como saber que deu certo:** Aparece **Enviado para a cozinha** e a previsão de quando fica pronto.

**Erros comuns**

- **O botão Lançar não acende.** Falta escolher algo obrigatório (ex.: o ponto da carne).
- **Produto não aparece no cardápio.** Ele acabou ou está fora do horário: o estoque decide sozinho. Ofereça outro.

## 2. Tirar um item que o cliente trocou

**Antes:** o pedido da tarefa 1 enviado.

1. Abra **Mesas** no menu.
2. Toque na mesa do seu pedido.
3. Toque em **Ver a comanda**.
4. No **Café expresso**, toque em **Alterar**.
5. Em **Motivo**, escolha **Cliente trocou**.
6. Em **A cozinha já começou?**, escolha **Ainda não começou: volta ao estoque**.
7. Toque em **Tirar 1x** (o botão mostra o valor).

**Como saber que deu certo:** O café aparece como **1 tirado**, com R$ 0,00 na conta; o supervisor recebe o aviso da alteração.

**Erros comuns**

- **O item já foi preparado.** Escolha "Já foi preparado ou começou: vira perda".
- **Quero cancelar o pedido inteiro.** Cancelar é do supervisor: chame ele.

## 3. Buscar o pedido pronto e marcar Entregue

**Antes:** a cozinha marcou Pronto no seu pedido.

1. Abra **Mesas** no menu.
2. Quando a cozinha terminar, aparece no alto da tela **Pronto para buscar**.
3. O aviso abre sozinho, em tela cheia, com o que buscar e onde. Se ele não abrir, toque na sua mesa na faixa **Pronto para buscar**.
4. Toque em **Peguei**.
5. Vá buscar onde a tela mandou (cozinha, cafeteria ou elevador) e leve à mesa. A mesa fica na faixa A entregar até você terminar.
6. Depois de deixar na mesa, toque em **Entregue** (se a janela fechou, toque na mesa em A entregar).

**Como saber que deu certo:** A mesa sai da faixa **A entregar**. Entregue não é Pago: quem marca Pago é só o caixa.

**Erros comuns**

- **Outra pessoa já pegou.** Tudo bem: quem tocou Peguei leva e marca Entregue.
- **O aviso não aparece para mim.** O aviso vai primeiro para quem enviou o pedido; depois de 1 minuto, vai para todos os atendentes.

## 4. Pedir a conta da mesa

**Antes:** o pedido da mesa entregue.

1. Abra **Mesas** no menu.
2. Toque na mesa do seu pedido.
3. Toque em **Ver a comanda**.
4. Toque em **Pedir a conta**.

**Como saber que deu certo:** Aparece **Conta pedida: o caixa já vê esta comanda em destaque.**

**Erros comuns**

- **Cliente quer dividir a conta.** Quem divide é o caixa, na hora de receber.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
