# 2026-12-31: caixa, 409 com código e aba antiga bloqueada

- Assunto da sessão: terminar a correção do caixa "409 com código" (decisão 12 da noite de 30/12) e abrir o PR.
- Branch / PR: `fix/caixa-409-com-codigo` (commit da correção `bbc3cf81`, autorizado pelo responsável em 31/12: "Pode sim!").

## O que foi pedido
- Juntar a `main` (o branch saiu da #751), rodar os testes do caixa num PostgreSQL só desta obra, sabotar e abrir o PR.

## O que foi feito
- Sangria e suprimento: o 409 "o lançamento anterior já tinha entrado" vem com `dados.codigo = "ja_lancado"`
  (`CODIGO_JA_LANCADO`, `caixa-comum.ts`). Os outros 409 do movimento ("Chave já usada.", "Abra o caixa antes.", turno
  passado) vêm sem código.
- Tela (`InicioDoTurno.tsx`): só o 2xx ou o 409 com `ja_lancado` apagam a pendência e levam a "fechar e conferir". Os outros
  409 não apagam (nem com um envio só), o 401 também não. Mesma ideia das contas a pagar (`pendencias-das-contas.ts`,
  código `ja_gravado`, PRs 748 e 772).
- Aba antiga: a tela guarda o operador da 1ª situação. Se a situação passa a vir com outro operador (outra pessoa entrou em
  outra aba do mesmo navegador), aparece o aviso "Outra pessoa entrou neste navegador. Entre de novo para continuar." e os
  botões somem. Antes de lançar, a tela relê a situação e não envia nada se o operador mudou.
- Merge da `main` (até #780) sem conflito: a `main` não mexeu nos arquivos do caixa. A regra do 754 (a tela de A, recebendo
  a situação de B, não apaga a pendência de A) continua igual; a deste branch soma o bloqueio. Não se contradizem.
- Testes num PostgreSQL só desta obra (porta 5785, senha scram): `packages/dominio/testes/caixa*` e `apps/gestao/testes`
  (796 passaram, 1 pulado de propósito: a medida do painel, só com `ERP_MEDIR_PAINEL=1`); telas `caixa-resposta-perdida` e
  `caixa` (30 passaram); lint e tipos verdes.
- Sabotagens (desfeitas por cópia), todas vermelhas:
  1. servidor sem o código: `caixa.teste.ts` vermelho (`expected undefined to deeply equal { codigo: 'ja_lancado' }`) e as
     telas da resposta perdida vermelhas (a tela não mostra mais "fechar e conferir");
  2. tela dizendo "já entrou" em qualquer 409: os dois testes "409 com código" (Chave já usada / Abra o caixa antes)
     vermelhos;
  3. aba antiga sem o bloqueio do operador: "outra aba" e "a aba antiga de A não lança no caixa de B" vermelhos.

## Rodada 2 (PR 784 reprovado no head 5cd6a1d1; decisões do coordenador, mesma regra: a aba antiga não mexe no caixa errado)
- B1, o operador ficava preso: a chave do turno passado voltava a cada toque com o mesmo 409 sem código. Agora o 409 vem com
  `ja_lancado_outro_turno`; a tela apaga a pendência, troca a chave e diz "A tentativa anterior entrou no turno passado. Confira o
  valor e lance de novo, se precisar". Antes de lançar, a tela relê a situação: o mesmo operador com outro turno não envia nada
  ("O turno deste caixa mudou...") e o toque seguinte já vai para o turno de agora.
- L1: envelope repetido (sangria e fechamento) com `envelope_repetido`; recusa clara (o envio único apaga a pendência); a tela diz
  "Este envelope já foi usado. Use outro."
- L2 e L3: a tela manda o número do turno na sangria, no suprimento, no fechar, no receber, no gerar Pix (também "gerar outro"), no
  estorno e no marcar Pago da conta zerada. Ficaram de fora: desconto, dividir, conta do funcionário e prestação dos motoboys.
  O servidor recusa com `turno_outro` quando não é o turno aberto de quem está logado; a aba fica bloqueada até atualizar a página.
  O campo é opcional no servidor (quem não manda segue como antes). O fechar confere o turno depois da repetição (o toque duplo
  do fechamento devolve o mesmo) e, com outro turno, não pergunta ao banco pelos Pix. A tela de Receber guarda o turno da 1ª
  leitura (`apps/gestao/app/caixa/turno-da-tela.tsx`).
- Merge da `main` (781 e 782) sem conflito.
- Testes novos: domínio (turno no movimento e no fechar, L2, envelope no fechamento, B1 com o código, receber com o turno de outro
  caixa) e telas (B1 com o 2º toque e o F5, L1, L2 no fechar e no Receber; a brecha do L3, que antes esperava "Chave já usada." e
  "Abra o caixa antes.", agora espera o `turno_outro`).
- Sabotagens da rodada 2 (desfeitas por cópia), todas vermelhas: servidor sem `ja_lancado`; tela com "já entrou" em qualquer 409;
  aba antiga sem o bloqueio do operador; servidor sem `ja_lancado_outro_turno` (o B1 fica preso no 3º toque); servidor sem
  `envelope_repetido`; servidor sem a conferência do turno (L2 fecha o caixa de B e o Receber paga no caixa de B).
- Falha vista uma vez, sem causa achada (aberta): `caixa.spec.ts` "fechamentos e cofre no celular" caiu no `entrar(page, "gerente")`
  com `page.waitForURL: net::ERR_ABORTED` (máquina com carga ~15). Passou nas outras 4 rodadas completas. Experimento (40 logins,
  JavaScript atrasado de propósito): nenhuma navegação abortada; mas o toque antes da hidratação manda o formulário sem
  JavaScript (`/entrar?sem-js=1`) e o login não acontece, outro jeito de o `entrar` falhar com a máquina cheia. Não mexi no
  `entrar` (fora do assunto); fica para um PR de testes.
- Rodada 3 (decisão do coordenador): o turno é obrigatório pela API (as rotas passam `exigirTurno`); sem ele, `turno_outro` (sem
  caixa aberto, "Abra o caixa antes."). Os testes que chamam a API direto mandam o turno (`turnoDoCaixa` em
  `testes-tela/ajudas.ts`), e o teste de carga também. Testes: domínio (as 7 ações), rota (`pix-api.teste.ts`) e tela (aba com o
  JavaScript antigo, o `turno` tirado do pedido). Sabotagem (o `exigir` ignorado): vermelho nos três. Merge da `main` (786 e 788).
- Lição: teste de tela que lança café precisa de `abrirLojaParaOTeste()` (fora do horário a loja está fechada e o cardápio some).

## O que foi decidido (e por quê)
- Nada novo: segue a decisão 12. Adendo curto em `docs/decisoes/0038-caixa.md`.

## O que ficou pendente
- Limite conhecido (já no comentário de `pendencias-do-caixa.ts`): outro aparelho e aba nova não veem a pendência.

## O que deu errado ou surpreendeu
- `pnpm lint` e `pnpm tipos` morreram por falta de memória (código 137) com vários `tsc` de outras obras ao mesmo tempo.
  Repetidos sozinhos (tipos um pacote por vez): verdes. Não era o código.

## Skills usadas / skill que valeria criar
- `checklist-pr`.
