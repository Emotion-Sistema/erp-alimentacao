# 0067: o atualizador da homologação passa a vez ao da versão nova antes de implantar

- Data: 16/12/2026
- Status: proposta. PR 333 (branch `fix/atualizador-se-troca-antes`); revisor: aprovado com ajustes, ajustes feitos em
  16/12. Muda a decisão 0014 (só o modo de o atualizador se trocar); nada muda no aplicativo, no banco ou na produção.
- Assunto da sessão: causa da homologação presa de 10/12 a 16/12/2026

## Contexto
Fatos confirmados:
- O servidor roda `/opt/erp/bin/atualizar.sh` a cada minuto (systemd). Ele é instalado pelo `preparar-servidor.sh` e,
  até aqui, só se trocava pela cópia do commit novo **depois** de uma implantação dar certo (fim do arquivo).
- O PR 305 (E27 parte 1) passou a exigir no `compose.yml` `ERP_PIX_SIMULADOR_SEGREDO` e `ERP_PIX_SIMULADOR_CODIGO`
  (com `:?`); o PR 311, `ERP_SENHA_LOJA`. Quem as cria no `erp.env` é só o atualizador **novo**.
- O atualizador antigo (o de 93bf440, PR 302) não as criava, o `compose up` recusava o arquivo, a versão era recusada e o
  atualizador nunca era trocado: ovo e galinha. A homologação ficou em 93bf440 de 10/12 a 16/12.
- O atualizador antigo não executa nada do commit novo na máquina antes do `compose` (o `docker build` roda isolado).
  Por isso **nenhuma mudança só no commit novo** destrava um servidor que ainda roda o atualizador de 93bf440: foi
  preciso o conserto à mão de 16/12 (instalar o atualizador da main e `erp atualizar --de-novo`).
- A CI não pegou porque o "Ensaio da homologação" escrevia o `erp.env` completo à mão: nunca subia uma versão a partir
  do atualizador da versão anterior.

## Decisão
1. **Antes de implantar, o atualizador em uso passa a vez ao atualizador da versão nova.** Depois do `git fetch`, das
   conferências "está na main" e "vem depois da versão no ar", da lista de recusadas e da contagem de tentativas: se o
   `infra/homologacao/atualizar.sh` do commit novo (`git show`) for diferente do que está rodando, confere com `bash -n`,
   grava uma cópia em `/opt/erp/estado/atualizar-da-versao-nova.sh` (troca atômica com `mv`) e roda essa cópia como
   **processo filho** (sem `exec`), com `ERP_ATUALIZADOR_TROCADO=<commit>`, e espera. Daí em diante (senhas, montagem,
   migração, troca de versão, volta) é o atualizador novo que faz.
   - **Uma vez só:** o novo vê `ERP_ATUALIZADOR_TROCADO` e não passa a vez de novo; e ele se compara consigo mesmo
     (igual). Se a branch `homologacao` andou no meio da troca, o novo para e o próximo minuto recomeça.
   - **Trava (`flock`, descritor 9):** o filho herda o descritor já travado e não o reabre; quem passou a vez continua
     segurando a trava até o filho terminar. Uma segunda execução no meio diz "outra atualização em andamento". Com
     `ERP_ATUALIZADOR_TROCADO`, o descritor 9 tem de ser o próprio arquivo `/opt/erp/estado/trava` (confere pelo
     `stat`); se for outro, recusa. Sem o descritor 9 aberto, a variável não vale (execução comum).
   - **Tentativas:** contadas uma vez, por quem passa a vez; o novo não conta de novo. Três falhas: recusada, como antes.
     A mensagem "versão nova ..." diz "tentativa N de 3".
   - **Se o novo quebrar no meio** (sai com erro e `/opt/erp/estado/atual` continua a versão anterior): quem passou a
     vez volta o código para a versão anterior e sobe de novo os aplicativos dela (`compose up`, como o `voltar()`),
     sem contar outra tentativa, e sai com o erro do novo. Isso cobre um erro de lógica depois de subir os aplicativos
     novos (que, com `exec`, deixava a versão nova no ar sem a conferência de saúde). Se o novo já trocou a versão no
     ar e depois saiu com erro, não volta.
   - **Recusadas:** a troca vem depois da conferência da lista: o atualizador de uma versão recusada nunca roda.
   - **`erp atualizar --de-novo`** continua apagando recusadas e tentativas; nada muda nele.
2. **O instalado em `/opt/erp/bin` só muda quando a versão sobe**, no fim do arquivo, como já era (o anterior fica em
   `atualizar.sh.anterior`). Isto é diferente do "instalar antes" e foi escolhido por ser mais seguro: se o atualizador
   novo tiver um defeito, o instalado (que funciona) segue no comando a cada minuto e passa a vez ao atualizador da
   versão seguinte (a correção) quando ela chegar. Com erro de sintaxe (`bash -n`), o novo nem roda e fica o
   anterior, que implanta sozinho; com erro de lógica, quem passou a vez volta a versão anterior (item 1). Se o novo
   fosse instalado antes, um defeito nele travaria o servidor até um conserto à mão. Regra que fica: **o instalado é
   sempre o da versão no ar**. As contagens `tentativas-<commit>` são apagadas quando uma versão sobe.
3. **O comando `erp` continua sendo trocado só no fim**, com a versão já no ar: ele usa o compose da versão no ar, e
   um `erp` novo com a versão velha poderia não combinar. Nada nele precisa estar à frente da versão.
