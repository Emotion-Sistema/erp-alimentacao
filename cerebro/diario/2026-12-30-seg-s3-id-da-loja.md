# 2026-12-30: os papéis públicos não escolhem o id nem a hora (Segurança S3)

- Assunto: fechar o ataque do "próximo id" (OVERRIDING SYSTEM VALUE) em toda tabela em que a loja (`erp_loja`) e o totem
  (`erp_totem`) inserem, a hora escrita pelo papel e o gasto de números nas sequências. Correção de segurança.
- Branch / PR: `fix/seg-s3-id-da-loja` (começou do `fix/seg-loja-outbox`, PR 715; a main com o 715 entrou por merge).
  Migração 0203 (reservada para a S3).

## O que foi pedido
O revisor provou na auditoria e no estoque_movimento que a loja comprometida grava o próximo id e derruba o INSERT verdadeiro
seguinte (23505): a baixa do balcão e toda ação auditada param. Fazer o mesmo que o PR 715 fez na outbox e nos avisos, em
todas as tabelas, sem quebrar nenhum caminho real.

## O que foi feito
- Lista pelo banco migrado: a loja inseria inteira em 49 tabelas (todas as de `inserir`, `mudar`, `soInserir`); com a outbox e os avisos, são
  70 colunas de identidade ou de hora do banco; o totem, só `estoque_reserva_linha` (sem id nem hora); o site, nada. A loja tinha
  USAGE em 217 sequências, o totem em 8. UPDATE em sequência (setval), nenhum.
- As colunas de cada tabela: um registro temporário de todos os INSERT dos dois papéis (o log do PostgreSQL só local, com um
  rótulo na conexão de teste, desfeito por cópia) nos 187 arquivos de teste que rodam neles, separando o que deu certo dos
  ataques recusados, conferido com a busca de todo INSERT do código. Pelo código entraram `estoque_item` e
  `cliente_funcionario_fim` (sem teste no papel da loja).
- `inserirColunas` com as 51 tabelas (as 49 e a outbox e os avisos); `permissoesDaLoja` sem INSERT inteiro e sem sequência,
  com erro se faltar a lista de uma tabela; `permissoesDoTotem` só por coluna e sem sequência.
- `estoque-reposicao-estado.ts`: a hora da avaliação vem do banco (era escrita pelo código, a única do caminho da loja).
- Migração 0203 (lock_timeout 5 s; a volta devolve exatamente o de antes).

## Testes
- Novos: `papeis-publicos-sem-id.teste.ts` (papéis reais) e `migracao-0203.teste.ts`.
- Ajustados (ataques que usavam coluna que a loja não tem mais; esperam "permission denied" e, onde o gatilho ainda é
  alcançável, o mesmo ataque só com as colunas da loja bate no gatilho): `entregas-na-entrega`, `loja-so-envia-o-proprio`,
  `clube-membro`, `funcionario-desconto`, `loja-acompanhar`, `loja-pago-so-provedor`, `migracao-0102`, `migracao-0108`;
  `loja-papel` e `ensaio-local.sh` contam as permissões por coluna nas funções alcançadas; o ensaio confere os 4 papéis.
- 9 sabotagens, todas vermelhas e desfeitas por cópia: a auditoria inteira de volta para a loja; o id no movimento; a hora no
  ticket; o USAGE nas sequências da loja; o totem inteiro; a ida sem tirar as sequências do totem; a ida com a auditoria
  inteira; a volta sem as sequências do totem; a hora da reposição escrita pelo código (34 testes da loja vermelhos).

## O que foi decidido (e por quê)
- Também tirar o USAGE das sequências: a identidade não precisa dele, e com ele a loja esgotava uma sequência integer.
- O UPDATE na tabela inteira das tabelas de `mudar` fica para depois (o id não muda, identidade GENERATED ALWAYS; a hora em
  algumas delas sim, onde não há gatilho). Registrado como limite no adendo S3 da 0059.

## Pendências
- UPDATE por coluna nas tabelas de `mudar` da loja (no molde do totem).
