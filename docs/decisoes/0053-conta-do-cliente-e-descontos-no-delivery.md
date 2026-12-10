# 0053: conta do cliente, descontos no delivery e aplicativo instalável (E26 parte 2)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e26-loja-parte2`; hipóteses H1 a H20 aguardam o "ok")
- Revisão de 10/12/2026: o revisor bloqueou a primeira versão (o CPF ou o código bastavam para ligar qualquer conta ao
  convênio e tirar o vínculo da dona de verdade; a busca pelo CPF dizia onde a pessoa trabalha). Os itens 6, 7, 12 a 16
  e as hipóteses H13 a H20 são dessa revisão.
- Assunto da sessão: E26 parte 2, o cliente e os descontos (RC-08, RC-21, RC-13 §3a, decisão 0047; continua a 0051)

## Contexto
Fatos:
- A parte 1 da E26 (decisão 0051) fez a loja online e o carrinho com a conta feita no servidor, sem pagamento. Nada da
  E26 cria pedido, ticket, reserva ou baixa: o pedido online só entra no fluxo do RC-01 na E27, depois da confirmação
  autenticada do provedor de pagamento.
- O RC-08 pede identificação leve (nome e telefone), conta opcional, dados mínimos com consentimento e exclusão a pedido,
  o desconto de funcionário no delivery (RC-13 §3a: 15% sobre produtos + frete, sem acumular, vale o maior) e o
  aplicativo instalável com o cardápio em cache sem conexão.
- O RC-21 decidiu (19/11/2026): login **sem senha**, com **código de 6 números por e-mail**; o celular é opcional; a
  conta do Clube (CPF, CEP, nascimento, alergias) vem logo depois da E26.
- Nenhum serviço de e-mail ou SMS está contratado, e nenhum pode ser inventado. O Pix (decisão 0043) já tem o modelo de
  porta + simulador que só liga em ambiente de teste.
- A decisão 0047 deixou pronto o encaixe do convênio no delivery (`foraDaRegra(..., "delivery")`).

## Decisão
1. **Conta opcional, sem senha.** A pessoa digita o e-mail, recebe um código de 6 números (vale 10 minutos, 5
   tentativas limitadas por e-mail e IP, item 12; no máximo 5 códigos por e-mail em uma hora e 10 por dia; um código
   novo **não** derruba o anterior, que vale até vencer: quem pede dois códigos seguidos pode usar qualquer um) e entra. Na primeira vez:
   nome, telefone e o aceite (texto e versão guardados com a hora). A resposta de "mandar o código" é a mesma com ou sem
   conta (ninguém descobre quem tem conta). O aparelho fica logado por 90 dias (segredo num cookie HttpOnly,
   SameSite=Lax; no banco, só o resumo). Entrar numa conta encerra a sessão que o aparelho já tinha. "Sair deste aparelho", "Sair de todos os aparelhos" e "Apagar a minha conta" na
   própria conta (`/entrar`, que virou "Sua conta").
2. **Envio do código: porta e simulador** (`cliente-codigo-envio.ts`), como no Pix. O simulador não manda nada: a loja
   mostra o código na tela com o aviso "Ambiente de teste". Ele só liga onde o simulador do Pix liga (testes,
   desenvolvimento, homologação e treino) e é recusado com `ERP_AMBIENTE=producao`; a trava
   `infra/conferir-sem-simulador.sh` também recusa `ERP_CODIGO_ENVIO=simulador` na configuração de produção. Sem envio
   ligado, a loja diz que a conta não está disponível e o cliente pede como convidado. **O envio de verdade é pendência.**
3. **Convidado (identificação leve):** sem conta, o pedido pede nome e telefone (o servidor confere o formato; sem eles,
   o pedido não fecha). Nesta etapa eles ficam só no aparelho do cliente; vão para o servidor com o pedido pago (E27).
