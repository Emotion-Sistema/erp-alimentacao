# 0076: "Acompanhe" público sem conta

- Data: 26/12/2026
- Status: aceita (D1 a D8 da ideia 28 aprovadas pelo responsável em 26/12/2026, "tudo ok"; S4 aprovada em 26/12/2026,
  "Ok para tudo!"). Branch `feat/acompanhe-sem-conta`, migração **0158**. Revisor: superfície pública.
- Assunto da sessão: ideia 28 (senha para todo pedido), plano `cerebro/frentes/plano-senha-para-todos.md`, PR 7.

## Contexto
Fatos (lidos no código antes de construir):
- A senha do dia existe para o totem (0123) e para o app para retirar (0147); a do balcão está no PR 1 do plano (0155).
  A senha nasce no banco, por gatilho adiado, no COMMIT da liberação para a cozinha. Quem pediu nem sempre está na
  requisição que dá a senha (no totem e no app, é o aviso do provedor de pagamento).
- O link do pedido online (`/pedido/<segredo>`, decisões 0057 e 0068) mostra tudo do pedido (nome, itens, valores,
  endereço) e só existe para o pedido online. O balcão e o totem não tinham link nenhum.
- A posição na fila e a previsão já são calculadas pela estimativa da cozinha (`estimarRodadaNoCenario`, capacidade por
  quem entrou nos tablets, decisão 0065), por tipo de produção, no `loja-acompanhar.ts`.
- O QR no comprovante e no totem são os PRs 8 e 9 do plano (fora daqui).

## Decisão
1. **Página pública** `/acompanhe/<segredo>` na loja (o app que já serve o "Acompanhe" do pedido online), com a API
   `GET /api/loja/acompanhe/<segredo>`. Mostra **só**: a senha, a situação (Na fila, Preparando, Pronto, Entregue ou
   Cancelado), a posição ("Você é o próximo", "Você é o 4º", só na fila; D4: pela fila da cozinha por tipo de produção), o
   horário previsto de pronto e a hora da leitura. Nada de nome, itens, valores, telefone, mesa ou id interno: a resposta é
   uma lista fechada de campos (`CAMPOS_DO_ACOMPANHE`) e um teste confere.
2. **A conta é a mesma do link do app.** A posição e a previsão saem de `filaDoPedidoNaCozinha`, tirada de
   `acompanhamentoDoPedido` (sem mudar o resultado dele) e usada pelos dois. A situação vem de `lerEtapaDoPedido` (a mesma
   leitura das telas da cozinha, das retiradas e do fim do pedido). No pedido da loja (app ou totem), a previsão soma o prazo
   a mais da casa, como o link do app; no balcão, não. Nenhum estado novo; nada mexe em estoque, ticket, pagamento ou senha.
