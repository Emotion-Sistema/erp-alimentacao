/**
 * API pública da conta do cliente (E26 parte 2, decisão 0053; skill pagina-publica). Contra PostgreSQL real, só dados
 * fictícios: cookie HttpOnly e SameSite, Origin obrigatório nos POST, limite por e-mail, resposta sem dado de outra
 * pessoa, a revisão do pedido com a conta do aparelho (o desconto não passa de uma conta para outra pela memória) e o
 * endereço usado no limite (IPv4 escrito como IPv6).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  chaveDoLimite,
  cpfFicticio, criarUsuario,
  ENTRADAS_POR_EMAIL,
  enviadorSimulado,
  gerarMeuCodigoDaLoja,
  PEDIDO_DE_CONVENIO_ENVIADO,
  resumoCurtoDoEmail,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  VERSAO_DO_ACEITE,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";
import { blocoV6, enderecoDoLimite } from "../src/servidor/http";
import * as loja from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let gerente: Ator;
let produtoId: number;
let bairroId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // A loja roda no papel restrito dela (erp_loja, decisão 0059), com as permissões da implantação.
  lojaDb = await bancoDaLoja(db);
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  loja.usarBanco(() => lojaDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Conta API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa conta API ${s}`, area: "cozinha" })).id;
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato conta API ${s}`, categoriaId: cat, precoCentavos: 4000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro conta API ${s}`, taxaCentavos: 0, minutosEntrega: 10 })).bairros.find((b) => b.nome === `Bairro conta API ${s}`)!.id;
});
afterAll(async () => {
  await lojaDb.destroy();
  await db.destroy();
});

function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; cookie?: string; origem?: string | null; ip?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo) });
}
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });

/** Cria a conta pela API e devolve o cookie do aparelho. */
async function entrarPelaApi(email: string): Promise<string> {
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Cliente API", telefone: "32999991111", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  const cookie = r.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  expect(cookie).toMatch(/Max-Age=7776000/);
  return cookie.split(";")[0]!;
}

