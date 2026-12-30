# 0053: conta do cliente, descontos no delivery e aplicativo instalável (E26 parte 2)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e26-loja-parte2`; hipóteses H1 a H24 aguardam o "ok")
- Revisões de 10/12/2026:
  - **Primeira revisão (bloqueou a primeira versão).** O CPF ou o código bastavam para ligar qualquer conta ao convênio e
    tirar o vínculo da dona de verdade, e a busca pelo CPF dizia onde a pessoa trabalha. Os itens 6, 7 e 12 a 16 e as
    hipóteses H13 a H20 vêm dessa revisão.
  - **Segunda revisão (aprovou com ajustes).** Entraram:
    - o código sorteado por pedido de vínculo;
    - o teto que só conta pedidos achados;
    - o código ligado ao aparelho que o pediu;
    - a limpeza no worker;
    - o teste dos papéis.
    São os itens 7, 12, 16 e 17 e as hipóteses H21 a H24.
- Assunto da sessão: E26 parte 2, o cliente e os descontos (RC-08, RC-21, RC-13 §3a, decisão 0047; continua a 0051)

## Contexto
Fatos:
- A parte 1 da E26 (decisão 0051) fez a loja online e o carrinho, com a conta calculada no servidor e sem pagamento.
  Nada da E26 cria pedido, ticket, reserva ou baixa: o pedido online só entra no fluxo do RC-01 na E27, depois da
  confirmação autenticada do provedor de pagamento.
- O RC-08 pede:
  - identificação leve (nome e telefone);
  - conta opcional;
  - dados mínimos, com consentimento e exclusão a pedido;
  - o desconto de funcionário no delivery (RC-13 §3a: 15% sobre produtos + frete, sem acumular, vale o maior);
  - o aplicativo instalável, com o cardápio em cache sem conexão.
- O RC-21 decidiu (19/11/2026) login **sem senha**, com **código de 6 números por e-mail**. O celular é opcional. A conta
  do Clube (CPF, CEP, nascimento, alergias) vem logo depois da E26.
- Nenhum serviço de e-mail ou SMS está contratado, e nenhum pode ser inventado. O Pix (decisão 0043) já tem o modelo de
  porta + simulador que só liga em ambiente de teste.
- A decisão 0047 deixou pronto o encaixe do convênio no delivery (`foraDaRegra(..., "delivery")`).

## Decisão
1. **Conta opcional, sem senha.**
   - A pessoa digita o e-mail, recebe um código de 6 números e entra.
   - O código vale 10 minutos. Para o mesmo e-mail, no máximo 5 códigos por hora e 10 por dia.
   - Só os **2 últimos** códigos servem. Um código novo não derruba o anterior: quem pede dois seguidos pode usar
     qualquer um dos dois. As tentativas de entrar seguem o item 12.
   - Na primeira vez: nome, telefone e o aceite (texto e versão guardados com a hora).
   - A resposta de "mandar o código" é a mesma com ou sem conta: ninguém descobre quem tem conta.
   - O aparelho fica logado por 90 dias: um segredo num cookie HttpOnly, SameSite=Lax; no banco, só o resumo.
   - Entrar numa conta encerra a sessão que o aparelho já tinha.
   - "Sair deste aparelho", "Sair de todos os aparelhos" e "Apagar a minha conta" ficam na própria conta (`/entrar`, que
     virou "Sua conta").
2. **Envio do código: porta e simulador** (`cliente-codigo-envio.ts`), como no Pix.
   - O simulador não manda nada: a loja mostra o código na tela com o aviso "Ambiente de teste".
   - Ele só liga onde o simulador do Pix liga (testes, desenvolvimento, homologação e treino) e é recusado com
     `ERP_AMBIENTE=producao`. A trava `infra/conferir-sem-simulador.sh` também recusa `ERP_CODIGO_ENVIO=simulador` na
     configuração de produção.
   - Sem envio ligado, a loja diz que a conta não está disponível e o cliente pede como convidado.
   - **O envio de verdade é pendência.**
3. **Convidado (identificação leve):** sem conta, o pedido pede nome e telefone. O servidor confere o formato, e sem
   eles o pedido não fecha. Nesta etapa eles ficam só no aparelho do cliente; vão para o servidor com o pedido pago (E27).
4. **Dados mínimos (LGPD).** A conta guarda só nome, e-mail, telefone, o último endereço e o último carrinho. Nada de CPF
   na conta: o CPF do convênio é conferido pelo resumo da 0047 e não fica guardado.
   - **Exclusão a pedido.**
     - Apaga de verdade:
       - nome, e-mail, telefone, endereço e carrinho;
       - os vínculos com funcionário e convênio (pedidos, decisões e fins);
       - os códigos de entrada;
       - as chaves de limite feitas do e-mail ou da conta.
     - Encerra todos os aparelhos. No aparelho, o carrinho e o endereço guardados no navegador também são limpos.
     - Fica só o que não identifica a pessoa:
       - o número e a data da conta;
       - a hora da exclusão;
       - os aceites (versão e hora);
       - os eventos (o tipo e a hora, sem o dado).
     - É a exceção ao "nada se apaga" do RC-17, prevista no RC-21 §5a. Depois, o mesmo e-mail pode criar uma conta nova,
       do zero.
   - **Quem pode apagar no banco.**
     - O papel `erp_app` tem DELETE só nas tabelas da exclusão e nos contadores. Não tem DELETE nos eventos, nos aceites,
       na conta nem no fim dela.
     - Nos vínculos, além disso, o gatilho só aceita apagar dentro da transação da exclusão, que liga a chave
       `erp.exclusao_lgpd`.
     - **Essa chave protege contra engano** (um DELETE errado no código ou na mão), **não contra um aplicativo
       invadido**: quem controla o `erp_app` pode ligar a chave na própria transação. A proteção contra invasão é o
       resto: os papéis, os segredos no cofre e as cópias de segurança.
   - **Sem resumo que volte à pessoa.** No lugar de HMAC, uma limpeza curta e certa:
     - os códigos de entrada são apagados um dia depois de criados;
     - as contagens de tentativas (`limite_tentativa`) com mais de 2 dias são apagadas;
     - quem faz isso é uma tarefa do **worker, a cada hora (e ao subir)**, mesmo sem nenhum movimento na loja; a loja
       também limpa quando alguém pede um código ou tenta algo;
     - as chaves de limite feitas do resumo do e-mail ou do número da conta somem na exclusão (as do minuto,
       `limite_publico`, também);
     - a auditoria das tentativas de ligar o funcionário guarda o login tentado e o motivo, **sem o número da conta**.
   - **Cópias de segurança.** O que foi apagado ainda existe nas cópias de segurança até elas vencerem, cerca de **4
     semanas** (retenção da E22). Uma restauração antes disso traria a conta de volta. Por isso, quem restaura refaz as
     exclusões registradas em `cliente_conta_fim` depois da data da cópia (entra no roteiro de restauração).
   - **Quem na gestão vê o telefone (e o nome e o e-mail): ninguém nesta etapa.**
     - A gestão (seção Loja online) mostra só quantas contas existem.
     - O telefone vai para quem prepara e entrega junto com o pedido pago (E27 a E29), com permissão própria ainda a
       decidir.
     - A auditoria não guarda dado de cliente.
5. **"Pedir de novo"** (O19).
   - Logado, o último carrinho e o endereço ficam na conta, guardados a cada revisão que deu certo.
   - "Pedir de novo" traz o carrinho para o aparelho, e o endereço preenche o carrinho vazio.
   - Na E27/E28, com pedidos pagos, entra o histórico de pedidos.
