/**
 * O adaptador do CARTÃO PRESENCIAL pela Mercado Pago Point (decisão 0066, H250 a H262; decisão do responsável de 26/12/2026:
 * a maquininha do totem é a Mercado Pago Point). Fala com a API de Orders (`type: point`), SÓ pelo que está na
 * documentação oficial, levantada em `docs/integracoes/mercado-pago-point-perguntas.md` (PR 628) e nas páginas que ela cita
 * (mercadopago.com.br/developers). O que a documentação não confirma está marcado "HIPÓTESE Hnnn" e segue o lado seguro.
 * As respostas por escrito do Mercado Pago ainda não chegaram: com elas, cada hipótese é confirmada ou corrigida.
 *
 * O que ele faz, pela porta `ProvedorCartaoPresencial`:
 * - INICIAR: `POST /v1/orders` com o terminal (`config.point.terminal_id`), o valor em texto ("34.50", sem vírgula
 *   flutuante), a NOSSA referência no `external_reference` e o `X-Idempotency-Key` obrigatório, calculado só da referência
 *   (a mesma cobrança sempre gera a mesma chave; H255). O pedido é gravado ANTES (migração 0165): a mesma referência manda
 *   sempre o mesmo corpo, e outro valor ou terminal é recusado aqui, sem chamar a Mercado Pago. O número da ordem dela
 *   (order_id) fica gravado: a consulta é só por ele (H254).
 * - CONSULTAR: `GET /v1/orders/{id}`, com o mapa das situações dela para as nossas. `action_required` / `check_on_terminal`
 *   NUNCA libera: vira "conferir" (H250).
 * - CANCELAR: `POST /v1/orders/{id}/cancel`. Ordem já no aparelho (`at_terminal`): com o cabeçalho
 *   `x-allow-cancelable-status: at_terminal`, e o 202 NÃO é "cancelado": só o aviso ou a consulta dizem (H253).
 * - CONFERIR O AVISO: `x-signature` (HMAC SHA-256 de `id:[data.id];request-id:[x-request-id];ts:[ts];`, com o `data.id`
 *   da URL em minúsculas, comparado em tempo constante) e a hora (H252). A assinatura NÃO cobre o corpo: depois de
 *   conferir, o adaptador CONSULTA a ordem e decide só pelo que a consulta devolver; o corpo nem é lido (H251).
 * - DEVOLVER: `POST /v1/orders/{id}/refund`, sem valor (é sempre o valor inteiro), com a chave de idempotência da nossa
 *   devolução. Só o valor inteiro do pagamento (H84).
 * - PRAZO: `expiration_time` igual ao prazo da nossa cobrança (PT30S a PT3H, VALIDADE_PRESENCIAL_SEGUNDOS da porta).
 * A credencial e o segredo do aviso vêm só do ambiente (o cofre): ERP_MP_POINT_TOKEN e ERP_MP_POINT_SEGREDO_AVISO. Nunca
 * em arquivo, log ou teste. Nenhum log daqui leva corpo de resposta, cabeçalho ou token: só o código do erro.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import {
  conferirInicioPresencial,
  TerminalOcupado,
  VALIDADE_PRESENCIAL_SEGUNDOS,
  type AvisoPresencialConferido,
  type InicioPresencial,
  type MudancaPresencial,
  type ProvedorCartaoPresencial,
  type SituacaoPresencial,
} from "./cartao-presencial-provedor";
import type { AvisoRecebido, DevolucaoDoProvedor } from "./pix-provedor";
import { maquininhaNormalizada } from "./totem-maquininha-comum";

export const NOME_DO_MERCADO_PAGO_POINT = "mercado_pago_point";
/** O endereço da API (documentação: "POST https://api.mercadopago.com/v1/orders"). Só os testes trocam, pelo construtor. */
export const API_DO_MERCADO_PAGO = "https://api.mercadopago.com";

/** HIPÓTESE H252: a tolerância de hora do aviso (a documentação deixa a escolha conosco); a mesma do Pix simulado. */
export const TOLERANCIA_DO_AVISO_MP_SEGUNDOS = 300;
/** Cada chamada à Mercado Pago espera no máximo isto. No aviso, a consulta cabe com folga nos 22 s dela. */
export const ESPERA_DO_MERCADO_PAGO_MS = 8_000;
/** 423 `resource_locked` ("Idempotency Key Locked. Please retry after some time."): quantas vezes tentar e o intervalo. */
const TENTATIVAS_NO_423 = 4;
const INTERVALO_NO_423_MS = 250;
/** Resposta da Mercado Pago maior que isto é recusada (a maior da documentação tem poucos KB). */
const RESPOSTA_MAXIMA_BYTES = 256 * 1024;

/** O número da ordem: "Ele deve começar com o prefixo `ORD` e ser seguido por 26 caracteres" (referência "reembolsar order"). */
const ORDEM = /^ORD[A-Za-z0-9]{26}$/;
const ID_DA_MP = /^[A-Za-z0-9]{1,64}$/;

/**
 * O número da ordem num formato só (H261): em MAIÚSCULAS, como nos exemplos da documentação ("ORD01JQ4S4KY8HWQ6NA5PXB65B3D3").
 * É assim que se grava, que se procura, que se compara e que vira o número do pagamento. A assinatura do aviso usa a forma em
 * minúsculas (manifestoDoAvisoMp), como manda a documentação. Nulo: não tem o formato do número da ordem.
 */
/**
 * O mesmo terminal? (H261 com a H291 da T5-2b): os dois lados passam pela MESMA normalização com que a gestão guarda o número
 * da maquininha (`maquininhaNormalizada`: sem espaços nas pontas e em maiúsculas). Assim, o terminal que a Mercado Pago devolver
 * com outra caixa não vira "ordem_de_outro_terminal".
 */
