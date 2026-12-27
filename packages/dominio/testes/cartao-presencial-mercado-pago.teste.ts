/**
 * O adaptador da Mercado Pago Point (decisão 0066, H250 a H259; migração 0165), contra o PostgreSQL de verdade e um servidor
 * da Mercado Pago FALSO, local (mercado-pago-point-falso.ts), no formato dos exemplos da documentação oficial. A API de
 * verdade nunca é chamada (não há credencial) e nenhum segredo do cofre entra aqui: o token e o segredo do aviso são
 * sorteados pelo servidor falso. O adaptador passa no MESMO contrato da porta que o simulador (H87) e, além dele, no que é
 * só da Mercado Pago: o corpo do pedido e a chave de idempotência, o 409 e o 423, o cancelamento com a ordem no aparelho
 * (202), o `action_required`, a assinatura do aviso (válida, inválida, vencida, `ts` em ms e em s, corpo mexido), o aviso
 * repetido e fora de ordem, a devolução inteira e a configuração. Só dados fictícios.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  chaveDeIdempotenciaMp,
  conferirAssinaturaDoAvisoMp,
  conferirCartaoPresencialNaPartida,
  ErroDoMercadoPago,
  manifestoDoAvisoMp,
  mercadoPagoPointDoAmbiente,
  mesmoTerminalMp,
  NOME_DO_MERCADO_PAGO_POINT,
  numeroDaOrdemMp,
  prazoParaMercadoPago,
  ProvedorCartaoPresencialMercadoPago,
  provedorCartaoPresencialDoAmbiente,
  situacaoDaOrdemMp,
  TerminalOcupado,
  valorDoMercadoPago,
  valorParaMercadoPago,
  type AvisoRecebido,
  type SituacaoPresencial,
} from "../src/index";
import { bancoDaLoja, bancoDeTeste, bancoDoTotem } from "./apoio";
import { contratoDoProvedorCartaoPresencial, novaReferencia } from "./contrato-cartao-presencial";
import { MercadoPagoPointFalso, type OrdemFalsa } from "./mercado-pago-point-falso";

let db: Banco;
const mp = new MercadoPagoPointFalso();
let provedor: ProvedorCartaoPresencialMercadoPago;
/** O terminal virtual da documentação ("NEWLAND_N950__SBX0000001"). */
const TERMINAL = "NEWLAND_N950__SBX0000001";
const OUTRO_TERMINAL = "NEWLAND_N950__SBX0000002";

beforeAll(async () => {
  db = bancoDeTeste();
  await mp.ligar();
  provedor = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base });
});
afterAll(async () => {
  await mp.desligar();
  await db.destroy();
});

/** O que o cliente faz na maquininha, pela simulação da documentação (POST /v1/orders/{id}/events), e o aviso que viria. */
async function fim(referencia: string, status: "processed" | "failed" | "expired" | "action_required") {
  const o = mp.ordemDa(referencia);
  await mp.evento(o, status);
  const situacao = (await provedor.consultarCobranca(referencia))!;
  return { situacao, aviso: mp.ultimoAviso(o) };
}

contratoDoProvedorCartaoPresencial("Mercado Pago Point (servidor falso)", () => ({
  provedor,
  controles: {
    terminal: TERMINAL,
    validadeCurtaSegundos: 30,
    aprovar: (r) => fim(r, "processed"),
    recusar: (r) => fim(r, "failed"),
    esgotarTempo: (r) => fim(r, "expired"),
    avisoDe: async (r, momento) => mp.assinar(mp.ordemDa(r), momento),
    liberarTerminal: async () => mp.liberarTerminal(TERMINAL),
    passarDoPrazo: async (r) => mp.vencerAgora(mp.ordemDa(r)),
    chegarAoTerminal: async (r) => {
      mp.levarAoTerminal(mp.ordemDa(r));
      return (await provedor.consultarCobranca(r))!;
    },
    deixarParaConferir: (r) => fim(r, "action_required"),
  },
}));

const iniciar = (referencia: string, valorCentavos = 3_450, terminal = OUTRO_TERMINAL, validadeSegundos = 120) =>
  provedor.iniciarCobranca({ terminal, referencia, valorCentavos, validadeSegundos, descricao: "Pedido do totem (teste)" });
const ordemDe = (r: string): OrdemFalsa => mp.ordemDa(r);
const pedidosA = (caminho: string) => mp.pedidos.filter((p) => p.caminho === caminho);

