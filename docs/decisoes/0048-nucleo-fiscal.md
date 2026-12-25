# 0048: núcleo fiscal com emissor simulado (E20 parte 1)

- Data: 09/12/2026
- Status: proposta (parte 1 pronta para revisão; hipóteses abaixo esperam o "ok" do responsável).
  **Atualização em 18/12/2026 (branch `fix/fiscal-caixa-emite`, sem migração):** o responsável respondeu às perguntas do
  item E20 de `cerebro/para-voce-fazer.md`: H2 mudou ("Supervisor e caixa podem emitir, já que são eles que recebem dos
  clientes"); H1, H3 e H11 ficam como estão (seção "Hipóteses"). A ação `fiscal.operar` virou `fiscal.emitir` e
  `fiscal.cancelar` (seção 8). Na revisão do PR 350 a hipótese 12 foi revista ("Emitir de novo" da nota que a gerência
  cancelou ou descartou é só da gerência) e o responsável a **aprovou em 18/12/2026** ("ok").
- Assunto da sessão: E20, fiscal (RC-06; RC-13 §2 "Pago: emite o documento fiscal")

## Contexto
Fatos confirmados:
- O roteiro (E20) pede "emissão pelo provedor, em ambiente de testes, com estados reais (RC-06)" e o critério "nota
  rejeitada, timeout e reenvio sem duplicar". O RC-06 pede estados reais (enviado, autorizado, rejeitado com motivo,
  pendente por timeout, cancelado, em contingência), XML, protocolo e eventos guardados, reenvio idempotente, pedido,
  pagamento e documento como registros separados, cadastro fiscal mínimo por produto e homologação separada de produção.
- O RC-13 §2 diz: "Pago: emite o documento fiscal".
- O responsável aprovou fazer o núcleo fiscal depois da E21 ("sim, faça o núcleo fiscal depois da E21").
- **O provedor fiscal e os dados fiscais da empresa ainda não chegaram** (dependem do dono e do contador; roteiro,
  pendência da E20: "Provedor fiscal, dados da empresa, contador"). Regra de ouro: não inventar regra fiscal, API de
  provedor, NCM, CFOP, CST, alíquota nem homologação.

Por isso a parte 1 é só o núcleo, independente do provedor, com um emissor de simulação (o mesmo desenho do Pix,
decisão 0043).

## Decisão

### 1. A porta `EmissorFiscal` e o simulador
- O sistema fala com o emissor só por uma porta (`packages/dominio/src/fiscal-emissor.ts`) com três operações:
  **emitir** uma nota, **consultar** uma nota pela referência e **cancelar** uma nota autorizada. Nenhum nome de campo,
  endereço, código de rejeição ou formato de provedor foi copiado.
- O que a porta **exige** de todo adaptador (parte 2): a `referencia` é a chave de idempotência (emitir de novo a mesma
  referência nunca gera outra nota; cancelar de novo devolve o mesmo cancelamento; se o provedor não garantir isso, o
  adaptador consulta antes); toda chamada pode ficar sem resposta; certificado, credenciais e CSC só no cofre do
  servidor (nunca no Git, nos testes, nos registros nem no cérebro).
- **Emissor de simulação** (`fiscal-simulador.ts`): notas claramente de mentira (chave `SIMULADA-...`, protocolo
  `SIMPROT...`, XML "SEM VALOR FISCAL"), guardadas nas tabelas `fiscal_simulador_*` (para a consulta funcionar entre a
  gestão, o worker e os testes). Simula, por referência ou para a próxima nota: **autorizar** (padrão), **rejeitar** (com
  código e motivo), **sem resposta** (recebeu e autorizou, a resposta se perdeu), **sem resposta sem ter recebido**,
  **demora**, **resposta duplicada** ("já autorizada"), **contingência** (autoriza depois de N segundos) e **recusar o
  cancelamento**.
- **Nunca em produção, com a mesma trava do Pix:** só liga onde foi declarado (`NODE_ENV=test` nos testes;
  `ERP_AMBIENTE=desenvolvimento` e `ERP_FISCAL_PROVEDOR=simulador` no `scripts/dev.sh`; `ERP_AMBIENTE=homologacao` e
  `ERP_FISCAL_PROVEDOR=simulador` em `infra/homologacao/compose.yml`, gestão e worker). `ERP_AMBIENTE=producao` recusa
  sempre; servidor sem declaração é tratado como produção. `infra/conferir-sem-simulador.sh` passou a recusar também
  `ERP_FISCAL_PROVEDOR=simulador` (CI, `implantar-producao.yml` e skill `publicar`).

### 2. O documento fiscal, separado do pedido, do pagamento e da entrega (migração 0065)
- `fiscal_documento`: a nota de um pedido (loja, pedido, sequência, o Pago que a pediu, o evento da outbox, a
  **referência** `ERPU<loja>P<pedido>N<sequência>`, a numeração, o total em centavos e a **venda como estava no Pago**:
  itens com o preço gravado no pedido, desconto, taxa de serviço e formas de pagamento). Não muda.
- `fiscal_documento_evento`: cada mudança de situação é uma linha nova, com autor (a pessoa) ou origem (sistema,
  emissor, conferência local) e horário; rejeição e recusa com código e motivo; autorização com série, número, chave,
  protocolo e XML. Nada se apaga; correção por novo registro.
- Situações: **pendente → enviando → autorizada / rejeitada / em contingência**; contingência → autorizada ou rejeitada;
  enviando → pendente (só quando o emissor diz que nem recebeu); rejeitada → pendente (reenviar); **autorizada →
  cancelamento pedido → cancelada / cancelamento recusado**; cancelamento recusado → cancelamento pedido; **pendente ou
  rejeitada → descartada** (revisão: nota nunca autorizada que não vale mais, com autor e motivo). Outra mudança o banco
  recusa (gatilho).
- **Nunca duas notas vivas por pedido:** (pedido, sequência) única, a próxima só depois de a anterior ser cancelada ou
  descartada (gatilho), uma trava por pedido (sempre antes da linha do documento) e, no emissor, a referência. Uma
  autorização e um cancelamento por documento (índices únicos: resposta duplicada não grava duas vezes).
