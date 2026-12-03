---
name: conferencia-geral
description: Conferir, sem escrever código, se tudo o que as obras juntaram conversa entre si (decisão 0032). Use quando o maestro abrir a conferência ao fim de uma parte ou etapa, ou quando o responsável perguntar "está tudo encaixado?", "tem algo quebrado entre os módulos?".
---

# Conferência geral

Você não escreve código nem abre PR. Cada problema vai com arquivo, linha e prova (saída de comando).

## 1. Base
1. `git fetch origin main && git checkout origin/main`; `service postgresql start`; `pnpm install`.
2. `pnpm verificar` sem `-s`; anote o código de saída.
3. Instabilidade: `pnpm teste` 5 vezes seguidas e os testes de tela 2 vezes. Qualquer teste que falhe
   uma vez é problema (com o nome e a mensagem).
4. Migrações: `pnpm banco:migrar`, `pnpm banco:reverter` da última e `pnpm banco:migrar` de novo.

## 2. Contratos entre módulos
- Todo evento gravado na outbox tem quem o consome no worker (e o contrário).
- Toda função exportada pelo domínio e usada nas rotas tem o mesmo formato dos dois lados (tipos passam,
  mas confira campos opcionais e unidades: centavos, gramas, frações).
- Toda rota nova verifica permissão no servidor (skill `matriz-de-permissoes`) e tem teste por cargo.
- Regras copiadas entre tela e domínio (ex.: `CodigoDaEtiqueta.tsx`, `comum.ts`, `precoDoItem`) iguais.
- RC-01: nenhuma rota, worker ou reenvio gera segunda baixa ou segundo ticket (procure chamadas de
  `consumirNaTransacao` e criação de ticket fora de `enviarRodada`).
- Dinheiro nunca em float; nada apagado (RC-17); autor e horário em tudo.

## 3. Documentos x código
- Decisões citadas nos PRs existem em `docs/decisoes/` e dizem o mesmo que o código.
- `cerebro/00-estado-atual.md` e o quadro batem com o que está na `main`.
- Critérios de aceite do roteiro e do requisito da parte: cada um tem teste (liste o teste).
- Telas novas seguem o visual Balcão (skill `tela-da-gestao`).

## 4. Relatório ao maestro
Comece por `CONFERÊNCIA OK` ou `CONFERÊNCIA COM PROBLEMAS`. Depois: comandos rodados e resultados;
problemas numerados por gravidade (grave: dinheiro, estoque, permissão, dado; médio; leve), cada um com
prova e sugestão de pacote para consertar. Não arrume nada você mesmo.
