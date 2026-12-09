# Treino no servidor de homologação: passo a passo

Para quem cuida do servidor, **só quando o responsável autorizar** (E24, decisão 0050). Nada disto mexe na produção.
O treino roda ao lado da homologação, num projeto Docker próprio (`erp-treino`), com banco, rede e senhas próprios.

## O que já vem pronto no repositório
- `infra/homologacao/treino/compose.yml`: banco do treino (`banco-treino`, banco `erp_treino`), gestão, loja e worker do
  treino com `ERP_AMBIENTE=treino` (faixa em toda tela; Pix e nota só no simulador; param ao ligar se o banco não for o
  de treino).
- `infra/homologacao/treino/treino.caddy`: o modelo dos endereços `treino.<domínio>` e `loja-treino.<domínio>`, com a
  **porta** (basic_auth do Caddy): sem o usuário e a senha da porta, ninguém de fora vê nem a tela de entrada.
- `infra/homologacao/treino/treino.sh`: o comando `erp treino` (o `erp` do servidor chama este script).
- O `Caddyfile` da homologação passa a importar `/etc/caddy/extra/sites/*.caddy` (pasta vazia: nada muda).
- O `compose.yml` da homologação ganha a rede `erp_borda-treino`, só do Caddy com o treino: a gestão e a loja do treino
  entram nela, e não na rede da homologação (onde está o banco dela).
- `papeis.ts` (migrações e papéis do banco) passa a usar o nome do banco em que está (`erp` na homologação, como hoje).

Tudo isso chega ao servidor sozinho com a atualização da homologação, depois que o PR da E24 for juntado na `main`.

## Primeira vez
1. Confira que a homologação está na versão com a E24: `erp situacao` (a versão no ar precisa ser a do PR da E24 ou
   mais nova).
2. Ligue o treino: `erp treino ligar`. Na primeira vez ele:
   - cria as senhas do treino em `/opt/erp/segredos/treino.env` (só root lê; nenhuma é igual às da homologação), e a
     **porta**: usuário `equipe` e uma senha sorteada;
   - cria o banco do treino, aplica as migrações e os dados fictícios;
   - sobe gestão, loja e worker do treino;
   - grava `/opt/erp/caddy/sites/treino.caddy` (com a porta; só root lê) e reinicia o Caddy da homologação (o
     certificado HTTPS do endereço novo sai sozinho em alguns segundos);
   - mostra no fim o usuário e a senha da porta.
3. Abra `https://treino.<domínio>` (hoje: `https://treino.187-53-114-38.sslip.io`). O navegador pede a porta (o usuário e
   a senha do passo 2); depois, a faixa **AMBIENTE DE TREINO** precisa aparecer. Entre com `gerente` e a senha
   `treino1234`.
4. Repasse à equipe a porta (usuário e senha) por um canal interno. Ela não vai para o Git, para o chat nem para os
   roteiros impressos. Para ver de novo: `erp treino situacao`.
5. Confira: `erp treino situacao` mostra `banco-treino`, `gestao-treino`, `loja-treino` e `worker-treino` de pé.

## No dia a dia
| Para quê | Comando |
|---|---|
| Começar de novo (depois de cada turma) | `erp treino zerar` |
| Passar o treino para a versão nova da homologação, sem apagar | `erp treino atualizar` (o `ligar` também aplica as migrações novas) |
| Ver o que está de pé e a porta (usuário e senha) | `erp treino situacao` |
| Tirar o treino do ar (o banco fica guardado) | `erp treino desligar` |
| Voltar a ligar | `erp treino ligar` |

`erp treino zerar` guarda antes quem já fez o roteiro (em `/opt/erp/treino/progresso.json`) e devolve depois. Com o
treino desligado, ele sobe o banco do treino antes de guardar. Se não conseguir guardar, ele para **sem apagar nada** e
o arquivo guardado da vez anterior fica como estava.

## Se algo der errado
- **"Treino recusado"** nos registros (`docker compose -p erp-treino logs gestao-treino`): a gestão do treino não está
  ligada a um banco de treino com a marca. Rode `erp treino zerar`.
- **O endereço não abre**: confira se `/opt/erp/caddy/sites/treino.caddy` existe e rode `erp treino ligar` de novo.
- **"Falta a rede erp_borda-treino"**: a homologação ainda está numa versão sem o treino; `erp atualizar` e tente de novo.
- **O zerar diz "nada foi apagado"**: o banco do treino não respondeu ao guardar quem já fez. Veja os registros do banco
  (`docker compose -p erp-treino logs banco-treino`); só apague o volume à mão (`docker volume rm
  erp-treino_treino-banco`) se o responsável aceitar perder o registro de quem já fez.
- **A homologação ainda não tem versão no ar**: o treino usa a mesma imagem; espere a homologação atualizar.

## Ensaio sem servidor
Numa máquina com Docker: `bash infra/homologacao/treino/ensaio-treino.sh` (na sessão do Claude, com
`ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt`). Ele faz o `erp treino zerar` de verdade numa pasta temporária e confere a
faixa, o worker, a porta (401 sem a senha), a recusa de ligar num banco que não é de treino e que quem já fez sobrevive
ao zerar (também com o treino desligado e quando guardar falha).