- **Referência = `ERP<código da instalação>U<loja>P<pedido>N<sequência>`** (revisão, ajuste 7). O código da instalação
  (`fiscal_instalacao`) é sorteado na migração: reverter e subir de novo sorteia outro, então nenhuma referência nova
  repete uma que o emissor já conhece. Depois de restaurar um backup, troque o código (uma linha nova) antes de religar a
  emissão, para os pedidos refeitos não repetirem referências (o risco está escrito na reversão da 0065).
- `fiscal_envio` (o pedido ao emissor, gravado ANTES de chamar, com a nota montada) e `fiscal_resposta` (a resposta,
  uma por pedido): toda conversa com o emissor fica guardada.
- `fiscal_documento_situacao`: só um espelho da última situação (para a lista e o worker não lerem o histórico
  inteiro), escrito só pelo gatilho dos eventos.

### 3. O gatilho: o Pago pede a nota pela outbox (hipótese 1)
- Quando a conta fica **quitada com valor** (Pago do caixa, Pix confirmado pelo banco ou qualquer caminho futuro), um
  gatilho do banco põe `fiscal.emissao_pedida` na outbox **na mesma transação do Pago**, se a emissão estiver ligada na
  loja. Um evento por Pago (`outbox_evento_um_por_fato`). Emissão desligada: nada é pedido (e nada fica para trás).
- Conta reaberta (estorno) depois de pedir a nota: evento `fiscal.conta_reaberta`; o worker **avisa** quem cuida do
  fiscal (a nota não se cancela sozinha). Pago de novo: nenhuma nota a mais; se o valor mudou, alerta.
- **RC-01 não muda:** a baixa de estoque continua na liberação para a produção; a nota só lê a conta (teste confere que
  o worker fiscal não cria movimento de estoque).

### 3b. A nota acompanha a conta (revisão de 09/12/2026, B1 e B2)
- **A nota vale para um Pago.** Antes de enviar (worker) e de reenviar (pessoa), o sistema confere que o Pago da nota é o
  último evento da conta. Se não for (estorno, ou estorno e novo Pago), a nota **não vai ao emissor**: o reenvio é
  segurado com o aviso, e o worker descarta a nota.
- **Descartada:** a nota que nunca foi autorizada (pendente ou rejeitada) é descartada quando a conta é estornada ou paga
  de novo (pelo sistema, com o motivo) ou pela gerência ("Descartar", com motivo e o nome, `fiscal.cancelar`; até 18/12/2026,
  `fiscal.operar`).
  Ela libera a próxima nota.
- **Só se descarta o que não pode estar autorizado no emissor** (revisões S5 e S5b): a nota pendente ou rejeitada com
  **todas** as tentativas de emissão resolvidas. Uma tentativa está resolvida quando o próprio emissor a rejeitou (a
  resposta dela foi "rejeitada"), ou quando uma consulta feita **pelo menos 30 minutos depois dela** disse "rejeitada" ou
  "não conheço" (hipótese 14: a tentativa perdida não chega mais depois disso). Sem tentativa nenhuma (nunca enviada, ou
  rejeitada aqui pelo cadastro fiscal), pode. Exemplo S5b: envio perdido, "não conheço", reenvio rejeitado: a primeira
  tentativa não está resolvida, a nota não é descartada (se ela chegar atrasada e for autorizada, vale o que o emissor
  diz: alerta e cancelamento).
- **Conta mudada com nota já enviada (S5c):** com a conta estornada ou paga de novo, o sistema **não emite de novo** a nota
  já enviada (seria a nota de uma conta que não está mais paga assim): só **consulta** até a resposta definitiva. Vindo
  autorizada, alerta "nota autorizada de conta estornada, cancele no portal do emissor ou aqui"; vindo rejeitada ou
  definitivamente desconhecida (30 minutos depois da tentativa), a nota é descartada e, se a conta está paga, a próxima
  nasce. Enquanto isso, o novo Pago **espera, com alerta**, e não cria outra nota; o reenvio à mão também é recusado.
- **Sem resposta definitiva por muito tempo:** alerta "sem resposta do emissor" para quem cuida do fiscal quando a
  PRIMEIRA tentativa de emissão foi há mais de 10 minutos ou há 3 tentativas ou mais (o ciclo "não conheço / vai de novo"
  não zera a conta), repetido a cada hora enquanto durar (hipótese 15).
- **Descartar depois de conferir no portal do emissor** (saída manual da nota presa: pendente, enviando ou rejeitada com
  tentativa sem resposta): **só sócios e administrador**, com a ação que já existe `fiscal.configurar` (quem configura o
  fiscal; nenhuma ação nova na matriz). Exige motivo e a marcação de que o portal foi consultado e a nota não está
  autorizada lá; fica no histórico com autor e horário (`conferido_no_portal`). O RC-06 diz que **o sistema não substitui
  os portais oficiais**: a palavra é de quem conferiu. Recusado enquanto a última tentativa de emissão está sem resposta
  e tem menos de 30 minutos (a mensagem diz quanto falta esperar; revisão Q3a). Depois do descarte, o worker **continua
  consultando o emissor pela referência da nota durante 24 horas, a cada 10 minutos** (hipótese 16); se ele responder
  "autorizada", alerta `fiscal.descartada_autorizada` para quem cuida do fiscal: "a nota descartada foi autorizada pelo
  emissor; cancele uma das duas" (revisão Q3b).
- **A próxima nota nasce do Pago de agora**, com a venda de agora, sozinha: quando a última nota está cancelada ou
  descartada e a conta foi paga por um Pago que ainda não tem nota (o worker cria ao tratar o Pago, ao descartar ou ao
  receber o cancelamento). Exemplo: nota de R$ 20,00 autorizada, estorno, mais um item, Pago de R$ 25,00 → alerta para
  cancelar a nota velha → cancelada, a de R$ 25,00 nasce sozinha.