describe("o adaptador da Mercado Pago Point", () => {
  beforeEach(() => {
    mp.liberarTerminal(OUTRO_TERMINAL);
    mp.falhas.length = 0;
    mp.tsEmSegundos = false;
    mp.atrasoMs = 5;
  });

  it("criar: o corpo e os cabeçalhos da documentação; valor em texto, prazo ISO, a chave calculada da referência", async () => {
    const ref = novaReferencia();
    const s = await iniciar(ref, 3_450, OUTRO_TERMINAL, 150);
    expect(s).toMatchObject({ situacao: "aguardando", noTerminal: false });
    const [p] = pedidosA("/v1/orders").filter((x) => x.corpo.includes(ref));
    expect(p!.metodo).toBe("POST");
    expect(p!.cabecalhos["x-idempotency-key"]).toBe(chaveDeIdempotenciaMp("criar", ref));
    expect(p!.cabecalhos.authorization).toBe(`Bearer ${mp.token}`);
    expect(JSON.parse(p!.corpo)).toEqual({
      type: "point",
      external_reference: ref,
      expiration_time: "PT2M30S",
      transactions: { payments: [{ amount: "34.50" }] },
      config: { point: { terminal_id: OUTRO_TERMINAL } },
      description: "Pedido do totem (teste)",
    });
    // O prazo: a hora de criação dela mais o nosso prazo.
    if (s.situacao === "aguardando") expect(Math.abs(s.expiraEm.getTime() - (new Date(ordemDe(ref).created_date).getTime() + 150_000))).toBeLessThan(5);
    // O número da ordem ficou guardado, com a referência (a consulta é só por ele).
    expect((await sql<{ order_id: string }>`SELECT order_id FROM cartao_presencial_mp_ordem WHERE referencia = ${ref}`.execute(db)).rows[0]?.order_id).toBe(ordemDe(ref).id);
  });

  it("valores e prazos: centavos ↔ texto sem vírgula flutuante; a duração na forma da documentação", () => {
    expect([1, 99, 100, 3_450, 12_000, 100_000_000].map(valorParaMercadoPago)).toEqual(["0.01", "0.99", "1.00", "34.50", "120.00", "1000000.00"]);
    expect(["0.01", "24.50", "120", "24.5", "50.00"].map(valorDoMercadoPago)).toEqual([1, 2_450, 12_000, 2_450, 5_000]);
    for (const ruim of ["", "1,00", "-1.00", "1.001", "1e3", " 1.00", 12, null]) expect(valorDoMercadoPago(ruim)).toBeNull();
    expect([30, 59, 60, 120, 150, 3_600, 4_500, 10_800].map(prazoParaMercadoPago)).toEqual(["PT30S", "PT59S", "PT1M", "PT2M", "PT2M30S", "PT1H", "PT1H15M", "PT3H"]);
  });

  it("idempotência: a resposta da criação se perde; de novo, a MESMA chave devolve a MESMA ordem (uma só no terminal)", async () => {
    const ref = novaReferencia();
    let perder = true;
    const perdeAResposta = new ProvedorCartaoPresencialMercadoPago(db, {
      token: mp.token,
      segredoDoAviso: mp.segredo,
      base: mp.base,
      buscar: async (url, init) => {
        const r = await fetch(url, init);
        if (perder && String(url).endsWith("/v1/orders")) {
          perder = false;
          throw new TypeError("fetch failed");
        }
        return r;
      },
    });
    await expect(perdeAResposta.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 1_000, validadeSegundos: 60, descricao: "x" })).rejects.toMatchObject({ codigo: "sem_conexao" });
    // Sem o número da ordem, a consulta e o cancelamento não adivinham, não criam nada e NUNCA dizem "não conheço" (nula):
    // a ordem pode existir na Mercado Pago (o motor deixa a cobrança incerta e o worker consulta de novo).
    const pedidosAntes = mp.pedidos.length;
    await expect(provedor.consultarCobranca(ref)).rejects.toMatchObject({ codigo: "ordem_sem_numero" });
    await expect(provedor.cancelarCobranca(ref)).rejects.toMatchObject({ codigo: "ordem_sem_numero" });
    expect(mp.pedidos.length).toBe(pedidosAntes);
    const s = await perdeAResposta.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 1_000, validadeSegundos: 60, descricao: "outra descrição" });
    expect(s.situacao).toBe("aguardando");
    expect([...mp.ordens.values()].filter((o) => o.external_reference === ref)).toHaveLength(1);
    // O segundo pedido é IGUAL ao primeiro (o que foi gravado antes vale, até a descrição): a mesma chave, o mesmo corpo.
    const enviados = pedidosA("/v1/orders").filter((x) => x.corpo.includes(ref));
    expect(enviados).toHaveLength(2);
    expect(enviados[1]!.corpo).toBe(enviados[0]!.corpo);
    expect(enviados[1]!.cabecalhos["x-idempotency-key"]).toBe(enviados[0]!.cabecalhos["x-idempotency-key"]);
  });

  it("423 resource_locked: duas criações ao mesmo tempo esperam e recebem a mesma ordem", async () => {
    mp.atrasoMs = 40;
    const ref = novaReferencia();
    const [a, b, c] = await Promise.all([iniciar(ref), iniciar(ref), iniciar(ref)]);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect([...mp.ordens.values()].filter((o) => o.external_reference === ref)).toHaveLength(1);
  });

  it("409 already_queued_order_for_terminal: TerminalOcupado, nada cobrado; erros da API viram ErroDoMercadoPago só com o código", async () => {
    await iniciar(novaReferencia());
    const outra = novaReferencia();
    await expect(iniciar(outra)).rejects.toBeInstanceOf(TerminalOcupado);
    mp.liberarTerminal(OUTRO_TERMINAL);
    mp.falhas.push({ status: 500, code: "idempotency_validation_failed" });
    const e = await iniciar(novaReferencia()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroDoMercadoPago);
    expect(e).toMatchObject({ status: 500, codigo: "idempotency_validation_failed" });
    // Nenhuma mensagem leva o token ou o segredo.
    expect(String((e as Error).message)).not.toContain(mp.token);
    expect(JSON.stringify(provedor)).not.toContain(mp.token);
    expect(JSON.stringify(provedor)).not.toContain(mp.segredo);
    // Token errado: 401 unauthorized.
    const semToken = new ProvedorCartaoPresencialMercadoPago(db, { token: "TEST-token-errado-com-mais-de-20-letras", segredoDoAviso: mp.segredo, base: mp.base });
    await expect(semToken.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: novaReferencia(), valorCentavos: 100, validadeSegundos: 60, descricao: "" })).rejects.toMatchObject({ status: 401, codigo: "unauthorized" });
  });

  it("a Mercado Pago que não responde a tempo: erro 'tempo_esgotado', sem prender quem chamou", async () => {
    mp.atrasoMs = 400;
    const lento = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base, esperaMs: 100 });
    // Num terminal só dele: a ordem ainda é criada no falso depois que o adaptador desistiu (como na Mercado Pago de verdade).
    await expect(lento.iniciarCobranca({ terminal: "NEWLAND_N950__SBX0000003", referencia: novaReferencia(), valorCentavos: 100, validadeSegundos: 60, descricao: "" })).rejects.toMatchObject({ codigo: "tempo_esgotado" });
  });

  it("prazo: abaixo de 30 s e acima de 3 h recusado antes de mandar; mais de 24 h depois, a mesma referência é recusada", async () => {
    const antes = mp.pedidos.length;
    await expect(iniciar(novaReferencia(), 100, OUTRO_TERMINAL, 29)).rejects.toThrow(/validade/);
    await expect(iniciar(novaReferencia(), 100, OUTRO_TERMINAL, 10_801)).rejects.toThrow(/validade/);
    expect(mp.pedidos.length).toBe(antes);
    // Uma cobrança fictícia gravada há 25 horas (direto no banco, como se fosse antiga).
    const velha = novaReferencia();
    await sql`INSERT INTO cartao_presencial_mp_cobranca (referencia, terminal, valor_centavos, validade_segundos, descricao, criada_em)
      VALUES (${velha}, ${OUTRO_TERMINAL}, 100, 60, '', clock_timestamp() - interval '25 hours')`.execute(db);
    await expect(iniciar(velha, 100, OUTRO_TERMINAL, 60)).rejects.toThrow(/24 horas/);
    expect(mp.pedidos.length).toBe(antes);
  });

  it("cancelar com a ordem no aparelho: o cabeçalho at_terminal, o 202 não é 'cancelado'; só o aviso e a consulta dizem", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    mp.levarAoTerminal(ordemDe(ref));
    expect(await provedor.consultarCobranca(ref)).toMatchObject({ situacao: "aguardando", noTerminal: true });
    const pedido = await provedor.cancelarCobranca(ref);
    expect(pedido).toMatchObject({ situacao: "aguardando", noTerminal: true });
    const cancel = pedidosA(`/v1/orders/${ordemDe(ref).id}/cancel`);
    expect(cancel).toHaveLength(1);
    expect(cancel[0]!.cabecalhos["x-allow-cancelable-status"]).toBe("at_terminal");
    expect(cancel[0]!.cabecalhos["x-idempotency-key"]).toBe(chaveDeIdempotenciaMp("cancelar_no_terminal", ref));
    // O terminal confirma: a consulta e o aviso dizem "cancelado".
    mp.cancelarNoTerminal(ordemDe(ref));
    expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "cancelado" });
    expect(await provedor.conferirAviso(mp.ultimoAviso(ordemDe(ref)))).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "cancelado" }] });
  });

  it("cancelar: ordem ainda 'created' vai sem o cabeçalho (200); aparelho que não cancela em at_terminal continua aguardando", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "cancelado" });
    const c = pedidosA(`/v1/orders/${ordemDe(ref).id}/cancel`);
    expect(c[0]!.cabecalhos["x-allow-cancelable-status"]).toBeUndefined();
    expect(c[0]!.cabecalhos["x-idempotency-key"]).toBe(chaveDeIdempotenciaMp("cancelar", ref));
    // Point Pro 3 (HIPÓTESE: fora da lista da documentação): 409 cannot_cancel_order; nada é dado como cancelado.
    mp.semCancelarNoTerminal.add(OUTRO_TERMINAL);
    try {
      const ref2 = novaReferencia();
      await iniciar(ref2);
      mp.levarAoTerminal(ordemDe(ref2));
      expect(await provedor.cancelarCobranca(ref2)).toMatchObject({ situacao: "aguardando", noTerminal: true });
      expect(await provedor.cancelarCobranca(novaReferencia())).toBeNull();
    } finally {
      mp.semCancelarNoTerminal.delete(OUTRO_TERMINAL);
    }
  });

  it("o mapa das situações: só 'processed' com o pagamento e o valor certos aprova; action_required e o desconhecido viram 'conferir'", () => {
    const c = { referencia: "TOTMAPA1", terminal: TERMINAL, valor: 2_450, validade: 120, descricao: "", criada_em: new Date(), vencida_ha_mais_de_uma_hora: false, passou_da_idempotencia: false, order_id: "ORD00001111222233334444555566", devolucao_pedida: true };
    const base = { id: c.order_id, type: "point", external_reference: c.referencia, created_date: "2024-09-10T14:26:42.109320977Z", last_updated_date: "2024-09-10T14:30:00.000000000Z" };
    const com = (status: string, pagamento: Record<string, unknown> = {}) => situacaoDaOrdemMp({ ...base, status, transactions: { payments: [{ id: "PAY01J67CQQH5904WDBVZEM4JMEP3", amount: "24.50", status, ...pagamento }] } }, c);
    const aprovado: SituacaoPresencial = { situacao: "aprovado", pagamento: { idPagamento: c.order_id, txid: c.referencia, valorCentavos: 2_450, pagoEm: new Date("2024-09-10T14:26:42.109Z") } };
    expect(com("created")).toMatchObject({ situacao: "aguardando", noTerminal: false, expiraEm: new Date("2024-09-10T14:28:42.109Z") });
    expect(com("at_terminal")).toMatchObject({ situacao: "aguardando", noTerminal: true });
    expect(com("processed")).toEqual(aprovado);
    expect(com("refunded")).toEqual(aprovado);
    expect(com("refunded", { status: "processed" })).toEqual(aprovado);
    // H260: devolvida sem um pedido de devolução nosso (estorno pelo painel ou na maquininha): "conferir", nunca "aprovado".
    expect(situacaoDaOrdemMp({ ...base, status: "refunded", transactions: { payments: [{ amount: "24.50", status: "refunded" }] } }, { ...c, devolucao_pedida: false })).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    // O número do pagamento é o número da ordem em maiúsculas, venha como vier (H261).
    expect(situacaoDaOrdemMp({ ...base, id: c.order_id.toLowerCase(), status: "processed", transactions: { payments: [{ amount: "24.50", status: "processed" }] } }, c)).toEqual(aprovado);
    expect(com("failed")).toEqual({ situacao: "recusado" });
    expect(com("canceled")).toEqual({ situacao: "cancelado" });
    expect(com("expired")).toEqual({ situacao: "expirado" });
    expect(com("action_required", { status: "action_required", status_detail: "check_on_terminal" })).toEqual({ situacao: "conferir", motivo: "acao_no_terminal" });
    expect(com("action_required", { status: "action_required", status_detail: "waiting_payment" })).toEqual({ situacao: "conferir", motivo: "acao_no_terminal" });
    expect(com("in_review")).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    // "processed" que não fecha: outro valor, pagamento ainda não processado, sem pagamento, dois pagamentos.
    expect(com("processed", { amount: "24.51" })).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    expect(com("processed", { status: "at_terminal" })).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    expect(situacaoDaOrdemMp({ ...base, status: "processed", transactions: { payments: [] } }, c)).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    const p = { id: "PAY01J67CQQH5904WDBVZEM4JMEP3", amount: "24.50", status: "processed" };
    expect(situacaoDaOrdemMp({ ...base, status: "processed", transactions: { payments: [p, p] } }, c)).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
  });

  it("H260: a ordem devolvida sem pedido NOSSO (pelo painel ou na maquininha) é 'conferir', nunca 'aprovado'; o aviso diz o mesmo", async () => {
    const ref = novaReferencia();
    await iniciar(ref, 4_000);
    const o = ordemDe(ref);
    await mp.evento(o, "processed");
    // Alguém estorna pelo painel (a simulação "refunded" da documentação): nenhum pedido de devolução nosso.
    await mp.evento(o, "refunded");
    expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "conferir", motivo: "resposta_inesperada" });
    expect(await provedor.conferirAviso(mp.ultimoAviso(o))).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "conferir" }] });
    // Com o pedido nosso, a mesma situação é o pagamento de antes (a devolução é acompanhada à parte).
    const ref2 = novaReferencia();
    await iniciar(ref2, 4_000);
    const o2 = ordemDe(ref2);
    await mp.evento(o2, "processed");
    const antes = await provedor.consultarCobranca(ref2);
    expect(antes?.situacao).toBe("aprovado");
    await provedor.devolver({ idPagamento: o2.id, valorCentavos: 4_000, chave: novaReferencia() });
    expect(await provedor.consultarCobranca(ref2)).toEqual(antes);
  });

  it("cancelamento incerto: a Mercado Pago falha (500) ou não responde a tempo; erro, e a ordem continua 'aguardando'", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    // A consulta de antes do cancelamento falha: nada é mandado.
    mp.falhas.push({ status: 500, code: "internal_server_error" });
    await expect(provedor.cancelarCobranca(ref)).rejects.toMatchObject({ status: 500, codigo: "internal_server_error" });
    expect(pedidosA(`/v1/orders/${ordemDe(ref).id}/cancel`)).toHaveLength(0);
    // O pedido de cancelamento falha (500): erro, nunca "cancelado".
    mp.falhas.push({ status: 500, code: "internal_server_error", caminho: "/cancel" });
    await expect(provedor.cancelarCobranca(ref)).rejects.toMatchObject({ status: 500 });
    expect(ordemDe(ref).status).toBe("created");
    expect(await provedor.consultarCobranca(ref)).toMatchObject({ situacao: "aguardando" });
    // A Mercado Pago não responde a tempo: erro "tempo_esgotado", e a ordem continua esperando.
    mp.atrasoMs = 300;
    const lento = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base, esperaMs: 100 });
    await expect(lento.cancelarCobranca(ref)).rejects.toMatchObject({ codigo: "tempo_esgotado" });
    mp.atrasoMs = 5;
    expect(await provedor.consultarCobranca(ref)).toMatchObject({ situacao: "aguardando" });
    expect(ordemDe(ref).status).toBe("created");
  });

  it("o número da ordem num formato só (H261): maiúsculas ao gravar, procurar, comparar e devolver", async () => {
    expect(numeroDaOrdemMp("ord01jq4s4ky8hwq6na5pxb65b3d3")).toBe("ORD01JQ4S4KY8HWQ6NA5PXB65B3D3");
    for (const ruim of ["ORD123", "PAY01JQ4S4KY8HWQ6NA5PXB65B3D3", "ORD01JQ4S4KY8HWQ6NA5PXB65B3D-", "", null, 7]) expect(numeroDaOrdemMp(ruim)).toBeNull();
    const ref = novaReferencia();
    await iniciar(ref, 2_200);
    const o = ordemDe(ref);
    await mp.evento(o, "processed");
    expect((await sql<{ order_id: string }>`SELECT order_id FROM cartao_presencial_mp_ordem WHERE referencia = ${ref}`.execute(db)).rows[0]!.order_id).toBe(o.id.toUpperCase());
    // A devolução pelo número em minúsculas acha a mesma ordem e devolve.
    expect(await provedor.devolver({ idPagamento: o.id.toLowerCase(), valorCentavos: 2_200, chave: novaReferencia() })).toMatchObject({ situacao: "devolvida", idPagamento: o.id.toUpperCase() });
  });

  it("L9: a Mercado Pago devolvendo o número em minúsculas (na criação e no aviso): a mesma ordem, gravada e comparada em maiúsculas", async () => {
    mp.idsEmMinusculas = true;
    try {
      const ref = novaReferencia();
      expect((await iniciar(ref, 1_700)).situacao).toBe("aguardando");
      const o = ordemDe(ref);
      expect((await sql<{ order_id: string }>`SELECT order_id FROM cartao_presencial_mp_ordem WHERE referencia = ${ref}`.execute(db)).rows[0]!.order_id).toBe(o.id.toUpperCase());
      await mp.evento(o, "processed");
      const aviso = mp.ultimoAviso(o);
      expect(aviso.parametros!["data.id"]).toBe(o.id.toLowerCase());
      expect(await provedor.conferirAviso(aviso)).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado", pagamento: { idPagamento: o.id.toUpperCase() } }] });
      // A resposta da criação se perdeu: o aviso (com o número em minúsculas) liga a ordem à nossa cobrança.
      mp.liberarTerminal(OUTRO_TERMINAL);
      const ref2 = novaReferencia();
      const perde = new ProvedorCartaoPresencialMercadoPago(db, {
        token: mp.token,
        base: mp.base,
        buscar: async (url, init) => {
          await fetch(url, init);
          throw new TypeError("fetch failed");
        },
      });
      await expect(perde.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref2, valorCentavos: 1_700, validadeSegundos: 60, descricao: "x" })).rejects.toBeInstanceOf(ErroDoMercadoPago);
      const o2 = ordemDe(ref2);
      await mp.evento(o2, "processed");
      expect(await provedor.conferirAviso(mp.ultimoAviso(o2))).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref2, situacao: "aprovado" }] });
      expect((await sql<{ order_id: string }>`SELECT order_id FROM cartao_presencial_mp_ordem WHERE referencia = ${ref2}`.execute(db)).rows[0]!.order_id).toBe(o2.id.toUpperCase());
    } finally {
      mp.idsEmMinusculas = false;
    }
  });

  it("H261 com a H291: o terminal que a Mercado Pago devolve com outra caixa é o MESMO (a normalização da gestão, dos dois lados)", async () => {
    mp.terminalEmMinusculas = true;
    try {
      const ref = novaReferencia();
      expect((await iniciar(ref, 1_300)).situacao).toBe("aguardando");
      expect((await provedor.consultarCobranca(ref))?.situacao).toBe("aguardando");
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      expect(await provedor.conferirAviso(mp.ultimoAviso(o))).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado" }] });
    } finally {
      mp.terminalEmMinusculas = false;
    }
    expect(mesmoTerminalMp("newland_n950__sbx0000002 ", OUTRO_TERMINAL)).toBe(true);
    expect(mesmoTerminalMp("NEWLAND_N950__SBX0000001", OUTRO_TERMINAL)).toBe(false);
    expect(mesmoTerminalMp(undefined, OUTRO_TERMINAL)).toBe(false);
  });

  it("a ordem que volta tem de ser a NOSSA: outra referência ou outro terminal na resposta é erro, nunca situação", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    const o = ordemDe(ref);
    o.external_reference = "OUTRA_REFERENCIA";
    try {
      await expect(provedor.consultarCobranca(ref)).rejects.toMatchObject({ codigo: "ordem_de_outra_referencia" });
    } finally {
      o.external_reference = ref;
    }
    o.terminal_id = TERMINAL;
    try {
      await expect(provedor.consultarCobranca(ref)).rejects.toMatchObject({ codigo: "ordem_de_outro_terminal" });
    } finally {
      o.terminal_id = OUTRO_TERMINAL;
    }
  });

  describe("o aviso (webhook)", () => {
    const aprovada = async () => {
      const ref = novaReferencia();
      await iniciar(ref, 5_000);
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      return { ref, o, aviso: mp.ultimoAviso(o) };
    };

    it("assinatura válida: autêntico, decidido pela consulta (GET da ordem)", async () => {
      const { ref, o, aviso } = await aprovada();
      const antes = pedidosA(`/v1/orders/${o.id}`).length;
      expect(await provedor.conferirAviso(aviso)).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado", pagamento: { idPagamento: o.id, txid: ref, valorCentavos: 5_000 } }], devolucoes: [] });
      expect(pedidosA(`/v1/orders/${o.id}`).length).toBe(antes + 1);
    });

    it("assinatura inválida, de outro segredo, de outro aviso ou sem as partes: RECUSADO, sem consultar nada", async () => {
      const { o, aviso } = await aprovada();
      const outro = mp.assinar(o);
      const antes = mp.pedidos.length;
      const v1 = /v1=([0-9a-f]+)/.exec(aviso.cabecalhos["x-signature"]!)![1]!;
      const ts = /ts=(\d+)/.exec(aviso.cabecalhos["x-signature"]!)![1]!;
      const trocado = v1.replace(/^./, (x) => (x === "0" ? "1" : "0"));
      const casos: [AvisoRecebido, string][] = [
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-signature": `ts=${ts},v1=${trocado}` } }, "assinatura_invalida"],
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-request-id": outro.cabecalhos["x-request-id"]! } }, "assinatura_invalida"],
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-signature": `ts=${Number(ts) + 1},v1=${v1}` } }, "assinatura_invalida"],
        [{ ...aviso, parametros: { "data.id": [...mp.ordens.keys()].find((k) => k !== o.id)!, type: "order" } }, "assinatura_invalida"],
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-signature": `ts=${ts}` } }, "assinatura_invalida"],
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-signature": `ts=${ts.slice(0, 11)},v1=${v1}` } }, "assinatura_invalida"],
        [{ ...aviso, cabecalhos: { "x-request-id": aviso.cabecalhos["x-request-id"]! } }, "sem_assinatura"],
        [{ ...aviso, cabecalhos: { "x-signature": aviso.cabecalhos["x-signature"]! } }, "sem_assinatura"],
        [{ corpo: aviso.corpo, cabecalhos: aviso.cabecalhos }, "sem_numero_da_ordem"],
        [{ ...aviso, parametros: { "data.id": "ORD-nao-e-numero", type: "order" } }, "sem_numero_da_ordem"],
        [{ ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-request-id": `${aviso.cabecalhos["x-request-id"]};ts:1` } }, "assinatura_invalida"],
      ];
      for (const [a, motivo] of casos) expect(await provedor.conferirAviso(a), motivo).toEqual({ autentico: false, motivo });
      // Outro segredo (outra aplicação): a mesma ordem, recusada.
      const outroSegredo = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, segredoDoAviso: "segredo-de-outra-aplicacao-de-mentira", base: mp.base });
      expect(await outroSegredo.conferirAviso(aviso)).toEqual({ autentico: false, motivo: "assinatura_invalida" });
      // Nenhuma consulta à Mercado Pago por aviso recusado.
      expect(mp.pedidos.length).toBe(antes);
    });

    it("a assinatura calculada À PARTE (texto e HMAC literais, feitos com o openssl): a conta do adaptador bate com a da documentação", () => {
      // Os valores do exemplo da página de notificações; o segredo é de mentira. O HMAC esperado foi calculado fora do código:
      // printf '%s' '<texto>' | openssl dgst -sha256 -hmac 'segredo-literal-do-teste-de-assinatura' -hex
      const segredo = "segredo-literal-do-teste-de-assinatura";
      const requestId = "2066ca19-c6f1-498a-be75-1923005edd06";
      expect(manifestoDoAvisoMp("ORD01JQ4S4KY8HWQ6NA5PXB65B3D3", requestId, "1742505638683")).toBe("id:ord01jq4s4ky8hwq6na5pxb65b3d3;request-id:2066ca19-c6f1-498a-be75-1923005edd06;ts:1742505638683;");
      const ms = { corpo: "{}", cabecalhos: { "x-request-id": requestId, "x-signature": "ts=1742505638683,v1=dca295b0d4b265b9800f97aad6ea34dc9f24638af0f4ecf8ea176a7efdd07dab" }, parametros: { "data.id": "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3", type: "order" } };
      expect(conferirAssinaturaDoAvisoMp(segredo, ms, 1742505638683)).toEqual({ ok: true, orderId: "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3" });
      const s = { ...ms, cabecalhos: { "x-request-id": requestId, "x-signature": "ts=1742505638,v1=0280f69335ae007d47f7ebec1eaaba8eafe5a9bd74b33a25d5bb0643c6809085" } };
      expect(conferirAssinaturaDoAvisoMp(segredo, s, 1742505638000)).toEqual({ ok: true, orderId: "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3" });
      // O HMAC de ms com o ts de s (e vice-versa) não vale; nem com o data.id de outra ordem.
      expect(conferirAssinaturaDoAvisoMp(segredo, { ...ms, cabecalhos: { ...ms.cabecalhos, "x-signature": "ts=1742505638,v1=dca295b0d4b265b9800f97aad6ea34dc9f24638af0f4ecf8ea176a7efdd07dab" } }, 1742505638000)).toEqual({ ok: false, motivo: "assinatura_invalida" });
      expect(conferirAssinaturaDoAvisoMp(segredo, { ...ms, parametros: { "data.id": "ORD01JQ4S4KY8HWQ6NA5PXB65B3D4" } }, 1742505638683)).toEqual({ ok: false, motivo: "assinatura_invalida" });
      expect(conferirAssinaturaDoAvisoMp(`${segredo}x`, ms, 1742505638683)).toEqual({ ok: false, motivo: "assinatura_invalida" });
    });

    it("o data.id em maiúsculas ou minúsculas na URL vale (a assinatura usa minúsculas); cabeçalhos com qualquer caixa", async () => {
      const { ref, aviso } = await aprovada();
      const minusculas = { ...aviso, parametros: { ...aviso.parametros, "data.id": aviso.parametros!["data.id"]!.toLowerCase() } };
      expect(await provedor.conferirAviso(minusculas)).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado" }] });
      const caixa = { ...aviso, cabecalhos: { "X-Signature": aviso.cabecalhos["x-signature"]!, "X-Request-Id": aviso.cabecalhos["x-request-id"]! } };
      expect(await provedor.conferirAviso(caixa)).toMatchObject({ autentico: true });
    });

    it("a hora: ts em ms e em s com a MESMA janela de 5 minutos; vencido nas duas unidades é recusado", async () => {
      const { ref, o } = await aprovada();
      const agora = Date.now() / 1000;
      for (const emSegundos of [false, true]) {
        mp.tsEmSegundos = emSegundos;
        const dentro = mp.assinar(o, agora - 290);
        expect(/ts=(\d+)/.exec(dentro.cabecalhos["x-signature"]!)![1]!.length).toBe(emSegundos ? 10 : 13);
        expect(await provedor.conferirAviso(dentro)).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado" }] });
        expect(await provedor.conferirAviso(mp.assinar(o, agora - 310))).toEqual({ autentico: false, motivo: "aviso_fora_da_hora" });
        expect(await provedor.conferirAviso(mp.assinar(o, agora + 310))).toEqual({ autentico: false, motivo: "aviso_fora_da_hora" });
        expect(await provedor.conferirAviso(mp.assinar(o, agora - 3_600))).toEqual({ autentico: false, motivo: "aviso_fora_da_hora" });
      }
      // A conta da janela, direto: 300 s exatos valem; 300,001 não.
      mp.tsEmSegundos = false;
      const a = mp.assinar(o, 1_800_000_000);
      expect(conferirAssinaturaDoAvisoMp(mp.segredo, a, 1_800_000_000_000 + 300_000)).toMatchObject({ ok: true });
      expect(conferirAssinaturaDoAvisoMp(mp.segredo, a, 1_800_000_000_000 + 300_001)).toEqual({ ok: false, motivo: "aviso_fora_da_hora" });
    });

    it("corpo mexido NÃO muda o resultado: a assinatura não cobre o corpo e a decisão vem da consulta", async () => {
      const ref = novaReferencia();
      await iniciar(ref, 5_000);
      const o = ordemDe(ref);
      await mp.evento(o, "failed");
      const aviso = mp.ultimoAviso(o);
      // Alguém troca "failed" por "processed" no corpo (e o valor): continua "recusado", porque a consulta diz isso.
      const mexidos = [
        aviso.corpo.replaceAll('"failed"', '"processed"').replace('"status_detail":"rejected_by_issuer"', '"status_detail":"accredited"'),
        aviso.corpo.replaceAll('"50.00"', '"0.01"'),
        "",
        "{}",
        "não é json",
        JSON.stringify({ action: "order.processed", data: { id: o.id, external_reference: "OUTRA", status: "processed" } }),
      ];
      for (const corpo of mexidos) expect(await provedor.conferirAviso({ ...aviso, corpo })).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "recusado" }] });
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "recusado" });
    });

    it("aviso repetido e fora de ordem: cada um consulta e diz o MESMO (a aprovação e a devolução)", async () => {
      const { ref, o, aviso: daAprovacao } = await aprovada();
      const primeiro = await provedor.conferirAviso(daAprovacao);
      expect(await provedor.conferirAviso(daAprovacao)).toEqual(primeiro);
      if (!primeiro.autentico || primeiro.cobrancas[0]?.situacao !== "aprovado") throw new Error("não aprovou");
      const chave = novaReferencia();
      const d = await provedor.devolver({ idPagamento: primeiro.cobrancas[0].pagamento.idPagamento, valorCentavos: 5_000, chave });
      expect(d).toMatchObject({ chave, idPagamento: o.id, valorCentavos: 5_000, situacao: "devolvida" });
      const daDevolucao = mp.ultimoAviso(o);
      // Chegam trocados: o da devolução primeiro, o da aprovação depois (e de novo). Todos dizem o estado de agora.
      const a = await provedor.conferirAviso(daDevolucao);
      const b = await provedor.conferirAviso(daAprovacao);
      expect(a).toEqual(b);
      expect(a).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado" }], devolucoes: [d] });
      // O pagamento é o MESMO da aprovação (a devolução não muda a cobrança): quem grava vê "igual".
      if (a.autentico && a.cobrancas[0]?.situacao === "aprovado") expect(a.cobrancas[0].pagamento).toEqual(primeiro.cobrancas[0].pagamento);
    });

    it("aviso de ordem que não é nossa: autêntico e vazio (responde 200, não muda nada)", async () => {
      const ref = novaReferencia();
      await iniciar(ref);
      const o = ordemDe(ref);
      // Some o nosso registro do número dessa ordem? Não se apaga nada: usamos outra ordem, criada direto no servidor falso.
      const estranha: OrdemFalsa = { ...o, id: "ORD01" + "Z".repeat(24), external_reference: "DE_OUTRO_SISTEMA", payment: { ...o.payment } };
      mp.ordens.set(estranha.id, estranha);
      mp.mudar(estranha, "processed", "processed");
      expect(await provedor.conferirAviso(mp.ultimoAviso(estranha))).toEqual({ autentico: true, cobrancas: [], devolucoes: [] });
      mp.ordens.delete(estranha.id);
    });

    it("a resposta da criação se perdeu e ninguém tentou de novo: o aviso autêntico liga a ordem à nossa cobrança", async () => {
      const ref = novaReferencia();
      const perdeTudo = new ProvedorCartaoPresencialMercadoPago(db, {
        token: mp.token,
        segredoDoAviso: mp.segredo,
        base: mp.base,
        buscar: async (url, init) => {
          await fetch(url, init);
          throw new TypeError("fetch failed");
        },
      });
      await expect(perdeTudo.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 2_000, validadeSegundos: 60, descricao: "x" })).rejects.toBeInstanceOf(ErroDoMercadoPago);
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      expect(await provedor.conferirAviso(mp.ultimoAviso(o))).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado", pagamento: { valorCentavos: 2_000 } }] });
      expect(await provedor.consultarCobranca(ref)).toMatchObject({ situacao: "aprovado" });
    });

    it("aviso de action_required: 'conferir', nunca 'aprovado', mesmo com o corpo dizendo processed", async () => {
      const ref = novaReferencia();
      await iniciar(ref);
      const o = ordemDe(ref);
      await mp.evento(o, "action_required");
      const aviso = mp.ultimoAviso(o);
      const mentira = { ...aviso, corpo: aviso.corpo.replaceAll("action_required", "processed").replace("check_on_terminal", "accredited") };
      for (const a of [aviso, mentira]) expect(await provedor.conferirAviso(a)).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "conferir", motivo: "acao_no_terminal" }] });
    });
  });

  describe("a devolução", () => {
    it("pelo número da ordem, sem valor no corpo ({}), com a chave de idempotência da nossa devolução; só o valor inteiro", async () => {
      const ref = novaReferencia();
      await iniciar(ref, 7_000);
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      const chave = novaReferencia();
      expect(await provedor.devolver({ idPagamento: o.id, valorCentavos: 6_999, chave: novaReferencia() })).toMatchObject({ situacao: "recusada" });
      expect(pedidosA(`/v1/orders/${o.id}/refund`)).toHaveLength(0);
      const d = await provedor.devolver({ idPagamento: o.id, valorCentavos: 7_000, chave });
      expect(d).toMatchObject({ chave, idPagamento: o.id, valorCentavos: 7_000, situacao: "devolvida", idDevolucao: o.refunds[0]!.id });
      const [p] = pedidosA(`/v1/orders/${o.id}/refund`);
      expect(p!.corpo).toBe("{}");
      expect(p!.cabecalhos["x-idempotency-key"]).toBe(chaveDeIdempotenciaMp("devolver", chave));
      // De novo com a mesma chave: a MESMA devolução, sem pedir outra.
      expect(await provedor.devolver({ idPagamento: o.id, valorCentavos: 7_000, chave })).toEqual(d);
      expect(pedidosA(`/v1/orders/${o.id}/refund`)).toHaveLength(1);
      // Outra chave: 409 order_already_refunded → recusada (nunca devolve duas vezes).
      expect(await provedor.devolver({ idPagamento: o.id, valorCentavos: 7_000, chave: novaReferencia() })).toMatchObject({ situacao: "recusada" });
      // A mesma chave noutro pagamento: erro.
      await expect(provedor.devolver({ idPagamento: "ORD01" + "A".repeat(24), valorCentavos: 7_000, chave })).rejects.toThrow(/outro pagamento/);
    });

    it("L10: a mesma chave de devolução pedida para um pagamento e depois para OUTRO: recusada, sem pedir nada à Mercado Pago", async () => {
      const ref = novaReferencia();
      await iniciar(ref, 1_100);
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      mp.liberarTerminal(OUTRO_TERMINAL);
      const ref2 = novaReferencia();
      await iniciar(ref2, 1_100);
      const o2 = ordemDe(ref2);
      await mp.evento(o2, "processed");
      const chave = novaReferencia();
      // A primeira tentativa não termina (devolução em andamento): o pedido fica gravado, a devolução não.
      mp.falhas.push({ status: 409, code: "refund_in_progress", caminho: "/refund" });
      await expect(provedor.devolver({ idPagamento: o.id, valorCentavos: 1_100, chave })).rejects.toMatchObject({ codigo: "refund_in_progress" });
      const antes = pedidosA(`/v1/orders/${o2.id}/refund`).length;
      await expect(provedor.devolver({ idPagamento: o2.id, valorCentavos: 1_100, chave })).rejects.toThrow(/outro pagamento/);
      expect(pedidosA(`/v1/orders/${o2.id}/refund`).length).toBe(antes);
      // Com a mesma chave no MESMO pagamento, continua (a tentativa de novo devolve).
      expect(await provedor.devolver({ idPagamento: o.id, valorCentavos: 1_100, chave })).toMatchObject({ chave, situacao: "devolvida" });
    });

    it("ordem que não foi aprovada: 409 cannot_refund_order → recusada; 'refund_in_progress' é erro para tentar depois", async () => {
      const ref = novaReferencia();
      await iniciar(ref, 1_500);
      const o = ordemDe(ref);
      expect(await provedor.devolver({ idPagamento: o.id, valorCentavos: 1_500, chave: novaReferencia() })).toMatchObject({ situacao: "recusada" });
      await mp.evento(o, "processed");
      mp.falhas.push({ status: 409, code: "refund_in_progress" });
      await expect(provedor.devolver({ idPagamento: o.id, valorCentavos: 1_500, chave: novaReferencia() })).rejects.toMatchObject({ codigo: "refund_in_progress" });
    });

    it("a devolução ainda processando aparece 'em_processamento' (nada se dá por devolvido sem a Mercado Pago dizer)", async () => {
      const ref = novaReferencia();
      await iniciar(ref, 1_800);
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      const chave = novaReferencia();
      const d = await provedor.devolver({ idPagamento: o.id, valorCentavos: 1_800, chave });
      o.refunds[0]!.status = "processing";
      expect(await provedor.consultarDevolucao(chave)).toEqual({ ...d, situacao: "em_processamento", devolvidaEm: null });
      o.refunds[0]!.status = "processed";
      expect(await provedor.consultarDevolucao(chave)).toEqual(d);
    });
  });

  describe("a configuração", () => {
    it("só com ERP_CARTAO_PRESENCIAL_PROVEDOR=mercado_pago_point; sem a credencial ou o segredo, ERRO claro com os nomes (nunca os valores)", () => {
      const env = { ERP_AMBIENTE: "homologacao", ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT };
      expect(() => provedorCartaoPresencialDoAmbiente(db, env)).toThrow(/sem ERP_MP_POINT_TOKEN:/);
      const segredoDeMentira = "segredo-do-aviso-de-mentira-1234";
      try {
        provedorCartaoPresencialDoAmbiente(db, { ...env, ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira });
        throw new Error("não recusou");
      } catch (e) {
        expect((e as Error).message).toMatch(/sem ERP_MP_POINT_TOKEN:/);
        expect((e as Error).message).not.toContain(segredoDeMentira);
      }
      expect(() => mercadoPagoPointDoAmbiente(db, { ERP_MP_POINT_TOKEN: "   ", ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira })).toThrow(/ERP_MP_POINT_TOKEN/);
      const ok = provedorCartaoPresencialDoAmbiente(db, { ...env, ERP_MP_POINT_TOKEN: "TEST-token-de-mentira-com-mais-de-20", ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira });
      expect(ok.motivo).toBe("ok");
      expect(ok.provedor?.nome).toBe(NOME_DO_MERCADO_PAGO_POINT);
      expect(ok.provedor?.simulacao).toBe(false);
      // Só com a credencial (o servidor do totem, o worker): cria e consulta, e recusa todo aviso (L4 da revisão).
      const soToken = provedorCartaoPresencialDoAmbiente(db, { ...env, ERP_MP_POINT_TOKEN: "TEST-token-de-mentira-com-mais-de-20" });
      expect(soToken.provedor?.nome).toBe(NOME_DO_MERCADO_PAGO_POINT);
      // Na produção também liga (é o adaptador real), e no treino nunca (só o simulador).
      expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT, ERP_MP_POINT_TOKEN: "TEST-token-de-mentira-com-mais-de-20", ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira }).provedor?.nome).toBe(NOME_DO_MERCADO_PAGO_POINT);
      expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "treino", ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT })).toEqual({ provedor: null, motivo: "treino_so_simulador" });
      // O padrão dos testes e do desenvolvimento continua o simulador.
      expect(provedorCartaoPresencialDoAmbiente(db, { NODE_ENV: "test" }).provedor?.simulacao).toBe(true);
      // Na partida (gestão): sem a Mercado Pago declarada, nada; declarada sem o cofre, o servidor não sobe.
      expect(() => conferirCartaoPresencialNaPartida({})).not.toThrow();
      expect(() => conferirCartaoPresencialNaPartida({ ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador" })).not.toThrow();
      expect(() => conferirCartaoPresencialNaPartida({ ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT })).toThrow(/ERP_MP_POINT_TOKEN e ERP_MP_POINT_SEGREDO_AVISO/);
      expect(() => conferirCartaoPresencialNaPartida({ ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT, ERP_MP_POINT_TOKEN: "curto", ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira })).toThrow(/formato/);
      expect(() => conferirCartaoPresencialNaPartida({ ERP_CARTAO_PRESENCIAL_PROVEDOR: NOME_DO_MERCADO_PAGO_POINT, ERP_MP_POINT_TOKEN: "TEST-token-de-mentira-com-mais-de-20", ERP_MP_POINT_SEGREDO_AVISO: segredoDeMentira })).not.toThrow();
      // Endereço da API fora de https: recusado (só o servidor falso local passa).
      expect(() => new ProvedorCartaoPresencialMercadoPago(db, { token: "TEST-token-de-mentira-com-mais-de-20", segredoDoAviso: segredoDeMentira, base: "http://api.mercadopago.com" })).toThrow(/https/);
    });

    it("sem o segredo do aviso (o servidor do totem e o worker): cria, consulta e cancela; todo aviso é recusado", async () => {
      const semSegredo = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, base: mp.base });
      const ref = novaReferencia();
      expect((await semSegredo.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 900, validadeSegundos: 60, descricao: "" })).situacao).toBe("aguardando");
      expect((await semSegredo.consultarCobranca(ref))?.situacao).toBe("aguardando");
      const o = ordemDe(ref);
      await mp.evento(o, "processed");
      expect(await semSegredo.conferirAviso(mp.ultimoAviso(o))).toEqual({ autentico: false, motivo: "sem_segredo_do_aviso" });
      expect(await provedor.conferirAviso(mp.ultimoAviso(o))).toMatchObject({ autentico: true });
    });

    it("o servidor do totem (papel erp_totem) inicia, consulta e cancela só pelas funções estreitas da 0165 (nota B4)", async () => {
      const totemDb = await bancoDoTotem(db);
      try {
        const peloTotem = new ProvedorCartaoPresencialMercadoPago(totemDb, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base });
        const ref = novaReferencia();
        expect(await peloTotem.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 1_200, validadeSegundos: 60, descricao: "Pedido do totem (teste)" })).toMatchObject({ situacao: "aguardando" });
        expect(await peloTotem.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: ref, valorCentavos: 1_200, validadeSegundos: 60, descricao: "Pedido do totem (teste)" })).toMatchObject({ situacao: "aguardando" });
        await expect(peloTotem.iniciarCobranca({ terminal: OUTRO_TERMINAL, referencia: novaReferencia(), valorCentavos: 1_200, validadeSegundos: 60, descricao: "" })).rejects.toBeInstanceOf(TerminalOcupado);
        expect(await peloTotem.consultarCobranca(ref)).toMatchObject({ situacao: "aguardando" });
        expect(await peloTotem.cancelarCobranca(ref)).toEqual({ situacao: "cancelado" });
        expect(await peloTotem.consultarCobranca(novaReferencia())).toBeNull();
        // A devolução e a busca pelo número da ordem não são do totem.
        await expect(peloTotem.devolver({ idPagamento: ordemDe(ref).id, valorCentavos: 1_200, chave: novaReferencia() })).rejects.toThrow(/permission denied|permissão negada/);
      } finally {
        await totemDb.destroy();
      }
    });

    it("o histórico não muda nem se apaga (RC-17); a loja e o totem não têm acesso às tabelas da 0165", async () => {
      const ref = novaReferencia();
      await iniciar(ref);
      await expect(sql`UPDATE cartao_presencial_mp_cobranca SET valor_centavos = 1 WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
      await expect(sql`DELETE FROM cartao_presencial_mp_ordem WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
      await expect(sql`INSERT INTO cartao_presencial_mp_ordem (referencia, order_id) VALUES (${ref}, ${"ORD01" + "B".repeat(24)})`.execute(db)).rejects.toThrow();
      const loja = await bancoDaLoja(db);
      const totem = await bancoDoTotem(db);
      try {
        for (const papel of [loja, totem])
          for (const t of ["cartao_presencial_mp_cobranca", "cartao_presencial_mp_ordem", "cartao_presencial_mp_devolucao"])
            await expect(sql`SELECT 1 FROM ${sql.table(t)} LIMIT 1`.execute(papel)).rejects.toThrow(/permission denied|permissão negada/);
      } finally {
        await loja.destroy();
        await totem.destroy();
      }
    });
  });
});