6. **Desconto de funcionário no delivery (RC-13 §3a).** O funcionário liga a conta de cliente ao cadastro dele **uma
   vez**, com o usuário e a senha do sistema. **Substituído pela decisão 0061 (15/12/2026):** o funcionário liga com um
   código de uso único que ele mesmo gera na gestão; a loja não recebe mais dado de senha.
   - Precisa estar ativo e com cargo. Sócios e administrador ainda não usam (decisão 0038).
   - Uma conta por funcionário: uma trava por funcionário impede que duas contas liguem ao mesmo tempo.
   - O desconto é o percentual de hoje (`funcionario_desconto_config`, 15%) **sobre produtos + entrega**, com o mesmo
     arredondamento do caixa (meio centavo para cima).
   - Desligado do cadastro, perde o desconto na hora, sozinho.
   - **Limites próprios da loja, contados antes de conferir a senha:**
     - por login tentado: 3 por hora e 6 por dia;
     - por conta: 5 em 10 minutos e 10 por dia;
     - por IP: 20 por dia.
   - A loja confere a senha por conta própria e **não mexe no contador de erros do login da gestão**: errar na loja nunca
     bloqueia o funcionário no sistema.
   - **Uma mensagem só para qualquer falha:** "Não deu para ligar o desconto de funcionário com estes dados." Ela não diz
     se o login existe, se a senha errou, se o cargo não usa ou se já há outra conta ligada.
   - **Desligar vira registro:** grava quem desligou e quando (o cliente ou a gestão). Nada se apaga fora da exclusão
     LGPD.
   - **Risco que fica:**
     - a loja continua sendo um jeito de testar a senha de um login, limitado a 3 por hora e 6 por dia;
     - quem souber um login pode gastar esses 6 do dia e impedir aquele funcionário de ligar a conta pela loja até o dia
       seguinte. Isso não afeta o login no sistema.
     - A melhoria opcional fica como pendência: um código de uso único gerado na gestão para ligar o funcionário, no
       lugar da senha. **Feita na decisão 0061.**
