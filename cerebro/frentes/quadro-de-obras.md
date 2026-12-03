# Quadro de obras (só o maestro escreve; decisão 0032)

Atualizado em: 03/12/2026 · Maestro: ainda não aberto (prompt P0 em `prompts-maestro-e-obras.md`)

## Obras ativas (no máximo 2)
| Obra | Pacote | Sessão | Branch | Raia | Migração | Decisão | Situação |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — |

## Fila (próximos pacotes, na ordem)
| # | Pacote | Obra | Raia prevista | Migração | Depende de |
|---|---|---|---|---|---|
| 1 | E11 parte 2: worker da outbox entrega os tickets à produção (decisão 0031) | A | `apps/worker/`, `packages/dominio/src/producao-entrega*.ts` (novo), testes próprios; rota nova no fim de `rotas.ts` | 0032 | Parte 1 (feita, PR 176) |
| 2 | Qualidade: teste da letra grande (`preferencias.spec.ts`, 16px x 18px) e suíte 5x sem oscilar | B | `apps/gestao/testes-tela/`, `packages/*/testes/`, sem código de produto salvo a causa achada | — | — |
| 3 | E11 parte 4: reserva (L = F - B - R) | B | `packages/dominio/src/estoque*.ts` (reserva) e `pedidos.ts` (reservados à B enquanto durar) | 0033 | Pacote 2 |
| 4 | E11 parte 3: alterar e cancelar; vender sem saldo autorizado | A | `pedidos.ts`, estorno no estoque | 0034 | Pacotes 1 e 3 juntados (mesma regra crítica e mesmo arquivo); resposta do responsável já dada (03/12, decisão 0031) |
| 5 | Conferência final da E11 | — | — | — | 1, 3 e 4 |

## Números reservados
| Tipo | Número | Para |
|---|---|---|
| Migração | 0032 | E11 parte 2 |
| Migração | 0033 | E11 parte 4 |
| Migração | 0034 | E11 parte 3 |
| Decisão | 0033 em diante | o maestro reserva aqui antes de usar |

## Fila de junção
(um PR por vez: atualizar com a main, CI verde, juntar, avisar a outra obra)

## Pendências do método
- Trava técnica: o hook `ao-enviar-mensagem.py` libera "Publique tudo" sem saber de onde veio a mensagem; hoje a proteção nas obras é só texto. Pacote futuro: a obra grava um marcador ao iniciar e o hook ignora a frase com o marcador (revisor, 03/12/2026).

## Lições (toda falha de CI deixa uma linha aqui)
- 25/11/2026 · teste do fim do turno dependia da hora do relógio (corrigido, PR 141).
- 25/11/2026 · testes procuravam um número no texto inteiro e achavam um id igual (corrigido).
- 25/11 e 03/12/2026 · `preferencias.spec.ts` (letra grande) falhou 2 vezes: causa ainda aberta (pacote 2).
- 18/11/2026 · chats paralelos sem raia quebraram testes de tela uns dos outros: motivo da decisão 0032.
