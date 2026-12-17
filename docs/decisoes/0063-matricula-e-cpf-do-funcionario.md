# 0063: matrícula do funcionário (entrar por ela) e CPF no cadastro

- Data: 16/12/2026
- Status: **hipóteses aprovadas pelo responsável em 16/12/2026**; código em revisão. Branch `feat/matricula-funcionario`, **PR 320** (migração **0081**). Ideia 18 do responsável, versão
  menor **aprovada em 15/12/2026**. A revisão do PR 320 deu BLOQUEADO (16/12/2026); os achados foram corrigidos na mesma
  branch (seção "Revisão do PR 320", abaixo); a 2ª rodada também deu BLOQUEADO e foi corrigida (seção "2ª rodada").
  A **3ª rodada deu APROVADO COM AJUSTES** (nada alto nem médio); os três ajustes baixos foram feitos e a main foi juntada
  de novo, agora **com a 0080 (PR 328, "Desconto de funcionário", decisão 0062)**: as duas funcionalidades convivem no
  cadastro, na tela e no banco (seção "3ª rodada", abaixo). Também juntado o PR 333 (atualizador da homologação, decisão
  0067; sem conflito). A revisão da junção com a 0080 deu **APROVADO COM AJUSTES**; os ajustes foram feitos (seção
  "Revisão da junção com a 0080", abaixo). Falta só juntar o PR 320 na main.
  Hipóteses H1 a H10 aprovadas pelo responsável em 16/12/2026 ("ok" na página de andamento). **H11 (a chave do desconto
  na volta) respondida pelo responsável em 17/12/2026:** "o contador externo não tem desconto; é terceirizado" (migração
  **0084**, branch `fix/contador-sem-desconto`; veja a H11 abaixo e a decisão 0062, item 9).
- Assunto da sessão: cadastro de funcionários e login (RC-12; RC-17; RC-21 para o cuidado com o CPF; continua as decisões
  0011 e 0042, parte 9)

## Contexto
Fatos:
- Pedido do responsável (15/12/2026): "cada pessoa da empresa ter um código único vinculado ao CPF para fazer logins, e
  esse código ser o que diferencia cada um dentro do sistema". Versão aprovada: **matrícula** (número curto, único, dado
  pelo sistema em sequência, que nunca muda nem é reaproveitado), **login pela matrícula ou pelo usuário** (a senha, o
  PIN da cozinha, o limite de tentativas e o segundo fator continuam iguais: a matrícula identifica, não autoriza) e **CPF
  no cadastro** (não vira login, nunca inteiro em lista nem em registro, um por pessoa, liga a pessoa readmitida à mesma
  matrícula).
- O cadastro de funcionário **não guardava CPF** (conferido: `usuario` só tinha nome, login, senha, códigos e segundo
  fator). O CPF do convênio (0047) é resumo scrypt com o sal do convênio e os 2 últimos números; o do cliente da loja
  (RC-21) foi decidido "cifrado, um por conta", mas ainda não existe no banco.
- Internamente tudo da pessoa já é ligado pelo `usuario.id`. Não existia "reativar": a pessoa desligada que voltava ganhava
  outro cadastro, sem ligação com o anterior.
- O limite de senha (5 erros, 15 minutos; decisão 0011) é contado na linha da pessoa (`usuario.senha_erros`), com a
  tentativa reservada antes de conferir a senha.
- O PostgreSQL não sabe a chave dos segredos (`ERP_CHAVE_SEGREDOS`, no cofre); a gestão já cifra a semente do segundo fator
  com ela (AES-256-GCM).
- Migração livre conferida: **0081** (a 0080 é do "Desconto de funcionário", decisão 0062, já na main desde o PR 328; a
  0082 é da capacidade da cozinha, decisão 0065). A ordem num banco novo é 0080, 0081, 0082; na homologação, que já tem a
  0080 e a 0082, a 0081 entra depois delas (o executor aplica o que falta, em qualquer ordem; os dois casos foram testados).

Hipóteses: H1 a H10, abaixo, aprovadas pelo responsável em 16/12/2026.

## Decisão
### 1. Matrícula
1. Coluna `usuario.matricula`, dada **pelo banco** na inserção (sequência `usuario_matricula_seq`; o que vier no INSERT é
   ignorado) e **recusada em qualquer mudança** (gatilho `usuario_matricula_guardada`, vale até para o dono das tabelas).
   Única (restrição `usuario_matricula_unica`). Uma pessoa = uma linha = uma matrícula: a matrícula é a "cara" do id.
2. Quem já existe ganha a matrícula **na ordem de cadastro** (data de criação, depois o id) (H2). O autor técnico da loja
   online (`sistema.loja_online`) não é pessoa e fica sem (a única linha sem matrícula; restrição no banco).
