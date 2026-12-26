# 0075: Aparelho liberado pelo QR do sócio

- Data: 26/12/2026
- Status: aceita em parte. A ideia foi aprovada pelo responsável em 25/12/2026 (17h45), e as três perguntas do PR 574,
  em 26/12/2026 ("Tudo sim!"; veja "Respostas do responsável"). As outras hipóteses aguardam o ok dele.
- Assunto da sessão: segurança da entrada na gestão; PR 1 de 2 (banco, regras e API). As telas vêm no PR 2.

## Contexto
**Fato (palavras do responsável, 25/12/2026, 17h45; `cerebro/ideias-do-cliente.md`, classificada como núcleo, antes do ar):**
"Todo aparelho, para entrar na gestão, lê um QR. O QR vale 2 minutos, serve uma vez só e aparece na conta de um sócio, ou
de um administrador ou programador. Depois disso, o aparelho fica liberado até alguém revogar. Há uma lista dos aparelhos
em Configurações. Senha vazada sozinha não entra."

**Fato (o que já existia):** o "aparelho conhecido" do Portão 3 (decisão 0014, seção "Limites da gestão na internet";
migração 0130; PRs 467 e 524). Cada entrada certa grava no navegador um cookie assinado pelo servidor (`erp_aparelho`) e o
banco guarda só o resumo dele. Ele não dá acesso a nada: só decide qual contagem de senhas erradas vale. A tabela já tinha
"quem liberou" e a revogação, pensadas para esta ideia.

## Decisão
### 1. Como convive com o "aparelho conhecido"
- O aparelho liberado **é** um aparelho conhecido: o mesmo cookie assinado, a mesma tabela (`aparelho_conhecido`), com o
  nome, quem liberou, quando, por onde (QR, "este aparelho" ou terminal do servidor) e o navegador. Essas colunas nascem e
  não mudam.
- A liberação cria um aparelho **novo** (cookie sorteado na hora). O cookie que aquele navegador tinha antes, se era de um
  aparelho só conhecido, é revogado ("trocado pelo aparelho liberado nº X").
- Os limites do Portão 3 continuam iguais. O aparelho liberado conta como "aparelho da loja" desde a liberação (as
  tentativas contam pelo aparelho, não pelo endereço da loja).
- Quem é desligado e readmitido não tira a liberação do aparelho da loja (o cookie do aparelho liberado não é trocado).

### 2. O portão "Exigir aparelho liberado"
- Fica numa tabela só de inserção (`aparelho_portao`): cada mudança com autor, hora, motivo e quantas sessões caíram.
- **Ligado:** a entrada com usuário e senha num aparelho não liberado é recusada **antes** de ler quem é e de conferir a
  senha (H9). A mesma resposta para todos: "Este aparelho ainda não está liberado...".
- **Ligar** só de um aparelho liberado (quem liga não se tranca para fora). Ao ligar, as sessões abertas em aparelhos não
  liberados acabam na hora.
- **Desligar** pede o motivo e **o código do aplicativo autenticador de novo, na hora**, e manda aviso urgente aos sócios,
  ao administrador e ao programador (decisão da sessão principal, 26/12/2026).
- A sessão guarda de que aparelho veio (`aparelho_id`, gravado ao nascer e nunca mudado) e em que aparelho liberado ela está
  (`aparelho_liberado_id`, marcado uma vez: ao nascer ou por "Liberar este aparelho" e por ligar o portão). O banco não
  deixa reescrever nenhum dos dois (revisão do PR 574, L5). A entrada confere o aparelho de novo dentro da transação, com as
  travas do portão e da linha do aparelho: ligar o portão ou revogar o aparelho no meio de uma entrada não deixa sessão
  aberta.
- A situação pública do aparelho (a tela de entrada) só diz se o portão está ligado a quem já é conhecido (sessão válida
  ou cookie de um aparelho do banco); a um estranho, a resposta tem o mesmo formato, sem essa informação (L8).

### 3. O QR
- Código de 10 caracteres sem 0, O, 1, I nem L (o mesmo alfabeto do totem), mostrado no QR e em texto, para o computador
  sem câmera digitar (H3). O QR abre `<gestão>/liberar-aparelho#ABCDE-FGHJK`: o código vai depois do `#`, que o navegador
  não manda ao servidor nem a outros sites.
- O banco guarda só o HMAC do código (chave dos segredos). Ele põe a hora e o prazo (2 minutos; 10 pelo terminal do
  servidor). Ele não deixa usar duas vezes, usar vencido nem mudar nada depois. Nada se apaga.
- Um QR aberto por pessoa: gerar outro encerra o anterior. A pessoa também pode cancelar o QR. No máximo 20 QR por hora
  por pessoa.
