/**
 * A porta do cartão da loja online (E27 parte 2, decisão 0058). Nenhum provedor de cartão foi escolhido, então o sistema
 * conversa com ele SÓ por esta interface, com o mínimo que todo provedor de cartão online oferece:
 *   1. o cartão é TOKENIZADO pelo provedor, no navegador do cliente: o número do cartão vai direto do aparelho para o
 *      provedor e nunca passa nem fica no nosso servidor. Aqui chega só o token;
 *   2. cobrar o token com a NOSSA referência (a consulta acha a cobrança por ela, mesmo se a resposta se perder);
 *   3. consultar a cobrança e conferir o aviso assinado: a aprovação SÓ vale por um dos dois (servidor a servidor),
 *      nunca pelo retorno da tela;
 *   4. devolver (a porta comum, `ProvedorDePagamento`).
 * Nenhum nome de campo, endereço ou formato de provedor real: o adaptador real entra quando o responsável escolher.
 * Hoje só existe o provedor de SIMULAÇÃO (cartao-simulador.ts), que nunca liga em produção.
 */
import { ambientePermiteSimulador, type Ambiente, type ProvedorDePagamento } from "./pix-provedor";

export interface ProvedorCartao extends ProvedorDePagamento {
  /** O token tem o formato deste provedor? (Cada adaptador conhece o seu.) */
  tokenValido(token: string): boolean;
  /**
   * Cobra o cartão pelo token. "recusada": a operadora já recusou (nada cobrado). "processando": segue para a operadora;
   * a aprovação só vale pela consulta ou pelo aviso assinado. A mesma referência de novo não cobra duas vezes.
   */
  cobrarCartao(e: { referencia: string; token: string; valorCentavos: number; validadeSegundos: number; descricao: string }): Promise<{ situacao: "processando" | "recusada"; expiraEm: Date }>;
}

export type AmbienteDoCartao = Ambiente & Partial<Record<"ERP_CARTAO_PROVEDOR", string>>;

/**
 * Qual provedor de cartão a configuração pede. Como no Pix: só nos testes automáticos e no treino o simulador é o
 * padrão; nos outros ambientes é declarado (ERP_CARTAO_PROVEDOR). A trava de produção é a mesma do Pix
 * (`ambientePermiteSimulador` e infra/conferir-sem-simulador.sh).
 */
export function cartaoPedido(env: AmbienteDoCartao = process.env as AmbienteDoCartao): string | null {
  const v = env.ERP_CARTAO_PROVEDOR?.trim();
  if (v) return v;
  if (env.ERP_AMBIENTE === "treino") return "simulador";
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined ? "simulador" : null;
}

export const ambientePermiteCartaoSimulado = (env: AmbienteDoCartao = process.env as AmbienteDoCartao) => ambientePermiteSimulador(env);

/**
 * "Nenhum número de cartão passa pelo nosso servidor": um token que é só um número de 12 a 19 dígitos (com ou sem
 * espaços, pontos e traços) é recusado sem ser gravado nem escrito em log. Nenhum provedor usa um número cru como token.
 */
export function pareceNumeroDeCartao(token: string): boolean {
  return /^[0-9][0-9 .-]{10,30}[0-9]$/.test(token) && /^[0-9]{12,19}$/.test(token.replace(/[ .-]/g, ""));
}
