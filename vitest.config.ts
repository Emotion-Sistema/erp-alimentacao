import { defineConfig } from "vitest/config";

export default defineConfig({
  // Testes do site renderizam páginas (.tsx) fora do Next.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["{apps,packages}/*/testes/**/*.teste.ts"],
    globalSetup: ["./scripts/testes-preparar.ts"],
    // Depois de cada arquivo: a senha do dia do banco de teste continua sem buraco; cai o arquivo que a quebrou, não os
    // outros em cascata (falha solta de 29/12/2026).
    setupFiles: ["./scripts/testes-senha-sem-buraco.ts"],
    // Testes de integração usam o mesmo banco de teste: um arquivo por vez.
    fileParallelism: false,
    // Ordem dos arquivos embaralhada a cada execução: teste que depende de outro rodar antes
    // aparece cedo. Para repetir uma falha: pnpm teste --sequence.seed=<semente mostrada>.
    sequence: { shuffle: { files: true, tests: false } },
    testTimeout: 20000,
    // Os beforeAll/afterAll preparam dados (semente, entrar com cada cargo, cadastros): levam de 0,1 a 1 s sozinhos e não
    // medem regra nenhuma. O padrão do vitest (10 s, menor que o tempo de um teste) derrubou uma vez o produtos-completos
    // com a máquina sobrecarregada por outras sessões no mesmo PostgreSQL (24/12/2026: a preparação dele leva 0,3 s sozinha e
    // 1,1 s com 14 processos ocupando os 4 processadores). Os limites de tempo que SÃO regra ficam nos próprios testes.
    hookTimeout: 60000,
  },
});