3. A tela mostra com **4 dígitos e zeros à esquerda** (0007); passa de 9999 sozinha (10000) (H1).
4. Onde aparece: cadastro (a mensagem "Funcionário criado. Matrícula 0012."), lista de Funcionários (coluna Matrícula,
   ordenável, e a busca acha por ela, com ou sem zeros), gaveta da pessoa (aba Dados), o alto da tela ao lado do nome
   ("Matrícula 0007"; no celular, no menu da conta, porque o nome também sai do alto), **Minha conta** e a **Auditoria**
   (quem fez: "Nome (0007)"). Todos os cargos que veem funcionários veem a matrícula (H3).
   **Busca na lista de Funcionários:** como no campo de entrada, um termo **só de números é a matrícula** e acha só a
   matrícula exata, com ou sem zeros ("7" acha 0007, não 0017 nem 0070). Por isso "2" **não acha mais** um usuário como
   `joao2`: é intencional (o número digitado é sempre a matrícula). Para achar pelo usuário, digite uma letra dele
   (ex.: "joao").

### 2. Entrar pela matrícula
1. O campo da entrada virou **"Matrícula ou usuário"**. O que tem só números (1 a 9) é a matrícula, com ou sem os zeros da
   frente; com qualquer letra, é o usuário. **Só números é sempre a matrícula**, nunca o usuário: se ninguém tem aquela
   matrícula, não entra (H4). Não existe login só de números: a 0081 renomeia os antigos (item 8) e o banco recusa novos
   (`usuario_login_com_letra`). Usuário novo precisa de pelo menos uma letra.
2. Os dois caminhos levam à **mesma linha da pessoa**: a contagem dos erros e o bloqueio (5 erros, 15 minutos) são por
   pessoa; alternar entre matrícula e usuário não dá mais chances (testado, também em rajada simultânea).
3. O segundo fator (sócios e administrador) é o mesmo pelos dois caminhos: a sessão nasce pendente e nada passa sem o
   código; os erros do código também contam por pessoa.
4. A mesma regra vale onde a pessoa digita usuário e senha no aparelho de outra (liberação do caixa e do pedido), porque é a
   mesma conferência (`conferirLoginESenha`). A mensagem de erro continua a mesma ("Usuário ou senha incorretos.").
5. A auditoria da entrada diz o caminho (`via`: matrícula ou usuário); nunca a senha.
6. O PIN do tablet da cozinha não mudou (a pessoa toca na foto e digita o código).

### 3. CPF
1. Tabela **`usuario_cpf`**, só de inserção: o **resumo com chave** (HMAC-SHA256 com uma chave tirada de
   `ERP_CHAVE_SEGREDOS`, que fica fora do banco) para achar a pessoa e recusar repetido, e o **CPF cifrado** (AES-256-GCM)
   para quem cadastra conferir. O CPF em claro nunca chega ao banco, à auditoria nem ao registro do servidor (H5).
2. Um CPF vigente por pessoa e uma pessoa por CPF vigente (índices únicos parciais), **ativa ou desligada**.
3. Corrigir o CPF encerra a linha anterior (quem e quando) e grava outra; nada se apaga nem muda (gatilho recusa
   DELETE, TRUNCATE e mudança fora do "encerrar uma vez").
4. **Obrigatório para quem é cadastrado agora**; os que já existem ficam **pendentes**: selo "CPF pendente" na lista e
   aviso "N pessoas ativas estão sem CPF" no alto da lista, até a gestão informar na gaveta (H6).
5. Na tela: **mascarado** (***.456.789-**: os 3 primeiros e os 2 últimos escondidos) na gaveta; inteiro só no botão
   "Mostrar CPF", que fica na auditoria (quem viu e quando, sem o número). A lista nem recebe o CPF inteiro. Por gravar
   auditoria, "Mostrar CPF" é **POST** (`/api/usuarios/[id]/cpf/ver`, com a conferência de origem), nunca GET: um link de
   outro site, que levaria o cookie, não mostra nem grava nada.
6. **Quem vê e muda o CPF:** só quem cadastra funcionários (`usuarios.gerenciar`) e **alcança** a pessoa: dá todos os
   cargos dela, em todas as unidades, e todos são da unidade de quem age (a mesma regra de mexer nos cargos; o gerente
   não vê o CPF dos sócios nem de quem também tem cargo em outra unidade). Uma conta sem cargo nenhum e o usuário técnico
   da loja não são alcançados por ninguém. A lista mostra o CPF mascarado pela **mesma** regra. O próprio CPF, pela mesma
   regra (o sócio investidor informa o dele; o gerente não informa o dele) (H7). Quem só vê funcionários (supervisor)
   **não recebe nada do CPF**. Sem ação nova na matriz.
7. O CPF **não vira login** em lugar nenhum.

