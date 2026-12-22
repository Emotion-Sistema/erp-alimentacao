# Roteiro do sócio gerente

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `gerente.geral`. **Senha:** `treino1234`.

**Aparelho:** Computador ou celular.

O sócio gerente vê tudo, inclusive o dinheiro da empresa. O treino mostra onde ficam os números do dia e do mês e como o sistema pede a sua confirmação.

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Entrar com o segundo fator (o código do celular)

**Antes:** o aplicativo autenticador no seu celular (o mesmo que você usa no sistema de verdade; no treino ele cria uma conta separada).

1. Na tela de entrada, use o usuário **gerente.geral** e a senha do treino.
2. Confira que aparece **Código do aplicativo autenticador**.
3. Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.
4. Toque em **Confirmar**.

**Como saber que deu certo:** Você chega à tela **Hoje**, com o seu cargo no alto da tela.

**Erros comuns**

- **Código inválido.** O código muda a cada 30 segundos: espere o próximo e digite de novo, sem demorar.
- **Perdi o celular com o autenticador.** No treino, peça a quem cuida do treino para zerar. No sistema de verdade, o administrador refaz o seu segundo fator.

## 2. Ver as vendas do mês na tela Hoje

1. Abra **Hoje** no menu.
2. Toque em **Mês**.
3. Confira que aparece **Vendas do mês**.
4. Toque num número (ex.: Pedidos) para ver de onde ele vem.

**Como saber que deu certo:** Os números mostram **Vendas do mês**, comparando com o mês passado.

**Erros comuns**

- **Não aparece o botão Mês.** Confira o cargo ativo no alto da tela: só os sócios veem o mês. Troque o cargo na sua conta.

## 3. Ver o faturamento (vem sozinho dos fechamentos do caixa)

1. Abra **Faturamento** no menu.
2. Toque em **Este mês**.
3. Confira que aparece **Recebido nos caixas**.
4. Nada é digitado aqui: cada fechamento de caixa conferido pelo gerente entra sozinho. Fechamento ainda não conferido aparece no aviso do alto.

**Como saber que deu certo:** Aparecem **Faturamento** e **Recebido nos caixas** do período.

**Erros comuns**

- **O faturamento está zerado.** Normal no começo do treino: ele só soma depois que o gerente confere o fechamento do caixa.
- **Alerta de diferença no fechamento antes da recontagem.** Os sócios recebem na hora o alerta de um caixa que fechou com diferença acima da tolerância, com o valor (a gerência recebe depois que os envelopes forem recontados). Se o fechamento só espera o caixa seguinte do mesmo terminal fechar, você pode conferir já em **Fechamentos do caixa**; ele entra no faturamento quando o caixa seguinte fechar e tiver os envelopes recontados. Se o caixa seguinte ficar aberto mais de 12 horas, chega o aviso "Fechamento do caixa ... esperando o caixa seguinte fechar".

## 4. Ver o relatório de vendas e os mais vendidos

1. Abra **Relatório de vendas** no menu.
2. Toque em **Hoje**.
3. Confira que aparece **Mais vendidos**.
4. **Imprimir** e **Baixar planilha** levam o mesmo relatório para fora do sistema.

**Como saber que deu certo:** Aparecem as vendas, os pedidos, o tíquete médio e a lista **Mais vendidos**.

**Erros comuns**

- **A lista está vazia.** Escolha outro período (Hoje, 7 dias, Mês): no treino só há vendas de hoje.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
