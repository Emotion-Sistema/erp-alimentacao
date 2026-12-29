# 0014: homologação na VPS, publicação automática da main

- Data: 14/11/2026
- Status: aceita (E06); servidor preparado e no ar em 15/11/2026
- Assunto da sessão: E06, homologação
- Complementa: decisões 0003 (arquitetura), 0004 (regras de operação) e 0010 (papéis do banco)

## Contexto
A VPS de testes (Hostinger KVM 2, Ubuntu 26.04, IP 187.53.114.38) foi contratada sem
configuração. A sessão do Claude não alcança o servidor e não pode ver credencial nenhuma. O
responsável não é programador: o preparo precisa ser um passo só, sem ferramenta no
computador dele.

## Decisão
1. **Preparo em um passo.** O responsável cola uma única linha (`infra/homologacao/colar-no-terminal.txt`,
   que é o `inicio.sh` em base64) no terminal do navegador do painel da Hostinger. É uma
   linha só porque esse terminal acrescenta sinais ao texto colado (`^[[200~` no começo e
   `~` no fim) e estragou o primeiro bloco de várias linhas, em 14/11/2026. O CI confere
   que a linha é igual ao `inicio.sh`. O bloco gera no servidor uma chave
   **só de leitura** do repositório e mostra a parte pública. O responsável cola essa parte
   no GitHub (Settings → Deploy keys, sem permissão de escrita). Depois o servidor baixa o
   código e roda `preparar-servidor.sh`, que faz o resto:
   - atualizações do sistema e atualizações de segurança automáticas;
   - Docker;
   - firewall (só 22, 80 e 443);
   - fail2ban no SSH;
   - segredos;
   - atualização automática;
   - primeira montagem;
   - login do dono.
2. **Publicação automática da `main`, puxada pelo servidor.** Quando o CI de um push na
   `main` passa, o GitHub Actions avança a branch `homologacao` até aquele commit. O avanço
   é feito sem forçar e só para a frente. O servidor confere essa branch a cada minuto
   (systemd) e faz o seguinte:
   - se o atualizador da versão nova for diferente, passa a vez a ele, que faz o resto (decisão 0067, desde 16/12/2026);
   - monta a imagem;
   - copia o banco (guarda as 10 últimas cópias);
   - aplica as migrações;
   - troca a versão;
   - confere a saúde (a gestão responde com o commit novo; loja, site e worker de pé).

   O servidor só implanta um commit que **está na `main` e vem depois da versão no ar**
   (recusa voltar no tempo e commit de fora da `main`). Se algo falhar, volta para a versão
   anterior e não tenta mais aquela versão. Uma falha
   de rede na montagem ganha até 3 tentativas. Depois o Actions espera `/api/saude` mostrar
   o commit novo (ou uma versão mais nova que já o inclua): se não mostrar em 30 min, o
   fluxo falha e o GitHub avisa. Não há disparo manual: só commit com CI verde é marcado.

   **Nenhuma senha ou chave do servidor fica no GitHub**, e o Claude não vê nenhuma.
   Migração não é desfeita na volta (as migrações são só de adicionar; skill
   `migracao-segura`): para isso existe a cópia feita antes.