4. **Dados mínimos (LGPD).** A conta guarda só nome, e-mail, telefone, o último endereço e o último carrinho. Nada de CPF
   na conta (o CPF do convênio é conferido pelo resumo da 0047 e não fica na conta).
   - **Exclusão a pedido:** apaga de verdade nome, e-mail, telefone, endereço, carrinho, os vínculos com funcionário e
     convênio (pedidos, decisões e fins) e os códigos de entrada, e as chaves de limite feitas do e-mail ou da conta;
     encerra todos os aparelhos. No aparelho, o carrinho e o endereço guardados no navegador também são limpos. Fica só o que não identifica a pessoa: o número e a
     data da conta, a hora da exclusão, os aceites (versão e hora) e os eventos (o tipo e a hora, sem o dado). É a
     exceção ao "nada se apaga" do RC-17 prevista no RC-21 §5a. Depois, o mesmo e-mail pode criar uma conta nova, do zero.
     O banco só aceita apagar as tabelas dos vínculos dentro da transação da exclusão (marca `erp.exclusao_lgpd`); fora
     dela, o gatilho recusa. O papel `erp_app` ganhou DELETE só nessas tabelas.
   - **Sem resumo que volte à pessoa (no lugar de HMAC, limpeza curta e determinística):** os códigos de entrada são
     apagados um dia depois de criados (a cada pedido de código); as contagens de tentativas (`limite_tentativa`) com mais
     de 2 dias são apagadas a cada nova tentativa; as chaves de limite feitas do resumo do e-mail ou do número da conta
     somem na exclusão (as do minuto, `limite_publico`, também). A auditoria das tentativas de ligar o funcionário guarda
     o login tentado e o motivo, **sem o número da conta**.
   - **Cópias de segurança:** o que foi apagado ainda existe nas cópias de segurança até elas vencerem, cerca de **4
     semanas** (retenção da E22). Uma restauração antes disso traria a conta de volta: quem restaura refaz as exclusões
     registradas em `cliente_conta_fim` depois da data da cópia (entra no roteiro de restauração).
   - **Quem na gestão vê o telefone (e o nome e o e-mail): ninguém nesta etapa.** A gestão (seção Loja online) mostra só
     quantas contas existem. O telefone vai para quem prepara e entrega junto com o pedido pago (E27 a E29), com permissão
     própria a decidir. A auditoria não guarda dado de cliente.
5. **"Pedir de novo"** (O19): logado, o último carrinho e o endereço ficam na conta (guardados a cada revisão que deu
   certo); "Pedir de novo" traz o carrinho para o aparelho, e o endereço preenche o carrinho vazio. Na E27/E28, com
   pedidos pagos, entra o histórico de pedidos.
6. **Desconto de funcionário no delivery (RC-13 §3a):** o funcionário liga a conta de cliente ao cadastro dele **uma
   vez**, com o usuário e a senha do sistema. Precisa estar ativo e com cargo; sócios e administrador ainda não usam
   (decisão 0038). Uma conta por funcionário (trava por funcionário: duas contas ao mesmo tempo não ligam as duas).
   - **Limites próprios da loja, contados antes de conferir a senha:** por login tentado 3 por hora e 6 por dia; por
     conta 5 em 10 minutos e 10 por dia; por IP 20 por dia. A loja confere a senha por conta própria e **não mexe no
     contador de erros do login da gestão**: errar na loja nunca bloqueia o funcionário no sistema.
   - **Uma mensagem só para qualquer falha** ("Não deu para ligar o desconto de funcionário com estes dados."): não diz
     se o login existe, se a senha errou, se o cargo não usa ou se já há outra conta ligada.
   - **Risco que fica:** a loja continua sendo um jeito de testar a senha de um login, limitado a 3 por hora e 6 por dia;
     e quem souber um login pode gastar esses 6 do dia e impedir aquele funcionário de ligar a conta pela loja até o dia
     seguinte (não afeta o login no sistema).
   - **Desligar vira registro:** grava quem e quando (o cliente, ou a gestão); nada se apaga fora da exclusão LGPD. O desconto é o percentual de hoje (`funcionario_desconto_config`, 15%) **sobre produtos + entrega**, com
   o mesmo arredondamento do caixa (meio centavo para cima). Desligado do cadastro, perde na hora, sozinho.
