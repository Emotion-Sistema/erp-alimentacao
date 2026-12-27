/**
 * A rota PÚBLICA do aviso do cartão presencial do totem (decisão 0066, H250 a H259): `/api/cartao-presencial/aviso/[provedor]`,
 * com o adaptador da Mercado Pago Point de verdade, o PostgreSQL de verdade e o servidor da Mercado Pago FALSO, local (nada
 * sai da máquina; credencial e segredo sorteados pelo falso). O tratador do motor (T5-2a) entra como dublê, que só registra o
 * que recebeu e devolve o que o provedor conferiu. Cobre: só o provedor ligado; os parâmetros da URL (`data.id`) chegam ao
 * provedor; assinatura válida 200 e inválida 401, sem nada interno; corpo grande demais 413; muitas requisições 429; a
 * resposta antes do prazo; erro do provedor 500 sem detalhe. Só dados fictícios.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { ProvedorCartaoPresencialMercadoPago, tratarAvisoCartaoPresencial, type AvisoRecebido, type ProvedorCartaoPresencial } from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { MercadoPagoPointFalso } from "../../../packages/dominio/testes/mercado-pago-point-falso";
import { novaReferencia } from "../../../packages/dominio/testes/contrato-cartao-presencial";
import { BASE } from "./ajudas-da-api";

let db: Banco;
const mp = new MercadoPagoPointFalso();
let provedor: ProvedorCartaoPresencialMercadoPago;
const TERMINAL = "NEWLAND_N950__SBX0000009";
const recebidos: AvisoRecebido[] = [];

/** O que a Mercado Pago mandaria pela rede: a URL com `?data.id=...&type=order`, os cabeçalhos e o corpo. */
function pelaRede(aviso: AvisoRecebido, nome = "mercado_pago_point", extra: Record<string, string> = {}) {
  const q = new URLSearchParams(aviso.parametros ?? {}).toString();
  return r.receberAvisoCartaoPresencial(
    new Request(`${BASE}/api/cartao-presencial/aviso/${nome}${q ? `?${q}` : ""}`, { method: "POST", headers: { ...aviso.cabecalhos, ...extra }, body: aviso.corpo }),
    { provedor: nome },
  );
}

async function aprovada() {
  const ref = novaReferencia();
  await provedor.iniciarCobranca({ terminal: TERMINAL, referencia: ref, valorCentavos: 2_500, validadeSegundos: 60, descricao: "Pedido do totem (teste)" });
  const o = mp.ordemDa(ref);
  await mp.evento(o, "processed");
  return { ref, o, aviso: mp.ultimoAviso(o) };
}

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await mp.ligar();
  provedor = new ProvedorCartaoPresencialMercadoPago(db, { token: mp.token, segredoDoAviso: mp.segredo, base: mp.base });
  r.usarProvedorCartaoPresencial(() => provedor);
  // O dublê do motor: guarda o aviso e devolve o que o provedor conferiu (o motor de verdade consulta e grava; T5-2a).
  r.usarTratadorDoAvisoPresencial(async (_db, p, aviso) => {
    recebidos.push(aviso);
    return { autentico: (await p.conferirAviso(aviso)).autentico };
  });
});
afterAll(async () => {
  r.usarProvedorCartaoPresencial(() => null);
  await mp.desligar();
  await db.destroy();
});
beforeEach(() => {
  recebidos.length = 0;
  mp.liberarTerminal(TERMINAL);
});

