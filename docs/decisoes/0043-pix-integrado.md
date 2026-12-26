# 0043: Pix integrado, parte 1 (o núcleo, sem escolher o banco)

- Data: 08/12/2026
- Status: proposta (parte 1 pronta para revisão; parte 2: Itaú escolhido em 08/12/2026, aguardando o sandbox)
- Assunto da sessão: E19, Pix integrado (RC-13 §3, critério 7; RC-14 "Pix na entrega")

## Contexto
Fatos confirmados:
- O roteiro (E19) pede "Pix gerado pelo sistema com confirmação automática" e "aviso repetido do provedor gera um
  recebimento só". O RC-13 recomenda o Pix integrado desde o início, porque acaba com a conferência de comprovante.
- O caixa já marca Pago (E17, decisão 0038) e o fechamento mostra o Pix "como o sistema registrou" (E18, decisão 0039).
  Hoje o Pix é manual: o caixa confere o comprovante do cliente e toca em Receber.
- O banco do Pix **ainda não foi escolhido**. Não se inventa API de banco (regra inegociável).
- Respostas do responsável às perguntas 14 e 15 do roteiro (08/12/2026): a loja recebe Pix hoje no **Itaú**, no
  **Mercado Pago** e na **Unicred**, e a casa **aceita abrir conta em outro lugar** se precisar. Isso não muda a parte 1:
  o núcleo continua independente do provedor (candidatos na seção "Parte 2" abaixo).

Hipóteses (numeradas abaixo, a confirmar com o responsável).

## Decisão

### 1. Porta + simulador
- O sistema fala com o banco por uma **porta** (`ProvedorPix`, em `packages/dominio/src/pix-provedor.ts`) com o mínimo
  que todo Pix Cobrança (QR dinâmico, padrão do Banco Central) oferece: **criar** uma cobrança com valor e validade e
  receber o `txid` e o "copia e cola"; **consultar** uma cobrança; **conferir** a autenticidade de um aviso de pagamento.
  Nenhum nome de campo, endereço ou formato de banco foi copiado.
- Só existe o **provedor de simulação** (`pix-simulador.ts`), para testes e homologação:
  - o código é claramente de mentira ("PIX SIMULADO - NAO PAGUE - ..."), fora do formato do Banco Central: nenhum
    aplicativo de banco aceita;
  - assina os avisos com HMAC-SHA256 (hora + corpo, tolerância de 5 minutos). O segredo é derivado da chave do cofre
    da homologação (`ERP_CHAVE_SEGREDOS`); nos testes, um segredo fictício escrito só no código de teste;
  - guarda "o lado do banco" nas tabelas `pix_simulador_*` (para a consulta do worker funcionar entre processos).
- **Desligado por padrão, nunca em produção** (revisão de 08/12/2026): o simulador só liga onde isso foi DECLARADO:
  nos testes automáticos (`NODE_ENV=test`, que o vitest põe), no `pnpm dev` (`scripts/dev.sh` declara
  `ERP_AMBIENTE=desenvolvimento` e `ERP_PIX_PROVEDOR=simulador`) e na homologação (`ERP_AMBIENTE=homologacao` e
  `ERP_PIX_PROVEDOR=simulador`). Qualquer outro servidor (inclusive um sem `NODE_ENV`, ou com `development` sem declarar)
  é tratado como produção; `ERP_AMBIENTE=producao` recusa sempre. O segredo fixo de mentira existe só nos testes
  automáticos e no desenvolvimento local; a homologação exige a chave do cofre. Em produção sem banco real, gerar Pix
  fica **indisponível** e o caixa usa o Pix manual de hoje. Travado no código (configuração e construtor) e testado.
- A homologação liga o simulador em `infra/homologacao/compose.yml` (gestão e worker). **Essas linhas ligam o simulador
  onde estiverem**: copiadas para a produção, ele ligaria lá.
- **A trava (segunda revisão):** a configuração de produção **precisa declarar `ERP_AMBIENTE=producao`**; com isso o
  código recusa o simulador sempre, pedindo ou não. `infra/conferir-sem-simulador.sh`:
  - exige a declaração (literal, numa linha) em cada arquivo de configuração de `infra/producao/` (nasce na E23) e, com
    `--exigir`, em qualquer arquivo dado, como o de segredos do servidor (`/opt/erp/segredos/erp.env`, que **não está no
    Git**: a implantação e a skill `publicar` conferem lá);
  - como reforço, recusa `ERP_PIX_PROVEDOR=simulador` e qualquer `ERP_AMBIENTE` que não seja o literal `producao`
    (homologação, desenvolvimento, `${VARIAVEL}`, valor em várias linhas), também em JSON;
  - não entende YAML/JSON por inteiro (é busca de texto): por isso a exigência é o que protege, e na dúvida reprova.
  Roda no CI (`pix-producao.teste.ts`, no `pnpm teste`), como passo do `implantar-producao.yml` e no passo 1 da skill
  `publicar`. `infra/homologacao/` fica de fora de propósito (ali o simulador é ligado). Texto depois de `#` é
  comentário e não conta (nem como declaração).