3. **O segredo do link.** Um por pedido, para sempre (`pedido_acompanhe`, chave = o pedido, só de inserção). Na primeira
   vez, o servidor sorteia um **sal** de 16 bytes; o segredo é o HMAC-SHA256 do pedido e do sal com uma chave do cofre (32
   bytes em base64url, 43 letras). O banco guarda **só o sal e o resumo SHA-256 do segredo**; o link não tem id.
   - **Chave própria** (decisão do coordenador na revisão do PR 627, 26/12/2026): `ERP_CHAVE_ACOMPANHE` (32 bytes em
     base64), só no cofre (na homologação e no treino, `segredos/erp.env` e `treino.env`, criadas pelo `atualizar.sh`, pelo
     `preparar-servidor.sh` e pelo `treino.sh`; na produção, antes do ar, pela skill `publicar`). A chave do uso sai dela com
     o rótulo `erp:acompanhe-link`. Fica **só com quem dá o link**: a gestão agora e o totem no PR 8. A loja só confere o
     resumo do segredo (SHA-256, sem chave) e **não a recebe** (o ensaio da homologação confere). Motivo: o totem vai precisar
     gerar o link, e a chave das entregas (que a loja e a gestão usam no código da entrega) não deve ir para o contêiner
     público do totem.
   - **Partida:** no ar, quem barra a falta é o compose: a variável é exigida (`${ERP_CHAVE_ACOMPANHE:?}`), e sem ela o
     próprio "compose up" recusa a gestão com o nome da variável. A gestão também confere ao ligar
     (`conferirChaveDoAcompanhe`, em `instrumentation.ts`): chave torta (sem 32 bytes em base64), não sobe; chave faltando
     (fora dos testes e do desenvolvimento), erro claro no registro e nenhum link (nunca o valor da chave na mensagem). Não
     recusar a partida pela chave faltando é de propósito: o ensaio do atualizador roda o código novo com o compose da versão
     anterior (que ainda não tem a variável), e a volta de versão tem de subir. Nos testes e no desenvolvimento, uma chave de
     mentira do código; nos testes de tela e do treino, um valor de teste no próprio arquivo de configuração.
   - Fora do kit de recuperação, de propósito: o servidor restaurado cria outra e só os links do dia deixam de abrir.
   - Quem tem a chave refaz o **mesmo** link a partir do sal: reimpressão do comprovante, reenvio à cozinha, a tela do totem
     perguntando de novo, dez pedidos de link ao mesmo tempo: sempre o mesmo, nunca dois. Uma cópia do banco sozinha não
     abre link nenhum.
   - **Onde nasce:** na primeira vez que o servidor pede o link do pedido (`linkDoAcompanhe`), depois que a senha existe.
     Não dá para nascer dentro do gatilho da senha: o banco não tem a chave (e não pode ter), e o segredo puro não fica
     guardado em lugar nenhum. Como o link é sempre o mesmo, a hora em que nasce não muda nada para o cliente. Quem chama
     (gestão no comprovante, totem na tela final) vem nos PRs 8 e 9 e confere quem pede.
   - Chave do cofre trocada depois de um link dado: o segredo refeito não abre; o servidor não devolve esse link (nulo, com
     um aviso no registro, uma vez). Os links de antes vencem no mesmo dia.
4. **Validade (D8)**, numa regra só no banco (`pedido_acompanhe_vale`), usada por quem dá e por quem lê: o pedido tem senha
   do dia; ainda é o dia da senha no **fuso da unidade** (a meia-noite seguinte; o fuso da sessão não conta); e, se o pedido
   acabou (fechado ou cancelado), faz menos de **2 h**. O que vier primeiro. Um pedido das 23h50 vale só até a meia-noite.
5. **"Não achei" é um só.** Segredo errado, fora do formato, vencido ou de pedido inexistente: 404 com o mesmo corpo e os
   mesmos cabeçalhos. Qualquer texto (cortado em 200 letras) vira resumo e passa pela **mesma** consulta no banco (a
   função estreita `acompanhe_do_link`), então o tempo do "não achei" não depende do formato nem de o pedido existir.
6. **Banco e permissões.** A loja não lê `pedido_acompanhe` nem `pedido_senha`: só a função `acompanhe_do_link(resumo)`
   (SECURITY DEFINER, caminho de busca fixo), que devolve o pedido, a unidade, a senha e o fim, e só com o link valendo. A
   versão com o instante (`acompanhe_do_link_em`) não é de nenhum papel (só os testes, como dono). A gestão grava o link
   (as permissões de sempre). O worker não tem acesso à tabela.
7. **Limite de requisições** (`LIMITES.acompanhe`, por minuto): **30 por segredo**, **600 por IP**, fusível geral de
   60.000. A página pergunta a cada **10 s** na fila ou preparando e a cada **15 s** no Pronto; para no Entregue e no
   Cancelado; aba escondida não pergunta; "muitas atualizações" espera 1 minuto; link que não vale para de perguntar.
   Dimensionamento: um aparelho faz no máximo 6 leituras por minuto; 30 por segredo = o mesmo link aberto em uns 5
   aparelhos (o QR lido por mais de uma pessoa). 600 por IP = uns 100 aparelhos atrás do mesmo IP (o Wi-Fi da loja e a rede
   do celular juntam muitos clientes num IP só). O segredo tem 256 bits: o limite não é contra adivinhar (impossível), é
   para o banco não virar alvo. A fila da cozinha (a leitura pesada) fica alguns segundos na memória da loja e serve todos
   os links juntos, como no link do app.

