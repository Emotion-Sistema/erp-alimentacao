/**
 * Qual fonte de dados esta MONTAGEM do totem usa. `NEXT_PUBLIC_TOTEM_FONTE` é fixada pelo Next na hora do `next build` (fica
 * escrita no código da página; mudar a variável depois, no contêiner, não muda nada). `servidor`: a REAL (fonte/servidor.ts).
 * Qualquer outro valor, ou nenhum: a FICTÍCIA. A homologação monta com `servidor` (infra/homologacao/Dockerfile, argumento
 * TOTEM_FONTE; decisão 0066, H201). O cabeçalho da página leva a resposta (`<meta name="erp-totem-fonte">`), para o ensaio da
 * homologação conferir a imagem montada.
 */
export type FonteDaMontagem = "servidor" | "ficticia";

export function fonteDaMontagem(): FonteDaMontagem {
  return process.env.NEXT_PUBLIC_TOTEM_FONTE === "servidor"
    ? "servidor"
    : "ficticia";
}