- **Leitura** (o aparelho novo, sem sessão): limite de 20 por minuto por endereço antes de ler o corpo. Depois, 10 erros a
  cada 10 minutos e 30 por dia, contados por aparelho da loja ou, sem ele, por endereço. Só os erros contam.
- A linha do QR é travada na leitura: com dois aparelhos lendo ao mesmo tempo, só o primeiro libera.
- O aparelho que já está liberado e lê de novo recebe o mesmo aparelho, sem gastar QR (idempotente).
- Quem gerou o QR precisa ainda poder liberar na hora da leitura. Se foi desligado ou perdeu o cargo nesses 2 minutos, o
  QR não serve.

### 4. Telas (PR 2)
1. **Na conta do sócio** (Minha conta ou Configurações, Aparelhos), botão "Liberar um aparelho novo": a pessoa dá o nome
   (ex.: Tablet do caixa) e vê o QR com o código em texto e a contagem de 2 minutos. Há "Cancelar" e "Gerar outro".
2. **No aparelho novo**, a página `/liberar-aparelho` lê o código do endereço (depois do `#`) e libera. Sem câmera, a tela
   de entrada mostra "Este aparelho não está liberado" e um campo para digitar o código.
3. **Configurações, Aparelhos**: a lista dos liberados (nome, quem liberou e quando, última entrada e de quem, sessões
   abertas, "este aparelho"), "Revogar" com o motivo, os revogados embaixo e a chave "Exigir aparelho liberado".
   Em preparação, há também o botão "Liberar este aparelho".

Como ficou no PR 2 (telas):
- "Liberar um aparelho novo" está em Minha conta (só para quem tem `aparelhos.liberar`) e no alto da lista de
  Configurações, Aparelhos. Os dois abrem a mesma gaveta (`apps/gestao/app/LiberarAparelhoNovo.tsx`).
- A tela de entrada tem o botão "Tenho um código de liberação", sempre visível: a situação pública não diz a um estranho
  se o portão está ligado. Quando a entrada é recusada porque o aparelho não está liberado, o campo do código abre
  sozinho. O mesmo campo (`liberar-aparelho/CodigoDeLiberacao.tsx`) serve à página `/liberar-aparelho` (sem casca; linha
  71 do inventário da decisão 0042), que tira o código do endereço logo que o lê.
- Configurações, Aparelhos é uma seção nova de Configurações (não é uma página nova). Desligar o portão pede, no próprio
  bloco, o motivo e o código do aplicativo autenticador. Revogar pede o motivo; no próprio aparelho, o aviso diz que a
  sessão acaba, e a tela volta para a entrada.
- Teste de tela: `apps/gestao/testes-tela/aparelhos.spec.ts`, com fotos nos 3 tamanhos.

### 5. Primeira instalação (H4, H5)
O portão nasce **desligado** ("em preparação"): até um sócio ligar, nada muda para ninguém. A ordem é:
1. O sócio entra no celular dele (senha e segundo fator) e toca em "Liberar este aparelho". Só funciona em preparação: o
   celular não lê a própria tela.
2. Ele libera, com o QR, cada aparelho da loja e o de cada pessoa que entra pelo próprio celular.
3. Ele liga "Exigir aparelho liberado".

Na produção, o sistema vai ao ar com o portão **ligado** (aprovado em 26/12/2026; a conferência entra na skill
`publicar`).

### 6. Aparelhos da loja (H7)
- Cada aparelho (o computador do caixa, os tablets e celulares de atendimento, o celular de quem entra pelo próprio)
  precisa de um QR, uma vez. Depois, qualquer pessoa da equipe entra nele com o próprio usuário e senha (a liberação é do
  aparelho, não da pessoa; H1).
- A liberação vale para aquele navegador. Outro navegador, aba anônima ou "limpar dados" pede um QR novo.
- Os tablets da cozinha (estações) e os totens continuam com o cadastro próprio. Para cadastrar uma estação, a pessoa
  entra no tablet, e o tablet precisa estar liberado. As estações que já existem seguem funcionando. Revogar um aparelho
  não desliga a estação cadastrada nele: ela é desligada na tela Estações.

### 7. Quem pode (H2)
- `aparelhos.liberar` (gerar o QR e, em preparação, liberar o próprio aparelho) e `aparelhos.gerenciar` (ver a lista,
  revogar e ligar ou desligar o portão): sócio investidor, sócio gerente, administrador e programador.
