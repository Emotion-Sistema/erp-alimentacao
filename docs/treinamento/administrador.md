# Roteiro do administrador

> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.

**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.

**Entre com:** `administrador`. **Senha:** `treino1234`.

**Aparelho:** Computador.

O administrador cuida do sistema: pessoas e cargos, configurações e a auditoria. Entra sempre com o segundo fator.

Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.

## 1. Entrar com o segundo fator (o código do celular)

**Antes:** o aplicativo autenticador no seu celular.

1. Na tela de entrada, use o usuário **administrador** e a senha do treino.
2. Confira que aparece **Código do aplicativo autenticador**.
3. Na primeira vez aparece um QR Code: leia com o aplicativo autenticador do celular. Depois, digite os 6 números que o aplicativo mostra em **Código do aplicativo autenticador**.
4. Toque em **Confirmar**.

**Como saber que deu certo:** Você chega à tela **Hoje**.

**Erros comuns**

- **Código inválido.** O código muda a cada 30 segundos: espere o próximo e digite de novo.

## 2. Cadastrar um funcionário do caixa

1. Abra **Funcionários** no menu.
2. Toque em **Novo funcionário**.
3. Em **Nome**, escreva **Pessoa Exemplo Caixa** (no treino, nunca o nome de alguém de verdade).
4. Em **CPF**, escreva o CPF de exemplo **900.063.015-09** (no treino, nunca escreva o CPF de alguém de verdade).
5. Em **Usuário (para entrar)**, escreva **exemplo.caixa1**.
6. Em **Senha inicial**, escreva **senha-treino-1**.
7. Em **Cargo**, escolha **Caixa**.
8. Toque em **Criar funcionário**.

**Como saber que deu certo:** A pessoa aparece na lista de funcionários.

**Erros comuns**

- **O usuário já existe.** Use outro número (exemplo.caixa2...).
- **O CPF é recusado.** Confira os 11 números. Se a tela disser que o CPF já é de alguém (outra pessoa já fez este roteiro neste treino; cada pessoa tem um CPF só), use outro CPF de exemplo: 900.063.031-29, 900.063.032-00, 900.063.033-90, 900.063.034-71.

## 3. Mudar o limite da gaveta do caixa

1. Abra **Configurações** no menu.
2. Toque em **Caixa**.
3. Em **Limite da gaveta (R$)**, escreva **600,00**.
4. Embaixo aparece **Alterações não salvas**, com o que mudou.
5. Toque em **Salvar**.

**Como saber que deu certo:** Aparece **Salvo: Limite da gaveta.** A mudança fica registrada na auditoria, com o seu nome.

**Erros comuns**

- **Saí sem salvar.** A tela avisa "Alterações não salvas": volte e toque em Salvar.

## 4. Procurar na auditoria quem fez o quê

1. Abra **Auditoria** no menu.
2. Em **Buscar nos registros carregados**, escreva **usuarios.gerenciar** (cadastros de pessoas).
3. Confira que aparece **Administrador Treino**.

**Como saber que deu certo:** Aparece o registro do funcionário que você cadastrou, com o seu nome e a hora. Nada aqui pode ser apagado.

**Erros comuns**

- **Não acho o registro.** Use Ação e período para filtrar pelo dia.

---

Quem treinou (só o primeiro nome): ____________________  Data: ____/____

Quem acompanhou: ____________________
