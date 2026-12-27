/**
 * Roda uma vez quando o servidor da gestão liga (Next.js), nos dois runtimes. A conferência da partida (o que não deixa o
 * servidor subir com configuração errada) está em `instrumentation-node.ts` e só roda no Node, importada dentro deste `if`,
 * como manda a documentação do Next.js ("Importing runtime-specific code"): o Next troca `NEXT_RUNTIME` por um valor fixo em
 * cada compilação, e na do Edge este ramo some com o import (o `process.exit` de lá não chega ao Edge).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { conferirAoLigar } = await import("./instrumentation-node");
    await conferirAoLigar();
  }
}
