# 0071: avisos no celular do pedido online (E28 parte 3)

- Data: 19/12/2026
- Status: **aceita** (19/12/2026: o responsável aprovou H1 a H10, "de resto tudo ok", com UMA mudança, a **H8**: "Treino
  deve simular tudo", o treino passa a ter os avisos no celular). A **H11** (nova, das rodadas 2 a 5 da revisão do PR
  363) foi **aprovada pelo responsável em 22/12/2026** ("ok" ao texto final, com o programador entre quem recebe o
  alerta). Branch `feat/e28-avisos`. **Migração 0087** (três tabelas novas; nada muda nas que existem). **Biblioteca
  nova: `web-push` 4.0.0** (justificativa abaixo).
- Assunto da sessão: E28 parte 3, os avisos por notificação (o responsável pediu "faça todas as partes do E28"). RC-08
  "Aplicativo do cliente": "Avisos por notificação a cada mudança de etapa [...] No Android funcionam direto; no iPhone do
  cliente, só para quem instalar o aplicativo na tela inicial. Por isso o link de acompanhamento é o canal garantido."
  Continua a 0068 (o link e a etapa calculada) e a 0070 (o aplicativo instalável, o service worker e a geração do aparelho).

## Contexto
O que já existia (lido antes de construir):
- **O link do pedido** (`/pedido/<segredo>`, 0057 e 0068): o banco guarda só o resumo do segredo; a etapa é CALCULADA do
  que já está gravado (pagamento, toques da cozinha, Peguei, Entregue, fim do pedido); a página pergunta a cada 5 s.
- **O aplicativo instalável** (0070): o service worker `/sw.js` da loja e a "geração do aparelho" (PR 353): tudo que o
  aparelho guarda de uma conta leva a geração e sai com a conta.
- **O worker** (0003): processo separado, com temporizadores próprios fora do laço da entrega à produção; fila e outbox no
  PostgreSQL, sem Redis.
- **Os segredos da homologação** (0014, 0057, 0059): o `atualizar.sh` gera no servidor, uma vez, as senhas e segredos que
  faltam (`ERP_SENHA_LOJA`, `ERP_PIX_SIMULADOR_*`), só no arquivo de segredos (só root lê).
- **Web Push** é o padrão dos navegadores: o navegador do cliente se inscreve num servidor de push DELE (Google para Chrome
  e Android, Mozilla para Firefox, Apple para Safari e iPhone, Microsoft para Edge no Windows); o nosso servidor manda o
  aviso cifrado para esse endereço (RFC 8030), cifrado para o aparelho (RFC 8291) e assinado com um par de chaves nosso
  (VAPID, RFC 8292). Não há conta, cadastro nem custo em nenhum desses servidores.
- **Não há eventos de etapa na outbox** (a etapa nunca foi um estado gravado: 0068, item 2). Os toques da cozinha, a
  retirada e o pagamento gravam cada um a sua tabela.

## Decisão
1. **Inscrição só com o toque** (H1). A página do link mostra o cartão **"Avisos no celular"** com o botão **"Avisar no
   celular"** enquanto o pedido ainda tem etapa para avisar (esperando o pagamento, ou confirmado antes de sair para
   entrega / ficar pronto para retirada). A permissão do navegador só é pedida no toque; abrir ou recarregar a página
   nunca pede (teste de tela conta as perguntas). Permissão negada: "Os avisos estão bloqueados neste navegador. Para
   receber, permita as notificações deste site nas configurações do navegador. O link continua atualizando sozinho."
   Navegador sem suporte: o cartão não aparece. **iPhone no Safari sem o aplicativo na Tela de Início**: só a explicação
   (o Safari só dá avisos ao aplicativo instalado). Com os avisos ligados: "Avisos ligados neste aparelho" e o botão
   **"Parar os avisos"** (só este aparelho, só este pedido).
