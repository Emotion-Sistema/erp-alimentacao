# 2026-12-29: a loja pública e a fila interna (sondagem do papel da loja, S2)

- Assunto: fechar B1, B2, B3, B5 e B6 da sondagem do papel `erp_loja` (parte b, a outbox e os avisos). Correção de segurança.
- Branch / PR: `fix/seg-loja-outbox`. Migração 0198 (era 0183; passou pela 0203 e voltou à 0198: o executor aplica fora de ordem, a 0203 é do S3 e a 0199 do PR 735 tem de vir depois desta).

## O que foi pedido
Fechar os ataques pela outbox e pelos avisos com a loja comprometida (SQL como `erp_loja`), sem mexer em
`pedido_conta_evento`, `loja-pagamento.ts` (PR 691), na rodada, no ticket nem no consumo (S1).

## O que foi feito
- `fiscal_pedir_nota_no_pago` (0065) virou SECURITY DEFINER: o pedido de nota nasce como o dono.
- Gatilho na outbox para a loja: só os 4 eventos do envio do próprio pedido online (`producao.ticket_criado`,
  `pedido.rodada_enviada`, `loja_online.na_entrega`, `loja_online.na_fatura`), agregado fixo, fato existente do pedido online
  e os dados do fato, só do pedido que a própria loja manda à cozinha (pagar na entrega ou fatura inteira).
- Gatilho nos avisos: a loja só grava os 10 tipos dela (mesa, "Pagar", código de entrada, reposição do estoque).
- Consumidores: o fiscal confere que o evento é o Pago (ou o estorno) daquele pedido; a produção filtra o agregado; o
  financeiro espera a conferência do caixa sem contar tentativa e dá uma nova chance ao evento desistido antes da conferência
  (`financeiro-fila.ts`, o mesmo filtro na saúde do banco).
- Os tipos foram conferidos no código e com um registro temporário (gatilho só local, apagado) rodando os 73 arquivos de teste
  que usam o papel da loja: só apareceram os 4 eventos e 8 dos 10 avisos (os outros 2, `estoque.repor` e `estoque.esgotado`,
  saem da mesma função da reposição que gravou os outros 3 do estoque).

## Testes
- `loja-outbox-aviso.teste.ts` (novo, papéis reais da loja e do worker): B1 (4 casos), B2, B3, B5, B6 e os caminhos
  verdadeiros (envio do balcão, Pix pago pelo worker, Pago do caixa com a nota ligada, fechamento lançado).
- `loja-convenio.teste.ts`: a fatura inteira com a nota ligada (a nota sai). `migracao-0198.teste.ts`: ida, volta exata, ida.
- 5 sabotagens (lista aberta, sem a regra do pedido que a loja manda, aviso da saída na lista, nota sem SECURITY DEFINER,
  financeiro sem esperar): todas vermelhas; desfeitas.

## O que foi decidido (e por quê)
- Financeiro: esperar a conferência (e não lançar pela conferência), porque não põe o financeiro no caminho do fechamento do
  caixa e não muda nada para o evento verdadeiro. Detalhes no adendo da decisão 0059.

## O que ficou pendente
- A coluna `fiscal_documento.pedido_id` da loja não é mais necessária (limpeza das permissões, depois).

## O que deu errado ou surpreendeu
- O evento do envio é gravado ANTES de a rodada virar enviada (`pedidos.ts`). A primeira versão conferia "enviada" num
  gatilho adiado; o teste da senha do dia (`senha-do-dia.teste.ts`, 0123) recusa gatilho adiado novo na outbox (a trava do
  contador da senha tem de ser a última do COMMIT). Troquei pela regra "só o pedido que a loja manda à cozinha" (pagar na
  entrega ou fatura inteira), que já fecha o plantio antes do fato, sem nada no COMMIT.
- A máquina estava muito carregada: o `loja-avisos.teste.ts` passou do tempo (20 s) na rodada de descoberta; rodado de novo
  sozinho (veja o PR).

## Skills usadas / skill que valeria criar
`migracao-segura`, `checklist-pr`, `teste-idempotencia-estoque` (as regras de outbox).

## Revisão do PR 715 (reprovado e corrigido no mesmo branch)
- B1: a loja escolhia o id da outbox e dos avisos (OVERRIDING SYSTEM VALUE). Agora insere só por coluna, sem id e sem hora.
- B2/L1: o gatilho dos avisos confere cada tipo (cargos, prioridade, natureza, validade, hora, dados e texto); a subida dos
  urgentes não cai com um número ruim.
- L2: a volta do evento desistido tem as tentativas normais e alerta de novo na 5ª. L3/L4: testes e o canal e o autor da loja.
- Testes num PostgreSQL só meu (porta 5731, com senha). Sabotagens em outro worktree (`wt-seg-s2-sab`), para não mexer nos
  arquivos que a rodada grande estava lendo.
- Lição: "pode inserir" na tabela inteira inclui escolher a chave da identidade; GRANT por coluna sem o id.
- O CI pegou o que o meu banco (C.UTF-8) escondia: a ordem das chaves com `ORDER BY` depende do idioma do banco (en_US no CI).
  Agora `COLLATE "C"`; testado num banco ICU en-US. E um teste meu deixava um aviso ruim no banco compartilhado e escalava os
  urgentes dos outros arquivos (quebrou o `estoque-avisos-subir`): foi para um banco só do teste.

## 2ª rodada da revisão (aprovado com leves, 30/12)
- Migração 0198. L1: a baixa desta transação no aviso da reposição. L2: o QR no teste da mesa e o caso certo. L3: os 5 avisos
  num pagar na entrega real pela loja. L4: os textos pelo código (caminhos reais e funções exportadas); 7 frases sabotadas, todas
  vermelhas.
- Atenção: um texto de aviso mudado no código sem migração faz o gatilho recusar o aviso, e o "Pagar" da loja falha inteiro. Os
  testes agora pegam isso antes.