3. **Endereço sem domínio:** `https://gestao.187-53-114-38.sslip.io` (também `loja.`,
   `site.` e `totem.`, este desde 25/12/2026, decisão 0066). O sslip.io devolve o IP escrito no nome, então funciona sem comprar domínio, e
   o Caddy tira o certificado HTTPS sozinho (Let's Encrypt, com ZeroSSL de reserva). Quando
   houver domínio (pergunta 56 do questionário), troca-se `ERP_DOMINIO` no servidor. Todo
   o ambiente responde `X-Robots-Tag: noindex` para não aparecer em buscador.
   O sslip.io **não está na lista de sufixos públicos**, então qualquer `*.sslip.io` conta
   como "o mesmo site". Por isso os cookies de sessão e da estação usam o prefixo
   `__Host-` em produção e homologação: o navegador não deixa outro endereço gravar um
   cookie com esse nome. Pelo mesmo motivo o limite de certificados do Let's Encrypt é
   dividido com todo o mundo que usa sslip.io. O preparo pede um e-mail opcional para o
   certificado, que liga a reserva pela ZeroSSL. Se mesmo assim não sair certificado, o
   plano B é o domínio (pergunta 56).
4. **Papéis separados do PostgreSQL** (pendência da 0010), criados a cada implantação por
   `packages/banco/src/papeis.ts`:
   - `erp_dono` é o dono do esquema e só as migrações o usam;
   - `erp_app` (telas e API) lê, grava e altera, mas **não apaga linha, não esvazia
     tabela, não muda o esquema e não vê o controle de migrações**. É o RC-17 garantido
     também no banco;
   - `erp_worker` tem o mesmo do `erp_app`, mais o esquema `fila` (pg-boss), que é dele.

   O banco não tem porta aberta: só o Caddy publica portas.
5. **Segredos gerados no próprio servidor** (`/opt/erp/segredos/erp.env`, só root, permissão 600):
   - as senhas dos 4 papéis do banco;
   - `ERP_CHAVE_SEGREDOS` (chave que cifra o segundo fator).

   Nunca saem da máquina e nunca são trocados por um novo preparo, porque trocar a chave
   apagaria o segundo fator de todo mundo. Isso atende "segredos só em cofre": nada vai ao
   Git, a log, a docs, ao cérebro ou ao ambiente da nuvem.
6. **Login do dono no primeiro acesso** (`prepararPrimeiroAcesso`, `erp primeiro-acesso`):
   - o servidor pergunta no terminal o nome da empresa, da loja, o nome e o login do dono, e a
     senha sem mostrar na tela;
   - só funciona com o banco **vazio de pessoas**, uma vez (trava contra dois ao mesmo tempo);
   - cria os turnos (08h-15h30, 15h30-23h30) e os setores, e fica na auditoria.

   As outras pessoas são cadastradas pela tela Funcionários, com permissão e auditoria. Na
   homologação **não há dados fictícios nem a senha de teste** (o endereço é público).
7. **Imagem única** (`infra/homologacao/Dockerfile`) para gestão, loja, site, worker e
   migrações. Na homologação ela é montada no próprio servidor. A regra "não compilar no
   servidor de atendimento" vale para a produção (E23), onde a imagem virá pronta do GitHub.
8. **Ensaio em todo PR:** o CI roda `infra/homologacao/ensaio-local.sh`. Ele usa a mesma
   imagem, compose e Caddy, com domínio `localhost`, e confere:
   - migrações duas vezes;
   - o que o `erp_app` não pode fazer;
   - o primeiro acesso;
   - HTTPS e cabeçalhos;
   - loja e site;
   - HTTP indo para HTTPS;
   - login pelo proxy (cookie `Secure`, segundo fator pedido, outra origem recusada, IP
     registrado);
   - o worker com a fila.

   Desde 16/12/2026 o CI não baixa nada do Docker Hub (que recusou os runners: "authentication required" e 429):
   o PostgreSQL dos testes e, com `ERP_ENSAIO_ESPELHO=mirror.gcr.io/library/`, o Node da montagem e o banco e o Caddy
   dos compose da homologação e do treino vêm do espelho `mirror.gcr.io`; sem a variável (servidor), nada muda.

## Comandos no servidor
`erp situacao` (versão no ar e contêineres), `erp registros`, `erp atualizar [--de-novo]`,
`erp primeiro-acesso`.

## Limites conhecidos
- Quem tem escrita no repositório pode pôr código na `main` e, portanto, no servidor (que
  roda como root). No plano gratuito do GitHub não há proteção de branch em repositório
  privado (decisão 0009): a barreira é a trava do repositório e o CI. Rever antes da E23.
- O ensaio exercita o papel `erp_app` no login e no primeiro acesso; a suíte de testes roda
  como superusuário. Um `DELETE` novo no domínio passaria no CI e só falharia na
  homologação (a volta automática segura). Desde 29/12/2026 `apps/gestao/testes/matriz-api.teste.ts`
  chama todas as rotas, de todos os cargos, numa conexão no papel `erp_app` com as permissões da
  implantação (`bancoDoPapel`, `PERMISSOES_DAS_TABELAS`); um teste confere que é esse papel e que
  ele não apaga a auditoria. Isso cobre de verdade o login, a sessão e o segundo fator, a
  gravação na auditoria, as leituras e o que cada rota faz antes de validar o corpo. **Não cobre
  as gravações**: a matriz chama as rotas de escrita com corpo vazio ou alvo inexistente, e elas
  param na validação antes do SQL (o revisor pôs um `DELETE` sem permissão dentro de uma rota
  de gravação e a matriz passou 30 de 30). **Pendente (aberta):** uma gravação nova sem
  permissão ainda passa no CI e só falha na homologação. Próximo passo sugerido: rodar no papel
  `erp_app` os testes da API que gravam de verdade (com corpo válido e alvo existente).

## SSH só por chave (15/11/2026)
O responsável cadastrou a chave dele no painel e entrou com ela. Desde então o atualizador
roda `ssh-so-chave.sh` a cada minuto: se o root tem chave cadastrada, confere antes com
`sshd -t` e só então grava `/etc/ssh/sshd_config.d/00-erp-so-chave.conf` (sem senha, root
só com chave) e confirma com `sshd -T -C user=root,...`. Se a chave sumir, a senha volta
sozinha. Escreve no registro só quando a situação muda.
Para voltar a aceitar senha: `erp ssh-senha ligar` (e `desligar` para refazer).
Conferido pelo responsável em 15/11/2026, já no ar: a senha é recusada no SSH e o terminal do
navegador da Hostinger continua abrindo (é o acesso de emergência se a chave se perder).

## Fica para depois (com etapa)
- ~~**Limite de requisições** no login e nas rotas públicas: o login já bloqueia por
  tentativas (E03); o limite por IP entra antes do site e do delivery públicos (Portão 3).~~
  Feito em 26/12/2026: veja "Limites da gestão na internet (Portão 3)" abaixo.
- **Web Push** (chaves VAPID no servidor): com os avisos com aplicativo fechado (0013).
- **Backup fora do servidor e ensaio de restauração:** homologação só tem dados de teste;
  obrigatório antes da produção (E23, skill `ensaio-restauracao`).
- **Instalar o atalho num Android real:** roteiro 👉 da E06.

## Limites da gestão na internet (Portão 3, 26/12/2026)
Status: **aceita**; H-P3-1 a H-P3-8 **APROVADAS pelo responsável em 25/12/2026** ("Aceito as regras"); os textos revistos de H-P3-1, H-P3-2 e H-P3-7 **APROVADOS pelo responsável em 26/12/2026** ("ok" às 3 regras). Vem da revisão de segurança do Portão 3
(parte B, achados A1, A2 e M5), branch `fix/portao3-gestao-limites`.

**O problema.** A gestão está na internet e não tinha limite por endereço em rota nenhuma. Com isso:
- 200 logins inventados seguidos, do mesmo endereço, davam 200 respostas 401, cada uma com o argon2 (cerca de 45 ms de
  processador) e uma linha nova na auditoria;
- 5 senhas erradas na matrícula 8, de 5 endereços diferentes, bloqueavam a pessoa por 15 minutos, inclusive para a senha
  certa. Qualquer um na internet deixava caixa, atendentes e motoboys sem entrar, com 5 pedidos a cada 15 minutos;
- o corpo do pedido não tinha teto: 300 MB mandados ao login eram lidos inteiros, sem sessão (+624 MB de memória);
- quem tinha a senha de um sócio tentava 480 códigos do segundo fator por dia, e ninguém ficava sabendo.

**O que foi feito** (o desenho do bloqueio segue a ideia do "aparelho que pediu o código" da conta da loja, decisão 0053,
item 12):
1. **Aparelho conhecido.** Toda entrada COMPLETA (com o segundo fator concluído, quando o cargo pede) grava no aparelho um
   cookie (`erp_aparelho`, HttpOnly, 400 dias, renovado a cada entrada) ASSINADO pelo servidor com a chave dos segredos, e
   liga o aparelho à pessoa na tabela `aparelho_conhecido_pessoa` (migração 0130). O aparelho é conhecido **só para as
   pessoas que já entraram com sucesso nele** (revisão do PR 467, MÉDIO 2): o cookie de outra pessoa vale como de fora.
   Desligar a pessoa revoga as ligações dela. A tabela guarda quem liberou, quando e a revogação (quem, quando, por quê),
   para a ideia aprovada do "aparelho liberado pelo QR do sócio" (`cerebro/ideias-do-cliente.md`), construída na decisão
   0075 (migração 0152): o aparelho liberado é um aparelho conhecido com nome, quem liberou e quando, e com "Exigir aparelho
   liberado" ligado só ele entra.
   - **No aparelho conhecido**, vale o bloqueio de sempre: 5 senhas erradas travam a pessoa por 15 minutos (em todo lugar)
     e avisam os sócios investidores, se for sócio ou programador.
   - **De fora** (sem o cookie: outro aparelho, outro navegador, um estranho), as tentativas contam à parte e NUNCA travam
     a pessoa nos aparelhos conhecidos (H-P3-1). Tetos de fora (só erros contam; acertar devolve):
     - do mesmo endereço para a mesma pessoa: 5 em 10 minutos e 20 por dia. Chegou: aquele endereço fica trancado para a
       pessoa (nem a senha certa entra dali). Acertar dali zera esses erros;
     - do mesmo endereço, somando todos os logins (uma senha comum testada em muitas contas): 20 em 10 minutos e 100 por dia;
     - para a mesma pessoa, somando todos os endereços: 20 por hora e 50 por dia. Chegou: a porta de fora fica trancada para
       ela; nos aparelhos conhecidos, ela entra normalmente. Sócio e programador: os sócios investidores recebem o aviso
       ("tentativas de fora trancadas"), com chave própria de agrupamento.
     - O login que não existe tem os mesmos tetos (pelo que foi digitado, resumido): a resposta não revela quem existe. Ele
       tem também um teto geral de todos os endereços: 1.000 em 10 minutos (revisão do PR 467, MÉDIO 3). **Com esse teto
       cheio**, toda tentativa pelo endereço sem aparelho ligado à pessoa recebe a mesma recusa ("muitas tentativas"),
       exista o login ou não, sem conferir a senha (mesmo código, mesmo tempo; revisão do PR 467, 2ª rodada, MÉDIO A).
     - **Aparelho da loja** (cookie válido de qualquer pessoa, ainda não ligado a quem está entrando; revisão do PR 467, 2ª
       rodada, MÉDIO B): as tentativas contam pelo APARELHO, não pelo endereço (que a loja divide com o wi-fi aberto), com
       os mesmos números (5 em 10 minutos por pessoa e aparelho; 20 em 10 minutos e 100 por dia por aparelho) e sem o teto
       geral dos inexistentes. A entrada certa liga o aparelho à pessoa. A mesma pessoa, **somando todos os aparelhos da
       loja**, tem o seu teto à parte: 20 por hora e 50 por dia (revisão do PR 467, 3ª rodada: quem juntasse cookies de vários
       aparelhos ganharia cotas novas contra a mesma pessoa). **Os dois tetos da pessoa somam:** 20 por hora pelos aparelhos
       da loja mais 20 pelos endereços, ou seja, até 40 tentativas erradas por hora e 100 por dia contra a mesma pessoa.
     - **No máximo 3 aparelhos novos por pessoa por dia** (revisão do PR 467, 3ª rodada). Acima disso a entrada funciona,
       mas não vira aparelho conhecido novo (sem cookie novo). Ligar a pessoa a um aparelho que já existe (o computador da
       loja) não conta.
     - O prazo de 400 dias do aparelho conta da última entrada certa (o cookie é renovado a cada entrada).
   - Sem o endereço confiável (fora do nosso proxy, sem `CONFIAR_PROXY=1`), tudo segue o bloqueio de sempre.
   - Os caminhos de quem já está dentro (a liberação na hora, o desbloqueio da tela do caixa, o "continuar no turno")
     seguem o bloqueio de sempre.
2. **Limites por minuto, antes de tudo** (`apps/gestao/src/servidor/limites.ts`, no banco, tabela `limite_publico`):
   contados ANTES de ler o corpo, de conferir a senha e de gravar qualquer recusa (H-P3-2). **Quem entrou conta por quem
   é, nunca pelo endereço** (revisão do PR 467, ALTO): toda a loja sai pelo mesmo endereço, com wi-fi aberto para os
   clientes, e uma rajada sem login de um cliente não pode derrubar o caixa, a cozinha e o atendimento.
   - **fusível geral** de todas as rotas: 1.200 por minuto por sessão válida ou por estação válida; 600 por aparelho
     conhecido (com 3.000 por endereço para quem tem o cookie); quem não entrou, 600 por endereço. Uma tela que consulta a
     cada 2 segundos faz 30 por minuto. Cookie inventado conta pelo endereço;
   - entrar: 30 por minuto por endereço (sem teto geral de todos os endereços). Do aparelho conhecido, 30 por minuto por
     aparelho e 120 por endereço para quem tem o cookie: quem divide a internet da loja não tira a vez dos aparelhos;
   - código do segundo fator: 20 por minuto **por pessoa** (depois da senha certa); sem sessão, 20 por endereço;
   - entrar, ativar e sair na estação da cozinha: 60 por minuto por estação válida; cookie inválido ou sem cookie, 20 por
     endereço (sortear tokens não abre baldes novos).
   - Em produção sem o endereço confiável (sem `CONFIAR_PROXY=1`), o servidor registra um erro no log e manda um aviso
     urgente aos sócios investidores e ao programador (uma vez por dia); a skill `publicar` confere isso antes de publicar.
3. **A auditoria não cresce sem fim com recusas** (H-P3-3). Vão uma vez a cada 10 minutos: a recusa por limite (por
   endereço ou aparelho) e a recusa de entrada bloqueada (por pessoa e origem). A recusa sem autor (sem sessão, por ação;
   sem estação, por motivo) vai até 20 vezes a cada 10 minutos: o uso normal (uma sessão que venceu) fica todo registrado,
   a enxurrada de um estranho não. O login que não existe, de fora, vai no máximo 200 vezes por hora. Os contadores ficam em
   `limite_tentativa` e `limite_publico` (o worker limpa o que passou de dois dias). Os erros de senha de uma pessoa
   continuam todos registrados: os tetos acima já limitam quantos são.
4. **Corpo com teto** (A2; H-P3-4). Toda rota da gestão lê no máximo 64 KB, parando no limite (e recusando antes pelo
   `Content-Length`): passou, **413**. Tetos próprios, com a permissão conferida ANTES de ler: entrar 4 KB, estação e
   código do segundo fator 1 KB; ficha técnica (gravar e prévia) 128 KB; lista de pessoas do convênio 128 KB; lista colada
   256 KB; lote de ingredientes 512 KB; página do site 300 KB; planilha cerca de 3,8 MB; fotos cerca de 10,7 MB (8 MB em
   base64). O Caddy (`infra/homologacao/Caddyfile`, bloco `comum`, vale para gestão, loja, site, totem e treino) recusa
   acima de 12 MB.
5. **Segundo fator** (M5; H-P3-5 e H-P3-6). Além dos 5 erros que bloqueiam 15 minutos, um **teto de 20 erros por dia** por
   pessoa (somando a entrada e o código digitado no aparelho do caixa). Passou: nem o código certo vale até o dia seguinte
   (o dia do relógio do banco) ou até um sócio (ou o programador) zerar o segundo fator da pessoa, que zera também o teto.
   **Cada bloqueio avisa** os sócios investidores e a própria pessoa (quem erra o código já acertou a senha: a senha pode
   ter vazado); o teto do dia tem aviso próprio.

**Regras aprovadas pelo responsável em 25/12/2026** ("Aceito as regras"; eram as hipóteses H-P3-1 a H-P3-8)
- **H-P3-1.** O bloqueio duro (15 minutos para a pessoa) só vale para erros feitos num aparelho conhecido. Quem está de
  fora tranca só a porta de fora. **Texto revisto em 26/12/2026; APROVADO pelo responsável em 26/12/2026 ("ok")** (revisão do PR 467, 2ª
  rodada, MÉDIO B): "Nos computadores e tablets da loja, mesmo antes de a pessoa entrar neles, as tentativas contam pelo
  aparelho e não pelo endereço da internet da loja. Assim, um cliente no wi-fi aberto não fecha o login dos funcionários."
  **Acréscimo da 3ª rodada (APROVADO pelo responsável em 26/12/2026):** "Somando todos os aparelhos da loja, cada pessoa tem um teto de 20 tentativas
  erradas por hora e 50 por dia; juntar cookies de vários aparelhos não dá mais chances contra a mesma pessoa."
- **H-P3-2.** Os números do item 2. Texto aprovado em 25/12: "30 entradas por minuto por endereço, 600 de fora no total,
  fusível de 3.000 por minuto". **Mudou na revisão do PR 467; APROVADO pelo responsável em 25/12/2026 ("ok"):** quem já entrou conta pela
  própria sessão, estação ou aparelho (1.200 por minuto), não pelo endereço da loja; quem não entrou, 600 por minuto por
  endereço; o teto geral de 600 entradas de fora saiu (fica só para login que não existe, 1.000 em 10 minutos); o código
  do segundo fator conta por pessoa. **Texto revisto em 26/12/2026; APROVADO pelo responsável em 26/12/2026 ("ok")** (revisão do PR 467, 2ª
  rodada, MÉDIO A): "Quando alguém enche o teto de logins que não existem (1.000 em 10 minutos, vindos de muitos
  endereços), por até 10 minutos ninguém entra pela internet de um aparelho novo, exista o login ou não. É assim para não
  revelar quem existe. Os aparelhos da loja e os aparelhos onde cada pessoa já entrou continuam funcionando." **Acréscimo da
  3ª rodada (APROVADO pelo responsável em 26/12/2026):** "Enquanto o ataque durar, esse fechamento de 10 minutos pode ser repetido sem parar por
  quem tem uns 50 endereços ou um bloco IPv6; os aparelhos da loja e os já ligados a cada pessoa continuam entrando."