- O gerente (não sócio) não tem nenhuma das duas.
- Sempre com a sessão da própria pessoa: o tablet da cozinha não gera QR.
- **Quarentena** (decisão da sessão principal, 26/12/2026; ampliada na rodada 2 da revisão do PR 574, L-b): QUALQUER
  conta com `aparelhos.liberar` ou `aparelhos.gerenciar` (sócio investidor, sócio gerente, administrador, programador)
  cujo cargo ativo foi dado há menos de 24 horas (ERP_QUARENTENA_SOCIO_HORAS, as mesmas horas das decisões 0011, H5 e
  H7) não gera QR, não revoga aparelho e não desliga o portão. A conta criada há menos de 24 horas ganhou o cargo junto e
  também fica de fora. O cargo sem autor (primeiro acesso pelo terminal, dados fictícios) não tem quarentena.
- **Revogar** (revisão do PR 574, L3): com o portão ligado, o último aparelho liberado em que entra alguém que pode liberar
  não é revogado; a mensagem aponta o caminho (liberar outro aparelho antes, entrar por outro aparelho liberado da loja,
  como um tablet, e revogar por lá, desligar o portão ou `erp liberar-aparelho`). Conta como "aparelho de quem libera" o
  aparelho liberado e não revogado em que alguém que libera tem uma sessão que ainda vale ou entrou nos últimos 30 dias
  (ou que ele mesmo liberou, sem QR, nos últimos 30 dias); a entrada de meses atrás não conta (rodada 2, L-a).
  Revogar o aparelho em que a própria pessoa está pede uma confirmação a mais.

### 8. Auditoria e avisos (RC-17, H10)
- Tudo vai para a auditoria com autor, hora e endereço: gerar, cancelar, ler (certo ou errado, com o motivo), liberar,
  revogar e ligar ou desligar.
- A leitura certa fica em nome de quem gerou o QR. O código que não existe vai até 20 vezes a cada 10 minutos por origem.
  O QR de verdade recusado (usado, vencido, trocado) vai sempre.
- Cada liberação avisa os sócios, o administrador (decisão da sessão principal, 26/12/2026) e o programador no sino, com quem liberou, o nome do aparelho e a hora. O aviso é urgente
  quando a liberação veio do terminal do servidor. Revogar gera um aviso informativo; desligar o portão, um aviso urgente.
- Nada se apaga. Revogado não volta: para usar o aparelho de novo, lê-se outro QR, e ele aparece na lista como outro
  aparelho.

### 9. Sem nenhum aparelho liberado (H6)
`erp liberar-aparelho <login>` no terminal do servidor. Ele mostra um código de 10 minutos em nome de quem pode liberar.
O código é digitado no campo do código de liberação da tela de entrada do aparelho, ou em `/liberar-aparelho` (seção 4,
item 2); não no "Liberar este aparelho", que pede sessão. Fica na auditoria, sem autor (o terminal), e os sócios recebem
um aviso urgente. A CI confere o comando (`infra/homologacao/conferir-liberar-aparelho.sh`).

### 10. Endurecimentos decididos pela sessão principal (26/12/2026, revisão do PR 574; reversíveis)
- (a) Desligar o portão exige confirmar de novo o segundo fator na hora e gera aviso urgente aos sócios, ao administrador
  e ao programador.
- (b) A quarentena de 24 h de sócio investidor e programador novos também vale para gerar QR, revogar aparelho e desligar o
  portão.
- (c) O administrador também recebe os avisos de liberação no sino.
- O endereço que o QR abre é o configurado no servidor (`ENDERECO_DA_GESTAO`, no compose da homologação e do treino); sem
  ele (desenvolvimento), o endereço que o navegador pediu (L8). Torto (sem http ou https, com caminho, usuário ou senha),
  a gestão não sobe, com o erro no log (rodada 2, L-c). **O compose de produção deve declarar `ENDERECO_DA_GESTAO` como
  obrigatória.**
- Travas: a linha da pessoa é travada com FOR NO KEY UPDATE, e não FOR UPDATE, antes da trava do QR dela (rodada 2, B1): a
  leitura do QR grava o aparelho e a auditoria em nome de quem gerou (FOR KEY SHARE na linha da pessoa), e FOR UPDATE fazia
  impasse com "Gerar outro" e "Cancelar". Teste de corrida com várias voltas.

### Respostas do responsável (26/12/2026, "Tudo sim!")
1. **APROVADO:** motoboys e funcionários que entram pelo próprio celular precisam, uma vez, de um sócio por perto para
   ler o QR (item 6).
2. **APROVADO (H2):** o gerente (não sócio) não gera QR nem revoga. Só os sócios, o administrador e o programador.
3. **APROVADO (H4):** "Exigir aparelho liberado" nasce desligado e é ligado na homologação quando as telas ficarem
   prontas (PR 2). O sistema vai ao ar já com ele ligado; a conferência entra na skill `publicar` (o coordenador cuida).

