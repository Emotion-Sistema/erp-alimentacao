/**
 * Fotografia do servidor da loja (faxina, item 22): como o cookie é lido (o da mesa e o da conta) e quais ações da conta
 * existem, cada uma no seu limite. Contra PostgreSQL real, no papel da loja (erp_loja), só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { abrirPedido, chaveDoLimite, enviadorSimulado, gerarQrDaMesa } from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";
import * as mesa from "../src/servidor/mesa";

let db: Banco;
let lojaDb: Banco;
const BASE = "http://localhost:3001";

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  lojaDb = await bancoDaLoja(db);
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  conta.usarBuscadorDeCep(() => null);
  mesa.usarBanco(() => lojaDb);
  // O limite por IP só conta atrás do nosso proxy.
  vi.stubEnv("CONFIAR_PROXY", "1");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await lojaDb.destroy();
  await db.destroy();
});

/** O que vem no cabeçalho -> o valor lido ("S" = o segredo certo). O primeiro com o nome exato vale, mesmo vazio. */
const cookies = (nome: string): [string, string | null][] => [
  [`${nome}=S`, "S"],
  [`outro=1; ${nome}=S; mais=2`, "S"],
  [`  ${nome}=S  `, "S"],
  [`outro=1;${nome}=S`, "S"],
  [`x${nome}=errado; ${nome}2=errado; ${nome}=S`, "S"],
  [`${nome}=S; ${nome}=errado`, "S"],
  [`${nome}=errado; ${nome}=S`, "errado"],
  [`${nome}=a=b==`, "a=b=="],
  [`${nome}=; ${nome}=S`, null],
  [`${nome}`, null],
  [`${nome.toUpperCase()}=S`, null],
  [`x${nome}=S`, null],
  ["", null],
];

describe("o cookie do celular", () => {
  it.each(cookies("erp_cliente"))("conta: %j", (cabecalho, valor) => {
    expect(conta.lerCookieDoCliente(new Request(BASE, { headers: { cookie: cabecalho } }))).toBe(valor);
  });
  it("sem o cabeçalho: nenhum", () => expect(conta.lerCookieDoCliente(new Request(BASE))).toBeNull());

  it("mesa: só o cookie com o nome exato entra como o celular da comanda", async () => {
    const supervisor = await atorDoCargo(db, "supervisor");
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m9" });
    const aberto = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido p WHERE p.mesa = 'm9' AND p.unidade_id = ${supervisor.unidadeId} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db)).rows[0]!.n;
    if (!aberto) await abrirPedido(db, supervisor, { tipo: "mesa", mesa: "m9" });
    const ctx = { params: Promise.resolve({ codigo }) };
    const entrou = await mesa.entrar(new Request(`${BASE}/x`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "x-forwarded-for": "203.0.113.201" }, body: "{}" }), ctx);
    expect(entrou.status).toBe(200);
    const segredo = entrou.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
    for (const [cabecalho, valor] of cookies("erp_mesa")) {
      const r = await mesa.verMesa(new Request(`${BASE}/x`, { headers: { cookie: cabecalho.replaceAll("=S", `=${segredo}`), "x-forwarded-for": "203.0.113.202" } }), ctx);
      expect(r.status, cabecalho).toBe(200);
      expect(!!((await r.json()) as { eu: unknown }).eu, cabecalho).toBe(valor === "S");
    }
  });
});

const GRUPO_DE_CADA_ACAO: Record<string, string> = {
  codigo: "codigo",
  entrar: "entrar",
  dados: "mexer",
  guardar: "mexer",
  sair: "mexer",
  "sair-de-todos": "mexer",
  apagar: "mexer",
  funcionario: "funcionario",
  "funcionario-desligar": "mexer",
  convenio: "convenio",
  "convenio-desligar": "mexer",
  acompanhar: "mexer",
  "pedir-de-novo": "pedirDeNovo",
  "clube-entrar": "clube",
  "clube-endereco": "mexer",
  "clube-alergias": "mexer",
  "clube-ofertas": "mexer",
  "clube-sair": "mexer",
  "clube-cortesia": "mexer",
  "clube-codigo": "mexer",
  cep: "cep",
  copia: "copia",
  "clube-ofertas-ligar": "ofertasNoCelular",
  "clube-ofertas-parar": "ofertasNoCelular",
  "clube-ofertas-conferir": "conferirOfertas",
  "totem-previa": "totem",
  "totem-conectar": "totem",
  "totem-ver": "totemVer",
  "totem-sair": "totem",
  // A sobremesa guardada do pedido do totem (PR T2c): "Pode preparar a sobremesa".
  sobremesa: "totem",
};

describe("as ações da conta", () => {
  const agir = (acao: string, ip: string, origem = true) =>
    conta.agirNaConta(new Request(`${BASE}/api/loja/conta/x`, { method: "POST", headers: { host: "localhost:3001", "x-forwarded-for": ip, ...(origem ? { origin: BASE } : {}) }, body: "{}" }), {
      params: Promise.resolve({ acao }),
    });
  /** Os grupos em que este IP foi contado. */
  const contadoEm = async (ip: string) => {
    const grupos = Object.keys(conta.LIMITES_DA_CONTA);
    const chaves = grupos.map((g) => chaveDoLimite(`cliente:${g}:ip`, ip));
    const r = await sql<{ chave: string }>`SELECT DISTINCT chave FROM limite_publico WHERE chave = ANY(${chaves}::text[])`.execute(db);
    return r.rows.map((x) => grupos[chaves.indexOf(x.chave)]);
  };

  it("cada ação existe e conta só no limite do próprio grupo", async () => {
    const visto: Record<string, unknown> = {};
    for (const [n, acao] of Object.keys(GRUPO_DE_CADA_ACAO).entries()) {
      const ip = `198.18.22.${n + 1}`;
      const r = await agir(acao, ip);
      expect(r.status, acao).not.toBe(500);
      visto[acao] = (await contadoEm(ip)).join();
    }
    expect(visto).toEqual(GRUPO_DE_CADA_ACAO);
  });

  it("ação que não existe (nem as palavras internas da linguagem): 404, antes da origem e sem contar em limite nenhum", async () => {
    const ip = "198.18.23.1";
    for (const acao of ["nao-existe", "", "CODIGO", "codigo ", "toString", "constructor", "hasOwnProperty", "__proto__", "0", "length"]) {
      const r = await agir(acao, ip, false);
      expect(r.status, acao).toBe(404);
      expect(await r.json(), acao).toEqual({ erro: "nao_encontrado", mensagem: "Não encontrado." });
    }
    expect(await contadoEm(ip)).toEqual([]);
  });
});