- **H-P3-3.** Recusa por limite registrada uma vez a cada 10 minutos; recusa sem autor (sem sessão, sem estação) até 20
  vezes a cada 10 minutos por ação; o login que não existe no máximo 200 vezes por hora. O resto fica só nos contadores
  (dois dias).
- **H-P3-4.** Teto padrão do corpo de 64 KB; 12 MB no Caddy.
- **H-P3-5.** Segundo fator: 20 erros por dia; depois, só amanhã ou com o "zerar segundo fator" de um sócio.
- **H-P3-6.** Aviso aos sócios investidores (e à pessoa) a cada bloqueio do segundo fator, de qualquer cargo.
- **H-P3-7.** O aparelho conhecido vale 400 dias e é renovado a cada entrada. Ele não dá acesso a nada (a senha continua
  pedida); só muda qual contagem vale. **Mudou na revisão do PR 467; APROVADO pelo responsável em 25/12/2026 ("ok"):** vale só para quem já
  entrou com sucesso naquele aparelho, o cookie só sai depois do segundo fator, e desligar a pessoa revoga. **Texto revisto
  em 26/12/2026; APROVADO pelo responsável em 26/12/2026 ("ok")** (revisão do PR 467, 3ª rodada): "Cada pessoa cria no máximo 3 aparelhos
  conhecidos novos por dia. Passou disso, ela entra normalmente, mas aquele aparelho não fica conhecido. Entrar num aparelho
  que já é conhecido (o computador da loja) continua valendo."
