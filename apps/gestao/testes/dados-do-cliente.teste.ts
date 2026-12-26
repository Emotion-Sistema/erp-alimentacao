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
import { criarBanco, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  CARGOS,
  enviadorSimulado,
  entrarComCodigo,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  pedirCodigoDeEntrada,
  salvarBairroDaLojaOnline,
  salvarConvenio,
  salvarPessoaDoConvenio,
  semear,
  SENHA_DE_TESTE,
  VERSAO_DO_ACEITE,
} from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { anotarConvenios } from "../../../packages/dominio/testes/apoio-convenios";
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

/** Desliga os convênios que o teste criou (apoio-convenios). */
let desligarConvenios: () => Promise<void>;
beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  // Um cliente com conta, endereço e carrinho guardados.
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: EMAIL }, enviadorSimulado);
  const e = await entrarComCodigo(db, { email: EMAIL, codigo: codigoDeTeste, cadastro: { nome: NOME, telefone: TELEFONE, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!e.entrou) throw new Error("não entrou");
  // O endereço guardado num bairro da área de entrega, e um pedido de vínculo com um convênio (a gestão vê esse pedido).
  const gerente = await atorDoCargo(db, "gerente_geral");
  const dono = await atorDoCargo(db, "dono");
  desligarConvenios = await anotarConvenios(db, dono);
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro Gestão ${s}`, taxaCentavos: 500, minutosEntrega: 10 });
  const bairroId = v.bairros.find((b) => b.nome === `Bairro Gestão ${s}`)!.id;
  await guardarNaContaDoCliente(db, e.segredo, { endereco: { bairroId, rua: RUA, numero: "10" } });
  const convenio = await salvarConvenio(db, dono, {
    regras: { empresa: `Empresa Gestão ${s}`, cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null, desconto: { tipo: "porcento", porcento: 10 }, categorias: null, dias: [0, 1, 2, 3, 4, 5, 6], horario: null, identificacao: "codigo", quemPaga: "pessoa", limite: null, canais: ["delivery"] },
  });
  await salvarPessoaDoConvenio(db, dono, { convenioId: convenio.id, nome: `Pessoa da Lista ${s}`, codigo: `GES${s}` });
  await ligarContaAoConvenio(db, e.segredo, { codigo: `GES${s}` });
});
afterAll(async () => {
  await desligarConvenios();
  await db.destroy();
});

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
      // Sem engolir erro: toda leitura responde (200, ou a recusa do cargo, ou falta de parâmetro), nunca 500.
      const resposta = await ver(req(`/api/${nome}`, "GET", cookie), { params: Promise.resolve({ id: "1" }) });
      expect(resposta.status, `${cargo} ${nome}`).not.toBe(500);
      respostas.push(`${nome}: ${await resposta.text()}`);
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

  it("quem cuida dos convênios vê o pedido de vínculo só com o e-mail mascarado (para confirmar com a pessoa)", async () => {
    const cookie = await entrarComo("dono");
    const lista = (await (await r.verPedidosDeVinculo(req("/api/convenios/vinculos", "GET", cookie))).json()) as { pessoa: string; emailMascarado: string; situacao: string }[];
    expect(lista.find((p) => p.pessoa === `Pessoa da Lista ${s}`)).toMatchObject({ situacao: "pendente", emailMascarado: "cl***@exemplo.com" });
  });

  it("a seção Loja online mostra só quantas contas existem (para quem configura a loja)", async () => {
    const cookie = await entrarComo("gerente");
    const g = (await (await r.verLojaOnlineNaGestao(req("/api/loja-online", "GET", cookie))).json()) as { contasDeClientes: number };
    expect(g.contasDeClientes).toBeGreaterThanOrEqual(1);
  });
});