- **Para a E23 (produção):** criar `infra/producao/` com a configuração dos serviços declarando `ERP_AMBIENTE=producao`
  (gestão e worker), e o arquivo de segredos do servidor também. Sem `infra/producao/`, a exigência não tem arquivo a
  conferir no repositório (hoje só a recusa roda).

### 2. Estados e o que se grava (migração 0059)
- `pix_cobranca`: unidade, pedido, parte da conta dividida (se houver), o caixa aberto de quem gerou, valor em
  centavos, provedor, `txid` único, copia e cola, estado (`aguardando`, `paga`, `expirada`, `cancelada`), validade,
  quem gerou e quando, e, quando paga, o identificador do pagamento no provedor (único por provedor), o valor pago e a
  hora. Muda **uma vez só** (de aguardando para outro estado; gatilho no banco); nada se apaga.
- `pix_aviso`: cada aviso recebido e cada pagamento achado pela conferência do worker, só inserção: provedor, origem,
  hora, autêntico ou não (com o motivo curto da recusa), identificador do pagamento, txid, valor, hora do pagamento, a
  cobrança, o resultado e o alerta gerado.
- **Do pagador não se guarda nada** (nem nome, CPF, banco ou conta) e o corpo do aviso não é guardado. Para devolver um
  Pix o banco usa o identificador do pagamento, que fica guardado (hipótese 4).
- O Pago do provedor usa as **mesmas tabelas** do Pago do caixa (`pedido_pagamento`, "quitada" em
  `pedido_conta_evento`, `pedido_fim`), com o autor nulo e a cobrança no lugar da pessoa (restrições no banco: sem
  pessoa só Pix, só com a cobrança daquele caixa e daquele pedido). Nas telas aparece "Pix confirmado pelo banco".

### 3. Gerar (só o caixa)
- Ação `pagamento.marcar_pago` (exclusiva do caixa; nenhuma ação nova na matriz). Ver a situação: `caixa.operar`.
- Mesmas travas do receber: caixa aberto do próprio operador, conta não paga nem fechada, nada marcado sem ir para a
  cozinha quando o Pix fecharia a conta, conta dividida pede de quem é.
- Valor = o que falta da conta ou da parte. Toque duplo e reenvio (mesma chave) devolvem a mesma cobrança.
- O pedido fica travado enquanto o banco cria a cobrança (até 10 s): nada muda a conta no meio.
- **Toda chamada ao banco tem limite de 10 s** (criar e consultar): um banco mudo vira erro, nunca prende a tela, o
  worker ou o desligamento dele.
- **Antes de trocar ou cancelar, pergunta ao banco** (revisão): "Gerar outro" e "Receber de outro jeito" consultam a
  cobrança aguardando; se já foi paga (o aviso pode estar a caminho), o Pago entra e nada é cancelado. Sem resposta, o
  cancelamento segue, a resposta e a tela dizem **"Não deu para confirmar com o banco se o cliente já pagou; pergunte ao
  cliente"**, e a conferência do worker continua consultando a cobrança cancelada (seção 5): um pagamento achado vira
  alerta. Ainda sobra uma janela pequena (pagamento entre a consulta e o cancelamento), também coberta pelo worker; a
  parte 2 a fecha com "remover a cobrança no banco" na porta.
- **Cancelar e simular só no caixa que gerou**, com ele aberto (como o receber). Supervisor não cancela: a ação é
  exclusiva do caixa; outro caixa usa "Gerar Pix" (que troca a cobrança).

### 4. O aviso (rota pública `POST /api/pix/aviso/<provedor>`)
- Só o provedor ligado neste servidor (outro nome, ou nenhum ligado: 404). Corpo de até 16 KB; até 120 avisos por
  minuto por endereço e 600 por minuto ao todo (hipótese 6). Resposta sem nada interno: `{"ok":true}`, `{"erro":"recusado"}`
  (401, 413 ou 400), `{"erro":"muitas_requisicoes"}` (429). O motivo da recusa fica só no `pix_aviso`.
