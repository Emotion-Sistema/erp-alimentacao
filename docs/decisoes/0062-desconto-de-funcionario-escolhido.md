# 0062: desconto de funcionário escolhido a dedo pela gerência (uma chave no cadastro)

- Data: 16/12/2026
- Status: proposta. Está na branch `feat/desconto-funcionario-escolhido` (migração **0080**; sem PR ainda, por instrução).
  A regra vem do responsável (15/12/2026, ideia 19 do cliente); as hipóteses H1 a H6 aguardam o "ok".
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

> tem o desconto = cadastro ativo + algum cargo vigente + não é o autor técnico da loja + chave "sim".

O percentual continua o mesmo de antes (Configurações, só sócio investidor e administrador; decisão 0038).

### 2. Quem muda
- Ação nova na matriz, **`funcionarios.desconto`**: **sócio investidor, administrador e sócio gerente** (os códigos `dono`,
  `administrador` e `gerente_geral`). O gerente (não sócio), o financeiro e os outros cargos não mudam (veem só para
  ler). Conferida em cada chamada (`exigir`), na rota `POST /api/usuarios/[id]/desconto`.
- **Ninguém muda a própria chave** (nem pela API nem direto no banco: o gatilho recusa). A de quem foi desligado também não
  muda, e a do autor técnico da loja nunca fica "sim".
- Só gente que tem ou teve cargo na unidade de quem muda (como a lista de funcionários).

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
  percentual de hoje sobre os produtos e a entrega. Assim nem uma loja comprometida grava o desconto de quem está com "não".

### 4. A corrida com o "Pagar" da loja (documentada)
A função `loja_funcionario_da_conta` trava a chave da pessoa para leitura (`FOR SHARE`) até o fim da transação de quem a
chamou. No "Pagar", a conferência acontece dentro da transação do pedido. Então:
- **desligar depois da conferência:** o desligar **espera** o pedido terminar; **o pedido em andamento usa o valor do
  momento da conferência** (sai com o desconto) e o próximo pedido já sai sem;
- **desligar antes de a conferência terminar:** o "Pagar" espera o desligar, vê "não" e recusa com "O total mudou"
  (a pessoa viu o total com desconto); nada é gravado.
O mesmo vale no caixa (a chave travada dentro da transação do desconto). O pedido pago fica como foi feito: nada muda
depois (histórico imutável).

### 5. Sócios e administrador no caixa (H9 da 0061, respondida: quem decide é a chave)
Com a chave "sim", eles também têm o desconto no caixa. Como a senha sozinha nunca basta para eles (0041, item 6), no
caixa digitam **a senha e o código de 6 números do aplicativo autenticador** (o mesmo que usam para entrar; um código não
serve duas vezes; 5 erros bloqueiam por 15 minutos, como ao entrar). Os outros cargos deixam o campo em branco. A **conta
de funcionário** (pagar "na conta") continua sem sócios e administrador: não foi pedido.

### 6. Valor inicial e padrão (resposta do responsável)
- **Migração 0080:** "sim" para quem está ativo e tem algum cargo vigente que não seja o de contador; quem só tem o cargo de
  contador, quem não tem cargo vigente, o desligado e o usuário técnico "Loja online (sistema)" ficam "não". A origem fica
  "migracao", sem autor.
- **Quem entra depois:** ao receber o **primeiro** cargo, a mesma regra ("sim", menos o contador), com a origem "cadastro" e o
  autor de quem deu o cargo (H2). Dar ou tirar cargo depois não mexe na chave.

### 7. Tudo registrado (RC-17)
- Cada mudança pela gerência vai para `funcionario_desconto_chave_mudanca` (de que valor para que valor, quem e quando),
  **gravada pelo próprio banco** na mesma transação; essa tabela só aceita inserção. A chave não se apaga.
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

## Hipóteses para o "ok" do responsável
- **H1.** "Gerente geral" no pedido foi lido como o cargo de código `gerente_geral` (hoje chamado "Sócio gerente"). Quem
  muda: sócio investidor, administrador e sócio gerente. O **Gerente (não sócio)** só vê. Se a ideia era incluir o Gerente,
  é uma linha na matriz.
- **H2.** Quem entra depois da migração começa com o mesmo padrão ("sim", menos o contador), sem esperar um sócio.
- **H3.** Ninguém muda a própria chave (como os próprios cargos).
- **H4.** Desligar a chave não encerra o vínculo da loja (só é ignorado); ligar de novo devolve sem código novo.
- **H5.** No caixa, sócios e administrador usam a senha mais o código do autenticador. A conta de funcionário continua sem eles.
- **H6.** O pedido em andamento usa o valor do momento da conferência (item 4).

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
- Uma tabela da chave, uma de histórico, quatro funções e três gatilhos (migração 0080, reversível; a volta recusa com
  mudança gravada ou tentativa "sem_desconto").
- A matrícula (0081/0063) mexe na mesma tela: quem entrar depois junta a main.
- Riscos: um desligar pode esperar alguns instantes um "Pagar" em andamento (a transação do pedido é curta); o código do
  autenticador do sócio gasto no caixa não serve para entrar nos mesmos 30 segundos.

## Critério de aceite e evidência
- `packages/dominio/testes/funcionario-desconto.teste.ts` (PostgreSQL real): o padrão (sim, menos contador; o técnico
  nunca); cada cargo da matriz pelo domínio, com o histórico e a auditoria; a própria chave, o desligado, corpo inválido,
  nada se apaga; **caixa** com "não" recusa e ligar devolve; sócio no caixa com o código do autenticador (sem ele, não; o
  código não serve duas vezes); **loja** com "não" e o vínculo ligado: sem desconto, o vínculo fica e ligar devolve sem
  código novo; com "não", não se gera o código e o código de antes dá "sem_desconto"; o banco recusa o pedido online com o
  desconto de quem está com "não" (pelo papel da loja) e acima do percentual; o `erp_loja` não lê nem grava a chave;
  **corrida** no "Pagar" nos dois sentidos; **migração**: valor inicial, ida, volta e ida num banco próprio, e a volta
  recusada com mudança gravada. Cada teste falhou com a mudança desfeita (conferido mudança a mudança).
- `apps/gestao/testes/desconto-funcionario-api.teste.ts`: cada cargo pela API (200 e a chave muda com o histórico; 403, a
  chave igual e a recusa na auditoria); a própria chave 403; 401 sem sessão. `matriz-api.teste.ts` e `matriz.teste.ts`.
- Os testes da loja e do código (`loja-codigo-funcionario`, `cliente-conta`, `loja-papel`) e o `ensaio-local.sh` (o
  `erp_loja` não lê nem grava a chave; executa a função nova).
- Telas: `funcionarios.spec.ts` (coluna, selo, interruptor do sócio gerente, só leitura do gerente e do supervisor, a
  própria pessoa, celular) e `cascas.spec.ts`.
