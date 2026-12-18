# 0062: desconto de funcionário escolhido a dedo pela gerência (uma chave no cadastro)

- Data: 16/12/2026
- Status: hipóteses aprovadas. Está no **PR 328** (branch `feat/desconto-funcionario-escolhido`, migração **0080**).
  Revisor: 1ª e 2ª rodadas APROVADO COM AJUSTES; **3ª rodada (16/12/2026) APROVADO COM AJUSTES**, ajustes feitos no mesmo
  PR (prazo de 5 minutos na folga da meia-noite, item 3; dois riscos registrados em Consequências), com a main juntada
  (migração 0082). A regra vem do responsável (15/12/2026, ideia 19 do cliente). Hipóteses aprovadas pelo responsável em
  16/12/2026 ("Ok para tudo!", na página de andamento). Depois do "ok", a revisão (APROVADO COM AJUSTES) mudou a H2 só num
  caso: quem estava sem cargo na migração e ganha cargo depois (item 6).
  **Atualização em 17/12/2026 (migração 0084, branch `fix/contador-sem-desconto`, PR 343):** o contador externo nunca tem
  o desconto (item 9); responde a H11 da 0063. Revisão do PR 343 (17/12/2026): a regra ficou estrita (qualquer cargo de
  contador, mesmo com outro cargo) e mudar cargo, desligar e trazer de volta passaram a esperar o "Pagar" e o caixa que
  já conferiram a chave (item 4).
  **Atualização em 17/12/2026 (branch `fix/contador-sem-menu-loja`, sem migração):** H7 respondida pelo responsável,
  "tirar": o contador externo não tem mais a ação `loja_online.ligar_minha_conta` (item 9 e H7).
- Assunto da sessão: desconto de funcionário (RC-13 §3a; RC-12; RC-17; continua as decisões 0038, 0041, 0053, 0059 e 0061)
- Muda: a H15 da 0059 e o item 7 da 0061 (a regra por cargo sai); responde a H9 da 0061 (quem decide é a chave).

## Contexto
Fatos:
- Até aqui o desconto de funcionário dependia do cargo, com duas listas diferentes:
  - **caixa** (decisão 0038): o funcionário se identifica com o usuário e a senha; sócios e administrador ficavam de fora,
    porque para eles a senha sozinha não basta (segundo fator, decisão 0041, item 6);
  - **loja online** (H15 da 0059, revista na 0061): todo cargo vigente (a função `cargosComDescontoPelaLoja`).
- O responsável decidiu (15/12/2026): "a questão de desconto pode ficar mais simples se a gerência escolher a dedo no
  sistema quem tem ou quem não tem". E respondeu: **o contador externo NÃO tem desconto**.
- O cliente da loja liga o desconto na conta dele com o código de uso único gerado na gestão (0061). O vínculo
  funcionário ↔ conta fica gravado; antes, só o desligar do cliente ou um código novo o encerravam.
- Obra em paralelo: a matrícula do funcionário (migração 0081, decisão 0063) também mexe no cadastro de funcionários.

## Decisão
### 1. A chave
No cadastro de cada pessoa, a chave **"Desconto de funcionário: sim / não"** (tabela `funcionario_desconto_chave`; sem
linha = "não"). **Uma regra só, no banco**, para o caixa e para a loja online (função `funcionario_tem_desconto`):

> tem o desconto = cadastro ativo + algum cargo vigente + **nenhum cargo vigente de contador** + não é o autor técnico da
> loja + chave "sim".

(Até a 0084 era só "algum cargo vigente"; o contador ficou de fora de vez em 17/12/2026, mesmo com outro cargo, item 9.)

O percentual continua o mesmo de antes (Configurações, só sócio investidor e administrador; decisão 0038).

### 2. Quem muda
- Ação nova na matriz, **`funcionarios.desconto`**: **sócio investidor, administrador e sócio gerente** (os códigos `dono`,
  `administrador` e `gerente_geral`). O gerente (não sócio), o financeiro e os outros cargos não mudam (veem só para
  ler). Conferida em cada chamada (`exigir`), na rota `POST /api/usuarios/[id]/desconto`.
- **Ninguém muda a própria chave** (nem pela API nem direto no banco: o gatilho recusa). A de quem foi desligado também não
  muda, e a do autor técnico da loja nunca fica "sim".
