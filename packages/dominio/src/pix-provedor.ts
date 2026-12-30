/**
 * A porta do Pix (E19; decisão 0043). O provedor (banco) ainda não foi escolhido (pergunta 14 do roteiro de
 * testes), então o sistema conversa com ele SÓ por esta interface, com o mínimo que todo Pix Cobrança (QR
 * dinâmico, padrão do Banco Central) oferece:
 *   1. criar uma cobrança com valor e validade, e receber de volta o identificador (txid) e o "copia e cola";
 *   2. consultar uma cobrança (para a conferência de segurança, quando um aviso se perde);
 *   3. conferir a autenticidade de um aviso de pagamento e ler dele os pagamentos.
 * Nenhum nome de campo, endereço ou formato de banco aqui: cada adaptador (parte 2) traduz o do banco dele.
 *
 * Hoje só existe o provedor de SIMULAÇÃO (pix-simulador.ts), para testes e homologação, que nunca liga em
 * produção: sem provedor real configurado, gerar Pix fica indisponível e o caixa usa o Pix manual de hoje.
 */

/** Um pagamento recebido pelo provedor, como o sistema precisa dele (nada do pagador). */
export type PagamentoDoProvedor = {
  /** Identificador único do pagamento no provedor (é por ele que se devolve um Pix). */
  idPagamento: string;
  /** A cobrança paga; nulo se o dinheiro entrou sem cobrança (ex.: chave Pix digitada à mão). */
  txid: string | null;
  valorCentavos: number;
  pagoEm: Date;
};

export type SituacaoNoProvedor =
  | { situacao: "ativa" }
  | { situacao: "expirada" }
  | { situacao: "removida" }
  // Só no cartão (E27 parte 2, decisão 0058): a operadora recusou e nada foi cobrado.
  | { situacao: "recusada" }
  | { situacao: "paga"; pagamento: PagamentoDoProvedor };

/**
 * Uma devolução no provedor (E27 parte 2, decisão 0058), como o sistema precisa dela. `chave` é a NOSSA chave de
 * idempotência (a mesma chave nunca devolve duas vezes no provedor); `idDevolucao` é o identificador do provedor.
 * "em_processamento": pedida e ainda não confirmada; "devolvida": confirmada pelo provedor; "recusada": nada voltou.
 */
export type DevolucaoDoProvedor = {
  chave: string;
  idPagamento: string;
  idDevolucao: string;
  valorCentavos: number;
  situacao: "em_processamento" | "devolvida" | "recusada";
  /** Hora da devolução no provedor (só na "devolvida"). */
  devolvidaEm: Date | null;
};

/** O aviso como chegou: o corpo exatamente como veio (a assinatura é sobre ele) e os cabeçalhos. */
export type AvisoRecebido = {
  corpo: string;
  cabecalhos: Record<string, string>;
  /** A consulta do endereço do aviso (ex.: `data.id` no Mercado Pago Point, que entra na assinatura). Opcional. */
  parametros?: Record<string, string>;
};

/** Um aviso autêntico traz pagamentos e, desde a parte 2 da E27, devoluções (um dos dois pode vir vazio). */
export type AvisoConferido = { autentico: true; pagamentos: PagamentoDoProvedor[]; devolucoes?: DevolucaoDoProvedor[] } | { autentico: false; motivo: string };

/**
 * O que todo provedor de pagamento online oferece (Pix e cartão): consultar a cobrança, conferir o aviso e DEVOLVER um
 * pagamento (E27 parte 2, decisão 0058). Nada de nome de campo, endereço ou formato de banco: cada adaptador traduz o
 * dele. A devolução é sempre do valor inteiro de um pagamento e a `chave` é a idempotência no provedor.
 */
export interface ProvedorDePagamento {
  /** Nome curto do provedor no sistema (vai no endereço do aviso e em cada registro). */
  readonly nome: string;
  /** Verdadeiro só no simulador: a tela avisa que é de mentira. */
  readonly simulacao: boolean;
  /** Nulo: o provedor não conhece essa cobrança. */
  consultarCobranca(txid: string): Promise<SituacaoNoProvedor | null>;
  conferirAviso(aviso: AvisoRecebido): Promise<AvisoConferido>;
  /** Pede a devolução. A mesma chave de novo devolve a MESMA devolução (nunca devolve duas vezes). */
  devolver(e: { idPagamento: string; valorCentavos: number; chave: string }): Promise<DevolucaoDoProvedor>;
  /** A devolução desta chave (nula: o provedor não a conhece). */
  consultarDevolucao(chave: string): Promise<DevolucaoDoProvedor | null>;
}

export interface ProvedorPix extends ProvedorDePagamento {
  criarCobranca(e: { valorCentavos: number; validadeSegundos: number; descricao: string }): Promise<{ txid: string; copiaECola: string; expiraEm: Date }>;
}

/** Ambiente em que o servidor roda, pela configuração (nunca pelo que o aviso ou a tela dizem). */
export type Ambiente = Partial<Record<"NODE_ENV" | "ERP_AMBIENTE" | "ERP_PIX_PROVEDOR" | "ERP_PIX_VALIDADE_MINUTOS" | "ERP_CHAVE_SEGREDOS" | "ERP_PIX_SIMULADOR_SEGREDO", string>>;

