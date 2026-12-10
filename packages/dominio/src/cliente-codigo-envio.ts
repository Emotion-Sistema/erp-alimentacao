/**
 * Porta do envio do código de entrada da conta do cliente (E26 parte 2, decisão 0053; RC-21 §6: o código vai por e-mail).
 * Nenhum serviço de e-mail está contratado: aqui há só a PORTA e o SIMULADOR, como no Pix (decisão 0043). O envio de
 * verdade é pendência (o responsável escolhe o serviço; a chave fica no cofre).
 *
 * O simulador não manda nada: a loja mostra o código na tela, com o aviso "ambiente de teste". Ele só liga onde o Pix de
 * simulação liga (`ambientePermiteSimulador`: testes automáticos, desenvolvimento, homologação e treino); com
 * ERP_AMBIENTE=producao é recusado sempre. Sem envio ligado, a loja continua aceitando o cliente como convidado.
 */
import { ambientePermiteSimulador, type Ambiente } from "./pix-provedor";

export interface EnviadorDeCodigo {
  readonly nome: string;
  /** Verdadeiro: não manda nada; a resposta da loja traz o código para a tela de teste. */
  readonly simulacao: boolean;
  enviar(email: string, codigo: string): Promise<void>;
}

export const enviadorSimulado: EnviadorDeCodigo = {
  nome: "simulador",
  simulacao: true,
  async enviar() {
    /* nada sai do servidor: o código volta na resposta, só em ambiente de teste */
  },
};

type AmbienteDoEnvio = Ambiente & Partial<Record<"ERP_CODIGO_ENVIO", string>>;

/**
 * O enviador que este servidor usa, pela configuração (ERP_CODIGO_ENVIO). Nos testes automáticos e no treino o simulador
 * é o padrão; na homologação, só declarado. Qualquer outro valor (ainda não há serviço de verdade) ou o simulador fora de
 * ambiente de teste: nenhum enviador, com o motivo.
 */
export function enviadorDoAmbiente(env: AmbienteDoEnvio = process.env as AmbienteDoEnvio): { enviador: EnviadorDeCodigo | null; motivo: string | null } {
  const pedido = env.ERP_CODIGO_ENVIO?.trim() || (env.ERP_AMBIENTE === "treino" || (env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined) ? "simulador" : "");
  if (!pedido) return { enviador: null, motivo: "envio do código não configurado" };
  if (pedido !== "simulador") return { enviador: null, motivo: `envio "${pedido}" ainda não existe` };
  if (!ambientePermiteSimulador(env)) return { enviador: null, motivo: "simulador recusado fora de ambiente de teste" };
  return { enviador: enviadorSimulado, motivo: null };
}
