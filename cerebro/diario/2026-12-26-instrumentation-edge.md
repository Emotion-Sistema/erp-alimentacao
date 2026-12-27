# 26/12: aviso do Edge na partida dos servidores (instrumentation)

- **O que era:** desde o PR 612, o build do totem mostrava "A Node.js API is used (process.exit at line: 21) which is not
  supported in the Edge Runtime" e "Ecmascript file had an error" (apps/totem/instrumentation.ts). O `return` no começo do
  `register` não basta: o Next compila o arquivo também para o Edge e vê o `process.exit` no mesmo arquivo.
- **Correção (gestão, loja e totem; o site não tem instrumentation):** a conferência da partida foi para
  `instrumentation-node.ts` de cada app, importada dentro de `if (process.env.NEXT_RUNTIME === "nodejs")`, como manda a
  documentação do Next.js 16.4.6 do repositório ("Importing runtime-specific code"). Nada mudou no que é conferido.
- **Prova:** build dos três apps sem nenhum aviso de Edge (antes, o do totem tinha). Teste novo em cada app: no Edge,
  `register` não confere nem sai; no Node, a mesma configuração errada não sobe. Sabotagens: conferir também no Edge faz o
  teste novo falhar; não conferir faz falhar os 4 testes da partida do totem.
- **Depois da revisão (aprovado):** a gestão ganhou `apps/gestao/testes/partida.teste.ts`, que chama `register` com a chave do
  Acompanhe torta, o ENDERECO_DA_GESTAO torto e o treino num banco que não é de treino, e confere que o servidor não sobe
  (antes, tirar qualquer dessas conferências não derrubava nenhum teste). Sabotagem: tirar cada uma derruba o seu teste. Os
  testes novos trocam o ambiente com `vi.stubEnv` e o devolvem chave a chave (`vi.unstubAllEnvs`). O comentário do
  `instrumentation.ts` cita de onde vem o valor fixo de `NEXT_RUNTIME`: `next/dist/build/define-env.js` do Next instalado.
- **Pendente:** quando o PR 630 (Mercado Pago) entrar, juntar a main e levar a conferência dele para `instrumentation-node.ts`
  da gestão.
