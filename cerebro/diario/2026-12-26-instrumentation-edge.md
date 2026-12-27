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