- **H-P3-8.** Sem o endereço confiável (`CONFIAR_PROXY` desligado), os limites por endereço não contam e vale o bloqueio
  de sempre. Na homologação e na produção o compose liga `CONFIAR_PROXY=1`.

**Riscos que ficam**
- Quem entra de um aparelho novo (ou de um navegador anônimo) durante um ataque de muitos endereços contra ele pode
  esperar até uma hora (ou até o dia seguinte, se o teto do dia de fora acabar). Ele entra em qualquer aparelho onde já
  entrou (os da loja, por exemplo).
- No aparelho conhecido de uma pessoa, quem está com ele na mão (outra pessoa da equipe) consegue travar AQUELA pessoa
  por 15 minutos, como antes; as outras pessoas, não (revisão do PR 467). Fica registrado na auditoria, com o endereço.
- Quem não entrou divide o limite do endereço: um cliente no wi-fi aberto que faça mais de 600 pedidos por minuto atrapalha,
  por até um minuto, só quem ainda não entrou nem tem aparelho conhecido (um aparelho novo na loja). Quem entrou, as
  estações e os aparelhos conhecidos seguem (com um teto alto do endereço para quem entrou, 6.000 por minuto, para várias
  sessões não somarem os tetos). Recomendação: o wi-fi de clientes numa rede separada.