2. **A inscrição fica no banco** (migração 0087, `loja_aviso_inscricao`): o pedido, o endereço do servidor de push do
   navegador, as duas chaves públicas do aparelho, o resumo do endereço (para achar a do mesmo aparelho sem a loja ler o
   endereço), a etapa que a página mostrava no toque (não avisa o que a pessoa já viu) e, no pedido da conta, a **sessão da
   conta dona**. Um número público (`ref`) vai dentro do aviso.
   - **Convidado:** quem tem o link liga (o link é a chave do pedido, como na 0068).
   - **Pedido da conta:** só a conta dona logada liga; a inscrição leva a sessão. Sem a conta, ou com outra: "Para receber
     avisos deste pedido, entre na conta que fez o pedido." (o link já diz se o pedido é de uma conta: `logado`).
   - **Prazo:** vale enquanto o link do pedido vale (a mesma regra `linkVale` da 0068: 24 h depois do fim, 7 dias no
     máximo, conta apagada invalida na hora). Depois, termina sozinha.
   - **No máximo 5 aparelhos por pedido** ao mesmo tempo (H5); o mesmo aparelho pedindo de novo recebe a mesma inscrição.
   - **Só servidores de push conhecidos** (H6): `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`,
     `*.notify.windows.com`, por HTTPS na porta padrão, sem usuário nem senha. O endereço vem do navegador do cliente: sem
     a lista, alguém poderia fazer o worker chamar um endereço interno (banco, painel). A loja confere ao gravar e o worker
     confere de novo antes de mandar.
