# 2026-12-03: falhas do CI e trabalho em vários chats

- Assunto da sessão: por que o CI falha tanto; organizar o projeto em vários chats
- Branch / PR: claude/relaxed-fermat-dpvnyf

## O que foi pedido
Explicar os e-mails de "failed" e propor um jeito profissional de dividir o trabalho em chats
(conferência, cérebro, ordem de uso), com perguntas.

## O que foi feito
- Levantamento das 500 últimas execuções: 363 ok, 23 falhas, 60 canceladas (envio novo cancela o
  anterior, normal), 53 puladas. Falhas: 12 em branches de chats paralelos; na main, teste do fim do
  turno dependente do relógio (corrigido no PR 141), números procurados no texto inteiro (corrigidos),
  ensaio da homologação em 19 e 20/11, e `preferencias.spec.ts` (letra grande) em 25/11 e 03/12, ainda aberto.
- Decisão 0032, manual `docs/06-maestro-e-obras.md`, quadro, prompts P0 a P3, skills `abrir-obra` e
  `conferencia-geral`, seção no CLAUDE.md.

## O que foi decidido (e por quê)
Respostas do responsável: 1 maestro + 2 obras; maestro abre as sessões; só a E11 agora; plano no
repositório e numa página. Sem "chat cérebro": só o Git é compartilhado, e um único escritor evita brigas.

## O que ficou pendente
Causa do `preferencias.spec.ts` (pacote 2 do quadro). Primeiro ciclo do maestro.

## O que deu errado ou surpreendeu
Metade das falhas veio de chats paralelos sem raia: foi o que motivou a decisão.

## 👉 Ficou para o responsável
Abrir o maestro com o P0 e dar o "ok" do ciclo 1.

## Skills usadas / skill que valeria criar
encerrar-sessao, checklist-pr. Criadas: abrir-obra, conferencia-geral.