/**
 * O simulador só liga onde isso foi DECLARADO: nos testes automáticos (NODE_ENV=test, que o vitest põe) ou com
 * ERP_AMBIENTE=desenvolvimento (o `pnpm dev`) ou ERP_AMBIENTE=homologacao. Qualquer outro servidor (inclusive um sem
 * NODE_ENV nenhum) é tratado como PRODUÇÃO. No ambiente de treino (ERP_AMBIENTE=treino, E24) o simulador liga e nenhum
 * outro provedor é aceito (provedorPixDoAmbiente): o padrão é o lado seguro. ERP_AMBIENTE=producao recusa sempre.
 * A trava verificável de que a produção não declara homologação nem simulador: infra/conferir-sem-simulador.sh.
 */
export function ambientePermiteSimulador(env: Ambiente = process.env as Ambiente): boolean {
  if (env.ERP_AMBIENTE === "producao") return false;
  // Treino (E24, decisão 0050): o simulador é o ÚNICO provedor que liga (provedorPixDoAmbiente recusa os outros).
  if (env.ERP_AMBIENTE === "homologacao" || env.ERP_AMBIENTE === "desenvolvimento" || env.ERP_AMBIENTE === "treino") return true;
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined;
}

/**
 * Os nomes de provedor de Pix que o sistema conhece (os que provedorPixDoAmbiente liga). Um adaptador novo entra aqui também:
 * a conferência do worker trata o Pix de um provedor conhecido e diferente do ligado como "trocado" (encerra o vencido e avisa
 * a gerência). Um nome fora desta lista (erro de digitação, provedor que nunca existiu) nunca é tratado assim (revisão do PR
 * 719, L4).
 */
export const PROVEDORES_PIX_CONHECIDOS: readonly string[] = ["simulador"];

/** Qual provedor a configuração pede. Só nos testes automáticos o simulador é o padrão; nos outros, é declarado. */
export function provedorPedido(env: Ambiente = process.env as Ambiente): string | null {
  const v = env.ERP_PIX_PROVEDOR?.trim();
  if (v) return v;
  // No treino (decisão 0050) o simulador já é o padrão: ninguém precisa lembrar de declarar.
  if (env.ERP_AMBIENTE === "treino") return "simulador";
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined ? "simulador" : null;
}

/** Validade da cobrança em minutos (1 a 60; o padrão é a hipótese de 15 minutos). */
export function validadeDoPixEmMinutos(env: Ambiente = process.env as Ambiente): number {
  const n = Number(env.ERP_PIX_VALIDADE_MINUTOS);
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : 15;
}

const TXID = /^[A-Za-z0-9]{1,35}$/;
const ID_PAGAMENTO = /^[A-Za-z0-9]{1,64}$/;

/** Confere o que o adaptador devolveu (defesa: um adaptador com defeito não grava lixo). */
export function conferirCobrancaCriada(c: { txid: string; copiaECola: string; expiraEm: Date }): void {
  if (!TXID.test(c.txid)) throw new Error("Provedor Pix devolveu um txid inválido.");
  if (typeof c.copiaECola !== "string" || c.copiaECola.length < 10 || c.copiaECola.length > 512 || /\p{Cc}/u.test(c.copiaECola))
    throw new Error("Provedor Pix devolveu um copia e cola inválido.");
  if (!(c.expiraEm instanceof Date) || Number.isNaN(c.expiraEm.getTime())) throw new Error("Provedor Pix devolveu uma validade inválida.");
}

/**
 * O código do erro de uma chamada ao provedor, para o log (revisão da parte 2): nunca a mensagem crua, que poderia trazer
 * token, dado do cartão ou do pagador. "tempo_esgotado": o provedor não respondeu a tempo; "erro_do_provedor": o resto.
 */
export function codigoDoErro(e: unknown): "tempo_esgotado" | "erro_do_provedor" {
  return (e as Error)?.message === "o provedor Pix não respondeu a tempo" ? "tempo_esgotado" : "erro_do_provedor";
}

const ID_DEVOLUCAO = /^[A-Za-z0-9]{1,64}$/;
/** Confere a devolução que o adaptador devolveu (defesa: um adaptador com defeito não grava lixo). */
export function devolucaoValida(d: DevolucaoDoProvedor): boolean {
  return (
    typeof d.chave === "string" &&
    /^[A-Za-z0-9]{1,35}$/.test(d.chave) &&
    ID_PAGAMENTO.test(d.idPagamento) &&
    ID_DEVOLUCAO.test(d.idDevolucao) &&
    Number.isInteger(d.valorCentavos) &&
    d.valorCentavos >= 1 &&
    d.valorCentavos <= 100_000_000 &&
    (d.situacao === "em_processamento" || d.situacao === "devolvida" || d.situacao === "recusada") &&
    (d.devolvidaEm === null || (d.devolvidaEm instanceof Date && !Number.isNaN(d.devolvidaEm.getTime())))
  );
}

export function pagamentoValido(p: PagamentoDoProvedor): boolean {
  return (
    ID_PAGAMENTO.test(p.idPagamento) &&
    (p.txid === null || TXID.test(p.txid)) &&
    Number.isInteger(p.valorCentavos) &&
    p.valorCentavos >= 1 &&
    p.valorCentavos <= 100_000_000 &&
    p.pagoEm instanceof Date &&
    !Number.isNaN(p.pagoEm.getTime())
  );
}

/** Tempo máximo esperando o provedor em qualquer chamada (criar e consultar): um banco mudo não prende nada. */
export const ESPERA_DO_PROVEDOR_MS = 10_000;

/** O provedor tem até `ms` para responder; depois, erro (a chamada fica para trás, sem prender quem esperava). */
export async function comLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, nao) => (relogio = setTimeout(() => nao(new Error("o provedor Pix não respondeu a tempo")), ms)))]);
  } finally {
    clearTimeout(relogio);
  }
}
