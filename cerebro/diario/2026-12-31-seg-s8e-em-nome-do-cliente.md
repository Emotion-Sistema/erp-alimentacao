# 2026-12-31: a loja só grava em nome do próprio cliente (Segurança S8e)

- Assunto: achado da revisão do PR 778. A mesma regra da S8b para `cliente_aceite`, `cliente_evento`,
  `cliente_convenio_pedido`, `clube_ofertas_inscricao_fim` e `loja_aviso_inscricao_fim`.
- Branch: `fix/seg-s8e-em-nome-do-cliente`, sobre a S8d (a S8e vem depois dela). Migração 0227 (livre).

## O que foi feito
- Migração 0227: `loja_em_nome_do_proprio_cliente` nas cinco tabelas (a sessão desta transação; no aviso do pedido, também o
  link).
- Código: o registro e o aceite com a sessão; sair numa transação só; convênio, cópia e ofertas com a sessão; "Parar os
  avisos" com o link.

## Testes
- `loja-em-nome-do-proprio-cliente.teste.ts` (5) e `migracao-0227.teste.ts`. 9 sabotagens vermelhas.
- Cliente, Clube, LGPD, avisos, acompanhar, convênio: verdes depois de dois ajustes (o pedido de convênio com a sessão antes
  da linha; o aceite de teste gravado pelo dono).

## O leve L1 do PR 788 (entrou aqui)
- "Sair de todos" com a sessão terminada no meio por outra aba: "Entre na sua conta de novo" (antes, erro genérico). Teste com a
  corrida e sabotagem.

## Revisão do PR 797 (reprovado; corrigido na própria 0227)
- B1: a entrada no Clube direto pela função e a inscrição das ofertas com o resumo de outro aparelho: agora exigem a sessão da
  conta (e, nas ofertas, o resumo do próprio endereço).
- B2: dois "Sair" ao mesmo tempo respondem os dois que saiu; o registro fica um só.
- L1 a L4: "Entre de novo" com a sessão terminada no meio; fim e registro na mesma transação; testes da sessão encerrada em outra
  hora, vencida e de várias linhas; o comentário repetido saiu. 8 sabotagens vermelhas.

## Pendências
- Bateria ampla e PR na vez dele (fila: S8d, S9, S8e, S8f, S7b, S7c, S7d). Nota na skill `publicar` quando o PR for aberto.