7. **Convênio no delivery (decisão 0047), com aprovação da gestão.**
   - A pessoa **pede** o vínculo pelo **CPF ou pelo código** da lista. O modo "nome na lista" não serve a distância.
   - A busca passa só pelos convênios vigentes que têm o canal delivery. Ela roda fora da transação, porque o resumo do
     CPF é lento de propósito. Nada do que foi digitado é guardado.
   - **O pedido nasce pendente.**
     - Sem desconto e sem fatura até alguém com `convenios.gerenciar` aprovar na gestão (Convênios, seção "Pedidos de
       vínculo da loja online").
     - A empresa só aparece para o cliente depois da aprovação.
     - A seção da gestão mostra a pessoa da lista, a empresa e o e-mail **mascarado** da conta (ex.: `ma***@exemplo.com`).
     - Aprovar, recusar e desfazer ficam com autor e hora (auditoria e tabelas só de inserção).
   - **Código sorteado por pedido (segunda revisão).** O e-mail mascarado não distingue a pessoa de verdade de um golpista.
     Por isso, cada pedido ganha um código curto sorteado, como `K7Q-4MP`:
     - 6 letras e números, sem 0, O, 1 e I, que se confundem ao ditar;
     - aparece **só na conta de quem pediu**, com o texto "Informe à empresa ou à loja este código";
     - **para aprovar, a gestão digita o código que a pessoa informou** e o sistema confere (minúsculas e sem traço
       também valem). Sem o código certo, não aprova;
     - a gestão **não vê** o código na lista: assim, ninguém aprova sem perguntar à pessoa.
     - Dois pedidos com o mesmo CPF (a dona e um golpista) têm códigos diferentes.
     - O documento achado em dois convênios gera um pedido para cada convênio, mas **um código só**: a conta nunca
       descobre em quantos convênios a pessoa está.
   - **A dona de verdade nunca perde o vínculo para outro.** Se já há uma conta aprovada para aquela pessoa, o pedido
     novo também fica pendente, e a gestão só aprova depois de desfazer o anterior. Não existe "já ligado a outra conta".
   - **Resposta sempre igual.** Achou, não achou, já ligado ou pendente, a loja responde: "Pedido enviado: a loja vai
     confirmar com a empresa. O desconto aparece quando for aprovado."
   - **Toda tentativa conta, ache ou não:**
     - por conta: 5 em 10 minutos e 10 por dia;
     - por IP: 30 por dia.
   - **No máximo 5 pedidos abertos por conta.** Só contam os pedidos **que acharam uma pessoa** (segunda revisão): erros
     de digitação não tiram a vez do pedido certo. Passou disso, a resposta é a mesma e nada é gravado.
   - O pedido que não achou ninguém fica gravado sem pessoa, com o seu código. A conta vê "aguardando" do mesmo jeito, e
     ele some da conta em 30 dias, como qualquer pendente.
   - **Mesmo CPF em dois convênios:** cada pedido é aprovado à parte. Com vários aprovados, vale o maior desconto do
     momento (o mesmo "vale o maior" do item 8).
   - **Desligar e desfazer viram registro:** o cliente desliga (ou desiste do pedido) e a gestão desfaz. Fica quem fez e
     quando.
   - O desconto segue a regra de agora (dia, horário, canal, categorias) sobre os produtos do convênio.
   - **O limite do convênio e a fatura da empresa ficam para a E27**, porque são da transação do pedido. A revisão avisa.
8. **Não acumula: vale o maior.**
   - A revisão calcula o desconto de funcionário e o do convênio e aplica só o maior, pelo pedido inteiro, dizendo qual
     venceu.
   - Convidado não tem desconto.
   - O frete grátis e o pedido mínimo são calculados **antes** do desconto (sobre o subtotal cheio), como na parte 1.
9. **Aplicativo instalável e cardápio sem conexão.**
   - Um service worker (`/sw.js`, feito pelo servidor da loja em `apps/loja/app/sw.js/route.ts`) guarda só o que é
     público e igual para todos: a página do cardápio, os arquivos dela e a resposta do cardápio. Sempre "primeiro a
     rede".
   - **A versão do cache muda a cada build** (`ERP_VERSAO` + a hora do build). Ao ativar, o service worker apaga os caches
     antigos da loja.
   - Nada da conta, da revisão nem do pedido entra no cache (o teste de tela confere a lista do cache).
   - Sem conexão, o cardápio guardado aparece com o aviso "dá para ver o cardápio guardado, mas não para pedir".
   - No cardápio, o convite para instalar (Android: botão Instalar; iPhone: o passo a passo). O atalho abre no cardápio.
10. **Banco, migração 0070** (a 0069 é do CMS do site):
    - `cliente_conta`, `cliente_conta_fim`, `cliente_aceite` e `cliente_evento`: só inserção, sem dado pessoal;
    - `cliente_dados`: os dados pessoais, os únicos; apagados na exclusão. O e-mail é único pelo banco;
    - `cliente_codigo` (só resumos, inclusive o do aparelho que pediu) e `cliente_sessao` (só resumos);
    - os vínculos, só de inserção e apagados só na exclusão:
      - `cliente_funcionario` + `cliente_funcionario_fim`;
      - `cliente_convenio_pedido` (com o código do pedido) + `cliente_convenio_decisao` + `cliente_convenio_fim`;
    - `limite_tentativa`: contagem por janela de 10 minutos, hora ou dia, reservada antes do trabalho.
11. **Rotas públicas novas:** `GET /api/loja/conta` e `POST /api/loja/conta/<ação>` (código, entrar, dados, guardar,
    sair, sair de todos, apagar, ligar e desligar funcionário e convênio).
    - Todo POST exige o cabeçalho Origin da própria loja.
    - Limites:
      - por IP (IPv6 pela faixa /64; IPv4 escrito como IPv6 conta como o IPv4);
      - por e-mail (3 códigos e 10 entradas por minuto);
      - por aparelho (o segredo da sessão; antes chamado "por conta");
      - um fusível geral **contado por último**: quem passou do próprio limite não gasta o fusível de todos. Vale também
        para a loja da parte 1.
    - Corpo pequeno, sem cache e sem detalhe técnico.
    - A rota do convênio tem fusível geral baixo (120 por minuto), porque cada pedido faz o resumo lento do CPF.
    - A revisão do pedido usa a conta do aparelho, e a memória curta da revisão separa por conta: o desconto de uma conta
      nunca aparece para outra.
12. **Entrar pelo código: o código fica ligado ao aparelho que o pediu (segunda revisão).**
    - Ao pedir o código, o aparelho ganha um cookie curto (HttpOnly, SameSite=Strict, 1 dia). Se o aparelho já tinha
      esse cookie, ele é reaproveitado. No banco, só o resumo, junto do código.
    - **No aparelho que pediu o código**, as tentativas têm um limite **só daquele aparelho**: 5 por hora e 10 por dia.
      Ali servem os 2 últimos códigos pedidos nesse aparelho.
    - **Fora dele** (outro aparelho, outro navegador, um atacante), as tentativas contam:
      - 5 por hora do mesmo e-mail no mesmo IP;
      - 30 por hora e 60 por dia do e-mail no total, somando todos os IPs.
      Ali servem os 2 últimos códigos do e-mail.
    - Assim, 30 erros vindos de 6 IPs esgotam o e-mail para quem está de fora, mas **a dona do e-mail entra**, mesmo de
      outro IP, pelo aparelho onde pediu o código. Pedir códigos para empurrar o dela para fora dos 2 últimos também não
      adianta: no aparelho dela, valem os códigos que ela pediu.
    - **Força bruta:** um código de 6 números. Os tetos somam no máximo cerca de 160 tentativas por dia por e-mail:
      - 60 de fora;
      - 10 por aparelho de quem pediu código;
      - e os códigos pedidos por e-mail, que têm o teto de 10 por dia.
      Cada tentativa vale contra até 2 códigos, então a chance de acertar fica perto de 1 em 3 mil por dia.
    - **Riscos que ficam:**
      - Quem pede o código num aparelho e digita em outro (sem o cookie) fica no limite de fora. Sob ataque, pode
        esperar até uma hora (ou até o dia seguinte, se o teto do dia acabar). Ele pode pedir um código novo no
        aparelho onde vai digitar.
      - Quem tem muitos IPs pode gastar os 10 códigos do dia de um e-mail. A dona fica sem código novo até o dia
        seguinte; os códigos que ela já pediu continuam valendo no aparelho dela, e ela pode pedir como convidada.
13. **Aceite versão 2026-12-10.**
    - O texto cita os vínculos (funcionário; convênio só depois de a loja confirmar com a empresa).
    - Diz o que fica depois de apagar: só o registro, sem identificar a pessoa.
    - Traz o link da política de privacidade (`/privacidade` do site, CMS da E25.4).
    - Um teste prende o texto à versão: mudar o texto sem mudar a versão falha.
14. **Texto do convidado:** "Não guardamos seu nome e telefone: eles ficam só neste aparelho, para o pedido."
15. **Quem vê o e-mail mascarado:** só quem tem `convenios.gerenciar`, e só nos pedidos que acharam uma pessoa da lista.
    O código do pedido não aparece para a gestão.
16. **Papéis do banco** (`PERMISSOES_DAS_TABELAS` em `packages/banco/src/papeis-regras.ts`, aplicadas pelo `papeis.ts`).
    - `erp_app` tem DELETE só em:
      - `cliente_dados`, `cliente_codigo` e `limite_tentativa`;
      - nos 5 vínculos;
      - e, como antes, em `limite_publico`.
    - `erp_worker` tem DELETE só em `cliente_codigo` e `limite_tentativa` (a limpeza).
    - Um teste roda **como `erp_app` e `erp_worker`**, com as mesmas permissões da implantação, e prova:
      - a exclusão funciona como `erp_app`;
      - `erp_app` não apaga `cliente_evento`, `cliente_aceite`, `cliente_conta`, o fim, as sessões nem outras tabelas;
      - nos vínculos, o gatilho recusa fora da exclusão;
      - o worker só limpa os códigos e os contadores.
17. **Limpeza no worker:** a tarefa periódica `limparDadosCurtosDaLoja` roda a cada hora (e ao subir), num temporizador
    próprio. Ela nunca roda duas vezes juntas, e um erro não para o worker.

## Hipóteses para o "ok" do responsável
- **H1.** Login sem senha pelo código no e-mail (RC-21 §6), com o envio de verdade como pendência. Até lá, conta só na
  homologação e no treino (simulador). Na produção, sem envio ligado, só convidado.
- **H2.** Na conta, nome, e-mail e telefone são obrigatórios (o telefone é o da identificação leve do RC-08). Para trocar
  o e-mail, apague a conta e crie outra (trocar contato com código novo fica para o Clube).
- **H3.** Código: 6 números, 10 minutos, 5 por hora e 10 por dia por e-mail; valem os 2 últimos. Entrar: item 12.
  Aparelho logado por 90 dias.
- **H4.** Convidado: nome e telefone só no aparelho até o pedido pago (E27).
- **H5.** Ninguém na gestão vê os dados do cliente na E26; a gestão vê só o número de contas.
- **H6.** Limites por minuto da conta:
  - ver: 120 por IP;
  - código: 10 por IP e 3 por e-mail;
  - entrar: 30 por IP e 10 por e-mail;
  - mudar: 60 por IP e por conta;
  - ligar funcionário ou convênio: 10 por IP e por conta;
  - fusíveis gerais bem acima do pico.
  - **Como conta (registrado em 25/12/2026; APROVADO pelo responsável em 26/12/2026, "Aceito as duas"):** "por minuto" é o minuto do relógio do banco (janela
    fixa, tabela `limite_publico`); os tetos por 10 minutos, hora e dia (`limite_tentativa`) também. Na virada, a mesma
    origem pode fazer até o dobro do teto em poucos segundos (medido: 49 buscas de CEP do mesmo IP em 0,36 s, com teto
    de 30), mas nunca mais que o dobro em 60 segundos seguidos, e a média fica no teto. Aceito porque quem tenta adivinhar
    (código, CPF) esbarra nos tetos por hora e por dia, e o fusível geral protege o banco. Trocar por janela deslizante
    vale para todos os limites públicos e pede decisão nova. Os testes de limite rodam a rajada numa janela só
    (`naMesmaJanela`): a falha do CI do PR 431 (CEP, 12:40:00 UTC) era a rajada atravessando a virada.
  - **H-B5, os tetos do "mandar código" (Portão 3, parte A, B5; registrado em 26/12/2026, refeito depois da revisão do PR
    486; APROVADO pelo responsável em 26/12/2026, "ok"):** o código manda e-mail, e o fusível geral de 3.000 por minuto deixava muitas redes fazerem a loja
    mandar até cerca de 4 milhões de e-mails por dia para endereços quaisquer (custo e reputação do domínio, quando houver
    serviço de e-mail contratado). A 1ª correção (120 por minuto e 600 por hora, contados na rota) foi reprovada na
    revisão do PR 486: o teto era contado ANTES de validar o corpo, então um corpo `{}` gastava o teto de todos sem mandar
    e-mail nenhum, e uma pessoa só, com o bloco IPv6 de casa, travava a entrada por código de todo mundo de forma contínua.
    Agora (`packages/dominio/src/cliente-codigo-tetos.ts`, ligado em `apps/loja/src/servidor/conta.ts`):
    - **os tetos de todos e da rede só contam quando o e-mail vai sair de fato**: o servidor da loja embrulha o enviador, e
      o envio só acontece depois de validar o corpo e de passar pelos tetos de cada e-mail. Corpo inválido, e-mail repetido
      além do teto dele ou loja sem envio não gastam nada. A rota não tem mais fusível geral para o código;
    - **janela de 10 minutos** (do relógio do banco, `limite_tentativa`), no lugar da hora cheia: um bloqueio dura no
      máximo até o fim dela;
    - **por rede: 10 por janela**, com o IPv6 contado pela faixa /56 (a de uma casa; antes /64, e uma casa tem 256 delas);
    - **de todos: 100 por janela** (600 por hora, 14.400 por dia), contado DEPOIS do da rede: quem já passou do teto da
      própria rede não gasta o de todos;
    - quando o de todos dispara, os gestores (dono, administrador, gerente geral e gerente) recebem um **alerta urgente,
      um por janela**;
    - continuam os limites por minuto da rota (10 por IP e 3 por e-mail, que só barram a própria origem) e os de cada
      e-mail no domínio (5 por hora e 10 por dia).
    Hipótese: no pior caso esperado, ~20 códigos por minuto e ~200 por hora (todas as lojas, numa campanha de ofertas);
    100 por 10 minutos dá folga de 3 vezes no ritmo da hora e cabe a rajada de um minuto cheio.
    **Risco que sobra, aceito (APROVADO pelo responsável em 26/12/2026 junto com a H-B5):**
    - quem quiser travar a entrada por código de todos precisa fazer a loja MANDAR 100 e-mails de verdade em 10 minutos, de
      pelo menos 10 redes diferentes. Isso não é difícil: um túnel IPv6 gratuito costuma dar um /48, que tem 256 faixas /56.
      Então uma pessoa sozinha ainda consegue parar a entrada por código por até 10 minutos, várias vezes seguidas, desde
      que faça a loja mandar 100 e-mails de verdade a cada vez (o que custa e-mails à loja, mas não ao atacante). O gestor
      recebe o alerta a cada janela em que isso acontece. Quem já entrou continua (a sessão dura 90 dias) e o pedido sem
      conta não usa código. Risco aceito (APROVADO pelo responsável em 26/12/2026);
    - **Wi-Fi aberto da loja e IP de operadora móvel:** muita gente sai pelo mesmo endereço. Um cliente mal-intencionado
      nessa rede pode esgotar os 10 da rede, e os outros clientes da mesma rede ficam sem código por até 10 minutos (a
      janela limita o efeito). No celular, trocar do Wi-Fi para os dados móveis resolve na hora;
    - **o pedido barrado nos tetos da loja (ou com falha no envio) não atrapalha o código que a pessoa já recebeu**
      (revisão do PR 486, 2ª rodada): o código desse pedido fica gravado, mas vence na hora (muda só o prazo, nada é apagado)
      e não ocupa uma das 2 vagas de códigos aceitos; os tetos do e-mail (5 por hora e 10 por dia) voltam. Só o limite por
      minuto do e-mail na rota (3 por minuto) continua gasto, porque ele é contado antes do envio.
    **Fica para depois:** um desafio (captcha) depois de um patamar, se o ataque aparecer de verdade. Teste:
    `apps/loja/testes/conta-api.teste.ts` ("B5"), com a sonda do revisor (30 corpos inválidos não gastam nada) e
    sabotagens.
- **B3 do Portão 3, parte A (caracteres invisíveis):** os textos que o público escreve na loja online (nome, endereço,
  observação, e-mail) e no totem (nome para chamar) recusam também os caracteres invisíveis e de direção, pela mesma
  função da mesa. Os espaços estranhos (como o separador de linha U+2028) a loja e o totem já trocavam por um espaço
  comum. Ver a decisão 0034, "Atualização: Portão 3, parte A".
- **H7.** (Substituída pela decisão 0061: código de uso único gerado na gestão.) Funcionário liga a conta com o usuário e a senha do sistema, com os limites próprios da loja do item 6. O RC-08
  fala em "código pessoal": no sistema, é o login de cada um, como no caixa (decisão 0038).
- **H8.** Desconto de funcionário no delivery sobre produtos + entrega; convênio só sobre os produtos do convênio; vale
  o maior pelo pedido inteiro.
- **H9.** Convênio no delivery só por CPF ou código (não pelo nome), e só nos convênios que marcaram o canal delivery.
- **H10.** O carrinho e o endereço da conta são o "pedir de novo" da E26; o histórico de pedidos vem com o pedido pago.
- **H11.** O aplicativo guarda só o cardápio (público) para ver sem conexão; nada da conta nem do pedido.
- **H12.** Texto do aceite (versão 2026-12-10) provisório, a revisar com o jurídico (RC-21 §6).
- **H13.** Vínculo do convênio pela loja nasce pendente, e a gestão aprova, recusa ou desfaz (no lugar de ligar na hora).
- **H14.** Pedido de convênio:
  - resposta única;
  - a empresa só aparece depois de aprovada;
  - limites de 5 em 10 minutos e 10 por dia por conta, e 30 por dia por IP;
  - 5 pedidos achados abertos por conta;
  - pendente vence em 30 dias.
- **H15.** Mesmo CPF em dois convênios: um pedido para cada (com um código só); aprovados os dois, vale o maior.
- **H16.** Funcionário pela loja:
  - 3 por hora e 6 por dia por login;
  - 5 em 10 minutos e 10 por dia por conta;
  - 20 por dia por IP;
  - mensagem única;
  - não mexe no contador do login da gestão.
- **H17.** Rota do convênio com fusível geral de 120 por minuto.
- **H18.** Limpeza curta (códigos em 1 dia, contagens em 2 dias, chaves do e-mail na exclusão) no lugar de HMAC, feita
  pelo worker a cada hora.
- **H19.** Dados apagados ficam nas cópias de segurança por cerca de 4 semanas (E22); quem restaura refaz as exclusões.
- **H20.** O e-mail mascarado aparece para `convenios.gerenciar` nos pedidos de vínculo.
- **H21.** Código do pedido de vínculo: 6 letras e números no formato `K7Q-4MP`, mostrado só ao cliente. A gestão digita o
  código que a pessoa informou para aprovar. Seguimos o pedido "a gestão confere o código"; para não dar para aprovar sem
  perguntar, a lista não mostra o código.
- **H22.** Código de entrada ligado ao aparelho que o pediu (cookie curto de 1 dia), com limite só desse aparelho: 5 por
  hora e 10 por dia.
- **H23.** Fora do aparelho que pediu: 5 por hora por e-mail e IP, 30 por hora e 60 por dia por e-mail.
- **H24.** O teto de 5 pedidos de convênio abertos conta só os pedidos que acharam alguém.

## Pendências
- **Envio de verdade do código** (serviço de e-mail, chave no cofre): o responsável escolhe; nada é contratado sem ele.
- **E27:**
  - ~~o limite do convênio e a fatura da empresa na transação do pedido~~ (feito na decisão 0059);
  - o nome e o telefone do convidado e da conta vão com o pedido pago;
  - quem vê o telefone para entregar (permissão própria).
- Clube (logo depois da E26): CPF criptografado, CEP, nascimento, alergias, pontos (RC-21 §2 e §5a).
- Pedido de exclusão por outro canal (o cliente que perdeu o e-mail): ferramenta na gestão para o encarregado de dados.
- Roteiro de restauração (E22): refazer as exclusões de `cliente_conta_fim` posteriores à cópia restaurada.
- **Melhoria opcional:** um código de uso único, gerado na gestão, para ligar a conta ao funcionário no lugar da senha do
  sistema. Tiraria da loja o teste de senha (item 6). **Feita na decisão 0061 (migração 0079).**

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
- **Só o e-mail mascarado para conferir:** um golpista com outro e-mail de iniciais parecidas passaria.
- **Mostrar o código do pedido na gestão:** daria para aprovar sem perguntar à pessoa.
- **HMAC nas chaves de limite e nos códigos:** exigiria mais um segredo no cofre; apagar cedo e na exclusão resolve.
- **Conferir a senha do funcionário pelo login da gestão:** erros na loja bloqueariam o funcionário no sistema.
- **Um teto só por e-mail para entrar:** um ataque de muitos IPs bloquearia a dona do e-mail.

## Critério de aceite e evidência
- `packages/dominio/testes/cliente-conta.teste.ts` (PostgreSQL real):
  - **Código e cadastro:**
    - sem aceite não cria; o código não é gasto antes do cadastro;
    - resposta igual com ou sem conta;
    - texto do aceite preso à versão;
    - só os 2 últimos códigos; 5 por hora e 10 por dia;
    - vencido não entra; formatos;
    - entrar encerra a sessão anterior.
  - **Força bruta e bloqueio:**
    - força bruta em paralelo (mesmo IP: 5; muitos IPs: 30 por hora no e-mail; teto do dia);
    - **o caso do revisor**: 30 erros de 6 IPs e o atacante pedindo códigos, e a dona entra de outro IP pelo aparelho
      onde pediu;
    - no aparelho, o teto de 5.
  - **Limpeza curta:** códigos e contagens velhos somem.
  - **Conta:** endereço e carrinho guardados (preço no carrinho recusado); eventos sem o dado; sair e sair de todos.
  - **Funcionário:**
    - mensagem única;
    - sem mexer no contador da gestão;
    - limite por login antes de conferir;
    - desligar vira registro (DELETE recusado);
    - 15% sobre produtos + entrega; desligado perde; sócio recusado.
  - **Convênio:**
    - resposta igual e os códigos na conta;
    - aprovar exige o código (sem ele ou errado, recusa; minúsculas e sem traço, aceita);
    - o mesmo CPF em duas contas tem códigos diferentes;
    - pendente sem desconto; recusar (cargo sem permissão recusado);
    - a dona de verdade com desfazer;
    - pelo código do crachá;
    - o mesmo CPF em dois convênios (um código só);
    - **5 erros de digitação e depois o crachá certo chega à gestão**;
    - 20 pedidos em paralelo param em 5.
  - **Exclusão:** varredura do banco inteiro (todas as tabelas, inclusive a auditoria) sem o nome, o e-mail, o telefone e
    a rua; sem vínculos, chaves nem auditoria ligada à conta; o que fica (número, fim, aceite, eventos).
  - **Gestão:** só o número de contas.
  - **Convidado:** sem nome e telefone, o pedido não fecha.
  - **Simulador:** nunca em produção.
- `packages/dominio/testes/cliente-conta-papeis.teste.ts`, rodando **como `erp_app` e `erp_worker`**:
  - a exclusão funciona;
  - nada de DELETE em eventos, aceites, conta, fim, sessões, auditoria e pedidos;
  - os vínculos só dentro da exclusão;
  - o worker só limpa.
- `apps/gestao/testes/dados-do-cliente.teste.ts`: **cada cargo**, todas as leituras da gestão, a busca e a auditoria;
  nenhuma traz o telefone, o e-mail, o nome ou a rua do cliente.
- `apps/loja/testes/conta-api.teste.ts`:
  - cookie da sessão HttpOnly e SameSite; Origin obrigatório;
  - limite por e-mail e a ordem dos limites;
  - a memória da revisão não mistura contas; apagar pela API; sem envio ligado;
  - IPv4 escrito como IPv6;
  - a resposta do convênio;
  - **o cookie curto do código** (HttpOnly, Strict, fora do JSON) e a dona entrando com o e-mail esgotado.
- `apps/loja/testes/loja-online-api.teste.ts`: um IP sozinho não gasta o limite geral.
- `apps/loja/testes/service-worker.teste.ts`: versão por build, limpeza dos caches antigos, só GET do cardápio.
- `apps/gestao/testes-tela/loja-conta.spec.ts`:
  - a conta em 390, 1280 e 1440, claro e escuro (criar pelo código, pedir de novo, apagar);
  - o desconto de funcionário no resumo;
  - o pedido de convênio com o código na conta;
  - o cardápio sem conexão (o cache só com o cardápio e os arquivos, numa versão só).
- `apps/gestao/testes-tela/convenios.spec.ts`: pedidos de vínculo (aguardando com o e-mail mascarado; aprovar só com o
  código informado; recusar; desfazer com autor).

## O contato dos pedidos online depois da exclusão e do prazo (decisão do responsável, 26/12/2026; migração 0137)

**Problema (Portão 3, revisão A, M3).** "Apagar a conta" apagava os dados da conta, mas o nome, o telefone e o endereço
continuavam em cada pedido online dela (`loja_pedido_contato` e `pedido.nome`). O texto do aceite promete "os dados e os
vínculos somem". Os pedidos de convidado não tinham prazo nenhum.

**Decisão do responsável ("já fazer").** Os pedidos ficam com o nome **"Cliente"**, sem telefone e sem endereço:
- **ao excluir a conta**: os pedidos da conta já concluídos, na hora (na mesma transação da exclusão);
- **pedido sem conta**: 90 dias depois de concluído. Vale para o convidado da loja online e para o pedido do totem (o "nome
  para chamar", que fica só no pedido; revisão do PR 493, M3).

**Como ficou.**
- "Concluído" = o pedido tem o fim (fechado ou cancelado). **Hipótese H1 (reversível):** o pedido da conta apagada que ainda
  está em andamento (a cozinha, o atendente e o motoboy precisam do nome e do endereço) fica com o contato até concluir; a
  volta do worker (de hora em hora) tira o contato assim que ele concluir. Um pedido que nunca recebe o fim (parado) não é
  tocado.
- Sai só o contato: o nome vira "Cliente", o telefone e o endereço ficam vazios, e fica a hora (`anonimizado_em`). Os
  itens, os valores, os pagamentos e os eventos ficam (histórico, RC-17, e fiscal).
- O banco garante: os gatilhos que recusam mudança no contato e no pedido aceitam só essa troca, uma vez, e só num pedido
  que pode ser anonimizado (conta apagada a pedido, ou sem conta e concluído há 90 dias). Vale para qualquer papel. Apagar
  o contato continua recusado.
- Quem faz: a loja, na exclusão (`loja_conta_anonimizar_pedidos`, só com a conta já apagada); o worker, de hora em hora
  (`loja_pedidos_anonimizar`, até 500 por volta). A gestão não executa nenhuma das duas.
- A volta da 0137 é recusada se algum contato já foi anonimizado.
- O contato nasce inteiro: ninguém insere um contato já "anonimizado" (sem telefone; gatilho no INSERT, revisão do PR 493,
  B2).
- O worker roda a anonimização numa volta própria, separada da limpeza curta (revisão do PR 493, B3): uma falha numa não
  para a outra. O contato em uso por outra transação é pulado (fica para a próxima volta); a linha do pedido, não: o nome
  do pedido pode esperar quem segura o pedido naquele momento (o caixa, a cozinha), como qualquer gravação no pedido.
- **Os avisos e alertas** (a tabela `aviso`, só de inserção) não levam mais o nome de quem pediu online (revisão do PR 493,
  M1): nos pedidos da loja online e do totem, o texto novo traz a senha do dia ("Balcão: senha 012"), quando houver, ou o
  número do pedido ("Retirada 123"). Vale para o pedido parado na cozinha, a previsão que piorou, a área atrasada e os
  alertas da nota fiscal; e, nas entregas (2ª rodada da revisão), para o "Problema na entrega", o código travado (3 erros),
  o pagar na entrega não entregue, a forma diferente da do motoboy e a falta no recebimento ("Problema na entrega do pedido
  123 com João"). **Os avisos gravados antes desta mudança guardam o nome** (não podem ser alterados, RC-17).
  Na varredura dos textos gravados, ficam com nome só pedidos que não são online: o nome digitado na mesa pelo QR
  (`mesa_sessao.nome`, no "chamou o atendente" e no "confirmar com o atendente") e o rótulo da comanda no alerta do Pix do
  caixa (e na descrição da cobrança mandada ao provedor). Eles entram com a pendência do nome da mesa e do pagador, abaixo.

**Riscos e o que fica para depois.**
- **Pagar na entrega:** a suspensão também vale pelo telefone (revisão do PR 414). Quem apaga a conta depois de um pedido
  não entregue perdia o telefone dos pedidos, e uma conta nova com o mesmo telefone não ficava suspensa.
  **DECIDIDO pelo responsável em 26/12/2026: opção B (construída na migração 0143).** Guardar só uma versão embaralhada do
  telefone (um resumo com chave, que é um pseudônimo: continua dado pessoal), e só dos pedidos de "pagar na entrega" com
  problema ainda não resolvido.
  Assim, quem apaga a conta e tenta de novo com o mesmo telefone continua suspenso. O resto da exclusão não muda (o telefone
  em si sai, como hoje). A consulta ao jurídico nesta parte foi dispensada pelo responsável (26/12/2026). Como ficou: a seção
  "O telefone de quem não recebeu o pagar na entrega", abaixo.
- O nome digitado na mesa (`mesa_sessao.nome`), o pagador do caixa (`pedido_pagamento.pagador`, `pix_cobranca.pagador`) e a
  divisão da conta (`pedido_divisao_regra.pagadores`) não são do pedido online e não entram aqui. Prazo deles: pendente.
- Pendências da revisão do PR 493 (anotadas, sem correção agora):
  - **B1:** o prazo conta do `pedido_fim.em`. Quem tem acesso de escrita à gestão (o papel `erp_app`) pode pôr esse fim no
    passado e adiantar a anonimização de um pedido sem conta (estraga o contato antes do prazo; não expõe dado).
  - **B4:** `pedido_item.observacao` (texto livre do cliente, pode ter nome ou telefone) não é anonimizada, e o
    `loja_pedido.ip_resumo` é um resumo sem sal (um IP conhecido se confere contra ele). **A observação: construída em
    29/12/2026 (migração 0177; adendo no fim).** O `ip_resumo` continua pendente.
  - **B5:** o pedido parado (sem fim) nunca é anonimizado; falta uma regra para ele (por exemplo, 90 dias depois de criado).
    **Construída em 29/12/2026 com 90 dias (H33, aprovada pelo responsável em 29/12/2026; migração 0177; adendo no fim).**
  - **B6:** os backups guardam os dados de antes da anonimização por cerca de 4 semanas (o tempo de retenção dos backups).

**Testes** (PostgreSQL real, papéis reais; `packages/dominio/testes/loja-acompanhar.teste.ts` e
`packages/banco/testes/migracao-0137.teste.ts`):
- excluir a conta: o pedido entregue fica sem o contato na hora, com os itens e o valor iguais; o em andamento só quando
  conclui; o pedido de outra pessoa não muda;
- sem conta: nada com 89 dias, sim com 91; a conta que existe, nunca; o pedido parado e pago (sem fim), nunca (o
  parado sem dinheiro: adendo de 29/12/2026); uma vez só; o do
  totem (`totem-pedido.teste.ts`): o nome para chamar vira "Cliente" com 91 dias, não com 89;
- o aviso gravado do pedido parado não leva o nome (loja online e totem); ninguém insere contato já anonimizado;
- o banco recusa, para o dono e para a gestão, anonimizar antes do prazo, trocar por outro nome ou telefone, anonimizar sem
  a hora, mudar outra coluna do pedido, anonimizar de novo e apagar; a loja não tem a permissão; a função da exclusão
  recusa conta viva;
- a migração: ida, volta, ida; a volta é recusada com um contato anonimizado.

## O telefone de quem não recebeu o pagar na entrega (decisão do responsável, opção B, 26/12/2026; migração 0143)

**Problema.** Quem não recebe um pedido "pagar na entrega" (o cliente ausente, que recusou, o endereço errado, o
cancelamento a pedido dele ou a decisão dos sócios de suspender) fica suspenso pela conta e pelo telefone, até um sócio
liberar. Com a anonimização da 0137, quem apaga a conta perde o telefone dos pedidos. Uma conta nova com o mesmo telefone
deixava de ficar suspensa.

**Decisão do responsável (opção B).** Guardar só uma versão embaralhada do telefone (um resumo com chave), e só dos pedidos
com o problema do pagar na entrega ainda não resolvido. Assim a suspensão continua. Resolvido o problema, o
resumo sai. O número em claro nunca fica guardado depois da anonimização.

**Como ficou.**
- A tabela `loja_na_entrega_telefone` guarda, por pedido, o resumo (HMAC-SHA256, 32 bytes) do telefone normalizado.
- **O resumo é um pseudônimo, não um dado anônimo** (revisão do PR 569, B1). Continua dado pessoal pela LGPD. Os celulares
  do Brasil são poucos: quem tiver a chave das entregas e uma cópia da tabela (ou de um backup) acha o número testando
  todos. A empresa, com a chave, consegue voltar ao número. Sem a chave, a cópia sozinha não basta. O resumo fica guardado
  enquanto o problema não for resolvido, **no máximo 2 anos** (H32). A consulta ao jurídico nesta parte foi dispensada pelo
  responsável em 26/12/2026 ("Faça o que você julgar ser o melhor nessa parte"); este é o texto que vale.
- A regra da suspensão (`loja_na_entrega_suspensa`) compara a conta **ou o resumo**. Funciona igual com e sem conta apagada.
  O "um pedido para pagar na entrega em aberto por telefone" também compara o resumo.
- O resumo sai na mesma transação em que o problema fica resolvido: o pedido pago (fechado), o perdão de um sócio, o
  cancelamento sem culpa do cliente, ou a decisão dos sócios de não suspender. Sem isso, sai no máximo 2 anos depois de
  criado (H32).
- O banco garante, para qualquer papel: o resumo não muda; só sai com o problema resolvido ou com o prazo vencido; um problema em aberto nunca fica
  sem o resumo (se duas transações se cruzam, a segunda é recusada e a pessoa tenta de novo).
- Quem vê o resumo: ninguém. A gestão e o worker não têm acesso à tabela; a loja só grava. Só as funções do banco leem. Não
  vai para tela, registro, aviso, outbox, auditoria nem exportação (coberto por teste).
- O que é garantido sobre a loja (revisão do PR 569, L2):
  - a loja não lê a tabela dos resumos nem recebe um resumo de volta;
  - a loja não executa mais a função da suspensão que recebia o telefone em claro;
  - a pergunta "está suspenso?" sai só pela função da revisão do carrinho, que responde só sim ou não;
  - a gestão e o worker não fazem essa pergunta.
  O que NÃO é garantido: a função da revisão aceita qualquer resumo, e a loja tem a chave das entregas. Uma loja invadida
  pode calcular o resumo de qualquer número e perguntar se ele está suspenso. O código da loja só pergunta pelo telefone
  da conta da sessão, mas o banco não tem como conferir isso (ele não tem a chave).
- A resposta ao cliente não conta o que é do telefone (revisão do PR 569, L1). "Suspenso pelo telefone" e "há um pedido
  para pagar na entrega em aberto com este telefone" podem ser de outra pessoa. Os dois casos dão a mesma resposta genérica
  que já sai quando a loja está sem a chave: "Pagar na entrega não está disponível para esta conta agora. Pague com Pix ou
  cartão, ou fale com a loja." (o "ou fale com a loja" entrou depois da revisão do PR 569, L3: a pessoa sabe o que fazer).
  Pela própria conta, a pessoa continua vendo o motivo (é dela). O motivo exato fica só na auditoria interna
  (`loja_online.na_entrega_recusado`, no "Pagar"; a revisão do carrinho não grava nada), sem o telefone e sem o resumo.
  **Risco que sobra (revisão do PR 569, L1):** o telefone da conta não é verificado. Uma conta que já tem os pedidos
  concluídos que a loja pede pode trocar o próprio telefone pelo de outra pessoa e, pela resposta genérica, saber que
  aquele número tem um calote não resolvido ou um pagar na entrega em andamento. A resposta genérica deixou isso mais caro
  (a conta precisa de pedidos de verdade, pagos e entregues) e menos detalhado (não diz qual dos dois), mas não fecha de
  vez. Só fecha com o telefone verificado por código. **Pendência futura, sem construir agora:** verificar o telefone da
  conta por SMS quando houver um provedor de SMS contratado (serviço pago: precisa da confirmação do responsável).

**Hipóteses (reversíveis).**
- **H25. A chave.** O resumo usa uma chave tirada da chave própria das entregas (`ERP_CHAVE_ENTREGA`, no cofre, fora do Git
  e fora do banco), com um rótulo só deste uso (`erp:na-entrega-telefone`), como o projeto já faz com o CPF e o código da
  entrega. É a chave que a loja já recebe (a chave geral do cofre ela não recebe, decisão 0059). Sem a chave, uma cópia do
  banco sozinha não permite testar os telefones um a um. A troca da chave está descrita abaixo.
- **H26. Sem a chave, sem pagar na entrega.** Se a loja estiver sem a chave das entregas, o pagar na entrega fica
  indisponível (a resposta genérica: "Pagar na entrega não está disponível para esta conta agora. Pague com Pix ou
  cartão, ou fale com a loja."); o banco também exige o resumo.
- **H27. Quando o resumo nasce.** No "Pagar" do pedido para pagar na entrega: é o único momento em que o sistema tem o
  telefone e a chave juntos sem dar à gestão ou ao worker a leitura do telefone. Enquanto o pedido está em andamento, o
  telefone em claro já está no pedido (o motoboy usa), então o resumo não expõe nada a mais. Quando o pedido conclui sem
  problema, o resumo sai.
- **H28. O que é "resolvido".** **Aprovada pelo responsável em 26/12/2026:** o pedido para pagar na entrega cancelado a
  pedido do cliente continua problema em aberto e mantém a suspensão até os sócios decidirem. Como funciona: com o pedido
  concluído (fechado ou cancelado) e: um sócio liberou; ou não há incidente (as
  regras de hoje, 0110 e 0113) nem um "Não entregue por outro motivo" esperando a decisão dos sócios. O "outro motivo" que
  espera a decisão guarda o resumo até os sócios decidirem (se decidirem suspender e o resumo já tivesse saído, a suspensão
  pelo telefone não funcionaria).
- **H29. A normalização.** Antes do resumo, o telefone vira só os números, no formato do projeto (o DDD e o número, 10 ou 11
  números): sem espaços, traços e parênteses, sem o "+55" e sem o "0" da operadora. O celular antigo de 8 números (começa
  com 6, 7, 8 ou 9) ganha o 9 da frente: "(32) 9987-0011" e "(32) 99987-0011" dão o mesmo resumo. O fixo (começa com 2 a 5)
  fica como está.
- **H30. Os pedidos de antes da 0143.** **Aprovada pelo responsável em 26/12/2026:** quando o cliente de um desses pedidos
  apagar a conta, a suspensão pelo telefone acaba (só vale a da conta). Não têm resumo (a chave não está no banco para calcular). Os ainda não resolvidos
  ganharam uma linha sem resumo: para eles vale o telefone em claro, como antes, enquanto ele existir. Depois da anonimização,
  só a conta (o mesmo risco de antes, só para esses pedidos).
- **H31. A volta da 0143** é recusada se algum resumo guardado for de um pedido já sem o telefone: sem o resumo, a
  suspensão sumiria em silêncio.

**H32. Prazo máximo de guarda: 2 anos (decisão; escolhida pela sessão principal com a autorização do responsável de
26/12/2026, "Faça o que você julgar ser o melhor nessa parte").**
- O resumo de um problema ainda não resolvido sai sozinho 2 anos depois de criado (no "Pagar" do pedido). A suspensão pelo
  telefone termina. A suspensão pela conta, se a conta ainda existir, não muda.
- Quem confere é o banco, pela hora em que ele mesmo gravou o resumo (ninguém muda essa hora) e pelo relógio dele. Quem chama
  não manda hora nenhuma. O gatilho que só deixava apagar com o problema resolvido aceita também "venceu os 2 anos".
- Fica o registro de que o resumo saiu por prazo (`loja_na_entrega_telefone_vencido`: só o pedido e a hora, sem o resumo e
  sem o telefone; só de inserção). Ninguém lê nem grava esse registro direto.
- Quem tira: o worker, de hora em hora (`loja_na_entrega_telefones_vencer`, até 500 por volta, numa volta própria). O pedido
  que está sendo resolvido no mesmo instante fica para a volta seguinte.
- O prazo está numa função do banco (`loja_na_entrega_telefone_prazo()`, padrão 2 anos). Mudar o prazo é uma migração nova.
- Os pedidos de antes da 0143 (linha sem resumo) contam os 2 anos a partir da 0143.

**Trocar a chave das entregas (`ERP_CHAVE_ENTREGA`).** A mesma chave faz o código de 4 números da entrega e o resumo do
telefone.
- **Efeito:** com a chave nova, os resumos guardados deixam de bater com o mesmo telefone. As suspensões pelo telefone somem
  (a conta nova com o mesmo número volta a poder pagar na entrega). As suspensões pela conta ficam. Os códigos das entregas
  que já saíram com a chave velha também param de bater (o caixa libera "sem o código").
- **Quando:** só se a chave vazar ou por ordem do responsável. Não há versão da chave guardada: depois da troca, não dá
  para saber quais resumos eram da chave velha.
- **Como:**
  1. Escolha um horário sem entregas na rua.
  2. Gere a chave nova (32 bytes em base64, por exemplo `openssl rand -base64 32`) e troque `ERP_CHAVE_ENTREGA` no cofre do
     servidor (`segredos/erp.env`), na loja e na gestão ao mesmo tempo. Em produção, só depois do "Publique tudo".
  3. Reinicie a loja e a gestão.
  4. A lista "Contas suspensas" da gestão (Configurações, Loja online) não muda: ela é por pedido, e a conta de cada pedido
     continua suspensa. O que deixa de funcionar é barrar uma conta NOVA com o mesmo telefone.
  5. Anote a troca (data e motivo) no cérebro.

**Riscos e o que fica para depois.**
- Os backups guardam os resumos (e, por cerca de 4 semanas, o telefone de antes da anonimização: B6, acima). Quem tiver a
  chave das entregas e um backup acha os números testando todos (é um pseudônimo, acima).
- O "outro motivo" que os sócios nunca decidem guarda o resumo até o prazo de 2 anos (H32). Aparece na tela "Para decidir"
  dos sócios.

**Testes** (PostgreSQL real, papéis reais; `packages/dominio/testes/lgpd-telefone-calote.teste.ts` e
`packages/banco/testes/migracao-0143.teste.ts`):
- calote, a conta apagada (na hora e pelo worker) e a conta nova com o mesmo telefone, escrito em outro formato: continua
  suspensa na revisão do carrinho, no "Pagar" e no banco; o sócio libera e ela volta a poder;
- resolvido (pago na 2ª tentativa, cancelado sem culpa, entregue de primeira, decidido "não suspende"): o resumo sai; em
  aberto (cancelado a pedido do cliente, "outro motivo" sem decisão, decidido "suspende"): o resumo fica até o perdão;
- o mesmo telefone em formatos diferentes dá o mesmo resumo; números e chaves diferentes, não;
- nenhum telefone em claro sobra depois da anonimização (varredura de todas as colunas de texto, JSON e bytea do banco);
- o resumo não aparece nas respostas da loja e da gestão, no banco (fora da própria coluna) nem no console;
- as corridas: o perdão com a transação aberta e a exclusão da conta; o worker com a transação aberta e o perdão; os dois
  ao mesmo tempo, várias vezes; o Pago e a decisão "suspender" cruzados (a decisão é recusada);
- o banco recusa: apagar o resumo de um problema em aberto, mudar, esvaziar a tabela, gravar sem resumo, com o tamanho
  errado, fora do "Pagar" ou sem o pedido para pagar na entrega, e o pedido para pagar na entrega sem o resumo; a loja não
  lê, não muda, não apaga e não executa a função da suspensão direto; a gestão e o worker não têm nada;
- o prazo de 2 anos (H32): o vencido sai e fica o registro (sem o resumo); a suspensão pelo telefone acaba e a da conta
  continua; o não vencido fica; ninguém tira antes (nem o dono, nem o worker direto, nem um registro inventado); as corridas
  com o Pago e com o perdão;
- a resposta pública: suspenso pelo telefone, pedido em aberto de outra conta com o mesmo telefone e a loja sem a chave dão
  exatamente a mesma resposta; o motivo exato fica só na auditoria;
- a migração: ida (os pedidos de antes sem resumo), volta letra por letra, ida, volta recusada com resumo de pedido
  anonimizado.

## Adendo de 29/12/2026: a observação do item e o pedido parado (pendências B4 e B5; migração 0177)

**B4, a observação do item (construída).** A observação que o cliente escreve no item (`pedido_item.observacao`, texto
livre: "sem cebola, é da Maria do apto 12") agora sai junto com o contato, com a **mesma regra e o mesmo prazo** dos outros
dados do pedido (a função `loja_pedido_anonimizavel`): da conta apagada, quando o pedido conclui; sem conta, 90 dias depois
do fim; e o pedido parado (B5, abaixo). Vale para a loja online e o totem.
- A observação vira vazia (nula), que é o "sem observação" de sempre. O item fica: produto, quantidade, escolhas, preço
  aplicado, o que foi tirado. Os valores, os pagamentos, o fim, a baixa do estoque e a nota fiscal não mudam (a nota não
  leva a observação).
- A observação também estava copiada na descrição do ticket da produção (o pedaço " · Obs.: ..."). Esse pedaço sai junto;
  o resto da descrição (o produto, o tamanho, os adicionais) fica. Se a descrição tinha sido cortada no limite de 500
  letras no meio da observação, sai do último " · Obs.: " até o fim, só se o que sobrou for o começo da observação.
- O banco só aceita essa troca (tirar a observação, nada mais) num pedido que já pode ser anonimizado, para qualquer papel.
  Os pedidos anonimizados antes desta mudança perdem a observação na próxima volta do worker (de hora em hora).
- Fica de fora: a observação da comanda da mesa e do balcão (não é pedido online; entra com a pendência do nome da mesa,
  acima) e o papel impresso.

**B5, o pedido parado: H33. APROVADA pelo responsável em 29/12/2026 ("Pode aprovar os 90 dias").** O pedido online que
nunca termina (nem fechado nem cancelado) nunca era anonimizado. **Prazo: 90 dias depois de criado**, como o exemplo da revisão, para o pedido
sem conta e o da conta apagada (o da conta que continua existindo, nunca, como antes).
- **Recomendação da sessão (aceita):** aprovar os 90 dias. É o mesmo prazo do pedido concluído sem conta; um pedido online parado há 3 meses
  é carrinho abandonado (o Pix venceu) ou esquecimento; e o pedido com dinheiro ou cobrança pendente fica de fora (abaixo).
- O prazo fica num lugar só (a função `loja_pedido_parado_prazo()` no banco). Para mudar: uma migração nova troca só essa
  função.

**Nunca com o pagamento em aberto ou em conferência** (vale para todo pedido online, concluído ou parado; o banco confere):
- a cobrança online `criando` ou `aguardando` (o cliente ainda pode pagar), `incerto` (o cartão que o provedor não
  confirmou nem negou) ou `estorno_pendente` (a devolver), ou com a consulta ao provedor pedida e ainda sem resposta;
- a devolução ainda não terminada (`pendente`, `enviado`, `falhou`, `a_conferir`; terminadas: `estornado` e
  `resolvido_a_mao`);
- o Pix do caixa `aguardando`;
- o Pix online vencido ou que falhou depois de gerado (`expirado`/`falhou`) que o provedor ainda não confirmou como não pago
  depois da validade (migração 0139): enquanto o worker ainda pergunta ao provedor (os 30 minutos da 0139, até ele marcar) e
  por **30 dias** depois do alerta "Pix não conferido" para a gerência. Se o cliente pagou e o banco não avisou, a gerência
  precisa achar o pedido e devolver. Depois dos 30 dias, libera (o alerta já mandou conferir no banco). Vale para o pedido
  concluído, o parado e o da conta apagada (a exclusão não tira o contato desse pedido na hora; o worker tira depois).
  **Decisão do coordenador em 29/12/2026** (revisão do PR 694, 2ª rodada, L1): antes, esse pedido saía com o prazo normal e,
  com a conta apagada, na hora, até dentro dos 30 minutos em que o sistema ainda pergunta ao provedor.
- o cartão online sem confirmação da operadora: enquanto o sistema ainda confere (`incerto`) e, depois que o prazo da
  conferência acaba (`falhou` com o motivo `sem_confirmacao` e o alerta "Cartão online sem confirmação" para a gerência
  conferir no painel do provedor e, se foi cobrado, devolver), por **30 dias depois do alerta** (a hora do alerta; com a
  cobrança encerrada há menos de 30 dias, segura sem procurar o alerta). Mesmo princípio e mesma decisão do coordenador do
  Pix (29/12/2026); vale para o concluído, o parado e a conta apagada. Fica de fora o cartão presencial do totem, que tem a
  conferência dele.
- E, só no pedido parado: a cobrança online `pago`, um pagamento registrado no pedido que não foi devolvido, e o "pagar na
  entrega" (a entrega não aconteceu). Nesses casos o dinheiro entrou ou a cobrança existe e o pedido não terminou: alguém
  precisa resolver, e pode precisar falar com o cliente. O pedido fica com o contato até a gestão fechar ou cancelar;
  depois vale a regra do concluído.
- Terminadas e sem dinheiro (`expirado`, `falhou`, `estornado`): o parado é anonimizado no prazo.

**Riscos.** A hora da criação é gravada por quem cria o pedido (a loja, o totem). Como no B1, quem tem acesso de escrita
poderia criar um pedido "antigo" e ele perderia o contato cedo (não expõe dado). O banco usa a hora mais nova entre a do
pedido e a do pedido online.
- **Corrigido na revisão do PR 694 (L1):** o texto antes dizia "estraga o próprio pedido", e não era só isso. A loja
  comprometida conseguia gravar um pedido online apontando para um pedido ALHEIO que não é online (um balcão de 100 dias,
  por exemplo), e o worker anonimizava esse pedido (o nome dele virava "Cliente" e a observação dos itens saía). Agora o
  banco recusa, num gatilho da 0177 (`loja_pedido_so_em_pedido_online`): a loja pública só grava o pedido online num pedido
  do canal delivery (o que ela mesma abre; um pedido online por pedido), e o totem só o do totem num pedido aberto pelo
  autor técnico do totem. A gestão, o worker e o dono do banco não passam por essa conferência.
- **Pendência:** a recusa vale para a loja e o totem. A regra completa ("o pedido online só existe em pedido online, para
  qualquer papel") pediria conferir também a gestão e o dono, e muitos testes antigos montam pedidos online direto no banco;
  fica para depois.
- **Pendência (revisão do PR 694, L4):** um pedido que o banco recusasse anonimizar faria a volta inteira do worker falhar
  (uma transação só), de hora em hora, e a gerência não recebe aviso; só o registro do worker mostra a falha. O caso conhecido
  (o item já tirado da rodada aberta) foi corrigido e tem teste. Outra causa (2ª rodada da revisão, L3): um pedido que muda
  no meio (outra transação mexe nele entre a escolha da volta e a anonimização, e o banco recusa a troca) derruba a rodada
  inteira, com até 500 pedidos. Falta o aviso (ou pular o pedido com problema e avisar); fica para depois.
- **Corrigido na 2ª rodada (L4):** a descrição do ticket era cortada no limite de 500 por unidade de 16 bits e podia partir um
  emoji ao meio; aí a anonimização não reconhecia o começo da observação. Agora o corte é por caractere de verdade
  (`descricaoDoTicket`, em `pedidos-comum.ts`). Só muda o texto cortado; o ticket, a baixa e o envio são os mesmos.

**Testes** (PostgreSQL real, papéis reais; `packages/dominio/testes/loja-acompanhar.teste.ts` e
`packages/banco/testes/migracao-0177.teste.ts`):
- a observação e o pedaço dela no ticket somem com 91 dias do fim, não com 89; o pedido, os itens, os valores, o
  pagamento, o fim, a baixa e o ticket continuam; a comanda na gestão abre igual e o relatório de vendas dá o mesmo;
- o parado sem conta: com 89 dias de criado, não; com 91, sim (o contato, o nome e a observação, também a do item já
  tirado); com a cobrança aguardando, em conferência ou paga, nunca;
- rodar duas e três vezes não muda nada (nem a hora da anonimização, nem o ticket, nem os itens);
- o banco recusa tirar a observação antes do prazo, trocar por outra, mudar outra coluna junto, mexer no ticket de outro
  jeito e apagar; a gestão e o worker não executam os ajudantes;
- cada guarda do dinheiro em aberto segura sozinha (revisão do PR 694, B1): cobrança `incerto`, `estorno_pendente`,
  devolução `a_conferir` e Pix do caixa `aguardando` em pedidos CONCLUÍDOS há 91 dias; cobrança `pago` (sem pagamento
  registrado), pagamento registrado não devolvido (sem o `pago`) e "pagar na entrega" em pedidos PARADOS há 91 dias. Cada
  pedido podia ser anonimizado sem a guarda; com ela, nada sai. Sabotagem: sem as 6 guardas, os 6 casos ficam vermelhos;
- a loja não grava um pedido online num balcão de 100 dias, e o totem não grava o pedido do totem num pedido alheio (só no
  que ele mesmo abre) (L1 e L2 das revisões);
- o Pix vencido sem a resposta do provedor: ainda perguntando e com o alerta de 29 dias, o contato fica (concluído, parado e
  conta apagada, que não sai na hora); com o alerta de 31 dias, sai;
- o cartão online sem confirmação, nos mesmos três momentos: conferindo (`incerto`) e com o alerta de 29 dias (também com a
  cobrança encerrada há 35 dias, o worker atrasado), o contato fica; com o alerta de 31 dias, sai;
- a descrição do ticket cortada no limite: só sai o pedaço que é mesmo o começo da observação, procurando do fim para o
  começo (`Pão · Obs.: vegano (G) · + Bacon · Obs.: sem s` com a observação "sem sal" fica `Pão · Obs.: vegano (G) · + Bacon`;
  L2);
- a migração: ida, volta (as funções da 0137 e as do item letra por letra) e ida.

## Atualização de 29/12/2026 (pendência B4 da revisão do PR 493, só o `ip_resumo`)
- `loja_pedido.ip_resumo` passa a ser um **HMAC-SHA256 com uma chave própria da loja**, fora do banco (`ERP_CHAVE_IP_LOJA`:
  32 bytes em base64, no cofre, só no serviço da loja; `packages/dominio/src/loja-ip-resumo.ts`). Antes era um SHA-256 do IP
  sem sal: com uma cópia do banco, quem conhece um IP conferia se ele fez pedidos. O formato no banco não muda (32 letras
  hexadecimais); serve só para o teto de pedidos esperando o pagamento por IP (decisão 0057).
- Os resumos antigos ficam como estão (não se recalcula dado gravado). Efeito da troca: por alguns minutos, um pedido de antes
  ainda esperando o pagamento não conta no teto por IP do mesmo cliente (o de telefone e o de conta continuam).
- Sem a chave: nos testes e no desenvolvimento, uma chave de mentira; na **produção** (`ERP_AMBIENTE=producao`) a loja **não
  sobe** (mensagem clara na partida); nos outros ambientes (homologação sem a chave, treino, testes de tela) o "Pagar" funciona
  e não grava resumo nenhum (nunca o sem sal), e o registro avisa que o teto por IP está desligado. Chave torta: a loja não sobe.
- Na homologação, o `atualizar.sh` e o `preparar-servidor.sh` criam a chave em `segredos/erp.env` e o compose a passa só à loja.
  Fica fora do kit de recuperação (`infra/backup/kit.sh`): trocar a chave só tem o efeito descrito acima.
- **Pendência para a implantação da produção (E23):** a pasta `infra/producao/` precisa passar `ERP_CHAVE_IP_LOJA` à loja (sem
  ela, a loja de produção não sobe).
- A outra parte da B4 (`pedido_item.observacao`) é do PR 694 (migração 0177).
- **Na anonimização (0177), mudança da 0195 (revisão do PR 719, L5):** o pedido cujo Pix online a conferência do worker
  desistiu de conferir (decisão 0057, atualização de 29/12: "falhou" sem confirmação e o alerta "Pagamento online não conferido")
  segura o contato por **30 dias depois do alerta**, como o cartão sem confirmação: a gerência pode precisar achar o cliente para
  devolver. A volta da 0195 devolve a função da 0177 letra por letra.
- O ensaio da homologação confere que só a loja recebe `ERP_CHAVE_IP_LOJA` (a gestão, o worker e o totem não).
