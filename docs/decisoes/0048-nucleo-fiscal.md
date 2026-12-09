# 0048: núcleo fiscal com emissor simulado (E20 parte 1)

- Data: 09/12/2026
- Status: proposta (parte 1 pronta para revisão; hipóteses abaixo esperam o "ok" do responsável)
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
  cancelamento pedido → cancelada / cancelamento recusado**; cancelamento recusado → cancelamento pedido. Outra mudança o
  banco recusa (gatilho).
- **Nunca duas notas vivas por pedido:** (pedido, sequência) única, a 2ª só depois de a 1ª ser cancelada (gatilho),
  trava do pedido no worker e, no emissor, a referência. Uma autorização e um cancelamento por documento (índices únicos:
  resposta duplicada não grava duas vezes).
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

### 4. O worker (a cada 5 s, temporizador próprio, fora do laço da entrega à produção)
1. **Pedidos de nota** (`tratarPedidosDeNota`): o evento é travado (SKIP LOCKED) e reservado em `outbox_tratado` na
   mesma transação; cria o documento pendente. Erro: tenta de novo depois de 2, 4, 8, 16 s; no 5º, alerta.
2. **Envio** (`enviarNotasPendentes`): com o documento travado, confere a situação de novo, monta a nota (a venda e o
   **cadastro fiscal de cada produto naquele momento**), grava "enviando" e o pedido; chama o emissor fora da transação,
   com **limite de 10 s**; grava a resposta. Produto sem cadastro fiscal: **rejeição local** ("Falta o NCM de X"), sem
   chamar o emissor.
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
- **Caixa**: na conta paga, a situação da nota e o motivo da rejeição (sem lista e sem valores do financeiro).
- Alertas novos na central (`fiscal.rejeitada`, `fiscal.cancelamento_recusado`, `fiscal.conta_reaberta`,
  `fiscal.conta_mudou`, `fiscal.sem_resposta`, `fiscal.falhou`), com "Ver" que leva às notas.

### 8. Permissões (matriz, decisão 0011; base na 0041)
| Ação | Sócios / Adm. | Gerente (não sócio) | Financeiro | Contador | Caixa e outros |
|---|---|---|---|---|---|
| `fiscal.ver`: lista, situação, motivo, histórico | ✓ | ✓ | ✓ | ✓ | |
| `fiscal.operar`: reenviar e pedir cancelamento | ✓ | ✓ | | | |
| `fiscal.configurar`: configuração fiscal e cadastro fiscal dos produtos | ✓ | | | | |
Nenhuma entrou em `ACOES_FINANCEIRAS`: a situação de uma nota não é dinheiro da empresa (a lista não tem somas nem
faturamento). O caixa vê a situação da nota na conta pelo `caixa.operar`, como o RC-06 pede ("situação da emissão,
motivo da rejeição"). Os alertas vão para quem tem `fiscal.operar`.

### Hipóteses (para o "ok" do responsável)
1. **Momento da nota: o Pago** (a conta quitada, RC-13 §2), não o fechamento do pedido (Pago + Entregue). Conta de valor
   zero (tudo cortesia) não pede nota.
2. **Quem cuida do fiscal:** sócios, administrador e gerente veem, reenviam e cancelam e recebem os alertas; financeiro e
   contador só veem; configuração e cadastro fiscal dos produtos só sócios e administrador; o caixa só vê a situação na
   conta.
3. **Estorno depois da nota:** a nota não é cancelada sozinha; o sistema avisa quem cuida do fiscal. Pago de novo não
   gera outra nota (se o valor mudar, alerta para conferir e cancelar se for o caso).
4. **Reenvio depois de rejeição usa a mesma referência** (e o mesmo número, se o sistema numera). Se o emissor escolhido
   exigir outra referência ou o contador pedir para inutilizar o número, a parte 2 muda isso.
5. **Cadastro fiscal mínimo para emitir: os quatro campos** (NCM, CFOP, CST/CSOSN e origem). O contador diz quais são
   obrigatórios de verdade para o regime da casa.
6. **Sem prazo de cancelamento configurado, o sistema não cancela.** O prazo é configurável em minutos.
7. **Motivo do cancelamento: de 3 a 255 letras.** O emissor pode exigir mais (a parte 2 ajusta).
8. **Limites do worker:** 10 s por chamada, consulta no máximo a cada 30 s por nota, queda presumida depois de 2 min sem
   resposta gravada, alerta depois de 10 min enviando.
9. **Combo:** a nota leva a linha vendida (o combo, com o NCM do produto combo). Como o combo e os adicionais aparecem
   na nota é do contador.
10. **Desconto, taxa de serviço, convênio e conta do funcionário** vão na nota como valores separados (desconto com o
    tipo; pagamentos pela forma do sistema). Como cada um aparece na nota (pendência da decisão 0047) é do contador.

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
- `apps/gestao/testes/fiscal-api.teste.ts`, `matriz-api.teste.ts` (as 8 rotas novas, cargo por cargo) e
  `pix-producao.teste.ts` (a trava do script também para o simulador fiscal).
- `apps/gestao/testes-tela/notas-fiscais.spec.ts`: lista, gaveta, reenviar, cancelar, configuração e aba Fiscal, em
  390, 1280 e 1440, claro e escuro; `cascas.spec.ts` com a tela nova.
