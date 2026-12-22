/**
 * API pública do Clube E-MOTION na conta (decisão 0072, parte 1; skill pagina-publica). Contra PostgreSQL real, pelo papel
 * da loja (`erp_loja`), só dados fictícios: Origin obrigatório nos POST, o CPF só mascarado (nunca o resumo nem o cifrado),
 * o Clube só para o próprio aparelho, a busca do CEP só com conta logada e com limite por IP, erros sem detalhe técnico.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  buscadorSimulado,
  cpfFicticio,
  CPF_EM_OUTRA_CONTA,
  enviadorSimulado,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";

let db: Banco;
let lojaDb: Banco;
let socio: Ator;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const ENDERECO = { rua: "Rua da API", numero: "10", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const proxyAntes = process.env.CONFIAR_PROXY;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  lojaDb = await bancoDaLoja(db);
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  conta.usarBuscadorDeCep(() => buscadorSimulado);
  socio = await atorDoCargo(db, "gerente_geral");
  await salvarRegrasDoClube(db, socio, { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, horarios: TODO_DIA });
  // Atrás do nosso proxy: a loja usa o IP do cabeçalho (limite por IP).
  process.env.CONFIAR_PROXY = "1";
});
afterAll(async () => {
  if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
  else process.env.CONFIAR_PROXY = proxyAntes;
  await salvarRegrasDoClube(db, socio, { ligado: false, descontoPb: 1000, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, horarios: TODO_DIA });
  await lojaDb.destroy();
  await db.destroy();
});

const ipNovo = () => `192.0.2.${(++n % 250) + 1}`;
function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; cookie?: string; origem?: string | null; ip?: string; cru?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001", "x-forwarded-for": opcoes.ip ?? ipNovo() };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined || opcoes.cru !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.cru ?? (opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo)) });
}
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });

async function entrarPelaApi(): Promise<string> {
  const email = `clube.api.${s}.${++n}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Cliente Clube API", telefone: "32999992222", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const cadastro = (cpf = cpfFicticio()) => ({ cpf, nascimento: "1985-07-01", cep: "36010-010", endereco: ENDERECO, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } });

describe("API do Clube na conta", () => {
  it("Origin obrigatório: sem ele ou de outro site, 403 e nada gravado", async () => {
    const cookie = await entrarPelaApi();
    expect((await agir("clube-entrar", { cookie, corpo: cadastro(), origem: null })).status).toBe(403);
    expect((await agir("clube-entrar", { cookie, corpo: cadastro(), origem: "https://golpe.exemplo.com" })).status).toBe(403);
    const v = await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }))).json();
    expect(v.conta.clube.membro).toBeNull();
  });

  it("entrar: o CPF só mascarado; nunca o resumo, o cifrado nem número interno; o Clube só aparece para o próprio aparelho", async () => {
    const cookie = await entrarPelaApi();
    const cpf = cpfFicticio();
    const r = await agir("clube-entrar", { cookie, corpo: cadastro(cpf) });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const texto = await r.text();
    const corpo = JSON.parse(texto);
    expect(corpo.membro.cpf).toBe(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
    expect(Object.keys(corpo.membro).sort()).toEqual(["alergias", "cep", "cpf", "endereco", "entrouEm", "nascimento", "ofertas"]);
    const guardado = (await sql<{ r: string; c: string; conta: number }>`SELECT cpf_resumo AS r, cpf_cifrado AS c, conta_id AS conta FROM clube_membro_dados ORDER BY atualizado_em DESC LIMIT 1`.execute(db)).rows[0]!;
    for (const proibido of [cpf, guardado.r, guardado.c, "resumo", "cifrado", "conta_id", "versao_id"]) expect(texto, proibido).not.toContain(proibido);
    // Pela conta: o mesmo, só para este aparelho.
    const v = await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }))).json();
    expect(v.conta.clube).toMatchObject({ aberto: true, desconto: "5% no app", buscaDeCep: true, membro: { cpf: corpo.membro.cpf } });
    expect((await (await conta.verConta(req("/api/loja/conta", { metodo: "GET" }))).json()).conta).toBeNull();
    // O mesmo CPF por outra conta: 409 com a frase, sem detalhe técnico.
    const outro = await entrarPelaApi();
    const e = await agir("clube-entrar", { cookie: outro, corpo: cadastro(cpf) });
    expect([e.status, await e.json()]).toEqual([409, { erro: "conflito", mensagem: CPF_EM_OUTRA_CONTA }]);
    // Sair pela API.
    const sair = await agir("clube-sair", { cookie, corpo: { confirmar: true } });
    expect([sair.status, (await sair.json()).membro]).toEqual([200, null]);
  });

  it("sem conta logada: 401 em todas as ações do Clube e no CEP", async () => {
    for (const acao of ["clube-entrar", "clube-endereco", "clube-alergias", "clube-ofertas", "clube-sair", "cep"]) {
      const corpo = acao === "cep" ? { cep: "36010010" } : acao === "clube-entrar" ? cadastro() : acao === "clube-sair" ? { confirmar: true } : acao === "clube-ofertas" ? { ofertas: false } : acao === "clube-alergias" ? { alergias: null } : { cep: "36010010", endereco: ENDERECO };
      expect((await agir(acao, { corpo })).status, acao).toBe(401);
    }
  });

  it("CEP: só logado; achou, não achou, corpo inválido; sem detalhe técnico", async () => {
    const cookie = await entrarPelaApi();
    const r = await agir("cep", { cookie, corpo: { cep: "36010-123" } });
    expect([r.status, await r.json()]).toEqual([200, { cep: "36010123", rua: "Rua do Teste", bairro: "Bairro 123", cidade: "Juiz de Fora", uf: "MG" }]);
    const nao = await agir("cep", { cookie, corpo: { cep: "01001000" } });
    expect(nao.status).toBe(404);
    expect((await agir("cep", { cookie, cru: "{quebrado" })).status).toBe(400);
    const grande = await agir("cep", { cookie, cru: JSON.stringify({ cep: "1".repeat(30_000) }) });
    expect([grande.status, (await grande.json()).mensagem]).toEqual([400, "Pedido grande demais."]);
    expect((await agir("clube-desconhecida", { cookie, corpo: {} })).status).toBe(404);
  });

  it("CEP: limite por IP e por aparelho por minuto (30)", async () => {
    const cookie = await entrarPelaApi();
    const ip = `198.18.0.${(n % 250) + 1}`;
    for (let i = 0; i < 30; i++) expect((await agir("cep", { cookie, ip, corpo: { cep: "36010010" } })).status, `pedido ${i + 1}`).toBe(200);
    // O 31º do mesmo IP (mesmo com outra conta): 429.
    expect((await agir("cep", { cookie: await entrarPelaApi(), ip, corpo: { cep: "36010010" } })).status).toBe(429);
    // O mesmo aparelho de outro IP também para (30 por aparelho); outro aparelho de outro IP continua.
    expect((await agir("cep", { cookie, corpo: { cep: "36010010" } })).status).toBe(429);
    expect((await agir("cep", { cookie: await entrarPelaApi(), corpo: { cep: "36010010" } })).status).toBe(200);
  });
});
