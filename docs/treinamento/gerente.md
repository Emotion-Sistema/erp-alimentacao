# Roteiro do gerente

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `gerente`. **Senha:** `treino1234`.

**Aparelho:** Computador (e o tablet da cozinha na tarefa 2).

O gerente (que não é sócio) cuida da loja: confere o caixa, as compras do estoque, a cozinha e a equipe. Não vê o dinheiro da empresa (financeiro).

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Ver o que precisa de você hoje

1. Abra **Hoje** no menu.
2. Confira que aparece **Precisa de você**.
3. Cada linha de Precisa de você tem um botão que leva direto à tela certa (Conferir, Repor, Recontar).

**Como saber que deu certo:** Aparecem as vendas do dia e a lista **Precisa de você**.

**Erros comuns**

- **Não aparece o mês.** Normal: o mês (faturamento) é só dos sócios.

## 2. Cadastrar o tablet da cozinha como estação

*No tablet da cozinha.*

**Antes:** você está com o tablet da cozinha na mão.

1. Entre com o seu usuário NO TABLET da cozinha.
2. Abra **Configurações** no menu.
3. Toque em **Cozinha e previsão**.
4. Em **Nome da estação (ex.: Cozinha 1)**, escreva **Cozinha do treino**.
5. Toque em **Cadastrar ESTE aparelho como estação**.

**Como saber que deu certo:** O tablet sai do seu usuário e passa a mostrar a tela da estação, com **Equipe da cozinha**.

**Erros comuns**

- **Cadastrei no aparelho errado.** Em Configurações, Cozinha e previsão, desligue a estação e cadastre no tablet certo.

## 3. Conferir um fechamento de caixa com diferença

**Antes:** um fechamento com diferença (o treino já começa com um: Caixa do treino, falta de R$ 20,00; nenhum aluno abre esse terminal).

1. Primeiro o envelope: enquanto ele espera no cofre, o fechamento não mostra o esperado, o contado nem a diferença (com eles daria para saber o valor do envelope).
2. Abra **Cofre** no menu.
3. Na aba **Para recontar**, toque no envelope do **Caixa do treino**.
4. Conte o envelope cédula por cédula (no treino: **1** de R$ 50, **1** de R$ 20 e **1** de R$ 10).
5. Em **Contei: quantas de R$ 20**, escreva **1**.
6. Em **Contei: quantas de R$ 10**, escreva **1**.
7. Toque em **Gravar a recontagem**.
8. Abra **Fechamentos do caixa** no menu.
9. Na aba **Para conferir**, toque no fechamento (no treino: **Caixa do treino**).
10. Veja o esperado, o contado e a diferença (no treino: **Falta R$ 20,00**).
11. Em **Justificativa**, escreva **Troco dado a mais (treino)**.
12. Toque em **Conferir o fechamento**.

**Como saber que deu certo:** Aparece **Fechamento conferido.** e ele entra sozinho no faturamento.

**Erros comuns**

- **Não aparece o botão Conferir.** Quem fechou o caixa nunca confere o próprio fechamento.
- **Aparece "Recontar o envelope antes".** A janela diz o motivo: um envelope deste caixa ainda no cofre (reconte no Cofre), um envelope do caixa anterior do mesmo terminal, ou o caixa seguinte do terminal ainda aberto ou com envelope no cofre (também depois de caixas que não mandaram nada ao cofre: o troco passa por eles até o caixa aberto. Num terminal que não usa o cofre, com um caixa aberto, os fechamentos de antes nele ficam assim até ele fechar; um sócio confere já). Quem autorizou a sangria ou já viu o valor dela pede a outro gerente. Um sócio pode ter conferido antes, quando só o caixa seguinte segura: a conferência dele aparece para você quando o caixa seguinte fechar e tiver os envelopes recontados.

## 4. Ver o que precisa comprar

1. Abra **Compras do estoque** no menu.
2. Toque em **Reposição**.
3. Na lista aparece o que está abaixo do mínimo (no treino: **Queijo mussarela**) e quanto pedir.
4. Marque os itens e gere o pedido de cada fornecedor. Quando a mercadoria chegar, use Dar entrada.

**Como saber que deu certo:** A lista mostra o item, o fornecedor e a sugestão **Pedir**.

**Erros comuns**

- **A lista está vazia.** Nada abaixo do mínimo: as linhas de cada item se ajustam no estoque, em Mudar linhas.

## 5. Cadastrar um funcionário

1. Abra **Funcionários** no menu.
2. Toque em **Novo funcionário**.
3. Em **Nome**, escreva **Pessoa Exemplo** (no treino, nunca o nome de alguém de verdade).
4. Em **CPF**, escreva o CPF de exemplo **900.063.008-80** (no treino, nunca escreva o CPF de alguém de verdade).
5. Em **Usuário (para entrar)**, escreva **exemplo.atendente1**.
6. Em **Senha inicial**, escreva **senha-treino-1**.
7. Em **Cargo**, escolha **Atendente**.
8. Toque em **Criar funcionário**.

**Como saber que deu certo:** A pessoa aparece na lista de funcionários com o cargo escolhido e a **matrícula** que o sistema deu (a mensagem diz o número).

**Erros comuns**

- **O usuário já existe.** Cada usuário é único: use outro número (exemplo.atendente2...).
- **A senha é recusada.** A senha precisa de pelo menos 10 letras ou números.
- **O CPF é recusado.** Confira os 11 números. Se a tela disser que o CPF já é de alguém (outra pessoa já fez este roteiro neste treino; cada pessoa tem um CPF só), use outro CPF de exemplo: 900.063.021-57, 900.063.022-38, 900.063.023-19, 900.063.024-08.
- **Aparece "Esta pessoa já trabalhou aqui".** O CPF é de alguém desligado. Se for a mesma pessoa, toque em **Trazer de volta**: ela volta com a mesma matrícula.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