- Uma enxurrada de logins inexistentes de muitos endereços (1.000 em 10 minutos) fecha, por até 10 minutos, a entrada pelo
  endereço de quem não tem aparelho ligado (um aparelho novo, o primeiro acesso de casa): para não revelar quem existe, a
  recusa é igual para todos (revisão do PR 467, 2ª rodada, MÉDIO A). **O fechamento pode ser repetido sem parar enquanto
  o ataque durar**, por quem tem uns 50 endereços ou um bloco IPv6 (a cada 10 minutos ele enche o teto de novo). Os
  aparelhos da loja e os aparelhos já ligados a cada pessoa continuam entrando.
- Quem tem o cookie de um aparelho da loja na mão (o tablet ou o computador da loja) pode errar senhas por ele: 20 em 10
  minutos e 100 por dia no aparelho, 5 em 10 minutos por pessoa; trancar esse aparelho para alguém não tranca a pessoa nos
  aparelhos dela. Fica na auditoria, com o endereço.
- **Baixo (anotado na revisão do PR 467):** de fora, quando a pessoa está travada (bloqueio do aparelho conhecido), a
  resposta é 429 "muitas tentativas" já na primeira tentativa, e para um login que não existe seria 401: isso revela que o
  login existe e está travado. Aceito: só aparece depois de 5 erros num aparelho da pessoa.