describe("a rota do aviso do cartão presencial (Mercado Pago Point)", () => {
  it("aviso autêntico: 200 {ok:true}; o provedor recebe o data.id da URL, os cabeçalhos e o corpo como vieram", async () => {
    const { o, aviso } = await aprovada();
    const resp = await pelaRede(aviso);
    expect(resp.status).toBe(200);
    expect(await resp.text()).toBe('{"ok":true}');
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]!.parametros).toEqual({ "data.id": o.id, type: "order" });
    expect(recebidos[0]!.corpo).toBe(aviso.corpo);
    expect(recebidos[0]!.cabecalhos["x-signature"]).toBe(aviso.cabecalhos["x-signature"]);
    // Cookie e Authorization nunca passam adiante.
    await pelaRede(aviso, "mercado_pago_point", { cookie: "erp_sessao=x", authorization: "Bearer y" });
    expect(recebidos[1]!.cabecalhos.cookie).toBeUndefined();
    expect(recebidos[1]!.cabecalhos.authorization).toBeUndefined();
    // Aviso repetido: 200 de novo (nada muda; o motor vê "igual").
    expect((await pelaRede(aviso)).status).toBe(200);
  });

  it("assinatura inválida, sem data.id ou velha: 401 {erro:'recusado'}, sem dizer o porquê", async () => {
    const { o, aviso } = await aprovada();
    const casos: AvisoRecebido[] = [
      // Um dígito da assinatura trocado (sempre por outro: "0" vira "1" e o resto vira "0").
      { ...aviso, cabecalhos: { ...aviso.cabecalhos, "x-signature": aviso.cabecalhos["x-signature"]!.replace(/v1=(.)/, (_, d: string) => `v1=${d === "0" ? "1" : "0"}`) } },
      { ...aviso, parametros: {} },
      mp.assinar(o, Date.now() / 1000 - 3_600),
      { corpo: "{}", cabecalhos: {} },
    ];
    for (const a of casos) {
      const resp = await pelaRede(a);
      expect(resp.status).toBe(401);
      expect(await resp.text()).toBe('{"erro":"recusado"}');
    }
  });

  it("só o provedor ligado: outro nome no endereço (ou nenhum provedor) é 404, sem dizer por quê", async () => {
    const { aviso } = await aprovada();
    const resp = await pelaRede(aviso, "simulador_cartao_presencial");
    expect(resp.status).toBe(404);
    expect(await resp.text()).toBe('{"erro":"nao_encontrado"}');
    r.usarProvedorCartaoPresencial(() => null);
    try {
      expect((await pelaRede(aviso)).status).toBe(404);
    } finally {
      r.usarProvedorCartaoPresencial(() => provedor);
    }
    expect(recebidos).toHaveLength(0);
  });

  it("corpo grande demais: 413; corpo que nem é texto: 400", async () => {
    const grande = "x".repeat(r.AVISO_CARTAO_PRESENCIAL_BYTES + 1);
    const resp = await pelaRede({ corpo: grande, cabecalhos: {}, parametros: {} });
    expect(resp.status).toBe(413);
    expect(await resp.text()).toBe('{"erro":"recusado"}');
    const binario = await r.receberAvisoCartaoPresencial(new Request(`${BASE}/api/cartao-presencial/aviso/mercado_pago_point`, { method: "POST", body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) }), { provedor: "mercado_pago_point" });
    expect(binario.status).toBe(400);
  });

  it("a Mercado Pago falha na consulta: 500 {erro:'interno'} (ela manda de novo), sem nada do erro na resposta", async () => {
    const { aviso } = await aprovada();
    mp.falhas.push({ status: 500, code: "internal_server_error" });
    const resp = await pelaRede(aviso);
    expect(resp.status).toBe(500);
    expect(await resp.text()).toBe('{"erro":"interno"}');
    expect((await pelaRede(aviso)).status).toBe(200);
  });

  it("responde antes do prazo: o tratador que demora demais vira 500 em até PRAZO_DA_RESPOSTA_MS (bem antes dos 22 s)", { timeout: 30_000 }, async () => {
    const { aviso } = await aprovada();
    let soltar: () => void = () => undefined;
    r.usarTratadorDoAvisoPresencial(() => new Promise((ok) => (soltar = () => ok({ autentico: true }))));
    try {
      const inicio = Date.now();
      const resp = await pelaRede(aviso);
      const levou = Date.now() - inicio;
      expect(resp.status).toBe(500);
      expect(levou).toBeGreaterThanOrEqual(r.PRAZO_DA_RESPOSTA_MS - 50);
      expect(levou).toBeLessThan(r.PRAZO_DA_RESPOSTA_MS + 2_000);
      expect(r.PRAZO_DA_RESPOSTA_MS).toBeLessThanOrEqual(15_000);
    } finally {
      soltar();
      r.usarTratadorDoAvisoPresencial(async (_db, p: ProvedorCartaoPresencial, a) => {
        recebidos.push(a);
        return { autentico: (await p.conferirAviso(a)).autentico };
      });
    }
  });

  it("com o tratador do motor de verdade (T5-2a): autêntico 200; recusado 401 e registrado (pix_aviso), sem efeito", async () => {
    r.usarTratadorDoAvisoPresencial((banco, p, a) => tratarAvisoCartaoPresencial(banco, p, a));
    try {
      const { aviso } = await aprovada();
      // A ordem é da Mercado Pago falsa, mas não de um pedido do totem: autêntica e sem nada a mudar.
      expect((await pelaRede(aviso)).status).toBe(200);
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_aviso WHERE provedor = 'mercado_pago_point' AND NOT autentico`.execute(db)).rows[0]!.n;
      expect((await pelaRede({ ...aviso, cabecalhos: {} })).status).toBe(401);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_aviso WHERE provedor = 'mercado_pago_point' AND NOT autentico`.execute(db)).rows[0]!.n).toBe(antes + 1);
    } finally {
      r.usarTratadorDoAvisoPresencial(async (_db, p: ProvedorCartaoPresencial, a) => {
        recebidos.push(a);
        return { autentico: (await p.conferirAviso(a)).autentico };
      });
    }
  });

  it("muitas requisições do mesmo endereço: 429 (outro endereço continua)", async () => {
    process.env.CONFIAR_PROXY = "1";
    try {
      const lixo: AvisoRecebido = { corpo: "{}", cabecalhos: { "x-forwarded-for": "203.0.113.88" } };
      let barrado = 0;
      let passou = 0;
      for (let i = 0; i < 2 * r.AVISOS_CARTAO_PRESENCIAL_POR_MINUTO_POR_ENDERECO + 5 && barrado === 0; i++) {
        const resp = await pelaRede(lixo);
        if (resp.status === 429) {
          barrado++;
          expect(await resp.text()).toBe('{"erro":"muitas_requisicoes"}');
        } else passou++;
      }
      expect(barrado).toBe(1);
      expect(passou).toBeGreaterThanOrEqual(r.AVISOS_CARTAO_PRESENCIAL_POR_MINUTO_POR_ENDERECO);
      expect((await pelaRede({ corpo: "{}", cabecalhos: { "x-forwarded-for": "198.51.100.19" } })).status).toBe(401);
    } finally {
      delete process.env.CONFIAR_PROXY;
    }
  });
});
