/**
 * API das ofertas do Clube (decisão 0072, parte 6b; migração 0108): "Receber ofertas neste celular" na conta e o "Não quero mais
 * ofertas" da notificação. Contra PostgreSQL real, com o papel da loja (`erp_loja`). Só dados fictícios.
 */
import { createECDH, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Banco } from "@erp/banco";
import {
  OFERTAS_SO_PARA_QUEM_ACEITOU,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  buscadorSimulado,
  cpfFicticio,
  enviadorSimulado,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, naMesmaJanela, prepararDados, telefoneDeTeste } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";
import * as online from "../src/servidor/loja-online";
import { aparelhoFalso } from "../../../packages/dominio/testes/servidor-de-push-falso";

let db: Banco;
let lojaDb: Banco;
let socio: Ator;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const ENDERECO = { rua: "Rua da API", numero: "10", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const proxyAntes = process.env.CONFIAR_PROXY;
const chaveAntes = process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  lojaDb = await bancoDaLoja(db);
  conta.usarBanco(() => lojaDb);
  online.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  conta.usarBuscadorDeCep(() => buscadorSimulado);
  socio = await atorDoCargo(db, "gerente_geral");
  await salvarRegrasDoClube(db, socio, { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, horarios: TODO_DIA });
  // Atrás do nosso proxy: a loja usa o IP do cabeçalho (limite por IP).
  process.env.CONFIAR_PROXY = "1";
  // Uma chave pública de mentira (gerada na hora): com ela, "Receber ofertas neste celular" fica disponível.
  const e = createECDH("prime256v1");
  e.generateKeys();
  process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = e.getPublicKey().toString("base64url");
});
afterAll(async () => {
  if (chaveAntes === undefined) delete process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;
  else process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = chaveAntes;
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

/** Uma conta pela API, com o telefone dado ou um único (a entrada no Clube compara o telefone, H44). */
async function entrarPelaApi(telefone = telefoneDeTeste()): Promise<string> {
  const email = `ofertas.api.${s}.${++n}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Cliente Clube API", telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
/** O cadastro do Clube com um endereço único (o complemento), para não bater com outras contas do Clube (H44). */
const cadastro = (cpf = cpfFicticio(), extra: Record<string, unknown> = {}) => ({
  cpf,
  nascimento: "1985-07-01",
  cep: "36010-010",
  endereco: { ...ENDERECO, complemento: complementoDeTeste() },
  aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ofertas: VERSAO_DO_ACEITE_DAS_OFERTAS },
  ...extra,
});

const parar = (opcoes: Parameters<typeof req>[1]) => online.pararOfertasPeloAviso(req("/api/loja/ofertas/parar", opcoes));

describe("as ofertas do Clube neste celular e o descadastro (parte 6b da 0072)", () => {
  it("ligar, conferir e parar: Origin obrigatório, só a conta logada e só membro com ofertas; nenhum dado do aparelho na resposta", async () => {
    const a = aparelhoFalso();
    expect((await agir("clube-ofertas-ligar", { corpo: a.inscricao })).status).toBe(401);
    const comum = await entrarPelaApi();
    const nao = await agir("clube-ofertas-ligar", { cookie: comum, corpo: a.inscricao });
    expect([nao.status, (await nao.json()).mensagem]).toEqual([409, OFERTAS_SO_PARA_QUEM_ACEITOU]);
    const cookie = await entrarPelaApi();
    expect((await agir("clube-entrar", { cookie, corpo: cadastro() })).status).toBe(200);
    expect((await agir("clube-ofertas-ligar", { cookie, corpo: a.inscricao, origem: null })).status).toBe(403);
    expect((await agir("clube-ofertas-ligar", { cookie, corpo: a.inscricao, origem: "https://golpe.exemplo.com" })).status).toBe(403);
    expect((await agir("clube-ofertas-ligar", { cookie, corpo: { ...a.inscricao, endpoint: "https://interno.exemplo/x" } })).status).toBe(400);
    const r = await agir("clube-ofertas-ligar", { cookie, corpo: a.inscricao });
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(Object.keys(corpo)).toEqual(["ref"]);
    expect(JSON.stringify(corpo)).not.toContain(a.inscricao.keys.p256dh);
    expect(await (await agir("clube-ofertas-conferir", { cookie, corpo: { endpoint: a.inscricao.endpoint } })).json()).toEqual({ ligadas: true });
    expect(await (await agir("clube-ofertas-conferir", { cookie: comum, corpo: { endpoint: a.inscricao.endpoint } })).json()).toEqual({ ligadas: false });
    expect((await agir("clube-ofertas-parar", { cookie, corpo: { endpoint: a.inscricao.endpoint } })).status).toBe(200);
    expect(await (await agir("clube-ofertas-conferir", { cookie, corpo: { endpoint: a.inscricao.endpoint } })).json()).toEqual({ ligadas: false });
    expect((await agir("clube-ofertas-parar", { cookie, corpo: { endpoint: a.inscricao.endpoint, extra: 1 } })).status).toBe(400);
    // Sem a chave pública neste servidor (avisos desligados): não liga.
    const antes = process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;
    delete process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;
    try {
      expect((await agir("clube-ofertas-ligar", { cookie, corpo: aparelhoFalso().inscricao })).status).toBe(409);
    } finally {
      process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = antes;
    }
  });

  it("'Não quero mais ofertas' (POST /api/loja/ofertas/parar): Origin obrigatório; a mesma resposta para código certo, errado ou fora do formato; corpo estrito", async () => {
    expect((await parar({ corpo: { codigo: "a".repeat(64) }, origem: null })).status).toBe(403);
    expect((await parar({ corpo: { codigo: "a".repeat(64) }, origem: "https://golpe.exemplo.com" })).status).toBe(403);
    for (const codigo of ["a".repeat(64), "x", "../../conta"]) {
      const r = await parar({ corpo: { codigo } });
      expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    expect((await parar({ corpo: { codigo: "a".repeat(64), conta: 1 } })).status).toBe(400);
    expect((await parar({ cru: "{quebrado" })).status).toBe(400);
  });

  it("limite: 30 por minuto por IP no descadastro", async () => {
    // Janela fixa (o minuto do relógio do banco): se a rajada atravessasse a virada, o 31º passaria (como no CEP do Clube,
    // CI do PR 431). Numa janela só, com um IP novo a cada vez.
    let k = n;
    const ultimo = await naMesmaJanela(db, ["minuto"], async () => {
      const ip = `198.18.9.${(++k % 250) + 1}`;
      for (let i = 0; i < 30; i++) expect((await parar({ ip, corpo: { codigo: "b".repeat(64) } })).status, `pedido ${i + 1}`).toBe(200);
      return (await parar({ ip, corpo: { codigo: "b".repeat(64) } })).status;
    });
    expect(ultimo).toBe(429);
  });
});
