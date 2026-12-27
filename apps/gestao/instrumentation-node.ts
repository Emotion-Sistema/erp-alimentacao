/**
 * Roda uma vez quando o servidor da gestão liga (Next.js).
 * - As conexões com o banco (ERP_BANCO_CONEXOES e ERP_BANCO_CONEXOES_ENVIO; plano G3, PR 2) e a espera máxima pela trava
 *   do estoque no envio (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 3): valor inválido e o servidor NÃO sobe (a mensagem diz o
 *   que fazer), em vez de cair na primeira rota que abrir o banco ou recusar todo envio.
 * - O endereço da gestão (ENDERECO_DA_GESTAO, decisão 0075): torto, o servidor NÃO sobe; sem ele, vale o Host pedido.
 * - O cartão presencial pela Mercado Pago Point (decisão 0066, H258): declarado sem a credencial ou o segredo, NÃO sobe.
 * - A chave do link do Acompanhe (ERP_CHAVE_ACOMPANHE, decisão 0076): a gestão dá o link do comprovante. Torta, o servidor
 *   NÃO sobe; faltando (fora dos testes e do desenvolvimento), erro claro no registro e nenhum link (no ar, o compose exige).
 * - Ambiente de treino (E24, decisão 0050): com ERP_AMBIENTE=treino, confere que o banco é o de treino (nome e marca) e, se
 *   não for, para o servidor antes de atender alguém.
 *
 * Só roda no Node: o `instrumentation.ts` importa este arquivo dentro de `if (process.env.NEXT_RUNTIME === "nodejs")`,
 * como a documentação do Next.js manda ("Importing runtime-specific code"). Assim a compilação para o Edge nem o lê (antes,
 * o `process.exit` no mesmo arquivo dava "A Node.js API is used ... not supported in the Edge Runtime").
 */
export async function conferirAoLigar(): Promise<void> {
  const { conexoesDoBanco, criarBanco, urlDoBanco } = await import("@erp/banco");
  const { conferirCartaoPresencialNaPartida, conferirChaveDoAcompanhe, esperaDoEstoqueMs } = await import("@erp/dominio");
  try {
    conexoesDoBanco();
    esperaDoEstoqueMs();
    // Mercado Pago Point declarada sem a credencial ou o segredo do aviso (decisão 0066, H258): a gestão não sobe.
    conferirCartaoPresencialNaPartida();
    const semChave = conferirChaveDoAcompanhe();
    if (semChave) console.error(JSON.stringify({ nivel: "erro", mensagem: `gestão: ${semChave}` }));
    // O endereço que o QR de liberação abre (decisão 0075, L-c): torto, a gestão não sobe.
    (await import("./src/servidor/endereco-da-gestao")).enderecoConfiguradoDaGestao();
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: `gestão: o servidor não sobe. ${(e as Error).message}` }));
    process.exit(1);
  }
  if (process.env.ERP_AMBIENTE !== "treino") return;
  const { conferirTreinoAoLigar } = await import("@erp/dominio");
  await conferirTreinoAoLigar("gestao", () => criarBanco(urlDoBanco(), 1));
}
