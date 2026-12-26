/**
 * Transferência, perda, bloqueio e desbloqueio: os lançamentos de um item só (faxina, item 51). Contra PostgreSQL real: o que
 * cada um grava (movimento, linhas, total, valor), a frase de "não há o bastante" de cada um, a ordem das recusas, a chave
 * repetida e dois ao mesmo tempo.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirContagem,
  bloquear,
  cancelarContagem,
  conferirEstoque,
  desbloquear,
  ErroDeRegra,
  registrarEntrada,
  registrarPerda,
  salvarConversao,
  salvarIngrediente,
  transferir,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let supervisor: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  supervisor = await atorDoCargo(db, "supervisor");
});
afterEach(async () => {
  // Depois de cada teste, tudo fecha: linhas = saldos = totais = soma dos movimentos.
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

const resposta = (p: Promise<unknown>) =>
  p.then(
    () => "aceito",
    (e: unknown) => {
      if (e instanceof ErroDeRegra) return `${e.codigo}: ${e.message}`;
      throw e;
    },
  );
const chave = () => `um-item-${randomUUID()}`;

/** Um ingrediente da cozinha com dois lotes no em uso: 100 g que vencem antes e 200 g depois (R$ 6,00 no total). */
async function item(validadeDos200 = "2099-02-01") {
  const nome = `Item ${sufixo} ${++n}`;
  const ingredienteId = (await salvarIngrediente(db, gerente, { nome, unidadeBase: "g", area: "cozinha" })).id;
  for (const [quantidade, validade] of [["200", validadeDos200], ["100", "2099-01-01"]] as const)
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId, quantidade, validade, local: "em_uso", valorCentavos: Number(quantidade) * 2 }] });
  const itemId = (await db.selectFrom("estoque_item").select("id").where("ingrediente_id", "=", ingredienteId).executeTakeFirstOrThrow()).id;
  return { nome, ingredienteId, itemId };
}
/** Roda `fn` com um item de 200 g já vencidos e 100 g dentro da validade (o fuso da loja avança; compra vencida não entra). */
async function comVencido(fn: (novo: () => Promise<{ nome: string; ingredienteId: number }>) => Promise<void>) {
  const loja = await db.selectFrom("unidade").select(["id", "fuso_horario"]).orderBy("id").executeTakeFirstOrThrow();
  const fuso = (f: string) => db.updateTable("unidade").set({ fuso_horario: f }).where("id", "=", loja.id).execute();
  try {
    await fn(async () => {
      await fuso("Etc/GMT+12");
      const hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
      const x = await item(hoje);
      await fuso("Etc/GMT-14");
      return x;
    });
  } finally {
    await fuso(loja.fuso_horario);
  }
}

const cozinha = { area: "cozinha", local: "em_uso" } as const;
type Pedido = { ingredienteId: number; quantidade: string; chave?: string; loteId?: number; unidade?: string; observacao?: string };
const paraOGuardado = (d: Pedido, ator: Ator = cozinheira) => transferir(db, ator, { ...d, de: cozinha, para: { area: "cozinha", local: "guardado" } });
const paraACafeteria = (d: Pedido, ator: Ator = cozinheira) => transferir(db, ator, { ...d, de: cozinha, para: { area: "cafeteria", local: "guardado" }, recebidoPor: supervisor.usuarioId });
const perder = (d: Pedido, ator: Ator = cozinheira) => registrarPerda(db, ator, { ...d, ...cozinha, motivo: "estragou" });
const perderBloqueado = (d: Pedido, ator: Ator = cozinheira) => registrarPerda(db, ator, { ...d, ...cozinha, motivo: "venceu", doBloqueado: true });
const separar = (d: Pedido, ator: Ator = cozinheira) => bloquear(db, ator, { ...d, ...cozinha, motivo: "suspeita" });
const devolver = (d: Pedido, ator: Ator = cozinheira) => desbloquear(db, ator, { ...d, ...cozinha });
const TODOS = { paraOGuardado, paraACafeteria, perder, perderBloqueado, separar, devolver };
type Lancamento = keyof typeof TODOS;
const cada = async <T>(fn: (nome: Lancamento) => Promise<T>) => {
  const r = {} as Record<Lancamento, T>;
  for (const k of Object.keys(TODOS) as Lancamento[]) r[k] = await fn(k);
  return r;
};