3. **Sai com a conta** (a geração do aparelho, PR 353):
   - **No servidor:** "Sair" encerra os avisos da sessão deste aparelho; "Sair de todos" e "Apagar a conta", os de todas as
     sessões da conta, na mesma hora (`encerrarAvisosDaConta`). E o worker confere a sessão a cada envio: a sessão vencida
     ou encerrada por qualquer caminho para os avisos do mesmo jeito.
   - **No aparelho:** a ligação "inscrição -> link" dos pedidos da conta sai do aparelho e os avisos da conta que ainda estão
     na bandeja são fechados, no mesmo ponto em que os links da conta saem (`esquecerPedidosDaConta`). A ligação de pedido de
     convidado fica (como o link dele em "Meu pedido").
   - **Aviso atrasado da conta depois do "Sair"** (revisão do PR 363, item 5): um aviso que o servidor de push ainda
     guardava (até 1 hora) pode chegar depois da saída. Antes de mostrar, o service worker confere se o aparelho ainda tem
     a ligação DA CONTA daquela inscrição, gravada na geração de agora (a página copia a geração nova para o cache dos
     avisos a cada saída da conta, `/__avisos/geracao`: o service worker não lê o localStorage). Sem ela, **não mostra o
     nome nem a etapa**: mostra só "Você tem uma atualização de pedido." (título "E-MOTION"; o toque abre "Meu pedido").
     **Escolha registrada:** mostrar esse aviso genérico em vez de nada, porque o Chrome exige mostrar algo a cada aviso
     que chega (`userVisibleOnly`): sem isso ele mostra um aviso genérico dele ("Este site foi atualizado em segundo
     plano") e pode cortar os avisos do site. O de pedido de convidado não muda (o link dele fica no aparelho). Na
     dúvida (erro ao ler o cache), o genérico.
4. **O envio é do worker** (H4), num temporizador próprio de 5 s, fora do laço da entrega (nunca atrasa ticket), a partir
   do que já está gravado ("leitura das mudanças", não outbox): a cada volta, para cada pedido com inscrição ativa, LÊ o
   passo do pedido com a MESMA conta da página do link (`lerEtapaDoPedido`, separada do acompanhamento sem mudar o que ele
   faz) e cria o aviso da etapa nova. **Um aviso por etapa e por inscrição**: chave única no banco
   (`loja_aviso_envio (inscricao_id, etapa)`, sem contar os avisos "superados"); reinício, voltas juntas e dois workers não
   repetem (teste com 4 voltas ao mesmo tempo e voltas repetidas). **Dois workers na etapa final** (revisão do PR 363,
   item 1): cada inscrição é preparada numa transação que TRAVA a linha dela (`FOR UPDATE`) e só depois lê o que já foi
   avisado e o que está pendente; e o fim "pedido terminou" só é gravado se a MESMA consulta não achar aviso pendente.
   Antes, dois workers liam "nenhum pendente", um criava o último aviso e o outro gravava o fim: o último aviso nunca
   saía (o revisor reproduziu 15 de 15). Cada uma das duas proteções sozinha já segura ESSA corrida (mutações). A trava
   fica porque segura outra que o `NOT EXISTS` não segura (revisão do PR 363, rodada 2, item 5): o passo do pedido é lido
   fora da transação; um worker que leu "em preparo" um instante antes de a cozinha marcar "pronto" chegaria depois de
   outro worker já ter criado o aviso do "pronto" (ainda sem gravar de vez) e, sem a trava, criaria o "em preparo", que
   sairia DEPOIS do "pronto". Com a trava, ele espera, lê o "pronto" e não cria nada. Um teste segura o worker A no meio
   da transação e só passa com a trava (sem ela, o "em preparo" aparece). Regras:
   - nunca avisa o que a pessoa já viu (a etapa do toque), nem para trás (a cozinha desfez um "pronto"), nem uma etapa
     pulada (o pedido foi de "pago" direto a "pronto": só "pronto");
   - o aviso pendente de uma etapa que ficou para trás vira "superado" (não sai um "em preparo" velho depois do "pronto");
   - **na hora de enviar**, a etapa do aviso é conferida de novo com a do pedido (revisão do PR 363, item 2): se o pedido
     VOLTOU para antes dela (a cozinha desfez o "pronto" enquanto o aviso esperava nova tentativa) ou não anda mais
     (cancelado), o aviso não sai e vira "superado". O aviso superado não conta como etapa avisada: quando o pedido chega
     de novo à etapa, nasce outro aviso dela (uma vez só);
   - **novas tentativas** com espera de 15 s, 1 min, 5 min e 15 min; depois de 5 tentativas, "desistiu" (o link continua);
     o contador tem teto no banco (20): o aviso que chegou nele (o worker caiu no meio do envio muitas vezes) não é mais
     pego e vira "desistiu" (revisão do PR 363, item 4; sem o filtro, pegar o aviso passaria do teto e a consulta inteira
     falharia, sem nenhum aviso sair). Esse "desistiu" só pega o aviso que **não está em envio** (rodada 2, item 6): o
     que outro worker acabou de pegar (de 19 para 20) tem a próxima vez no futuro (o prazo de quem pegou) e fica com ele;
     se esse worker cair, vira "desistiu" depois do prazo;
   - **404 ou 410** do servidor de push (o navegador desinstalou, o cliente bloqueou): a inscrição termina
     ("servidor_recusou");
   - **401 ou 403** (o servidor de push não aceita a CHAVE deste servidor: o par foi trocado, ex.: servidor restaurado sem o
     kit; revisão do PR 363, item 3, e rodadas 2 e 3). Uma resposta só não encerra nada: uma versão que assine errado, um
     relógio desandado ou o servidor restaurado sem o kit encerrariam todas as inscrições. Regra (H11):
     - o **primeiro** 401/403 de um aviso vira nova tentativa daqui a **15 min**. Outra resposta no meio (ex.: 401, 503,
       403) zera a conta;
     - a **segunda** recusa seguida só encerra a inscrição ("chave_recusada") com a **prova de que a chave deste servidor
       funciona**: um aviso de OUTRA inscrição **do mesmo serviço de push** (Google, Apple, Mozilla ou Microsoft, pelo
       endereço; gravado em `loja_aviso_envio.servico`, rodada 4, item 6) saiu (2xx) **depois da recusa anterior deste aviso
       e nos últimos 30 min** (`JANELA_DA_PROVA_S`; a hora de cada resposta fica em `loja_aviso_envio.resposta_em`). O
       mesmo serviço porque uma versão que assine errado só para um deles (ex.: a Apple) encerraria todos os iPhones pela
       prova do Google. A consulta usa `now()` (não `clock_timestamp()`) e o índice `loja_aviso_envio_enviado` (serviço e
       hora; rodada 4, item 1: com o relógio que anda a cada linha, o PostgreSQL lia a tabela inteira; teste com EXPLAIN). 30 min é o dobro da espera
       entre as recusas: mais curta, uma loja com pouco movimento quase nunca teria a prova; mais longa, um aviso que saiu
       antes de uma troca de versão valeria de prova. "Depois da recusa anterior" fecha o caso do servidor restaurado
       (os avisos que saíram no servidor antigo vêm no backup, mas são de antes) e o da versão nova que assina errado (os
       de antes da troca não contam). Aviso da MESMA inscrição não é prova;
     - **sem a prova**, nenhuma inscrição termina: o aviso segue tentando a cada 15 min (até as 5 tentativas; na 5ª,
       "desistiu", contado como "sem prova"), o log do
       worker marca erro e os **sócios, o gerente geral, o administrador e o programador** (os cargos da operação,
       `CARGOS_DA_OPERACAO`)
       recebem o alerta da operação **"Avisos no celular recusados"** (no máximo a cada 6 h por pessoa; o texto diz para
       conferir o par `ERP_WEB_PUSH_CHAVE_*` do kit de recuperação);
     - a rodada 2 decidia pela volta ("mais da metade das inscrições ativas na mesma volta"). A rodada 3 da revisão mostrou
       que isso falha no dia a dia: cada volta vê 1 ou 2 recusas, e 4 inscrições recusadas uma por volta foram encerradas
       sem alerta. A conta da volta saiu: a prova por janela de tempo cobre o caso em massa (sem nenhum aviso saindo, não
       há prova) e o espalhado;
     - **com uma única inscrição ativa** (ou a única daquele serviço de push), nunca há prova: ela nunca é encerrada por
       "chave_recusada" (termina como sempre, quando o pedido termina ou o link vence) e o alerta pode repetir a cada 6 h
       enquanto o pedido estiver vivo (H11);
     - no aparelho, ao abrir o link, a página compara a chave pública da inscrição do navegador com a do servidor E
       pergunta ao servidor se a inscrição de agora do navegador (o endereço dela) está ligada a ESTE pedido (rodada 2,
       item 7: a inscrição do navegador pode ter sido refeita com outro endereço, para outro pedido, ou terminada no
       servidor). Se não (ou sem inscrição), a ligação sai e a página oferece de novo "Avisar no celular", com a mensagem
       "Os avisos deste pedido pararam neste aparelho...";
   - cada aviso é "pego" antes de sair (mais uma tentativa e a próxima vez em 2 min), numa consulta que pula o que outro
     worker pegou. Se o worker cair entre o envio e a gravação, o aviso pode sair de novo depois de 2 min: no aparelho ele
     **substitui** o anterior sem tocar de novo (mesma etiqueta), e o servidor de push troca o ainda não entregue pelo mais
     novo (cabeçalho `Topic`, RFC 8030 §5.4). É o mínimo possível sem o servidor de push confirmar a entrega.
   - Sem nada mais a avisar (saiu para entrega, pronto para retirada, cancelado, devolvido), a inscrição termina
     ("pedido_terminou").
5. **Limpeza:** toda inscrição terminada perde o endereço e as chaves do aparelho (o worker apaga; ficam a hora e o
   motivo). O gatilho só deixa a inscrição mudar para isso, uma vez, e só depois do fim; o fim nunca muda; o aviso só anda
   para a frente. Nada é apagado (RC-17): só os dados do aparelho são esvaziados.
6. **O conteúdo do aviso** (H3): título "E-MOTION" e o texto **"Pedido de Ana: saiu para entrega"** (o primeiro nome, o
   mesmo que o link mostra para qualquer pessoa que o tenha, e a etapa). Nunca endereço, telefone, valores, itens, número
   do pedido ou nome de funcionário (teste confere o texto e a lista fechada de campos). No pedido da conta, o mesmo: nada
   além do que o link mostra a quem não está logado. Convênio: "pedido confirmado"; sem nome: "Seu pedido: ...".
7. **O toque no aviso abre o link do pedido.** O banco não guarda o segredo do link (0068), então o APARELHO guarda, no
   toque em "Avisar no celular", a ligação `ref -> /pedido/<segredo>` no cache dos avisos do navegador (o service worker lê
   de lá). Sem a ligação (apagada ao sair da conta, ou outro aparelho): abre "Meu pedido". Só abre caminho da própria loja
   (`/pedido/<segredo>`); se a página já está aberta, só a traz para a frente.
8. **As chaves do Web Push (VAPID)** são segredo:
   - **Homologação:** o `atualizar.sh` gera o par uma vez, só com o `openssl` (P-256, formato conferido byte a byte), no
     arquivo de segredos do servidor, como as outras senhas: `ERP_WEB_PUSH_CHAVE_PRIVADA` (só o **worker** recebe) e
     `ERP_WEB_PUSH_CHAVE_PUBLICA` (a **loja** recebe e mostra ao navegador). O `preparar-servidor.sh` também (servidor
     novo). O contato da assinatura é `https://loja.<domínio>`. Sem as chaves, os avisos ficam desligados (o log do worker
     diz por quê, sem a chave) e nada mais para.
   - **Desenvolvimento:** o `pnpm dev` gera um par novo a cada início (nunca gravado). **Testes:** gerado na hora.
   - O worker confere que a pública é a da privada. Nada de chave em Git, log, documento ou cérebro (o ensaio da
     homologação confere que nenhuma das duas aparece nos registros e que a privada não chega à loja).
   - **Kit de recuperação** (revisão do PR 363, item 3): o par vai no kit, do mesmo jeito que a `ERP_CHAVE_SEGREDOS`
     (`erp backup kit` mostra as três linhas; `infra/backup/kit.sh`). No servidor novo, `erp backup colar-kit` troca as três
     linhas que o preparo criou pelas do kit. O nome tem de ser exatamente um dos três (rodada 2, item 1: um nome com espaço
     feito de nomes do kit passava e dizia "kit colado" sem gravar nada); qualquer outra linha, o mesmo nome duas vezes ou
     o par pela metade faz o comando falhar dizendo qual linha, sem trocar nada; a confirmação lista só o que foi conferido
     no arquivo gravado. A leitura é sem eco (`read -s`, item 2): o que se cola não aparece na tela, só "recebida: NOME".
     O arquivo novo é montado num temporário ao lado (permissão 600) que sai em qualquer saída antes da troca, até num
     kill (item 3). Sem o par, nada se perde do banco: os aparelhos inscritos param de receber (401/403; os sócios são
     alertados) e o cliente liga de novo pelo link. O ensaio de restauração dá ao servidor novo o erp.env DELE (senhas e
     chaves novas, item 8), cola o kit do original e confere que a loja restaurada mostra a pública do original, que o
     worker restaurado recebeu a privada do original (a pública que sai dela, sem imprimir a chave) e que a gestão recebeu
     a chave dos segredos do original (pelo SHA-256); o `conferir-variaveis.sh` (CI, sem Docker) confere o kit e o colar
     (nomes errados, repetidos, a confirmação, o temporário com o mv falhando e com um kill, e um terminal de mentira para
     o "sem eco").
   - **Treino** (H8, revista pelo responsável em 19/12/2026: "Treino deve simular tudo"): o treino TEM os avisos. O
     `treino.sh` (`erp treino ligar` e `atualizar`) gera, uma vez, um par **só do treino** com o mesmo gerador da
     homologação (`infra/homologacao/chaves-web-push.sh`), como `ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA` e `_PUBLICA` no
     `treino.env` (também num treino.env antigo); o compose do treino dá a pública à loja do treino (o botão "Avisar no
     celular" aparece) e o par ao worker do treino, com o contato `https://loja-treino.<domínio>`. Nunca o par da
     homologação (o banco e as inscrições são outros). Não vai no kit de recuperação (o treino é descartável). Testes: o
     `conferir-variaveis.sh` (o treino.sh cria um par de verdade num treino.env antigo, não troca no segundo atualizar, e o
     compose entrega as chaves) e o `ensaio-treino.sh` (a loja do treino mostra a pública e não tem a privada; o worker do
     treino tem a privada certa, conferida pela pública que sai dela, e liga os avisos).
9. **Biblioteca `web-push` 4.0.0** (npm, MPL-2.0, publicada em 06/11/2026; dependências `http_ece`, `jws`, `asn1.js`,
   `https-proxy-agent`). A 0010 diz "nada de criptografia escrita à mão": a cifra do RFC 8291 e a assinatura do RFC 8292
   são exatamente isso, então usamos a biblioteca de referência do Web Push para Node (`generateRequestDetails`, que só
   monta o pedido). O envio é nosso (`fetch`, sem seguir redirecionamento, 10 s no máximo, só para os servidores da lista).
   Ela não traz tipos: um arquivo de tipos só com o que usamos (`packages/dominio/src/web-push.d.ts`). Só o worker carrega
   (o módulo de envio fica fora do `index.ts`: a loja e a gestão não carregam a biblioteca).
10. **Quem pode o quê no banco** (papeis-regras.ts, a cada implantação): a **loja** só INSERE a inscrição e o fim e lê
    poucas colunas (id, ref, pedido, sessão, resumo do endereço; do fim, só o id): nunca o endereço nem as chaves do
    aparelho, nunca os avisos enviados; não muda nem apaga. O **worker** lê, insere e muda (sem apagar). A **gestão**
    (`erp_app`) também só ENCERRA (lê o id e a sessão da inscrição e grava o fim), para a exclusão a pedido da conta
    (LGPD) funcionar com o papel do aplicativo; nunca lê o endereço, as chaves nem os avisos. Um gatilho recusa a inscrição incoerente: pedido de convidado com sessão, ou
    pedido da conta sem uma sessão ativa da conta dona (uma loja comprometida não liga os avisos de um pedido da conta a
    outra pessoa).
11. **Rotas públicas novas** (H9), todas sem cache e fora da busca, erro sem detalhe interno:
    - `GET /api/loja/avisos`: a chave pública (ou nula). Limite por IP (120/min) e fusível.
    - `POST /api/loja/pedido/<segredo>/avisos` (o corpo é a inscrição do navegador, até 4 KB) e
      `POST /api/loja/pedido/<segredo>/avisos/parar` (`{ endpoint }`): Origin obrigatório e da própria loja; limite por IP
      (20/min), **por código** (10/min; no banco, só o resumo) e fusível; link errado ou vencido: **a mesma resposta 404 do
      link**.
    - `POST /api/loja/pedido/<segredo>/avisos/conferir` (`{ endpoint }`, rodada 2, item 7): responde só
      `{ "ligados": true|false }` (a inscrição com esse endereço está ativa para ESTE pedido?), comparando o resumo do
      endereço. Origin obrigatório; limite próprio (60/min por IP, 30/min por código), para abrir a página várias vezes
      não tirar o "Avisar no celular"; a mesma resposta 404 do link.
12. **RC-01:** nenhum aviso gera baixa, ticket, pagamento, entrega ou escrita fora das três tabelas dos avisos e, só
    quando a chave é recusada sem a prova (item 4), do alerta da operação na tabela `aviso` (a central de alertas da
    gestão). Teste: a volta do worker roda num papel que lê tudo e só grava nessas três tabelas (qualquer outra escrita
    daria "permissão negada"; nessas voltas nenhuma chave é recusada), e as contagens de tickets, baixas, movimentos de
    estoque, pagamentos, fins e retiradas não mudam.

## Hipóteses (H1 a H10 aprovadas em 19/12/2026, com a H8 revista; H11 aprovada em 22/12/2026)
- **H1.** O cartão "Avisos no celular" fica na página do link do pedido (onde a pessoa já está depois de pagar), e aparece
  também enquanto o Pix espera (para avisar o "pagamento confirmado").
- **H2.** **Quais etapas avisam:** na **entrega**, pagamento confirmado, em preparo, pronto e saiu para entrega; na
  **retirada**, pagamento confirmado, em preparo e **pronto para retirada** (o "pronto" da cozinha vira "pronto para
  retirada" no Peguei do balcão, logo depois; dois avisos seguidos seriam barulho). "Na fila" não avisa (é logo depois do
  pagamento). "Entregue" na retirada não avisa (a pessoa está no balcão).
- **H3.** O texto é "Pedido de <primeiro nome>: <etapa>", título "E-MOTION". Nada de previsão no aviso.
- **H4.** **"Quando a previsão muda" (RC-08) fica fora desta parte:** a previsão muda o tempo todo (de 5 em 5 minutos no
  relógio), e um aviso a cada mudança seria barulho; o link mostra "A previsão mudou" quando a cozinha atrasa. Se quiser,
  um aviso único quando a cozinha passar do prometido (o mesmo critério do aviso ao atendente) entra num PR próprio.
- **H5.** No máximo **5 aparelhos** recebendo os avisos do mesmo pedido.
- **H6.** **Só os servidores de push dos navegadores conhecidos** (Chrome, Edge, Samsung, Opera, Firefox, Safari).
  Navegador com outro servidor: o botão responde "Não deu para ligar os avisos neste navegador." (o link continua).
- **H7.** **Cancelamento e devolução não avisam** (o pedido cancelado com o Pix devolvido): a pessoa vê no link. Se quiser,
  "Pedido de Ana: cancelado, o pagamento volta sozinho" entra depois.
- **H8.** ~~O treino fica sem avisos por enquanto.~~ **Revista pelo responsável (19/12/2026): "Treino deve simular
  tudo".** O treino tem os avisos, com um par de chaves só dele (item 8).
- **H9.** Limites: 10 por minuto por link e 20 por IP para ligar ou parar.
- **H10.** O aviso vale **1 hora** no servidor de push (celular desligado por mais tempo não recebe aviso velho; RFC 8030
  `TTL`); "pronto", "pronto para retirada" e "saiu para entrega" vão com urgência alta.
- **H11** (aprovada em 22/12/2026). 401/403 (o servidor de push recusa a chave do nosso servidor): **15 min** entre a primeira e a segunda recusa;
  a segunda só encerra a inscrição se **outro aviso, pelo MESMO serviço de push (Google, Apple, Mozilla ou Microsoft),
  saiu depois da primeira recusa e nos últimos 30 min** (prova de que a nossa chave funciona naquele serviço). Sem essa
  prova, nenhuma inscrição é encerrada e recebem o alerta "Avisos no celular recusados" os **sócios, o gerente geral, o
  administrador e o programador**. O alerta é "normal" (não urgente: o link do pedido continua atualizando) e repete no máximo a cada 6 h
  por pessoa. **Com uma única inscrição ativa** (ou a única daquele serviço), nunca há prova: ela nunca é encerrada por
  isso, e o alerta pode repetir a cada 6 h enquanto o pedido estiver vivo.

## Alternativas descartadas
- **Eventos de etapa na outbox, gravados por quem toca** (tablet, Peguei, Entregue, pagamento): obrigaria a mexer em todas
  essas transações (RC-01: a baixa e o ticket estão nelas) para gravar um estado que hoje é calculado (0068, item 2). A
  leitura das mudanças pelo worker usa a mesma conta da página e não toca em nada disso.
- **Guardar o segredo do link (ou cifrado) para pôr no aviso:** a 0068 descartou (o banco com o segredo puro abriria todos
  os pedidos; cifrado, a chave teria de ir à loja pública). O aparelho já sabia o link: guarda ele.
- **Escrever a cifra e a assinatura à mão com `node:crypto`:** contraria a 0010. (O TESTE tem uma decifragem própria, de
  propósito independente da biblioteca, para provar que a cifra está certa.)
- **Serviço pago de notificações (OneSignal, Firebase Cloud Messaging com conta):** custo, conta nova e dados do cliente
  fora da casa; o Web Push padrão não precisa de nada disso.
- **Deixar a biblioteca mandar (`sendNotification`):** ela só fala HTTPS, segue a configuração de proxy dela e não deixa
  limitar o destino; o `fetch` nosso, sem redirecionamento e com a lista, fecha o caminho para endereço interno.
- **Avisar sem o toque (pedir permissão ao abrir a página):** os navegadores bloqueiam ou escondem; e o pedido do
  responsável é só com o toque.

## Consequências
- Mais uma tarefa no worker (5 s, leve: só os pedidos com inscrição ativa). Sem chaves, só limpa.
- O worker passa a chamar servidores de fora (Google, Mozilla, Apple, Microsoft), pela internet do servidor. Na
  homologação, nada muda no Caddy nem nas portas.
- O iPhone só recebe com o aplicativo instalado na Tela de Início (limite do Safari; o RC-08 já previa). O link continua
  sendo o canal garantido.
- Um aviso pode, raramente, sair duas vezes (worker caiu no meio): no aparelho ele substitui o anterior sem tocar de novo.
- A página de Privacidade (provisória desde a E25.7, para revisar com o jurídico) deve passar a citar os avisos no celular:
  o endereço do servidor de push do navegador e as chaves do aparelho ficam guardados só enquanto o link do pedido vale e
  são apagados quando a inscrição termina. Anotado para a revisão do texto (nenhum texto jurídico mudou aqui).
- **Fica para antes do "Publique tudo" da loja online:** gerar as chaves da PRODUÇÃO no servidor de produção (o mesmo
  `atualizar.sh`/preparo, quando a E23 existir) e conferir, num celular Android de verdade e num iPhone com o aplicativo
  instalado, que o aviso chega e que o toque abre o pedido (os testes daqui usam um servidor de push falso e o protocolo de
  depuração do Chromium).

## Critério de aceite e evidência
- `packages/dominio/testes/loja-avisos.teste.ts` (PostgreSQL real; loja no papel `erp_loja`, worker no `erp_worker`, um
  papel que só grava nas tabelas dos avisos para o RC-01; servidor de push falso que confere o VAPID e decifra): chaves e
  lista de servidores; inscrição só com o link certo (o mesmo 404), só a conta dona no pedido da conta, pedido terminado
  recusado, mesmo aparelho uma vez, teto de 5, base64 comum aceito; o banco recusa a inscrição incoerente e a loja não lê
  endereço nem chaves; retirada e entrega com as etapas certas e o conteúdo mínimo; idempotência (voltas juntas e
  repetidas, dois aparelhos); etapa pulada, superada e para trás; novas tentativas, sem resposta e desistência; o worker
  que caiu no meio; 410 e 404; link vencido; parar; "Sair", "Sair de todos", "Apagar a conta" e sessão vencida; sessão que
  sai com o aviso pendente; endereço fora da lista gravado por fora; gatilhos; sem chaves; a cifra.
- `apps/loja/testes/avisos-api.teste.ts`: a chave pública, Origin, corpo, 404 igual ao do link, limites por código e por
  IP (o código fora da tabela de limites), conta dona, "Sair", "Sair de todos" e "Apagar".
- Revisão do PR 363 (mesmo arquivo): corrida de 4 preparos juntos na etapa final (6 pedidos seguidos); o "pronto" esperando
  nova tentativa não sai depois do "desfazer" e volta a avisar uma vez quando o pedido fica pronto de novo; o teto de 20
  tentativas (o do teto desiste, o de 19 sai, o resto da volta sai); a conferência da hora de enviar (cancelado não vale).
- Rodada 2 da revisão do PR 363 (mesmo arquivo): 401 e 403 só encerram na segunda resposta seguida, 15 min depois (a
  primeira deixa a inscrição ativa; 401, 503, 403 não encerra); o
  "desistiu" do teto não pega o aviso em envio por outro worker (pega depois do prazo); a trava da inscrição (o worker com
  a etapa velha espera o outro e não cria o aviso velho; só passa com a trava). Em `avisos-api.teste.ts`: o "conferir"
  (só `ligados`; outro endereço ou outro pedido, não; depois de parar, não; Origin; o 404 do link). Na tela: a inscrição
  refeita com outro endereço para outro pedido e a terminada no servidor não dizem "ligado".
- Rodada 4 da revisão do PR 363 (mesmo arquivo): a consulta da prova usa o índice (EXPLAIN com o plano exigindo o índice
  por serviço e hora); a prova é do mesmo serviço (um aviso pelo Google não encerra um iPhone; um pela Apple, sim); sem
  prova até a 5ª tentativa, o aviso desiste contado como "sem prova" e a inscrição continua. Em `avisos-api.teste.ts`:
  as rajadas dos limites esperam o minuto novo perto da virada. No `conferir-variaveis.sh`: o eco entre as linhas é
  conferido sem depender da sorte (XOFF segura o processo entre uma leitura e a seguinte; o teste espera ele parar ali e
  olha o terminal), e o Ctrl+C e o kill no meio devolvem o terminal, rodam o trap EXIT de quem chamou e matam pelo mesmo
  sinal.
- Rodada 3 da revisão do PR 363 (mesmo arquivo): a segunda recusa encerra só com a prova (um aviso de outra inscrição que
  saiu depois da primeira recusa); 4 inscrições recusadas uma por volta (o caso que o revisor reproduziu) terminam com
  nenhuma encerrada e UM alerta por pessoa da operação, sem endereço nem chave, que não repete; prova de antes da
  primeira recusa, de mais de 30 min, ou da mesma inscrição não vale. Em `avisos-api.teste.ts`: o limite do "conferir"
  (30 por minuto por código, 60 por IP, separado do ligar e parar; o código fora da tabela de limites). No
  `conferir-variaveis.sh`: o terminal de mentira espera o eco desligado (sem espera fixa), vigia que o eco não volta entre
  as linhas e confere que o terminal volta ao normal no fim.
- `apps/loja/testes/service-worker.teste.ts`: o aviso na bandeja (etiqueta, a etapa anterior sai, conteúdo estranho vira
  genérico) e o toque (abre o link guardado, "Meu pedido" sem a ligação, só caminho da loja, página aberta vem para a frente);
  o aviso da conta só com a ligação da conta na geração de agora, senão o genérico sem nome (o de convidado não muda).
- `apps/gestao/testes-tela/loja-avisos.spec.ts` (Chromium): abrir não pede permissão; o navegador nega; permitido, com a
  chave deste servidor, a ligação guardada, o worker manda cifrado e o service worker mostra na bandeja; parar; conta:
  "Sair" tira a ligação e o aviso da bandeja e o servidor para, e o aviso atrasado da conta chega sem o nome; a inscrição
  do navegador com outra chave (ou desfeita): a página oferece de novo "Avisar no celular"; iPhone sem o aplicativo.
- `infra/homologacao/ensaio-local.sh` e `conferir-variaveis.sh`: o atualizador e o preparo criam as chaves; a loja mostra
  só a pública; o worker liga os avisos; nenhuma chave nos registros; os papéis com o mínimo.
- Mutações (uma por regra) fazem algum teste falhar (registradas no relatório da sessão).