- Só gente que tem ou teve cargo na unidade de quem muda (como a lista de funcionários).
- **Ninguém liga a chave de quem tem o cargo de contador, mesmo com outro cargo** (migração 0084, item 9): a API responde
  "O contador externo não tem desconto de funcionário." (403, com a recusa na auditoria, motivo `contador_externo`) e o
  gatilho do banco recusa com a mesma frase (se a pessoa ganhar o cargo de contador no meio da mudança, o banco recusa e
  a API devolve a mesma resposta). Desligar continua permitido.
- **O banco também confere o autor** (revisão, 16/12/2026): numa mudança pela gerência, quem fica gravado como autor tem de
  ser outra pessoa, ativa, com cargo vigente de sócio investidor, administrador ou sócio gerente numa unidade em que a
  pessoa da chave tem ou teve cargo. Antes, direto no banco, o aplicativo gravava qualquer autor (um caixa, ou outra pessoa
  na própria chave). Limite que fica: o banco não sabe quem está logado; ele confere que o autor gravado PODE mudar a chave,
  e quem escolhe o autor é o aplicativo (que confere a permissão em cada chamada). A lista de cargos do gatilho é a mesma da
  matriz (um teste confere cargo a cargo).

### 3. Desligar vale na hora, nos dois canais
- **Caixa:** o desconto de funcionário confere a chave ao identificar a pessoa (a recusa fica na auditoria) e de novo
  dentro da transação do desconto, com a chave travada para leitura.
- **Loja online:** a loja pergunta pela conta do cliente, pela função estreita `loja_funcionario_da_conta` (o vínculo
  ativo e "vale ou não vale agora"). Com "não", a revisão do pedido mostra o aviso "O desconto de funcionário não vale
  agora: o cadastro está sem o desconto ou não está ativo. Fale com a gerência." e o pedido vai sem o desconto.
- **O vínculo já ligado na conta da loja é só ignorado, não encerrado.** Continua gravado e a conta continua "ligada"; ligar
  a chave de novo devolve o desconto **sem código novo**. Escolhido assim porque desligar a chave é uma decisão da
  gerência sobre o benefício, e não sobre a conta do cliente: encerrar o vínculo obrigaria a pessoa a gerar e digitar outro
  código a cada volta. Na tela "Ligar minha conta da loja online", a pessoa vê "Ligada, sem desconto".
- **Gerar o código de uso único exige a chave "sim"** (a recusa fica na auditoria). Usar um código gerado antes de a chave
  ser desligada também não liga: a função `loja_codigo_usar` grava o resultado novo **"sem_desconto"**.
- **O banco confere o pedido online:** o gatilho `loja_pedido_desconto_funcionario` recusa gravar um pedido online com
  desconto de funcionário se a conta não tem vínculo ativo de alguém com a chave "sim", ou se o desconto passa do
  percentual de hoje sobre os produtos e a entrega. Se isso acontecer no "Pagar" (o percentual da casa ou a chave mudou
  entre a revisão e a gravação), o cliente lê "O total mudou agora. Confira o pedido e toque em Pagar de novo." (como no
  preço), e nada é gravado nem cobrado.
- **A loja não grava desconto direto no pedido** (revisão, 16/12/2026): o papel da loja pode inserir em `pedido_desconto`
  (para o convênio), e antes uma loja comprometida gravava ali um desconto de funcionário de 100% de quem está com "não", ou
  uma cortesia, em qualquer pedido, até do salão. A loja de verdade só grava ali o desconto do **convênio**, no "Pagar", no
  pedido online que acabou de criar. O gatilho `pedido_desconto_confere_loja` deixa passar, quando quem grava é a loja,
  só isso: o tipo convênio, num pedido online com o mesmo convênio e a mesma pessoa, a versão desse convênio e a regra de
  desconto dessa versão (a fatura e os itens continuam conferidos pelos gatilhos das decisões 0059 e 0060). O desconto de funcionário da loja vai só no próprio pedido online (item acima). O caixa não muda.
