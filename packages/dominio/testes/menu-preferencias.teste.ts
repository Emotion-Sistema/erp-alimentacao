/**
 * Preferências do menu por pessoa (decisão 0042) contra PostgreSQL real: favoritos, escondidos e os 3
 * visitados por último; só itens do catálogo; cada pessoa só mexe nas próprias; duas mudanças juntas
 * não se apagam; estrela e esconder ficam na auditoria; esconder não muda permissão.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import {
  aplicarMudancaNoMenu,
  atorDaSessao,
  cpfFicticio, criarUsuario,
  entrar,
  ErroDeRegra,
  MAXIMO_DE_FAVORITOS,
  ITENS_DO_MENU_AGRUPADO,
  mudarPreferenciasDoMenu,
  pode,
  PREFERENCIAS_DO_MENU_PADRAO,
  preferenciasDoMenu,
  verPreferenciasDoMenu,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let unidadeId: number;
const origem = { ip: "127.0.0.1", agente: "teste" };
const SENHA = "uma-senha-longa";

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

let n = 0;
async function pessoaDentro(cargo = "gerente") {
  const adm = await atorDoCargo(db, "administrador");
  const login = `menu.${cargo}.${++n}`;
  const u = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA, cargo, unidadeId });
  const { token } = await entrar(db, { login, senha: SENHA }, origem);
  return { id: u.id, login, token, ator: (await atorDaSessao(db, token))! };
}

describe("preferências do menu (decisão 0042)", () => {
  it("quem nunca escolheu: sem favoritos, nada escondido, nada visitado", async () => {
    const p = await pessoaDentro();
    expect(await verPreferenciasDoMenu(db, p.ator)).toEqual(PREFERENCIAS_DO_MENU_PADRAO);
    expect(await preferenciasDoMenu(db, p.id)).toEqual(PREFERENCIAS_DO_MENU_PADRAO);
  });

  it("marca e tira a estrela; vale numa sessão nova (outro aparelho); fica na auditoria", async () => {
    const p = await pessoaDentro();
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cadastros/produtos", marcar: true });
    expect((await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: true })).favoritos).toEqual(["/cadastros/produtos", "/cofre"]);
    // Marcar de novo não duplica.
    expect((await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: true })).favoritos).toEqual(["/cadastros/produtos", "/cofre"]);
    expect((await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cadastros/produtos", marcar: false })).favoritos).toEqual(["/cofre"]);
    const { token } = await entrar(db, { login: p.login, senha: SENHA }, origem);
    expect((await verPreferenciasDoMenu(db, await atorDaSessao(db, token))).favoritos).toEqual(["/cofre"]);
    const regs = await db.selectFrom("auditoria").select(["resultado", "detalhes"]).where("usuario_id", "=", p.id).where("acao", "=", "menu.preferencias").orderBy("id").execute();
    expect(regs.map((r) => [r.resultado, r.detalhes.mudanca])).toEqual([
      ["permitido", { favorito: "/cadastros/produtos", marcar: true }],
      ["permitido", { favorito: "/cofre", marcar: true }],
      ["permitido", { favorito: "/cadastros/produtos", marcar: false }],
    ]);
  });

  it("mudança que não muda nada não grava nem vai para a auditoria; a que muda guarda o antes e o depois", async () => {
    const p = await pessoaDentro();
    const regs = () => db.selectFrom("auditoria").select("detalhes").where("usuario_id", "=", p.id).where("acao", "=", "menu.preferencias").orderBy("id").execute();
    const gravadoEm = async () => (await db.selectFrom("menu_preferencia").select("atualizado_em").where("usuario_id", "=", p.id).executeTakeFirstOrThrow()).atualizado_em;
    // Tirar a estrela de quem não tem e mostrar o que não está escondido: nada muda.
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: false });
    const primeira = await gravadoEm();
    await new Promise((r) => setTimeout(r, 20));
    await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/configuracoes", escondido: false });
    expect(await regs()).toEqual([]);
    expect(await gravadoEm()).toEqual(primeira);
    // Esconder e marcar duas vezes: um registro por mudança de verdade, com o antes e o depois.
    await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/configuracoes", escondido: true });
    await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/configuracoes", escondido: true });
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: true });
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: true });
    expect((await regs()).map((r) => [r.detalhes.de, r.detalhes.para])).toEqual([
      [{ favoritos: [], escondidos: [] }, { favoritos: [], escondidos: ["/configuracoes"] }],
      [{ favoritos: [], escondidos: ["/configuracoes"] }, { favoritos: ["/cofre"], escondidos: ["/configuracoes"] }],
    ]);
  });

  it("os 3 visitados por último, o mais recente primeiro, sem repetir; a visita não vai para a auditoria", async () => {
    const p = await pessoaDentro();
    for (const c of ["/cadastros/produtos", "/cofre", "/configuracoes", "/cofre", "/auditoria", "/auditoria"]) await mudarPreferenciasDoMenu(db, p.ator, { visitou: c });
    expect((await preferenciasDoMenu(db, p.id)).visitados).toEqual(["/auditoria", "/cofre", "/configuracoes"]);
    const regs = await db.selectFrom("auditoria").select("id").where("usuario_id", "=", p.id).where("acao", "=", "menu.preferencias").execute();
    expect(regs).toEqual([]);
  });

  it("esconder tira do menu (e dos favoritos e visitados); mostrar traz de volta; a permissão não muda", async () => {
    const p = await pessoaDentro();
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/auditoria", marcar: true });
    await mudarPreferenciasDoMenu(db, p.ator, { visitou: "/auditoria" });
    const escondido = await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/auditoria", escondido: true });
    expect(escondido).toEqual({ favoritos: [], escondidos: ["/auditoria"], visitados: [] });
    // Visitar pelo endereço um item escondido não o põe nos visitados.
    expect((await mudarPreferenciasDoMenu(db, p.ator, { visitou: "/auditoria" })).visitados).toEqual([]);
    expect(pode(p.ator.cargoAtivo, "auditoria.ver")).toBe(true);
    expect((await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/auditoria", escondido: false })).escondidos).toEqual([]);
    // Marcar a estrela num escondido traz de volta.
    await mudarPreferenciasDoMenu(db, p.ator, { esconder: "/configuracoes", escondido: true });
    expect(await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/configuracoes", marcar: true })).toMatchObject({ favoritos: ["/configuracoes"], escondidos: [] });
  });

  it(`no máximo ${MAXIMO_DE_FAVORITOS} favoritos`, async () => {
    const p = await pessoaDentro();
    const itens = ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho);
    const ator = p.ator;
    for (const c of itens.slice(0, MAXIMO_DE_FAVORITOS)) await mudarPreferenciasDoMenu(db, ator, { favorito: c, marcar: true });
    const e = await erroDe(mudarPreferenciasDoMenu(db, ator, { favorito: itens[MAXIMO_DE_FAVORITOS]!, marcar: true }));
    expect(e.codigo).toBe("dados_invalidos");
    expect((await preferenciasDoMenu(db, p.id)).favoritos).toHaveLength(MAXIMO_DE_FAVORITOS);
  });

  it("só aceita itens do catálogo do menu; recusa campo a mais, corpo vazio e mistura", async () => {
    const p = await pessoaDentro();
    for (const corpo of [
      { favorito: "/inventado", marcar: true },
      { favorito: "/api/usuarios", marcar: true },
      { esconder: "javascript:alert(1)", escondido: true },
      { visitou: "/cadastros/produtos?x=1" },
      { visitou: "x".repeat(500) },
      { favorito: "/cofre", marcar: "sim" },
      { favorito: "/cofre", marcar: true, esconder: "/configuracoes", escondido: true },
      { favorito: "/cofre" },
      {},
      null,
      "texto",
      [],
    ]) {
      const e = await erroDe(mudarPreferenciasDoMenu(db, p.ator, corpo));
      expect(e.codigo, JSON.stringify(corpo)).toBe("dados_invalidos");
    }
    expect(await preferenciasDoMenu(db, p.id)).toEqual(PREFERENCIAS_DO_MENU_PADRAO);
  });

  it("uma pessoa não muda as preferências de outra: o corpo não diz de quem é, vale só o usuário da sessão", async () => {
    const a = await pessoaDentro();
    const b = await pessoaDentro();
    for (const corpo of [
      { usuarioId: b.id, favorito: "/cofre", marcar: true },
      { usuario_id: b.id, visitou: "/cofre" },
      { login: b.login, esconder: "/cofre", escondido: true },
    ]) {
      const e = await erroDe(mudarPreferenciasDoMenu(db, a.ator, corpo));
      expect(e.codigo).toBe("dados_invalidos");
    }
    await mudarPreferenciasDoMenu(db, a.ator, { favorito: "/cofre", marcar: true });
    expect(await preferenciasDoMenu(db, b.id)).toEqual(PREFERENCIAS_DO_MENU_PADRAO);
    expect((await verPreferenciasDoMenu(db, b.ator)).favoritos).toEqual([]);
    expect((await verPreferenciasDoMenu(db, a.ator)).favoritos).toEqual(["/cofre"]);
  });

  it("sem sessão, sessão de estação ou segundo fator pendente: recusa", async () => {
    const p = await pessoaDentro();
    expect((await erroDe(verPreferenciasDoMenu(db, null))).codigo).toBe("nao_autenticado");
    expect((await erroDe(mudarPreferenciasDoMenu(db, null, { visitou: "/cofre" }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(mudarPreferenciasDoMenu(db, { ...p.ator, sessaoId: null }, { visitou: "/cofre" }))).codigo).toBe("nao_autenticado");
    const pendente = { ...p.ator, segundoFator: "pendente" as const };
    expect((await erroDe(verPreferenciasDoMenu(db, pendente))).codigo).toBe("segundo_fator");
    expect((await erroDe(mudarPreferenciasDoMenu(db, pendente, { visitou: "/cofre" }))).codigo).toBe("segundo_fator");
    expect(await preferenciasDoMenu(db, p.id)).toEqual(PREFERENCIAS_DO_MENU_PADRAO);
  });

  it("várias mudanças ao mesmo tempo não se apagam (linha travada)", async () => {
    const p = await pessoaDentro();
    const marcar = ["/cadastros/produtos", "/cofre", "/configuracoes", "/auditoria", "/comunicados", "/funcionarios"];
    await Promise.all([
      ...marcar.map((c) => mudarPreferenciasDoMenu(db, p.ator, { favorito: c, marcar: true })),
      mudarPreferenciasDoMenu(db, p.ator, { esconder: "/cadastros/fornecedores", escondido: true }),
      mudarPreferenciasDoMenu(db, p.ator, { visitou: "/clube" }),
    ]);
    const final = await preferenciasDoMenu(db, p.id);
    expect([...final.favoritos].sort()).toEqual([...marcar].sort());
    expect(final.escondidos).toEqual(["/cadastros/fornecedores"]);
    expect(final.visitados).toEqual(["/clube"]);
    // Uma linha só por pessoa.
    const linhas = await db.selectFrom("menu_preferencia").select("usuario_id").where("usuario_id", "=", p.id).execute();
    expect(linhas).toHaveLength(1);
  });

  it("item que saiu do catálogo some das preferências sem erro", async () => {
    const p = await pessoaDentro();
    await mudarPreferenciasDoMenu(db, p.ator, { favorito: "/cofre", marcar: true });
    await db.updateTable("menu_preferencia").set({ favoritos: ["/tela-que-saiu", "/cofre"], visitados: ["/tela-que-saiu"] }).where("usuario_id", "=", p.id).execute();
    expect(await preferenciasDoMenu(db, p.id)).toEqual({ favoritos: ["/cofre"], escondidos: [], visitados: [] });
  });

  it("o banco recusa listas maiores que o combinado", async () => {
    const p = await pessoaDentro();
    await mudarPreferenciasDoMenu(db, p.ator, { visitou: "/cofre" });
    await expect(db.updateTable("menu_preferencia").set({ visitados: ["/a", "/b", "/c", "/d"] }).where("usuario_id", "=", p.id).execute()).rejects.toThrow(/check/i);
  });

  it("regras sem banco: visitar o mais recente de novo não muda nada", () => {
    const antes = { favoritos: [], escondidos: [], visitados: ["/cofre", "/configuracoes"] };
    expect(aplicarMudancaNoMenu(antes, { visitou: "/cofre" })).toBe(antes);
    expect(aplicarMudancaNoMenu(antes, { visitou: "/configuracoes" }).visitados).toEqual(["/configuracoes", "/cofre"]);
  });
});
