# 2026-12-04: E16 estimativa de tempo

- Assunto da sessão: E16 (RC-10 §7, critério 7; sugestões 1, 2, 4 e 8 do §11)
- Branch / PR: parte 1 `feat/e16-estimativa` (PR 197); parte 2 `feat/e16-telas` (PR 198)

## O que foi pedido
"Faça a E16 completa".

## O que foi feito
- Parte 1 (migração 0043, só inserção): `estimativa-comum.ts` (a conta, sem banco) e `estimativa.ts` (cenário, fila, prioridade, capacidade por turno, ajustes, tempos medidos, prometido, piora, parte esperando, fila longa). Worker: acompanha a cada 5 s, fora do caminho da entrega; tempos medidos numa tarefa agendada.
- Parte 2: comanda e página da mesa com a previsão; tablet com prioridade e gargalo; Tipos de produção (capacidade por turno, ajustes); Produção (fila de agora, Prometido x realizado). Testes `estimativa-telas.teste.ts` e `estimativa.spec.ts`.

## O que foi decidido (e por quê)
Decisão 0037 (itens 1 a 12 e simplificações). Hipóteses para o responsável confirmar em `para-voce-fazer.md`.

## Revisão
Parte 1 reprovada duas vezes: tipos do pacote falhando (só passava com a parte 2 no diretório), chave para turno que travava testes, prometido falso para rodada antiga, cálculo pesado no laço dos tickets, medida de lote, tempo misturando lojas, falta de teste de concorrência; depois, teste instável pegando o turno de outra loja. Tudo corrigido; aprovada na 3ª. Parte 2 reprovada na 1ª (sugestões do relatório misturavam lojas; faltava teste do "piorou" no limite); aprovada na 2ª.

## Aprendizados
- Rodar `tsc -p .` em cada pacote com o diretório limpo: a parte seguinte, não commitada, escondeu um erro de tipos.
- Testes que mexem nos turnos da unidade de teste usam `comTurnosSoMeus` (apoio.ts) e nunca apagam turno.
- Gatilho BEFORE INSERT roda antes do ON CONFLICT: para "mudar se existe", UPDATE e depois INSERT.

## Pendências
Agenda "Da E16". Próxima etapa: Portão 1.