- **Uma linha de convênio só, a do "Pagar"** (segunda revisão, 16/12/2026): a loja comprometida ainda repetia a linha do
  convênio num pedido já pago e enviado, com 0 no valor que conta no limite e o dia de 2000. Como o limite da loja, o do
  caixa e o detalhe da fatura usam a **última** linha de cada pedido, o uso do mês da pessoa caía de R$ 20,00 para R$ 0,00.
  Agora, quando quem grava é a loja, o banco também recusa se: o pedido já tem desconto; já tem Pago, cobrança, rodada
  enviada ou fim; a versão do convênio não é a atual; o dia não é o de hoje na unidade do pedido (o relógio do "Pagar"; o
  dia do início da transação também vale, para o "Pagar" que atravessa a meia-noite, mas só se a transação começou há
  menos de 5 minutos: terceira revisão, porque a loja pode desligar os próprios limites de tempo e deixar uma transação
  aberta da noite para o dia, gravando o dia de ontem); ou o valor que conta no limite não é o
  refeito pelos itens do próprio pedido (a mesma conta da fatura: os itens que valem, menos o desconto). Nada disso
  depende da chave de idempotência do "Pagar". O pedido fica travado durante a conferência, e a gravação só é aceita em
  READ COMMITTED: duas gravações ao mesmo tempo entram uma de cada vez, e a segunda vê a primeira e é recusada. O "Pagar"
  de verdade já grava assim (o desconto antes da cobrança, do Pago e do envio), então nada muda para o cliente.

### 4. A corrida com o "Pagar" da loja (documentada)
A função `loja_funcionario_da_conta` trava a chave da pessoa para leitura (`FOR SHARE`) até o fim da transação de quem a
chamou. No "Pagar", a conferência acontece dentro da transação do pedido. Então:
- **desligar depois da conferência:** o desligar **espera** o pedido terminar; **o pedido em andamento usa o valor do
  momento da conferência** (sai com o desconto) e o próximo pedido já sai sem;
- **desligar antes de a conferência terminar:** o "Pagar" espera o desligar, vê "não" e recusa com "O total mudou"
  (a pessoa viu o total com desconto); nada é gravado.
O mesmo vale no caixa (a chave travada dentro da transação do desconto). O pedido pago fica como foi feito: nada muda
depois (histórico imutável).

**Mudança de cargo, desligamento e volta também esperam** (revisão do PR 343, 17/12/2026). Antes, só a mudança da chave
esperava: tirar cargo e desligar travavam só a linha da pessoa (`usuario`), que o "Pagar" não trava, e terminavam na hora;
o pedido que já tinha conferido gravava o desconto depois (sonda S1 do revisor). Agora **dar cargo, tirar cargo,
desligar e trazer de volta travam também a chave da pessoa, ANTES da linha dela**. A ordem de travas de toda a pessoa
fica: **estação (tablets), chave do desconto, pessoa**. Por que a chave antes da pessoa, e não depois (a primeira
proposta): o caixa (a chave, depois a gravação do desconto com o funcionário, que trava a pessoa pela chave
estrangeira), a mudança da chave (a chave, depois o histórico, idem) e a ligação da conta da loja pelo código (a chave,
depois o vínculo, idem) já travam a chave e só depois a pessoa. Travar a pessoa e depois a chave daria impasse com os
três (cada um segurando o que o outro espera). O "Pagar" da loja só trava a chave. Com a chave antes da pessoa, todos
travam na mesma ordem e um só espera o outro terminar. Desde a regra estrita (item 9), tirar cargo não tira o desconto de
ninguém (o último cargo não sai, e quem tem o cargo de contador já está sem); quem tira é **desligar** e **dar o cargo de
contador**. A trava fica nos quatro caminhos para toda mudança de cargo seguir a mesma ordem.

### 5. Sócios e administrador no caixa (H9 da 0061, respondida: quem decide é a chave)
Com a chave "sim", eles também têm o desconto no caixa. Como a senha sozinha nunca basta para eles (0041, item 6), no
caixa digitam **a senha e o código de 6 números do aplicativo autenticador** (o mesmo que usam para entrar; um código não
serve duas vezes; 5 erros bloqueiam por 15 minutos, como ao entrar). Os outros cargos deixam o campo em branco. A **conta
de funcionário** (pagar "na conta") continua sem sócios e administrador: não foi pedido.

### 6. Valor inicial e padrão (resposta do responsável)
- **Migração 0080:** "sim" para quem está ativo e tem algum cargo vigente que não seja o de contador; quem só tem o cargo de
  contador fica "não". A origem fica "migracao", sem autor. Quem não tem cargo vigente, o desligado e o usuário técnico
  "Loja online (sistema)" ficam **sem linha**, que também vale "não".
- **Quem entra depois:** ao receber o **primeiro** cargo, a mesma regra ("sim", menos o contador), com a origem "cadastro" e o
  autor de quem deu o cargo (H2). Dar ou tirar cargo depois não mexe na chave (mas, desde a 0084, quem ganha o cargo de
  contador perde o desconto pela regra, mesmo com outro cargo, item 9).
