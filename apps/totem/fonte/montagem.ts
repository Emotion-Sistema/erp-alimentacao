/**
 * Qual fonte de dados esta MONTAGEM do totem usa. `NEXT_PUBLIC_TOTEM_FONTE` é fixada pelo Next na hora do `next build` (fica
 * escrita no código da página; mudar a variável depois, no contêiner, não muda nada). `servidor`: a REAL (fonte/servidor.ts).
 * Qualquer outro valor, ou nenhum: a FICTÍCIA. A homologação monta com `servidor` (infra/homologacao/Dockerfile, argumento
 * TOTEM_FONTE; decisão 0066, H201). O cabeçalho da página leva a resposta (`<meta name="erp-totem-fonte">`), para o ensaio da
 * homologação conferir a imagem montada.
 */
export type FonteDaMontagem = "servidor" | "ficticia";

export function fonteDaMontagem(): FonteDaMontagem {
  return process.env.NEXT_PUBLIC_TOTEM_FONTE === "servidor" ? "servidor" : "ficticia";
}

/**
 * Na homologação e na produção (`ERP_AMBIENTE`), o servidor do totem só sobe com a montagem da fonte REAL (revisão do PR 639, L3):
 * uma imagem montada sem `TOTEM_FONTE=servidor` mostraria ao público produtos de exemplo e um Pix que "paga" sozinho. Chamada na
 * partida (instrumentation.ts); fora desses ambientes (desenvolvimento, testes de tela), a de exemplo vale.
 */
export function conferirMontagem(env: Record<string, string | undefined> = process.env, montagem: FonteDaMontagem = fonteDaMontagem()): void {
  const ambiente = env.ERP_AMBIENTE;
  if ((ambiente === "homologacao" || ambiente === "producao") && montagem !== "servidor")
    throw new Error(`ERP_AMBIENTE=${ambiente} com o totem montado com a fonte de EXEMPLO. Monte a imagem com TOTEM_FONTE=servidor (infra/homologacao/Dockerfile).`);
}

/**
 * O "Acompanhe pelo celular" deste app (`/acompanhe/<código>`) é só de exemplo (o de verdade é o link da loja, decisão 0076): na
 * montagem real ele responde 404 (revisão do PR 639, L6). Na montagem real, o QR da tela final leva ao link da loja
 * (`<loja>/acompanhe/<segredo>`, A7; rotas-acompanhe.ts).
 */
export const acompanheDeExemploNoAr = (montagem: FonteDaMontagem = fonteDaMontagem()) => montagem !== "servidor";
