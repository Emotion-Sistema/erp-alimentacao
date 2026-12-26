/**
 * A conta do app no totem pela API da loja (PR T3b; decisão 0066, H11 a H16; migração 0124). Contra PostgreSQL real, a loja
 * no papel dela (erp_loja), só dados fictícios: Origin obrigatório, sem conta logada pede para entrar, a prévia e a conexão
 * com a resposta sem dado pessoal além do primeiro nome, a mesma mensagem para o código que não serve, "Desconectar" e o
 * limite por aparelho (por minuto).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cadastrarTotem, confirmarContaNoTotem, ENTRE_PARA_CONECTAR, enviadorSimulado, parearTotem, qrDaContaNoTotem, QR_DO_TOTEM_NAO_SERVIU, situacaoDaContaNoTotem, VERSAO_DO_ACEITE, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";

let db: Banco;
let lojaDb: Banco;
let socio: Ator;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  lojaDb = await bancoDaLoja(db);
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  socio = await atorDoCargo(db, "gerente_geral");
  await zerarCodigosDoSocio();
});
/** O teto de códigos de pareamento por pessoa e por hora (H37) é do banco inteiro: nem os outros arquivos gastam o daqui, nem o contrário. */
const zerarCodigosDoSocio = () => sql`DELETE FROM limite_tentativa WHERE chave = ${`totem_codigo:gerar:${socio.usuarioId}`}`.execute(db);
afterAll(async () => {
  if (socio) await zerarCodigosDoSocio();
  await lojaDb.destroy();
  await db.destroy();
});

function req(caminho: string, opcoes: { corpo?: unknown; cookie?: string; origem?: string | null } = {}) {
  const headers: Record<string, string> = { host: "localhost:3001", "content-type": "application/json" };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null) headers.origin = opcoes.origem ?? BASE;
  return new Request(`${BASE}${caminho}`, { method: "POST", headers, body: JSON.stringify(opcoes.corpo ?? {}) });
}
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });

async function entrarPelaApi(): Promise<{ cookie: string; email: string }> {
  const email = `totem.api.${s}.${++n}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Ana Beatriz Rocha", telefone: "32999995555", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return { cookie: r.headers.get("set-cookie")!.split(";")[0]!, email };
}

async function totemComQr() {
  const g = await cadastrarTotem(db, socio, { nome: `Totem API ${s} ${++n}` });
  const p = await parearTotem(db, { codigo: g.codigo }, { ip: `10.88.0.${n}` });
  const qr = await qrDaContaNoTotem(db, p.token);
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${g.totemId}`.execute(db)).rows[0]!.ref;
  return { id: g.totemId, ref, nome: g.nome, token: p.token, qr };
}