- **Quem estava sem cargo na migração e ganha cargo depois** (revisão, 16/12/2026): segue o padrão de quem entra novo
  ("sim", menos o contador). Antes, a migração gravava "não" para essa pessoa e ela ficava "não" para sempre, até um sócio
  mudar, ao contrário de quem entra novo. Escolhido assim porque, para o sistema, ela é igual a quem entra: ainda não
  houve nenhuma escolha da gerência sobre ela, e na hora da migração ela continua sem o desconto (sem linha = "não").
- A origem "cadastro" **só entra pelo gatilho do primeiro cargo**, com o valor do padrão (revisão: antes, o aplicativo
  criava direto a chave "sim", sem autor e sem histórico, de alguém sem cargo, e depois dava o cargo de contador).
  Segunda revisão (16/12/2026): a conferência era só a profundidade de gatilho, e o aplicativo, com permissão de tabela
  temporária, criava um gatilho temporário dele e chegava à mesma profundidade. Agora o banco confere também que quem
  grava é o **dono** da função do primeiro cargo (ela roda como o dono; o aplicativo e o worker nunca são o dono) e que a
  pessoa **já tem um cargo vigente** (o aplicativo pode executar a função do primeiro cargo, mas sem um cargo de verdade
  ela é recusada; quem já tem cargo já tem a chave).

### 7. Tudo registrado (RC-17)
- Cada mudança pela gerência vai para `funcionario_desconto_chave_mudanca` (de que valor para que valor, quem e quando),
  **gravada pelo próprio banco** na mesma transação; essa tabela só aceita inserção. A chave não se apaga.
- **Só o gatilho grava o histórico** (revisão, 16/12/2026): o aplicativo e o worker só leem essa tabela (o INSERT e o UPDATE
  saem no `PERMISSOES_DAS_TABELAS` de `papeis-regras.ts`, reaplicado a cada implantação; um REVOKE só na migração seria
  desfeito pelo GRANT geral). O gatilho do histórico roda com os direitos do dono do banco. Antes, o aplicativo inseria
  uma linha forjada no histórico sem mudar a chave.
- A auditoria recebe `funcionarios.desconto` (permitido, com antes e depois; ou recusado, com o motivo).
- O papel `erp_loja` **não lê nem grava** a chave nem o histórico, e não executa `funcionario_tem_desconto`: só a função
  estreita `loja_funcionario_da_conta` (que devolve só o vínculo, a pessoa e sim ou não).

### 8. Tela
- Cadastro de funcionários (visual Balcão): coluna **"Desconto"** na lista e selo no cartão do celular ("Com desconto" /
  "Sem desconto"); na gaveta da pessoa, aba Dados, o bloco **"Desconto de funcionário"** com o interruptor (sócios e
  administrador), "Vale no caixa e na loja online." e de onde veio o valor ("Desligado por ... em ..."). Para os outros, só
  o selo e "Só leitura: quem muda é ...".
- Caixa: no desconto de funcionário, o campo "Código do autenticador (só sócios e administrador)".
- "Ligar minha conta da loja online": com a chave "não", o aviso no lugar do botão de gerar.
- Contador externo (item 9; quem tem o cargo de contador, mesmo com outro cargo): na lista, "Sem desconto"; na gaveta, o
  interruptor em "Não", desabilitado, com a explicação "O contador externo não tem desconto de funcionário, mesmo com
  outro cargo: ele é terceirizado, não é da empresa. Por isso a chave fica em "não" e não pode ser ligada." (no lugar de
  "de onde veio o valor").

