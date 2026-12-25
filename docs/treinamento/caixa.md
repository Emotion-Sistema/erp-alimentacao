# Roteiro do caixa

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `caixa` (quem treina junto: `caixa2`, `caixa3`). **Senha:** `treino1234`.

**Aparelho:** Computador do caixa.

O caixa abre e fecha o próprio caixa, recebe as contas e é o único que marca Pago. Faça as tarefas na ordem: a primeira abre o caixa e a última fecha.

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Abrir o caixa com o fundo de troco

**Antes:** nenhum caixa aberto com o seu usuário.

1. Abra **Início do turno** no menu.
2. Em **Terminal**, toque em **Caixa 1** (se outra pessoa do treino já estiver nele, use o Caixa 2).
3. Marque **Conferir os horários do dia (loja, delivery e categorias)**.
4. Marque **Maquininha ligada, com bateria e papel**.
5. Marque **Troco contado e guardado na gaveta**.
6. Conte o dinheiro da gaveta, nota por nota. No treino, faça de conta que há 2 notas de R$ 50 e 5 notas de R$ 10.
7. Em **Quantidade: quantas de R$ 50**, escreva **2**.
8. Em **Quantidade: quantas de R$ 10**, escreva **5**.
9. Confira o total: **R$ 150,00**.
10. Toque em **Abrir o caixa**.

**Como saber que deu certo:** Aparece **Caixa aberto. Bom turno!** e os botões Suprimento, Sangria e Fechar o caixa.

**Erros comuns**

- **Aparece "Confira todos os itens da lista antes de abrir".** Marque as três caixinhas da lista do início do turno.
- **O sistema pede um motivo para o fundo.** O último fechamento deixou outro valor de troco. Escreva o que aconteceu (ex.: "troco diferente do deixado") e toque em Abrir o caixa de novo.
- **O terminal está ocupado.** Outra pessoa abriu nele. Escolha outro terminal.

## 2. Receber em dinheiro, com troco

**Antes:** o caixa aberto e uma mesa esperando pagamento (o treino já começa com algumas).

1. Abra **Receber** no menu.
2. Na aba **Esperando pagamento**, toque em **Receber** na linha de uma das mesas (no treino, qualquer uma).
3. Toque em **Dinheiro**.
4. Em **O cliente deu (R$)**, escreva **100,00**.
5. Confira o **Troco** que o sistema calculou e devolva ao cliente.
6. Toque em **Receber**.

**Como saber que deu certo:** Aparece **conta paga e pedido fechado** e a mesa sai da lista Esperando pagamento.

**Erros comuns**

- **Não aparece o botão Receber.** O seu caixa está fechado. Faça a tarefa 1 (abrir o caixa).
- **Recebi o valor errado.** Com a conta aberta, toque em Estornar no pagamento errado (pede a senha do supervisor) e receba de novo.

## 3. Pagamento misto: parte em dinheiro, parte no cartão

**Antes:** o caixa aberto e uma mesa esperando pagamento.

1. Abra **Receber** no menu.
2. Na aba **Esperando pagamento**, toque em **Receber** na linha de uma das mesas (no treino, qualquer uma).
3. Toque em **Dinheiro**.
4. Em **Valor a pagar nesta forma (R$)**, escreva **10,00**.
5. Em **O cliente deu (R$)**, escreva **10,00**.
6. Toque em **Receber**.
7. Confira que aparece **Dinheiro de R$ 10,00 recebido.**.
8. Toque em **Débito**.
9. Em **Bandeira**, escolha **Visa**.
10. Em **Número do comprovante**, escreva o número que sai no papel da maquininha (no treino: **123456**).
11. Toque em **Receber**.

**Como saber que deu certo:** Os dois pagamentos aparecem na conta e, no fim, **conta paga e pedido fechado**.

**Erros comuns**

- **O sistema pede a bandeira.** No cartão, escolha a bandeira que aparece na maquininha (Visa, Mastercard, Elo...).
- **Falta pagar continua com valor.** Cada forma paga só o valor escrito nela. Escolha a próxima forma e receba o que falta.

## 4. Receber por Pix (no treino, o Pix é de mentira)

**Antes:** o caixa aberto e uma mesa esperando pagamento.

1. Abra **Receber** no menu.
2. Na aba **Esperando pagamento**, toque em **Receber** na linha de uma das mesas (no treino, qualquer uma).
3. Toque em **Pix**.
4. Toque em **Gerar Pix**.
5. Confira que aparece **Pix de teste: este código não vale em banco nenhum.**.
6. Na loja, o cliente lê o QR Code e paga no aplicativo do banco; a confirmação chega sozinha.
7. No treino não há cliente pagando de verdade: toque em **Simular pagamento (teste)**, que faz o papel do banco.

**Como saber que deu certo:** O Pix aparece como recebido e a conta fica **conta paga e pedido fechado**. Nenhum dinheiro de verdade se mexeu.

**Erros comuns**

- **O Pix venceu (passou o tempo).** Toque em Gerar outro: o código vale 15 minutos.
- **O cliente diz que pagou e a tela não mudou.** Espere alguns segundos. Se não chegar, peça o comprovante e chame o gerente: nunca marque como pago sem a confirmação.

## 5. Sangria com a senha do supervisor ao lado

**Antes:** o caixa aberto e o supervisor perto de você.

