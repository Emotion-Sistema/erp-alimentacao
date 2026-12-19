# 0061: código de uso único para ligar o desconto de funcionário na loja online

- Data: 15/12/2026
- Status: proposta. Está na branch `feat/loja-codigo-uso-unico` (migração **0079**; sem PR ainda, por instrução). Cumpre a
  condição da 0059 antes do "Publique tudo". As hipóteses H1 a H9 aguardam o "ok" do responsável. A H15 da 0059 foi
  revista pelo responsável em 15/12/2026 (item 7), resposta recebida pelo coordenador da sessão. PR 316: o revisor
  bloqueou a primeira versão (884488f); veja "Revisão (15/12/2026)". **Decisão 0062 (15/12/2026):** quem tem o desconto
  passou a ser decidido pela chave "Desconto de funcionário" do cadastro (item 7 e H9 abaixo, atualizados).
  **Nota de 17/12/2026 (decisão 0062, H7 respondida pelo responsável: "tirar"):** a ação passa a ser de **todos os
  cargos, menos o contador externo** (item 2 e H1). O contador é terceirizado e nunca tem o desconto (migração 0084).
- Assunto da sessão: E27, loja online: trocar a senha pelo código de uso único (RC-08; RC-12; RC-13 §3a; RC-17;
  continua as decisões 0053 e 0059)

## Contexto
Fatos:
- Desde a 0053, o funcionário liga o desconto de funcionário na conta dele da loja online digitando o **usuário e a senha
  do sistema** na loja. Por isso a loja precisava conferir a senha: a função `loja_funcionario_para_ligar` (0059)
  entregava ao papel da loja (`erp_loja`) o resumo Argon2id da senha de um login por vez, só dos cargos da H15.
- Os logins da casa são previsíveis (o padrão é o cargo, como `atendente`). Uma loja invadida conseguia pedir esses
  resumos, login por login, e tentar quebrá-los fora do sistema. A 0059 pôs como **condição antes do "Publique tudo"**:
  trocar a senha por um código de uso único gerado na gestão, para a loja não receber mais nenhum dado de senha.
- O PostgreSQL calcula SHA-256 sozinho (`sha256`), mas não Argon2id nem HMAC sem extensão.
- O desligar já existe na loja ("Desligar", na conta do cliente; o vínculo ganha o fim, nada se apaga). Na gestão não há
  desligar.
- Migração livre conferida: a **0079** (a 0078 e a decisão 0060 são de outra obra em paralelo).

Hipóteses (para o "ok"): H1 a H9, abaixo.

## Decisão
### 1. Quem gera e como
1. **O próprio funcionário gera**, logado na gestão, na tela nova **"Ligar minha conta da loja online"**
   (`/minha-conta/loja-online`). Ela abre pelo menu da conta (o círculo com a inicial, no alto da tela), por um bloco em
   Minha conta e pela busca (Ctrl+K).
2. **Ação própria na matriz**, `loja_online.ligar_minha_conta`, conferida em cada rota (`exigir`): **todos os cargos**
   (item 7). **Nota de 17/12/2026:** todos os cargos, **menos o contador** externo (decisão 0062, H7 respondida: "tirar"). Além do cargo ativo, a rota confere que a pessoa está ativa, tem algum cargo vigente, não é o autor técnico
   da loja e está numa sessão dela (não no tablet da cozinha). O corpo do pedido é vazio: ninguém gera o código de outra
   pessoa.