describe("API da conta do cliente", () => {
  it("entrar pelo código grava o cookie; a conta só aparece para o próprio aparelho; sair esquece o cookie", async () => {
    const email = `api.${s}.1@exemplo.com`;
    const cookie = await entrarPelaApi(email);
    const v = await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }));
    expect(v.headers.get("cache-control")).toBe("no-store");
    expect(await v.json()).toMatchObject({ conta: { email, nome: "Cliente API", telefone: "32999991111" }, entrarDisponivel: true, simulacao: true });
    // Outro aparelho (sem cookie): nada.
    expect((await (await conta.verConta(req("/api/loja/conta", { metodo: "GET" }))).json()).conta).toBeNull();
    const sair = await agir("sair", { cookie });
    expect(sair.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    // Cookie que não vale mais: a leitura manda o navegador esquecer.
    const depois = await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }));
    expect((await depois.json()).conta).toBeNull();
    expect(depois.headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("todo POST exige o Origin da própria loja (sem ele ou de outro site: 403); ação desconhecida: 404", async () => {
    for (const origem of [null, "https://outro-site.example"]) {
      expect((await agir("codigo", { corpo: { email: `api.${s}.x@exemplo.com` }, origem })).status).toBe(403);
      expect((await agir("apagar", { corpo: { confirmar: true }, origem })).status).toBe(403);
    }
    expect((await agir("nao-existe", { corpo: {} })).status).toBe(404);
  });

  it("limite por e-mail: 3 pedidos de código por minuto para o mesmo endereço", async () => {
    // Numa janela só do limite (minuto fixo, pelo relógio do banco), com um e-mail novo a cada tentativa.
    const status = await naMesmaJanela(db, ["minuto"], async () => {
      const email = `api.${s}.limite.${randomUUID().slice(0, 6)}@exemplo.com`;
      const st: number[] = [];
      for (let i = 0; i < 4; i++) st.push((await agir("codigo", { corpo: { email } })).status);
      return st;
    });
    expect(status).toEqual([200, 200, 200, 429]);
  });

  it("revisão com a conta do aparelho: o desconto de funcionário aparece só para ela (a memória não mistura contas)", async () => {
    const login = `func.api.${s}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Func API ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const cookie = await entrarPelaApi(`api.${s}.func@exemplo.com`);
    // Decisão 0061: a loja não aceita mais usuário e senha (400); o código errado é recusado com a mensagem única (403);
    // o código gerado pelo próprio funcionário na gestão liga (200).
    expect((await agir("funcionario", { cookie, corpo: { login, senha: SENHA_DE_TESTE } })).status).toBe(400);
    expect((await agir("funcionario", { cookie, corpo: { codigo: "ABCDE23456" } })).status).toBe(403);
    const { codigo } = await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "atendente", login), {});
    expect((await agir("funcionario", { cookie, corpo: { codigo: `${codigo.slice(0, 5)}-${codigo.slice(5).toLowerCase()}` } })).status).toBe(200);
    const corpo = { chave: `api-${randomUUID()}`, receber: "entrega", bairroId, endereco: { rua: "Rua A", numero: "1" }, itens: [{ produtoId, quantidade: 1 }] };
    const comConta = await (await loja.revisar(req("/api/loja/revisar", { corpo, cookie }))).json();
    expect(comConta).toMatchObject({ identificacao: "conta", descontoCentavos: 600, totalCentavos: 3400, desconto: { tipo: "funcionario" } });
    // O mesmo carrinho, logo depois, num aparelho sem conta: sem desconto (e pede nome e telefone).
    const convidado = await (await loja.revisar(req("/api/loja/revisar", { corpo: { ...corpo, chave: `api-${randomUUID()}` } }))).json();
    expect(convidado).toMatchObject({ identificacao: null, descontoCentavos: 0, totalCentavos: 4000 });
    // Apagar a conta pela API: o cookie é esquecido e a revisão volta sem desconto.
    const apagar = await agir("apagar", { cookie, corpo: { confirmar: true } });
    expect(apagar.status).toBe(200);
    expect(apagar.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados WHERE email = ${`api.${s}.func@exemplo.com`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("sem envio de código ligado: a loja diz que a conta não está disponível (o convidado continua pedindo)", async () => {
    conta.usarEnviador(() => null);
    try {
      expect(await (await conta.verConta(req("/api/loja/conta", { metodo: "GET" }))).json()).toMatchObject({ conta: null, entrarDisponivel: false });
      const r = await agir("codigo", { corpo: { email: `api.${s}.sem@exemplo.com` } });
      expect(r.status).toBe(409);
      expect((await r.json()).mensagem).toMatch(/pedir sem conta/);
    } finally {
      conta.usarEnviador(() => enviadorSimulado);
    }
  });
});

describe("código ligado ao aparelho que o pediu", () => {
  it("o pedido do código grava um cookie curto (HttpOnly, Strict, fora do JSON); com ele, a dona entra mesmo com o e-mail esgotado por outros IPs", async () => {
    const email = `api.${s}.aparelho@exemplo.com`;
    const r = await agir("codigo", { corpo: { email }, ip: "203.0.113.150" });
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(Object.keys(corpo).sort()).toEqual(["codigoDeTeste", "enviado", "valeMinutos"]);
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^erp_cliente_codigo=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).not.toContain(corpo.codigoDeTeste);
    // Outros IPs gastam o teto do e-mail (30 por hora), sem o cookie.
    const errado = corpo.codigoDeTeste === "000000" ? "000001" : "000000";
    // O teto preenchido e a tentativa na MESMA hora (a janela fixa do limite; pelo relógio do banco).
    const barrado = await naMesmaJanela(db, ["hora"], async () => {
      await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`entrar:em:${resumoCurtoDoEmail(email)}`}, date_trunc('hour', now()), ${ENTRADAS_POR_EMAIL})
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = ${ENTRADAS_POR_EMAIL}`.execute(db);
      return (await agir("entrar", { corpo: { email, codigo: errado }, ip: "198.51.100.77" })).status;
    });
    expect(barrado).toBe(429);
    // A dona, com o cookie do aparelho onde pediu, de outro IP: entra.
    const entrou = await agir("entrar", {
      corpo: { email, codigo: corpo.codigoDeTeste, cadastro: { nome: "Dona API", telefone: "32999992222", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } },
      cookie: cookie.split(";")[0]!,
      ip: "192.0.2.150",
    });
    expect(entrou.status).toBe(200);
    expect(await entrou.json()).toEqual({ entrou: true, criada: true });
  });
});

