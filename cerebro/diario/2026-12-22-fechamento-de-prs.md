# 22/12/2026: fechamento de PRs (E28, Programador, Clube, testes instáveis)

- Assunto da sessão: levar à main os PRs em revisão.
- Branch / PR: PRs 363, 366, 365, 371, 374 e 377; cérebro no PR 375 (`docs/cerebro-2212c`).

## O que foi pedido
Seguir a ordem: fechar E28 parte 3, Programador pode tudo e Clube partes 1 e 2.

## O que foi feito
- Juntados: PR 372 (cérebro) e PR 374 (testes instáveis: `naMesmaJanela`; resumos scrypt do `convenios.ts` 3 de cada
  vez, com marca de parar se um falhar; ajustes do revisor em d1fdfee).
- PR 366 JUNTADO na main (c94f695) depois da rodada 3 (segurança da quarentena H7 aprovada), com os ajustes: texto da
  tela de autorizações; aviso ao trocar o código do tablet de sócio ou Programador; auditoria de 2 recusas.
- PR 377 (`fix/programador-ve-tudo-caixa`, migração 0092) aberto, sem auto-merge, no revisor: o Programador vê tudo no
  fechamento às cegas. Próxima migração livre: 0093.
- Clube: PR 371 juntado dentro da `feat/s12-clube` (3e034dd); o PR 365 leva as partes 1 e 2. Ensaio da homologação
  verde (as 3 funções do Clube da 0090 entraram na lista do `ensaio-local.sh`).
- PR 363: falha do `loja-avisos.spec.ts:221` reproduzida localmente.

## O que foi decidido (e por quê)
- As partes 1 e 2 do Clube entram juntas (trava de 19/12: é a parte 2 que deixa só sócios e programador mudarem o
  Clube).
- O PR do cérebro só entra depois do PR 363, para não causar outro conflito nele.

## O que ficou pendente
- PR 363: correção do `loja-avisos.spec.ts:221` em andamento.
- PR 365: encaixar a main (com o 366) e esperar o CI verde para juntar.
- PR 377: revisão.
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