3. **O código:** 10 caracteres do alfabeto `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (sem 0, O, 1, I nem L; 31 caracteres,
   31¹⁰, cerca de 8 × 10¹⁴ combinações; revisão: eram 8), sorteado com o gerador seguro do sistema. A tela mostra dois
   grupos de 5, "ABCDE-FGHJK"; a loja aceita com ou sem hífen, com espaço e com minúsculas.
4. **Vale 10 minutos e serve uma vez só.** Gerar outro encerra o anterior ("substituído"). No máximo 20 códigos por hora
   por pessoa (H5).
5. **Guardado só o resumo:** a gestão guarda um sal sorteado de 16 bytes e o SHA-256 de sal + código
   (`loja_codigo_funcionario`). O código aparece uma vez, na resposta de quem gerou; não vai para banco, registro nem
   auditoria (o teste procura o código no banco inteiro). Ao recarregar a tela, ela diz até quando o código vale, mas não
   o mostra de novo (H2).

### 2. Como a loja usa, no banco
A loja recebe o código digitado pelo cliente logado e chama **duas funções estreitas** (SECURITY DEFINER,
`search_path = pg_catalog, public, pg_temp`), **cada uma na sua transação**:
Revisão: as duas só rodam em **READ COMMITTED** (em REPEATABLE READ, SERIALIZABLE ou com uma foto importada por
`SET TRANSACTION SNAPSHOT`, a contagem do limite veria o banco de antes da trava; a prova do revisor fez 300 tentativas sem
limite e ligou com o código certo). Fora disso, recusam.

1. `loja_codigo_tentar(conta, código)`: registra a tentativa (`loja_codigo_tentativa`), confere o limite (item 3) e já
   compara o código com os códigos do último dia, **sem dizer o resultado**. Devolve só o número da tentativa (ou nada,
   se bloqueada).
2. `loja_codigo_usar(tentativa, conta)`: só aceita tentativa **da mesma conta, ainda sem resultado e já gravada de vez
   por uma transação anterior**. Sob a trava do código: confere se ainda vale, se não foi usado nem trocado, e se o
   funcionário segue ativo e com cargo; grava o vínculo funcionário ↔ conta, marca o código como usado e a tentativa
   com o resultado, e registra na auditoria. **Devolve só sim ou não e o id do vínculo.**

**Por que em duas etapas:** com uma função só, uma loja comprometida poderia chamar a função dentro de uma transação, ler
a resposta e desfazer tudo (ROLLBACK): a tentativa sumiria e o limite não valeria nada. Assim, a resposta só sai para uma
tentativa já gravada de vez, e uma transação só pode registrar uma tentativa.

O mesmo código em duas lojas ao mesmo tempo: a trava do código garante que só uma liga.

Se a conta já tinha outro funcionário ligado, aquele vínculo acaba (como no desligar). Se o funcionário estava ligado a
outra conta, o vínculo de lá acaba (motivo "gestão", autor o próprio funcionário, que gerou o código): o funcionário fica
numa conta só (H3). Revisão: a ligação trava a conta e depois o funcionário, sempre nesta ordem; dois funcionários
ligando a mesma conta ao mesmo tempo deixam um vínculo ativo só. A loja recusa logo chamar a ligação de dentro de uma
transação (as duas etapas precisam de transações próprias).

### 3. Limite de tentativas no banco (H4)
- Na conta: **5 tentativas sem sucesso em 15 minutos** bloqueiam a conta.
- No total (todas as contas juntas): **50 em 15 minutos** bloqueiam todas. A conta já bloqueada conta **1** no total, e
  não 5 (revisão: uma conta só não gasta o total). Quando o total é atingido, a gerência e os sócios (sócio investidor,
  sócio gerente, administrador e gerente) recebem um alerta no sino ("Muitos códigos errados na loja online"), no
  máximo um a cada 15 minutos.
- A tentativa ainda sem resultado conta como erro. A bloqueada não conta, e fica registrada no máximo uma vez por conta
  a cada 15 minutos (revisão: antes, uma linha por tentativa, sem fim).
- A regra "uma tentativa por transação" procura só as linhas nascidas desde o início da transação, pelo índice da hora
  (revisão: antes percorria a tabela inteira).
- Vale **além** do limite da rota (que continua: por conta, 5 em 10 minutos e 10 por dia; por IP, 20 por dia; por
  minuto, por IP e por aparelho).

### 4. O que sai do papel `erp_loja`
- A função `loja_funcionario_para_ligar` **foi apagada** (migração 0079). Nenhuma função que a loja executa devolve
  senha ou resumo (o teste confere o resultado de todas).
- A loja **não grava mais o vínculo direto** (`cliente_funcionario` saiu da lista de inserir: só ler, para o desconto, e
  apagar, na exclusão a pedido).
- A loja **não lê** `loja_codigo_funcionario` nem `loja_codigo_tentativa`, e continua sem ler `usuario.senha_hash`.
- Entram na lista da loja só as três funções: `loja_codigo_tentar`, `loja_codigo_usar` e `loja_conta_apagar_vinculos`
  (a exclusão a pedido, item 6).
- Revisão: os valores das consultas da loja não vão para o registro do PostgreSQL (`ALTER ROLE erp_loja SET
  log_parameter_max_length = 0`, no `papeis.ts`).

### 5. Auditoria (RC-17)
Nada se apaga e nada volta atrás (gatilhos recusam DELETE, TRUNCATE e qualquer mudança fora dos passos abaixo):
- **gerar**: a linha do código (quem, quando, até quando) e a auditoria `loja_online.ligar_minha_conta` com o número do
  código;
- **trocar** ("Gerar outro"): o anterior fica "substituído", com a hora, e a auditoria;
- **usar** e **errar**: a tentativa (conta, hora, resultado: ligou, errado, vencido, usado, substituído, sem cargo ou
  bloqueado) e a auditoria `loja_online.codigo_usado` (o funcionário do código quando bateu, a tentativa e o resultado;
  nada da conta do cliente);
- **vencer**: o worker marca, a cada minuto, o código que venceu sem uso como "vencido", com a hora em que venceu, e a
  auditoria, as duas na mesma transação (revisão). A validade não depende disso: o banco nunca aceita código vencido.

### 6. Exclusão a pedido (LGPD, decisão 0053)
Revisão: os vínculos (funcionário e convênio, com as decisões e os fins) só se apagam pela função
`loja_conta_apagar_vinculos`, que confere que a conta foi apagada (o fim gravado e sem os dados pessoais). A loja e o
aplicativo não têm mais DELETE nessas tabelas, e o gatilho delas deixou de confiar só no parâmetro `erp.exclusao_lgpd`
(qualquer papel liga esse parâmetro): também confere que a conta do vínculo foi apagada. Antes, a loja ligava o parâmetro,
apagava o "fim" de um vínculo encerrado e o vínculo voltava a valer (o funcionário ficava em duas contas). A mesma função
tira o número da conta das tentativas do código; o resto fica, e o limite total continua contando (apagar a conta não zera
o limite). Conferido: o parâmetro só abria essas cinco tabelas (o contato do pedido online usa o mesmo gatilho, mas
nenhum papel além do dono tem DELETE nele).

### 7. H15 revista: todos os funcionários (decisão do responsável, 15/12/2026)
> **Atualizado pela decisão 0062 (15/12/2026): quem decide é a chave.** A lista por cargo saiu. Gerar o código, ligar e
> receber o desconto pela loja exigem a chave "Desconto de funcionário" em "sim" (escolhida pelos sócios e pelo
> administrador; o contador externo começa com "não"). Com "não", a tela não oferece o código, o código gerado antes dá
> "sem_desconto" e o vínculo já ligado fica, mas o desconto não vale (ligar a chave de novo devolve, sem código novo). O
> texto abaixo fica como registro do que valia antes.

**"H15 revista em 15/12/2026 pelo responsável: todos os funcionários."** O desconto de funcionário é benefício da empresa
para toda a equipe, inclusive sócios, administrador, gerente, financeiro e contador. Com o código, a loja não recebe
nenhum dado de senha, então o motivo da restrição deixou de existir.
- **Gerar o código e ligar:** todo cargo ativo. Ficam de fora só o autor técnico "Loja online (sistema)" e quem não tem
  cargo ativo (ou está desligado).
- **Receber o desconto pela loja:** também todos (a regra `cargosComDescontoPelaLoja` virou "tem algum cargo vigente"; a
  lista `CARGOS_COM_DESCONTO_PELA_LOJA` saiu).
- **No caixa, o que mudou: nada.** Conferido: o caixa **não usava a lista da H15**. Lá a pessoa se identifica com o
  usuário e a senha dela no aparelho do caixa, e só os três cargos com segundo fator (sócio investidor, sócio gerente e
  administrador) ficam fora, por um motivo de segurança do login: a senha sozinha não basta para eles (decisão 0041). O
  gerente, o financeiro e o contador já tinham o desconto no caixa. Igualar o caixa exigiria outro jeito de o sócio se
  identificar ali (por exemplo, este mesmo código, ou a aprovação pelo celular): fica como **pergunta ao responsável**
  (H9), sem mudança nesta obra.

### 8. Desligar
Mantido o que já existe: o cliente desliga na loja ("Desligar"); o vínculo ganha o fim (quem e quando). Ligar outra
conta com um código novo também desliga a de antes (item 2). A gestão não desliga (pendência, se o responsável quiser).

## Hipóteses para o "ok" do responsável

**Aprovadas pelo responsável em 16/12/2026** ("ok" na página de andamento, depois da explicação de onde o código é usado). A H9 foi respondida pela decisão 0062 (chave de desconto escolhida pela gerência).
- **H1.** Quem gera é o próprio funcionário, logado na gestão, na tela "Ligar minha conta da loja online" (pelo menu da
  conta, por Minha conta e pela busca), com ação própria na matriz para todos os cargos. **Nota de 17/12/2026 (decisão
  0062, H7):** passa a ser "todos os cargos, menos contador"; para ele o item some do menu, de Minha conta e da busca, e
  a rota responde 403.
- **H2.** O código tem 10 caracteres em dois grupos de 5 (revisão: eram 8) e aparece uma vez só; ao recarregar a tela,
  ela diz até quando vale e oferece "Gerar outro".
- **H3.** Ligar outra conta com um código novo tira o desconto da conta de antes (o funcionário fica numa conta só).
- **H4.** Limite no banco: 5 tentativas sem sucesso em 15 minutos por conta e 50 no total (a conta já bloqueada conta 1),
  com alerta à gerência e aos sócios. Efeito colateral aceito: um ataque grande pode impedir todos de ligar por até 15
  minutos (o desconto de quem já ligou continua valendo).
- **H5.** No máximo 20 códigos por hora por pessoa.
- **H6.** Resumo SHA-256 com sal de 16 bytes (e não um resumo lento), com o código de 10 caracteres. A conta (revisão):
  31¹⁰ ≈ 8,2 × 10¹⁴ combinações; quem lesse a tabela e testasse 10⁹ resumos por segundo (uma placa de vídeo comum)
  levaria cerca de 4,7 dias, em média, para achar um código que vive 10 minutos. Com 8 caracteres eram cerca de 7
  minutos. A tabela não é lida pela loja.
- **H7.** O worker marca os vencidos a cada minuto.
- **H8.** Na tela da loja, a mensagem de erro continua uma só para qualquer falha ("Não deu para ligar o desconto de
  funcionário com estes dados."), exceto o formato do código, que é explicado.
- **H9 (pergunta) — RESPONDIDA em 15/12/2026 pelo responsável: quem decide é a chave** (decisão 0062). Com a chave "sim",
  sócios e administrador têm o desconto no caixa; como a senha sozinha não basta para eles (0041, item 6), no caixa digitam
  a senha e o código do aplicativo autenticador. A conta de funcionário continua sem eles. Era: "No caixa, os sócios e o
  administrador continuam sem o desconto e sem a conta de funcionário até existir outro jeito de se identificarem lá."

## Alternativas descartadas
- **Uma função só, que confere e já responde:** uma loja comprometida desfaria a transação e apagaria a tentativa; o
  limite no banco não valeria (item 2).
- **Conferir que a função é o primeiro comando da transação** (relógio da transação igual ao do comando): dá para
  contornar com o modo "pipeline" do protocolo do PostgreSQL.
- **Guardar o código puro, ou só com um sal fixo no código-fonte:** o código ficaria legível para quem lesse a tabela.
- **Resumo lento (Argon2id ou scrypt) no banco:** o PostgreSQL não calcula; a loja teria de receber o sal e calcular,
  como hoje no convênio. Com 10 minutos de vida e a tabela fechada para a loja, não ganha segurança.
- **HMAC com chave guardada no banco:** pede a extensão pgcrypto ou uma chave a mais para cuidar, sem ganho real sobre o
  sal por código com a tabela fechada.
- **A loja mostrar um código e o funcionário confirmar na gestão** (o caminho do convênio, 0053): também tiraria a senha
  da loja, mas o pedido da obra foi o funcionário gerar na gestão e digitar na loja.
- **Manter a senha com limites mais duros:** a loja continuaria recebendo dado de senha.

## Consequências
- A loja online não recebe mais nenhum dado de senha da equipe; a condição da 0059 antes do "Publique tudo" está
  cumprida nesta branch.
- Todos os funcionários têm o desconto pela loja (H15 revista).
- Duas tabelas novas, só de inserção com passos fixos; o worker ganha uma volta de 1 minuto.
- **Riscos que ficam:**
  - uma loja comprometida ainda pode **tentar** códigos. Como cria contas de cliente à vontade e a conta bloqueada conta 1
    no total, ela faz até cerca de 5 tentativas por conta nova e no máximo 50 contas por 15 minutos (algo como 250
    tentativas por 15 minutos, 24 mil por dia). Com cerca de 8 × 10¹⁴ combinações e só os códigos vivos (10 minutos
    cada), a chance de acertar um é desprezível. Ela também pode ligar uma conta de cliente qualquer a um funcionário
    **se tiver o código certo**, como qualquer pessoa com o código;
  - **a loja comprometida ainda consegue segurar a trava global** (revisão): enchendo o limite total, ninguém liga o
    desconto por até 15 minutos de cada vez, enquanto ela continuar. O alerta no sino avisa a gerência e os sócios; o
    desconto de quem já ligou continua valendo;
  - quem vê a tela do funcionário no momento (ou recebe o código dele) pode usar o código primeiro: por isso ele vale 10
    minutos, serve uma vez, e a tela avisa "Não mande o código para ninguém". O funcionário vê na gestão "Ligada desde"
    e, se não reconhecer, gera outro e liga a própria conta (a outra perde o desconto);
  - o papel da gestão (`erp_app`) lê o sal e o resumo dos códigos, como já lê o resumo da senha para o login;
  - o banco de testes é dividido entre os arquivos: os testes que dependem da janela de 15 minutos a zeram antes de cada
    teste (`zerarJanelaDoCodigoDaLoja`, só no banco de teste, pelo superusuário).
- Pendências: o desligar pela gestão (se o responsável quiser). A pergunta do caixa (H9) foi respondida (decisão 0062).

## Achado no CI (PR 316, commit 884488f)
O CI falhou em `cliente-conta-papeis.teste.ts`: a exclusão da conta a pedido, rodando como `erp_app`, não podia executar
`loja_conta_apagar_vinculos` (na época, `loja_codigo_esquecer_conta`). **Causa:** a 0079 dá o EXECUTE ao `erp_app` e ao `erp_worker` só se os papéis já existem
ao migrar (como todas as migrações), e na implantação o `papeis.ts` dá EXECUTE em todas as funções depois de migrar. Os
testes que dizem aplicar "as mesmas permissões da implantação" usavam só `PERMISSOES_DAS_TABELAS`, sem as funções. Num
PostgreSQL novo (o CI), os papéis nascem depois das migrações; o teste só passava quando o `loja-convenio.teste.ts`
rodava antes (ele dava o EXECUTE por conta própria). Na sessão da obra passava sempre, porque os papéis já existiam
quando as migrações rodaram. **Correção:** o EXECUTE em todas as funções para o aplicativo e o worker entrou em
`PERMISSOES_DAS_TABELAS` (`papeis-regras.ts`), que o `papeis.ts` e os testes aplicam; o `cliente-conta-papeis.teste.ts`
começa tirando o EXECUTE dos dois papéis (o estado do CI) antes de aplicar as permissões, e falhava sem a correção. A
loja (`erp_loja`) recebe as três funções dela pela lista `FUNCOES_DA_LOJA`; o worker não chama função da 0079.

## Revisão (15/12/2026)
O revisor bloqueou a primeira versão (884488f, PR 316). Corrigido na mesma branch; cada achado tem teste de projeto contra
PostgreSQL real que falhava antes da correção (conferido quebrando a correção de propósito, um ponto por vez) e passa
agora. As provas do revisor (`rr-contorna-limite`, `snapshot-sem-limite`, `ressuscitar-vinculo`,
`dois-funcionarios-mesma-conta`, `paralelo-read-committed`) foram rodadas de novo contra a correção: as três primeiras são
recusadas, a de dois funcionários dá 0 contas com dois vínculos em 8 rodadas, e a paralela aceita 5 de 20.
1. **(alta)** O limite caía em REPEATABLE READ ou com foto importada (300 tentativas sem limite, e o código certo ligou).
   As duas etapas só rodam em READ COMMITTED. Teste: REPEATABLE READ, SERIALIZABLE e SET TRANSACTION SNAPSHOT recusados,
   nas duas etapas.
2. **(média)** As linhas "bloqueado" cresciam sem fim e a regra de uma tentativa por transação percorria a tabela. Agora,
   no máximo uma linha "bloqueado" por conta a cada 15 minutos, e a consulta usa o índice da hora. EXPLAIN com 50.000
   tentativas: antes `Seq Scan` (50.026 linhas lidas, 3,5 ms); depois `Index Scan using loja_codigo_tentativa_quando`
   (0,014 ms). Testes: o teto das linhas e o plano (com a varredura sequencial desligada, a consulta nova usa o índice e
   a de antes não tem índice que sirva).
3. **(média, já existia)** A loja ressuscitava um vínculo encerrado (DELETE no "fim" com `erp.exclusao_lgpd` ligado). Item
   6 acima: sem DELETE para a loja e o aplicativo, exclusão por função, gatilho que confere a conta apagada. Teste: a
   prova do revisor recusada; nem o dono das tabelas apaga vínculo de conta viva com o parâmetro; a exclusão a pedido
   continua apagando.
4. **(baixa)** Dois funcionários ligando a mesma conta ao mesmo tempo deixavam dois vínculos ativos. Trava por conta e
   depois por funcionário. Teste: 8 rodadas, um vínculo ativo só.
5. **(baixa)** SHA-256 de 8 caracteres se quebrava em minutos por quem lesse a tabela. Agora 10 caracteres (H2 e H6, com a
   conta). Teste: o formato, os grupos de 5, com e sem hífen.
6. **(baixa)** O limite total permitia derrubar o serviço sem ninguém saber. Alerta à gerência e aos sócios e a conta
   bloqueada contando 1. **Diferença do pedido:** o revisor pediu para não contar as contas bloqueadas; elas contam 1, e
   não zero, porque a loja comprometida cria contas à vontade e, com zero, teria 5 tentativas grátis por conta nova, sem
   teto nenhum. Contando 1, o teto continua (cerca de 250 tentativas por 15 minutos) e uma conta só não gasta 5 do total.
   Fica registrado: a loja comprometida ainda segura a trava global. Teste: 50 bloqueia e alerta uma vez; 20 contas
   bloqueadas (100 tentativas) não bloqueiam o total.
7. **(baixa)** O worker marcava o vencido e a auditoria fora de transação. Agora na mesma. Teste: com o papel
   `erp_worker`; a auditoria falhando no meio, a marca do vencido volta junto.
8. **(baixa)** Ligar de dentro de uma transação gastava a tentativa e respondia "não". Agora recusa logo. Teste.
9. **Testes:** a janela de 15 minutos é zerada antes de cada teste que depende dela.
10. `ALTER ROLE erp_loja SET log_parameter_max_length = 0` no `papeis.ts` (o ensaio da homologação confere).

## Segunda revisão (15/12/2026)
O revisor aprovou com ajustes (9 das 10 correções certas; o EXECUTE comum não abre nada novo). Os dois ajustes, cada um com
teste de projeto que falhava antes e passa agora:
1. **(média)** Apagar a conta zerava a parte dela no limite total: as tentativas de contas apagadas (sem número de conta)
   viravam um grupo só e valiam 1. Prova do revisor: 30 ciclos de "criar conta, errar 5, apagar" deixaram 150 erros na
   janela sem bloquear nem alertar. Agora a tentativa de conta apagada conta sozinha (1 cada). Teste: 10 ciclos (50
   erros) bloqueiam a conta nova e disparam o alerta. Com isso, "apagar a conta não zera o limite" (item 6) vale.
2. **(baixa)** Troca cruzada (E ligado em A; ao mesmo tempo, E liga B e F liga A) dava erro de chave no fim do vínculo
   antigo (erro 500): as duas ligações encerravam o mesmo vínculo. Agora o primeiro fim vale e o outro não faz nada.
   Teste: 8 rodadas concorrentes, sem erro, com F em A, E em B e um fim só do vínculo antigo.

## Critério de aceite e evidência
- `packages/dominio/testes/loja-codigo-funcionario.teste.ts` (PostgreSQL real; a loja no papel `erp_loja`, em duas
  conexões): o formato e o resumo (o código não aparece em tabela nenhuma); código certo liga; errado não liga; vencido
  não liga (e o worker marca "vencido" com a hora certa); usado não funciona duas vezes; "Gerar outro" encerra o
  anterior; ligar outra conta desliga a de antes; **duas lojas com o mesmo código ao mesmo tempo, três rodadas: só uma
  liga**; funcionário desligado ou sem cargo depois de gerar não liga; **limite na conta** (5 erros bloqueiam até o
  código certo), **limite total** (50) e **transação desfeita não apaga tentativa** (a resposta só sai para tentativa
  já gravada, uma por transação); **todo cargo ativo gera e liga**; o autor técnico, o desligado, quem perdeu o cargo, o
  tablet, quem não entrou, o segundo fator pendente e o corpo com outra pessoa não geram; o papel da loja não lê
  `usuario.senha_hash` nem as tabelas dos códigos, não grava vínculo direto e a função da senha não existe mais.
- `packages/dominio/testes/cliente-conta.teste.ts`: o desconto pelo código; a senha recusada na loja; sócio, gerente e
  contador também com desconto; limite da rota antes do banco; na exclusão a pedido, as tentativas ficam sem a conta.
- `packages/dominio/testes/loja-papel.teste.ts`, `matriz.teste.ts`, `apps/gestao/testes/matriz-api.teste.ts` (as duas
  rotas novas, cada cargo) e `apps/loja/testes/conta-api.teste.ts` (400 com senha, 403 com código errado, 200 com o
  código).
- Telas: `apps/gestao/testes-tela/ligar-conta-da-loja.spec.ts` (3 tamanhos, claro e escuro; código grande, tempo que
  falta, "Gerar outro", recarregar, vencer em 10 minutos com o relógio adiantado, erro com "Tentar de novo", sócio
  gera, 401 sem sessão) e `loja-conta.spec.ts` (o funcionário gera na gestão e liga na loja, sem campo de senha).
- `infra/homologacao/ensaio-local.sh`: o `erp_loja` executa só as suas funções (as três novas no lugar da da senha) e
  não lê as tabelas dos códigos nem grava vínculo direto.
- Migração 0079: ida, volta e ida; a volta recusa com código ou tentativa gravados.
