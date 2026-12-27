/**
 * Portão 3, revisão de segurança B (A1, A2 e M5 na rota), pela API da gestão, contra o PostgreSQL de teste, atrás do
 * "nosso proxy" (CONFIAR_PROXY=1 e o X-Forwarded-For de cada pedido):
 * - A1: a rajada de um endereço recebe 429 antes de conferir a senha, e a auditoria para de crescer;
 * - A1: senhas erradas de outros endereços (de fora) NÃO trancam a pessoa nos aparelhos conhecidos dela (o achado: 5 senhas
 *   erradas na matrícula, de 5 endereços, bloqueavam até a senha certa do caixa); do mesmo endereço, 5 erros trancam só
 *   aquele endereço; no aparelho conhecido, o bloqueio de sempre;
 * - A1: o segundo fator e a estação também têm limite por endereço, e a recusa sem sessão ou sem estação vai uma vez por
 *   janela para a auditoria; o fusível geral vale para todas as rotas;
 * - A2: nenhuma rota lê mais que o teto (64 KB por padrão) de quem não entrou; o corpo grande recebe 413; as rotas que
 *   precisam de mais continuam aceitando até o teto delas.
 */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { Secret, TOTP } from "otpauth";
import {
  APARELHOS_NOVOS_POR_DIA,
  aparelhoConhecidoDaPessoa,
  AUDITORIA_SEM_QUEM_POR_JANELA,
  cadastrarEstacao,
  cpfFicticio,
  criarUsuario,
  desligarUsuario,
  emitirAparelho,
  formatarMatricula,
  semear,
  TIPO_DO_AVISO_DO_SOCIO,
} from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { CORPO_PADRAO_BYTES } from "../src/servidor/http";
import { conferirEnderecoConfiavel, esquecerAvisoSemEndereco, LIMITES_PADRAO_DA_GESTAO, usarLimitesDaGestao } from "../src/servidor/limites";
import { atorDoCargo, noMesmoMinutoDoRelogio } from "../../../packages/dominio/testes/apoio";

const BASE = "http://gestao.teste";
const SENHA = "uma-senha-longa-de-teste";
let db: Banco;
let unidadeId: number;
const proxyAntes = process.env.CONFIAR_PROXY;

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  unidadeId = (await db.selectFrom("unidade").select("id").orderBy("id").executeTakeFirstOrThrow()).id;
  process.env.CONFIAR_PROXY = "1";
});
afterAll(async () => {
  if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
  else process.env.CONFIAR_PROXY = proxyAntes;
  usarLimitesDaGestao();
  await db.destroy();
});

/** Um endereço novo por chamada (os contadores ficam no banco entre os testes). */
// Em sequência, a partir de um ponto sorteado, e não um sorteio por vez: sorteado, o endereço "novo" às vezes repetia um que
// outro teste usou no mesmo minuto, e o limite contava um pedido a mais (CI de 26/12/2026). 198.18.0.0/15 tem 130 mil.
const TOTAL_DE_IPS = 2 * 256 * 254;
let proximoIp = randomInt(0, TOTAL_DE_IPS);
const novoIp = () => {
  const n = proximoIp++ % TOTAL_DE_IPS;
  return `198.${18 + Math.floor(n / (256 * 254))}.${Math.floor(n / 254) % 256}.${(n % 254) + 1}`;
};

function pedido(caminho: string, o: { corpo?: unknown; ip?: string; cookie?: string; metodo?: string } = {}) {
  const headers = new Headers();
  if (o.cookie) headers.set("cookie", o.cookie);
  if (o.ip) headers.set("x-forwarded-for", o.ip);
  if (o.corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: o.metodo ?? "POST", headers, body: o.corpo === undefined ? undefined : JSON.stringify(o.corpo) });
}

/**
 * Um corpo em fluxo que nunca acaba sozinho (para no máximo `total`); conta o que a rota pediu (o fluxo adianta alguns
 * pedaços: a folga FOLGA_DO_FLUXO).
 */
function corpoSemFim(total = 2 * 1024 * 1024) {
  const lido = { bytes: 0 };
  const pedaco = new Uint8Array(16 * 1024).fill(32); // espaços: JSON válido até o fim, se alguém lesse tudo
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (lido.bytes >= total) return c.close();
      lido.bytes += pedaco.length;
      c.enqueue(pedaco);
    },
  });
  return { stream, lido };
}
const FOLGA_DO_FLUXO = 64 * 1024;
const comFluxo = (caminho: string, stream: ReadableStream<Uint8Array>, cabecalhos: Record<string, string> = {}) =>
  new Request(BASE + caminho, { method: "POST", headers: { "content-type": "application/json", ...cabecalhos }, body: stream, duplex: "half" } as RequestInit);

let contador = 0;
async function novaPessoa(cargo = "caixa", quemCria = "administrador") {
  const adm = await atorDoCargo(db, quemCria);
  const login = `p3g.${cargo.replace("_", ".")}.${Date.now().toString(36)}.${++contador}`;
  const u = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA, cargo, unidadeId });
  const { matricula } = await db.selectFrom("usuario").select("matricula").where("id", "=", u.id).executeTakeFirstOrThrow();
  return { id: u.id, login, matricula: formatarMatricula(matricula) };
}