- **Emitir de novo** (`fiscal.emitir`; até 18/12/2026, `fiscal.operar`): quando a última nota foi cancelada ou descartada
  e a conta continua paga pelo MESMO Pago (ex.: cancelada por engano), a próxima nota só nasce por esta ação, para ninguém
  emitir uma nota que alguém acabou de cancelar de propósito. Tocar duas vezes cria uma só. **Quem (hipótese 12, revista
  e aprovada pelo responsável em 18/12/2026):** a nota cancelada, ou descartada por pessoa, foi decisão da gerência e só quem cancela
  (`fiscal.cancelar`) emite de novo; o supervisor e o caixa (só `fiscal.emitir`) emitem de novo só a descartada pelo
  sistema.
- Nota autorizada, enviando ou em contingência não muda sozinha: o estorno ou o novo Pago com outra venda geram alerta
  para quem cuida do fiscal cancelar.

### 4. O worker (a cada 5 s, temporizador próprio, fora do laço da entrega à produção)
1. **Pedidos de nota** (`tratarPedidosDeNota`): só os eventos dos últimos 30 dias (como a entrega à produção, que
   olha uma janela; o índice `outbox_evento_tipo_criado` da 0032 serve à busca). O evento é travado (SKIP LOCKED) e
   reservado em `outbox_tratado` na mesma transação; a nota é conciliada com a conta (seção 3b). Erro: tenta de novo
   depois de 2, 4, 8, 16 s; no 5º, alerta.
2. **Envio** (`enviarNotasPendentes`): com o documento travado, confere a situação de novo, monta a nota (a venda e o
   **cadastro fiscal de cada produto naquele momento**), grava "enviando" e o pedido; chama o emissor fora da transação,
   com **limite de 10 s**; grava a resposta. Produto sem cadastro fiscal: **rejeição local** ("Falta o NCM de X"), sem
   chamar o emissor. O Pago da nota precisa ser o último evento da conta (seção 3b).
   Tudo o que vem do emissor (detalhe, motivo, erro) passa por um filtro que tira usuário e senha no endereço, a parte de
   pesquisa do endereço, cabeçalhos de autorização (também entre aspas), "Bearer", token, senha, CSC (com ou sem
   dois-pontos), chaves em camelCase (accessToken, apiKey, clientSecret, privateKey), private_key e sequências longas
   opacas antes de gravar. É uma rede de segurança: **na parte 2, o adaptador monta a mensagem pela lista do que pode
   aparecer** (código e motivo do emissor), nunca repassando o texto cru da resposta ou do erro.
   A hora da autorização que o emissor informa e que esteja mais de 5 minutos à frente do relógio do servidor não vale
   (o prazo conta da hora gravada) e gera alerta.
3. **Consulta** (`consultarNotasEmAberto`): sem resposta, processando, queda no meio (pedido sem resposta há 2 min) ou
   em contingência: **consulta antes de reenviar**, no máximo a cada 30 s por nota. Autorizada, rejeitada, ou "não
   conheço" (volta a pendente e vai de novo **com a mesma referência**). Enviando sem resposta há 10 min: um alerta.
4. **Cancelamento** (`cancelarNotasPedidas`): pede ao emissor; cancelada ou cancelamento recusado (alerta). Sem
   resposta: tenta de novo depois da espera (a porta exige cancelamento idempotente).
Sem emissor ligado (produção hoje), o worker só cria os documentos, que ficam pendentes.

### 5. Numeração e série (configuráveis)
- **O emissor numera** (padrão): o sistema guarda a série e o número que ele devolve.
- **O sistema numera**: série e "último número usado hoje" vêm do dono. O número é dado na criação do documento, sob
  uma trava por loja e série, **na mesma transação** (se algo falha, o número volta junto) e com (loja, série, número)
  único no banco: sem buraco e sem repetição, também com quatro workers ao mesmo tempo (testado). Depois que o sistema
  numera a série, o último número não muda mais (mudaria para buraco ou repetição).
- **O emissor devolveu outro número ou outra série** (numeração do sistema): a autorização é gravada como o emissor deu
  (a nota existe lá), mas nada em silêncio: alerta "número da nota diferente" (que avisa que pode haver números a
  inutilizar) e o detalhe na resposta (ajuste 3). O
  próximo número do sistema é o maior entre o que ele deu e o que o emissor devolveu nas autorizações da série: o sistema
  nunca repete um número que o emissor já usou.
- **Nota descartada com número do sistema:** o número ficou sem nota e fica **a inutilizar, a definir com o contador**
  (a tela mostra; o sistema avisa quando descarta sozinho). Hipótese 11.

### 6. Cadastro fiscal do produto
NCM (8 números), CFOP (4), CST (2) ou CSOSN (3) e origem (1): todos opcionais, **só o formato é conferido**; pontos,
traços e espaços saem. Nenhum valor foi preenchido. Histórico com autor e horário (`produto_fiscal`, vale a última linha).

### 7. Telas (visual Balcão, decisões 0028 e 0042)
- **Notas fiscais** (`/notas-fiscais`, lista padrão com gaveta; menu "Vendas e caixa"; aplicativo Financeiro para o
  financeiro e o contador): visões Todas, Precisam de você, Em andamento, Autorizadas e Canceladas; a gaveta mostra a
  situação, o motivo da rejeição, a autorização, a venda, o histórico e as conversas com o emissor; **Reenviar** e
  **Cancelar a nota** (dentro do prazo).
- **Configurações → Nota fiscal**: emissor deste servidor (só leitura), ambiente (homologação, travado), emitir no Pago
  (ligada ou não), regime, quem numera, série, último número e prazo para cancelar. Tudo "a definir com o contador".
- **Gaveta do produto → aba Fiscal**: os quatro códigos, gravados junto com o Salvar.
- **Caixa**: na conta paga, a situação da nota e o motivo da rejeição (sem valores do financeiro). O RC-06 pede, para o
  caixa, "situação da emissão, motivo da rejeição, **ação permitida**". **Desde 18/12/2026 (H2 respondida):** a ação é
  dele também: o item **Notas fiscais** entra no aplicativo Caixa (e no menu da Gestão do supervisor), com as notas de
  hoje, sem valores, e os botões Reenviar e Emitir de novo; a conta rejeitada diz "Para reenviar, abra Notas fiscais".
