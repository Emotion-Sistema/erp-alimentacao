# 2026-12-25: cultura oficial no Quem somos do site

- Assunto da sessão: trocar a missão, a visão e os valores provisórios do site pelo documento oficial de cultura.
- Branch / PR: `feat/site-cultura-oficial` (migração 0119).

## O que foi pedido
O responsável mandou o documento "Definição da Cultura" (consultoria de gestão de pessoas). Pôr a missão, a visão e os
8 valores oficiais no Quem somos, sem o selo de provisório, palavra por palavra.

## O que foi feito
- `packages/dominio/src/site-cms-inicial.ts`: `CULTURA_OFICIAL` (o texto oficial) e `CULTURA_PROVISORIA_DA_0071`
  (o texto que a 0071 gravou); o Quem somos inicial usa a oficial; tirados `missao`, `visao` e `valores` dos provisórios.
- `site-cms-comum.ts`: o item de Valores passa de 120 para 160 letras (o valor 6 tem 134).
- Site: cada valor "Título: texto" sai com o título em negrito (`Valor` em `QuemSomos.tsx`; CSS `.site-valores`).
- Migração 0119: versão nova do Quem somos no ar (origem "arquivo", sem pessoa, com nota), a partir da que está no ar,
  mesmas fotos, só se ninguém mexeu nas três partes; senão, aviso na auditoria e nenhuma versão.
- `cerebro/empresa/cultura.md` (texto oficial, frase de fechamento, onde aparece) e link em `perfil.md`.

## O que foi decidido (e por quê)
- "Ninguém mexeu" = a versão no ar tem exatamente o texto da 0071 nas três partes, é a mais nova (sem rascunho
  esperando) e nada está agendado. Rascunho ou agendamento também deixam só o aviso: gravar por cima esconderia o
  trabalho de quem editou (hipótese do construtor; reversível pelo painel).
- A volta da 0119 é como a da 0075 (só desenvolvimento e teste): apaga a versão dela; recusa se a página mudou depois.

## O que ficou pendente
- Abertura, história (marcos) e "o jeito da casa" continuam provisórios: não estão no documento.
- O item de `para-voce-fazer.md` sobre pedir missão, visão e valores pode ser marcado como feito (fica a história).

## O que deu errado ou surpreendeu
- Nada.

## 👉 Ficou para o responsável
- Conferir o Quem somos na homologação depois que o PR for juntado.

## Skills usadas / skill que valeria criar
- `migracao-segura`, `checklist-pr`.
