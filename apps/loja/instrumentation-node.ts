/**
 * Roda uma vez quando o servidor da loja liga (Next.js).
 * - As conexões com o banco (ERP_BANCO_CONEXOES e ERP_BANCO_CONEXOES_ENVIO; plano G3, PR 2): valor inválido, ou as filas da
 *   loja somando mais que o limite do papel erp_loja, e o servidor NÃO sobe (a mensagem diz o que fazer). O mesmo para a espera
 *   máxima pela trava do estoque no "Pagar" (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 5).
 * - Ambiente de treino (E24, decisão 0050): com ERP_AMBIENTE=treino, confere que o banco é o de treino (nome e marca) e, se
 *   não for, para o servidor antes de atender alguém.
 *
 * Só roda no Node: o `instrumentation.ts` importa este arquivo dentro de `if (process.env.NEXT_RUNTIME === "nodejs")`,
 * como a documentação do Next.js manda ("Importing runtime-specific code"). Assim a compilação para o Edge nem o lê (antes,
 * o `process.exit` no mesmo arquivo dava "A Node.js API is used ... not supported in the Edge Runtime").
 */
export async function conferirAoLigar(): Promise<void> {
  const { conexoesDaLoja, urlDaLoja } = await import("./src/servidor/banco");
  const { esperaDoEstoqueMs } = await import("@erp/dominio");
  try {
    conexoesDaLoja();
    esperaDoEstoqueMs();
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: `loja: o servidor não sobe. ${(e as Error).message}` }));
    process.exit(1);
  }
  if (process.env.ERP_AMBIENTE !== "treino") return;
  const { criarBanco } = await import("@erp/banco");
  const { conferirTreinoAoLigar } = await import("@erp/dominio");
  await conferirTreinoAoLigar("loja", () => criarBanco(urlDaLoja(), 1));
}
