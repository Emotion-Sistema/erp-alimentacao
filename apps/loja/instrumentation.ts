/**
 * Roda uma vez quando o servidor da loja liga (Next.js). Ambiente de treino (E24, decisão 0050): com
 * ERP_AMBIENTE=treino, confere que o banco é o de treino (nome e marca) e, se não for, para o servidor antes de
 * atender alguém. Fora do treino não faz nada.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.ERP_AMBIENTE !== "treino") return;
  const { criarBanco } = await import("@erp/banco");
  const { conferirTreinoAoLigar } = await import("@erp/dominio");
  const { urlDaLoja } = await import("./src/servidor/banco");
  await conferirTreinoAoLigar("loja", () => criarBanco(urlDaLoja(), 1));
}
