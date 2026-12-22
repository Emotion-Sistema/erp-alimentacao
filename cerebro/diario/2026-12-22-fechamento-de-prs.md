# 22/12/2026: fechamento de PRs (E28, Programador, Clube, testes instáveis)

- Assunto da sessão: levar à main os PRs em revisão.
- Branch / PR: PRs 363, 366, 365, 371 e 374; cérebro no PR desta branch (`docs/cerebro-2212c`).

## O que foi pedido
Seguir a ordem: fechar E28 parte 3, Programador pode tudo e Clube partes 1 e 2.

## O que foi feito
- Juntados: PR 372 (cérebro) e PR 374 (testes instáveis: `naMesmaJanela`; resumos scrypt do `convenios.ts` 3 de cada
  vez, com marca de parar se um falhar; ajustes do revisor em d1fdfee).
- PR 366: rodada 3 do revisor aprovou a segurança da quarentena H7; reprovou só pelo CI (`telas-faltantes.spec.ts:567`).
- PR 365 + 371: revisor aprovou o código; falta o ensaio da homologação.

## O que foi decidido (e por quê)
- Os PRs 365 e 371 entram juntos (trava de 19/12: é a parte 2 que deixa só sócios e programador mudarem o Clube).
- O PR do cérebro só entra depois do PR 363, para não causar outro conflito nele.

## O que ficou pendente
- PR 366: teste de tela; aviso ao trocar o código do tablet de Programador ou sócio gerente (`estacao.ts:113`);
  auditoria de 2 recusas (senha de pessoa desligada; senha nova curta ou igual à provisória).
- PR 363: CI falhou em `loja-avisos.spec.ts:221` (b509a65); causa em investigação.
- PR 365 + 371: `ensaio-local.sh:159-160` sem as 3 funções do Clube da 0090; ajuste baixo em `clube.ts:507-591`.
- `apps/site` `cms.teste.ts`: 503 uma vez na suíte; causa raiz em investigação.
- Depois do 366: `programador` em `CARGOS_QUE_VEEM_TUDO` e em `caixa_ve_tudo`.
- Depois: E29 Entregas (ideia nº 23; pesquisar mapas e preços, nunca contratar) e Portão 3.

## O que deu errado ou surpreendeu
- Duas falhas de CI de tela (363 e 366) e uma do ensaio (Clube) depois das aprovações do revisor.

## 👉 Ficou para o responsável
- Depois do PR 363 na main: testar os avisos num Android de verdade.
- No fim do sistema: enviar ao jurídico o arquivo único de `docs/juridico/`.

## Skills usadas / skill que valeria criar
- `encerrar-sessao` (modo compactar).
