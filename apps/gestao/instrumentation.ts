/**
 * Roda uma vez quando o servidor da gestão liga (Next.js), nos dois runtimes. A conferência da partida (o que não deixa o
 * servidor subir com configuração errada) está em `instrumentation-node.ts` e só roda no Node, importada dentro deste `if`
 * (o padrão de "Importing runtime-specific code" no guia de instrumentation do Next.js). Por que basta: na compilação, o
 * Next troca `process.env.NEXT_RUNTIME` por um valor fixo, "edge" na do Edge e "nodejs" na do Node
 * (`next/dist/build/define-env.js` do Next instalado, 16.4.6: `'process.env.NEXT_RUNTIME': isEdgeServer ? 'edge' : ...`).
 * Na do Edge este `if` vira falso e o import some, e o `process.exit` de lá não chega ao Edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { conferirAoLigar } = await import("./instrumentation-node");
    await conferirAoLigar();
  }
}
