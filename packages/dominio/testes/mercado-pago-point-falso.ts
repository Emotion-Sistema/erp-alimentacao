/**
 * Um servidor da Mercado Pago Point FALSO, local, só para os testes do adaptador (decisão 0066, H250 a H259). Não sai da
 * máquina e nunca chama a API de verdade (não há credencial). Responde no formato EXATO dos exemplos da documentação
 * oficial (referências "criar order", "obter order", "cancelar order", "reembolsar order" e "simular status da order";
 * página "Configurar notificações de orders"), inclusive os erros no formato `{"errors":[{"code","message"}]}`:
 * - POST /v1/orders: 201 com a ordem `created`; 400 sem `X-Idempotency-Key` ou com mais de 128; 409
 *   `already_queued_order_for_terminal` (uma ordem esperando por terminal); a mesma chave com o mesmo pedido devolve a
 *   MESMA resposta, com outro pedido 409 `idempotency_key_already_used`, e duas ao mesmo tempo 423 `resource_locked`;
 * - GET /v1/orders/{id}: 200 ou 404 `order_not_found`;
 * - POST /v1/orders/{id}/cancel: `created` → 200 cancelada (`canceled_by_api`); `at_terminal` com
 *   `x-allow-cancelable-status: at_terminal` → 202 e o pagamento em `cancellation_requested` (só cancela quando o teste
 *   manda o terminal confirmar); sem o cabeçalho, ou terminal que não cancela em at_terminal, 409 `cannot_cancel_order`;
 * - POST /v1/orders/{id}/refund: `processed` → 201 `refunded`, devolução `processing` (fica `processed` logo depois); 409
 *   `order_already_refunded` / `cannot_refund_order`;
 * - POST /v1/orders/{id}/events: a simulação de situação da documentação (processed, failed, canceled, expired, refunded,
 *   action_required), 204;
 * - o prazo (`expiration_time`) vence pelo relógio de verdade (ou na hora, pelo controle `vencerAgora`);
 * - cada mudança para uma situação final gera o aviso que a Mercado Pago mandaria (corpo dos exemplos, `data.id` e
 *   `type=order` na URL, `x-request-id` e `x-signature` assinado), guardado para o teste entregar quando quiser.
 * O que a documentação não diz e o falso precisa decidir está marcado SUPOSIÇÃO DO FALSO (não muda o adaptador).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { assinaturaDoAvisoMp, type AvisoRecebido } from "../src/index";

const LETRAS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const sorteio = (n: number) => [...randomBytes(n)].map((b) => LETRAS[b % 32]).join("");
/** "ORD" + 26 (referência "reembolsar order"), como "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3". */
const novoId = (prefixo: "ORD" | "PAY" | "REF") => `${prefixo}01${sorteio(24)}`;

export type SituacaoMp = "created" | "at_terminal" | "processed" | "action_required" | "failed" | "canceled" | "expired" | "refunded";
export type OrdemFalsa = {
  id: string;
  external_reference: string;
  description?: string;
  expiration_time: string;
  terminal_id: string;
  amount: string;
  status: SituacaoMp;
  status_detail: string;
  payment: { id: string; status: SituacaoMp; status_detail: string; payment_method?: { id: string; installments: number; type: string } };
  refunds: { id: string; transaction_id: string; reference_id: string; amount: string; status: "processing" | "processed" }[];
  created_date: string;
  last_updated_date: string;
  expiraEmMs: number;
};

const FINAIS: SituacaoMp[] = ["processed", "action_required", "failed", "canceled", "expired", "refunded"];