- **Baixo (anotado na revisão do PR 467):** o teto de 200 registros por hora de logins inexistentes na auditoria é geral;
  numa enxurrada, os de quem digitou errado de verdade nessa hora podem não aparecer (o contador fica).
- Quem tem qualquer cookie de aparelho (de um aparelho da loja ou de onde já entrou) consegue encher o teto da loja de um
  funcionário novo, errando a senha dele: o primeiro acesso dele nos aparelhos da loja fica trancado por até 1 hora (20
  erros), ou o dia todo (50 erros). Em casa, sem cookie, ele entra normalmente (o teto pelos endereços é outro). Fica na
  auditoria, com o endereço (revisão do PR 467, 4ª rodada).
- Os contadores ficam no PostgreSQL: cada pedido grava uma linha a mais (um minuto por endereço). É o mesmo da loja.

## Alternativas descartadas
- GitHub Actions entrando no servidor por SSH: exigiria guardar no GitHub uma chave com
  acesso ao servidor e o responsável copiar uma chave privada do terminal. Puxar com chave
  só de leitura é mais simples e mais seguro.
- Imagem num registro (GHCR): exigiria um token de leitura no servidor. Fica para a produção.
- Domínio grátis da Hostinger: depende da resposta do dono (pergunta 56).


## Critério de aceite e evidência
👉 O responsável abre `https://gestao.187-53-114-38.sslip.io` e entra com o próprio login
(e configura o segundo fator). Evidência automática: o job "Ensaio da homologação" no CI e o
fluxo "Implantar (homologacao)" esperando o servidor mostrar o commit em `/api/saude`.