### 9. O contador externo nunca tem o desconto (17/12/2026, migração 0084)
O responsável disse em 15/12 "o contador externo NÃO tem desconto" e confirmou em 17/12 que ele não é da empresa ("o
contador externo não tem desconto; é terceirizado"; responde a H11 da 0063). O contador é terceirizado e só tem login
para a parte contábil. Até a 0084 ele só **começava** com "não", e havia dois furos: quem tinha "sim" e voltava como
contador pela readmissão (0081/0063) continuava com "sim", e a gerência podia ligar a chave de quem só tem o cargo de
contador. Agora a regra é **absoluta**:
- **Quem tem o cargo de contador nunca tem desconto, mesmo com outro cargo; decisão do responsável em 17/12/2026: o
  contador é terceirizado.** Vale para o cargo de contador vigente em qualquer unidade, no caixa e na loja online
  (vínculo, código de uso único e "Pagar"), seja qual for a chave gravada. A regra fica na função do banco
  `funcionario_tem_desconto`, a mesma dos dois canais.
- **Ninguém liga a chave dele** (item 2): nem a API, nem direto no banco, nem com outro cargo.
- **A chave gravada não muda** (nada se apaga, RC-17). Ela só volta a valer se o cargo de contador sair (a pessoa deixa
  de ser contador e fica com outro cargo).
- **Na volta como contador**, a chave não é regravada: a regra do banco anula (escolha explicada na H11 da 0063).
- **Revisão do PR 343 (17/12/2026):** a primeira versão da 0084 abria uma exceção ("contador com outro cargo segue a
  chave"), escolhida por quem construiu, e dava para abusar dela: com um cargo temporário, a gerência ligava a chave, o
  contador usava o desconto, e ao tirar o cargo o "sim" ficava esperando o próximo cargo (sonda S3 do revisor); e um "sim"
  antigo voltava a valer quando a pessoa ganhava um cargo (sonda S4). A exceção saiu.
- O padrão do cadastro (gatilho do primeiro cargo) não recusa nada para o contador: ele roda a cada cargo novo, e o
  conflito com a chave que já existe só é visto depois; recusar ali impediria dar outro cargo a um contador. O padrão já
  grava "não" para quem entra como contador, e um "sim" para quem tem o cargo de contador nada vale (a regra acima).
- A migração 0084 é reversível (as duas funções voltam ao texto da 0080, letra por letra) e não muda nenhum dado; as
  funções mantêm o `search_path` fixo e as permissões (o `erp_loja` continua sem executar a regra direto).
- **Sem a tela "Ligar minha conta da loja online" (H7 respondida, 17/12/2026).** O contador não tem a ação
  `loja_online.ligar_minha_conta`: o item some do menu da conta, de Minha conta e da busca (Ctrl+K); digitando o endereço,
  a tela diz "Seu cargo não permite esta tela"; as duas rotas (`GET /api/eu/loja-online` e
  `POST /api/eu/loja-online/codigo`) respondem 403 e a recusa fica na auditoria. A matriz não mora no banco: só mudou
  `PERMISSOES` em `packages/dominio/src/permissoes.ts` (sem migração). O código já gerado antes por quem virou contador
  continua sem ligar nada (resultado "sem_desconto", regra do banco acima).

## Hipóteses (aprovadas pelo responsável em 16/12/2026)
Hipóteses aprovadas pelo responsável em 16/12/2026. Ele confirmou também a H1: só sócio investidor, administrador e sócio
gerente (`gerente_geral`) mudam a chave; o Gerente que não é sócio só vê.

- **H1.** "Gerente geral" no pedido foi lido como o cargo de código `gerente_geral` (hoje chamado "Sócio gerente"). Quem
  muda: sócio investidor, administrador e sócio gerente. O **Gerente (não sócio)** só vê. Se a ideia era incluir o Gerente,
  é uma linha na matriz.
- **H2.** Quem entra depois da migração começa com o mesmo padrão ("sim", menos o contador), sem esperar um sócio. Vale também para quem estava sem cargo na migração e ganha cargo depois (revisão, 16/12/2026).
- **H3.** Ninguém muda a própria chave (como os próprios cargos).
- **H4.** Desligar a chave não encerra o vínculo da loja (só é ignorado); ligar de novo devolve sem código novo.
- **H5.** No caixa, sócios e administrador usam a senha mais o código do autenticador. A conta de funcionário continua sem eles.
- **H6.** O pedido em andamento usa o valor do momento da conferência (item 4).
- **H7 — RESPONDIDA em 17/12/2026 pelo responsável: "tirar". FEITA (branch `fix/contador-sem-menu-loja`).** Proposta na
  revisão do PR 343: tirar do contador a ação `loja_online.ligar_minha_conta` (menu "Ligar minha conta da loja online").
  Antes ele abria a página, mas não gerava o código (o domínio recusava: "sem o desconto de funcionário"); agora nem a
  página nem as rotas são dele (item 9). O contador nunca tem o desconto (migração 0084), então a página não serve para
  ele. Muda a decisão 0061 (item 2 e H1): "todos os cargos, menos o contador". Sem migração (a matriz é só do código).
  Testes: `packages/dominio/testes/matriz.teste.ts` (tabela ESPERADO e "todo cargo menos o contador"),
  `apps/gestao/testes/matriz-api.teste.ts` (contador: 403 nas duas rotas, recusa na auditoria, nenhum código gravado),
  `packages/dominio/testes/busca-geral.teste.ts` (o contador não acha a tela), `loja-codigo-funcionario.teste.ts` e
  `funcionario-desconto.teste.ts` (o contador recebe "sem_permissao") e a tela
  `apps/gestao/testes-tela/ligar-conta-da-loja.spec.ts` (fora da conta, de Minha conta e da busca; a página e a rota recusam).

## Alternativas descartadas
- **Encerrar o vínculo da loja ao desligar:** obrigaria um código novo a cada volta e misturaria a decisão da gerência com a
  conta do cliente.
- **Guardar a chave numa coluna do `usuario`:** travar a linha do usuário no "Pagar" seguraria também o login (o contador de
  erros da senha mora nela). Tabela própria.
- **Senha sozinha para sócios no caixa:** quebraria a 0041 (item 6). **Continuar sem sócios no caixa:** contrariaria "quem
  decide é a chave".
- **Só ler a chave, sem travar:** o desligar poderia terminar antes de um pedido que já tinha conferido e ainda ia gravar;
  com a trava, quando o desligar termina, nenhum pedido com o valor antigo ainda está para ser gravado.
- **Histórico só na auditoria:** a auditoria é gravada pelo código; a tabela própria é gravada pelo banco e não pode faltar.

## Consequências
- Uma regra só (no banco) para os dois canais; as duas listas por cargo saíram (`cargosComDescontoPelaLoja` e o bloqueio
  dos sócios no desconto do caixa).
- Uma tabela da chave, uma de histórico, cinco funções e quatro gatilhos (migração 0080, reversível; a volta recusa com
  mudança gravada ou tentativa "sem_desconto").
- A matrícula (0081/0063) mexe na mesma tela: quem entrar depois junta a main.
- A main já tem a migração 0082 (capacidade por quem entrou, decisão 0065), de número maior que a 0080. O migrador aplica
  as que faltam em ordem de número, então num banco novo a 0080 vem antes; as duas só dão permissões nas próprias funções,
  e a ordem não muda o resultado. Mas `pnpm banco:reverter` desfaz primeiro a 0082 (a de maior número).
- Riscos: um desligar pode esperar alguns instantes um "Pagar" em andamento (a transação do pedido é curta); o código do
  autenticador do sócio gasto no caixa não serve para entrar nos mesmos 30 segundos. Desde a revisão do PR 343, também
  dar e tirar cargo, desligar e trazer de volta esperam o "Pagar" ou o desconto do caixa daquela pessoa que estiver em
  andamento; enquanto esperam, os tablets onde a pessoa está ficam travados (a estação vem antes na ordem), também só
  por esses instantes.
- Risco aceito por agora (terceira revisão, A4): **no convênio em que a pessoa paga, o preço do item é gravado pela loja e
  ninguém confere.** Uma loja comprometida pode gravar um prato de R$ 25,00 a R$ 3,00: o limite da pessoa conta o valor
  baixo e a cobrança online também sai baixa. Fica assim por agora porque: (1) a decisão 0060, item 5, já aceita isso
  para os itens pagos online (quem confere o valor cobrado é o provedor, e o pedido segue com o preço aplicado); (2)
  baixar o preço baixa o desconto junto (o desconto é uma parte do preço), então não se ganha desconto a mais, só se
  cobra menos, o mesmo que a loja comprometida já faria sem convênio; (3) onde o dinheiro é da empresa (a fatura), a
  decisão 0078 refaz o preço exato do cardápio e recusa o preço errado.
- Caminho estreito conhecido (terceira revisão, A5): uma pessoa **desligada na hora da migração** (fica sem a linha da
  chave), com um cargo que já tinha antes, e **reativada** depois. Para ela, o aplicativo (`erp_app`) poderia ligar a
  função do primeiro cargo a uma **tabela temporária** e gravar a chave "sim" com um autor forjado e sem histórico. O
  caminho exige duas coisas que não existem no servidor: o direito de criar tabela temporária (TEMP), que a implantação
  não dá (`papeis.ts` tira tudo do PUBLIC no banco e devolve só CONNECT; no banco de teste o direito existe), e uma
  reativação de funcionário, que o sistema não oferecia quando isto foi escrito.
  **Atualização (16/12/2026, revisão da junção com a 0081):** a reativação agora existe: é a volta pelo CPF (decisão 0063,
  item 4). Ela passa pela mesma regra do primeiro cargo: dá o cargo pela tabela de cargos, e o gatilho do primeiro cargo
  grava o padrão na mesma transação, com quem trouxe de volta como autor; quem já tinha chave fica com ela (hipótese
  H11 da 0063; teste no bloco 7 de `matricula-revisao.teste.ts`). Assim, das duas condições sobra uma: o caminho estreito
  continua só para quem tiver o direito TEMP, que a implantação não dá.

## Critério de aceite e evidência
- `packages/dominio/testes/funcionario-desconto.teste.ts` (PostgreSQL real): o padrão (sim, menos contador; o técnico
  nunca); cada cargo da matriz pelo domínio, com o histórico e a auditoria; a própria chave, o desligado, corpo inválido,
  nada se apaga; **caixa** com "não" recusa e ligar devolve; sócio no caixa com o código do autenticador (sem ele, não; o
  código não serve duas vezes); **loja** com "não" e o vínculo ligado: sem desconto, o vínculo fica e ligar devolve sem
  código novo; com "não", não se gera o código e o código de antes dá "sem_desconto"; o banco recusa o pedido online com o
  desconto de quem está com "não" (pelo papel da loja) e acima do percentual; o `erp_loja` não lê nem grava a chave;
  **corrida** no "Pagar" nos dois sentidos; **migração**: valor inicial, ida, volta e ida num banco próprio, e a volta
  recusada com mudança gravada. Cada teste falhou com a mudança desfeita (conferido mudança a mudança).
- Revisão (16/12/2026), no mesmo arquivo: pelo papel do aplicativo (`erp_app`), o autor forjado recusado (cada cargo da
  matriz, o caixa, a própria chave com outro autor, a gerência de outra unidade e a desligada) e o caminho certo
  funcionando (cadastro e mudança pela gerência); o histórico só pelo gatilho e a origem "cadastro" só pelo primeiro cargo;
  a loja comprometida sem gravar em `pedido_desconto` (funcionário de 100%, cortesia, percentual, convênio fora do pedido
  online, no salão e no pedido online); o percentual mudando no meio do "Pagar" ("O total mudou"); a **corrida no caixa**
  nos dois sentidos; a recusa na auditoria filtrada pela pessoa; a migração com quem estava sem cargo ganhando cargo e a volta
  recusada com tentativa "sem_desconto". Cada um falhou com a correção desfeita (16 mutações conferidas; a regra do convênio, também por `loja-preco-revisao.teste.ts`).
- Segunda revisão (16/12/2026): `loja-convenio.teste.ts`, pelo papel da loja (`erp_loja`): as provas do revisor (no
  pedido pago e enviado, a 2ª linha com 0 e o dia de 2000, a cópia exata e 100 linhas, todas recusadas; o uso do mês da
  pessoa e a fatura sem mudar); antes do Pago, cada recusa (duas linhas, versão antiga, dia de 2000 e de amanhã, valor 0,
  a menos e a mais, item que não é do pedido, REPEATABLE READ, depois da cobrança) e a linha certa aceita; duas gravações
  ao mesmo tempo em duas conexões (a segunda espera e é recusada). `funcionario-desconto.teste.ts`: o gatilho temporário
  do aplicativo (a prova do revisor, a função do primeiro cargo numa tabela temporária e o mesmo com o cargo de verdade)
  recusado. 10 mutações conferidas (cada recusa desfeita sozinha faz um teste falhar).
- Terceira revisão (16/12/2026), `loja-convenio.teste.ts`, pelo papel da loja: a virada da meia-noite sem esperar por ela
  (a unidade passa, numa transação desfeita no fim, a um fuso em que o início da transação cai às 23:59:59): o dia do
  início e o de agora aceitos, o dia anterior recusado; e a transação velha (o prazo trocado para 2 segundos só naquela
  transação, e o teste confere que o gatilho tem 5 minutos, escrito uma vez) recusada com o dia do início, aceita com o
  de agora. Mutações conferidas: sem a folga, os dois testes falham; sem o prazo, e com o prazo anulado (`OR true`), o
  da transação velha falha.
- `apps/gestao/testes/desconto-funcionario-api.teste.ts`: cada cargo pela API (200 e a chave muda com o histórico; 403, a
  chave igual e a recusa na auditoria); a própria chave 403; 401 sem sessão. `matriz-api.teste.ts` e `matriz.teste.ts`.
- Os testes da loja e do código (`loja-codigo-funcionario`, `cliente-conta`, `loja-papel`) e o `ensaio-local.sh` (o
  `erp_loja` não lê nem grava a chave; executa a função nova).
- Telas: `funcionarios.spec.ts` (coluna, selo, interruptor do sócio gerente, só leitura do gerente e do supervisor, a
  própria pessoa, celular) e `cascas.spec.ts`.
- Item 9 (17/12/2026, migração 0084), contra PostgreSQL real: `funcionario-desconto.teste.ts` (o contador com a chave "sim"
  gravada, pela perda do outro cargo e direto por cima dos gatilhos, sem desconto no caixa, na revisão e no "Pagar" da
  loja, no pedido online forjado, no código de antes e no código novo; ninguém liga a chave dele, pelo domínio, pelo
  papel do aplicativo e na inserção, com a recusa na auditoria; desligar pode; contador e outro cargo segue a chave e,
  ao ficar só contador, perde); `matricula-revisao.teste.ts` (quem volta como contador fica sem o desconto, com a chave
  gravada igual; o ex-contador com "sim" que volta com outro cargo volta com "sim"); `desconto-funcionario-api.teste.ts`
  (403 com a frase; a lista diz "não"); `packages/banco/testes/migracao-0084.teste.ts` (num banco próprio: o furo antes,
  ida, volta com o texto da 0080 letra por letra e ida de novo, sem mudar dado, com as mesmas permissões e o
  `search_path` fixo); telas `funcionarios.spec.ts` e `matricula.spec.ts`. 10 mutações conferidas: 8 no banco e no domínio (a regra do banco
  como era; o gatilho sem a recusa; a recusa só no UPDATE; a regra larga demais, que tira de quem tem contador e outro
  cargo; o domínio sem a recusa; a lista com a chave gravada; a previsão da volta antiga; a previsão pelo valor de
  hoje) e mais 2 na tela (a chave do contador habilitada; a frase antiga na volta): cada uma deixa ao menos um teste
  vermelho.
  Dois testes antigos dependiam do furo ("o contador gera o código depois que um sócio liga a chave", em
  `loja-codigo-funcionario.teste.ts` e `cliente-conta.teste.ts`) e agora conferem o contrário: ligar é recusado e o
  contador continua sem gerar o código.
- Revisão do PR 343 (17/12/2026), contra PostgreSQL real:
  - regra estrita: `funcionario-desconto.teste.ts` (contador com outro cargo sem desconto no caixa e na lista; ligar
    recusado pela gerência, com a auditoria, e direto no banco pelo papel do aplicativo; só sem o cargo de contador a
    chave volta a valer; a sonda S3, o cargo temporário, dá "sem desconto"); `matricula-revisao.teste.ts` (a sonda S4:
    quem voltou como contador com o "sim" antigo e ganha outro cargo continua sem); `desconto-funcionario-api.teste.ts`
    (contador com outro cargo: 403 com a frase); `migracao-0084.teste.ts` (contador e caixa: sem desconto na ida, com
    desconto na volta, ligar recusado); tela `matricula.spec.ts` (atendente que ganha o cargo de contador: "Sem
    desconto", interruptor desabilitado, ligar pela API 403);
  - travas: `funcionario-desconto.teste.ts`, bloco "corrida: mudar cargo e desligar esperam...": desligar e dar o cargo
    de contador DEPOIS da conferência do "Pagar" esperam o pedido (que sai com o desconto) e o próximo já sai sem; tirar
    cargo também espera; desligar ANTES (com a chave já travada pelo desligar) faz o "Pagar" esperar e recusar ("O total
    mudou"); e nenhum impasse com o caixa (desligar e dar o cargo de contador no meio do desconto), com a mudança da chave
    e com a ligação pelo código (cada caso em duas ou três conexões); a recusa do banco numa corrida (a pessoa ganha o
    cargo de contador no meio de "ligar") sai como 403 com a auditoria;
  - mutações conferidas: a regra do banco "só contador", o gatilho "só contador", o domínio "só contador", as três juntas
    (a regra antiga inteira), sem a trava da chave, a trava na ordem errada (pessoa antes da chave) e sem traduzir a
    recusa da corrida: cada uma deixa ao menos um teste vermelho.