### 4. Readmissão (o CPF é o vínculo)
1. Cadastro novo com o CPF de uma **pessoa ativa**: recusado ("Este CPF já é de Fulano (matrícula 0003), que está
   ativo(a).").
2. Com o CPF de uma **pessoa desligada**: a gestão **é avisada de que a pessoa já existe** ("Esta pessoa já trabalhou
   aqui: Fulano, matrícula 0007, desligada em 01/12/2026") e confirma com "Trazer de volta". Aí a **mesma linha** volta:
   mesma matrícula e o histórico dela; ficam o nome, o usuário, a senha e o cargo do cadastro novo; os cargos de antes
   viram histórico (com quem tirou); o código da cozinha, o segundo fator e os bloqueios recomeçam (H8).
3. Quem traz de volta precisa alcançar a pessoa (item 3.6: os cargos que ela tinha e a unidade; o gerente não traz de
   volta um financeiro nem alguém de outra unidade), como no desligar. A recusa fica na auditoria.
4. **O CPF não vira consulta de quem é quem:** a conferência de alcance vem **antes** de qualquer mensagem com nome. O
   nome, a matrícula e a data do desligamento da dona do CPF só aparecem para quem a alcança; para os outros, a resposta
   é sempre a mesma, para pessoa ativa ou desligada: "Este CPF já está no cadastro de outra pessoa, que o seu cargo não
   pode ver." Vale no cadastro, na volta e na correção do CPF. A tentativa fica na auditoria **sem o alvo e com um motivo
   único, `sem_alcance`** (quem tem `auditoria.ver`, como o gerente, vê a auditoria de todas as unidades: o alvo diria de
   quem é o CPF, e um motivo como "outra unidade", "cargo acima" ou "sem cargo" diria que tipo de pessoa é a dona).
   A recusa é registrada **depois** de a transação ser desfeita, nunca por outra conexão com ela aberta (2ª rodada da
   revisão, abaixo).
   **Limite aceito (oráculo de existência):** a resposta genérica não diz quem é, mas diz que o CPF **já existe** no
   cadastro. Isso é inevitável com a regra "uma pessoa, um CPF": para recusar o repetido, o sistema precisa recusar. Quem
   cadastra funcionários consegue, então, saber se um CPF é de alguém da empresa (sem saber de quem). Cada tentativa fica
   na auditoria.
5. A volta fica na auditoria (`readmitir`, com a matrícula, a data do desligamento, os cargos de antes e o **nome e o
   usuário de antes**, `nomeAntes` e `loginAntes`). A data do desligamento sai da linha da pessoa, mas continua na
   auditoria do desligamento.
6. Quem foi desligado antes desta mudança não tem CPF: a gestão pode informar o CPF na pessoa desligada, e a volta passa a
   achar a matrícula dela. Sem isso, a pessoa volta como cadastro novo (H9).

### 5. Fora da loja, do site e do worker
- O papel da loja (`erp_loja`) continua lendo da equipe só id, nome e ativo: **não lê** a coluna `matricula`, a tabela
  `usuario_cpf` nem a sequência (sem uso: não gasta número). As visões do site e as funções que a loja executa não devolvem
  matrícula nem CPF (testado; o ensaio da homologação confere).
- O worker (`erp_worker`) não lê nem grava `usuario_cpf` (não precisa): revogado em `PERMISSOES_DAS_TABELAS`
  (`papeis-regras.ts`), que vale em toda implantação, e na própria 0081.

### 6. Dados de teste
A semente, o treino e os testes usam **CPFs gerados** (`cpfFicticio`: começam com 9, dígitos verificadores certos). **Não
existe faixa de CPF reservada para teste**: um número gerado assim pode ser o de alguém de verdade. Por isso esses CPFs só
ficam em bancos de teste, treino ou desenvolvimento, nunca aparecem inteiros em lista ou registro e não são usados para
consultar nada fora do sistema. A semente dá sempre o mesmo CPF por cargo. Sem semente (os testes), o CPF vem do relógio
em milissegundos, um por milissegundo, a partir de 910000000 (longe da faixa da semente): não se repete numa rodada,
porque os testes geram um CPF de cada vez para cada banco (3ª rodada; antes era sorteado, com cerca de 0,1% de chance de
repetir e derrubar um teste com "Este CPF já é de..."). Os roteiros do treino têm uma lista curta de
CPFs de exemplo (`CPFS_DE_EXEMPLO`): o primeiro é o do passo; os outros, para quando outra pessoa já fez o roteiro no
mesmo treino.

### 7. O autor técnico da loja não vira pessoa
O `sistema.loja_online` (migração 0074) é o autor dos registros do pedido online, não uma pessoa. O domínio não mexe nele
(nem CPF, nem cargo, nem desligar, nem ver o CPF) e nenhum cadastro usa um usuário que comece com `sistema.`. O banco
garante o mesmo, até para o dono das tabelas: ele fica sempre desligado, sem senha, sem código da cozinha, sem segundo
fator e sem matrícula (`usuario_tecnico_nao_entra`); o login e o nome dele não mudam e a linha não se apaga
(`usuario_tecnico_guardado`); `usuario_perfil` e `usuario_cpf` recusam o técnico (`usuario_tecnico_sem_pessoa`). A loja
continua achando o autor técnico pela função `loja_autor_tecnico()`.

### 8. Login antigo só de números
Só números no campo de entrada é a matrícula. Um login antigo "N" igual à matrícula de outra pessoa faria as senhas
erradas do dono do login contarem para a outra (e bloquearem a outra). Escolha: a 0081 **renomeia** cada login só de
números para `antigo.N` (ou `antigo.N.<id>`, se esse já existir), com **registro na auditoria** (`renomear_login`, o
usuário de antes e o de depois). Depois, o banco recusa login só de números. A pessoa entra pela matrícula ou pelo usuário
novo, que a gestão vê na lista de Funcionários. A volta da 0081 devolve o usuário antigo (pelo registro) e registra a
volta.

**A volta da 0081 é recusada quando há CPF gravado** (o histórico do CPF não se apaga). A semente (`pnpm banco:semente`,
e portanto o `pnpm dev`) grava um CPF para cada pessoa de teste: num banco que recebeu a semente, `pnpm banco:reverter`
da 0081 é **sempre** recusado, com a mensagem "A 0081 não volta: há CPF de funcionário gravado". Isso é esperado, não é
defeito. Para voltar antes da 0081 em desenvolvimento, recrie o banco (ele é de teste) em vez de reverter. As migrações
que vieram depois (hoje a 0082) voltam antes dela, uma por vez. Em produção a volta já exige procedimento manual
(skill `migracao-segura`).

Descartado: **recusar a migração** quando houver login assim (mais "puro", mas trava a publicação inteira por um
detalhe que só se resolve mexendo no banco à mão, e o responsável não teria como resolver pela tela); **deixar como
estava** (o bloqueio por engano continuaria).

## Revisão do PR 320 (16/12/2026)
O revisor deu BLOQUEADO. O que mudou, achado por achado (testes em `matricula-revisao.teste.ts` e
`migracao-0081.teste.ts`, cada um conferido falhando sem a correção):
1. **ALTO, o técnico virava pessoa** (CPF no técnico e "volta" com senha e cargo): item 7, no domínio e no banco.
2. **MÉDIO, o CPF revelava pessoas de outra unidade**: a regra de alcance (cargo e unidade) vem antes de qualquer
   mensagem com nome, na volta e na correção; sem alcance, a resposta é genérica e a auditoria não guarda o alvo (item 4.4).
3. **MÉDIO, login só de números colidia com a matrícula**: item 8; só números é sempre a matrícula (item 2.1).
4. **MÉDIO, treino com CPFs ilegíveis**: o serviço `ferramentas` do treino recebe `ERP_CHAVE_SEGREDOS` (a chave do
   treino), o `scripts/treino.sh` define a chave antes da semente e o `scripts/treino.ts` recusa zerar ou semear sem a
   chave. Os roteiros do gerente e do administrador têm outros CPFs de exemplo para quando o primeiro já foi usado.
5. **Baixos:** auditoria da volta com `nomeAntes` e `loginAntes`; "Mostrar CPF" por POST com conferência de origem; a
   lista mascara pela regra de "Mostrar CPF"; o worker sem o CPF; comentários corrigidos (a volta da 0081 não garante a
   mesma matrícula; a rota do CPF vale também para o próprio, pela mesma regra); teste automático da 0081; texto honesto
   sobre os CPFs de teste (item 6); o teste de tela do CPF pendente não depende mais de outras pessoas criadas.

## 2ª rodada da revisão do PR 320 (16/12/2026)
O revisor deu BLOQUEADO de novo. O que mudou (testes em `matricula-revisao.teste.ts`, seção 6, e nos já existentes;
cada um conferido falhando sem a correção):
1. **ALTO, a gestão travava com um CPF recusado.** A recusa do CPF de quem não se alcança gravava a auditoria por outra
   conexão (`db`) **dentro** da transação que já tinha travado a linha da pessoa (FOR UPDATE). Quando a pessoa era quem
   agia (o gerente cadastrando alguém com o próprio CPF; o administrador corrigindo o próprio CPF com o do sócio ou com o
   de alguém de outra unidade), a auditoria esperava a linha de quem age (chave estrangeira) e a transação esperava a
   auditoria: espera sem fim, que o PostgreSQL não percebe (são duas conexões). Cada recusa ainda prendia duas
   conexões; 9 cliques esgotavam as 10 e o caixa e o login paravam. **Correção:** dentro da transação só se lança um aviso
   (`CpfDeQuemNaoAlcanca`); a transação é desfeita e só **depois** a recusa é registrada e respondida. Procurado no PR
   inteiro: só essas duas chamadas (na volta e na correção do CPF) gravavam por `db` com uma transação aberta; as outras
   recusas já são feitas antes de abrir a transação. Testes com limite de 5 s: o gerente com o próprio CPF (cadastro e
   volta), o administrador com o CPF do sócio e com o de outra unidade, e 9 recusas ao mesmo tempo com só 3 conexões
   (depois delas, a gestão responde e o caixa entra).
2. **BAIXO, o motivo da recusa dizia que tipo de pessoa é a dona do CPF:** motivo único `sem_alcance` (item 4.4), e o
   oráculo de existência registrado como limite aceito.
3. **BAIXO, um teste do técnico passaria sem o gatilho** (aceitava também a recusa do índice único do login): agora
   exige só a mensagem do gatilho.
4. **BAIXO, busca só de números:** registrado no item 1.4 (intencional).
5. **Junção da main** (migração 0082 e totens na decisão 0066): o teste da 0081 desfaz antes as migrações mais novas.

**Sugestão (não aplicada, precisa de decisão própria):** dar ao papel `erp_app` um `lock_timeout` e um
`idle_in_transaction_session_timeout`. Teria transformado esta espera sem fim num erro depois de alguns segundos. Não foi
feito aqui porque vale para o sistema inteiro (caixa, cozinha, loja, worker) e pode recusar operações longas legítimas; o
valor certo precisa ser medido e registrado numa decisão.

## 3ª rodada da revisão do PR 320 e junção da main com a 0080 (16/12/2026)
O revisor deu **APROVADO COM AJUSTES**, sem nada alto nem médio. O que mudou:
1. **Junção da main com o PR 328** ("Desconto de funcionário", migração 0080, decisão 0062), sem rebase. As duas
   funcionalidades ficaram inteiras:
   - cadastro (`usuarios.ts`): a pessoa nova sai com a matrícula, o CPF mascarado **e** a chave do desconto (lida pela
     mesma transação do cadastro, nunca por outra conexão); na volta (readmissão) também. Dar o cargo não mexe na chave
     (decisão 0062): quem volta e já tinha chave fica com ela como estava; quem não tinha (desligado antes da 0080) ganha o
     padrão do cadastro pelo gatilho do cargo. A gerência muda depois, se quiser. Essa regra é a **hipótese H11**
     (abaixo), que aguarda o "ok" do responsável;
   - lista de funcionários: matrícula e CPF mascarado (pela regra de alcance) **e** a chave de todos;
   - tela: coluna Matrícula, selo "CPF pendente" na ordem da Situação **e** coluna Desconto; na aba Dados da gaveta, a
     nota da matrícula, o CPF e a chave do desconto, nessa ordem;
   - permissões do banco (`PERMISSOES_DAS_TABELAS`): o worker sem o CPF **e** o histórico da chave só pelo gatilho; as
     funções da loja (`FUNCOES_DA_LOJA`) com a `loja_funcionario_da_conta` da 0062 (a 0081 não dá função nova à loja);
   - ensaio da homologação: as conferências das duas (a loja sem matrícula, CPF, sequência, chave e histórico); com o
     PR 333 (decisão 0067) juntado depois, a conferência do técnico da loja também deixou o `| grep -q` (regra nova do
     arquivo: com `pipefail`, o cano pode falhar com o resultado certo);
   - testes da 0062 que cadastravam gente sem CPF passaram a informar um CPF fictício (o CPF é obrigatório desde esta
     decisão); a matriz da API tem as rotas do CPF e a da chave.
   Conferido: num banco novo, 0080, 0081 e 0082 sobem nessa ordem, voltam (0082, 0081, 0080) e sobem de novo; no caso
   da homologação (0080 e 0082 já aplicadas, com uma chave mudada pela gerência), a 0081 entra depois, sem mexer na chave
   nem no histórico dela, e volta e sobe de novo; com CPF gravado a volta da 0081 é recusada. O teste da 0081 desfaz só o
   que veio depois dela (a 0082) e o da 0080 desfaz a 0082 e a 0081 antes dela.
2. **BAIXO, testes da auditoria pegavam "a última recusa" sem filtrar:** agora guardam o maior `id` da auditoria antes da
   ação e só aceitam uma recusa gravada depois dele (em todos os testes desse tipo de `matricula-revisao.teste.ts`).
3. **BAIXO, CPF de teste podia repetir:** `cpfFicticio()` sem semente vem do relógio (item 6). O número do processo com
   um contador não serviria: o sistema reaproveita o número do processo numa rodada longa (aqui o limite é 32768) e os
   scripts de dados das telas, que rodam como processo filho, herdariam o mesmo número de trabalhador do teste.
4. **Pendência para um PR próprio (não corrigida aqui):** ainda há auditoria gravada por `db` dentro de transação em
   `caixa-autorizacao.ts`, `caixa-fechamento.ts` e `pedidos.ts` (lista no cérebro). Cada recusa ali prende duas conexões;
   muitas ao mesmo tempo podem esgotar as conexões, como acontecia aqui na 2ª rodada.

## Revisão da junção com a 0080 (16/12/2026)
O revisor conferiu a junção da matrícula (0081/0063) com a chave "Desconto de funcionário" (0080/0062) e deu **APROVADO
COM AJUSTES**. O que mudou:
1. **MÉDIO, a chave na volta não tinha teste nem aprovação.** A regra não mudou (veja a H11). Agora:
   - teste contra o PostgreSQL real (`matricula-revisao.teste.ts`, bloco 7), com os 4 casos: o "não" dado pela gerência
     continua "não" e o histórico fica igual; sem linha da chave (desligada antes da 0080) volta com o padrão, origem
     "cadastro" e autor = quem trouxe de volta; sem linha e volta como contador fica "não"; com "sim" e volta como
     contador continua "sim" (e um contador novo, no mesmo teste, nasce com "não"). A pessoa sem linha é simulada
     tirando a linha com os gatilhos desligados só naquela transação, no banco de teste. Mutações que ficam vermelhas:
     a leitura da chave trocada por "não" fixo; a chave invertida só na resposta; a chave invertida no banco durante a
     volta; a previsão da confirmação errada (de três jeitos);
   - tela: a confirmação "Esta pessoa já trabalhou aqui… Trazer de volta" e o aviso de sucesso mostram "Desconto de
     funcionário: sim/não". Quem volta como contador com "sim" ganha um aviso curto: um contador novo nasce com "não", e
     a gerência pode desligar a chave na ficha da pessoa. A previsão vem do servidor, só para quem vê a chave na lista
     (`usuarios.ver`); hoje todo cargo que traz gente de volta (`usuarios.gerenciar`) tem `usuarios.ver`, e um teste
     trava isso. Só sócio investidor, administrador e sócio gerente dão o cargo de contador, e os três mudam a chave;
   - a regra virou a hipótese H11, para o responsável confirmar (respondida em 17/12/2026: veja a H11).
2. **BAIXO, o "caminho A5" da 0062 dizia que a reativação não existe.** Atualizado lá: a volta existe, passa pela regra
   do primeiro cargo, e o risco continua só com o direito TEMP, que a implantação não dá.
3. **BAIXO, CPF de teste com todos os dígitos iguais.** Pelo relógio, só 999999999 tem os 9 dígitos iguais. O ajuste
   antigo o trocava por 999999990, que o relógio também dá (podia repetir um CPF). Agora vira 909999999, fora da faixa do
   relógio e da semente, com teste (fica vermelho com o ajuste antigo).

## Hipóteses (aprovadas pelo responsável em 16/12/2026)
Hipóteses aprovadas pelo responsável em 16/12/2026 (resposta "ok" na página de andamento), inclusive a H4 revista (só
números é sempre a matrícula; usuário antigo só de números vira `antigo.N`) e a busca pela matrícula exata (item 1.4).

- **H1.** Matrícula com 4 dígitos e zeros à esquerda (0001); a partir de 10000, 5 dígitos.
- **H2.** Quem já existe ganha a matrícula na ordem em que foi cadastrado (o primeiro cadastrado é 0001).
- **H3.** A matrícula aparece para todos os cargos que veem funcionários, no alto da tela de cada pessoa, em Minha conta e
  na Auditoria. Em outros relatórios (Histórico de pedidos, Fechamentos) fica para depois, se o responsável quiser.
- **H4.** Só números no campo de entrada é sempre a matrícula. Login antigo só de números é renomeado para `antigo.N`
  (registrado na auditoria) e a pessoa entra pela matrícula ou pelo usuário novo. Usuário novo precisa de uma letra.
- **H5.** CPF guardado com resumo com chave (HMAC) e cifrado, com a chave do cofre. Se a chave mudar, os CPFs guardados
  ficam ilegíveis (a tela mostra "CPF ilegível" e pede para informar de novo), como já acontece com o segundo fator.
- **H6.** CPF obrigatório só no cadastro novo e na readmissão; os de antes ficam pendentes, com selo e aviso, sem
  bloquear nada.
- **H7.** Ver e mudar o CPF: quem cadastra funcionários e alcança a pessoa (dá todos os cargos dela e todos são da sua
  unidade), inclusive o próprio. O CPF inteiro só no "Mostrar CPF", registrado.
- **H8.** Na volta, a pessoa recomeça o código da cozinha e o segundo fator, e recebe só o cargo escolhido no cadastro
  novo (os de antes ficam no histórico).
- **H9.** A gestão pode informar o CPF de uma pessoa desligada (para ligar a volta).
- **H10.** "A gestão é avisada" = o aviso na própria gaveta do cadastro, antes de confirmar (não vai aviso no sino).

### Hipótese H11, respondida pelo responsável em 17/12/2026 (revisão da junção com a 0080, 16/12/2026)
- **H11 (como foi proposta).** Na volta, a chave "Desconto de funcionário" (decisão 0062) fica **como estava**: quem voltou
  não ganha nem perde o desconto por ter voltado. Quem não tem a chave (foi desligado antes da 0080) ganha o padrão do
  cadastro: "sim", menos o contador. **Caso que pede atenção:** quem tinha "sim" e volta como **contador externo**
  continua com "sim", mas um contador cadastrado agora nasce com "não". A tela avisa na hora da volta, e a gerência pode
  desligar a chave na ficha. A outra opção seria "quem volta como contador sempre fica com não", o que mudaria um valor
  escolhido antes.
- **Resposta do responsável (17/12/2026):** "o contador externo não tem desconto; é terceirizado". (Em 15/12 ele já tinha
  dito "o contador externo NÃO tem desconto".)
- **Como ficou (migração 0084; decisão 0062, item 9):** a regra virou absoluta: **quem tem o cargo de contador nunca tem
  o desconto, mesmo com outro cargo** (revisão do PR 343, 17/12/2026; a primeira versão dizia "SÓ o cargo de contador"),
  no caixa e na loja, seja qual for a chave gravada. Na volta como contador, a chave
  gravada **não é regravada**: a regra do banco (`funcionario_tem_desconto`) anula. Escolhido assim, e não "gravar não
  na volta", porque: (1) a mesma regra fecha também o outro caminho do furo (quem tinha contador e outro cargo, com "sim",
  e perde o outro cargo), que a volta não cobre; (2) gravar "não" com a origem "gerência" poria em nome de quem trouxe a
  pessoa de volta uma escolha que ninguém fez; (3) mantém a regra da 0062 de que dar ou tirar cargo não mexe na chave.
  O resto da H11 fica como proposto: quem volta com outro cargo volta com a chave como estava (inclusive um ex-contador
  com "sim" gravado, que volta a ter o desconto), e quem não tinha a chave ganha o padrão do cadastro. A confirmação "Esta
  pessoa já trabalhou aqui" diz "Desconto de funcionário: não (o contador externo não tem)." e o aviso "contador com sim"
  saiu da tela.

## Alternativas descartadas
- **CPF como login:** dado pessoal, previsível e que circula em papéis (pedido do responsável: o CPF não vira login).
- **Readmissão como cadastro novo com a mesma matrícula** (duas linhas com o mesmo número): a matrícula deixaria de ser
  a "cara" do id, e cada consulta teria de juntar as duas linhas. A mesma linha voltar mantém "uma pessoa, um número".
- **Resumo do CPF sem chave** (SHA-256 puro ou scrypt com sal guardado no banco, como o convênio): quem copiasse o banco
  testaria os cerca de 1 bilhão de CPFs (horas no SHA-256; anos no scrypt, mas com 80 ms por cadastro). Com a chave fora
  do banco, o resumo sozinho não revela nada.
- **CPF direto na linha do usuário:** a correção apagaria o anterior (RC-17) e a tabela própria fica fora de todos os
  papéis restritos por padrão.
- **Matrícula escolhida pela gestão:** o pedido é "gerado pelo sistema em sequência".

## Consequências
- Entrar fica mais fácil (o número da pessoa) sem perder nada da segurança: a senha, o limite por pessoa e o segundo
  fator são os mesmos.
- O cadastro de funcionário passa a pedir o CPF; os testes que criam pessoas passaram a mandar um CPF fictício.
- Riscos que ficam:
  - **a matrícula é sequencial e curta**: quem quiser pode tentar senhas em qualquer matrícula e bloquear a pessoa por 15
    minutos (já era assim com os logins previsíveis, como `caixa`; limite conhecido da 0011);
  - quem tem o banco e a chave do cofre lê os CPFs (como o segundo fator);
  - quem tinha login só de números e continuar digitando o número antigo está digitando uma matrícula (talvez de outra
    pessoa): a gestão precisa avisar essa pessoa do usuário novo (`antigo.N`) e da matrícula dela. Não há login assim na
    semente; na homologação, não foi possível conferir daqui (a sessão não alcança o servidor).
- Pendências: matrícula em outros relatórios (H3); CPF do cliente da loja (RC-21) pode usar o mesmo resumo com chave;
  o tempo limite de trava e de transação parada do `erp_app` (sugestão da 2ª rodada, acima).
- **Pendência de antes deste PR (não corrigida aqui):** `definirCodigo` (`packages/dominio/src/estacao.ts`), que define
  o código da cozinha de outra pessoa, confere só se quem age dá os cargos dela (`podeAtribuir`): **não usa a regra de
  alcance** (`semAlcance`) **nem confere a unidade**. Pela leitura do código (não testado aqui), um gerente de uma
  unidade conseguiria trocar o código de alguém da cozinha de outra unidade. Tratar em PR próprio, com a mesma regra de alcance.

## Critério de aceite e evidência
- `packages/dominio/testes/matricula-funcionario.teste.ts` (PostgreSQL real): entrar pela matrícula (com e sem zeros) e
  pelo usuário; senha errada pelos dois caminhos soma no mesmo limite (3 + 2 bloqueiam; rajada de 12 alternando: 5
  conferências); segundo fator pelos dois caminhos; matrícula dada pelo banco, única, imutável (nem o dono das tabelas
  muda; 20 cadastros simultâneos, 20 números); CPF obrigatório e válido; repetido em pessoa ativa recusado (no domínio,
  em paralelo e no banco); correção com histórico (sem apagar); pendente até informar; readmissão com a mesma matrícula
  (e o aviso antes); o gerente não traz de volta quem ele não pode mexer; o CPF não aparece em auditoria, console, lista
  (só mascarado) nem na tabela; supervisor sem CPF; `erp_loja` sem a coluna, a tabela e a sequência; visões do site e
  funções da loja sem matrícula nem CPF.
- `apps/gestao/testes/matricula-api.teste.ts`: os mesmos caminhos pela API (entrar, 429 alternando, lista por cargo,
  ver e informar o CPF por cargo com 403 registrado, 400 e 409 sem o número, readmissão 409 e depois 201).
- `apps/gestao/testes/matriz-api.teste.ts`: as rotas novas `POST /api/usuarios/[id]/cpf/ver` e
  `POST /api/usuarios/[id]/cpf`, cada cargo. `matricula-api.teste.ts`: "Mostrar CPF" por GET ou de outra origem não mostra
  nem grava auditoria.
- `packages/dominio/testes/matricula-revisao.teste.ts` (revisão do PR 320): o técnico não vira pessoa (domínio e banco;
  a loja continua achando o autor técnico); conta sem cargo não é alcançada; gerente de outra unidade recebe a resposta
  genérica (cadastro, volta e correção), sem alvo na auditoria; a lista mascara pela regra de "Mostrar CPF"; login só de
  números recusado pelo banco; treino recusa sem a chave, compose e `treino.sh` passam a chave; CPFs de exemplo válidos e
  fora da semente; `cpfFicticio()` sem semente não repete (300 seguidos, válidos, fora da semente); auditoria da volta com
  nome e usuário de antes; o worker sem o CPF. Seção 6 (2ª rodada): o CPF
  recusado não trava a gestão (limite de 5 s; gerente com o próprio CPF, administrador com o do sócio e com o de outra
  unidade, 9 recusas simultâneas com 3 conexões) e a auditoria grava `sem_alcance`. Seção 7 (revisão da junção, H11): os 4
  casos da chave na volta (desde a 0084: quem tinha "sim" e volta como contador fica sem o desconto, com a chave gravada
  igual; e o ex-contador com "sim" que volta com outro cargo volta com "sim"), a previsão da confirmação igual ao valor depois da volta e todo cargo que traz gente de volta
  com `usuarios.ver`; `cpfFicticio()` com o 999999999 do relógio.
- Telas: `apps/gestao/testes-tela/matricula.spec.ts` (entrar pela matrícula, alto da tela, conta e Minha conta;
  Funcionários com coluna, busca, novo com CPF, mascarado, Mostrar CPF, corrigir; CPF pendente nos 3 tamanhos; volta
  com a mesma matrícula no celular, com "Desconto de funcionário: sim" na confirmação e no sucesso; volta como contador
  de quem tinha "sim": "não (o contador externo não tem)", sem o aviso antigo, pela tela e pela API (migração 0084); supervisor sem CPF) e `cascas.spec.ts` (a matrícula ao lado do nome em
  toda tela).
- `infra/homologacao/ensaio-local.sh`: a loja não lê a matrícula nem o CPF nem usa a sequência; o técnico não ganha
  senha, cargo nem CPF e não muda de login; login só de números recusado; o worker não lê o CPF.
- `packages/banco/testes/migracao-0081.teste.ts` (executor de verdade, banco próprio): ida (renomeia os logins só de
  números, com registro; matrícula na ordem de cadastro), volta sem CPF (devolve os logins), ida de novo (numera de novo,
  sem buracos) e volta recusada com CPF gravado. Com a 0080 antes e a 0082 depois (3ª rodada): também conferidos num
  banco próprio a ordem 0080, 0081, 0082 (ida, volta e ida) e o caso da homologação (a 0081 chegando depois da 0082).
- `packages/dominio/testes/funcionario-desconto.teste.ts` e `apps/gestao/testes/desconto-funcionario-api.teste.ts`
  (da 0062): passam com o CPF obrigatório; a lista e o cadastro levam a chave junto com a matrícula e o CPF
  (`tabela-de-cargos.teste.ts`, `funcionarios.spec.ts`).