describe("limites e convênio pela API", () => {
  it("o limite geral da conta é contado por último: um IP sozinho não esgota o de todos", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const original = { ...conta.LIMITES_DA_CONTA.ver };
    const limites = conta.LIMITES_DA_CONTA.ver as { ip: number; todos: number };
    try {
      // A conta do "todos" e a rajada na MESMA janela do minuto (pelo relógio do banco), com IPs novos a cada tentativa.
      const [s1, outroIp] = await naMesmaJanela(db, ["minuto"], async () => {
        const rodada = Math.floor(Math.random() * 200) + 20;
        const geral = Number((await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_publico WHERE chave = 'cliente:ver:todos' AND janela = date_trunc('minute', now())`.execute(db)).rows[0]!.c);
        limites.ip = 2;
        limites.todos = geral + 4;
        const st: number[] = [];
        for (let i = 0; i < 8; i++) st.push((await conta.verConta(req("/api/loja/conta", { metodo: "GET", ip: `10.${rodada}.3.3` }))).status);
        return [st, (await conta.verConta(req("/api/loja/conta", { metodo: "GET", ip: `10.${rodada}.4.4` }))).status] as const;
      });
      expect(s1).toEqual([200, 200, 429, 429, 429, 429, 429, 429]);
      expect(outroIp).toBe(200);
    } finally {
      Object.assign(conta.LIMITES_DA_CONTA.ver, original);
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("B5 (Portão 3, parte A): o mandar código tem fusível de 120 por minuto e tetos por hora, 30 por IP e 600 no total", async () => {
    expect(conta.LIMITES_DA_CONTA.codigo.todos).toBe(120);
    expect(conta.LIMITES_POR_HORA.codigo).toEqual({ ip: 30, todos: 600 });
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const rodada = Math.floor(Math.random() * 200) + 20;
    const ip = (n: number) => `10.${rodada}.7.${n}`;
    const email = () => `api.${s}.b5.${randomUUID().slice(0, 6)}@exemplo.com`;
    const pedir = (n: number) => agir("codigo", { ip: ip(n), corpo: { email: email() } });
    // Começa um contador num valor (sem centenas de chamadas) e devolve como volta ao que era, para não barrar os outros testes.
    async function contadorEm(tabela: "limite_publico" | "limite_tentativa", chave: string, contagem: number) {
      const janela = tabela === "limite_publico" ? sql`date_trunc('minute', now())` : sql`date_trunc('hour', now())`;
      const antigo = (await sql<{ c: number }>`SELECT contagem AS c FROM ${sql.table(tabela)} WHERE chave = ${chave} AND janela = ${janela}`.execute(db)).rows[0]?.c ?? 0;
      await sql`INSERT INTO ${sql.table(tabela)} (chave, janela, contagem) VALUES (${chave}, ${janela}, ${contagem})
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = ${contagem}`.execute(db);
      return () => sql`UPDATE ${sql.table(tabela)} SET contagem = ${antigo} WHERE chave = ${chave} AND janela = ${janela}`.execute(db);
    }
    const contagem = async (tabela: "limite_publico" | "limite_tentativa", chave: string) =>
      (await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM ${sql.table(tabela)} WHERE chave = ${chave}
        AND janela = ${tabela === "limite_publico" ? sql`date_trunc('minute', now())` : sql`date_trunc('hour', now())`}`.execute(db)).rows[0]!.c;
    const voltar: (() => Promise<unknown>)[] = [];
    try {
      await naMesmaJanela(db, ["minuto", "hora"], async () => {
        expect((await pedir(1)).status).toBe(200);
        // 1. O IP que já pediu 30 códigos nesta hora: o seguinte é barrado (429) e não gasta o teto de todos da hora.
        voltar.push(await contadorEm("limite_tentativa", chaveDoLimite("cliente:codigo:ip-hora", ip(2)), 30));
        const geralAntes = await contagem("limite_tentativa", "cliente:codigo:todos-hora");
        const barrado = await pedir(2);
        expect(barrado.status).toBe(429);
        expect((await barrado.json()).mensagem).toMatch(/Muitos códigos pedidos agora/);
        expect(await contagem("limite_tentativa", "cliente:codigo:todos-hora")).toBe(geralAntes);
        expect((await pedir(3)).status).toBe(200);
        // 2. O teto de todos da hora (600): de qualquer IP, barrado.
        voltar.push(await contadorEm("limite_tentativa", "cliente:codigo:todos-hora", 600));
        expect((await pedir(4)).status).toBe(429);
        await voltar.pop()!();
        expect((await pedir(5)).status).toBe(200);
        // 3. O fusível do minuto (120): de qualquer IP, barrado.
        voltar.push(await contadorEm("limite_publico", "cliente:codigo:todos", 120));
        expect((await pedir(6)).status).toBe(429);
      });
    } finally {
      for (const v of voltar.reverse()) await v();
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("pedido de convênio pela API: a mesma resposta (sem empresa), Origin obrigatório", async () => {
    const cookie = await entrarPelaApi(`api.${s}.conv@exemplo.com`);
    const r = await agir("convenio", { cookie, corpo: { cpf: "529.982.247-25" } });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ enviado: true, mensagem: PEDIDO_DE_CONVENIO_ENVIADO });
    expect((await agir("convenio", { cookie, corpo: { cpf: "529.982.247-25" }, origem: null })).status).toBe(403);
    // Desistir do pedido (o fim fica registrado; nada se apaga), no papel da loja.
    const d = await agir("convenio-desligar", { cookie, corpo: {} });
    expect(d.status).toBe(200);
    expect((await d.json()).convenios).toMatchObject({ codigosAguardando: [] });
  });
});

describe("endereço do limite de requisições", () => {
  it("IPv4 escrito como IPv6 conta como o IPv4; IPv6 pela faixa /64", () => {
    expect(enderecoDoLimite("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(enderecoDoLimite("::FFFF:203.0.113.9")).toBe("203.0.113.9");
    expect(enderecoDoLimite("0:0:0:0:0:ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(enderecoDoLimite("203.0.113.9")).toBe("203.0.113.9");
    // Dois IPv4 diferentes, escritos como IPv6, NÃO caem no mesmo grupo.
    expect(enderecoDoLimite("::ffff:203.0.113.9")).not.toBe(enderecoDoLimite("::ffff:198.51.100.7"));
    expect(enderecoDoLimite("2001:db8:1:2::1")).toBe(blocoV6("2001:db8:1:2:ffff::9"));
    expect(enderecoDoLimite("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
  });
});
