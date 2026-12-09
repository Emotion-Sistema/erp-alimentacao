/**
 * O servidor da loja é o do ambiente de treino? (E24, decisão 0050.) Só isso: nenhum dado, nenhuma consulta ao banco.
 * A faixa AMBIENTE DE TREINO da loja pergunta aqui pelo navegador, para as páginas da loja continuarem prontas desde a
 * montagem (estáticas) fora do treino: a imagem é a mesma na homologação e no treino.
 */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ treino: process.env.ERP_AMBIENTE === "treino" }, { headers: { "cache-control": "no-store" } });
}