1. Abra **Início do turno** no menu.
2. Toque em **Sangria**.
3. Em **Valor (R$)**, escreva **40,00**.
4. Em **Motivo**, escreva **Gaveta cheia**.
5. Em **Número do envelope**, escreva o número do envelope que vai para o cofre (no treino: **S1**).
6. Chame o supervisor: ele mesmo digita o usuário e a senha dele no seu computador.
7. Em **Usuário de quem autoriza**, escreva **supervisor**.
8. Em **Senha de quem autoriza**, escreva **treino1234**.
9. Toque em **Lançar sangria**.

**Como saber que deu certo:** Aparece **Sangria de R$ 40,00 lançada.** O valor some da tela do caixa (só o gerente confere).

**Erros comuns**

- **Aparece "Quem autoriza precisa ser outra pessoa".** Você não pode autorizar a sua própria sangria. Chame o supervisor ou o gerente.
- **O envelope já foi usado.** Cada envelope tem um número só. Use outro (S2, S3...).

## 6. Pedir autorização ao gerente pelo celular

**Antes:** o caixa aberto e o supervisor (ou o gerente) com o celular na mão, em outro lugar da loja.

1. Abra **Início do turno** no menu.
2. Toque em **Sangria**.
3. Em **Valor (R$)**, escreva **30,00**.
4. Em **Motivo**, escreva **Troco para o cofre**.
5. Em **Número do envelope**, escreva **S2**.
6. Toque em **Pedir ao gerente pelo celular**.
7. Confira que aparece **Esperando a resposta**.
8. Peça ao supervisor (ou ao gerente) para abrir **Autorizações** no celular e tocar em **Aprovar**. A tela do caixa segue sozinha.

**Como saber que deu certo:** Assim que a aprovação chega, a sangria entra sozinha: aparece **Sangria de R$ 30,00 lançada.**

**Erros comuns**

- **Ninguém respondeu.** A aprovação vale 10 minutos. Ligue para o supervisor ou use a senha de quem está ao lado.
- **Mudei o valor depois de pedir.** O pedido vale só para aquele valor. Peça de novo.

## 7. Montar a saída do motoboy

**Antes:** pedidos de entrega em Para sair (o treino já começa com dois: Joana Treino e Pedro Treino) e o motoboy com o aplicativo aberto no celular dele.

1. Peça ao motoboy para entrar no aplicativo dele com o cargo Motoboy (no treino, o login **motoboy**): só quem está no turno recebe saída.
2. Abra **Motoboys** no menu.
3. Na linha **Entrega: Joana**, toque em **Marcar**.
4. Na linha **Entrega: Pedro**, toque em **Marcar**.
5. Confira a **Ordem sugerida**: o bairro mais perto primeiro, com o tempo de cada parada desde a saída.
6. Em **Motoboy**, escolha **Motoboy próprio Treino**.
7. Toque em **Montar a saída**.

**Como saber que deu certo:** Aparece **Saída montada para Motoboy próprio Treino** e o celular dele toca (e avisa mesmo com a tela apagada, se ele ligou o aviso).

**Erros comuns**

- **O motoboy não aparece na lista.** Ele precisa entrar no aplicativo com o cargo Motoboy. Peça para ele sair e entrar de novo.
- **O pedido não tem o botão Marcar.** Ainda não chegou ao caixa: o atendente precisa trazer a sacola e tocar Levei ao caixa.

## 8. Liberar a entrega quando o cliente está sem o código

**Antes:** o motoboy na rua com a entrega da Joana (roteiro do motoboy) e o cliente sem o celular para mostrar o código.

1. Abra **Motoboys** no menu.
2. Toque na aba **Com motoboy**.
3. Na linha **Entrega: Joana**, toque em **Cliente sem o código**.
4. Na loja de verdade, ligue para o cliente ANTES: ele confirma que pode entregar sem o código. Você nunca vê o código.
5. Em **O que fazer**, escolha **Entregar sem o código (o cliente confirmou por telefone)**.
6. Em **O que o cliente disse**, escreva **Liguei para a cliente: ela está sem bateria**.
7. Toque em **Confirmar**.

**Como saber que deu certo:** Aparece que a entrega foi **liberada sem o código**: o motoboy já pode tocar Entregue.

**Erros comuns**

- **O botão Confirmar não liga.** Escreva o que o cliente disse (ao menos 3 letras).

## 9. Fechar o caixa às cegas

**Antes:** o caixa aberto.

1. Abra **Início do turno** no menu.
2. Toque em **Fechar o caixa**.
3. Conte TODO o dinheiro da gaveta. O sistema não mostra quanto deveria haver: quem confere é o gerente.
4. Em **Contei: quantas de R$ 50**, escreva **2**.
5. Em **Fica de troco: quantas de R$ 50**, escreva **2**.
6. Em **Número do envelope do cofre**, escreva o número do envelope (no treino: **F1**).
7. Confira e toque em **Fechar o caixa** (o botão da janela).

**Como saber que deu certo:** Aparece **Caixa fechado.** e a tela volta para abrir o caixa.

**Erros comuns**

- **Contei errado e já fechei.** Não dá para desfazer. Avise o gerente: ele vê a diferença ao conferir o fechamento.
- **O sistema pede o envelope.** O dinheiro que não fica de troco vai para o cofre num envelope numerado.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