7. **Convênio no delivery (decisão 0047), com aprovação da gestão.** A pessoa **pede** o vínculo pelo **CPF ou pelo
   código** da lista (o modo "nome na lista" não serve a distância). A busca passa só pelos convênios vigentes que têm o
   canal delivery e roda fora da transação (o resumo do CPF é lento de propósito); nada do que foi digitado é guardado.
   - **O pedido nasce pendente.** Sem desconto, sem fatura, e a empresa não aparece para o cliente até alguém com
     `convenios.gerenciar` aprovar na gestão (Convênios, seção "Pedidos de vínculo da loja online"). A seção mostra a
     pessoa da lista, a empresa e o e-mail **mascarado** da conta (ex.: `ma***@exemplo.com`), para confirmar com a
     pessoa que foi ela que pediu. Aprovar, recusar e desfazer ficam com autor e hora (auditoria e tabelas só de inserção).
   - **A dona de verdade nunca perde o vínculo para outro.** Se já há uma conta aprovada para aquela pessoa, o pedido
     novo também fica pendente, e a gestão só aprova depois de desfazer o anterior. Não existe "já ligado a outra conta".
   - **Resposta sempre igual:** achou, não achou, já ligado ou pendente, a loja responde "Pedido enviado: a loja vai
     confirmar com a empresa. O desconto aparece quando for aprovado." Toda tentativa conta (achou ou não): por conta 5
     em 10 minutos e 10 por dia; por IP 30 por dia; no máximo 5 pedidos abertos por conta (passou disso, a resposta é a
     mesma e nada é gravado). O pedido que não achou ninguém fica gravado sem pessoa (a conta vê "aguardando" do mesmo
     jeito) e some da conta em 30 dias, como qualquer pendente.
   - **Mesmo CPF em dois convênios:** um pedido para cada convênio que achou a pessoa; cada um é aprovado à parte; com
     vários aprovados, vale o maior desconto do momento (o mesmo "vale o maior" do item 8).
   - **Desligar e desfazer viram registro:** o cliente desliga (ou desiste do pedido) e a gestão desfaz; fica quem e
     quando.
   - O desconto segue a regra de agora (dia, horário, canal, categorias) sobre os produtos do convênio. **O limite do convênio e a fatura da empresa ficam
   para a E27** (são da transação do pedido): a revisão avisa.
8. **Não acumula: vale o maior.** A revisão calcula o desconto de funcionário e o do convênio e aplica só o maior (pelo
   pedido inteiro), dizendo qual venceu. Convidado não tem desconto. O frete grátis e o pedido mínimo são calculados
   **antes** do desconto (sobre o subtotal cheio), como na parte 1.
9. **Aplicativo instalável e cardápio sem conexão:** um service worker (`/sw.js`, feito pelo servidor da loja em
   `apps/loja/app/sw.js/route.ts`) guarda só o que é público e igual para todos (a página do cardápio, os arquivos dela
   e a resposta do cardápio), sempre "primeiro a rede". **A versão do cache muda a cada build** (`ERP_VERSAO` + a hora do
   build) e, ao ativar, o service worker apaga os caches antigos da loja. Nada da conta, da revisão nem do pedido entra
   no cache (o teste de tela confere a lista do cache). Sem conexão, o cardápio guardado aparece com o aviso "dá para ver o cardápio guardado, mas não para pedir". No
   cardápio, o convite para instalar (Android: botão Instalar; iPhone: o passo a passo). O atalho abre no cardápio.
10. **Banco, migração 0070** (a 0069 está reservada para o CMS do site): `cliente_conta`, `cliente_conta_fim`,
    `cliente_aceite` e `cliente_evento` (só inserção, sem dado pessoal); `cliente_dados` (os dados pessoais, os únicos;
    apagados na exclusão); `cliente_codigo` e `cliente_sessao` (só resumos); `cliente_funcionario` +
    `cliente_funcionario_fim` e `cliente_convenio_pedido` + `cliente_convenio_decisao` + `cliente_convenio_fim` (os
    vínculos, só inserção; apagados só na exclusão); `limite_tentativa` (contagem por janela de 10 minutos, hora ou dia,
    reservada antes do trabalho). O e-mail é único pelo banco.
11. **Rotas públicas novas:** `GET /api/loja/conta` e `POST /api/loja/conta/<ação>` (código, entrar, dados, guardar,
    sair, sair de todos, apagar, ligar e desligar funcionário e convênio). Todo POST exige o cabeçalho Origin da própria
    loja; limite por IP (IPv6 pela faixa /64; IPv4 escrito como IPv6 conta como o IPv4), por e-mail (3 códigos e 10
    entradas por minuto), por aparelho (o segredo da sessão; antes chamado "por conta") e um fusível geral **contado por
    último** (quem passou do próprio limite não gasta o fusível de todos; vale também para a loja da parte 1); corpo
    pequeno; sem cache; sem detalhe técnico. A rota do convênio tem fusível geral baixo (120 por minuto), porque cada
    pedido faz o resumo lento do CPF.
12. **Entrar pelo código, além do minuto:** por e-mail e IP 5 tentativas por hora; por e-mail 30 por hora (somando todos
    os IPs). **Risco que fica:** quem tem muitos IPs pode gastar as 30 da hora de um e-mail e impedir aquela pessoa de
    entrar por até uma hora (a conta não é tomada: o código tem 6 números e cada tentativa conta).
