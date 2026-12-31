# 31/12/2026: caixa, turno da tela parte 2 (leves da revisão do PR 784)

- Assunto da sessão: os leves L-a a L-d da revisão do PR 784, que foi aprovado e juntado.
- Branch / PR: `fix/caixa-turno-parte-2`.

## O que foi feito
- **L-a:** a quitação da conta do funcionário (`caixa-funcionario.ts`) e o Pago do dinheiro do motoboy (`entregas-na-entrega.ts`)
  passam a ter o turno da tela, obrigatório pela API (409 `turno_outro`). No Pago do motoboy, a conferência vem antes de tudo.
  As telas (Conta do funcionário e Motoboys) mandam o turno da aba (`turno-da-tela.tsx`).
- **L-b:** "Abrir o caixa" manda o operador que a tela viu ao abrir a página. O servidor recusa com `operador_outro` (409) se o
  logado é outro, ou, pela API, se o operador não vem. A tela bloqueia como aba antiga.
- **L-c:** a frase do envelope repetido: "Este envelope já foi usado. Confira a lista de sangrias; se for outra, use outro
  envelope."
- **L-d:** testes de rota do estorno e do Pago da conta zerada sem o turno.
- Os testes de tela que abrem o caixa pela API mandam o operador (`operadorDoCaixa` em `testes-tela/ajudas.ts`).
- O adendo da 0038 cita o que fica fora do turno, de propósito:
  - desconto, cortesia, convênio, dividir e cancelar Pix (não mexem na gaveta);
  - o estorno da quitação (só no mesmo caixa da quitação) e o registro de falta do motoboy;
  - as ações do gerente.

## Testes e sabotagens
- Domínio e gestão (`caixa*`, `entregas-na-entrega`, `pix*`, `apps/gestao/testes`): 900 passaram, 1 pulado de propósito.
- 11 arquivos de tela: 89 passaram.
- Lint e tipos: verdes.
- Sabotagens, uma por regra, desfeitas por cópia, todas vermelhas:
  - rota da quitação e do motoboy sem `exigirTurno` (L-a);
  - a tela da quitação sem mandar o turno (L-a, tela);
  - o servidor sem conferir o operador (L-b, rota e tela);
  - a frase antiga do envelope (L-c);
  - o `COM_TURNO` tirado do estorno e do Pago da conta zerada (L-d).

## Revisão do PR 795 (aprovado, com L1 a L3 antes de juntar)
- **L1:** as telas com o turno da aba (Motoboys, Receber, Conta do funcionário) só leem `/api/caixa` para quem tem
  `caixa.operar`; a página confere no servidor (`operaCaixa`). Sem isso, o gerente em Motoboys gravava uma recusa falsa na
  auditoria.
  - Teste novo: `caixa-sem-recusa-falsa.spec.ts`. O gerente abre Motoboys sem leitura e sem recusa; o caixa abre e a tela lê.
  - Sabotagem (lê para todos): vermelho, e a recusa apareceu na auditoria.
- **L2:** o Pago do motoboy confere o turno depois da repetição, como o receber, a quitação e o fechar; saiu a conferência do
  começo.
  - Teste novo em `entregas-na-entrega.teste.ts`: resposta perdida, o turno troca, e o mesmo toque devolve "já entrou".
  - O teste de rota da entrega que não existe agora espera 404.
  - Sabotagem (o turno antes da repetição): vermelho.
- **L3:** a 0038 cita também como fora do turno: pedir autorização ao gerente, desbloquear o caixa, simular Pix e fechar a
  prestação do motoboy.
- Merge da `main` (#792).
- Testes: domínio e gestão, 999 passaram e 1 foi pulado de propósito; telas, 51 passaram.
