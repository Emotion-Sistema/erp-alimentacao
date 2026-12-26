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
  AVISO_DO_FUSIVEL_DO_CODIGO,
  CHAVE_DO_ENVIO_DE_TODOS,
  chaveDoEnvioDaRede,
  cpfFicticio, criarUsuario,
  MUITOS_CODIGOS_AGORA,
  MUITOS_CODIGOS_DESTA_REDE,
  TETOS_DO_ENVIO_DO_CODIGO,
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

  it("B5 (Portão 3, parte A, revisão do PR 486): o corpo inválido e a repetição não gastam os tetos do envio; a rede (IPv6 por /56) antes do de todos; o fusível avisa o gestor uma vez", async () => {
    expect(conta.LIMITES_DA_CONTA.codigo.todos).toBe(0);
    expect(TETOS_DO_ENVIO_DO_CODIGO).toEqual({ rede: 10, todos: 100 });
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const rodada = Math.floor(Math.random() * 200) + 20;
    const ip = (n: number) => `10.${rodada}.9.${n}`;
    const email = () => `api.${s}.b5.${randomUUID().slice(0, 6)}@exemplo.com`;
    const pedir = (deIp: string, corpo: unknown = { email: email() }) => agir("codigo", { ip: deIp, corpo });
    const JANELA = sql`date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00')`;
    const contagem = async (chave: string) =>
      (await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_tentativa WHERE chave = ${chave} AND janela = ${JANELA}`.execute(db)).rows[0]!.c;
    const linhasDoMinuto = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave = 'cliente:codigo:todos'`.execute(db)).rows[0]!.n;
    const alertas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = ${AVISO_DO_FUSIVEL_DO_CODIGO} AND criado_em >= ${JANELA}`.execute(db)).rows[0]!.n;
    // Começa um contador da janela num valor e devolve como volta ao que era, para não barrar os outros testes.
    const voltar: (() => Promise<unknown>)[] = [];
    async function contadorEm(chave: string, valor: number) {
      const antigo = await contagem(chave);
      await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${chave}, ${JANELA}, ${valor})
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = ${valor}`.execute(db);
      voltar.push(() => sql`UPDATE limite_tentativa SET contagem = ${antigo} WHERE chave = ${chave} AND janela = ${JANELA}`.execute(db));
    }
    try {
      await naMesmaJanela(db, ["10min"], async () => {
        // 1. A sonda do revisor: 30 corpos inválidos, cada um de uma rede, não gastam nada (nem o fusível do minuto).
        const todosAntes = await contagem(CHAVE_DO_ENVIO_DE_TODOS);
        // Cada um com um texto diferente: o limite por e-mail da rota (3 por minuto) só barra o mesmo texto.
        const invalidos = (i: number) => [{}, { email: `x${i}` }, { email: i }, { email: `a${i}@b` }, { email: email(), extra: 1 }, { email: `a\u200Bb${i}@exemplo.com` }][i % 6];
        for (let i = 0; i < 30; i++) expect((await pedir(ip(100 + i), invalidos(i))).status, `inválido ${i}`).toBe(400);
        expect(await contagem(CHAVE_DO_ENVIO_DE_TODOS)).toBe(todosAntes);
        for (let i = 0; i < 30; i++) expect(await contagem(chaveDoEnvioDaRede(ip(100 + i)))).toBe(0);
        expect(await linhasDoMinuto()).toBe(0);
        // 2. A repetição barrada no teto do e-mail (3 por minuto) não gasta: 4 pedidos do mesmo e-mail, 3 envios.
        const repetido = email();
        const st = [];
        for (let i = 0; i < 4; i++) st.push((await pedir(ip(200 + i), { email: repetido })).status);
        expect(st).toEqual([200, 200, 200, 429]);
        expect(await contagem(CHAVE_DO_ENVIO_DE_TODOS)).toBe(todosAntes + 3);
        // 3. A rede no teto: barrada (429) antes do de todos, que não muda; outra rede segue.
        await contadorEm(chaveDoEnvioDaRede(ip(1)), TETOS_DO_ENVIO_DO_CODIGO.rede);
        const todosNaRede = await contagem(CHAVE_DO_ENVIO_DE_TODOS);
        const barrada = await pedir(ip(1));
        expect(barrada.status).toBe(429);
        expect((await barrada.json()).mensagem).toBe(MUITOS_CODIGOS_DESTA_REDE);
        expect(await contagem(CHAVE_DO_ENVIO_DE_TODOS)).toBe(todosNaRede);
        expect((await pedir(ip(2))).status).toBe(200);
        // 4. IPv6 pela faixa /56: dois /64 da mesma casa dividem o teto; outra /56 segue.
        const casa = `2001:db8:${rodada.toString(16)}:1200`;
        await contadorEm(chaveDoEnvioDaRede(`2001:db8:${rodada.toString(16)}:1200::/56`), TETOS_DO_ENVIO_DO_CODIGO.rede);
        expect((await pedir(`${casa}::1`)).status).toBe(429);
        expect((await pedir(`2001:db8:${rodada.toString(16)}:12ff::1`)).status).toBe(429);
        expect((await pedir(`2001:db8:${rodada.toString(16)}:1300::1`)).status).toBe(200);
        // 5. O fusível de todos: barrado de qualquer rede, e os gestores recebem UM alerta na janela.
        await contadorEm(CHAVE_DO_ENVIO_DE_TODOS, TETOS_DO_ENVIO_DO_CODIGO.todos);
        for (const n of [3, 4]) {
          const r = await pedir(ip(n));
          expect(r.status).toBe(429);
          expect((await r.json()).mensagem).toBe(MUITOS_CODIGOS_AGORA);
        }
        expect(await alertas()).toBe(1);
        const alerta = await sql<{ prioridade: string; para_cargos: string[] }>`SELECT prioridade, para_cargos FROM aviso WHERE tipo = ${AVISO_DO_FUSIVEL_DO_CODIGO} ORDER BY id DESC LIMIT 1`.execute(db);
        expect(alerta.rows[0]).toMatchObject({ prioridade: "urgente", para_cargos: expect.arrayContaining(["dono", "gerente_geral"]) });
      });
    } finally {
      for (const v of voltar.reverse()) await v();
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("B5 (revisão do PR 486, 2ª rodada): o código que não saiu vence na hora, não ocupa vaga e não gasta o teto do e-mail: a pessoa ainda entra com o código que recebeu", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const rodada = Math.floor(Math.random() * 200) + 20;
    const email = `api.${s}.b5b.${randomUUID().slice(0, 6)}@exemplo.com`;
    const JANELA = sql`date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00')`;
    const tetoDoEmail = async () =>
      (await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_tentativa WHERE chave = ${`codigo:em:${resumoCurtoDoEmail(email)}`}
        AND janela = date_trunc('hour', now())`.execute(db)).rows[0]!.c;
    let voltar: (() => Promise<unknown>) | null = null;
    try {
      await naMesmaJanela(db, ["10min", "hora"], async () => {
        // 1. O código A chega (o simulador devolve o código na resposta) e o aparelho ganha o cookie do código.
        const a = await agir("codigo", { ip: `10.${rodada}.11.1`, corpo: { email } });
        expect(a.status).toBe(200);
        const codigoA = (await a.json()).codigoDeTeste as string;
        const cookieDoCodigo = a.headers.get("set-cookie")!.split(";")[0]!;
        expect(await tetoDoEmail()).toBe(1);
        // 2. O fusível de todos dispara, e a pessoa pede de novo 2 vezes no mesmo aparelho: 429 nas duas.
        const antigo = (await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_tentativa WHERE chave = ${CHAVE_DO_ENVIO_DE_TODOS} AND janela = ${JANELA}`.execute(db)).rows[0]!.c;
        await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${CHAVE_DO_ENVIO_DE_TODOS}, ${JANELA}, ${TETOS_DO_ENVIO_DO_CODIGO.todos})
          ON CONFLICT (chave, janela) DO UPDATE SET contagem = ${TETOS_DO_ENVIO_DO_CODIGO.todos}`.execute(db);
        voltar = () => sql`UPDATE limite_tentativa SET contagem = ${antigo} WHERE chave = ${CHAVE_DO_ENVIO_DE_TODOS} AND janela = ${JANELA}`.execute(db);
        for (const n of [2, 3]) expect((await agir("codigo", { ip: `10.${rodada}.11.${n}`, cookie: cookieDoCodigo, corpo: { email } })).status).toBe(429);
        // Os dois que não saíram: gravados, mas já vencidos (nada apagado); o teto do e-mail não foi gasto.
        const linhas = await sql<{ vencido: boolean }>`SELECT expira_em <= now() AS vencido FROM cliente_codigo
          WHERE email_resumo = sha256(convert_to(${`email:${email}`}, 'UTF8')) ORDER BY id`.execute(db);
        expect(linhas.rows.map((x) => x.vencido)).toEqual([false, true, true]);
        expect(await tetoDoEmail()).toBe(1);
        await voltar();
        voltar = null;
        // 3. Entra com o código A, no mesmo aparelho.
        const r = await agir("entrar", {
          cookie: cookieDoCodigo,
          corpo: { email, codigo: codigoA, cadastro: { nome: "Cliente B5", telefone: "32999993333", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } },
        });
        expect(r.status, await r.clone().text()).toBe(200);
        expect((await r.json()).entrou).toBe(true);
      });
    } finally {
      if (voltar) await (voltar as () => Promise<unknown>)();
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