### Hipóteses (a confirmar pelo responsável, menos H2 e H4, aprovadas em 26/12/2026)
- **H1.** A liberação é do aparelho, não da pessoa: no tablet liberado, toda a equipe entra com o próprio usuário e senha.
- **H2 (APROVADA em 26/12/2026).** Geram o QR e revogam: os dois sócios, o administrador e o programador. O gerente
  (não sócio), não.
- **H3.** O QR mostra também o código em texto, para o computador sem câmera.
- **H4 (APROVADA em 26/12/2026).** O portão nasce desligado e um sócio liga quando os aparelhos estiverem liberados (na
  homologação, quando as telas ficarem prontas; na produção, vai ao ar ligado). Ligar derruba as sessões de aparelhos
  não liberados.
- **H5.** Em preparação, o sócio libera o próprio aparelho sem QR ("Liberar este aparelho").
- **H6.** Sem nenhum aparelho liberado, `erp liberar-aparelho <login>` no servidor.
- **H7.** As estações da cozinha e os totens seguem com o cadastro próprio.
- **H8.** Revogar derruba na hora as sessões abertas no aparelho; revogado não volta.
- **H9.** Com o portão ligado, o aparelho não liberado é recusado antes de conferir a senha: não se sabe se a senha
  estava certa, e um estranho não consegue travar ninguém.
- **H10.** Cada liberação avisa os sócios, o administrador e o programador no sino.
- **H11.** Quem gera o QR dá o nome do aparelho (2 a 40 letras).
- **H12.** Qualquer erro na leitura recebe a mesma mensagem (vencido, usado, trocado, errado); o motivo fica na auditoria.
- **H13.** O aparelho liberado não vence com o tempo. Mas o navegador guarda o cookie por até 400 dias depois da última
  entrada: o aparelho parado mais que isso pede um QR novo.

## Alternativas descartadas
- **O aparelho novo mostra o QR e o sócio lê com o celular dele** (como o WhatsApp no computador). Não é o que o
  responsável pediu, e o computador do caixa teria de mostrar o QR e esperar a resposta.
- **Liberação por pessoa** (cada um libera o próprio aparelho): o tablet da loja precisaria de um QR por funcionário.
- **Portão ligado desde a migração.** A homologação recebe a `main` sozinha: sem as telas (PR 2), ninguém entraria.
- **Conferir a senha antes de recusar o aparelho**, para avisar que uma senha vazou: daria a um estranho um jeito de
  testar senhas sem trava e gastaria processador. Fica a auditoria das recusas.
- **Guardar o código com sal, como o totem:** com o HMAC, o banco acha o QR pelo índice, sem percorrer os abertos, e
  quem lê o banco sem a chave não descobre o código.

## Consequências
- Senha vazada sozinha não entra: falta o aparelho liberado, e o QR só sai da conta de um sócio, na frente dele.
- O que fica de risco: alguém que convença um sócio a mandar foto do QR (ele vale 2 minutos, e o aviso no sino mostra a
  liberação na hora). Também quem pega na mão um aparelho já liberado e sabe a senha de alguém: nesse caso, revogar o
  aparelho derruba a sessão na hora.
- Muda a rotina da loja: cada aparelho novo precisa de um sócio por perto uma vez (aprovado em 26/12/2026).
- Custo: uma consulta a mais em cada entrada e uma coluna a mais na sessão.

## Critério de aceite e evidência
- `packages/banco/testes/migracao-0145.teste.ts`: ida, volta e ida; os gatilhos (hora e prazo do banco, uso uma vez,
  vencido, nada se apaga); as permissões dos papéis; a volta recusada com dados.
- `packages/dominio/testes/aparelho-liberado.teste.ts` (papel `erp_app`): QR vencido, trocado e cancelado; QR lido ao
  mesmo tempo por 5 aparelhos (só 1 libera); leitura repetida; cargo sem permissão (todos os cargos); tablet da cozinha;
  quem gerou desligado; limite de erros; revogar; lista sem dado interno; terminal do servidor; portão ligado (senha certa
  em aparelho não liberado não entra, sem contar erro nem abrir sessão); e as corridas da entrada com o portão e com a
  revogação.
- `apps/gestao/testes/aparelho-liberado-api.teste.ts`: o caminho inteiro pela API e a leitura pública (limite por minuto,
  corpo grande, outro site).
- `apps/gestao/testes/matriz-api.teste.ts`: as 8 rotas novas, cada cargo.
- 👉 Depois do PR 2: o responsável libera o celular dele na homologação, libera um segundo aparelho com o QR, liga o portão
  e confere que um terceiro aparelho não entra só com a senha.
