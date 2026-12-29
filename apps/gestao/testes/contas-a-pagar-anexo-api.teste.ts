/**
 * Contas a pagar pela API (E30 PR 2; decisão 0079; revisão do PR 727, L3 e L4): lançar, anexar um PDF e uma foto e baixar
 * pela rota de verdade. O download vem como anexo (nunca aberto dentro da gestão), sem o navegador adivinhar o tipo, com a
 * política que não deixa nada rodar, o tipo certo e o nome com a extensão do que foi guardado. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { semear } from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { entrarPelaApi, req } from "./ajudas-da-api";

let db: Banco;

/** PNG liso gerado aqui (sem foto real), como no estoque-api.teste.ts. */
function png(w: number, h: number): Buffer {
  const crcTab = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTab[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.concat([Buffer.from(tipo), dados]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(dados.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const linha = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 90)]);
  const cru = Buffer.concat(Array.from({ length: h }, () => linha));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", ihdr), bloco("IDAT", deflateSync(cru)), bloco("IEND", Buffer.alloc(0))]);
}

let socio = "";
let gerente = "";
let contaId = 0;

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  socio = (await entrarPelaApi(db, "gerente.geral")).cookie;
  gerente = (await entrarPelaApi(db, "gerente")).cookie;
  const plano = (await (await r.verOPlanoDeContas(req("/api/financeiro/plano-de-contas", "GET", socio))).json()) as { grupos: { categorias: { id: number; chave: string | null }[] }[] };
  const energia = plano.grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const hoje = new Date().toISOString().slice(0, 10);
  const lancada = await r.lancarUmaContaAPagar(
    req("/api/financeiro/contas-a-pagar", "POST", socio, {
      chave: `api-anexo-${randomUUID()}`,
      categoriaId: energia,
      descricao: `Conta pela API ${randomUUID().slice(0, 6)}`,
      competencia: hoje.slice(0, 7),
      parcelas: [{ vencimento: hoje, valorCentavos: 1_234 }],
    }),
  );
  expect(lancada.status).toBe(201);
  contaId = ((await lancada.json()) as { id: number }).id;
});
afterAll(async () => {
  await db.destroy();
});

async function anexar(arquivo: Buffer, nome: string) {
  const resp = await r.anexarNaContaAPagarRota(req("/api/financeiro/contas-a-pagar/anexo", "POST", socio, { contaId, arquivo: arquivo.toString("base64"), nome }));
  expect(resp.status).toBe(201);
  return (await resp.json()) as { id: number; nome: string; tipo: string };
}

describe("contas a pagar: baixar o anexo pela rota", () => {
  it("PDF: como anexo, nosniff, CSP sandbox, application/pdf, o arquivo igual e o nome com .pdf (mesmo enviado como .html)", async () => {
    const pdf = Buffer.from(`%PDF-1.4\n% fictício ${randomUUID()}\n%%EOF\n`);
    const a = await anexar(pdf, "nota.html");
    expect([a.nome, a.tipo]).toEqual(["nota.pdf", "application/pdf"]);
    const resp = await r.baixarAnexoDaContaAPagar(req(`/api/financeiro/contas-a-pagar/anexo?id=${a.id}`, "GET", socio));
    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-type")).toBe("application/pdf");
    expect(resp.headers.get("x-content-type-options")).toBe("nosniff");
    expect(resp.headers.get("content-security-policy")).toContain("sandbox");
    expect(resp.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(resp.headers.get("content-disposition")).toMatch(/^attachment; filename="nota\.pdf"/);
    expect(resp.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.compare(Buffer.from(await resp.arrayBuffer()), pdf)).toBe(0);
  });

  it("foto: refeita em WebP, baixada como image/webp e o nome com .webp (enviada como .png)", async () => {
    const a = await anexar(png(400, 600), "boleto.png");
    expect(a.nome).toBe("boleto.webp");
    const resp = await r.baixarAnexoDaContaAPagar(req(`/api/financeiro/contas-a-pagar/anexo?id=${a.id}`, "GET", socio));
    expect(resp.headers.get("content-type")).toBe("image/webp");
    expect(resp.headers.get("content-disposition")).toMatch(/^attachment; filename="boleto\.webp"/);
    expect(Buffer.from(await resp.arrayBuffer()).subarray(8, 12).toString()).toBe("WEBP");
  });

  it("o gerente que não é sócio não baixa (403); número que não existe, 404", async () => {
    expect((await r.baixarAnexoDaContaAPagar(req("/api/financeiro/contas-a-pagar/anexo?id=1", "GET", gerente))).status).toBe(403);
    expect((await r.baixarAnexoDaContaAPagar(req("/api/financeiro/contas-a-pagar/anexo?id=999999999", "GET", socio))).status).toBe(404);
  });
});
