# Portão 3: FECHADO em 27/12/2026

O Portão 3 (`docs/03-roteiro-de-fases.md`) tem 3 partes. Situação de cada uma:

## Parte 1: revisão de segurança da área pública (feita)
As 7 correções estão na `main` desde 26/12/2026.

## Parte 2: teste de carga (feita, PASSA)
Documento: [`carga-2026-12-27.md`](carga-2026-12-27.md) (PRs 673 e 674). Rodada anterior: [`carga-2026-12-25.md`](carga-2026-12-25.md).
- G1, G3 e G4 resolvidos. Nenhuma resposta 500, nenhum deadlock, consistência sempre ok.
- Totem medido com a hipótese de 2 totens e 1 TV, até 5x: o Pagar do totem ficou com p95 de 113 a 206 ms; junto com os
  outros cenários, até 375 ms.
- Ponto a vigiar (não bloqueia): G2, a leitura da mesa pelo QR no 5x, com p95 de 2,3 a 2,6 s.
- Ressalva: em 27/12 a máquina estava mais livre que em 25/12.

## Parte 3: ensaio com pedidos de teste pela equipe (dispensado)
Dispensado pelo responsável em 27/12/2026: "Não é possível fazer esse tipo de teste. Então já execute como se tudo
estivesse dado certo e finalize a parte". O ensaio não aconteceu.
- O roteiro fica guardado para uso futuro: [`roteiro-do-ensaio.md`](roteiro-do-ensaio.md) e
  [`roteiro-do-ensaio.html`](roteiro-do-ensaio.html) (PR 672).
- Risco aceito pelo responsável: os primeiros dias de uso real fazem o papel do ensaio. Recomendação: alguém da equipe
  acompanhar o totem e a cozinha de perto nesses dias.

## Fora do Portão 3
- Cartão no totem: na homologação está "Em breve". Ainda faltam L13 e L14 antes do cartão real (T5-2c parte 2).

## Próximo passo
E23 Produção (no ar), só com a mensagem do responsável que comece com "Publique tudo".