const entrarPor = (login: string, senha: string, o: { ip: string; cookie?: string }) => r.entrarNaSessao(pedido("/api/sessao", { corpo: { login, senha }, ...o }));
/** O cookie do aparelho conhecido que a entrada certa gravou ("nome=valor"). */
function aparelhoDe(resp: Response): string {
  const c = resp.headers.getSetCookie().find((x) => x.startsWith("erp_aparelho="));
  expect(c, "a entrada certa grava o aparelho conhecido").toBeTruthy();
  return c!.split(";")[0]!;
}
const auditoriaDoIp = async (ip: string, acao: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE ip = ${ip} AND acao = ${acao}`.execute(db)).rows[0]!.n;
const auditoriaSemQuem = async (acao: string, motivo: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = ${acao} AND usuario_id IS NULL AND detalhes->>'motivo' = ${motivo}`.execute(db)).rows[0]!.n;
const travaDaPessoa = async (id: number) => (await db.selectFrom("usuario").select(["senha_erros", "senha_bloqueada_ate"]).where("id", "=", id).executeTakeFirstOrThrow());

describe("A1: entrar (login) com limite por endereço, contado antes da senha", () => {
  it("rajada de um endereço: 401 até o teto, depois só 429; a auditoria para de crescer", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const ip = novoIp();
      const status: number[] = [];
      for (let i = 0; i < 40; i++) status.push((await entrarPor(`ninguem.${Date.now().toString(36)}.${i}`, "uma-senha-qualquer", { ip })).status);
      // 20 erros por endereço a cada 10 minutos (somando os logins): do 21º em diante, recusa sem conferir a senha; e o
      // limite da rota (30 por minuto) recusa antes até de ler o corpo.
      expect(status.slice(0, 20)).toEqual(Array(20).fill(401));
      expect(status.slice(20)).toEqual(Array(20).fill(429));
      const gravadas = await auditoriaDoIp(ip, "sessao.entrar");
      // 20 erros, uma recusa do teto do endereço e uma do limite da rota.
      expect(gravadas).toBe(22);
      for (let i = 0; i < 60; i++) expect((await entrarPor(`ninguem.mais.${i}`, "uma-senha-qualquer", { ip })).status).toBe(429);
      expect(await auditoriaDoIp(ip, "sessao.entrar")).toBe(gravadas);
    });
  });

  it("o achado A1: 5 senhas erradas na matrícula, de 5 endereços, não trancam a pessoa; a senha certa entra", async () => {
    const p = await novaPessoa("caixa");
    const st = [];
    for (let i = 0; i < 5; i++) st.push((await entrarPor(p.matricula, "senha-errada-de-fora", { ip: novoIp() })).status);
    st.push((await entrarPor(p.login, "senha-errada-de-fora", { ip: novoIp() })).status);
    expect(st).toEqual([401, 401, 401, 401, 401, 401]);
    // Antes: [401, 401, 401, 401, 429, 429] e a senha certa do caixa recebia 429 por 15 minutos.
    const certa = await entrarPor(p.matricula, SENHA, { ip: novoIp() });
    expect(certa.status).toBe(200);
    // Os erros de fora nunca mexem na trava da pessoa.
    expect(await travaDaPessoa(p.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
  });

  it("ataque de muitos endereços: a porta de fora tranca para a pessoa, mas ela entra no aparelho conhecido (até do endereço do ataque)", async () => {
    const p = await novaPessoa("atendente");
    const casa = novoIp();
    const aparelho = aparelhoDe(await entrarPor(p.login, SENHA, { ip: casa }));
    const atacantes = Array.from({ length: 10 }, novoIp);
    const st: number[] = [];
    for (let i = 0; i < 30; i++) st.push((await entrarPor(p.matricula, `errada-${i}`, { ip: atacantes[i % 10]! })).status);
    // 20 erros de fora por hora para a mesma pessoa, somando os endereços: depois disso, 429 para quem está de fora.
    expect(st.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(st.slice(20)).toEqual(Array(10).fill(429));
    // De fora, nem a senha certa (o risco que fica, escrito na decisão 0014).
    expect((await entrarPor(p.login, SENHA, { ip: novoIp() })).status).toBe(429);
    // No aparelho conhecido entra, de casa e até do mesmo endereço de um atacante (a rede da loja dividida com estranhos).
    expect((await entrarPor(p.login, SENHA, { ip: casa, cookie: aparelho })).status).toBe(200);
    expect((await entrarPor(p.matricula, SENHA, { ip: atacantes[0]!, cookie: aparelho })).status).toBe(200);
    expect(await travaDaPessoa(p.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
  });

  it("do mesmo endereço, 5 erros trancam esse endereço para a pessoa (nem a certa entra dali); de outro endereço, entra", async () => {
    const p = await novaPessoa("motoboy");
    const ip = novoIp();
    const st = [];
    for (let i = 0; i < 5; i++) st.push((await entrarPor(p.login, "senha-errada-de-fora", { ip })).status);
    expect(st).toEqual([401, 401, 401, 401, 429]);
    expect((await entrarPor(p.login, SENHA, { ip })).status).toBe(429);
    expect((await entrarPor(p.login, SENHA, { ip: novoIp() })).status).toBe(200);
  });

  it("acertar de fora zera os erros daquele endereço (como acertar zerava a contagem)", async () => {
    const p = await novaPessoa("motoboy");
    const ip = novoIp();
    for (let i = 0; i < 4; i++) expect((await entrarPor(p.login, "senha-errada-de-fora", { ip })).status).toBe(401);
    expect((await entrarPor(p.login, SENHA, { ip })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await entrarPor(p.login, "senha-errada-de-fora", { ip })).status).toBe(401);
  });

  it("no aparelho conhecido vale o bloqueio de sempre: 5 erros travam a pessoa por 15 minutos (também de fora)", async () => {
    const p = await novaPessoa("caixa");
    const ip = novoIp();
    const aparelho = aparelhoDe(await entrarPor(p.login, SENHA, { ip }));
    const st = [];
    for (let i = 0; i < 5; i++) st.push((await entrarPor(p.login, "senha-errada-de-casa", { ip, cookie: aparelho })).status);
    expect(st).toEqual([401, 401, 401, 401, 429]);
    expect((await travaDaPessoa(p.id)).senha_bloqueada_ate).not.toBeNull();
    expect((await entrarPor(p.login, SENHA, { ip, cookie: aparelho })).status).toBe(429);
    expect((await entrarPor(p.login, SENHA, { ip: novoIp() })).status).toBe(429);
  });

  it("cookie de aparelho inventado ou adulterado vale como de fora (não mexe na trava da pessoa)", async () => {
    const p = await novaPessoa("caixa");
    const verdadeiro = emitirAparelho();
    const adulterado = verdadeiro.slice(0, -1) + (verdadeiro.endsWith("0") ? "1" : "0");
    for (const cookie of [`erp_aparelho=${adulterado}`, "erp_aparelho=a1.zz.inventado.abc", "erp_aparelho="]) {
      expect((await entrarPor(p.login, "senha-errada", { ip: novoIp(), cookie })).status).toBe(401);
    }
    expect(await travaDaPessoa(p.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
    // Um cookie com a assinatura certa, mas que nunca foi ligado a ninguém, também não vale.
    const solto = emitirAparelho();
    expect((await entrarPor(p.login, "senha-errada", { ip: novoIp(), cookie: `erp_aparelho=${solto}` })).status).toBe(401);
    expect(await travaDaPessoa(p.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
  });

  it("um estranho que gasta o limite do endereço (a rede da loja) não tira a vez dos aparelhos conhecidos", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const p = await novaPessoa("atendente");
      const loja = novoIp();
      const aparelho = aparelhoDe(await entrarPor(p.login, SENHA, { ip: novoIp() }));
      // O pedido nem chega ao corpo: um corpo qualquer basta.
      for (let i = 0; i < LIMITES_PADRAO_DA_GESTAO.entrarPorEndereco; i++) await r.entrarNaSessao(pedido("/api/sessao", { corpo: {}, ip: loja }));
      expect((await entrarPor(p.login, SENHA, { ip: loja })).status).toBe(429);
      expect((await entrarPor(p.login, SENHA, { ip: loja, cookie: aparelho })).status).toBe(200);
    });
  });

  it("MÉDIO 2: o aparelho conhecido vale só para quem já entrou nele; o cookie de outra pessoa vale como de fora", async () => {
    const a = await novaPessoa("caixa");
    const b = await novaPessoa("caixa");
    const ip = novoIp();
    const aparelhoDeA = aparelhoDe(await entrarPor(a.login, SENHA, { ip }));
    // B, com o cookie de A (o aparelho de outra pessoa): 5 erros trancam só aquele endereço para B; a trava de B não muda.
    const st = [];
    for (let i = 0; i < 5; i++) st.push((await entrarPor(b.login, "senha-errada", { ip, cookie: aparelhoDeA })).status);
    expect(st).toEqual([401, 401, 401, 401, 429]);
    expect(await travaDaPessoa(b.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
    // B entra de outro endereço; e A, com o cookie dele, continua no bloqueio de sempre (conta na trava de A).
    expect((await entrarPor(b.login, SENHA, { ip: novoIp() })).status).toBe(200);
    expect((await entrarPor(a.login, "senha-errada", { ip, cookie: aparelhoDeA })).status).toBe(401);
    expect((await travaDaPessoa(a.id)).senha_erros).toBe(1);
  });

  it("MÉDIO 2: com segundo fator, o cookie do aparelho só sai depois do código certo", async () => {
    const p = await novaPessoa("administrador");
    const entrada = await entrarPor(p.login, SENHA, { ip: novoIp() });
    expect(entrada.status).toBe(200);
    expect(entrada.headers.getSetCookie().some((c) => c.startsWith("erp_aparelho="))).toBe(false);
    const sessao = (entrada.headers.get("set-cookie") ?? "").split(";")[0]!;
    const { segredo } = (await (await r.novoSegundoFator(pedido("/api/segundo-fator", { corpo: {}, cookie: sessao, ip: novoIp() }))).json()) as { segredo: string };
    const ok = await r.confirmarSegundo(pedido("/api/sessao/segundo-fator", { corpo: { codigo: TOTP.generate({ secret: Secret.fromBase32(segredo) }) }, cookie: sessao, ip: novoIp() }));
    expect(ok.status).toBe(200);
    expect(aparelhoDe(ok)).toMatch(/^erp_aparelho=a1\./);
    const ligacoes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_conhecido_pessoa WHERE usuario_id = ${p.id} AND revogado_em IS NULL`.execute(db);
    expect(ligacoes.rows[0]!.n).toBe(1);
  });

  it("MÉDIO 2: desligar a pessoa revoga os aparelhos dela (o cookie volta a valer como de fora)", async () => {
    const p = await novaPessoa("caixa");
    const ip = novoIp();
    const aparelho = aparelhoDe(await entrarPor(p.login, SENHA, { ip }));
    await desligarUsuario(db, await atorDoCargo(db, "administrador"), p.id);
    const r0 = await sql<{ revogado: boolean; motivo: string | null }>`
      SELECT revogado_em IS NOT NULL AS revogado, motivo FROM aparelho_conhecido_pessoa WHERE usuario_id = ${p.id}`.execute(db);
    expect(r0.rows).toEqual([{ revogado: true, motivo: "desligada" }]);
    expect(await aparelhoConhecidoDaPessoa(db, aparelho.split("=")[1]!, p.id)).toBe(false);
  });

  it("MÉDIO 2: teto do endereço também para quem tem cookie (vários cookies não somam chances)", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const ip = novoIp();
      const cookies = [];
      for (let i = 0; i < 4; i++) {
        const p = await novaPessoa("caixa");
        cookies.push({ login: p.login, cookie: aparelhoDe(await entrarPor(p.login, SENHA, { ip: novoIp() })) });
      }
      usarLimitesDaGestao({ entrarAparelhoPorEndereco: 3 });
      try {
        const st = [];
        for (const c of cookies) st.push((await entrarPor(c.login, SENHA, { ip, cookie: c.cookie })).status);
        expect(st).toEqual([200, 200, 200, 429]);
      } finally {
        usarLimitesDaGestao();
      }
    });
  });

  it("MÉDIO 3 e MÉDIO A: sem teto geral para quem existe; com o teto dos inexistentes cheio, a mesma recusa e o mesmo tempo para os dois", async () => {
    const encher = () =>
      sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES ('ent:inexistente', date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00'), 1000000)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = 1000000`.execute(db);
    const p = await novaPessoa("caixa");
    const comAparelho = await novaPessoa("caixa");
    const aparelho = aparelhoDe(await entrarPor(comAparelho.login, SENHA, { ip: novoIp() }));
    // O tempo de uma senha errada de verdade (com o argon2), para comparar.
    const tempo = async (f: () => Promise<Response>) => {
      const t0 = performance.now();
      const r0 = await f();
      return { ms: performance.now() - t0, status: r0.status, corpo: await r0.text() };
    };
    const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const normal = [];
    for (let i = 0; i < 5; i++) normal.push((await tempo(() => entrarPor(p.login, "senha-errada-de-verdade", { ip: novoIp() }))).ms);
    await encher();
    try {
      const existe = [];
      const naoExiste = [];
      for (let i = 0; i < 5; i++) {
        existe.push(await tempo(() => entrarPor(p.login, SENHA, { ip: novoIp() })));
        naoExiste.push(await tempo(() => entrarPor(`ninguem.${Date.now()}.${i}`, SENHA, { ip: novoIp() })));
      }
      // O mesmo código e a mesma mensagem, exista o login ou não.
      expect(new Set(existe.map((x) => x.status))).toEqual(new Set([429]));
      expect(new Set(naoExiste.map((x) => x.status))).toEqual(new Set([429]));
      expect(new Set([...existe, ...naoExiste].map((x) => x.corpo)).size).toBe(1);
      // E o mesmo tempo: nenhum dos dois confere a senha (bem abaixo do argon2 da senha errada de verdade).
      expect(mediana(existe.map((x) => x.ms))).toBeLessThan(mediana(normal) * 0.7);
      expect(mediana(naoExiste.map((x) => x.ms))).toBeLessThan(mediana(normal) * 0.7);
      // Quem tem aparelho ligado à pessoa continua entrando.
      expect((await entrarPor(comAparelho.login, SENHA, { ip: novoIp(), cookie: aparelho })).status).toBe(200);
    } finally {
      await sql`DELETE FROM limite_tentativa WHERE chave = 'ent:inexistente'`.execute(db);
    }
    // Sem o teto cheio, quem existe entra de um endereço novo (sem teto geral para todos).
    expect((await entrarPor(p.login, SENHA, { ip: novoIp() })).status).toBe(200);
  });

  it("MÉDIO B: erros de outro login no endereço da loja não fecham o login de um funcionário novo num aparelho da loja", async () => {
    const loja = novoIp();
    const antiga = await novaPessoa("caixa");
    const aparelhoDaLoja = aparelhoDe(await entrarPor(antiga.login, SENHA, { ip: loja }));
    // Um cliente no wi-fi aberto (mesmo endereço) erra logins até esgotar o teto do endereço.
    for (let i = 0; i < 25; i++) await entrarPor(`cliente.${i}.${Date.now()}`, "qualquer-senha", { ip: loja });
    const nova = await novaPessoa("caixa");
    expect((await entrarPor(nova.login, SENHA, { ip: loja })).status).toBe(429);
    // No computador do caixa (cookie de outra pessoa, válido), a funcionária nova entra: conta pelo aparelho.
    const r0 = await entrarPor(nova.login, SENHA, { ip: loja, cookie: aparelhoDaLoja });
    expect(r0.status).toBe(200);
    // Agora o aparelho também é dela.
    expect(await aparelhoConhecidoDaPessoa(db, aparelhoDaLoja.split("=")[1]!, nova.id)).toBe(true);
  });

  it("3ª rodada (prova X2): vários cookies de aparelho contra a mesma pessoa só passam o teto da pessoa (20 por hora)", async () => {
    // Um atendente junta cookies: cada entrada sem cookie geraria um aparelho novo; só 3 por dia viram aparelho.
    const atendente = await novaPessoa("atendente");
    const cookies: string[] = [];
    for (let i = 0; i < 6; i++) {
      const resp = await entrarPor(atendente.login, SENHA, { ip: novoIp() });
      expect(resp.status).toBe(200);
      const c = resp.headers.getSetCookie().find((x) => x.startsWith("erp_aparelho="));
      if (c) cookies.push(c.split(";")[0]!);
    }
    expect(cookies).toHaveLength(APARELHOS_NOVOS_POR_DIA);
    // Mais cookies, de outras pessoas (até 12 aparelhos, como na prova do revisor).
    while (cookies.length < 12) {
      const outra = await novaPessoa("atendente");
      for (let i = 0; i < 3 && cookies.length < 12; i++) cookies.push(aparelhoDe(await entrarPor(outra.login, SENHA, { ip: novoIp() })));
    }
    expect(new Set(cookies).size).toBe(12);
    // 60 senhas contra um gerente (sem segundo fator), de 12 endereços, revezando os 12 aparelhos: só o teto da pessoa passa.
    const gerente = await novaPessoa("gerente");
    const ips = Array.from({ length: 12 }, novoIp);
    const st: number[] = [];
    for (let i = 0; i < 60; i++) st.push((await entrarPor(gerente.login, `chute-${i}`, { ip: ips[i % 12]!, cookie: cookies[i % 12]! })).status);
    expect(st.filter((x) => x === 401)).toHaveLength(20);
    expect(st.slice(20).every((x) => x === 429)).toBe(true);
    // O gerente entra no aparelho dele, e a trava dele (a do aparelho conhecido) não mudou.
    expect(await travaDaPessoa(gerente.id)).toEqual({ senha_erros: 0, senha_bloqueada_ate: null });
  }, 120_000);

  it("3ª rodada: acima de 3 aparelhos novos por dia a entrada funciona, mas não grava aparelho; ligar a um aparelho que já existe continua", async () => {
    const p = await novaPessoa("caixa");
    for (let i = 0; i < APARELHOS_NOVOS_POR_DIA; i++) aparelhoDe(await entrarPor(p.login, SENHA, { ip: novoIp() }));
    const quarta = await entrarPor(p.login, SENHA, { ip: novoIp() });
    expect(quarta.status).toBe(200);
    expect(quarta.headers.getSetCookie().some((c) => c.startsWith("erp_aparelho="))).toBe(false);
    // O computador da loja (aparelho que já existe, de outra pessoa): liga normalmente.
    const outra = await novaPessoa("caixa");
    const daLoja = aparelhoDe(await entrarPor(outra.login, SENHA, { ip: novoIp() }));
    const naLoja = await entrarPor(p.login, SENHA, { ip: novoIp(), cookie: daLoja });
    expect(aparelhoDe(naLoja)).toBe(daLoja);
    expect(await aparelhoConhecidoDaPessoa(db, daLoja.split("=")[1]!, p.id)).toBe(true);
  });

  it("BAIXO: o prazo do aparelho conta da última entrada (400 dias sem entrar: deixa de valer; entrar de novo renova)", async () => {
    const p = await novaPessoa("caixa");
    const aparelho = aparelhoDe(await entrarPor(p.login, SENHA, { ip: novoIp() }));
    const token = aparelho.split("=")[1]!;
    expect(await aparelhoConhecidoDaPessoa(db, token, p.id)).toBe(true);
    await sql`UPDATE aparelho_conhecido_pessoa SET ultima_em = now() - interval '401 days' WHERE usuario_id = ${p.id}`.execute(db);
    expect(await aparelhoConhecidoDaPessoa(db, token, p.id)).toBe(false);
    const de_novo = await entrarPor(p.login, SENHA, { ip: novoIp(), cookie: aparelho });
    expect(aparelhoDe(de_novo)).toBe(aparelho);
    expect(await aparelhoConhecidoDaPessoa(db, token, p.id)).toBe(true);
  });

  it("BAIXO: quem entrou também tem um teto alto por endereço (várias sessões não somam os tetos)", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const ip = novoIp();
      const a = (await entrarPor((await novaPessoa("caixa")).login, SENHA, { ip: novoIp() })).headers.get("set-cookie")!.split(";")[0]!;
      const b = (await entrarPor((await novaPessoa("caixa")).login, SENHA, { ip: novoIp() })).headers.get("set-cookie")!.split(";")[0]!;
      usarLimitesDaGestao({ geralQuemEntrouPorEndereco: 3 });
      try {
        const st = [];
        for (const cookie of [a, b, a, b]) st.push((await r.quemSouEu(pedido("/api/eu", { ip, metodo: "GET", cookie }))).status);
        expect(st).toEqual([200, 200, 200, 429]);
      } finally {
        usarLimitesDaGestao();
      }
    });
  });

  it("MÉDIO 4: em produção, sem o endereço de quem pede, erro no log uma vez e aviso aos sócios e ao programador", async () => {
    esquecerAvisoSemEndereco();
    const desde = (await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM aviso`.execute(db)).rows[0]!.id;
    const erros: string[] = [];
    const original = console.error;
    console.error = (m: unknown) => void erros.push(String(m));
    try {
      await conferirEnderecoConfiavel(db, null, true);
      await conferirEnderecoConfiavel(db, null, true);
      await conferirEnderecoConfiavel(db, "203.0.113.9", true);
      await conferirEnderecoConfiavel(db, null, false);
    } finally {
      console.error = original;
      esquecerAvisoSemEndereco();
    }
    expect(erros.filter((e) => e.includes("CONFIAR_PROXY"))).toHaveLength(1);
    const avisos = await sql<{ para_cargos: string[]; prioridade: string }>`
      SELECT para_cargos, prioridade FROM aviso WHERE id > ${desde}::bigint AND tipo = 'gestao_sem_endereco'`.execute(db);
    expect(avisos.rows.length).toBeGreaterThan(0);
    expect(avisos.rows[0]!.para_cargos.sort()).toEqual(["dono", "programador"]);
    expect(avisos.rows[0]!.prioridade).toBe("urgente");
  });

  it("de fora, a pessoa sócia: os sócios investidores recebem o aviso (com outra chave que o do bloqueio no aparelho)", async () => {
    const p = await novaPessoa("dono", "dono");
    const desde = (await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM aviso`.execute(db)).rows[0]!.id;
    const ip = novoIp();
    for (let i = 0; i < 5; i++) await entrarPor(p.login, "senha-errada-de-fora", { ip });
    const avisos = await sql<{ texto: string; operacao: string }>`
      SELECT texto, dados->>'operacao' AS operacao FROM aviso
      WHERE id > ${desde}::bigint AND tipo = ${TIPO_DO_AVISO_DO_SOCIO} AND dados->'alvoId' = ${JSON.stringify(p.id)}::jsonb`.execute(db);
    expect(avisos.rows.length).toBeGreaterThan(0);
    expect(new Set(avisos.rows.map((a) => a.operacao))).toEqual(new Set(["login_bloqueado_de_fora"]));
    expect(avisos.rows[0]!.texto).toContain("fora dos aparelhos conhecidos");
  });
});

describe("A1: segundo fator, estação e fusível geral", () => {
  it("segundo fator sem sessão: limite por endereço antes de tudo; a recusa sem sessão tem teto por janela na auditoria", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const antes = await auditoriaSemQuem("segundo_fator.confirmar", "sem_sessao");
      for (let vez = 0; vez < 3; vez++) {
        const ip = novoIp();
        const st = [];
        for (let i = 0; i < 25; i++) st.push((await r.confirmarSegundo(pedido("/api/sessao/segundo-fator", { corpo: { codigo: "123456" }, ip }))).status);
        expect(st.slice(0, 20)).toEqual(Array(20).fill(401));
        expect(st.slice(20)).toEqual(Array(5).fill(429));
        expect(await auditoriaDoIp(ip, "segundo_fator.confirmar")).toBe(1); // a recusa do limite, uma vez por endereço
      }
      // 60 recusas sem sessão de 3 endereços: no máximo o teto da janela na auditoria.
      expect((await auditoriaSemQuem("segundo_fator.confirmar", "sem_sessao")) - antes).toBeLessThanOrEqual(AUDITORIA_SEM_QUEM_POR_JANELA);
    });
  });

  it("estação sem o cookie: limite por endereço; a recusa sem estação tem teto por janela na auditoria", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const antes = await auditoriaSemQuem("estacao.acesso", "sem_token");
      for (let vez = 0; vez < 3; vez++) {
        const ip = novoIp();
        const st = [];
        for (let i = 0; i < 25; i++) st.push((await r.entrarEstacao(pedido("/api/estacao/entrar", { corpo: { usuarioId: 1, codigo: "1234" }, ip }))).status);
        expect(st.slice(0, 20)).toEqual(Array(20).fill(401));
        expect(st.slice(20)).toEqual(Array(5).fill(429));
      }
      expect((await auditoriaSemQuem("estacao.acesso", "sem_token")) - antes).toBeLessThanOrEqual(AUDITORIA_SEM_QUEM_POR_JANELA);
    });
  });

  it("cada porta da estação, sozinha, tem o limite: por endereço sem o cookie e por estação com ele", async () => {
    const gestor = await atorDoCargo(db, "gerente_geral");
    const portas = { entrar: r.entrarEstacao, ativar: r.ativarEstacao, sair: r.sairEstacao };
    for (const [porta, chamar] of Object.entries(portas))
      await noMesmoMinutoDoRelogio(async () => {
        usarLimitesDaGestao({ estacaoSemEstacaoPorEndereco: 3, estacaoPorEstacao: 4 });
        try {
          const vezes = async (n: number, cookie?: string) => {
            const st = [];
            for (let i = 0; i < n; i++) st.push((await chamar(pedido(`/api/estacao/${porta}`, { corpo: { usuarioId: 1, codigo: "x" }, ip, cookie }))).status);
            return st;
          };
          const ip = novoIp();
          const sem = await vezes(5);
          expect(sem.slice(0, 3), porta).not.toContain(429);
          expect(sem.slice(3), porta).toEqual([429, 429]);
          // A estação cadastrada, no mesmo endereço já recusado, conta pela estação.
          const { token } = await cadastrarEstacao(db, gestor, { nome: `Limite ${porta} ${randomInt(1e9)}` });
          const com = await vezes(6, `erp_estacao=${token}`);
          expect(com.slice(0, 4), porta).not.toContain(429);
          expect(com.slice(4), porta).toEqual([429, 429]);
        } finally {
          usarLimitesDaGestao();
        }
      });
  });

  it("fusível geral: quem não entrou conta por endereço (com o limite baixado para o teste)", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      usarLimitesDaGestao({ geralSemEntrarPorEndereco: 15 });
      try {
        const ip = novoIp();
        const st = [];
        for (let i = 0; i < 20; i++) st.push((await r.quemSouEu(pedido("/api/eu", { ip, metodo: "GET" }))).status);
        expect(st.slice(0, 15)).toEqual(Array(15).fill(401));
        expect(st.slice(15)).toEqual(Array(5).fill(429));
        // Outro endereço não é afetado.
        expect((await r.quemSouEu(pedido("/api/eu", { ip: novoIp(), metodo: "GET" }))).status).toBe(401);
      } finally {
        usarLimitesDaGestao();
      }
    });
  });

  it("ALTO da revisão: rajada sem login no endereço da loja (wi-fi aberto) não derruba o caixa logado no mesmo endereço", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const loja = novoIp();
      const caixa = await novaPessoa("caixa");
      const entrada = await entrarPor(caixa.login, SENHA, { ip: loja });
      const sessao = (entrada.headers.get("set-cookie") ?? "").split(";")[0]!;
      usarLimitesDaGestao({ geralSemEntrarPorEndereco: 10 });
      try {
        // O cliente no wi-fi: sem login, do mesmo endereço.
        const st = [];
        for (let i = 0; i < 15; i++) st.push((await r.quemSouEu(pedido("/api/eu", { ip: loja, metodo: "GET" }))).status);
        expect(st.slice(10)).toEqual(Array(5).fill(429));
        // O caixa, no mesmo endereço, continua: conta pela sessão dele.
        for (let i = 0; i < 5; i++) expect((await r.quemSouEu(pedido("/api/eu", { ip: loja, metodo: "GET", cookie: sessao }))).status).toBe(200);
        // Um cookie de sessão inventado conta pelo endereço (não abre um balde novo).
        expect((await r.quemSouEu(pedido("/api/eu", { ip: loja, metodo: "GET", cookie: "erp_sessao=inventado" }))).status).toBe(429);
      } finally {
        usarLimitesDaGestao();
      }
    });
  });

  it("ALTO da revisão: o segundo fator conta por pessoa, depois da senha certa (não pelo endereço)", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const p = await novaPessoa("administrador");
      const entrada = await entrarPor(p.login, SENHA, { ip: novoIp() });
      const sessao = (entrada.headers.get("set-cookie") ?? "").split(";")[0]!;
      usarLimitesDaGestao({ segundoFatorPorPessoa: 3 });
      try {
        // Cada tentativa de um endereço diferente: trocar de endereço não dá mais chances.
        const st = [];
        for (let i = 0; i < 4; i++) st.push(await r.confirmarSegundo(pedido("/api/sessao/segundo-fator", { corpo: { codigo: "000000" }, ip: novoIp(), cookie: sessao })));
        expect(st.slice(0, 3).map((x) => x.status)).not.toContain(429);
        expect(st[3]!.status).toBe(429);
        expect(((await st[3]!.json()) as { mensagem: string }).mensagem).toMatch(/Muitos pedidos seguidos/);
        // Outra pessoa, no mesmo endereço, não é afetada.
        const q = await novaPessoa("administrador");
        const outra = (await entrarPor(q.login, SENHA, { ip: novoIp() })).headers.get("set-cookie")!.split(";")[0]!;
        expect((await r.confirmarSegundo(pedido("/api/sessao/segundo-fator", { corpo: { codigo: "000000" }, ip: novoIp(), cookie: outra }))).status).not.toBe(429);
      } finally {
        usarLimitesDaGestao();
      }
    });
  });

  it("estação: um cookie erp_estacao sorteado a cada pedido conta pelo endereço (não abre baldes novos)", async () => {
    await noMesmoMinutoDoRelogio(async () => {
      const ip = novoIp();
      const st = [];
      for (let i = 0; i < 25; i++)
        st.push((await r.entrarEstacao(pedido("/api/estacao/entrar", { corpo: { usuarioId: 1, codigo: "1234" }, ip, cookie: `erp_estacao=sorteado-${i}-${randomInt(1e9)}` }))).status);
      expect(st.slice(0, 20)).toEqual(Array(20).fill(401));
      expect(st.slice(20)).toEqual(Array(5).fill(429));
    });
  });

  it("sem o endereço do proxy (CONFIAR_PROXY desligado) os limites por endereço não contam: valem os por pessoa", async () => {
    process.env.CONFIAR_PROXY = "0";
    try {
      usarLimitesDaGestao({ geralSemEntrarPorEndereco: 1, entrarPorEndereco: 1 });
      for (let i = 0; i < 3; i++) expect((await r.quemSouEu(pedido("/api/eu", { ip: "203.0.113.1", metodo: "GET" }))).status).toBe(401);
    } finally {
      usarLimitesDaGestao();
      process.env.CONFIAR_PROXY = "1";
    }
  });
});