- **A venda como cada cargo pode ver** (revisão, B3; o mesmo cuidado do fechamento do caixa): sem `funcionarios.consumo`,
  a forma "conta do funcionário" e o desconto de funcionário aparecem como "outra forma" e "outro desconto", e o pedido
  aparece só pelo número (o nome do pedido pode ser o do funcionário), também nos alertas; sem `financeiro.ver` nem
  `convenios.gerenciar`, a "fatura da empresa" e o desconto de convênio também, e o pedido de convênio também aparece só
  pelo número (o nome pode ser o da pessoa do convênio). Os valores ficam (são os da nota).
- Alertas novos na central (`fiscal.rejeitada`, `fiscal.cancelamento_recusado`, `fiscal.conta_reaberta`,
  `fiscal.conta_mudou`, `fiscal.sem_resposta`, `fiscal.falhou`), com "Ver" que leva às notas.

### 8. Permissões (matriz, decisão 0011; base na 0041; H2 respondida em 18/12/2026)
| Ação | Sócios / Adm. | Gerente (não sócio) | Supervisor | Caixa | Financeiro | Contador | Outros |
|---|---|---|---|---|---|---|---|
| `fiscal.ver`: a lista inteira, situação, motivo, venda, histórico | ✓ | ✓ | | | ✓ | ✓ | |
| `fiscal.emitir`: reenviar a rejeitada e "Emitir de novo" | ✓ | ✓ | ✓ | ✓ | | | |
| `fiscal.cancelar`: pedir o cancelamento e descartar; recebe os alertas | ✓ | ✓ | | | | | |
| `fiscal.configurar`: configuração fiscal e cadastro fiscal dos produtos | ✓ | | | | | | |
Nenhuma entrou em `ACOES_FINANCEIRAS`: a situação de uma nota não é dinheiro da empresa (a lista não tem somas nem
faturamento). O caixa vê a situação da nota na conta pelo `caixa.operar`, como o RC-06 pede ("situação da emissão,
motivo da rejeição").

**Escolhas da H2 (18/12/2026), feitas por quem construiu:**
- **Duas ações no lugar de `fiscal.operar`.** `fiscal.emitir` = reenviar e Emitir de novo (as duas fazem a nota ir ao
  emissor; Emitir de novo depois de um cancelamento ou descarte da gerência pede também `fiscal.cancelar`, hipótese 12); `fiscal.cancelar` = pedir o cancelamento e **descartar** (descartar anula uma nota que nunca foi autorizada e
  libera a próxima: é do mesmo tipo do cancelar, então fica com a gerência, como o responsável pediu para o cancelar). As
  linhas antigas da auditoria continuam com `fiscal.operar` (nada se apaga); as novas usam os nomes novos.
- **Reimprimir e CPF na nota não existem ainda:** a parte 1 não tem DANFE/cupom nem CPF (ficam para a parte 2, com o
  emissor real e o contador). Quando entrarem, vão para `fiscal.emitir`.
- **O que o supervisor e o caixa veem: só as notas de hoje da loja (o dia no fuso da unidade, `unidade.fuso_horario`) e
  sem valores.** Sem `fiscal.ver`,
  a lista e a gaveta não trazem o total, a venda (itens e formas de pagamento) nem as conversas com o emissor; o servidor
  já manda sem (não é só a tela que esconde). Motivo: o supervisor não vê valores de venda (decisão 0042) e o caixa não
  pode somar o dia (o fechamento é cego, decisão 0039). Nota de outro dia é "não encontrada" para eles (ver, reenviar e
  emitir de novo); fica com a gerência, que recebe os alertas. A configuração fiscal continua só para quem tem `fiscal.ver`.
- **Por que o dia, e não o turno ou o terminal:** a nota não guarda o terminal, o supervisor cuida de todos os caixas e o
  Pago online não tem caixa; a rejeição aparece minutos depois do Pago, dentro do dia. Se o responsável quiser só as do
  próprio turno, muda o recorte (`deHoje` em `packages/dominio/src/fiscal.ts`). **Consequência (revisão do PR 350):** num
  turno que passa da meia-noite, as notas pedidas antes da meia-noite somem da tela do caixa e do supervisor (ficam com a
  gerência, que recebe os alertas). A nota que a pessoa acabou de tocar (reenviar, emitir de novo) volta sempre na
  resposta da ação, mesmo se a meia-noite passar entre a ação e a leitura (a ação já conferiu o recorte).
- **A recusa de quem não vê nem emite** (ex.: o atendente abrindo a lista) fica na auditoria como `fiscal.ver` (a ação de
  ver), não como `fiscal.emitir`.
- **O motivo da rejeição para o supervisor e o caixa sai sem valores:** o texto do emissor real pode repetir valores, em
  qualquer formato ("R$ 25,00", "vNF=25.5", "1234,56", "1,234.56"). **Critério (2ª revisão do PR 350):** para quem só
  emite, o servidor troca por "[valor]" o "R$" com o número que vem depois e **todo número com ponto ou vírgula entre
  dígitos** (qualquer quantidade de casas, qualquer separador). O NCM e o CFOP com ponto ("2106.90.90") também somem:
  o caixa e o supervisor não precisam deles. Número sem separador (CNPJ, chave de acesso, código da rejeição) continua.
  A gerência vê o texto inteiro. **A conferir na parte 2:** com o
  emissor escolhido, ver se o texto das rejeições traz valores em outro formato (o adaptador monta a mensagem pela lista
  do que pode aparecer, seção 4) e ajustar o filtro (`motivoSemValores`). Na conta do caixa (tela Receber), o motivo
  continua inteiro: lá o caixa já vê o valor daquela conta.
- **Emitir de novo depois de uma decisão da gerência (hipótese 12, revista na revisão do PR 350 e aprovada pelo
  responsável em 18/12/2026):** o revisor achou que o
  caixa e o supervisor podiam desfazer um cancelamento ou um descarte feito de propósito pela gerência. Ficou assim: a nota
  **cancelada** (o cancelamento só é pedido por pessoa, com `fiscal.cancelar`) ou **descartada por pessoa** ("Descartar"
  ou "Descartar (conferido no portal)") só a gerência emite de novo. O supervisor e o caixa emitem de novo só a
  **descartada pelo sistema**, o que só acontece quando a conta mudou (estorno ou novo Pago; a nota que o emissor nunca
  recebeu não é descartada: volta a "pendente" e vai de novo, seção 4). Na prática quase não
  acontece: quando o sistema descarta e a conta está paga por um Pago novo, a próxima nota já nasce sozinha. A recusa
  responde 403 com "Esta nota foi cancelada pela gerência; só a gerência emite de novo." (ou "descartada") e fica na
  auditoria (`fiscal.cancelar`, recusado, `decisao_da_gerencia`). Rejeitada não é caso de "Emitir de novo": é "Reenviar"
  (`fiscal.emitir`).
- **Alertas:** continuam indo só para a gerência (`fiscal.cancelar`), como a H3 diz ("o sistema avisa a gerência, que
  cancela"). O caixa vê a rejeição na conta; o supervisor, na lista.
- **Sem migração:** a matriz mora só no código.

### Hipóteses (para o "ok" do responsável)
1. **Momento da nota: o Pago** (a conta quitada, RC-13 §2), não o fechamento do pedido (Pago + Entregue). Conta de valor
   zero (tudo cortesia) não pede nota. **Mantida pelo responsável em 18/12/2026** ("a nota nasce no Pago").
2. **Quem cuida do fiscal — RESPONDIDA em 18/12/2026 pelo responsável, com mudança:** "Supervisor e caixa podem emitir,
   já que são eles que recebem dos clientes." Sócios, administrador e gerente veem, emitem (reenviar e Emitir de novo),
   cancelam e descartam e recebem os alertas; **supervisor e caixa emitem** (reenviar e Emitir de novo), vendo só as
   notas de hoje e sem valores, e **não cancelam nem descartam**; financeiro e contador só veem; configuração e cadastro
   fiscal dos produtos só sócios e administrador (seção 8). Texto de antes: "o caixa só vê a situação na conta".
3. **Estorno depois da nota:** nota autorizada não é cancelada sozinha (o sistema avisa quem cuida do fiscal); nota
   nunca autorizada é descartada e a certa nasce do Pago de agora (seção 3b). **Mantida pelo responsável em 18/12/2026**
   (o sistema não cancela sozinho; avisa a gerência, que cancela).
4. **Reenvio depois de rejeição usa a mesma referência** (e o mesmo número, se o sistema numera). Se o emissor escolhido
   exigir outra referência ou o contador pedir para inutilizar o número, a parte 2 muda isso.
5. **Cadastro fiscal mínimo para emitir: os quatro campos** (NCM, CFOP, CST/CSOSN e origem). O contador diz quais são
   obrigatórios de verdade para o regime da casa.
6. **Sem prazo de cancelamento configurado, o sistema não cancela.** O prazo é configurável em minutos e conta da hora
   da autorização que o emissor informar; se ele não informar, da hora em que o sistema gravou a autorização.
7. **Motivo do cancelamento: de 3 a 255 letras.** O emissor pode exigir mais (a parte 2 ajusta).
8. **Limites do worker:** 10 s por chamada, consulta no máximo a cada 30 s por nota, queda presumida depois de 2 min sem
   resposta gravada, alerta depois de 10 min enviando.
9. **Combo:** a nota leva a linha vendida (o combo, com o NCM do produto combo). Como o combo e os adicionais aparecem
   na nota é do contador.
10. **Desconto, taxa de serviço, convênio e conta do funcionário** vão na nota como valores separados (desconto com o
    tipo; pagamentos pela forma do sistema). Como cada um aparece na nota (pendência da decisão 0047) é do contador.
    **Respondida em parte pelo contador ao responsável em 25/12/2026** (branch `fix/nota-desconto-por-item`, PR 428, migração 0117):
    "O desconto do Clube e o prêmio trocado por pontos aparecem na nota fiscal como desconto no item? **Sim!**" e "Os pontos
    que o cliente ainda não usou precisam aparecer na contabilidade? **Não!**". O que mudou (seção "Desconto no item" abaixo):
    cada desconto vai na nota **no item a que pertence**, e o da conta inteira é repartido entre os itens. A taxa de serviço
    continua à parte (não é desconto). Como o desconto do item vai no XML do emissor real (o campo de desconto de cada item)
    e como aparecem a taxa de serviço, o convênio, a conta do funcionário e a sobra do desconto de funcionário sobre a
    entrega continuam com o contador, na integração (parte 2): nada disso foi inventado aqui.
11. **Número que ficou sem nota** (nota descartada com a numeração do sistema): fica a inutilizar, a definir com o contador.
    **Mantida pelo responsável em 18/12/2026** (os números pulados vão para a lista de inutilizar, que fica com o contador).
12. **Nota cancelada com o mesmo Pago não volta sozinha**: "Emitir de novo" (seção 3b). Com um Pago novo, volta sozinha.
    **Revista em 18/12/2026 (revisão do PR 350) e RESPONDIDA pelo responsável em 18/12/2026 ("ok"):** a nota cancelada
    ou descartada pela
    gerência, só a gerência emite de novo; o supervisor e o caixa, que também emitem (H2), recebem "Esta nota foi
    cancelada pela gerência; só a gerência emite de novo." Eles emitem de novo só a nota descartada pelo sistema.
13. **Janela do worker: 30 dias.** Pedido de nota com mais de 30 dias na outbox (worker parado esse tempo) não é tratado
    sozinho.
14. **Uma tentativa de emissão perdida não chega mais ao emissor depois de 30 minutos**: só então um "não conheço" (ou
    "rejeitada") da consulta a dá por resolvida. O emissor escolhido pode dizer outro tempo (parte 2).
15. **Alerta "sem resposta do emissor"**: depois de 10 minutos desde a primeira tentativa sem resposta definitiva ou de 3
    tentativas sem resposta definitiva (as rejeitadas pelo emissor não contam), repetido a cada hora; as já avisadas na
    última hora saem da busca. O descarte conferido no portal é dos sócios e do administrador (`fiscal.configurar`).
16. **A nota descartada conferida no portal é consultada por 24 horas** (a cada 10 minutos) pela referência; autorizada
    no emissor nesse tempo, alerta `fiscal.descartada_autorizada`. Depois disso, só o portal mostra.

### Desconto no item (resposta do contador, 25/12/2026; H10)
- **Onde está:** `descontoNosItens` (caixa-comum.ts, a regra pura) e `descontoDaContaNosItens` (caixa-conta.ts, as partes de
  cada pedido). A venda guardada no Pago (`fiscal_documento.venda`) leva `descontoCentavos` em cada item e
  `descontoForaDosItensCentavos`; a nota enviada ao emissor (`NotaParaEmitir`) também. Nada de float: centavos inteiros.
- **O que o contador respondeu (Clube e prêmio) — no item dele:** o prêmio do Clube trocado por pontos (comanda, mesa e
  loja online), na linha do prêmio, o valor dela inteiro; o desconto do Clube pelo app na mesa, nas linhas do membro (o de
  cada linha, o mesmo do banco, `clube_mesa_descontos`); o desconto do Clube da loja online, nos itens que entraram nele,
  **gravados pelo banco no "Pagar"** (`loja_pedido_clube_item`, migração 0117: a categoria e a versão daquele momento, nunca a
  categoria de agora do produto; revisão do PR 428, MÉDIO 1); pedido online de antes da 0117, sem esse registro: o desconto
  do Clube repartido pelos itens pagos, sem olhar a categoria (determinístico); o presente "desconto em produto" (parte 6a
  da 0072, um presente do Clube), no item em que o banco o pôs (`clube_presente_item_do_pedido`, migração 0117: o worker não
  lê os presentes, então lê só o item e o desconto por essa função); o presente usado pelo celular da mesa (migração 0115,
  H198 a H208 da 0072) já vem do banco no desconto da mesa de cada linha (`clube_mesa_descontos`) e vai no item do presente.
- **HIPÓTESES (a confirmar com o contador; ele respondeu só sobre o Clube e o prêmio):**
  - **H10a.** A **cortesia** vai 100% nos itens da cortesia (as unidades dadas, pelo preço da unidade), e o **convênio** nos
    itens do convênio (os da pessoa, gravados quando ele entrou), na proporção do valor das unidades de cada um.
  - **H10b.** O **desconto da conta inteira** (o do caixa em porcentagem ou valor, o de funcionário no caixa e na loja online)
    é repartido entre os itens na proporção do valor de cada um, em centavos inteiros. **O resto do arredondamento vai um
    centavo de cada vez para os primeiros itens da conta** (na ordem da conta: rodada e item), a mesma regra da divisão da
    conta (`repartir`). Ex.: R$ 6,01 em itens de R$ 10,01, R$ 40,06 e R$ 9,99 = R$ 1,01, R$ 4,01 e R$ 0,99.
  - **H10c.** A sobra do desconto de funcionário da loja online sobre a entrega fica fora dos itens (abaixo).
  - **Recomendação:** manter assim e confirmar com o contador na integração (parte 2). Mudar a regra é só em
    `descontoNosItens`/`descontoDaContaNosItens`; as notas já emitidas não mudam.
- **Sempre:** a soma dos descontos dos itens (mais a sobra, abaixo) é o desconto da nota; nenhum item com desconto acima do
  valor dele; o desconto de uma parte que passa dos itens dela cai sobre os outros itens da conta. O que passa da conta
  inteira fica em `descontoForaDosItensCentavos`: só o desconto de funcionário da loja online chega a isso, porque ele vale
  também sobre a taxa de entrega (cliente-conta.ts), num pedido de produtos baratos e entrega cara; como essa sobra aparece
  na nota é do contador. O emissor simulado recusa a nota cujo desconto não fecha (`descontoDaNotaIncoerente`, código de
  mentira `SIMULADO-DESCONTO`).
- **Conta dividida:** a nota é uma só por pedido; a divisão (RC-20 §5b) não muda a nota, e a soma das partes dos pagadores é
  o total da nota.
- **Notas guardadas antes desta mudança** (sem o desconto por item): na emissão, o desconto delas é repartido pela conta
  inteira, na mesma regra; o aviso "a conta foi paga de novo com outra venda" não compara o desconto por item delas.
- **Quem vê:** sem `funcionarios.consumo`, a gaveta da nota não traz `descontoForaDosItensCentavos` (ele só existe com o
  desconto de funcionário da loja online; revisão do PR 428, BAIXO 4); o valor continua dentro do desconto da nota. E o
  desconto de cada item também sai quando o tipo do desconto fica escondido (funcionário sem `funcionarios.consumo`, convênio
  sem ver o convênio) ou quando há essa parte fora dos itens (2ª revisão, BAIXO 2): senão o desconto da nota menos a soma dos
  itens daria a parte escondida, e os itens diriam quais foram do convênio. A gaveta mostra então só o desconto total.
- **Risco aceito (2ª revisão do PR 428, BAIXO 3):** no "Pagar", a conferência do desconto do Clube (gatilho da 0090, antes de
  gravar o pedido online) e o registro dos itens (gatilho da 0117, logo depois) leem as categorias em dois momentos. Se alguém
  salvar a categoria de um produto exatamente nesse instante, o registro pode levar outros itens que a conferência. Isso só
  muda a divisão do desconto pelos itens na nota, **nunca o valor** (o desconto do pedido é o conferido e gravado). Juntar as
  duas leituras pediria mudar o gatilho da 0090; não vale o risco agora.
- **Não fecha:** se as partes não somam o desconto da conta, a nota não é montada (`ErroDeRegra` "conflito" com a mensagem: o
  worker registra a falha e alerta depois de 5; o "Emitir de novo" responde com a mensagem). Um prêmio de preço zero não
  conta como desconto do Clube (não tira o desconto do caixa da nota).
- **Pontos ainda não usados:** o contador disse que **não** precisam aparecer na contabilidade. Nada muda: o sistema já não
  os lança em lugar nenhum do financeiro; os "pontos em aberto" da gestão do Clube continuam só como número (0072, H14 e H57).
- **Testes** contra PostgreSQL real, com o worker no papel `erp_worker`: `fiscal-desconto-por-item.teste.ts` (a regra, 2000
  contas sorteadas, porcentagem com resto e taxa de serviço, cortesia de 1 unidade de uma linha de 3 com outra linha
  inteira, funcionário, convênio em unidades de duas linhas, conta dividida, nota antiga, um novo Pago com a nota autorizada
  no formato antigo e no novo com outra divisão, o prêmio de preço zero, as partes que não fecham, quem não vê o
  funcionário, o simulador recusando), `fiscal-api.teste.ts` (a parte fora dos itens pela API, por cargo),
  `clube-mesa.teste.ts`, `clube-premios.teste.ts` e `clube-presentes.teste.ts` (Clube na mesa em parte dos itens com a conta
  dividida, prêmio com Clube, prêmio da loja online, presente, Clube da loja online pelos itens gravados no Pagar, a troca de
  categoria depois e o pedido de antes da 0117), `clube-mesa-presente.teste.ts` (o presente da mesa no prato) e `migracao-0117.teste.ts` (ida, volta recusada com registro, volta e ida).
  Na 2ª revisão: a categoria da versão desativada no meio do "Pagar" não entra no registro, e o desconto de cada item
  escondido de quem não vê o tipo (domínio e API). Sabotagens (27, todas vermelhas; as 4 novas: o gatilho sem a categoria
  ativa, o desconto por item para quem não vê o tipo, só sem o tipo escondido e só sem a parte fora). As 23 de antes: o resto do arredondamento perdido; o Clube da mesa, o prêmio, o presente, a cortesia e o
  convênio na conta inteira; a nota sem o desconto do item; o simulador sem conferir; o item sem teto; o presente lido
  direto da tabela (o worker é recusado); a nota antiga sem o rateio; a sobra jogada fora dos itens; o Clube online sem o
  registro do Pagar e pela categoria de agora; a comparação do novo Pago sempre e nunca com o desconto por item; a cortesia e
  o convênio pela linha inteira; a parte fora dos itens para todos; o prêmio de preço zero contando como Clube; erro comum
  no lugar do erro de regra; o gatilho gravando itens fora das categorias e o item do prêmio.

### Para as próximas etapas
- **Delivery online (E27):** o Pago do provedor de pagamento online precisa gravar o evento "quitada" na conta
  (`pedido_conta_evento`), como o caixa e o Pix fazem; é esse evento que pede a nota (o gatilho do banco).

## O que falta do dono e do contador
- **Dono:** escolher o provedor fiscal (com o contador); contratar o ambiente de testes dele; CNPJ, inscrições,
  endereço e município da loja; a série e o último número usado hoje (se o sistema for numerar); o certificado digital
  e o CSC (vão só para o cofre do servidor, por formulário seguro, nunca pelo chat); se a sorveteria entra (pendência 33).
- **Contador:** o documento certo para cada venda (NFC-e ou NF-e; RC-06: não presumir); regime tributário; NCM, CFOP,
  CST/CSOSN e origem de cada produto; quem numera; prazo de cancelamento; o que fazer com número rejeitado (reusar ou
  inutilizar); como aparecem desconto, taxa de serviço, convênio, conta do funcionário, combo e adicionais; o que fazer
  quando a conta é estornada depois da nota; se CPF na nota entra e quando; a contingência que a loja pode usar.

## Alternativas descartadas
- **Escrever já o adaptador de um provedor "provável":** seria inventar API sem contrato nem ambiente de testes.
- **Emitir no fechamento do pedido (Pago + Entregue):** atrasa a nota do balcão; o RC-13 diz "Pago: emite".
- **Pedir a nota no código de cada caminho do Pago:** o gatilho no banco pega todos (caixa, Pix, futuros) na mesma
  transação; nenhum caminho novo esquece a nota.
- **Situação como coluna que muda no documento:** perderia o histórico; ficou em eventos (com um espelho escrito só pelo
  gatilho, para a busca ser rápida).
- **Reenviar às cegas depois de timeout:** poderia gerar duas notas; o worker sempre consulta antes.

## Consequências
- A homologação mostra o caminho inteiro com o simulador: ligue a emissão em Configurações → Nota fiscal; como os
  produtos não têm cadastro fiscal, a primeira nota sai rejeitada ("Falta o NCM de ..."); com códigos de teste no
  produto e Reenviar, ela é autorizada (simulada).
- **Fica para a parte 2:** o adaptador do provedor escolhido (emitir, consultar, cancelar no formato dele), credenciais,
  certificado e CSC no cofre, o documento certo por venda, o DANFE/cupom para o cliente, CPF na nota, devolução e
  inutilização se o contador pedir, a área do contador (RC-06, evolução 2) e o ambiente de produção (só com "Publique
  tudo" e o contador; hoje o banco recusa outro ambiente).
- Reverter a 0065 tira o gatilho do Pago primeiro; os registros fiscais nunca se apagam (com registros, vão para tabelas
  de arquivo).

## Critério de aceite e evidência
- `packages/dominio/testes/fiscal.teste.ts` (PostgreSQL real): o Pago põe um pedido de nota na outbox e o emissor
  autoriza; emissão desligada não pede; evento repetido e três workers criam um documento; dois workers com o emissor
  demorando emitem uma vez; estorno e Pago de novo (avisos, nenhuma nota a mais); sem emissor ficam pendentes; sem
  resposta seguido de consulta (uma nota); "não recebida" volta a pendente e vai com a mesma referência; demora acima e
  abaixo do limite; resposta duplicada e duas consultas ao mesmo tempo (uma autorização; o banco recusa a segunda);
  contingência até autorizar; alerta de sem resposta uma vez; rejeição, alerta, reenvio (toque duplo) e autorização;
  produto sem NCM (rejeição local sem chamar o emissor), correção e reenvio; formato do cadastro fiscal; cancelamento
  dentro do prazo, fora do prazo, sem prazo, recusado e sem resposta; numeração do sistema com quatro workers (101 a
  112, sem buraco nem repetição) e o último número travado; nada se apaga e mudança que não existe é recusada;
  permissões; simulador recusado em produção.
- Ajustes da aprovação (09/12/2026), em `fiscal.teste.ts`: Q3a (descarte conferido recusado com o envio sem resposta há
  menos de 30 minutos, com o tempo que falta), Q3b (a descartada conferida é autorizada depois: alerta
  `fiscal.descartada_autorizada` uma vez; consulta só por 24 horas) e o alerta "sem resposta" sem contar as rejeitadas e
  sem deixar notas de fora com o lote cheio.
- Terceira revisão (09/12/2026), em `fiscal.teste.ts`: S5b (envio perdido, "não conheço", reenvio rejeitado: não se
  descarta; a tentativa perdida chega e é cancelada antes da nota 2), S5c (conta estornada: não emite de novo, só
  consulta; "não conheço" 30 minutos depois descarta; autorizada, alerta de conta estornada), o alerta sem resposta pelo
  primeiro envio e por 3 tentativas, repetido de hora em hora, e o descarte conferido no portal (só sócios e
  administrador, com a marcação).
- Segunda revisão (09/12/2026), em `fiscal.teste.ts`: S5 (enviada sem resposta, "desconhecida", estorno e novo Pago: a
  nota 1 não é descartada, o novo Pago espera; a tentativa antiga chega atrasada e o emissor nunca fica com duas
  autorizadas; cancelada a 1, a 2 nasce), S5 com rejeição, número do emissor não repetido pelo sistema, hora do emissor
  no futuro, cada padrão do filtro de segredos e o pedido de convênio para o gerente.
- Revisão (09/12/2026), também em `fiscal.teste.ts`: B1-A (rejeitada por NCM, estorno, mais um item, Pago em Pix: a velha
  descartada, a nova com R$ 17,00 em Pix), B1-B (pendente e estorno: não vai ao emissor), B2 (cancelada a velha, a certa
  nasce sozinha, sequência 2), Emitir de novo (uma vez) e Descartar, pagamento misto, conta dividida, cancelar enviando e
  em contingência (recusado), prazo pela hora do emissor, número diferente (alerta) e a inutilizar, filtro de segredos e o
  que o gerente vê (conta do funcionário e convênio).
- `apps/gestao/testes/fiscal-api.teste.ts`, `matriz-api.teste.ts` (as 10 rotas novas, cargo por cargo) e
  `pix-producao.teste.ts` (a trava do script também para o simulador fiscal).
- `apps/gestao/testes-tela/notas-fiscais.spec.ts`: lista, gaveta, reenviar, cancelar, configuração e aba Fiscal, em
  390, 1280 e 1440, claro e escuro; `cascas.spec.ts` com a tela nova.
- H2 (18/12/2026): `packages/dominio/testes/matriz.teste.ts` (quem emite, quem cancela, quem vê a lista inteira);
  `fiscal.teste.ts` (o caixa e o supervisor reenviam ao mesmo tempo e o evento é um só; emitem de novo, um de cada, e a
  nota é uma só; não cancelam nem descartam, com a recusa na auditoria; a lista e a gaveta deles sem valores; a nota de
  ontem é "não encontrada" para eles e a gerência a vê); `apps/gestao/testes/fiscal-api.teste.ts` e `matriz-api.teste.ts`
  (as rotas cargo por cargo: reenviar e emitir de novo com `fiscal.emitir`, cancelar e descartar com `fiscal.cancelar`,
  403 para o caixa e o supervisor); telas `notas-fiscais.spec.ts` (o caixa emite de novo e reenvia, sem R$; o supervisor
  pelo menu, sem cancelar) e `cargos.spec.ts` (o item Notas fiscais no Caixa e no menu do supervisor). Revisão do PR 350:
  hipótese 12 revista (domínio, API e tela: a nota cancelada ou descartada pela gerência dá 403 ao caixa e ao supervisor,
  com a recusa na auditoria; a descartada pelo sistema eles emitem de novo, só se for de hoje), a leitura depois da ação
  sem o recorte (um gatilho só do teste vira o dia no meio do reenviar), o motivo sem valores, a recusa de ver gravada
  como `fiscal.ver`, o fuso da unidade; os testes não dependem da hora (as notas são postas 12 horas à frente do agora do
  banco, ou um minuto antes do começo do dia). 10 mutações conferidas
  (caixa ou supervisor sem `fiscal.emitir`, caixa com `fiscal.cancelar`, valores para quem vê restrito, a venda na
  gaveta dele, a lista e o reenviar sem o recorte de hoje, descartar e cancelar com `fiscal.emitir`, alertas para quem
  emite): cada uma faz pelo menos um teste falhar. Na rodada 1 da revisão do PR 350, mais 6 mutações (Emitir de novo
  e o botão sem a regra da gerência, o recorte de hoje fora do Emitir de novo, a leitura depois do reenviar com o
  recorte, o motivo com valores, a recusa de ver como `fiscal.emitir`): 16 de 16 pegas.
- 2ª revisão do PR 350 (18/12/2026), em `fiscal.teste.ts`: o filtro do motivo com os formatos "1234,56", "12345,67",
  "12,3", "25,5", "1.234,5", "vNF=25.5", "vUnCom=12.3456", "1,234.56", "R$1.234,56", "1.000.000,00" e "0,99" (nenhum
  dígito de valor sobra; código, CNPJ e chave ficam); a nota de outra unidade (a gerência, o caixa e o supervisor de lá
  não veem, não acham na lista, não reenviam, não emitem de novo e não descartam); a virada do dia no meio do "Emitir
  de novo" (a resposta traz a nota nova) e o toque duplo depois da meia-noite (devolve a mesma nota, sem criar outra).
  Mutações: o filtro antigo, a gaveta, a ação e a lista sem o filtro da unidade e a leitura depois do "Emitir de novo"
  com o recorte, cada uma com pelo menos um teste vermelho.