describe("API da conta: conectar ao totem", () => {
  it("todo POST exige o Origin da loja; sem conta logada pede para entrar", async () => {
    const t = await totemComQr();
    for (const origem of [null, "https://outro-site.example"])
      for (const acao of ["totem-previa", "totem-conectar", "totem-sair", "totem-ver", "totem-autorizar"]) expect((await agir(acao, { corpo: { codigo: t.qr.codigo }, origem })).status, acao).toBe(403);
    const r = await agir("totem-previa", { corpo: { codigo: t.qr.codigo } });
    expect(r.status).toBe(401);
    expect((await r.json()).mensagem).toBe(ENTRE_PARA_CONECTAR);
    expect((await agir("totem-conectar", { corpo: { codigo: t.qr.codigo, totemRef: t.ref } })).status).toBe(401);
    expect(await (await agir("totem-ver")).json()).toEqual({ conexao: null, confirmacao: null });
    expect((await agir("totem-autorizar", { corpo: { ref: randomUUID(), digitos: "12" } })).status).toBe(401);
  });

  it("prévia, conectar, ver e desconectar: só o primeiro nome volta; o código não serve de novo", async () => {
    const t = await totemComQr();
    const { cookie, email } = await entrarPelaApi();
    const previa = await agir("totem-previa", { cookie, corpo: { codigo: t.qr.codigo } });
    expect(previa.status).toBe(200);
    expect(previa.headers.get("cache-control")).toBe("no-store");
    expect(await previa.json()).toEqual({ totem: { ref: t.ref, nome: t.nome }, primeiroNome: "Ana" });
    const r = await agir("totem-conectar", { cookie, corpo: { codigo: t.qr.codigo, totemRef: t.ref } });
    expect(r.status).toBe(200);
    const corpo = await r.text();
    expect(JSON.parse(corpo)).toEqual({ conectado: true, totem: { nome: t.nome } });
    for (const dado of [email, "32999995555", "Beatriz", "Rocha"]) expect(corpo).not.toContain(dado);
    // H78: o totem pergunta "Você é Ana?"; o celular mostra que falta confirmar no totem.
    expect(await situacaoDaContaNoTotem(db, t.token, t.qr.codigoId)).toEqual({ estado: "confirmar", primeiroNome: "Ana" });
    expect(await (await agir("totem-ver", { cookie })).json()).toEqual({ conexao: { totem: { nome: t.nome }, desde: expect.any(String), confirmada: false }, confirmacao: null });
    await confirmarContaNoTotem(db, t.token);
    expect(await situacaoDaContaNoTotem(db, t.token, t.qr.codigoId)).toEqual({ estado: "conectado", conta: { primeiroNome: "Ana", pontos: null } });
    expect(await (await agir("totem-ver", { cookie })).json()).toEqual({ conexao: { totem: { nome: t.nome }, desde: expect.any(String), confirmada: true }, confirmacao: null });

    // O mesmo código de novo (até no mesmo celular): 409 com a mensagem única.
    const outro = await entrarPelaApi();
    for (const c of [cookie, outro.cookie]) {
      const x = await agir("totem-conectar", { cookie: c, corpo: { codigo: t.qr.codigo, totemRef: t.ref } });
      expect(x.status).toBe(409);
      expect((await x.json()).mensagem).toBe(QR_DO_TOTEM_NAO_SERVIU);
    }
    expect(await (await agir("totem-sair", { cookie })).json()).toEqual({ desconectou: true });
    expect(await (await agir("totem-ver", { cookie })).json()).toEqual({ conexao: null, confirmacao: null });
    expect(await situacaoDaContaNoTotem(db, t.token, t.qr.codigoId)).toEqual({ estado: "livre", fim: "desconectado" });
  });

  it("PR T3b parte 2b: o celular vê o que o totem pediu (sem os 2 dígitos) e \"Usar\" com os dígitos; errados contam; corpo estranho, 400", async () => {
    const t = await totemComQr();
    const { cookie } = await entrarPelaApi();
    expect((await agir("totem-conectar", { cookie, corpo: { codigo: t.qr.codigo, totemRef: t.ref } })).status).toBe(200);
    await confirmarContaNoTotem(db, t.token);
    // O pedido de confirmação do totem, gravado direto (o caminho do totem, com o desconto calculado, tem os próprios testes).
    const ref = (
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        return (
          await sql<{ ref: string }>`INSERT INTO totem_conta_autorizacao (ref, conexao_id, digitos, desconto_tipo, desconto_centavos, subtotal_centavos, premios, resgate_pontos, pedida_em, expira_em, erros)
            SELECT gen_random_uuid(), x.id, '58', 'funcionario', 300, 2000, '{}', 0, now(), now() + interval '10 minutes', 0 FROM totem_conta_conexao x
            WHERE x.totem_id = ${t.id} AND x.encerrada_em IS NULL RETURNING ref`.execute(trx)
        ).rows[0]!.ref;
      })
    );
    const ver = await (await agir("totem-ver", { cookie })).text();
    expect(JSON.parse(ver).confirmacao).toEqual({
      ref,
      totem: { nome: t.nome },
      desconto: { tipo: "funcionario", texto: "Desconto de funcionário", centavos: 300 },
      subtotalCentavos: 2000,
      totalCentavos: 1700,
      premios: [],
      resgatePontos: 0,
      venceEm: expect.any(String),
      autorizada: false,
      tentativasRestantes: 3,
    });
    expect(ver).not.toContain('"58"');
    const errado = await agir("totem-autorizar", { cookie, corpo: { ref, digitos: "11" } });
    expect(errado.status).toBe(409);
    expect((await errado.json()).mensagem).toMatch(/restam 2 tentativas/);
    expect((await agir("totem-autorizar", { cookie, corpo: { ref, digitos: "58", totemId: 1 } })).status).toBe(400);
    expect((await agir("totem-autorizar", { cookie, corpo: { ref: "x", digitos: "58" } })).status).toBe(400);
    const certo = await agir("totem-autorizar", { cookie, corpo: { ref, digitos: "58" } });
    expect(certo.status).toBe(200);
    expect(await certo.json()).toEqual({ autorizada: true });
    expect((await (await agir("totem-ver", { cookie })).json()).confirmacao).toMatchObject({ autorizada: true, tentativasRestantes: 2 });
    // Outra conta, com a ref e os dígitos: a mesma mensagem de "não serve".
    const outra = await entrarPelaApi();
    const x = await agir("totem-autorizar", { cookie: outra.cookie, corpo: { ref, digitos: "58" } });
    expect(x.status).toBe(409);
    expect((await x.json()).mensagem).toMatch(/não vale mais/);
  });

  it("código de outro totem e corpo estranho: recusados", async () => {
    const a = await totemComQr();
    const b = await totemComQr();
    const { cookie } = await entrarPelaApi();
    const x = await agir("totem-conectar", { cookie, corpo: { codigo: a.qr.codigo, totemRef: b.ref } });
    expect(x.status).toBe(409);
    expect((await x.json()).mensagem).toBe(QR_DO_TOTEM_NAO_SERVIU);
    expect((await agir("totem-conectar", { cookie, corpo: { codigo: a.qr.codigo, totemRef: a.ref, contaId: 1 } })).status).toBe(400);
    expect((await agir("totem-previa", { cookie, corpo: { codigo: "x".repeat(500) } })).status).toBe(400);
  });

  it("limite por aparelho: 20 toques de conectar por minuto (o 21º recebe 429)", async () => {
    const { cookie } = await entrarPelaApi();
    const status = await naMesmaJanela(db, ["minuto"], async () => {
      const st: number[] = [];
      for (let i = 0; i < 21; i++) st.push((await agir("totem-previa", { cookie, corpo: { codigo: "C".repeat(43) } })).status);
      return st;
    });
    expect(status.slice(0, 20).every((x) => x === 409)).toBe(true);
    expect(status[20]).toBe(429);
  });
});