## Alternativas descartadas
- **Segredo sorteado e devolvido uma vez só** (sem chave): a reimpressão do comprovante e a tela do totem perguntando de
  novo ficariam sem o link, ou teriam de gerar outro link para o mesmo pedido.
- **Um link novo a cada pedido de link, com teto** (como o "Pagar" do app, `loja_pedido_link`): vários links para o mesmo
  pedido, contra o pedido de "não gerar dois em reenvio".
- **Guardar o segredo no banco** (cifrado ou não): fica no banco e nos backups; a regra é guardar só o resumo.
- **Reaproveitar a chave das entregas** (`ERP_CHAVE_ENTREGA`, com rótulo próprio; a primeira versão do PR 627): o totem
  precisaria dela para dar o link, e ela abriria o código das entregas no contêiner público do totem.
- **Mostrar o mesmo link do app** para o balcão e o totem: ele mostra nome, itens e valores (decisão 0068), e o QR vai num
  papel que fica na mesa.

## Consequências
- O balcão, o totem e o app ganham um link curto e público, só com a senha e a situação. O QR (PRs 8 e 9) só precisa
  chamar `linkDoAcompanhe` e montar `<endereço da loja>/acompanhe/<segredo>`.
- Um segredo a mais no cofre (homologação, treino e produção). Trocar a `ERP_CHAVE_ACOMPANHE` só faz os links do dia
  deixarem de abrir (o servidor não devolve um link que não abre).
- Quem tem o link vê a senha e a situação do pedido (é como ter o comprovante na mão). Nada mais.
- Reverter: volte o código; a tabela e as funções podem ficar. O `.down.sql` só volta em desenvolvimento e é recusado com
  algum link dado (RC-17).

## Critério de aceite e evidência
- `packages/dominio/testes/acompanhe.teste.ts` (PostgreSQL real, papel da loja): o mesmo segredo em dez chamadas ao mesmo
  tempo e depois de um reenvio; só sal e resumo no banco; sem senha, sem link; a lista fechada de campos; na fila,
  preparando, pronto, entregue e cancelado; "Você é o próximo" e "Você é o 2º" pela fila do tipo; a previsão do app igual à
  do link do app (com o prazo a mais); 2 h depois do fim e a meia-noite no fuso da unidade (não no da sessão); errado,
  vencido e inexistente dão o mesmo nulo; nada de baixa, ticket ou senha nova; as permissões.
- `apps/loja/testes/acompanhe-api.teste.ts`: a mesma resposta (status, corpo e cabeçalhos) para errado, fora do formato,
  vencido e inexistente; limite por segredo e por IP; o segredo fora da tabela dos limites; os limites contra a leitura da
  página.
- `packages/banco/testes/migracao-0158.teste.ts`: ida, volta e ida de novo; a volta recusada com link dado; as funções e as
  permissões; a validade direto na regra do banco.
- `apps/gestao/testes-tela/loja-acompanhe.spec.ts`: no celular e no computador, a página se atualiza sozinha da fila até o
  Entregue e para; link errado; leitor de tela.

## Adendo (27/12/2026): o QR na tela final do totem (plano da senha para todos, PR 8; A7; H1 a H7, HIPÓTESES para o "ok")
Construído na branch `feat/totem-qr-acompanhe` (migração **0170**). A tela final do totem mostra o QR "Acompanhe pelo celular" com
o link de verdade, `<loja>/acompanhe/<segredo>`: a mesma página da loja, só com a senha, a situação e a fila (nunca nome, itens ou
valores). A página de exemplo do próprio app do totem (`/acompanhe/<código>`) continua só na montagem de exemplo (404 na real,
revisão do PR 639, L6).
- **Servidor do totem:** rota própria `GET /api/totem/pagamento/<id>/acompanhe` (`apps/totem/servidor/rotas-acompanhe.ts`): começa
  por `exigirTotem`, sem cookie o mesmo limite por IP das outras rotas (`limitarSemTotem`), limite por aparelho; responde só
  `{ qrImagem }` (a imagem do QR do link, ou nulo). A regra fica em `packages/dominio/src/totem-acompanhe.ts`
  (`linkDoAcompanheNoTotem`), o mesmo segredo de `linkDoAcompanhe`.
