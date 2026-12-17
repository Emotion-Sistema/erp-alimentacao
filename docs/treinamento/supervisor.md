# Roteiro do supervisor

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `supervisor`. **Senha:** `treino1234`.

**Aparelho:** Celular da loja.

O supervisor cuida do salão: autoriza o caixa, acompanha as alterações de pedido e o estoque de bebidas, cafeteria e potes de sorvete. A cozinha ele só vê. No tablet da cafeteria ele pode trabalhar (Iniciar e Pronto), entrando com o próprio código de 4 números, que ele define em Minha conta (decisão 0064).

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Aprovar pelo celular um pedido do caixa

**Antes:** o caixa pediu autorização (roteiro do caixa, tarefa 6). Façam juntos.

1. Abra **Autorizações** no menu.
2. Confira que aparece **Esperando você**.
3. Leia o pedido (o que é e o valor) e toque em **Aprovar**.

**Como saber que deu certo:** O pedido sai de Esperando (aparece **Nenhum pedido esperando**) e vai para Respondidos; o caixa segue sozinho.

**Erros comuns**

- **O valor está diferente do que o caixa falou.** Toque em Recusar e fale com o caixa.
- **O pedido venceu.** Cada aprovação vale 10 minutos: o caixa pede de novo.

## 2. Ver o aviso de um pedido alterado pelo atendente

**Antes:** um atendente alterou um pedido (roteiro do atendente, tarefa 2).

1. Abra **Alertas** no menu.
2. Confira o aviso da alteração: o item (**Café expresso**), quem alterou e o motivo.

**Como saber que deu certo:** O aviso mostra o que mudou e quem mudou. O gerente vê tudo em Alterações de pedidos.

**Erros comuns**

- **Não aparece nada.** Os avisos chegam a quem está no turno. Confira se o atendente enviou e alterou o pedido.

## 3. Lançar a perda de uma bebida que caiu

1. Abra **Estoque do salão** no menu.
2. Toque no item (no treino: **Refrigerante lata**).
3. Toque em **Perda**.
4. Em **Onde está**, escolha **Em uso**.
5. Em **Quantidade**, escreva **1**.
6. Em **Motivo**, escolha **Caiu ou quebrou**.
7. Toque em **Gravar**.

**Como saber que deu certo:** A perda aparece no **Histórico** da bebida, com o seu nome e a hora.

**Erros comuns**

- **Não acho o item.** O supervisor vê só bebidas do salão, cafeteria e potes de sorvete. Alimento da cozinha é com a cozinheira.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