/** "PT2M30S" → 150 s (só a forma da documentação: horas, minutos, segundos). */
function segundosDoPrazo(t: string): number | null {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(t);
  if (!m || t === "PT") return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

/** Com nanossegundos, como nos exemplos ("2024-09-10T14:26:42.109320977Z"). */
const agoraIso = () => new Date().toISOString().replace("Z", "320977Z");

export class MercadoPagoPointFalso {
  /** Credencial e segredo de MENTIRA, sorteados a cada servidor falso (nada do cofre entra em teste). */
  readonly token = `TEST-${randomBytes(24).toString("hex")}`;
  readonly segredo = randomBytes(32).toString("hex");
  readonly ordens = new Map<string, OrdemFalsa>();
  /** Os avisos que a Mercado Pago teria mandado, por ordem, na ordem em que aconteceram. */
  readonly avisos = new Map<string, AvisoRecebido[]>();
  /** Cada pedido que chegou (método, caminho, cabeçalhos em minúsculas, corpo), para os testes conferirem. */
  readonly pedidos: { metodo: string; caminho: string; cabecalhos: Record<string, string>; corpo: string }[] = [];
  /** Terminais que NÃO cancelam em at_terminal (a documentação só cita Point Smart 1 e 2). */
  readonly semCancelarNoTerminal = new Set<string>();
  /** O `ts` dos avisos em milissegundos (como a página da Point) ou em segundos (como a página geral). */
  tsEmSegundos = false;
  /**
   * SUPOSIÇÃO DO FALSO, para testar a normalização (H261): o número da ordem sai em minúsculas nas respostas e nos avisos (a
   * documentação mostra maiúsculas), e a busca pelo número não diferencia maiúsculas.
   */
  idsEmMinusculas = false;
  /** SUPOSIÇÃO DO FALSO, para testar a comparação do terminal (H261 com a H291): o `terminal_id` sai em minúsculas nas respostas. */
  terminalEmMinusculas = false;
  private comoSai = (id: string) => (this.idsEmMinusculas ? id.toLowerCase() : id);
  /** Atraso de cada resposta (ms), para duas chamadas ao mesmo tempo se encontrarem (423). */
  atrasoMs = 5;
  /**
   * Os próximos pedidos à API falham assim (status e código), um por vez, para testar os erros. Com `caminho`, só o pedido
   * cujo caminho termina assim (ex.: "/cancel") falha; os outros passam.
   */
  readonly falhas: { status: number; code: string; caminho?: string }[] = [];
  private readonly chaves = new Map<string, { assinatura: string; travada: boolean; status: number; corpo: unknown }>();
  private servidor: Server | null = null;
  base = "";

  async ligar(): Promise<void> {
    this.servidor = createServer((req, res) => void this.atender(req, res));
    await new Promise<void>((ok) => this.servidor!.listen(0, "127.0.0.1", ok));
    this.base = `http://127.0.0.1:${(this.servidor.address() as AddressInfo).port}`;
  }
  async desligar(): Promise<void> {
    await new Promise<void>((ok) => this.servidor?.close(() => ok()));
  }

  // ---- o que a Mercado Pago faz por fora da API (o cliente na maquininha, o relógio, os avisos) ----

  /** A ordem pelo nosso external_reference (só para os controles do teste; a API não tem essa busca). */
  ordemDa(referencia: string): OrdemFalsa {
    for (const o of this.ordens.values()) if (o.external_reference === referencia) return this.vencer(o);
    throw new Error("a Mercado Pago falsa não tem ordem com essa referência");
  }

  /** Muda a situação e gera o aviso assinado (se for final). */
  mudar(o: OrdemFalsa, status: SituacaoMp, detalhe: string, pagamento: SituacaoMp = status, detalheDoPagamento = detalhe) {
    o.status = status;
    o.status_detail = detalhe;
    o.payment.status = pagamento;
    o.payment.status_detail = detalheDoPagamento;
    o.last_updated_date = agoraIso();
    if (FINAIS.includes(status)) {
      const lista = this.avisos.get(o.id) ?? [];
      lista.push(this.assinar(o));
      this.avisos.set(o.id, lista);
    }
  }

  /** O prazo venceu sem pagamento: `expired` (como "Expired while at terminal" no diagrama da documentação). */
  private vencer(o: OrdemFalsa): OrdemFalsa {
    if ((o.status === "created" || o.status === "at_terminal") && Date.now() >= o.expiraEmMs) this.mudar(o, "expired", "expired");
    return o;
  }

  /** O relógio da ordem passa do prazo agora (sem esperar os 30 s mínimos). */
  vencerAgora(o: OrdemFalsa) {
    o.expiraEmMs = Date.now() - 1;
  }

  /** O cliente pega a ordem no aparelho: `at_terminal`. */
  levarAoTerminal(o: OrdemFalsa) {
    this.vencer(o);
    if (o.status === "created") this.mudar(o, "at_terminal", "at_terminal");
  }

  /** O terminal confirma o cancelamento pedido com 202 (ou o cliente cancela no aparelho). */
  cancelarNoTerminal(o: OrdemFalsa) {
    this.vencer(o);
    if (o.status === "created" || o.status === "at_terminal") this.mudar(o, "canceled", "canceled", "canceled", "canceled_on_terminal");
  }

  /** Alguém cancela no aparelho as ordens que ficaram esperando no terminal (para o próximo teste usar o terminal). */
  liberarTerminal(terminal: string) {
    for (const o of this.ordens.values()) if (o.terminal_id === terminal) this.cancelarNoTerminal(o);
  }

  /** O corpo do aviso como nos exemplos da página de notificações. */
  private corpoDoAviso(o: OrdemFalsa): string {
    const pagamento: Record<string, unknown> = { amount: o.amount, id: o.payment.id, status: o.payment.status, status_detail: o.payment.status_detail };
    if (o.payment.payment_method) Object.assign(pagamento, { paid_amount: o.amount, payment_method: o.payment.payment_method, reference: { id: "123456789980" } });
    const dados: Record<string, unknown> = { external_reference: o.external_reference, id: this.comoSai(o.id), status: o.status, status_detail: o.status_detail };
    if (o.status === "processed" || o.status === "refunded") dados.total_paid_amount = o.amount;
    if (o.status !== "refunded" && o.status !== "action_required") dados.transactions = { payments: [pagamento] };
    Object.assign(dados, { type: "point", version: 3 });
    return JSON.stringify({ action: `order.${o.status}`, api_version: "v1", application_id: "123456", data: dados, date_created: agoraIso(), live_mode: false, type: "order", user_id: "123456" });
  }

  /** Assina um aviso da ordem: `momento` em segundos (para avisos velhos); o `ts` sai em ms ou em s. */
  assinar(o: OrdemFalsa, momento = Date.now() / 1000): AvisoRecebido {
    const ts = this.tsEmSegundos ? String(Math.floor(momento)) : String(Math.floor(momento * 1000));
    const requestId = randomUUID();
    const v1 = assinaturaDoAvisoMp(this.segredo, o.id, requestId, ts);
    return {
      corpo: this.corpoDoAviso(o),
      cabecalhos: { "content-type": "application/json", "x-request-id": requestId, "x-signature": `ts=${ts},v1=${v1}`, "x-retry": "0", "x-socket-timeout": "22000" },
      parametros: { "data.id": this.comoSai(o.id), type: "order" },
    };
  }

  ultimoAviso(o: OrdemFalsa): AvisoRecebido {
    const l = this.avisos.get(o.id);
    if (!l?.length) throw new Error("a Mercado Pago falsa não avisou esta ordem");
    return l[l.length - 1]!;
  }

  // ---- a API ----

  private json(res: ServerResponse, status: number, corpo?: unknown) {
    res.writeHead(status, corpo === undefined ? {} : { "content-type": "application/json" });
    res.end(corpo === undefined ? undefined : JSON.stringify(corpo));
  }
  private erro(res: ServerResponse, status: number, code: string, message: string) {
    this.json(res, status, { errors: [{ code, message }] });
  }

  private ordemParaApi(o: OrdemFalsa, criacao = false) {
    const pagamento: Record<string, unknown> = { id: o.payment.id, amount: o.amount, status: o.payment.status };
    if (!criacao) pagamento.status_detail = o.payment.status_detail;
    if (!criacao && o.payment.payment_method) Object.assign(pagamento, { paid_amount: o.amount, payment_method: o.payment.payment_method, reference_id: "12345678" });
    return {
      id: this.comoSai(o.id),
      type: "point",
      user_id: "5238400195",
      external_reference: o.external_reference,
      ...(o.description !== undefined ? { description: o.description } : {}),
      expiration_time: o.expiration_time,
      processing_mode: "automatic",
      country_code: "BR",
      currency: "BRL",
      integration_data: { application_id: "1234567890" },
      status: o.status,
      status_detail: o.status_detail,
      created_date: o.created_date,
      last_updated_date: o.last_updated_date,
      config: { point: { terminal_id: this.terminalEmMinusculas ? o.terminal_id.toLowerCase() : o.terminal_id } },
      transactions: { payments: [pagamento], ...(o.refunds.length ? { refunds: o.refunds.map((r) => ({ ...r })) } : {}) },
    };
  }

  private async atender(req: IncomingMessage, res: ServerResponse) {
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const corpo = Buffer.concat(partes).toString("utf8");
    const cabecalhos: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") cabecalhos[k.toLowerCase()] = v;
    const url = new URL(req.url ?? "/", this.base);
    const caminho = url.pathname;
    this.pedidos.push({ metodo: req.method ?? "", caminho, cabecalhos, corpo });
    await new Promise((r) => setTimeout(r, this.atrasoMs));
    if (cabecalhos.authorization !== `Bearer ${this.token}`) return this.erro(res, 401, "unauthorized", "invalid access token");
    const m = /^\/v1\/orders(?:\/([^/]+)(?:\/(cancel|refund|events))?)?$/.exec(caminho);
    if (!m) return this.erro(res, 404, "not_found", "not found");
    const [, id, acao] = m;
    if (acao === "events" && req.method === "POST") return this.simular(res, id!, corpo);
    const i = this.falhas.findIndex((f) => !f.caminho || caminho.endsWith(f.caminho));
    if (i >= 0) {
      const [falha] = this.falhas.splice(i, 1);
      return this.erro(res, falha!.status, falha!.code, falha!.code);
    }
    if (req.method === "GET" && id && !acao) {
      const o = this.ordens.get(id.toUpperCase());
      return o ? this.json(res, 200, this.ordemParaApi(this.vencer(o))) : this.erro(res, 404, "order_not_found", "Order not found.");
    }
    if (req.method !== "POST") return this.erro(res, 405, "method_not_allowed", "method not allowed");
    // Idempotência (criar, cancelar, reembolsar): obrigatória, até 128 caracteres.
    const chave = cabecalhos["x-idempotency-key"];
    if (!chave) return this.erro(res, 400, "empty_required_header", "Missing HTTP header: X-Idempotency-Key.");
    if (chave.length > 128) return this.erro(res, 400, "invalid_idempotency_key_length", "X-Idempotency-Key length exceeds 128 characters.");
    const assinatura = `${caminho}|${cabecalhos["x-allow-cancelable-status"] ?? ""}|${corpo}`;
    const ja = this.chaves.get(chave);
    if (ja?.travada) return this.erro(res, 423, "resource_locked", "Idempotency Key Locked. Please retry after some time.");
    if (ja) {
      if (ja.assinatura !== assinatura) return this.erro(res, 409, "idempotency_key_already_used", "X-Idempotency-Key already used. Please retry with a different value.");
      return this.json(res, ja.status, ja.corpo);
    }
    const registro = { assinatura, travada: true, status: 0, corpo: undefined as unknown };
    this.chaves.set(chave, registro);
    // Fica travada um pouco: uma segunda chamada com a mesma chave neste meio-tempo recebe 423.
    await new Promise((r) => setTimeout(r, this.atrasoMs * 4));
    const idDaOrdem = id?.toUpperCase();
    const [status, resposta] = !idDaOrdem ? this.criar(corpo) : acao === "cancel" ? this.cancelar(idDaOrdem, cabecalhos) : acao === "refund" ? this.reembolsar(idDaOrdem, corpo) : [404, { errors: [{ code: "not_found", message: "not found" }] }];
    // SUPOSIÇÃO DO FALSO: só as respostas de sucesso ficam guardadas na chave (um erro pode ser tentado de novo).
    if (status >= 200 && status < 300) Object.assign(registro, { travada: false, status, corpo: resposta });
    else this.chaves.delete(chave);
    return this.json(res, status, resposta);
  }

  private criar(texto: string): [number, unknown] {
    let b: { type?: unknown; external_reference?: unknown; expiration_time?: unknown; transactions?: { payments?: { amount?: unknown }[] }; config?: { point?: { terminal_id?: unknown } }; description?: unknown };
    try {
      b = JSON.parse(texto);
    } catch {
      return [400, { errors: [{ code: "json_syntax_error", message: "invalid json" }] }];
    }
    if (b.type !== "point") return [400, { errors: [{ code: "invalid_order_type", message: "invalid order type" }] }];
    const ref = b.external_reference;
    const terminal = b.config?.point?.terminal_id;
    const pagamentos = b.transactions?.payments;
    const valor = pagamentos?.[0]?.amount;
    const prazo = b.expiration_time === undefined ? 900 : typeof b.expiration_time === "string" ? segundosDoPrazo(b.expiration_time) : null;
    if (
      typeof ref !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(ref) ||
      typeof terminal !== "string" ||
      !Array.isArray(pagamentos) ||
      pagamentos.length !== 1 ||
      typeof valor !== "string" ||
      !/^\d+(\.\d{2})?$/.test(valor) ||
      prazo === null ||
      prazo < 30 ||
      prazo > 10_800 ||
      (b.description !== undefined && (typeof b.description !== "string" || b.description.length > 150))
    )
      return [400, { errors: [{ code: "property_value", message: "invalid property value" }] }];
    for (const o of this.ordens.values())
      if (o.terminal_id === terminal && (this.vencer(o).status === "created" || o.status === "at_terminal"))
        return [409, { errors: [{ code: "already_queued_order_for_terminal", message: "The terminal already has a queued order." }] }];
    const agora = agoraIso();
    const o: OrdemFalsa = {
      id: novoId("ORD"),
      external_reference: ref,
      ...(typeof b.description === "string" ? { description: b.description } : {}),
      expiration_time: typeof b.expiration_time === "string" ? b.expiration_time : "PT15M",
      terminal_id: terminal,
      amount: valor,
      status: "created",
      status_detail: "created",
      payment: { id: novoId("PAY"), status: "created", status_detail: "created" },
      refunds: [],
      created_date: agora,
      last_updated_date: agora,
      expiraEmMs: Date.now() + prazo * 1000,
    };
    this.ordens.set(o.id, o);
    return [201, this.ordemParaApi(o, true)];
  }

  private cancelar(id: string, cabecalhos: Record<string, string>): [number, unknown] {
    const o = this.ordens.get(id);
    if (!o) return [404, { errors: [{ code: "order_not_found", message: "Order not found." }] }];
    this.vencer(o);
    if (o.status === "canceled") return [409, { errors: [{ code: "order_already_canceled", message: "Order already canceled." }] }];
    if (o.status === "created") {
      this.mudar(o, "canceled", "canceled", "canceled", "canceled_by_api");
      return [200, this.ordemParaApi(o)];
    }
    if (o.status === "at_terminal" && cabecalhos["x-allow-cancelable-status"] === "at_terminal" && !this.semCancelarNoTerminal.has(o.terminal_id)) {
      o.payment.status_detail = "cancellation_requested";
      o.last_updated_date = agoraIso();
      // SUPOSIÇÃO DO FALSO: o corpo do 202 não está na documentação; devolve a ordem como está (ainda at_terminal).
      return [202, this.ordemParaApi(o)];
    }
    return [409, { errors: [{ code: "cannot_cancel_order", message: "Order status does not allow cancellation." }] }];
  }

  private reembolsar(id: string, texto: string): [number, unknown] {
    const o = this.ordens.get(id);
    if (!o) return [404, { errors: [{ code: "order_not_found", message: "Order not found." }] }];
    if (texto && texto !== "{}") return [400, { errors: [{ code: "unsupported_partially_refunds", message: "partial refunds not supported" }] }];
    if (o.status === "refunded") return [409, { errors: [{ code: "order_already_refunded", message: "Order already refunded." }] }];
    if (o.status !== "processed") return [409, { errors: [{ code: "cannot_refund_order", message: "Order status does not allow refund." }] }];
    const r = { id: novoId("REF"), transaction_id: o.payment.id, reference_id: "12345678", amount: o.amount, status: "processing" as "processing" | "processed" };
    o.refunds.push(r);
    this.mudar(o, "refunded", "refunded", "refunded", "refunded");
    const resposta = { id: this.comoSai(o.id), status: o.status, status_detail: o.status_detail, transactions: { refunds: [{ ...r }] } };
    // A devolução termina logo depois (na consulta seguinte ela já aparece `processed`).
    r.status = "processed";
    return [201, resposta];
  }

  /** POST /v1/orders/{id}/events (simular status): passa por at_terminal e chega à situação pedida. */
  private simular(res: ServerResponse, id: string, texto: string) {
    const o = this.ordens.get(id);
    if (!o) return this.erro(res, 404, "order_not_found", "Order not found.");
    const b = JSON.parse(texto || "{}") as { status?: string; status_detail?: string; payment_method_type?: string; payment_method_id?: string };
    this.vencer(o);
    if (b.status === "refunded") {
      if (o.status === "processed") this.mudar(o, "refunded", "refunded");
      return this.json(res, 204);
    }
    // SUPOSIÇÃO DO FALSO: simular numa ordem que já terminou não muda nada (a documentação não diz o que acontece).
    if (o.status !== "created" && o.status !== "at_terminal") return this.json(res, 204);
    if (o.status === "created") this.mudar(o, "at_terminal", "at_terminal");
    if (b.status === "processed") {
      o.payment.payment_method = { id: b.payment_method_id ?? "debvisa", installments: 1, type: b.payment_method_type ?? "debit_card" };
      this.mudar(o, "processed", "processed", "processed", "accredited");
    } else if (b.status === "failed") this.mudar(o, "failed", "failed", "failed", b.status_detail ?? "rejected_by_issuer");
    else if (b.status === "canceled") this.mudar(o, "canceled", "canceled", "canceled", "canceled_on_terminal");
    else if (b.status === "expired") this.mudar(o, "expired", "expired");
    else if (b.status === "action_required") this.mudar(o, "action_required", "action_required", "action_required", "check_on_terminal");
    else return this.erro(res, 400, "property_value", "invalid status");
    return this.json(res, 204);
  }

  /** Chama a simulação como um teste chamaria a API (com o token). */
  async evento(o: OrdemFalsa, status: "processed" | "failed" | "canceled" | "expired" | "refunded" | "action_required") {
    const r = await fetch(`${this.base}/v1/orders/${o.id}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(status === "processed" ? { status, payment_method_type: "credit_card", payment_method_id: "visa", status_detail: "accredited" } : { status }),
    });
    if (r.status !== 204) throw new Error(`simulação recusada: ${r.status}`);
  }
}
