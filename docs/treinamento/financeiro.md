# Roteiro do financeiro

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `financeiro`. **Senha:** `treino1234`.

**Aparelho:** Computador.

O financeiro acompanha o dinheiro da empresa: contas, faturamento, fechamentos do caixa e o cofre. Ele vê os fechamentos, mas quem confere é o gerente. Entra sempre com o segundo fator.

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Entrar com o segundo fator (o código do celular)

**Antes:** o aplicativo autenticador no seu celular.

1. Na tela de entrada, use o usuário **financeiro** e a senha do treino.
2. Confira que aparece **Código do aplicativo autenticador**.
3. Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.
4. Toque em **Confirmar**.

**Como saber que deu certo:** Você chega ao início do sistema, com o Financeiro no menu.

**Erros comuns**

- **Código inválido.** O código muda a cada 30 segundos: espere o próximo e digite de novo.

## 2. Ver o faturamento do mês

1. Abra **Faturamento** no menu.
2. Toque em **Este mês**.
3. Confira que aparece **Recebido nos caixas**.

**Como saber que deu certo:** Aparecem **Faturamento**, **Recebido nos caixas** e as contas pagas do período.

**Erros comuns**

- **Falta um fechamento.** Só entra o fechamento conferido pelo gerente. O aviso no alto diz qual espera a conferência.

## 3. Ver um fechamento do caixa

1. Abra **Fechamentos do caixa** no menu.
2. Toque em **Todos**.
3. Toque num fechamento (no treino: **Caixa do treino**).
4. Confira que aparece **Esperado**.

**Como saber que deu certo:** A janela mostra o relatório: o esperado, o contado e a diferença (antes da recontagem dos envelopes no Cofre, o aviso de que eles aparecem depois).

**Erros comuns**

- **Não aparece o botão para conferir.** Normal: quem confere é o gerente. O financeiro só vê.

## 4. Ver os envelopes do cofre

1. Abra **Cofre** no menu.
2. Toque em **Todos**.
3. Veja a lista de **Envelope**s do cofre e a situação de cada um.

**Como saber que deu certo:** Os envelopes aparecem com a situação (para recontar ou conferido).

**Erros comuns**

- **O valor do envelope não aparece.** Normal antes da recontagem: ela é às cegas.

## 5. Ver as contas dos funcionários

1. Abra **Contas** no menu.
2. Confira que aparece **A receber dos funcionários**.

**Como saber que deu certo:** A tela mostra quanto cada funcionário deve na conta da loja (vazia no começo do treino).

**Erros comuns**

- **Está vazia.** Só aparece depois que o caixa lança uma compra na conta do funcionário.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
