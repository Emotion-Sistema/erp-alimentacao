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

## Lições
- `git stash` é compartilhado entre worktrees: proibido com trilhas em paralelo.
- `pnpm tipos` abre 7 processos por vez: usar fila de comandos pesados com vários agentes.
- O CI atrasa mais de uma hora com muitos PRs; PR só de `cerebro/` ou `docs/` também roda tudo.