13. **Aceite versão 2026-12-10:** o texto cita os vínculos (funcionário; convênio só depois de a loja confirmar com a
    empresa), o que fica depois de apagar (só o registro, sem identificar a pessoa) e traz o link da política de
    privacidade (`/privacidade` do site, CMS da E25.4). Um teste prende o texto à versão: mudar o texto sem mudar a versão
    falha.
14. **Texto do convidado:** "Não guardamos seu nome e telefone: eles ficam só neste aparelho, para o pedido."
15. **Quem vê o e-mail mascarado:** só quem tem `convenios.gerenciar`, e só nos pedidos que acharam uma pessoa da lista.
16. **Papel do banco:** `erp_app` com DELETE só nas tabelas da exclusão e em `limite_tentativa` (`packages/banco/src/papeis.ts`). A revisão do
    pedido usa a conta do aparelho, e a memória curta da revisão separa por conta (o desconto de uma conta nunca aparece
    para outra).

## Hipóteses para o "ok" do responsável
- **H1.** Login sem senha pelo código no e-mail (RC-21 §6), com o envio de verdade como pendência; até lá, conta só na
  homologação e no treino (simulador). Na produção, sem envio ligado, só convidado.
- **H2.** Na conta: nome, e-mail e telefone obrigatórios (o telefone é o da identificação leve do RC-08). Trocar o e-mail:
  apague a conta e crie outra (trocar contato com código novo fica para o Clube).
- **H3.** Código: 6 números, 10 minutos, 5 por hora e 10 por dia por e-mail; o anterior vale até vencer. Entrar: 5 por
  hora por e-mail e IP, 30 por hora por e-mail. Aparelho logado por 90 dias.
- **H4.** Convidado: nome e telefone só no aparelho até o pedido pago (E27).
- **H5.** Ninguém na gestão vê os dados do cliente na E26; a gestão vê só o número de contas.
- **H6.** Limites por minuto da conta: ver 120 por IP; código 10 por IP e 3 por e-mail; entrar 30 por IP e 10 por e-mail;
  mudar 60 por IP e por conta; ligar funcionário ou convênio 10 por IP e por conta; fusíveis gerais bem acima do pico.
- **H7.** Funcionário liga a conta com o usuário e a senha do sistema (o RC-08 fala em "código pessoal": no sistema, é
  o login de cada um, como no caixa, decisão 0038), com os limites próprios da loja do item 6.
- **H8.** Desconto de funcionário no delivery sobre produtos + entrega; convênio só sobre os produtos do convênio; vale
  o maior pelo pedido inteiro.
- **H9.** Convênio no delivery só por CPF ou código (não pelo nome), e só nos convênios que marcaram o canal delivery.
- **H10.** O carrinho e o endereço da conta são o "pedir de novo" da E26; o histórico de pedidos vem com o pedido pago.
- **H11.** O aplicativo guarda só o cardápio (público) para ver sem conexão; nada da conta nem do pedido.
- **H12.** Texto do aceite (versão 2026-12-10) provisório, a revisar com o jurídico (RC-21 §6).
- **H13.** Vínculo do convênio pela loja nasce pendente e a gestão aprova, recusa ou desfaz (no lugar de ligar na hora).
- **H14.** Resposta única ao pedir o convênio; a empresa só aparece depois de aprovada; limites 5 em 10 minutos e 10 por
  dia por conta, 30 por dia por IP, 5 pedidos abertos por conta; pendente vence em 30 dias.
- **H15.** Mesmo CPF em dois convênios: um pedido para cada; aprovados os dois, vale o maior.
- **H16.** Funcionário pela loja: 3 por hora e 6 por dia por login, 5 em 10 minutos e 10 por dia por conta, 20 por dia
  por IP; mensagem única; não mexe no contador do login da gestão.
- **H17.** Rota do convênio com fusível geral de 120 por minuto.
- **H18.** Limpeza curta (códigos em 1 dia, contagens em 2 dias, chaves do e-mail na exclusão) no lugar de HMAC.
- **H19.** Dados apagados ficam nas cópias de segurança por cerca de 4 semanas (E22); quem restaura refaz as exclusões.
- **H20.** O e-mail mascarado aparece para `convenios.gerenciar` nos pedidos de vínculo.

## Pendências
- **Envio de verdade do código** (serviço de e-mail, chave no cofre): o responsável escolhe; nada contratado sem ele.
- **E27:** o limite do convênio e a fatura da empresa na transação do pedido; o nome e o telefone do convidado e da conta
  vão com o pedido pago; quem vê o telefone para entregar (permissão própria).