export const mesmoTerminalMp = (daMp: unknown, nosso: string) => typeof daMp === "string" && maquininhaNormalizada(daMp) === maquininhaNormalizada(nosso);

export function numeroDaOrdemMp(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const n = x.toUpperCase();
  return ORDEM.test(n) ? n : null;
}
/** HIPÓTESE H257: o valor em texto, "com duas casas decimais ou nenhuma" (aceitamos uma casa, sem ambiguidade). */
const VALOR = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** Um erro da Mercado Pago (ou da conversa com ela), só com o código: nunca a mensagem nem o corpo crus. */
export class ErroDoMercadoPago extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
  ) {
    super(`Mercado Pago: ${status || "sem resposta"} ${codigo}`);
    this.name = "ErroDoMercadoPago";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Valores e prazos: centavos ↔ texto, segundos → duração ISO 8601.
// ---------------------------------------------------------------------------------------------------------------------

/** 3450 → "34.50", sem passar por número com vírgula flutuante (regra do projeto). */
export function valorParaMercadoPago(centavos: number): string {
  if (!Number.isInteger(centavos) || centavos < 1) throw new Error("valor inválido");
  return `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, "0")}`;
}

/** "34.50" → 3450; "120" → 12000; qualquer outra coisa → nulo. */
export function valorDoMercadoPago(texto: unknown): number | null {
  if (typeof texto !== "string") return null;
  const m = VALOR.exec(texto);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** 30 → "PT30S"; 150 → "PT2M30S"; 3600 → "PT1H" (HIPÓTESE H257: a forma com horas, minutos e segundos, como nos exemplos). */
export function prazoParaMercadoPago(segundos: number): string {
  const h = Math.floor(segundos / 3600);
  const m = Math.floor((segundos % 3600) / 60);
  const s = segundos % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s ? `${s}S` : ""}`;
}

/**
 * A chave de idempotência de cada pedido à Mercado Pago, calculada da NOSSA cobrança (H255): a mesma referência (ou a
 * mesma chave de devolução) gera sempre a mesma chave; cada tipo de pedido tem a sua (a mesma chave num pedido diferente
 * daria 409 `idempotency_key_already_used`). Até 128 caracteres (400 `invalid_idempotency_key_length`).
 */
export function chaveDeIdempotenciaMp(acao: "criar" | "cancelar" | "cancelar_no_terminal" | "devolver", referencia: string): string {
  return `erp-cp-${acao}-${referencia}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// O que fica guardado (migração 0165).
// ---------------------------------------------------------------------------------------------------------------------

type CobrancaGuardada = {
  referencia: string;
  terminal: string;
  valor: number;
  validade: number;
  descricao: string;
  criada_em: Date;
  vencida_ha_mais_de_uma_hora: boolean;
  passou_da_idempotencia: boolean;
  order_id: string | null;
  /** Toda criação mandada foi recusada com certeza (a Mercado Pago não tem ordem desta referência). */
  so_recusas: boolean;
  /** Nós pedimos a devolução desta ordem (H260): sem isso, uma ordem `refunded` é "conferir". */
  devolucao_pedida: boolean;
};

// Tudo pelas funções estreitas da 0165 (o totem só as executa; nunca lê as tabelas).
async function cobrancaPorReferencia(db: Banco, referencia: string): Promise<CobrancaGuardada | null> {
  return (await sql<CobrancaGuardada>`SELECT * FROM cartao_presencial_mp_linha(${referencia})`.execute(db)).rows[0] ?? null;
}
/** Só a gestão e o worker (o aviso e a devolução): o totem não procura pelo número da ordem. */
async function cobrancaPorOrdem(db: Banco, orderId: string): Promise<CobrancaGuardada | null> {
  return (
    (await sql<CobrancaGuardada>`SELECT l.* FROM cartao_presencial_mp_ordem o, cartao_presencial_mp_linha(o.referencia) l WHERE o.order_id = ${numeroDaOrdemMp(orderId) ?? ""}`.execute(db)).rows[0] ??
    null
  );
}
/** Grava o número da ordem (a primeira gravação vale) e devolve o que ficou gravado. */
async function gravarOrdem(db: Banco, referencia: string, orderId: string): Promise<string | null> {
  const n = numeroDaOrdemMp(orderId);
  if (!n) return null;
  return (await sql<{ o: string | null }>`SELECT cartao_presencial_mp_gravar_ordem(${referencia}, ${n}) AS o`.execute(db)).rows[0]?.o ?? null;
}
/** Um envio da criação (código nulo) ou a recusa certa dela. */
async function registrarEnvio(db: Banco, referencia: string, codigo: string | null): Promise<void> {
  await sql`SELECT cartao_presencial_mp_enviar(${referencia}, ${codigo})`.execute(db);
}

type DevolucaoGuardada = { chave: string; order_id: string; valor: number; id_devolucao: string };
const LER_DEVOLUCAO = sql`SELECT chave, order_id, valor_centavos AS valor, id_devolucao FROM cartao_presencial_mp_devolucao`;

// ---------------------------------------------------------------------------------------------------------------------
// A ordem como a Mercado Pago responde (só os campos que usamos; o resto é ignorado).
// ---------------------------------------------------------------------------------------------------------------------

type Pagamento = { id?: unknown; amount?: unknown; status?: unknown; status_detail?: unknown };
type Devolucao = { id?: unknown; transaction_id?: unknown; amount?: unknown; status?: unknown };
type Ordem = {
  id?: unknown;
  type?: unknown;
  external_reference?: unknown;
  status?: unknown;
  status_detail?: unknown;
  created_date?: unknown;
  last_updated_date?: unknown;
  config?: { point?: { terminal_id?: unknown } };
  transactions?: { payments?: Pagamento[]; refunds?: Devolucao[] };
};

const data = (t: unknown): Date | null => {
  if (typeof t !== "string" || t.length > 40) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Confere que a ordem que voltou é a NOSSA: o número, o tipo, a referência e o terminal. Qualquer diferença é erro (nada
 * muda, quem chamou tenta de novo ou avisa a gerência): uma ordem que não é a pedida nunca vira situação.
 */
function conferirIdentidade(o: Ordem, c: CobrancaGuardada, orderId: string | null): asserts o is Ordem & { id: string } {
  const n = numeroDaOrdemMp(o?.id);
  if (!n) throw new ErroDoMercadoPago(200, "ordem_sem_numero");
  if (orderId !== null && n !== numeroDaOrdemMp(orderId)) throw new ErroDoMercadoPago(200, "ordem_de_outro_numero");
  if (o.type !== "point") throw new ErroDoMercadoPago(200, "ordem_de_outro_tipo");
  if (o.external_reference !== c.referencia) throw new ErroDoMercadoPago(200, "ordem_de_outra_referencia");
  // O terminal vem nas respostas de criar, obter e cancelar (exemplos da documentação). Se vier, tem de ser o nosso.
  const terminal = o.config?.point?.terminal_id;
  if (terminal !== undefined && !mesmoTerminalMp(terminal, c.terminal)) throw new ErroDoMercadoPago(200, "ordem_de_outro_terminal");
}

/**
 * O mapa das situações da ordem (página "Situações de uma order e de uma transação") para as nossas:
 * - created → aguardando (noTerminal: false); at_terminal → aguardando (noTerminal: true). O prazo: a hora de criação
 *   dela + o nosso prazo, que é o expiration_time mandado;
 * - processed → aprovado, SÓ com o pagamento `processed` e o valor igual ao pedido; senão, "conferir" (H250);
 * - refunded → aprovado (o pagamento existiu; a devolução é acompanhada pela devolução, como no simulador), SÓ se nós pedimos
 *   a devolução (H260); senão, "conferir";
 * - failed → recusado; canceled → cancelado; expired → expirado;
 * - action_required (inclusive check_on_terminal) → conferir: "Check the terminal to verify the final status [...] this
 *   status will not change". O resultado só aparece no aparelho, e o aparelho não é fonte (H85): NUNCA libera;
 * - qualquer outra → conferir (HIPÓTESE H250: situação que a documentação não lista não libera nada).
 * HIPÓTESE H256: o número do pagamento para o sistema é o número da ORDEM (a devolução é pela ordem) e a hora do pagamento é
 * a hora de criação da ordem (a documentação não traz a hora do pagamento; o dia da conferência com o extrato é o mesmo).
 */
export function situacaoDaOrdemMp(o: Ordem, c: Pick<CobrancaGuardada, "referencia" | "valor" | "validade" | "criada_em" | "devolucao_pedida">): SituacaoPresencial {
  const criada = data(o.created_date) ?? c.criada_em;
  const pagamentos = Array.isArray(o.transactions?.payments) ? o.transactions.payments : [];
  switch (o.status) {
    case "created":
    case "at_terminal":
      return { situacao: "aguardando", expiraEm: new Date(criada.getTime() + c.validade * 1000), noTerminal: o.status === "at_terminal" };
    case "processed":
    case "refunded": {
      // "Quando o type é point, só é possível incluir 1 transação por order."
      const p = pagamentos.length === 1 ? pagamentos[0]! : null;
      const pago = p && (o.status === "processed" ? p.status === "processed" : p.status === "processed" || p.status === "refunded");
      const numero = numeroDaOrdemMp(o.id);
      if (!p || !pago || valorDoMercadoPago(p.amount) !== c.valor || !numero) return { situacao: "conferir", motivo: "resposta_inesperada" };
      // H260: devolvida sem um pedido de devolução NOSSO (estorno pelo painel, pela maquininha ou antes de o sistema ver o
      // "processed"): nunca libera para a cozinha; a gerência confere. Com o nosso pedido, é o mesmo pagamento de antes.
      if (o.status === "refunded" && !c.devolucao_pedida) return { situacao: "conferir", motivo: "resposta_inesperada" };
      return { situacao: "aprovado", pagamento: { idPagamento: numero, txid: c.referencia, valorCentavos: c.valor, pagoEm: criada } };
    }
    case "failed":
      return { situacao: "recusado" };
    case "canceled":
      return { situacao: "cancelado" };
    case "expired":
      return { situacao: "expirado" };
    case "action_required":
      return { situacao: "conferir", motivo: "acao_no_terminal" };
    default:
      return { situacao: "conferir", motivo: "resposta_inesperada" };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// A assinatura do aviso (página "Configurar notificações de orders", aba "Sem SDKs").
// ---------------------------------------------------------------------------------------------------------------------

/** O texto assinado: `id:[data.id];request-id:[x-request-id];ts:[ts];`, com o data.id em minúsculas. */
export const manifestoDoAvisoMp = (dataId: string, requestId: string, ts: string) => `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;

/** Assina como a Mercado Pago (para o servidor falso dos testes e para conferir). */
export const assinaturaDoAvisoMp = (segredo: string, dataId: string, requestId: string, ts: string) =>
  createHmac("sha256", segredo).update(manifestoDoAvisoMp(dataId, requestId, ts)).digest("hex");

const cabecalho = (c: Record<string, string>, nome: string): string | undefined => {
  for (const [k, v] of Object.entries(c ?? {})) if (k.toLowerCase() === nome) return v;
  return undefined;
};

/**
 * Confere a assinatura e a hora do aviso. Devolve o número da ordem (da URL) ou o motivo da recusa. Só olha a URL e os
 * cabeçalhos: o corpo não entra na assinatura, então não prova nada (H251).
 * - `data.id` da URL obrigatório e no formato do número da ordem; o `x-request-id` também (HIPÓTESE H257: a documentação
 *   diz para tirá-lo do texto assinado quando não vier; recusar é o lado seguro, e a consulta do worker cobre o aviso
 *   perdido);
 * - `x-signature` = `ts=...,v1=...`; v1 com 64 letras hexadecimais, comparado em tempo constante;
 * - HIPÓTESE H252: o `ts` vem em milissegundos (13 dígitos, como diz a página da Point) ou em segundos (10 dígitos, como o
 *   exemplo da página geral de webhooks): os dois valem, com a MESMA janela de 5 minutos. Outro tamanho é recusado.
 */
export function conferirAssinaturaDoAvisoMp(
  segredo: string,
  aviso: AvisoRecebido,
  agoraMs = Date.now(),
): { ok: true; orderId: string } | { ok: false; motivo: "sem_numero_da_ordem" | "sem_assinatura" | "assinatura_invalida" | "aviso_fora_da_hora" } {
  const dataId = aviso?.parametros?.["data.id"];
  const numero = numeroDaOrdemMp(dataId);
  if (typeof dataId !== "string" || !numero) return { ok: false, motivo: "sem_numero_da_ordem" };
  const assinatura = cabecalho(aviso.cabecalhos, "x-signature");
  const requestId = cabecalho(aviso.cabecalhos, "x-request-id");
  if (!assinatura || !requestId) return { ok: false, motivo: "sem_assinatura" };
  if (requestId.length > 128 || !/^[\x21-\x7e]+$/.test(requestId) || requestId.includes(";")) return { ok: false, motivo: "assinatura_invalida" };
  let ts: string | undefined;
  let v1: string | undefined;
  for (const parte of assinatura.split(",")) {
    const i = parte.indexOf("=");
    if (i === -1) continue;
    const k = parte.slice(0, i).trim();
    const v = parte.slice(i + 1).trim();
    if (k === "ts") ts = v;
    if (k === "v1") v1 = v;
  }
  if (!ts || !v1 || !/^\d{10}$|^\d{13}$/.test(ts) || !/^[0-9a-f]{64}$/i.test(v1)) return { ok: false, motivo: "assinatura_invalida" };
  const esperado = Buffer.from(assinaturaDoAvisoMp(segredo, dataId, requestId, ts), "hex");
  const recebido = Buffer.from(v1, "hex");
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return { ok: false, motivo: "assinatura_invalida" };
  const momentoMs = ts.length === 13 ? Number(ts) : Number(ts) * 1000;
  if (Math.abs(agoraMs - momentoMs) > TOLERANCIA_DO_AVISO_MP_SEGUNDOS * 1000) return { ok: false, motivo: "aviso_fora_da_hora" };
  return { ok: true, orderId: numero };
}

// ---------------------------------------------------------------------------------------------------------------------
// O adaptador.
// ---------------------------------------------------------------------------------------------------------------------

/** Para os testes: o fetch e o relógio. Em produção, o fetch do Node e o relógio do sistema. */
export type OpcoesDoMercadoPago = {
  token: string;
  /** Só quem recebe o aviso (a gestão) precisa; sem ele, todo aviso é recusado (o totem e o worker só criam e consultam). */
  segredoDoAviso?: string;
  /** Só os testes trocam (o servidor falso local). Fora de https, só 127.0.0.1 ou localhost. */
  base?: string;
  buscar?: typeof fetch;
  esperaMs?: number;
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ProvedorCartaoPresencialMercadoPago implements ProvedorCartaoPresencial {
  readonly nome = NOME_DO_MERCADO_PAGO_POINT;
  readonly simulacao = false;
  private readonly base: string;
  private readonly buscar: typeof fetch;
  private readonly espera: number;
  // Fora do objeto público: nem um console.log(provedor) mostra o token ou o segredo.
  readonly #token: string;
  readonly #segredo: string | null;

  constructor(
    private readonly db: Banco,
    opcoes: OpcoesDoMercadoPago,
  ) {
    if (typeof opcoes.token !== "string" || opcoes.token.trim().length < 20 || /\s/.test(opcoes.token.trim()))
      throw new Error("Mercado Pago Point: falta a credencial (ERP_MP_POINT_TOKEN) ou ela não tem o formato de um token.");
    if (opcoes.segredoDoAviso !== undefined && (typeof opcoes.segredoDoAviso !== "string" || opcoes.segredoDoAviso.trim().length < 16))
      throw new Error("Mercado Pago Point: o segredo do aviso (ERP_MP_POINT_SEGREDO_AVISO) não tem o formato esperado.");
    const base = new URL(opcoes.base ?? API_DO_MERCADO_PAGO);
    if (base.protocol !== "https:" && !(base.protocol === "http:" && (base.hostname === "127.0.0.1" || base.hostname === "localhost")))
      throw new Error("Mercado Pago Point: o endereço da API precisa ser https.");
    this.base = base.origin;
    this.buscar = opcoes.buscar ?? fetch;
    this.espera = opcoes.esperaMs ?? ESPERA_DO_MERCADO_PAGO_MS;
    this.#token = opcoes.token.trim();
    this.#segredo = opcoes.segredoDoAviso?.trim() ?? null;
  }

  /** Uma chamada à API. Devolve o status e o corpo JSON (ou nulo). Nunca registra corpo, cabeçalho nem token. */
  private async chamar(metodo: "GET" | "POST", caminho: string, extra: { chave?: string; corpo?: unknown; cabecalhos?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.#token}`, Accept: "application/json", ...extra.cabecalhos };
    if (extra.chave) headers["X-Idempotency-Key"] = extra.chave;
    if (extra.corpo !== undefined) headers["Content-Type"] = "application/json";
    let r: Response;
    try {
      r = await this.buscar(`${this.base}${caminho}`, {
        method: metodo,
        headers,
        body: extra.corpo === undefined ? undefined : JSON.stringify(extra.corpo),
        redirect: "manual",
        signal: AbortSignal.timeout(this.espera),
      });
    } catch (e) {
      throw new ErroDoMercadoPago(0, (e as Error)?.name === "TimeoutError" ? "tempo_esgotado" : "sem_conexao");
    }
    if (Number(r.headers.get("content-length") ?? 0) > RESPOSTA_MAXIMA_BYTES) throw new ErroDoMercadoPago(r.status, "resposta_grande_demais");
    const texto = await r.text().catch(() => "");
    if (Buffer.byteLength(texto) > RESPOSTA_MAXIMA_BYTES) throw new ErroDoMercadoPago(r.status, "resposta_grande_demais");
    let corpo: unknown;
    try {
      corpo = texto ? JSON.parse(texto) : null;
    } catch {
      corpo = null;
    }
    return { status: r.status, corpo };
  }

  /**
   * O código do erro, nos dois formatos da documentação: `{"errors":[{"code":...}]}` (exemplos "Orders errors") e
   * `{"errorKey": ...}` (tabelas por status). HIPÓTESE H257: um dos dois sempre vem; sem nenhum, "sem_codigo".
   */
  private static codigo(corpo: unknown): string {
    const c = corpo as { errors?: { code?: unknown }[]; errorKey?: unknown; code?: unknown } | null;
    const v = c?.errors?.[0]?.code ?? c?.errorKey ?? c?.code;
    return typeof v === "string" && /^[A-Za-z0-9_]{1,64}$/.test(v) ? v : "sem_codigo";
  }

  /**
   * A criação que a Mercado Pago recusou com CERTEZA, sem criar ordem: 400 (pedido inválido), 401/403 (credencial ou
   * terminal de outra conta), 404 (perfil ou POS), 410, 422 e o 409 do terminal ocupado. Fora daqui (409
   * `idempotency_key_already_used`, 423, 429, 5xx, sem resposta) a ordem PODE existir: ninguém diz que não.
   */
  private static recusaCerta(status: number, codigo: string): boolean {
    if (status === 409) return codigo === "already_queued_order_for_terminal";
    return status === 400 || status === 401 || status === 403 || status === 404 || status === 410 || status === 422;
  }

  /** A chamada com a chave de idempotência; o 423 (chave travada por outra chamada igual em andamento) espera e repete. */
  private async chamarComChave(caminho: string, chave: string, corpo: unknown, cabecalhos?: Record<string, string>) {
    for (let i = 0; ; i++) {
      const r = await this.chamar("POST", caminho, { chave, corpo, cabecalhos });
      if (r.status !== 423 || i + 1 >= TENTATIVAS_NO_423) return r;
      await esperar(INTERVALO_NO_423_MS * (i + 1));
    }
  }

  private async obterOrdem(orderId: string): Promise<Ordem> {
    const numero = numeroDaOrdemMp(orderId);
    if (!numero) throw new ErroDoMercadoPago(0, "numero_da_ordem_invalido");
    const r = await this.chamar("GET", `/v1/orders/${encodeURIComponent(numero)}`);
    if (r.status !== 200) throw new ErroDoMercadoPago(r.status, ProvedorCartaoPresencialMercadoPago.codigo(r.corpo));
    return r.corpo as Ordem;
  }

  /** A situação atual da cobrança guardada, pela consulta à Mercado Pago. */
  private async situacao(c: CobrancaGuardada & { order_id: string }): Promise<SituacaoPresencial> {
    const o = await this.obterOrdem(c.order_id);
    conferirIdentidade(o, c, c.order_id);
    return situacaoDaOrdemMp(o, c);
  }

  async iniciarCobranca(e: InicioPresencial): Promise<SituacaoPresencial> {
    conferirInicioPresencial(e);
    if (e.validadeSegundos < VALIDADE_PRESENCIAL_SEGUNDOS.minimo || e.validadeSegundos > VALIDADE_PRESENCIAL_SEGUNDOS.maximo) throw new Error("Cartão presencial: validade inválida.");
    // 1. O pedido gravado antes de falar com a Mercado Pago (a primeira gravação vale; o corpo mandado é sempre o dela).
    const c = (
      await sql<CobrancaGuardada>`SELECT * FROM cartao_presencial_mp_pedir(${e.referencia}, ${e.terminal}, ${e.valorCentavos}, ${e.validadeSegundos}, ${e.descricao})`.execute(this.db)
    ).rows[0]!;
    if (c.terminal !== e.terminal || c.valor !== e.valorCentavos) throw new Error("Cartão presencial: esta referência já foi usada com outro valor ou outro terminal.");
    // Depois das 24 horas da idempotência dela, a mesma referência é recusada (H244): nunca arrisca uma ordem nova.
    if (c.passou_da_idempotencia) throw new Error("Cartão presencial: esta referência é de mais de 24 horas atrás; use uma referência nova.");
    // 2. Já tem o número da ordem: a mesma cobrança, na situação em que estiver (nunca cobra duas vezes).
    if (c.order_id) return this.situacao({ ...c, order_id: c.order_id });
    // 3. Sem o número (primeira vez, ou a resposta se perdeu): manda de novo com a MESMA chave, que devolve a mesma ordem.
    //    Bem depois do prazo, não manda (a chave dura 24 h e uma ordem nova iria ao terminal): quem chamou confere.
    if (c.vencida_ha_mais_de_uma_hora) throw new ErroDoMercadoPago(0, "ordem_sem_numero");
    await registrarEnvio(this.db, c.referencia, null);
    const r = await this.chamarComChave("/v1/orders", chaveDeIdempotenciaMp("criar", c.referencia), {
      type: "point",
      external_reference: c.referencia,
      expiration_time: prazoParaMercadoPago(c.validade),
      transactions: { payments: [{ amount: valorParaMercadoPago(c.valor) }] },
      config: { point: { terminal_id: c.terminal } },
      description: c.descricao,
    });
    // 409 already_queued_order_for_terminal: o terminal tem outra ordem esperando ("É necessário finalizar ou cancelar para
    // enviar novas orders"; H243). Nada foi cobrado.
    if (r.status !== 201 && r.status !== 200) {
      const codigo = ProvedorCartaoPresencialMercadoPago.codigo(r.corpo);
      // A recusa CERTA (a ordem não foi criada) fica registrada: sem ordem, a consulta diz "não conhece" (nula).
      if (ProvedorCartaoPresencialMercadoPago.recusaCerta(r.status, codigo))
        await registrarEnvio(this.db, c.referencia, codigo);
      if (r.status === 409 && codigo === "already_queued_order_for_terminal") throw new TerminalOcupado();
      throw new ErroDoMercadoPago(r.status, codigo);
    }
    const o = r.corpo as Ordem;
    conferirIdentidade(o, c, null);
    const pagamento = o.transactions?.payments?.[0];
    if (valorDoMercadoPago(pagamento?.amount) !== c.valor) throw new ErroDoMercadoPago(r.status, "ordem_de_outro_valor");
    const gravado = await gravarOrdem(this.db, c.referencia, o.id);
    // Comparado na forma normalizada (H261): a ordem que volta em minúsculas é a mesma que ficou gravada em maiúsculas.
    if (gravado === null || gravado !== numeroDaOrdemMp(o.id)) throw new ErroDoMercadoPago(r.status, "ordem_de_outro_numero");
    return situacaoDaOrdemMp(o, c);
  }

  async consultarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const c = await cobrancaPorReferencia(this.db, referencia);
    if (!c) return null;
    // Sem o número da ordem: se todo envio foi recusado com certeza, ela não conhece (nula); senão (resposta perdida), não
    // dá para perguntar (a Mercado Pago não consulta pela nossa referência; H254).
    if (!c.order_id) {
      if (c.so_recusas) return null;
      throw new ErroDoMercadoPago(0, "ordem_sem_numero");
    }
    return this.situacao({ ...c, order_id: c.order_id });
  }

  /**
   * Cancela. Ordem em `created`: o cancelamento é na hora (200). Em `at_terminal`: com o cabeçalho
   * `x-allow-cancelable-status: at_terminal`, a resposta é 202, que "confirma apenas que a solicitação foi aceita": a
   * situação devolvida é a da consulta, normalmente "aguardando" (H253). Aparelho que não cancela em at_terminal (409
   * `cannot_cancel_order`; a documentação só cita Point Smart 1 e 2): continua "aguardando" até o prazo vencer.
   */
  async cancelarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const c = await cobrancaPorReferencia(this.db, referencia);
    if (!c) return null;
    if (!c.order_id) {
      if (c.so_recusas) return null;
      throw new ErroDoMercadoPago(0, "ordem_sem_numero");
    }
    const g = { ...c, order_id: c.order_id };
    const antes = await this.obterOrdem(g.order_id);
    conferirIdentidade(antes, g, g.order_id);
    if (antes.status !== "created" && antes.status !== "at_terminal") return situacaoDaOrdemMp(antes, g);
    const caminho = `/v1/orders/${encodeURIComponent(g.order_id)}/cancel`;
    let r =
      antes.status === "created"
        ? await this.chamarComChave(caminho, chaveDeIdempotenciaMp("cancelar", referencia), undefined)
        : await this.chamarComChave(caminho, chaveDeIdempotenciaMp("cancelar_no_terminal", referencia), undefined, { "x-allow-cancelable-status": "at_terminal" });
    // Entre a consulta e o pedido a ordem chegou ao aparelho: tenta com o cabeçalho.
    if (r.status === 409 && antes.status === "created" && ProvedorCartaoPresencialMercadoPago.codigo(r.corpo) === "cannot_cancel_order") {
      const agora = await this.obterOrdem(g.order_id);
      if (agora.status === "at_terminal")
        r = await this.chamarComChave(caminho, chaveDeIdempotenciaMp("cancelar_no_terminal", referencia), undefined, { "x-allow-cancelable-status": "at_terminal" });
    }
    if (r.status === 200) {
      const o = r.corpo as Ordem;
      conferirIdentidade(o, g, g.order_id);
      // Só um 200 com a ordem cancelada é "cancelado"; qualquer outra coisa, a consulta decide.
      if (o.status === "canceled") return situacaoDaOrdemMp(o, g);
    } else if (r.status !== 202 && r.status !== 409) {
      throw new ErroDoMercadoPago(r.status, ProvedorCartaoPresencialMercadoPago.codigo(r.corpo));
    }
    // 202 (aceito, a confirmar), 409 (`cannot_cancel_order`: já processada, ou o aparelho não cancela; ou
    // `order_already_canceled`): vale o que a Mercado Pago registrou, pela consulta (H83: o que ela registrar primeiro).
    return this.situacao(g);
  }

  async conferirAviso(aviso: AvisoRecebido): Promise<AvisoPresencialConferido> {
    if (!this.#segredo) return { autentico: false, motivo: "sem_segredo_do_aviso" };
    const a = conferirAssinaturaDoAvisoMp(this.#segredo, aviso);
    if (!a.ok) return { autentico: false, motivo: a.motivo };
    // A assinatura confere, mas não cobre o corpo: a decisão é SÓ pela consulta da ordem (H251).
    let c = await cobrancaPorOrdem(this.db, a.orderId);
    if (!c) {
      // Uma ordem que não conhecemos pelo número: pode ser nossa com a resposta da criação perdida. A consulta diz de quem
      // é; se a referência, o terminal e o valor fecham com uma cobrança nossa ainda sem número, o número fica gravado.
      const o = await this.obterOrdem(a.orderId);
      const nossa = typeof o?.external_reference === "string" ? await cobrancaPorReferencia(this.db, o.external_reference) : null;
      if (!nossa || nossa.order_id !== null || !mesmoTerminalMp(o.config?.point?.terminal_id, nossa.terminal) || valorDoMercadoPago(o.transactions?.payments?.[0]?.amount) !== nossa.valor)
        return { autentico: true, cobrancas: [], devolucoes: [] };
      conferirIdentidade(o, nossa, null);
      const gravada = await gravarOrdem(this.db, nossa.referencia, o.id);
      if (gravada === null || gravada !== numeroDaOrdemMp(o.id)) return { autentico: true, cobrancas: [], devolucoes: [] };
      c = await cobrancaPorReferencia(this.db, nossa.referencia);
    }
    const g = { ...c!, order_id: c!.order_id! };
    const o = await this.obterOrdem(g.order_id);
    conferirIdentidade(o, g, g.order_id);
    const s = situacaoDaOrdemMp(o, g);
    const em = data(o.last_updated_date) ?? new Date();
    const cobrancas: MudancaPresencial[] = s.situacao === "aguardando" ? [] : [{ referencia: g.referencia, em, ...s }];
    const devolucoes: DevolucaoDoProvedor[] = [];
    for (const d of (await sql<DevolucaoGuardada>`${LER_DEVOLUCAO} WHERE order_id = ${g.order_id} ORDER BY chave`.execute(this.db)).rows) devolucoes.push(this.devolucaoDaOrdem(o, d));
    return { autentico: true, cobrancas, devolucoes };
  }

  /**
   * A situação de uma devolução guardada, pela ordem: `processed` → devolvida; `processing` → em processamento; qualquer
   * outra (ou a devolução sumida da ordem) → em processamento (HIPÓTESE H256: nada se dá por devolvido sem a Mercado Pago
   * dizer; a gerência confere). A hora da devolução: a última atualização da ordem (a devolução não traz hora).
   */
  private devolucaoDaOrdem(o: Ordem, d: DevolucaoGuardada): DevolucaoDoProvedor {
    const r = (Array.isArray(o.transactions?.refunds) ? o.transactions.refunds : []).find((x) => x?.id === d.id_devolucao);
    const feita = r?.status === "processed" && valorDoMercadoPago(r.amount) === d.valor;
    return { chave: d.chave, idPagamento: d.order_id, idDevolucao: d.id_devolucao, valorCentavos: d.valor, situacao: feita ? "devolvida" : "em_processamento", devolvidaEm: feita ? (data(o.last_updated_date) ?? null) : null };
  }

  private static recusada(e: { idPagamento: string; valorCentavos: number; chave: string }): DevolucaoDoProvedor {
    // Nada voltou e a Mercado Pago não deu número: o "número" é o nosso, marcado como não feito.
    return { chave: e.chave, idPagamento: ID_DA_MP.test(e.idPagamento) ? e.idPagamento : "NAOEXISTE", idDevolucao: `NAOFEITA${e.chave}`, valorCentavos: e.valorCentavos, situacao: "recusada", devolvidaEm: null };
  }

  /**
   * Devolve o valor INTEIRO (H84) de um pagamento aprovado (o número do pagamento é o número da ordem; H256). Outro valor,
   * pagamento que não é nosso, ordem não aprovada ou já devolvida: recusada. A mesma chave devolve a MESMA devolução.
   */
  async devolver(e: { idPagamento: string; valorCentavos: number; chave: string }): Promise<DevolucaoDoProvedor> {
    if (!/^[A-Za-z0-9]{1,35}$/.test(e.chave)) throw new Error("Cartão presencial: chave de devolução inválida.");
    const ja = (await sql<DevolucaoGuardada>`${LER_DEVOLUCAO} WHERE chave = ${e.chave}`.execute(this.db)).rows[0];
    if (ja) {
      if (ja.order_id !== numeroDaOrdemMp(e.idPagamento) || ja.valor !== e.valorCentavos) throw new Error("Cartão presencial: esta chave de devolução já foi usada em outro pagamento.");
      return this.devolucaoDaOrdem(await this.obterOrdem(ja.order_id), ja);
    }
    const numero = numeroDaOrdemMp(e.idPagamento);
    const c = numero ? await cobrancaPorOrdem(this.db, numero) : null;
    if (!c?.order_id || c.order_id !== numero || c.valor !== e.valorCentavos || !Number.isInteger(e.valorCentavos)) return ProvedorCartaoPresencialMercadoPago.recusada(e);
    // O pedido de devolução gravado ANTES de mandar (H260): a ordem `refunded` que a consulta vir depois é a que nós pedimos.
    await sql`INSERT INTO cartao_presencial_mp_devolucao_pedida (chave, order_id, valor_centavos) VALUES (${e.chave}, ${c.order_id}, ${c.valor})
      ON CONFLICT DO NOTHING`.execute(this.db);
    // A mesma chave já pedida para OUTRO pagamento (uma tentativa anterior que não terminou): recusa, como a chave já usada.
    const pedida = (await sql<{ order_id: string; valor: number }>`SELECT order_id, valor_centavos AS valor FROM cartao_presencial_mp_devolucao_pedida WHERE chave = ${e.chave}`.execute(this.db)).rows[0];
    if (!pedida || pedida.order_id !== c.order_id || pedida.valor !== c.valor) throw new Error("Cartão presencial: esta chave de devolução já foi usada em outro pagamento.");
    // "Para um reembolso total, o body da solicitação deve ficar vazio" (o exemplo manda `{}`).
    const r = await this.chamarComChave(`/v1/orders/${encodeURIComponent(c.order_id)}/refund`, chaveDeIdempotenciaMp("devolver", e.chave), {});
    if (r.status === 201 || r.status === 200) {
      const o = r.corpo as Ordem;
      // HIPÓTESE H262: a resposta 201 traz `transactions.refunds[0]` com o `id` e o `amount` da devolução (como no exemplo
      // da documentação). Sem isso, erro (nada é dado por devolvido; tenta de novo com a mesma chave).
      const ref = Array.isArray(o?.transactions?.refunds) ? o.transactions.refunds[0] : undefined;
      if (typeof ref?.id !== "string" || !ID_DA_MP.test(ref.id) || valorDoMercadoPago(ref.amount) !== c.valor) throw new ErroDoMercadoPago(r.status, "devolucao_inesperada");
      await sql`INSERT INTO cartao_presencial_mp_devolucao (chave, order_id, valor_centavos, id_devolucao)
        VALUES (${e.chave}, ${c.order_id}, ${c.valor}, ${ref.id}) ON CONFLICT DO NOTHING`.execute(this.db);
      const gravada = (await sql<DevolucaoGuardada>`${LER_DEVOLUCAO} WHERE chave = ${e.chave}`.execute(this.db)).rows[0]!;
      if (gravada.id_devolucao !== ref.id) throw new ErroDoMercadoPago(r.status, "devolucao_inesperada");
      return this.devolucaoDaOrdem(await this.obterOrdem(c.order_id), gravada);
    }
    const codigo = ProvedorCartaoPresencialMercadoPago.codigo(r.corpo);
    // Nada voltou e não vai voltar com esta chave: já devolvida, não devolvível, prazo de 90 dias, sem saldo...
    const RECUSAS = new Set(["order_already_refunded", "cannot_refund_order", "refund_period_exceeded", "action_not_allowed_for_current_state", "payment_not_refundable", "amount_not_refundable", "max_refunds_exceeded", "insufficient_money_for_refund", "unsupported_partially_refunds", "refund_amount_exceeds", "partial_refund_forbidden_with_tips"]);
    if ((r.status === 409 || r.status === 400 || r.status === 403 || r.status === 422 || r.status === 428) && RECUSAS.has(codigo)) return ProvedorCartaoPresencialMercadoPago.recusada(e);
    // O resto (refund_in_progress, movement_operations_pending, 425, 429, 5xx, sem resposta): erro, tenta de novo depois.
    throw new ErroDoMercadoPago(r.status, codigo);
  }

  async consultarDevolucao(chave: string): Promise<DevolucaoDoProvedor | null> {
    const d = (await sql<DevolucaoGuardada>`${LER_DEVOLUCAO} WHERE chave = ${chave}`.execute(this.db)).rows[0];
    return d ? this.devolucaoDaOrdem(await this.obterOrdem(d.order_id), d) : null;
  }
}

/** O que a configuração precisa para a Mercado Pago Point (só os NOMES; os valores vêm do cofre). */
export type AmbienteDoMercadoPago = Partial<Record<"ERP_MP_POINT_TOKEN" | "ERP_MP_POINT_SEGREDO_AVISO", string>>;

/**
 * O adaptador montado pela configuração. A credencial (ERP_MP_POINT_TOKEN) é obrigatória: sem ela, ERRO claro (nunca liga
 * pela metade). O segredo do aviso (ERP_MP_POINT_SEGREDO_AVISO) só é exigido por quem recebe o aviso: a gestão confere na
 * partida (conferirCartaoPresencialNaPartida). Num servidor sem ele (o do totem, o worker), o adaptador cria, consulta,
 * cancela e devolve, e recusa todo aviso. Os nomes das variáveis aparecem na mensagem; os valores, nunca.
 */
export function mercadoPagoPointDoAmbiente(db: Banco, env: AmbienteDoMercadoPago, exigir: { segredoDoAviso?: boolean } = {}): ProvedorCartaoPresencialMercadoPago {
  const nomes = exigir.segredoDoAviso ? (["ERP_MP_POINT_TOKEN", "ERP_MP_POINT_SEGREDO_AVISO"] as const) : (["ERP_MP_POINT_TOKEN"] as const);
  const faltam = nomes.filter((n) => !env[n]?.trim());
  if (faltam.length) throw new Error(`Mercado Pago Point configurado (ERP_CARTAO_PRESENCIAL_PROVEDOR=${NOME_DO_MERCADO_PAGO_POINT}) sem ${faltam.join(" e ")}: confira o cofre.`);
  const segredo = env.ERP_MP_POINT_SEGREDO_AVISO?.trim();
  return new ProvedorCartaoPresencialMercadoPago(db, { token: env.ERP_MP_POINT_TOKEN!, ...(segredo ? { segredoDoAviso: segredo } : {}) });
}

/**
 * Na partida da gestão (quem recebe o aviso): com a Mercado Pago Point declarada, a credencial E o segredo do aviso precisam
 * estar lá e no formato; senão o servidor NÃO sobe, com a mensagem que diz o que falta (nunca o valor). Sem a Mercado Pago
 * declarada, não confere nada (o simulador e o "sem cartão" seguem as regras de sempre).
 */
type AmbienteDaPartida = AmbienteDoMercadoPago & Partial<Record<"ERP_CARTAO_PRESENCIAL_PROVEDOR", string>>;
export function conferirCartaoPresencialNaPartida(env: AmbienteDaPartida = process.env as AmbienteDaPartida): void {
  if (env.ERP_CARTAO_PRESENCIAL_PROVEDOR?.trim() !== NOME_DO_MERCADO_PAGO_POINT) return;
  // O construtor confere o formato sem abrir conexão nenhuma (o banco só é usado nas chamadas).
  mercadoPagoPointDoAmbiente(null as unknown as Banco, env, { segredoDoAviso: true });
}
