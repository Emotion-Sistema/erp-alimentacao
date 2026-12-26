# 2026-12-26: faxina do código, fase 2 (em andamento)

- Assunto da sessão: fazer as 44 melhorias "fazer" e os 16 defeitos do levantamento (`cerebro/frentes/faxina/levantamento.md`)
- Branches: `fix/faxina-<n>-...` e `fix/faxina-defeito-<n>-...` (os `-v2` valem sobre os sem sufixo)

## O que foi pedido
Responsável, 26/12: aprovou todas as melhorias disponíveis e todos os defeitos; "decida vc a melhor ordem"; "não pare se tiver que aprovar
algo... Pode aprovar tudo que julgar necessário"; "Se for necessário fazer, faça!" (item arriscado). Nada vai ao ar sem "Publique tudo".

## Como funciona
Trilhas constroem em paralelo; o revisor confere tudo que é crítico; um PR por assunto com junção automática. Arquivo que está em PR aberto do
outro chat não é tocado: o item espera.

## Decisões tomadas pela coordenação (delegadas)
- Defeito 8: além da devolução, alerta único à gerência se o banco ficar mudo até o fim da janela (regra nova, só Pix online e totem).
- Defeito 7: só o aviso rápido foi consertado; o espaçamento das telas (12 ou 16 px) continua esperando o responsável.
- Convênio depois de alguém ter pago: recusado com a mesma regra do desconto comum.

## Onde está cada item (26/12, 06h de Brasília)
- **Na `main`:** 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31, 32, 34, 36, 38, 41, 42, 43, 44.
- **Em PR nosso:** 4; em construção: 33 e sobras de 7, 13 e 19.
- **Esperam o 486:** 20, 35, 37 e defeitos 1 e 5 (e a leitura de cookie do item 22, `cardapio-comum` do 9, `Mesa.tsx` da resposta atrasada).
- **Esperam o 538:** 16 e 18 (worker parte 2), 27, 39, 40 e defeitos 10 a 14.
- **Defeitos na `main`:** 2, 3, 4, 6, 7, 8, 9, 15 e quase todo o 16.
- **Achados no caminho e já consertados:** a comanda que sumia da tela por até 10 s quando a resposta antiga chegava por último (13 telas,
  PR 540 e 548), e quatro testes que caíam por acaso (endereço sorteado, comandas do Clube, Ctrl+C no kit de recuperação, número solto).
- As "talvez" (45 a 73) não foram feitas.

## Lições
- `git stash` é compartilhado entre worktrees: proibido com trilhas em paralelo.
- `pnpm tipos` abre 7 processos por vez: usar fila de comandos pesados com vários agentes.
- Commit "esquecido": conferir a lista item por item antes de dizer que acabou (o 4 e o 33 quase ficaram).
- O CI atrasa mais de uma hora com muitos PRs; PR só de `cerebro/` ou `docs/` também roda tudo.
