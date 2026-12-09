/**
 * Quem na gestão vê o telefone (e o nome e o e-mail) do cliente da loja online? NINGUÉM nesta etapa (E26 parte 2,
 * decisão 0053): a gestão só conta quantas contas existem. O telefone vai para quem prepara e entrega junto com o pedido
 * pago (E27 a E29), com permissão própria.
 * Conferido pela API, como a pessoa faria: entra com cada cargo e chama TODAS as leituras da gestão (as rotas "ver...",
 * a busca geral pelo telefone, pelo e-mail e pelo nome, e a auditoria). Nenhuma resposta pode trazer o dado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, type Banco } from "@erp/banco";
import { CARGOS, enviadorSimulado, entrarComCodigo, guardarNaContaDoCliente, pedirCodigoDeEntrada, semear, SENHA_DE_TESTE, VERSAO_DO_ACEITE } from "@erp/dominio";
import * as r from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
let db: Banco;
const s = randomUUID().slice(0, 8).replace(/-/g, "");
const EMAIL = `cliente.gestao.${s}@exemplo.com`;
const NOME = `Cliente Gestao ${s}`;
const TELEFONE = `3298${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;
const RUA = `Rua Escondida ${s}`;

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/** Entra pela API como a pessoa faria, passando o segundo fator quando o cargo exige. */
async function entrarComo(login: string): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const novo = await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}));
  const { segredo } = (await novo.json()) as { segredo: string };
  const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
  expect((await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo }))).status).toBe(200);
  return cookie;
}

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  await semear(db);
  // Um cliente com conta, endereço e carrinho guardados.
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: EMAIL }, enviadorSimulado);
  const e = await entrarComCodigo(db, { email: EMAIL, codigo: codigoDeTeste, cadastro: { nome: NOME, telefone: TELEFONE, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!e.entrou) throw new Error("não entrou");
  const bairro = (await db.selectFrom("loja_online_bairro" as never).select("id" as never).executeTakeFirst()) as { id: number } | undefined;
  await guardarNaContaDoCliente(db, e.segredo, { ...(bairro ? { endereco: { bairroId: bairro.id, rua: RUA, numero: "10" } } : {}) });
});
afterAll(() => db.destroy());

/** Todas as leituras da gestão: as rotas exportadas que começam com "ver" (GET). */
const LEITURAS = Object.entries(r).filter(([nome, f]) => /^ver[A-Z]/.test(nome) && typeof f === "function") as [string, (req: Request, ctx?: unknown) => Promise<Response>][];

describe("dados do cliente da loja online na gestão (decisão 0053)", () => {
  it("existem leituras para conferir (a lista não ficou vazia por engano)", () => {
    expect(LEITURAS.length).toBeGreaterThan(50);
  });

  it.each(CARGOS)("%s: nenhuma leitura, busca ou auditoria traz o telefone, o e-mail, o nome ou o endereço do cliente", async (cargo) => {
    const cookie = await entrarComo(cargo.replace("_", "."));
    const respostas: string[] = [];
    for (const [nome, ver] of LEITURAS) {
      let texto = "";
      try {
        const resposta = await ver(req(`/api/${nome}`, "GET", cookie), { params: Promise.resolve({ id: "1" }) });
        texto = await resposta.text();
      } catch {
        // Leitura que precisa de outro formato: não respondeu nada (logo, nada vazou).
      }
      respostas.push(`${nome}: ${texto}`);
    }
    // A busca devolve o termo pesquisado (o que a pessoa digitou): conferem-se só os resultados.
    for (const q of [TELEFONE, EMAIL, NOME, s]) {
      const b = (await (await r.buscarGeral(req(`/api/busca?q=${encodeURIComponent(q)}`, "GET", cookie))).json()) as { grupos?: unknown };
      respostas.push(JSON.stringify(b.grupos ?? b));
    }
    respostas.push(await (await r.verAuditoria(req("/api/auditoria", "GET", cookie))).text());
    const tudo = respostas.join("\n");
    for (const dado of [TELEFONE, EMAIL, NOME, RUA]) expect(tudo.includes(dado), `${cargo} viu ${dado}`).toBe(false);
  });

  it("a seção Loja online mostra só quantas contas existem (para quem configura a loja)", async () => {
    const cookie = await entrarComo("gerente");
    const g = (await (await r.verLojaOnlineNaGestao(req("/api/loja-online", "GET", cookie))).json()) as { contasDeClientes: number };
    expect(g.contasDeClientes).toBeGreaterThanOrEqual(1);
  });
});
