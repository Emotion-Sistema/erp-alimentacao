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
import type { EscolhasDoCardapio } from "../src/cardapio-comum";
import {
  CARGOS,
  fotoParaOPendrive,
  marcarAcabou,
  pode,
  precoParaOPendrive,
  produtosParaOPendrive,
  removerFotoDoProduto,
  salvarCategoria,
  salvarGrupoDeAdicionais,
  salvarFicha,
  salvarFotoDoProduto,
  salvarIngrediente,
  salvarProduto,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { produtoComDoisMolhos } from "./caso-dois-molhos";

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

describe("o preço com escolha (revisão do PR 708, B1 e L2): o menor que a loja cobra", () => {
  it("escolha obrigatória paga: soma a mais barata e vira \"a partir de\"; a opcional não muda o preço", async () => {
    // O caso da revisão: R$ 20,00 com "Proteína" (mínimo 1): Frango +5, Picanha +15. A loja cobra no mínimo R$ 25,00.
    const proteina = await salvarGrupoDeAdicionais(db, socio, { nome: `Proteína ${s}`, minimo: 1, maximo: 1, itens: [{ nome: "Picanha", precoCentavos: 1500, maximoPorItem: 1 }, { nome: "Frango", precoCentavos: 500, maximoPorItem: 1 }] });
    const extras = await salvarGrupoDeAdicionais(db, socio, { nome: `Extras ${s}`, maximo: 2, itens: [{ nome: "Bacon", precoCentavos: 300, maximoPorItem: 2 }] });
    // Mínimo 2, cada item no máximo 1 vez: os dois mais baratos (100 + 200).
    const molhos = await salvarGrupoDeAdicionais(db, socio, { nome: `Molhos ${s}`, minimo: 2, maximo: 3, itens: [{ nome: "Alho", precoCentavos: 300, maximoPorItem: 1 }, { nome: "Ervas", precoCentavos: 100, maximoPorItem: 1 }, { nome: "Picante", precoCentavos: 200, maximoPorItem: 1 }] });
    const comProteina = await produto({ precoCentavos: 2000, precoDeliveryCentavos: 2600, gruposAdicionais: [proteina.id, extras.id] });
    const soExtras = await produto({ precoCentavos: 2000, precoDeliveryCentavos: 2600, gruposAdicionais: [extras.id] });
    const comMolhos = await produto({ precoCentavos: 2000, precoDeliveryCentavos: 2600, gruposAdicionais: [molhos.id] });
    const l = await meus();
    expect(l.produtos.find((p) => p.id === comProteina.id)).toMatchObject({ precoCentavos: 2500, aPartirDe: true });
    expect(l.produtos.find((p) => p.id === soExtras.id)).toMatchObject({ precoCentavos: 2000, aPartirDe: false });
    expect(l.produtos.find((p) => p.id === comMolhos.id)).toMatchObject({ precoCentavos: 2300, aPartirDe: true });
  });

  it("combo: a opção mais barata de cada parte; opções de preço diferente fazem \"a partir de\"", async () => {
    const lanche = await produto();
    const suco = await produto();
    const refri = await produto();
    const combo = await produto({
      precoCentavos: 3000,
      precoDeliveryCentavos: 3500,
      combo: {
        partes: [
          { nome: "Lanche", opcoes: [{ produtoId: lanche.id, tamanhoId: null, acrescimoCentavos: 250 }] },
          { nome: "Bebida", opcoes: [{ produtoId: suco.id, tamanhoId: null, acrescimoCentavos: 400 }, { produtoId: refri.id, tamanhoId: null, acrescimoCentavos: 0 }] },
        ],
      },
    });
    const soUmaOpcao = await produto({ precoCentavos: 1000, precoDeliveryCentavos: 1200, combo: { partes: [{ nome: "Lanche", opcoes: [{ produtoId: lanche.id, tamanhoId: null, acrescimoCentavos: 150 }] }] } });
    const l = await meus();
    expect(l.produtos.find((p) => p.id === combo.id)).toMatchObject({ precoCentavos: 3250, aPartirDe: true });
    expect(l.produtos.find((p) => p.id === soUmaOpcao.id)).toMatchObject({ precoCentavos: 1150, aPartirDe: false });
  });

  it("escolha obrigatória que não fecha agora: o produto esgota (RC-09) e fica de fora do vídeo, sem contar como 'sem escolha'", async () => {
    const antes = (await produtosParaOPendrive(db, socio)).semEscolha;
    // Escolha obrigatória que não fecha agora: mínimo 2, cada item entra 1 vez, e um dos dois esgotou (a ficha dele pede um
    // ingrediente sem estoque). Antes (revisão do PR 708, N2), o cardápio deixava o produto à venda e o vídeo o contava "sem
    // escolha". Desde a revisão do PR 751, a disponibilidade esgota o produto (mínimo 2 com 1 opção à venda): ele não está à venda,
    // fica de fora do vídeo, e a conta dos "sem escolha" não muda.
    const semEstoque = (await salvarIngrediente(db, socio, { nome: `Sem estoque ${s}`, unidadeBase: "g", area: "cozinha" })).id;
    const grupoQueNaoFecha = await salvarGrupoDeAdicionais(db, socio, { nome: `Dois ${s}`, minimo: 2, maximo: 2, itens: [{ nome: "A", precoCentavos: 100, maximoPorItem: 1 }, { nome: "B", precoCentavos: 200, maximoPorItem: 1 }] });
    await salvarFicha(db, socio, { tipo: "adicional", adicionalId: grupoQueNaoFecha.itens[0]!.id, receita: { rende: "1", itens: [{ ingredienteId: semEstoque, quantidade: "10" }] } });
    const semEscolha = await produto({ precoCentavos: 3000, precoDeliveryCentavos: 3500, gruposAdicionais: [grupoQueNaoFecha.id] });
    const l = await produtosParaOPendrive(db, socio);
    expect(l.produtos.map((p) => p.id)).not.toContain(semEscolha.id);
    expect(l.semEscolha).toBe(antes);
  });

  // A regra com o que o cardápio da loja diz que esgotou (o cálculo do esgotado pelo estoque já é testado no cardápio).
  const escolhas = (e: Partial<EscolhasDoCardapio>): EscolhasDoCardapio => ({ tamanhos: [], grupos: [], combo: null, ...e });
  const grupo = (minimo: number, itens: [number, boolean, number?][]) => ({
    id: 1,
    nome: "G",
    minimo,
    maximo: 5,
    itens: itens.map(([precoCentavos, esgotado, maximoPorItem], i) => ({ id: i + 1, nome: `I${i}`, precoCentavos, maximoPorItem: maximoPorItem ?? 1, esgotado })),
  });

  it("obrigatória com a mais barata esgotada: a próxima que não esgotou; todas esgotadas: fora do vídeo", () => {
    expect(precoParaOPendrive({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[500, true], [800, false], [1500, false]])] }) })).toEqual({ precoCentavos: 2800, aPartirDe: true });
    expect(precoParaOPendrive({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[500, true], [800, true]])] }) })).toBeNull();
    // Mínimo 3 com um item que entra até 2 vezes: 2 x 100 + 1 x 400.
    expect(precoParaOPendrive({ precoCentavos: 0, escolhas: escolhas({ grupos: [grupo(3, [[400, false], [100, false, 2], [900, false]])] }) })).toEqual({ precoCentavos: 600, aPartirDe: true });
    // Não dá para completar o mínimo: fora.
    expect(precoParaOPendrive({ precoCentavos: 0, escolhas: escolhas({ grupos: [grupo(3, [[400, false], [100, false]])] }) })).toBeNull();
    // Opcional (mínimo 0) não entra no preço.
    expect(precoParaOPendrive({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(0, [[300, false]])] }) })).toEqual({ precoCentavos: 2000, aPartirDe: false });
  });

  it("tamanho esgotado: o menor que não esgotou; todos esgotados: fora; combo com parte sem opção à venda: fora", () => {
    const t = (acrescimoCentavos: number, esgotado: boolean, id: number) => ({ id, nome: `T${id}`, acrescimoCentavos, esgotado });
    expect(precoParaOPendrive({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1), t(300, false, 2), t(700, false, 3)] }) })).toEqual({ precoCentavos: 1300, aPartirDe: true });
    expect(precoParaOPendrive({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1), t(300, false, 2)] }) })).toEqual({ precoCentavos: 1300, aPartirDe: false });
    expect(precoParaOPendrive({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1), t(300, true, 2)] }) })).toBeNull();
    const o = (acrescimoCentavos: number, vendavel: boolean, id: number) => ({ id, nome: `O${id}`, acrescimoCentavos, vendavel });
    expect(precoParaOPendrive({ precoCentavos: 3000, escolhas: escolhas({ combo: [{ id: 1, nome: "Bebida", opcoes: [o(0, false, 1), o(400, true, 2)] }] }) })).toEqual({ precoCentavos: 3400, aPartirDe: false });
    expect(precoParaOPendrive({ precoCentavos: 3000, escolhas: escolhas({ combo: [{ id: 1, nome: "Bebida", opcoes: [o(0, false, 1)] }] }) })).toBeNull();
    // Tamanho e escolha obrigatória juntos.
    expect(precoParaOPendrive({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(200, false, 1)], grupos: [grupo(1, [[500, false]])] }) })).toEqual({ precoCentavos: 1700, aPartirDe: true });
    expect(precoParaOPendrive({ precoCentavos: 1000, escolhas: null })).toEqual({ precoCentavos: 1000, aPartirDe: false });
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

describe("o caso 1 da revisão do PR 758 no vídeo do pendrive (o cardápio do balcão)", () => {
  it("o balcão repete o Molho A: o produto está à venda e entra no vídeo, com 2x o A no preço", async () => {
    const p = await produtoComDoisMolhos(db, socio, { categoriaId: cat });
    await salvarFotoDoProduto(db, socio, { produtoId: p.id, arquivo: await foto() });
    // Base 25,00 + 2x o Molho A (2,00): a escolha que o balcão monta.
    expect((await produtosParaOPendrive(db, socio)).produtos.find((x) => x.id === p.id)).toMatchObject({ precoCentavos: 2900, aPartirDe: true });
  });
});