4. **Três conferências na CI** (job "Ensaio da homologação (Docker)"):
   - `infra/homologacao/conferir-variaveis.sh` (segundos, sem Docker): roda de verdade o trecho de senhas do
     `atualizar.sh` num `erp.env` antigo (só as 6 variáveis de sempre) e o do `treino.sh` num `treino.env` antigo, e
     exige que toda variável `:?` dos dois `compose.yml` exista no fim; no `preparar-servidor.sh`, pelo texto. Pega
     "esqueci de criar a variável nova" no atualizador, no preparo ou no treino. Na parte do atualizador, um `docker`
     de mentira que recusa tudo.
   - `infra/homologacao/conferir-atualizador.sh` (segundos, sem Docker): a segurança da passagem de vez. Cada commit
     traz um `atualizar.sh` que grava uma marca; a marca não pode existir com a `homologacao` fora da `main`, com um
     commit já recusado ou com um commit anterior ao que está no ar (e existe no caso bom, para a conferência valer).
     Também: descritor 9 fora da trava é recusado; um novo que quebra no meio é voltado, com uma tentativa por vez e
     recusa na 3ª; um novo que já trocou a versão no ar não é voltado.
   - `infra/homologacao/ensaio-atualizador.sh` (com Docker, 2 a 4 minutos, usa a imagem do ensaio anterior): instala o
     atualizador da versão anterior (`HEAD^1`) num servidor de mentira e faz ele subir esta versão; depois, uma versão
     seguinte de mentira que exige variável nova (só o atualizador dela cria) tem de subir pelo atualizador desta,
     passando a vez antes, e o novo fica parado no meio para o ensaio conferir o contrato (a tentativa vale 1 e uma
     segunda execução é recusada pela trava); uma de mentira com `atualizar.sh` quebrado sobe pelo atual, sem instalar
     o quebrado; e uma de mentira cujo `atualizar.sh` sai com erro logo depois de subir os aplicativos volta para a
     anterior (código, aplicativos e saúde). É a conferência que teria pego o incidente.
   - O `ensaio-local.sh` aceita `ERP_ENSAIO_PROJETO` e `ERP_VERSAO_ENSAIO` (padrões de sempre), para duas obras na
     mesma máquina.
5. **Treino:** conferido, não tem o mesmo problema. O `erp treino` chama o `treino.sh` do código da versão no ar, que
   cria as senhas que faltam (também num `treino.env` antigo) antes de usar o `treino/compose.yml` da mesma versão. A
   conferência rápida passa a vigiar isso.

## Alternativas descartadas
- **Instalar o atualizador novo antes e reexecutar o instalado:** mais simples, mas um atualizador novo com defeito
  ficaria instalado mesmo com a versão recusada e não passaria a vez ao da correção (item 2).
- **Tirar o `:?` das variáveis novas no compose:** esconderia o erro (o aplicativo subiria sem a senha).
- **Só a conferência estática:** não teria pego o incidente, porque o atualizador do PR 305 criava as variáveis; o
  defeito estava na ordem da troca, que só um ensaio de verdade a partir do atualizador anterior mostra.
- **Montar uma imagem por versão no ensaio do atualizador:** dobraria o tempo do job; o assunto é atualizador, compose e
  segredos, e a imagem é a mesma do ensaio anterior.

## Consequências
- A partir da primeira versão com esta mudança no ar, uma variável nova criada pelo atualizador novo não trava mais a
  homologação. A passagem para esta versão é feita pelo atualizador da main de 16/12 (instalado à mão), que sobe esta
  versão normalmente (ela não exige variável nova) e no fim instala o atualizador com a troca.
- Contrato que versões futuras precisam manter: respeitar `ERP_ATUALIZADOR_TROCADO` (não reabrir a trava, não contar a
  tentativa de novo, não passar a vez de novo) e, ao passar a vez, esperar o novo e voltar a anterior se ele quebrar
  no meio. O ensaio do atualizador e a conferência do atualizador conferem a cada PR.
- Custo: mais 2 a 4 minutos no job da homologação (tempo limite de 25 para 35 minutos) e o histórico completo no
  checkout dele.
- Risco que fica: um atualizador novo com erro de lógica falha a versão dele (até 3 tentativas, cada uma voltada para
  a anterior; as migrações que ele aplicou ficam, como em toda volta); o instalado continua e a correção seguinte
  entra pela troca. Se o servidor for desligado no meio, o próximo minuto recomeça (a versão no ar só muda no fim).
  Recurso à mão, se preciso: `cp /opt/erp/bin/atualizar.sh.anterior /opt/erp/bin/atualizar.sh && erp atualizar --de-novo`.

## Critério de aceite e evidência
- `conferir-variaveis.sh` verde no commit; vermelho, apontando `ERP_SENHA_LOJA` e `ERP_PIX_SIMULADOR_*`, quando se
  põe o atualizador de 93bf440 com o compose da main.
- `ensaio-atualizador.sh` verde de `origin/main` para esta branch; vermelho de 93bf440 para a main (o incidente) e de
  uma versão da main para a seguinte que exige variável nova (sem a troca antes); vermelho no passo do erro de lógica
  com a troca por `exec` (5d7910f, 1ª versão deste PR); vermelho com os mutantes "o novo reabre a trava" e "passa a
  vez sem a variável e sem o descritor 9" (e as variantes em que eles ainda implantam).
- `conferir-atualizador.sh` verde; vermelho com o atualizador de 5d7910f (descritor 9 de outro arquivo aceito; sem
  volta depois do erro de lógica).
- Saídas registradas no relatório da sessão de 16/12/2026.
