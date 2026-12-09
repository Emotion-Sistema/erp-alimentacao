# Treinamento da equipe: guia do responsável

O treino é uma cópia do sistema só para praticar (E24, decisão 0050). Tem tudo igual ao sistema de verdade, mas com
**outro banco de dados e dados inventados**: nada do que se faz no treino chega à loja. Pedido de treino não vai para a
cozinha de verdade, não baixa o estoque de verdade, não cobra Pix (o Pix é de mentira) e não emite nota.

Como saber que está no treino: toda tela tem no alto a **faixa listrada amarela e preta "AMBIENTE DE TREINO"**, uma
moldura amarela em volta e o nome da aba do navegador começa com "TREINO".

## Como ligar o treino
- **No servidor de homologação** (o normal): quem cuida do servidor roda `erp treino ligar` (passo a passo em
  [servidor.md](servidor.md)). O treino fica em `https://treino.<endereço da homologação>`, atrás de uma **porta**: o
  navegador pede um usuário e uma senha antes de mostrar qualquer tela. Quem cuida do servidor vê os dois com
  `erp treino situacao` e repassa à equipe (não ficam no Git nem neste guia).
- **Numa máquina de desenvolvimento**: `pnpm treino`. Abra em `http://127.0.0.1:3300` (e não em `localhost`: o navegador
  guarda o login pelo nome da máquina, sem olhar o número depois dos dois-pontos, e o `localhost` é o do `pnpm dev`;
  com o mesmo nome, entrar num derrubaria o login do outro).

## Como entrar
Cada pessoa entra com o login do **cargo dela** (não com o login de verdade):

| Cargo | Login no treino | Roteiro |
|---|---|---|
| Caixa | `caixa` (e `caixa2`, `caixa3`) | [caixa.md](caixa.md) |
| Atendente | `atendente` (e `atendente2`, `atendente3`) | [atendente.md](atendente.md) |
| Cozinheira | `cozinheira` (e `cozinheira2`) | [cozinheira.md](cozinheira.md) |
| Auxiliar de cozinha | `auxiliar.cozinha` | [auxiliar-de-cozinha.md](auxiliar-de-cozinha.md) |
| Supervisor | `supervisor` | [supervisor.md](supervisor.md) |
| Gerente | `gerente` | [gerente.md](gerente.md) |
| Sócio gerente | `gerente.geral` | [socio-gerente.md](socio-gerente.md) |
| Sócio investidor | `dono` | [socio-investidor.md](socio-investidor.md) |
| Financeiro | `financeiro` | [financeiro.md](financeiro.md) |
| Administrador | `administrador` | [administrador.md](administrador.md) |

Senha de todos: `treino1234` (é de mentira e fica atrás da porta do treino). Código do tablet da cozinha: `2580`. Os sócios e o administrador também usam o código do
aplicativo autenticador do celular (na primeira vez o treino mostra um QR Code).

Ordem que funciona bem: primeiro o **gerente** (ele cadastra o tablet da cozinha), depois **atendente e cozinha juntos**
(o atendente lança, a cozinha prepara, o atendente entrega), depois o **caixa** com o **supervisor** ao lado.

## Os roteiros
Cada roteiro é uma lista de tarefas curtas do dia a dia do cargo, com o passo a passo, "como saber que deu certo" e os
erros comuns. Dá para imprimir o arquivo do cargo (links acima) ou ver no próprio treino: toque em **Meu roteiro** na
faixa, e depois em **Imprimir o roteiro**.

Ao terminar cada tarefa, a pessoa marca **Fiz esta tarefa** na tela **Meu treino**. O sistema guarda o login, o cargo e a
hora. No treino não há nome de ninguém de verdade: anote no papel do roteiro quem treinou e quem acompanhou.

## Como acompanhar quem já fez
Entre no treino como `gerente` (ou um sócio, ou o administrador) e toque em **Meu roteiro** na faixa. Embaixo aparece
**Quem já fez o roteiro**: cada cargo com **Feito**, **Começou** ou **Ninguém ainda**, o login usado e quando completou.
O treino está pronto (E24) quando **todos os cargos estão "Feito"**.

## Como zerar (começar de novo)
Depois de uma turma, o treino fica bagunçado (mesas ocupadas, caixas fechados). Para voltar ao começo:
- no servidor: `erp treino zerar`;
- numa máquina de desenvolvimento: `pnpm treino:zerar`.

Zerar apaga só o banco do treino e cria tudo de novo. **Quem já fez o roteiro continua registrado.** O sistema de
verdade não é tocado: o treino recusa ligar ou zerar num banco que não seja o de treino, e nunca liga na produção.

## Se algo não bater
Os roteiros são conferidos automaticamente na tela do treino a cada mudança do sistema (`pnpm teste:treino`): se um botão
mudar de nome, o teste avisa antes de o papel ficar errado. Se mesmo assim alguém achar um passo que não bate, anote a
tarefa e o passo e avise.