- **Sem autenticidade:** recusado e registrado, sem efeito. Para quem bombardeia a rota não encher a tabela: no máximo
  20 recusas gravadas por minuto e provedor; as outras só são contadas (hipótese 9). As cortadas pelo limite de
  requisições nem chegam a ser lidas. Corpo grande demais responde 413; corpo que não é texto UTF-8, 400.
- **Idempotência:** cada pagamento é tratado UMA vez pelo identificador do pagamento no provedor: trava pelo
  identificador, conferência do que já foi tratado e índice único no banco (`pix_aviso_um_efeito`), além de
  `pedido_pagamento.pix_cobranca_id` único. Aviso repetido, em sequência ou ao mesmo tempo, e o aviso junto com a
  conferência do worker: um recebimento só ("repetido", sem efeito).
- **Valor igual:** registra o Pix na conta pelo MESMO caminho do Pago do caixa (`gravarPagamentoNaConta`), na mesma
  transação da cobrança paga, do evento `pagamento.pix_recebido` na outbox e, se já estava tudo entregue, do fechamento
  do pedido (Pago + Entregue, como hoje).
- **Dinheiro que entrou e não vira Pago** (alerta `caixa.pix` ao sócio gerente, gerente, sócio investidor e
  administrador, com "Dar ciência"; nunca paga duas vezes): valor diferente; cobrança vencida (ou paga depois da
  validade); cobrança cancelada; conta (ou cobrança) já paga; caixa de quem gerou já fechado; conta que mudou depois de
  gerar (dividida, ou o valor não cabe mais); txid desconhecido (ou Pix sem cobrança). A cobrança que estava aguardando
  sai de espera ("pagamento para conferir") e a tela do caixa mostra isso.