describe("A2: corpo do pedido com teto", () => {
  it("nenhuma rota lê mais que o teto padrão de quem não entrou (varre todas as rotas exportadas)", async () => {
    process.env.CONFIAR_PROXY = "0"; // sem o fusível: muitas rotas seguidas
    try {
      const fora = new Set(["usarBanco", "usarBancoDoEnvio", "esquecerSaudeGuardada", "usarProvedorPix", "usarProvedorCartao", "usarEmissorFiscal", "usarProvedorCartaoPresencial", "usarTratadorDoAvisoPresencial"]);
      const leram: string[] = [];
      const aceitas: string[] = [];
      let rotas = 0;
      for (const [nome, fn] of Object.entries(r)) {
        if (typeof fn !== "function" || fora.has(nome) || /^[A-Z]/.test(nome)) continue;
        rotas++;
        const { stream, lido } = corpoSemFim();
        const resp = (await (fn as (req: Request, p: Record<string, string>) => Promise<Response>)(comFluxo("/api/qualquer", stream), {
          id: "1",
          cnpj: "00000000000000",
          provedor: "ninguem",
          codigo: "x",
        })) as Response;
        if (resp.status < 300) aceitas.push(nome);
        // Leu no máximo o teto padrão (e a folga do fluxo).
        if (lido.bytes > CORPO_PADRAO_BYTES + FOLGA_DO_FLUXO) leram.push(`${nome}: ${lido.bytes}`);
      }
      expect(rotas).toBeGreaterThan(300);
      expect(leram).toEqual([]);
      // Sem sessão, só as rotas públicas respondem bem (sair sem sessão só apaga o cookie; a saúde é pública; a situação do
      // aparelho, da decisão 0075, só diz se ESTE aparelho está liberado e não lê o corpo).
      expect(aceitas.sort()).toEqual(["sairDaSessao", "saude", "verSituacaoDoAparelho"]);
    } finally {
      process.env.CONFIAR_PROXY = "1";
    }
  }, 120_000);

  it("entrar com 300 MB declarados: 413 sem ler; em fluxo sem tamanho: 413 depois de no máximo 4 KB (e a folga do fluxo)", async () => {
    const ip = novoIp();
    const declarado = await r.entrarNaSessao(comFluxo("/api/sessao", corpoSemFim().stream, { "content-length": String(300 * 1024 * 1024), "x-forwarded-for": ip }));
    expect(declarado.status).toBe(413);
    const { stream, lido } = corpoSemFim();
    const semTamanho = await r.entrarNaSessao(comFluxo("/api/sessao", stream, { "x-forwarded-for": novoIp() }));
    expect(semTamanho.status).toBe(413);
    expect(lido.bytes).toBeLessThanOrEqual(r.CORPO_DA_ENTRADA_BYTES + FOLGA_DO_FLUXO);
    // O corpo de verdade (até com a senha nova da troca da provisória) cabe com folga.
    const cheio = { login: "x".repeat(100), senha: "ç".repeat(200), novaSenha: "ã".repeat(200) };
    expect(JSON.stringify(cheio).length).toBeLessThan(r.CORPO_DA_ENTRADA_BYTES);
    expect((await r.entrarNaSessao(pedido("/api/sessao", { corpo: cheio, ip: novoIp() }))).status).toBe(401);
  });

  it("sem sessão, mudar as preferências com 1 MB: 413 sem ler tudo (antes: lia os 300 MB e só então dizia 401)", async () => {
    const { stream, lido } = corpoSemFim(1024 * 1024);
    const resp = await r.mudarMinhasPreferencias(comFluxo("/api/eu/preferencias", stream));
    expect(resp.status).toBe(413);
    expect(lido.bytes).toBeLessThanOrEqual(CORPO_PADRAO_BYTES + FOLGA_DO_FLUXO);
  });

  it("a rota que precisa de mais aceita até o teto dela: a lista colada de 60 mil letras (mais que 64 KB) é lida", async () => {
    process.env.CONFIAR_PROXY = "0";
    try {
      const entrada = await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login: "gerente", senha: "senha-de-teste-123" } }));
      expect(entrada.status).toBe(200);
      const cookie = (entrada.headers.get("set-cookie") ?? "").split(";")[0]!;
      const linha = "Açúcar refinado união 1 kg\n";
      const texto = linha.repeat(Math.floor(59_000 / linha.length));
      expect(new TextEncoder().encode(JSON.stringify({ texto })).length).toBeGreaterThan(CORPO_PADRAO_BYTES);
      const resp = await r.lerLista(pedido("/api/cadastros/lista", { corpo: { texto }, cookie }));
      expect(resp.status).toBe(200);
      // Passou do teto da rota: 413.
      const grande = await r.lerLista(pedido("/api/cadastros/lista", { corpo: { texto: "x".repeat(300 * 1024) }, cookie }));
      expect(grande.status).toBe(413);
    } finally {
      process.env.CONFIAR_PROXY = "1";
    }
  });
});