/** O movimento gravado: cabeçalho, linhas (validade no lugar do número do lote) e o resumo do item. */
async function gravado(movimentoId: string) {
  const m = (
    await sql<Record<string, unknown>>`SELECT tipo, autor_id, motivo, observacao, recebido_por, chave, assinatura IS NOT NULL AS assinado FROM estoque_movimento WHERE id = ${movimentoId}::bigint`.execute(db)
  ).rows[0]!;
  const linhas = (
    await sql<{ t: string }>`SELECT concat_ws(' ', l.area, l.local, CASE WHEN l.bloqueado THEN 'bloqueado' ELSE 'livre' END, to_char(o.validade, 'MM-DD'), trim_scale(l.quantidade)) AS t
      FROM estoque_movimento_linha l JOIN estoque_lote o ON o.id = l.lote_id WHERE l.movimento_id = ${movimentoId}::bigint ORDER BY l.id`.execute(db)
  ).rows.map((x) => x.t);
  const resumo = (await sql<{ q: string; v: string }>`SELECT trim_scale(quantidade)::text AS q, valor_centavos::text AS v FROM estoque_movimento_item WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows;
  return { ...m, linhas, resumo };
}

describe("o que cada lançamento grava", () => {
  it("o que vence primeiro sai primeiro, nos dois lotes; o total e o valor só mudam na perda", async () => {
    const cabecalho = { autor_id: cozinheira.usuarioId, observacao: null, recebido_por: null, chave: null, assinado: false, motivo: null };
    const nada = [{ q: "0", v: "0" }];
    const lancar = async (k: Lancamento, extra: Partial<Pedido> = {}) => {
      const { ingredienteId } = await item();
      if (k === "perderBloqueado" || k === "devolver") await separar({ ingredienteId, quantidade: "300" });
      const r = await TODOS[k]({ ingredienteId, quantidade: "150", ...extra });
      expect(r.repetido).toBe(false);
      return { r, g: await gravado(r.movimentoId) };
    };
    const sai = (como: string) => [`cozinha em_uso ${como} 01-01 -100`, `cozinha em_uso ${como} 02-01 -50`];
    const entra = (onde: string) => [`${onde} 01-01 100`, `${onde} 02-01 50`];
    expect((await lancar("paraOGuardado")).g).toEqual({ ...cabecalho, tipo: "transferencia", linhas: [...sai("livre"), ...entra("cozinha guardado livre")], resumo: nada });
    expect((await lancar("perder")).g).toEqual({ ...cabecalho, tipo: "perda", motivo: "estragou", linhas: sai("livre"), resumo: [{ q: "-150", v: "-300" }] });
    expect((await lancar("perderBloqueado")).g).toEqual({ ...cabecalho, tipo: "perda", motivo: "venceu", linhas: sai("bloqueado"), resumo: [{ q: "-150", v: "-300" }] });
    expect((await lancar("separar")).g).toEqual({ ...cabecalho, tipo: "bloqueio", motivo: "suspeita", linhas: [...sai("livre"), ...entra("cozinha em_uso bloqueado")], resumo: nada });
    expect((await lancar("devolver")).g).toEqual({ ...cabecalho, tipo: "desbloqueio", linhas: [...sai("bloqueado"), ...entra("cozinha em_uso livre")], resumo: nada });
    // Entre áreas: fica "a receber" no destino, com quem recebe. Com chave e observação, os dois vão gravados.
    const c = chave();
    const outra = await lancar("paraACafeteria", { chave: c, observacao: "Para o balcão" });
    expect(outra.g).toEqual({ ...cabecalho, tipo: "transferencia", recebido_por: supervisor.usuarioId, chave: c, assinado: true, observacao: "Para o balcão", linhas: [...sai("livre"), ...entra("cafeteria a_receber livre")], resumo: nada });
    expect(outra.r).toMatchObject({ aReceber: { area: "cafeteria", recebidoPor: { usuarioId: supervisor.usuarioId } } });
    const recebimento = (await sql<Record<string, unknown>>`SELECT area_origem, local_origem, area_destino, local_sugerido, trim_scale(quantidade)::text AS q, recebido_por FROM estoque_recebimento WHERE movimento_id = ${outra.r.movimentoId}::bigint`.execute(db)).rows;
    expect(recebimento).toEqual([{ area_origem: "cozinha", local_origem: "em_uso", area_destino: "cafeteria", local_sugerido: "guardado", q: "150", recebido_por: supervisor.usuarioId }]);
  });

  it("vencido: sai primeiro na perda e no bloqueio, e não muda de lugar", async () => {
    await comVencido(async (novo) => {
      const quantidades = async (p: Promise<{ movimentoId: string }>) => (await gravado((await p).movimentoId)).linhas.map((l) => l.split(" ").at(-1));
      expect(await quantidades(perder({ ingredienteId: (await novo()).ingredienteId, quantidade: "250" }))).toEqual(["-200", "-50"]);
      expect(await quantidades(separar({ ingredienteId: (await novo()).ingredienteId, quantidade: "210" }))).toEqual(["-200", "-10", "200", "10"]);
      const t = await novo();
      const frase = `conflito: Não há 101 g de "${t.nome}" livre em Alimentos da cozinha (em uso): há 100 g.`;
      expect([await resposta(paraOGuardado({ ingredienteId: t.ingredienteId, quantidade: "101" })), await resposta(paraACafeteria({ ingredienteId: t.ingredienteId, quantidade: "101" }))]).toEqual([frase, frase]);
    });
  });

  it("o lote escolhido é o único que sai", async () => {
    await cada(async (k) => {
      const { nome, ingredienteId, itemId } = await item();
      if (k === "perderBloqueado" || k === "devolver") await separar({ ingredienteId, quantidade: "300" });
      const loteId = (await sql<{ id: number }>`SELECT id FROM estoque_lote WHERE item_id = ${itemId} AND validade = '2099-02-01'`.execute(db)).rows[0]!.id;
      expect(await resposta(TODOS[k]({ ingredienteId, quantidade: "201", loteId }))).toMatch(new RegExp(`^conflito: Não há 201 g de "${nome}".*: há 200 g\\.$`));
      expect([k, (await gravado((await TODOS[k]({ ingredienteId, quantidade: "200", loteId })).movimentoId)).linhas[0]]).toEqual([k, `cozinha em_uso ${k === "perderBloqueado" || k === "devolver" ? "bloqueado" : "livre"} 02-01 -200`]);
    });
  });

  it("a unidade informada é convertida (2 pacotes = 200 g); sem conversão, recusa e nada fica gravado", async () => {
    const x = await item();
    await salvarConversao(db, gerente, x.ingredienteId, { nome: "pacote", quantidadeBase: "100" });
    expect((await gravado((await perder({ ingredienteId: x.ingredienteId, quantidade: "2", unidade: "pacote" })).movimentoId)).resumo).toEqual([{ q: "-200", v: "-400" }]);
    const antes = (await sql`SELECT 1 FROM estoque_movimento_item WHERE item_id = ${x.itemId}`.execute(db)).rows.length;
    const r = await cada((k) => resposta(TODOS[k]({ ingredienteId: x.ingredienteId, quantidade: "1", unidade: "balde" })));
    expect(new Set(Object.values(r)).size).toBe(1);
    expect(r.perder).toMatch(/^dados_invalidos: .*balde/);
    expect((await sql`SELECT 1 FROM estoque_movimento_item WHERE item_id = ${x.itemId}`.execute(db)).rows).toHaveLength(antes);
  });
});

describe("recusas", () => {
  it("'não há o bastante' com a frase de cada um; em contagem cega, sem o número para quem conta; nada fica gravado", async () => {
    const { nome, ingredienteId, itemId } = await item();
    await separar({ ingredienteId, quantidade: "40" }); // livre 260, bloqueado 40
    const movimentos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento_item WHERE item_id = ${itemId}`.execute(db)).rows[0]!.n;
    const antes = await movimentos();
    const pedir = (ator: Ator) => cada((k) => resposta(TODOS[k]({ ingredienteId, quantidade: "500" }, ator)));
    const frases = (livre: string, bloqueado: string) => {
      const f = (como: string, ha: string) => `conflito: Não há 500 g de "${nome}"${como} em Alimentos da cozinha (em uso)${ha}.`;
      return { paraOGuardado: f(" livre", livre), paraACafeteria: f(" livre", livre), perder: f("", livre), perderBloqueado: f(" bloqueado", bloqueado), separar: f(" livre", livre), devolver: f(" bloqueado", bloqueado) };
    };
    const comNumero = frases(": há 260 g", ": há 40 g");
    expect(await pedir(cozinheira)).toEqual(comNumero);
    const c = await abrirContagem(db, gerente, { tipo: "item", area: "cozinha", itens: [{ ingredienteId, local: "em_uso" }] });
    expect(await pedir(cozinheira)).toEqual(frases(" (o item está em contagem)", " (o item está em contagem)"));
    expect(await pedir(gerente)).toEqual(comNumero);
    await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste" });
    // Contagem de outra área não esconde; terminada, o número volta.
    const outra = await abrirContagem(db, gerente, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId, local: "em_uso" }] });
    expect(await pedir(cozinheira)).toEqual(comNumero);
    await cancelarContagem(db, gerente, { contagemId: outra.id, observacao: "teste" });
    expect(await movimentos()).toBe(antes);
  });

  it("ordem: sem permissão na área; depois a chave usada; depois quem recebe; depois o saldo", async () => {
    const { ingredienteId } = await item();
    // O supervisor cuida do salão: nenhum lançamento na cozinha, mesmo com quantidade impossível.
    const semPermissao = await cada((k) => resposta(TODOS[k]({ ingredienteId, quantidade: "500" }, supervisor)));
    for (const r of Object.values(semPermissao)) expect(r).toMatch(/^sem_permissao: /);
    const usada = chave();
    await perder({ ingredienteId, quantidade: "1", chave: usada });
    const repetida = "conflito: Este lançamento já foi gravado com outros dados. Abra a tela de novo.";
    expect(await cada((k) => resposta(TODOS[k]({ ingredienteId, quantidade: "500", chave: usada })))).toEqual({ paraOGuardado: repetida, paraACafeteria: repetida, perder: repetida, perderBloqueado: repetida, separar: repetida, devolver: repetida });
    const quemManda = { ingredienteId, quantidade: "500", de: cozinha, para: { area: "cafeteria", local: "em_uso" }, recebidoPor: cozinheira.usuarioId };
    expect(await resposta(transferir(db, cozinheira, quemManda))).toBe("dados_invalidos: Quem manda não pode ser quem recebe.");
    expect(await resposta(transferir(db, gerente, quemManda))).toBe("dados_invalidos: Quem recebeu precisa cuidar da área Cafeteria.");
  });
});

