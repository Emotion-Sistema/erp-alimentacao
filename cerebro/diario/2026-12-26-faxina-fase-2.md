# 2026-12-26: faxina do código, fase 2 (terminada)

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

- Alertas de evento de pagamento inválido: no máximo 3 por pessoa a cada 6 horas.
- Totem: a senha antiga aparece por 20 segundos, e só até 30 minutos depois do pagamento; depois disso, só o aviso "procure o caixa".
- Item 40: sobrou uma ligação em círculo (loja-pagamento e pix); tirar pediria outro desenho. Item 35: o ganho medido foi pequeno.

## Onde está cada item (fim, 26/12)
- **Na `main`, do PR 488 em diante:** as 44 melhorias e os 16 defeitos. Os últimos: 553 (defeito 5, itens 35 e 37), 554 (16, 18, resto do defeito 16),
  555 (39, 40), 556 (resposta atrasada na mesa), 557 (sobras de 9, 19, 22 e 38), 558 (defeito 1 e item 20), 561 (19, fiscal), 562 (27 e
  defeitos 10 a 14, com os achados baixos da revisão).
- **Falta uma linha:** o comentário em `papeis-regras.ts` (item 7), que está em PR do outro chat. O `validar` de `pedidos.ts` foi por último, em PR próprio.
- **Achados no caminho e já consertados:** item que sumia da tela por resposta atrasada (13 telas da gestão e a mesa, PRs 540, 548 e 556); seis
  testes que falhavam por acaso ou conferiam a coisa errada (endereço sorteado, comandas do Clube, Ctrl+C no kit de recuperação, texto do
  worker, "Ligado" da entrega, nome de produto "Sem estoque" no cardápio do totem).
- **Pagamento do totem:** seis rodadas de revisão e um segundo revisor no fim. A rodada depois do PR 538 achou pontos na conta errada (corrigido).

## Lições
- `git stash` é compartilhado entre worktrees: proibido com trilhas em paralelo.
- `pnpm tipos` abre 7 processos por vez: usar fila de comandos pesados com vários agentes.
- Commit "esquecido": conferir a lista item por item antes de dizer que acabou (o 4 e o 33 quase ficaram).
- O CI atrasa mais de uma hora com muitos PRs; PR só de `cerebro/` ou `docs/` também roda tudo.
- Teste que procura uma palavra no texto inteiro da resposta quebra com dados de outros testes: conferir os nomes dos campos.
- Depois de juntar um PR grande de outro chat, a revisão do nosso tem de ser refeita: o 538 mudou o risco do pagamento do totem.
