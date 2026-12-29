/**
 * O vídeo das TVs de produtos pelo pendrive, lado do servidor (E34; decisão 0080), contra o PostgreSQL de
 * verdade: só entra produto À VENDA agora na loja e com foto; o preço é o da loja (nunca o do delivery), com "a partir de"
 * quando o tamanho muda o preço; o produto marcado "acabou", o inativo e o sem foto ficam de fora; a foto é só a ativa de
 * produto ativo; quem pode (cada cargo da matriz, `tvs.gerenciar`) e a recusa na auditoria. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  fotoParaOPendrive,
  marcarAcabou,
  pode,
  produtosParaOPendrive,
  removerFotoDoProduto,
  salvarCategoria,
  salvarFotoDoProduto,
  salvarProduto,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let cozinheira: Ator;
let cat: number;
const s = randomUUID().slice(0, 6);
let n = 0;

const foto = async () =>
  (await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 200, g: 120, b: 40 } } }).jpeg().toBuffer()).toString("base64");
async function produto(extra: Record<string, unknown> = {}, comFoto = true) {
  const p = await salvarProduto(db, socio, { nome: `Pendrive ${s} ${++n}`, categoriaId: cat, precoCentavos: 2590, precoDeliveryCentavos: 3190, ...extra });
  const f = comFoto ? await salvarFotoDoProduto(db, socio, { produtoId: p.id, arquivo: await foto() }) : null;
  return { id: p.id, fotoId: f?.id ?? null };
}
const meus = async (quem: Ator = socio) => {
  const l = await produtosParaOPendrive(db, quem);
  return { ...l, produtos: l.produtos.filter((p) => p.nome.startsWith(`Pendrive ${s} `)) };
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  cat = (await salvarCategoria(db, socio, { nome: `Pendrive ${s}` })).id;
});
afterAll(() => db.destroy());

describe("os produtos do vídeo", () => {
  it("só os à venda agora, com foto, na ordem do cardápio; o preço é o da loja, nunca o do delivery", async () => {
    const a = await produto();
    const b = await produto();
    const semFoto = await produto({}, false);
    const acabou = await produto();
    await marcarAcabou(db, cozinheira, { produtoId: acabou.id });
    const inativo = await produto();
    await sql`UPDATE produto SET ativo = false WHERE id = ${inativo.id}`.execute(db);
    const l = await meus();
    expect(l.produtos.map((p) => p.id)).toEqual([a.id, b.id]);
    expect(l.produtos[0]).toEqual({ id: a.id, nome: `Pendrive ${s} 1`, categoria: `Pendrive ${s}`, precoCentavos: 2590, aPartirDe: false, situacao: "disponivel", fotoVersao: String(a.fotoId) });
    // O sem foto à venda conta para a tela avisar; o que acabou e o inativo nem contam (não estão à venda).
    expect(l.produtos.map((p) => p.id)).not.toContain(semFoto.id);
    expect(l.semFoto).toBeGreaterThanOrEqual(1);
    expect(new Date(l.lidoEm).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("tamanhos de preço diferente: o menor, com \"a partir de\"; tamanhos do mesmo preço, sem", async () => {
    const varia = await produto({ tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 700, acrescimoDeliveryCentavos: 900 }] });
    const igual = await produto({ tamanhos: [{ nome: "Lata", acrescimoCentavos: 300 }, { nome: "Garrafa", acrescimoCentavos: 300 }] });
    const l = await meus();
    expect(l.produtos.find((p) => p.id === varia.id)).toMatchObject({ precoCentavos: 2590, aPartirDe: true });
    expect(l.produtos.find((p) => p.id === igual.id)).toMatchObject({ precoCentavos: 2890, aPartirDe: false });
  });

  it("o preço de agora: mudou no cadastro, a lista já vem com o novo", async () => {
    const p = await produto();
    await salvarProduto(db, socio, { id: p.id, nome: `Pendrive ${s} preço`, categoriaId: cat, precoCentavos: 4100, precoDeliveryCentavos: 4500 });
    expect((await meus()).produtos.find((x) => x.id === p.id)).toMatchObject({ nome: `Pendrive ${s} preço`, precoCentavos: 4100 });
  });
});

describe("a foto do vídeo", () => {
  it("só a foto ativa de produto ativo; a trocada, a tirada e a de produto inativo, não; número torto, não", async () => {
    const p = await produto();
    const f = await fotoParaOPendrive(db, socio, String(p.fotoId));
    expect(f.tipo).toBe("image/webp");
    expect((await sharp(f.conteudo).metadata()).format).toBe("webp");
    // Trocar a foto: a antiga deixa de servir; a nova serve.
    const nova = await salvarFotoDoProduto(db, socio, { produtoId: p.id, arquivo: await foto() });
    expect((await erroDe(fotoParaOPendrive(db, socio, String(p.fotoId)))).codigo).toBe("nao_encontrado");
    expect((await fotoParaOPendrive(db, socio, String(nova.id))).sha256).toBe(nova.sha256);
    await removerFotoDoProduto(db, socio, { produtoId: p.id });
    expect((await erroDe(fotoParaOPendrive(db, socio, String(nova.id)))).codigo).toBe("nao_encontrado");
    const q = await produto();
    await sql`UPDATE produto SET ativo = false WHERE id = ${q.id}`.execute(db);
    expect((await erroDe(fotoParaOPendrive(db, socio, String(q.fotoId)))).codigo).toBe("nao_encontrado");
    for (const torto of ["0", "01", " 1", "1e3", "0x1", "-1", "99999999999", "", null, 1.5])
      expect((await erroDe(fotoParaOPendrive(db, socio, torto))).codigo, String(torto)).toBe("nao_encontrado");
  });
});

describe("quem pode: tvs.gerenciar (sócios, administrador e programador; a mesma das TVs de senhas)", () => {
  it.each(CARGOS)("%s", async (cargo) => {
    const quem = await atorDoCargo(db, cargo);
    const antes = (await sql<{ m: string | null }>`SELECT max(id) AS m FROM auditoria`.execute(db)).rows[0]!.m ?? "0";
    if (pode(cargo, "tvs.gerenciar")) {
      expect(Array.isArray((await produtosParaOPendrive(db, quem)).produtos)).toBe(true);
      return;
    }
    expect((await erroDe(produtosParaOPendrive(db, quem))).codigo).toBe("sem_permissao");
    expect((await erroDe(fotoParaOPendrive(db, quem, "1"))).codigo).toBe("sem_permissao");
    const recusas = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE id > ${antes} AND usuario_id = ${quem.usuarioId} AND acao = 'tvs.gerenciar' AND resultado = 'recusado' AND alvo_tipo = 'pendrive'`.execute(db)
    ).rows[0]!.n;
    expect(recusas).toBe(2);
  });

  it("sem sessão: recusado", async () => {
    expect((await erroDe(produtosParaOPendrive(db, null))).codigo).toBe("nao_autenticado");
  });

  it("o gerente (não sócio), o supervisor e o caixa não fazem o vídeo", () => {
    for (const c of ["gerente", "supervisor", "caixa", "atendente"] as const) expect(pode(c, "tvs.gerenciar"), c).toBe(false);
    for (const c of ["dono", "gerente_geral", "administrador", "programador"] as const) expect(pode(c, "tvs.gerenciar"), c).toBe(true);
  });
});
