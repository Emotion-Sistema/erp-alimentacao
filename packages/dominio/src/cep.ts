/**
 * Busca do endereço pelo CEP (Clube E-MOTION, decisão 0072, H10; RC-21 §5a e §6): a pessoa digita o CEP e o servidor
 * pergunta a um serviço público de CEP; só o CEP sai do servidor (nunca o nome, o CPF ou a conta). Se o serviço não
 * responder, a pessoa digita o endereço e o servidor confere só o formato.
 *
 * Porta + dois buscadores:
 * - **BrasilAPI** (`https://brasilapi.com.br/api/cep/v1/<cep>`, gratuita): conferida nesta sessão em 19/12/2026 (200 com
 *   `cep`, `state`, `city`, `neighborhood`, `street`; 404 quando não acha). Liga com ERP_CEP_PROVEDOR=brasilapi. Nada além
 *   disso foi presumido: a resposta é conferida campo a campo e qualquer coisa fora do formato vira "indisponível".
 * - **simulador** (testes, desenvolvimento, homologação e treino; nunca com ERP_AMBIENTE=producao): não sai da máquina.
 */
import { ambientePermiteSimulador, type Ambiente } from "./pix-provedor";
import { UFS, type Uf } from "./clube-membro-comum";

export type EnderecoDoCep = { cep: string; rua: string; bairro: string; cidade: string; uf: Uf };

export interface BuscadorDeCep {
  readonly nome: string;
  readonly simulacao: boolean;
  /** O endereço do CEP (8 números), ou nulo se o serviço diz que não existe. Erro: o serviço não respondeu direito. */
  buscar(cep: string): Promise<EnderecoDoCep | null>;
}

/** O serviço de CEP não respondeu (ou respondeu fora do formato): a pessoa digita o endereço. */
export class CepIndisponivel extends Error {
  constructor(motivo: string) {
    super(`Busca do CEP indisponível: ${motivo}`);
  }
}

/** Espera máxima pelo serviço (H10): depois disso, a pessoa digita. */
export const ESPERA_DO_CEP_MS = 3000;

const textoDoServico = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.length <= max && !/\p{Cc}/u.test(v) ? v.trim().replace(/\s+/g, " ") : null;

/** Confere a resposta da BrasilAPI campo a campo (o que vier fora do formato não entra na tela). */
export function lerRespostaDaBrasilApi(cep: string, corpo: unknown): EnderecoDoCep {
  if (!corpo || typeof corpo !== "object") throw new CepIndisponivel("resposta fora do formato");
  const c = corpo as Record<string, unknown>;
  const devolvido = typeof c.cep === "string" ? c.cep.replace(/\D/g, "") : "";
  const uf = typeof c.state === "string" ? c.state.toUpperCase() : "";
  const cidade = textoDoServico(c.city, 80);
  // Rua e bairro podem vir vazios (cidade de CEP único): a pessoa completa.
  const rua = c.street === undefined || c.street === null ? "" : textoDoServico(c.street, 120);
  const bairro = c.neighborhood === undefined || c.neighborhood === null ? "" : textoDoServico(c.neighborhood, 80);
  if (devolvido !== cep || !(UFS as readonly string[]).includes(uf) || !cidade || rua === null || bairro === null)
    throw new CepIndisponivel("resposta fora do formato");
  return { cep, rua, bairro, cidade, uf: uf as Uf };
}

type Buscar = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** BrasilAPI (H10). `buscarNaRede` só muda nos testes (respostas falsas, sem rede). */
export function buscadorBrasilApi(buscarNaRede: Buscar = (u, i) => fetch(u, i), esperaMs = ESPERA_DO_CEP_MS): BuscadorDeCep {
  return {
    nome: "brasilapi",
    simulacao: false,
    async buscar(cep) {
      if (!/^\d{8}$/.test(cep)) throw new Error("CEP fora do formato.");
      let r: Awaited<ReturnType<Buscar>>;
      try {
        r = await buscarNaRede(`https://brasilapi.com.br/api/cep/v1/${cep}`, { signal: AbortSignal.timeout(esperaMs), headers: { accept: "application/json" } });
      } catch {
        throw new CepIndisponivel("sem resposta");
      }
      if (r.status === 404) return null;
      if (r.status !== 200) throw new CepIndisponivel(`resposta ${r.status}`);
      let corpo: unknown;
      try {
        corpo = await r.json();
      } catch {
        throw new CepIndisponivel("resposta fora do formato");
      }
      return lerRespostaDaBrasilApi(cep, corpo);
    },
  };
}

/**
 * Simulador (nenhum dado sai da máquina): CEP começando por 0 "não existe"; os outros devolvem um endereço fictício fixo
 * (o bairro leva os 3 últimos números, para a tela mostrar que mudou).
 */
export const buscadorSimulado: BuscadorDeCep = {
  nome: "simulador",
  simulacao: true,
  async buscar(cep) {
    if (!/^\d{8}$/.test(cep)) throw new Error("CEP fora do formato.");
    if (cep.startsWith("0")) return null;
    return { cep, rua: "Rua do Teste", bairro: `Bairro ${cep.slice(5)}`, cidade: "Juiz de Fora", uf: "MG" };
  },
};

type AmbienteDoCep = Ambiente & Partial<Record<"ERP_CEP_PROVEDOR", string>>;

/**
 * O buscador deste servidor (ERP_CEP_PROVEDOR). Nos testes automáticos e no treino, o simulador é o padrão. Sem nada
 * configurado: nenhum buscador (a pessoa digita o endereço).
 */
export function buscadorDoAmbiente(env: AmbienteDoCep = process.env as AmbienteDoCep): { buscador: BuscadorDeCep | null; motivo: string | null } {
  const pedido = env.ERP_CEP_PROVEDOR?.trim() || (env.ERP_AMBIENTE === "treino" || (env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined) ? "simulador" : "");
  if (!pedido) return { buscador: null, motivo: "busca do CEP não configurada" };
  if (pedido === "brasilapi") return { buscador: buscadorBrasilApi(), motivo: null };
  if (pedido !== "simulador") return { buscador: null, motivo: `buscador de CEP "${pedido}" não existe` };
  if (!ambientePermiteSimulador(env)) return { buscador: null, motivo: "simulador recusado fora de ambiente de teste" };
  return { buscador: buscadorSimulado, motivo: null };
}
