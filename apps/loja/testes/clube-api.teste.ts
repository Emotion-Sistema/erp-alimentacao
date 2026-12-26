/**
 * API pública do Clube E-MOTION na conta (decisão 0072, parte 1; skill pagina-publica). Contra PostgreSQL real, pelo papel
 * da loja (`erp_loja`), só dados fictícios: Origin obrigatório nos POST, o CPF só mascarado (nunca o resumo nem o cifrado),
 * o Clube só para o próprio aparelho, a busca do CEP só com conta logada e com limite por IP, erros sem detalhe técnico.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CORTESIA_JA_PEDIDA,
  buscadorSimulado,
  cpfFicticio,
  ENTRADA_PARA_CONFERIR,
  enviadorSimulado,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, naMesmaJanela, pedidoPagoDeTeste, prepararDados, telefoneDeTeste } from "../../../packages/dominio/testes/apoio";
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
// IPs só destes testes de limite (cada rajada, um novo: a contagem começa do zero mesmo se a rajada precisar repetir).
let m = 0;
const ipDoCep = () => `198.18.0.${(++m % 250) + 1}`;
const ipDaCopia = () => `198.18.1.${(++m % 250) + 1}`;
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
  const email = `clube.api.${s}.${++n}@exemplo.com`;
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
  aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE },
  ...extra,
});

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
    // O mesmo CPF por outra conta: 409 com a frase única da conferência (H44), sem detalhe técnico.
    const outro = await entrarPelaApi();
    const e = await agir("clube-entrar", { cookie: outro, corpo: cadastro(cpf) });
    expect([e.status, await e.json()]).toEqual([409, { erro: "conflito", mensagem: ENTRADA_PARA_CONFERIR }]);
    // Sair pela API.
    const sair = await agir("clube-sair", { cookie, corpo: { confirmar: true } });
    expect([sair.status, (await sair.json()).membro]).toEqual([200, null]);
  });

  it("entrada para conferir (H44): a mesma resposta HTTP para o CPF, para dois dados iguais e para a entrada já esperando; a conta mostra só a espera", async () => {
    const telefone = telefoneDeTeste();
    const dono = await entrarPelaApi(telefone);
    const cpf = cpfFicticio();
    const dados = cadastro(cpf, { nascimento: "1979-11-30" });
    expect((await agir("clube-entrar", { cookie: dono, corpo: dados })).status).toBe(200);
    const resposta = async (r: Response) => ({ status: r.status, corpo: await r.text(), tipo: r.headers.get("content-type"), cache: r.headers.get("cache-control"), cookie: r.headers.get("set-cookie") });
    const porCpf = await entrarPelaApi();
    const r1 = await resposta(await agir("clube-entrar", { cookie: porCpf, corpo: cadastro(cpf) }));
    const porPar = await entrarPelaApi(telefone);
    const r2 = await resposta(await agir("clube-entrar", { cookie: porPar, corpo: cadastro(cpfFicticio(), { nascimento: "1979-11-30" }) }));
    const r3 = await resposta(await agir("clube-entrar", { cookie: porCpf, corpo: cadastro() }));
    expect(r1).toEqual({ status: 409, corpo: JSON.stringify({ erro: "conflito", mensagem: ENTRADA_PARA_CONFERIR }), tipo: expect.stringContaining("application/json"), cache: "no-store", cookie: null });
    expect(r2).toEqual(r1);
    expect(r3).toEqual(r1);
    // A conta mostra a espera; nada da outra pessoa nem do que bateu.
    const v = await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie: porPar }))).json();
    expect(v.conta.clube).toMatchObject({ membro: null, conferencia: true });
    // (O telefone é o da própria conta, igual de propósito; o CPF e o endereço da outra pessoa, não.)
    for (const proibido of [cpf, "1979-11-30", (dados.endereco as { complemento: string }).complemento, "criterio", "batida"]) expect(JSON.stringify(v), proibido).not.toContain(proibido);
  });

  it("a cortesia de aniversário (H73): Origin obrigatório; corpo vazio; fora da semana e a segunda vez recusadas com 409; a conta mostra a cortesia", async () => {
    const hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'MM-DD') AS d`.execute(db)).rows[0]!.d;
    await sql`UPDATE clube_presente SET ligado = true, beneficio = 'pontos', valor = 15 WHERE tipo = 'aniversario'`.execute(db);
    try {
      const cookie = await entrarPelaApi();
      expect((await agir("clube-entrar", { cookie, corpo: cadastro(cpfFicticio(), { nascimento: `1980-${hoje}` }) })).status).toBe(200);
      // 1 pedido pago (a regra da 0137): a conta do cookie, pelo resumo da sessão (só no banco de teste).
      const contaDoCookie = (await sql<{ c: number }>`SELECT conta_id AS c FROM cliente_sessao WHERE resumo = sha256(convert_to(${cookie.split("=")[1]!}, 'UTF8'))`.execute(db)).rows[0]!.c;
      await pedidoPagoDeTeste(db, contaDoCookie);
      const v = await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }))).json();
      expect(v.conta.clube.cortesia).toMatchObject({ pontos: 15 });
      expect((await agir("clube-cortesia", { cookie, corpo: {}, origem: null })).status).toBe(403);
      // Sem a forma de receber (revisão do PR 398, item 1): o corpo é vazio; qualquer campo é recusado.
      expect((await agir("clube-cortesia", { cookie, corpo: { receber: "retirada" } })).status).toBe(400);
      const ok = await agir("clube-cortesia", { cookie, corpo: {} });
      expect(ok.status).toBe(200);
      const corpo = await ok.json();
      expect([corpo.cortesia, corpo.pontos.saldo]).toEqual([null, 15]);
      const deNovo = await agir("clube-cortesia", { cookie, corpo: {} });
      expect([deNovo.status, (await deNovo.json()).mensagem]).toEqual([409, CORTESIA_JA_PEDIDA]);
      const fora = await entrarPelaApi();
      const longe = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + 100, 'MM-DD') AS d`.execute(db)).rows[0]!.d;
      expect((await agir("clube-entrar", { cookie: fora, corpo: cadastro(cpfFicticio(), { nascimento: `1980-${longe === "02-29" ? "03-01" : longe}` }) })).status).toBe(200);
      const r = await agir("clube-cortesia", { cookie: fora, corpo: {} });
      expect(r.status).toBe(409);
    } finally {
      await sql`UPDATE clube_presente SET ligado = false WHERE tipo = 'aniversario'`.execute(db);
    }
  });

  it("sem conta logada: 401 em todas as ações do Clube e no CEP", async () => {
    for (const acao of ["clube-entrar", "clube-endereco", "clube-alergias", "clube-ofertas", "clube-sair", "clube-cortesia", "clube-codigo", "cep", "copia"]) {
      const corpo =
        acao === "cep" ? { cep: "36010010" } : acao === "clube-entrar" ? cadastro() : acao === "clube-sair" ? { confirmar: true } : acao === "clube-ofertas" ? { ofertas: false } : acao === "clube-alergias" ? { alergias: null } : acao === "clube-cortesia" || acao === "copia" || acao === "clube-codigo" ? {} : { cep: "36010010", endereco: ENDERECO };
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
    // O limite conta por minuto do relógio do banco (janela fixa): se a rajada atravessa a virada, a contagem recomeça e o
    // 31º passa (falhou assim no CI do PR 431, às 12:40:00 UTC; reproduzido com a virada entre o 15º e o 16º pedido). Por
    // isso a rajada fica numa janela só e começa do zero a cada vez (aparelho e IP novos).
    const [doIp, doAparelho, outro] = await naMesmaJanela(db, ["minuto"], async () => {
      const cookie = await entrarPelaApi();
      const ip = ipDoCep();
      for (let i = 0; i < 30; i++) expect((await agir("cep", { cookie, ip, corpo: { cep: "36010010" } })).status, `pedido ${i + 1}`).toBe(200);
      // O 31º do mesmo IP (mesmo com outra conta), o mesmo aparelho de outro IP (30 por aparelho) e outro aparelho de outro IP.
      return [
        (await agir("cep", { cookie: await entrarPelaApi(), ip, corpo: { cep: "36010010" } })).status,
        (await agir("cep", { cookie, corpo: { cep: "36010010" } })).status,
        (await agir("cep", { cookie: await entrarPelaApi(), corpo: { cep: "36010010" } })).status,
      ];
    });
    expect([doIp, doAparelho, outro]).toEqual([429, 429, 200]);
  });

  it("cópia dos dados (H24): Origin obrigatório, só a própria conta, CPF completo, como anexo e sem guardar; limite por IP e aparelho (5 por minuto)", async () => {
    const cookie = await entrarPelaApi();
    const cpf = cpfFicticio();
    expect((await agir("clube-entrar", { cookie, corpo: cadastro(cpf) })).status).toBe(200);
    expect((await agir("copia", { cookie, corpo: {}, origem: null })).status).toBe(403);
    expect((await agir("copia", { cookie, corpo: {}, origem: "https://golpe.exemplo.com" })).status).toBe(403);
    expect((await agir("copia", { cookie, corpo: { conta: 1 } })).status).toBe(400);
    const ip = ipDaCopia();
    const r = await agir("copia", { cookie, ip, corpo: {} });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="meus-dados-emotion.json"');
    const corpo = await r.json();
    expect(corpo.clube.cadastro.cpf).toBe(`${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`);
    // Por minuto: 5 por IP (a sexta do mesmo IP, mesmo de outra conta, para) e 5 por aparelho (a conta tem 3 por hora no domínio).
    // Janela fixa (o minuto do relógio do banco): se a virada caísse no meio, a sexta passaria. A rajada fica numa janela só,
    // com um IP novo a cada vez.
    const sexta = await naMesmaJanela(db, ["minuto"], async () => {
      const outroIp = ipDaCopia();
      for (let i = 0; i < 5; i++) expect((await agir("copia", { ip: outroIp, corpo: {} })).status, `sem conta ${i + 1}`).toBe(401);
      return (await agir("copia", { cookie: await entrarPelaApi(), ip: outroIp, corpo: {} })).status;
    });
    expect(sexta).toBe(429);
  });

  it("código do Clube para a comanda (parte 5b): Origin, só membro, 6 números, corpo estrito, sem guardar o código", async () => {
    const cookie = await entrarPelaApi();
    const nao = await agir("clube-codigo", { cookie, corpo: {} });
    expect([nao.status, (await nao.json()).mensagem]).toEqual([409, "O código é só para quem está no Clube E-MOTION."]);
    expect((await agir("clube-entrar", { cookie, corpo: cadastro() })).status).toBe(200);
    expect((await agir("clube-codigo", { cookie, corpo: {}, origem: null })).status).toBe(403);
    expect((await agir("clube-codigo", { cookie, corpo: { conta: 1 } })).status).toBe(400);
    const r = await agir("clube-codigo", { cookie, corpo: {} });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const { codigo, minutos } = await r.json();
    expect([/^\d{6}$/.test(codigo), minutos]).toEqual([true, 5]);
    const guardado = (await sql<{ resumo: string }>`SELECT resumo FROM clube_codigo_comanda ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.resumo;
    expect(guardado).not.toContain(codigo);
    expect(guardado).toHaveLength(64);
  });
});