describe("chave repetida e concorrência", () => {
  it("a mesma chave grava uma vez e repete a resposta (também com os dois envios juntos); a transferência devolve o 'a receber'", async () => {
    await cada(async (k) => {
      const { ingredienteId, itemId } = await item();
      if (k === "perderBloqueado" || k === "devolver") await separar({ ingredienteId, quantidade: "100" });
      const d = { ingredienteId, quantidade: "30", chave: chave() };
      const [a, b] = await Promise.all([TODOS[k](d), TODOS[k](d)]);
      const c = await TODOS[k](d);
      expect([k, [a.repetido, b.repetido].sort(), c.repetido]).toEqual([k, [false, true], true]);
      expect([k, a.movimentoId, c.movimentoId]).toEqual([k, b.movimentoId, a.movimentoId]);
      expect({ ...c, repetido: 0 }).toEqual({ ...a, repetido: 0 });
      expect({ ...b, repetido: 0 }).toEqual({ ...a, repetido: 0 });
      expect((await sql`SELECT 1 FROM estoque_movimento m JOIN estoque_movimento_item mi ON mi.movimento_id = m.id WHERE mi.item_id = ${itemId} AND m.chave = ${d.chave}`.execute(db)).rows).toHaveLength(1);
    });
  });

  it("dois lançamentos disputando o mesmo saldo: um passa, o outro espera e recebe 'não há'; nada fica negativo", async () => {
    await cada(async (k) => {
      const { nome, ingredienteId } = await item();
      if (k === "perderBloqueado" || k === "devolver") await separar({ ingredienteId, quantidade: "300" });
      const r = (await Promise.all([resposta(TODOS[k]({ ingredienteId, quantidade: "200" })), resposta(TODOS[k]({ ingredienteId, quantidade: "200" }))])).sort();
      expect([k, r[0]]).toEqual([k, "aceito"]);
      expect(r[1]).toMatch(new RegExp(`^conflito: Não há 200 g de "${nome}".*: há 100 g\\.$`));
    });
  });
});
