/**
 * Roda uma vez quando o servidor da gestão liga (Next.js).
 * - As conexões com o banco (ERP_BANCO_CONEXOES e ERP_BANCO_CONEXOES_ENVIO; plano G3, PR 2) e a espera máxima pela trava
 *   do estoque no envio (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 3): valor inválido e o servidor NÃO sobe (a mensagem diz o
 *   que fazer), em vez de cair na primeira rota que abrir o banco ou recusar todo envio.
 * - Ambiente de treino (E24, decisão 0050): com ERP_AMBIENTE=treino, confere que o banco é o de treino (nome e marca) e, se
 *   não for, para o servidor antes de atender alguém.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { conexoesDoBanco, criarBanco, urlDoBanco } = await import("@erp/banco");
  const { esperaDoEstoqueMs } = await import("@erp/dominio");
  try {
    conexoesDoBanco();
    esperaDoEstoqueMs();
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: `gestão: o servidor não sobe. ${(e as Error).message}` }));
    process.exit(1);
  }
  if (process.env.ERP_AMBIENTE !== "treino") return;
  const { conferirTreinoAoLigar } = await import("@erp/dominio");
  await conferirTreinoAoLigar("gestao", () => criarBanco(urlDoBanco(), 1));
}
