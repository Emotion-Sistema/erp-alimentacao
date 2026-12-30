# 2026-12-30: a loja não planta a chave da baixa de um pedido que não é dela (Segurança S4)

- Assunto: o revisor da S3 provou que a loja (`erp_loja`) grava um `estoque_movimento` com a chave da baixa de uma rodada aberta
  do balcão e prende o envio do atendente. Fechar isso e o que for parecido no saldo e na reserva. Correção de segurança, RC-01.
- Branch / PR: `fix/seg-s4-chave-da-baixa` (da main com o PR 750). Migração 0208 (reservada para a S4; livre; não depende de
  nada acima dela: a mais alta na main era a 0203, e as 0204 a 0207 de outros PRs não tocam no estoque da loja).

## O que foi reproduzido (PostgreSQL real, papel da loja)
- Assinatura errada: a loja grava; o atendente recebe "Este lançamento já foi gravado com outros dados" nas duas tentativas. Rodada presa.
- **Assinatura certa (o que faltava testar):** a assinatura é calculável (o resumo da ficha e do número do pedido). O envio responde
  normal (`repetido: false`), cria o ticket, a rodada vai ENVIADA para a cozinha ligada ao movimento plantado, sem linha nenhuma:
  o estoque não baixou (carne 500000 g antes e depois). Silencioso: pior que o primeiro.
- Também: entrada inventada inteira (movimento, linha, item, saldo, total do item) aceita; saldo mudado direto aceito; reserva da
  rodada do balcão aceita (o atendente não lança mais item: "A rodada está reservada"); soltar a reserva do Pix de outro cliente aceito.

## O que foi feito
- Migração 0208: gatilhos só para a loja (WHEN current_user = 'erp_loja'), funções SECURITY DEFINER com o caminho fixo, sem
  EXECUTE para ninguém. Na hora: movimento só de consumo da venda com a chave exata da rodada ABERTA de um pedido online da loja;
  linha, item do movimento e linha da reserva só do movimento ou da reserva desta transação (xmin); formato da linha (só saída
  do em uso e a passagem automática do guardado); total do item só pelo item do movimento desta transação; reserva só da rodada
  aberta criada agora; fim da reserva só do pedido online da loja. No fim: a baixa ligada à rodada enviada (envio na mesma
  transação), passagem em zero no lote, saldo igual à soma das linhas do pedaço, conversão só no envio desta transação, soltar só
  com a cobrança encerrada.
- Adendo S4 na 0059 (com hipóteses e limites); L1 e L2 da revisão da S3 na 0059 e na skill `publicar`; `ensaio-local.sh` com as
  duas recusas da loja.

## Testes
- Novos: `loja-estoque-so-da-propria-baixa.teste.ts` (15) e `migracao-0208.teste.ts` (ida, volta exata pelo catálogo, ida).
- Caminhos da loja: `apps/loja/testes` e os de `loja-*`, `estoque-*`, `entregas*`, `totem-*`, `mesa-*`, `clube-*`, `pix*`,
  `cartao*`, `convenio*`, `pedidos-*`, `caixa-*`, `producao-*`, `senha-do-dia`, `papeis-*` e as migrações 0182, 0198, 0203.
  Na primeira rodada caiu um (`loja-preco`, a fatura inteira com combo): a reserva convertida SEM baixa (nada da rodada com ficha
  que baixe) era recusada. Causa: a regra pedia sempre um movimento. Conserto: convertida sem movimento vale, e no fim a rodada
  da reserva tem de ter mudado agora para enviada com a mesma baixa (ou nenhuma). Teste novo do "converter sem baixa" sem envio.
- Na segunda rodada (130 arquivos) caiu `loja-avisos.teste.ts` ("senha 1015" lida como "senha 101"): não é da S4 (o teste
  procurava a senha com 3 números e o contador do dia passou de 999 no banco de teste). Já consertado na main pelo PR 755; este
  branch foi rebaseado em cima dele.
- Sabotagens (por cópia de segurança, cada uma desfeita): 21 regras tiradas, uma por vez. Vermelhas: todas menos duas. A
  "rid IS NOT NULL" ficou verde porque era repetida (o EXISTS da rodada já recusa): saiu do código. O "xmin da baixa" ficou verde
  na primeira vez (o teste só usava a baixa do balcão, que já caía pelo autor): entrou o teste da linha na baixa do Pix confirmado
  pelo worker (mesmo autor técnico, outro pedido online), e aí ficou vermelha.

## Decisões (e por quê)
- "Nesta transação" pelo `xmin` (e não pela hora): o worker grava a baixa do Pix com o MESMO autor técnico da loja; pela hora, uma
  baixa dele gravada depois do começo da transação da loja ainda passaria. A loja não usa SAVEPOINT nesses caminhos (hipótese S4-H1).
- Saldo e total do item junto (A5 e A6): é a mesma regra (a loja só baixa, e só na baixa do próprio pedido) e sem isso a correção da
  chave deixava a entrada inventada aberta.

## Pendências
- Limites L1 a L4 do adendo S4 (quantidade e valor da baixa não conferidos contra a ficha; reserva do próprio "Pagar" maior que a
  ficha; a loja ainda encerra a cobrança de outro cliente; a avaliação da reposição sem gatilho).
- Da revisão da S3: sequência integer ainda pode chegar ao fim (passar para bigint ou alarme de sequência alta).