### 5. Conferência de segurança (worker, a cada 30 s)
Consulta no banco as cobranças aguardando (no máximo 20 por volta, cada uma no máximo a cada 60 s, só depois de 20 s
de vida), trata o pagamento achado como um aviso e expira as vencidas (só depois de consultar, com 60 s de margem: um
pagamento do último segundo não se perde). Consulta sem resposta em 10 s ou com erro conta como falha, a cobrança vai
para o fim da fila (não volta sempre ao começo) e, se já venceu com a margem, **expira mesmo assim** (nunca como paga;
um pagamento que o banco avisar depois vira alerta).
**Encerradas ainda pagáveis (segunda revisão):** o QR continua pagável no banco até vencer, mesmo cancelado aqui. Por
isso a conferência também consulta as cobranças **canceladas (por qualquer motivo) ou vencidas, sem pagamento tratado,
até 30 minutos depois da validade** (as que esperam pagamento têm prioridade na volta). Pagamento achado vira o alerta
de sempre, com o motivo real do cancelamento ("o caixa de quem gerou foi fechado antes de o banco confirmar", "o caixa
gerou outro Pix", "recebeu de outro jeito"); nunca Pago, nunca duas vezes. Assim, banco fora do ar no fechamento ou no
cancelamento **e** aviso perdido não fazem o dinheiro sumir sem alerta. (Com mais de 40 cobranças esperando ao mesmo
tempo, as encerradas podem esperar a vez: aceito para o tamanho da loja; hipótese 11.)

### 5b. Fechar o caixa com Pix esperando (revisão; substitui a hipótese 7 antiga)
A tela de fechar avisa quantos Pix deste caixa ainda esperam pagamento. Ao fechar, a rota primeiro pergunta ao banco por
cada um (até 5 ao mesmo tempo: o banco fora do ar não soma 10 s por cobrança): o que já foi pago entra agora, neste caixa
ainda aberto; o resto é cancelado na mesma transação do fechamento ("caixa fechado"). A resposta e a tela dizem quantos
entraram e quantos foram cancelados e, se o banco não respondeu, pedem para perguntar ao cliente. Se o cliente pagar
depois, o aviso (ou a conferência do worker) vira alerta ao gerente.

### 6. Tela do caixa (Receber, visual Balcão)
Na forma Pix, com o Pix ligado: "Gerar Pix" (o botão forte) abre, na gaveta da conta, o QR (SVG feito no servidor com
a biblioteca `qrcode`, que o segundo fator já usa: nenhuma dependência nova), o copia e cola com "Copiar o código", o
valor, o tempo que falta e "Esperando o pagamento…". A tela consulta a cada 2 s e vira Pago sozinha. "Gerar outro" e
"Receber de outro jeito". Com o simulador: aviso "Pix de teste" e o botão discreto "Simular pagamento (teste)". O Pix
manual (Receber, conferindo o comprovante) continua.
**Estorno de um Pix confirmado pelo banco:** a tela avisa que estornar no sistema só desfaz o Pago; a devolução do dinheiro
ao cliente é feita no banco, à mão por enquanto (devolução pelo sistema: parte 2).

### Hipóteses (a casa confirma ou muda)
1. **Validade de 15 minutos** (`ERP_PIX_VALIDADE_MINUTOS`, de 1 a 60; tela de ajuste fica para depois).
2. **Uma cobrança aguardando por conta (ou por parte) de cada vez:** gerar outra cancela a anterior; o pagamento que
   chegar na anterior vira alerta (não entra sozinho).
3. **Pix fora do prazo** (cobrança vencida ou cancelada, conta já paga, caixa fechado, conta mudada, txid desconhecido):
   o dinheiro entrou, então o sistema registra e alerta; alguém decide devolver ou aceitar, fora do sistema por enquanto.
4. **Do pagador, nada** além do identificador do pagamento, do valor e da hora.
5. **Itens marcados depois de gerar o Pix:** o Pix entra (o dinheiro é real), mas a conta só fica paga quando nada
   estiver marcado sem ir para a cozinha (o caixa envia ou tira e usa "Marcar Pago (conta zerada)").
6. Limites da rota do aviso: 16 KB, 120 por minuto por endereço, 600 por minuto ao todo.
7. Fechar o caixa com um Pix aguardando é permitido: o sistema consulta o banco antes, registra o que foi pago e
   cancela o resto (seção 5b); se o cliente pagar depois, vira alerta.
8. **Pix sem cobrança (txid desconhecido):** não se sabe de que loja é; a conta Pix é da empresa, então vai UM alerta,
   para a primeira loja cadastrada. Se cada loja tiver a própria conta Pix, a parte 2 manda para a loja da conta.
9. **Recusas registradas:** no máximo 20 avisos recusados gravados por minuto e provedor; acima disso só a contagem.
10. **Vencida com o banco fora do ar:** expira depois da margem mesmo sem resposta do banco (um pagamento que chegar
    depois vira alerta, nunca entra sozinho numa cobrança vencida).
11. **Encerradas conferidas até 30 minutos depois da validade**, depois das que esperam pagamento. Passado isso, só o
    aviso do banco (que os bancos repetem) traz um pagamento atrasado.

## Alternativas descartadas
- **Escrever já o adaptador de um banco "provável":** seria inventar API sem contrato nem conta de testes.
- **Usuário "sistema" como autor do Pago do provedor:** misturaria uma conta falsa com as pessoas (listas, descontos,
  auditoria). O autor nulo com a cobrança no lugar deixa claro que não foi uma pessoa.
- **Simulador guardando o estado em memória:** a gestão e o worker são processos separados; a consulta do worker não
  acharia o pagamento.
- **Marcar a cobrança como paga com valor diferente:** pagaria a conta com o valor errado; vira alerta.

## Consequências
- O caixa da homologação já usa o Pix gerado, com o simulador, e o fechamento mostra esses Pix no caixa de quem gerou.
- **Fica para a parte 2:** o adaptador do banco escolhido (criar, consultar, conferir aviso, com o formato dele), o
  certificado e os segredos no cofre (nunca no Git), a conta de testes do banco, o endereço do aviso cadastrado no
  banco, devolução de Pix pelo sistema, a conferência do fechamento com o extrato do banco (decisão 0039 item 11), o
  Pix no delivery (E27) e na entrega (RC-14), e um ajuste de validade na tela.
- **Também para a parte 2 (revisão de 08/12/2026):** "remover a cobrança no banco" na porta (fecha a janela entre a
  consulta e o cancelamento); o limite geral da rota do aviso (600 por minuto) pode ser esgotado por terceiros e atrasar
  avisos verdadeiros, o que a parte 2 resolve com o mTLS e os endereços de origem do banco (o aviso perdido continua
  coberto pela conferência do worker).
- Reverter a migração 0059 é recusado se o provedor já marcou algum Pago (apagaria dinheiro recebido); sem isso, as
  cobranças e os avisos ficam guardados em tabelas de arquivo.

## Parte 2: candidatos ao primeiro adaptador (informação de 08/12/2026)
A loja recebe Pix hoje no Itaú, no Mercado Pago e na Unicred e aceita abrir conta em outro lugar (respostas às perguntas
14 e 15 do roteiro). Os custos são do responsável.

**Escolha do responsável (08/12/2026): o primeiro adaptador é o do Itaú.** Ele vai pedir ao dono da empresa que
solicite ao Itaú a **API Pix Recebimentos com sandbox** (ambiente de testes); a Unicred será consultada sobre uma API
Pix no padrão do Banco Central. O código da parte 1 continua independente do provedor; o adaptador do Itaú só começa
com as credenciais e o certificado do sandbox no cofre.

O que se sabe de cada um:
- **Itaú: escolhido.** API Pix no padrão do Banco Central, com ambiente de testes; as credenciais e o certificado
  (mTLS) são pedidos ao banco. Os segredos e o certificado vão só para o cofre.
- **Mercado Pago:** API própria (fora do padrão do Banco Central); a documentação diz que o Pix não funciona com as
  credenciais de teste, o que dificulta testar antes de usar dinheiro de verdade.
- **Unicred:** nenhuma documentação pública achada. Perguntar ao gerente da conta se a API segue o padrão do Banco Central
  e se há ambiente de testes.
- **Hipótese a confirmar:** um adaptador feito no padrão do Banco Central poderia servir a mais de um banco que siga o
  mesmo padrão (mudando endereço, credenciais e certificado). Só vale depois de conferir na documentação de cada banco;
  nenhum detalhe foi presumido.

## Perguntas ao responsável
1. ~~Qual banco primeiro?~~ Respondido em 08/12/2026: Itaú. Falta: o Itaú liberar a API Pix Recebimentos com sandbox
   (pedido pelo dono da empresa) e a Unicred responder se tem API Pix no padrão do Banco Central.
2. A validade de 15 minutos serve no balcão e na mesa?
3. Pix que entra fora do prazo ou com valor diferente: a casa prefere devolver sempre, ou o gerente decide caso a caso?
4. Quem pode ver e dar ciência a esses alertas: os mesmos do caixa (sócios, gerente e administrador)?

## Critério de aceite e evidência
- `packages/dominio/testes/pix.teste.ts` (PostgreSQL real): aviso repetido 2 e 10 vezes = 1 recebimento; dois e oito
  avisos ao mesmo tempo em conexões separadas = 1; aviso e conferência do worker ao mesmo tempo = 1; valor diferente;
  txid desconhecido e Pix sem cobrança; assinatura inválida, sem assinatura, corpo trocado, aviso velho e outro segredo;
  cobrança vencida e expirada pelo worker; conta já paga à mão; caixa fechado; conta dividida (cada parte) e dividida
  depois de gerar; gerar com caixa fechado e sem permissão (atendente, cozinha, sócio); conferência achando o
  pagamento sem aviso; simulador recusado em produção; nada se apaga. Sem a trava pelo identificador, os testes de
  concorrência falham (conferido).
- `apps/gestao/testes/pix-api.teste.ts`: rotas do caixa, rota pública (provedor errado, assinatura inválida, corpo
  grande pelo tamanho declarado e contando, muitas requisições, resposta sem nada interno) e `matriz-api.teste.ts`.
- `apps/gestao/testes-tela/pix.spec.ts`: gerar, o banco confirma por fora e a tela vira Pago sozinha, a conta paga e
  o pedido fecha; gerar outro; receber de outro jeito; simular; aviso do estorno; fechar com Pix esperando; celular;
  atendente e cozinha recusados.
- Revisão (08/12/2026): banco mudo e com erro na conferência e no gerar; vencida expira com o banco fora; gerar outro e
  receber de outro jeito com o Pix já pago no banco; cancelar e simular de outro caixa; fechar com Pix pago e não pago;
  recusas limitadas (`pix.teste.ts`); concorrência trazida pela revisão (`pix-concorrencia.teste.ts`: 20 avisos juntos,
  aviso e Pago manual, dois pagamentos no mesmo txid, três "Gerar Pix" juntos, aviso e fechamento do caixa, dois workers
  e o aviso, valores e assinaturas estranhas); a trava da produção (`pix-producao.teste.ts`).

## Atualização de 26/12/2026 (faxina)
A proteção do item 11 (consultar as encerradas por mais 30 minutos) passou a valer também para o Pix online e o do totem (decisão 0057, PR 515).
No Pix do caixa nada mudou: ele continua sem alerta quando o provedor fica mudo depois da janela.
