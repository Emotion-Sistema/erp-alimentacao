# 2026-12-29: teste "o caixa parado bloqueia" estável (relógio adiantado só com a tela pronta)

- Assunto: o teste `apps/gestao/testes-tela/caixa.spec.ts` ("o caixa parado bloqueia e só volta com a senha do operador")
  falhava às vezes. Branch `fix/teste-caixa-parado-relogio`. Só teste; sem mudança no sistema.

## Causa (confirmada)
- O bloqueio (`apps/gestao/app/caixa/BloqueioDoCaixa.tsx`) começa a contar os 5 minutos quando a tela termina de carregar
  (o `useEffect` da hidratação guarda o "último toque"). O teste adiantava o relógio (`page.clock.fastForward("05:10")`)
  logo depois do `goto`; com a máquina cheia, a hidratação vinha DEPOIS do salto, o contador nascia já no horário
  adiantado e nunca chegava aos 5 minutos.
- Reproduzido com a CPU do navegador 20 vezes mais lenta (`Emulation.setCPUThrottlingRate`): 3 de 3 vermelhos, na mesma
  linha do CI.

## O que foi feito
- O teste espera a tela do caixa pronta ("Abrir o caixa" ou o caixa aberto) antes de adiantar o relógio.
- Prova: com a CPU 20 vezes mais lenta, 5 de 5 verdes; sem lentidão e com a máquina cheia (carga ~14), 5 de 5 e o
  `caixa.spec.ts` inteiro (11) verdes. PostgreSQL próprio na porta 5762.

## Skills usadas
`checklist-pr`.
