# 0063: matrícula do funcionário (entrar por ela) e CPF no cadastro

- Data: 16/12/2026
- Status: proposta. Branch `feat/matricula-funcionario` (migração **0081**; sem PR ainda, por instrução). Ideia 18 do
  responsável, versão menor **aprovada em 15/12/2026**. As hipóteses H1 a H10 aguardam o "ok".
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
- Migração livre conferida: **0081** (a 0080 e a decisão 0062 são da obra paralela do "Desconto de funcionário").

Hipóteses (para o "ok"): H1 a H10, abaixo.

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

### 2. Entrar pela matrícula
1. O campo da entrada virou **"Matrícula ou usuário"**. O que tem só números (1 a 9) é a matrícula, com ou sem os zeros da
   frente; com qualquer letra, é o usuário. Se ninguém tem aquela matrícula, o número é tentado como usuário (um login
   antigo só de números continua entrando) (H4). Usuário novo precisa de pelo menos uma letra.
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
   "Mostrar CPF", que fica na auditoria (quem viu e quando, sem o número). A lista nem recebe o CPF inteiro.
6. **Quem vê e muda o CPF:** só quem cadastra funcionários (`usuarios.gerenciar`) e dá todos os cargos da pessoa (a mesma
   regra de mexer nos cargos; o gerente não vê o CPF dos sócios). O próprio CPF, pela mesma regra (o sócio investidor
   informa o dele; o gerente não informa o dele) (H7). Quem só vê funcionários (supervisor) **não recebe nada do CPF**.
   Sem ação nova na matriz.
7. O CPF **não vira login** em lugar nenhum.

### 4. Readmissão (o CPF é o vínculo)
1. Cadastro novo com o CPF de uma **pessoa ativa**: recusado ("Este CPF já é de Fulano (matrícula 0003), que está
   ativo(a).").
2. Com o CPF de uma **pessoa desligada**: a gestão **é avisada de que a pessoa já existe** ("Esta pessoa já trabalhou
   aqui: Fulano, matrícula 0007, desligada em 01/12/2026") e confirma com "Trazer de volta". Aí a **mesma linha** volta:
   mesma matrícula e o histórico dela; ficam o nome, o usuário, a senha e o cargo do cadastro novo; os cargos de antes
   viram histórico (com quem tirou); o código da cozinha, o segundo fator e os bloqueios recomeçam (H8).
3. Quem traz de volta precisa poder mexer nos cargos que ela tinha (o gerente não traz de volta um financeiro), como no
   desligar. A recusa fica na auditoria.
4. **O CPF não vira consulta de quem é quem:** o nome e a matrícula da dona do CPF só aparecem na recusa para quem pode
   mexer nela; para os outros, "Este CPF já está no cadastro de outra pessoa".
5. A volta fica na auditoria (`readmitir`, com a matrícula, a data do desligamento e os cargos de antes). A data do
   desligamento sai da linha da pessoa, mas continua na auditoria do desligamento.
6. Quem foi desligado antes desta mudança não tem CPF: a gestão pode informar o CPF na pessoa desligada, e a volta passa a
   achar a matrícula dela. Sem isso, a pessoa volta como cadastro novo (H9).

### 5. Fora da loja e do site
- O papel da loja (`erp_loja`) continua lendo da equipe só id, nome e ativo: **não lê** a coluna `matricula`, a tabela
  `usuario_cpf` nem a sequência (sem uso: não gasta número). As visões do site e as funções que a loja executa não devolvem
  matrícula nem CPF (testado; o ensaio da homologação confere).

### 6. Dados de teste
A semente, o treino e os testes usam **CPFs fictícios gerados** (`cpfFicticio`: começam com 9, dígitos verificadores
certos; nunca o CPF de uma pessoa). A semente dá sempre o mesmo CPF por cargo.

## Hipóteses para o "ok" do responsável
- **H1.** Matrícula com 4 dígitos e zeros à esquerda (0001); a partir de 10000, 5 dígitos.
- **H2.** Quem já existe ganha a matrícula na ordem em que foi cadastrado (o primeiro cadastrado é 0001).
- **H3.** A matrícula aparece para todos os cargos que veem funcionários, no alto da tela de cada pessoa, em Minha conta e
  na Auditoria. Em outros relatórios (Histórico de pedidos, Fechamentos) fica para depois, se o responsável quiser.
- **H4.** Só números no campo de entrada é matrícula; se não existir, tenta como usuário antigo só de números. Usuário
  novo precisa de uma letra.
- **H5.** CPF guardado com resumo com chave (HMAC) e cifrado, com a chave do cofre. Se a chave mudar, os CPFs guardados
  ficam ilegíveis (a tela mostra "CPF ilegível" e pede para informar de novo), como já acontece com o segundo fator.
- **H6.** CPF obrigatório só no cadastro novo e na readmissão; os de antes ficam pendentes, com selo e aviso, sem
  bloquear nada.
- **H7.** Ver e mudar o CPF: quem cadastra funcionários e dá todos os cargos da pessoa, inclusive o próprio. O CPF inteiro
  só no "Mostrar CPF", registrado.
- **H8.** Na volta, a pessoa recomeça o código da cozinha e o segundo fator, e recebe só o cargo escolhido no cadastro
  novo (os de antes ficam no histórico).
- **H9.** A gestão pode informar o CPF de uma pessoa desligada (para ligar a volta).
- **H10.** "A gestão é avisada" = o aviso na própria gaveta do cadastro, antes de confirmar (não vai aviso no sino).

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
  - um login antigo só de números que bate com a matrícula de outra pessoa entra como a dona da matrícula (o dono do login
    entra pela própria matrícula). Hoje não há login assim na semente; na homologação, a migração não muda nada disso.
- Pendências: matrícula em outros relatórios (H3); CPF do cliente da loja (RC-21) pode usar o mesmo resumo com chave.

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
- `apps/gestao/testes/matriz-api.teste.ts`: as rotas novas `GET`/`POST /api/usuarios/[id]/cpf`, cada cargo.
- Telas: `apps/gestao/testes-tela/matricula.spec.ts` (entrar pela matrícula, alto da tela, conta e Minha conta;
  Funcionários com coluna, busca, novo com CPF, mascarado, Mostrar CPF, corrigir; CPF pendente nos 3 tamanhos; volta
  com a mesma matrícula no celular; supervisor sem CPF) e `cascas.spec.ts` (a matrícula ao lado do nome em toda tela).
- `infra/homologacao/ensaio-local.sh`: a loja não lê a matrícula nem o CPF nem usa a sequência.
- Migração 0081: ida, volta e ida; a volta recusa com CPF gravado.