- Clube (logo depois da E26): CPF criptografado, CEP, nascimento, alergias, pontos (RC-21 §2 e §5a).
- Pedido de exclusão por outro canal (o cliente que perdeu o e-mail): ferramenta na gestão para o encarregado de dados.
- Roteiro de restauração (E22): refazer as exclusões de `cliente_conta_fim` posteriores à cópia restaurada.

## Alternativas descartadas
- **SMS ou e-mail de um serviço escolhido agora:** seria serviço pago sem contrato (regra do projeto).
- **Senha:** o RC-21 decidiu sem senha.
- **Guardar o histórico das mudanças de nome e telefone:** guardaria dado pessoal antigo para sempre; o evento sem o
  dado atende o "toda mudança fica registrada" do RC-21.
- **Mostrar a lista de clientes na gestão:** o RC-21 pede números totais, sem lista, salvo autorização do dono.
- **Convênio escolhendo a empresa numa lista pública:** mostraria a qualquer um quais empresas têm convênio; o documento
  basta.
- **Convênio ligado na hora pelo CPF (primeira versão):** qualquer um com o CPF de outra pessoa pegaria o desconto e
  tiraria o vínculo da dona; e a resposta dizia onde a pessoa trabalha.
- **HMAC nas chaves de limite e nos códigos:** exigiria mais um segredo no cofre; apagar cedo e na exclusão resolve.
- **Conferir a senha do funcionário pelo login da gestão:** erros na loja bloqueariam o funcionário no sistema.

## Critério de aceite e evidência
- `packages/dominio/testes/cliente-conta.teste.ts` (PostgreSQL real): texto do aceite preso à versão; código anterior
  vale; 5 por hora e 10 por dia; força bruta do código **em paralelo** (mesmo IP: 5; muitos IPs: 30 por hora no e-mail);
  entrar encerra a sessão anterior; funcionário com mensagem única, sem mexer no contador da gestão, limite por login
  antes de conferir, desligar vira registro (DELETE recusado); convênio com resposta igual, pendente sem desconto,
  aprovar, recusar (cargo sem permissão recusado), a dona de verdade com desfazer, pelo código, o mesmo CPF em dois
  convênios, 20 pedidos em paralelo param em 5; exclusão sem vínculos, chaves e auditoria ligada à conta. Também: código
  e cadastro (sem aceite não cria; o código
  não é gasto antes do cadastro), resposta igual com ou sem conta, 5 erros bloqueiam, vencido e anterior não entram, 5
  códigos por hora, formatos; endereço e carrinho guardados (preço no carrinho recusado), eventos sem o dado; sair e
  sair de todos; **exclusão: varredura do banco inteiro (todas as tabelas, inclusive a auditoria) sem o nome, o e-mail, o
  telefone e a rua**, e o que fica (número, fim, aceite, eventos); a gestão só com o número; funcionário (15% sobre
  produtos + entrega, desligado perde, sócio recusado, 5 erros bloqueiam, um por conta); convênio (CPF errado conta
  tentativa, categorias, fora do canal delivery não acha, vale o maior com o de funcionário); convidado sem nome e
  telefone não fecha; o simulador nunca em produção.
- `apps/gestao/testes/dados-do-cliente.teste.ts`: **cada cargo**, todas as leituras da gestão, a busca e a auditoria:
  nenhuma traz o telefone, o e-mail, o nome ou a rua do cliente.
- `apps/loja/testes/conta-api.teste.ts`: cookie HttpOnly e SameSite, Origin obrigatório, limite por e-mail, a memória da
  revisão não mistura contas, apagar pela API, sem envio ligado, IPv4 escrito como IPv6, a ordem dos limites, a
  resposta do convênio. `apps/loja/testes/loja-online-api.teste.ts`: um IP sozinho não gasta o limite geral.
  `apps/loja/testes/service-worker.teste.ts`: versão por build, limpeza dos caches antigos, só GET do cardápio.
- `apps/gestao/testes-tela/loja-conta.spec.ts`: a conta em 390, 1280 e 1440, claro e escuro (criar pelo código, pedir
  de novo, apagar), o desconto de funcionário no resumo e o cardápio sem conexão (o cache só com o cardápio e os
  arquivos, numa versão só). `apps/gestao/testes-tela/convenios.spec.ts`: pedidos de vínculo (aguardando com o e-mail
  mascarado, aprovar, recusar, desfazer com autor).