- **Banco (0170):** a função estreita `totem_acompanhe_link(token, cobrança, sal, resumo)`, só do `erp_totem`: só a cobrança PAGA do
  próprio totem (pelo resumo do token do aparelho) e só enquanto o link vale (`pedido_acompanhe_vale`); devolve o pedido, o sal e o
  resumo, e grava o sal e o resumo na primeira vez. O papel do totem continua sem ler `pedido_acompanhe` e `pedido_senha`.
- **Tela:** a fonte real pergunta o QR uma vez, quando o pedido fica pago, e o põe em `comprovante.acompanharQr`; a tela final já
  mostra o cartão só com o QR de verdade (H200). Sem resposta em 3 s, a tela sai sem o QR: a senha espera pelo QR no máximo 3 s.

Hipóteses (para o "ok" do responsável):
- **H1 (o risco, e o lado escolhido)** O servidor do totem recebe a `ERP_CHAVE_ACOMPANHE` (a mesma da gestão, só no cofre; o compose
  exige no totem também), como esta decisão já previa. **Risco:** a chave fica num contêiner que atende o público (totem.<domínio>).
  **Por que é o lado mais seguro:** a chave sozinha não abre link nenhum, porque o segredo sai também do SAL de cada pedido, e o papel
  do totem só obtém o sal da cobrança PAGA do próprio totem, pela função estreita (o token do aparelho fica no cookie do aparelho; o
  servidor guarda só o resumo). Uma cópia do banco sozinha também não abre nada (não tem a chave). **O pior caso** é o servidor do
  totem invadido: um único servidor do totem atende TODOS os totens da unidade, e quem o invadir pode ver os pedidos pagos do dia de
  todos os totens que falarem com ele durante a invasão (os tokens dos aparelhos chegam nas requisições), só a senha, a situação, a
  posição na fila e a previsão (a página do Acompanhe; nunca nome, itens ou valores). **Descartadas:** o banco
  gerar o link (ele não tem, e não pode ter, a chave); pedir o link pronto à gestão (um canal interno novo para o aplicativo de mais
  poder, e uma credencial a mais no totem para falar com ela, que vazaria do mesmo jeito).
- **H2** Na primeira vez, o servidor do totem manda o sal e o resumo, e o banco não confere o segredo (não tem a chave). Um servidor do
  totem adulterado só conseguiria estragar o link dos PRÓPRIOS pedidos pagos (a gestão veria a chave "trocada" e não daria esse link);
  nunca o de outro totem ou de pedido não pago. Aceito.
- **H3** O QR só existe com o pedido pago e a senha do dia, pela regra única da validade (D8). Sem a chave, com a chave trocada, vencido,
  sem senha ou sem o endereço da loja: a tela final não mostra o cartão do Acompanhe.
- **H4** O endereço da loja é o do "Tenho o app" (`ENDERECO_DA_LOJA`, obrigatório na produção; fora dela, o do totem com `loja.`).
- **H5** Limite da rota: 10 por minuto por aparelho (a tela pergunta uma vez por pedido pago) e 1.200 somando todos os totens.
- **H6** A partida do totem confere a chave como a gestão: torta (sem 32 bytes em base64), o servidor não sobe; faltando, um erro claro
  no registro e a tela final sem o QR. O ensaio da homologação confere que o totem e a gestão receberam a chave e a loja não.
- **H7** O QR no **comprovante do balcão** fica para o PR 9 do plano ("Ticket da senha impresso no balcão"): hoje a gestão não tem
  comprovante da senha (nem mostra a senha do balcão, PR 2). Quando existir, ele só chama `linkDoAcompanhe(db, pedidoId)` (a gestão já
  tem a chave) e monta o mesmo QR.
