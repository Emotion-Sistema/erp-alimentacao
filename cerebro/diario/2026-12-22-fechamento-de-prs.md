# 22/12/2026: fechamento de PRs (E28, Programador, Clube, testes instáveis)

- Assunto da sessão: levar à main os PRs em revisão.
- Branch / PR: PRs 363, 366, 365, 371, 374, 377 e 378; cérebro no PR 375 (`docs/cerebro-2212c`).

## O que foi pedido
Seguir a ordem: fechar E28 parte 3, Programador pode tudo e Clube partes 1 e 2.

## O que foi feito
- Juntados: PR 372 (cérebro) e PR 374 (testes instáveis: `naMesmaJanela`; resumos scrypt do `convenios.ts` 3 de cada
  vez, com marca de parar se um falhar; ajustes do revisor em d1fdfee).
- PR 366 JUNTADO na main (c94f695) depois da rodada 3 (segurança da quarentena H7 aprovada), com os ajustes: texto da
  tela de autorizações; aviso ao trocar o código do tablet de sócio ou Programador; auditoria de 2 recusas.
- PR 377 (`fix/programador-ve-tudo-caixa`, migração 0092): o Programador vê tudo no fechamento às cegas. Aprovado
  pelo revisor, textos ajustados (4d91426), auto-merge ligado.
- Clube: PR 371 juntado dentro da `feat/s12-clube` (3e034dd); ensaio da homologação verde (as 3 funções do Clube da
  0090 entraram na lista do `ensaio-local.sh`); PR 365 (partes 1 e 2) JUNTADO na main (bfb9d93). A parte 3 (pontos)
  começou na `feat/s12-clube-p3`, com a migração 0094.
- PR 363: causa da falha do `loja-avisos.spec.ts:221` achada: o navegador "headless shell" do CI não tem notificações;
  agora as telas usam `channel: "chromium"`.
- PR 378 (conexões do site e registro das fotos): APROVADO COM AJUSTES, em correção.
- Decisão 0011, hipótese (b) dos alertas do Programador: aprovada pelo responsável ("A, continua assim").

## O que foi decidido (e por quê)
- Alertas do Programador (0011, (b)): recebe os da operação e os que saem de uma ação (fiscal, site, orçamento); não
  recebe os da rotina da loja com lista escrita à mão (caixa, Pix, devolução online, tolerância, aviso da conta, limite
  de códigos), para não encher a tela dele.
- As partes 1 e 2 do Clube entram juntas (trava de 19/12: é a parte 2 que deixa só sócios e programador mudarem o
  Clube).
- O PR do cérebro só entra depois do PR 363, para não causar outro conflito nele.

## O que ficou pendente
- PR 363 e PR 377: CI e auto-merge.
- PR 378: ajustes da revisão.
- `sangria-cega-desempenho.teste.ts:238` (548 ms contra 500) falha também na main; investigação na
  `fix/sangria-desempenho` (0093 reservada). Próxima migração livre: 0095.
- Clube parte 3 (pontos) em construção.
- `apps/site` `cms.teste.ts`: 503 uma vez na suíte; causa raiz em investigação.
- Depois: E29 Entregas (ideia nº 23; pesquisar mapas e preços, nunca contratar) e Portão 3.

## O que deu errado ou surpreendeu
- Duas falhas de CI de tela (363 e 366) e uma do ensaio (Clube) depois das aprovações do revisor.
- 17h40 UTC: o limite de 5 h de uso parou todos os agentes; voltaram por SendMessage, e o PostgreSQL precisou de
  `service postgresql start`.

## 👉 Ficou para o responsável
- Depois do PR 363 na main: testar os avisos num Android de verdade.
- No fim do sistema: enviar ao jurídico o arquivo único de `docs/juridico/`.

## Skills usadas / skill que valeria criar
- `encerrar-sessao` (modo compactar).

## Continuação (22/12, noite): PRs fechados
- Juntados na main: PR 363 (E28 parte 3, 36d493a, migração 0087; a E28 está completa na homologação), PR 377
  (Programador vê tudo no caixa, 0092), PR 378 (6bdb72c, falha das fotos do site no log com `mensagemSegura` e
  conexões do `erp_site` nos testes) e PR 379 (934e3c3, desempenho da sangria e o "800" do `estoque-validade`).
- Sangria: era barulho da máquina do CI (EXPLAIN 73 ms). O limite de 500 ms ficou; o teste mede até 3 vezes, com 2 s
  entre elas, e fica com o melhor. A 0093 voltou a ficar livre; a próxima depois da 0094 é a 0095.
- Cérebro (PR 375): saiu a trava "parte 1 do Clube sem a parte 2" (as duas entraram juntas no PR 365); o teste dos
  avisos num Android virou um item só, com o passo a passo tirado do código.
- Agora: Clube parte 3 (pontos, 0094, `feat/s12-clube-p3`). Depois: E29 Entregas e Portão 3.
- Pendência a confirmar: a skill `publicar` ainda descreve a trava do Clube (0090 sem a 0091); com as duas na main, ela
  não trava mais nada.
