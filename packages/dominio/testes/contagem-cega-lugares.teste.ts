/**
 * Contagem cega nos lugares que não tinham teste próprio (faxina, item 50): a central de alertas, as linhas e a sugestão da
 * reposição e o aviso de validade. Com a contagem aberta naquela área, esconde de quem conta (a gestão continua vendo; o
 * aviso de validade espera para todos); contagem de outra área não esconde; terminada, volta.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirContagem,
  avisarValidades,
  cancelarContagem,
  centralDeAlertas,
  criarAviso,
  definirLinhas,
  linhasDoItem,
  registrarEntrada,
  salvarIngrediente,
  sugerirLinhas,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let hoje: string;
let meioDia: Date;
const sufixo = randomUUID().slice(0, 6);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  const r = await sql<{ hoje: string; meio_dia: Date }>`
    SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS hoje, (hoje_na_loja() + time '12:00') AT TIME ZONE u.fuso_horario AS meio_dia FROM unidade u ORDER BY u.id LIMIT 1`.execute(db);
  hoje = r.rows[0]!.hoje;
  meioDia = r.rows[0]!.meio_dia;
});
afterAll(() => db.destroy());

const mais = (dias: number) => new Date(Date.parse(`${hoje}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
/** Um ingrediente da cozinha com 500 g na cozinha e 300 g na cafeteria. */
async function item(validade?: string) {
  const nome = `Cega ${sufixo} ${++n}`;
  const ingredienteId = (await salvarIngrediente(db, gerente, { nome, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, {
    itens: [
      { ingredienteId, quantidade: "500", local: "em_uso", ...(validade ? { validade } : {}) },
      { ingredienteId, quantidade: "300", local: "em_uso", area: "cafeteria" },
    ],
  });
  const itemId = (await db.selectFrom("estoque_item").select("id").where("ingrediente_id", "=", ingredienteId).executeTakeFirstOrThrow()).id;
  return { nome, ingredienteId, itemId };
}
/** Roda `ver` sem contagem, com a contagem aberta na outra área, com a contagem aberta na cozinha e depois de cancelada. */
async function nosQuatroMomentos<T>(ingredienteId: number, ver: () => Promise<T>): Promise<{ antes: T; outraArea: T; aberta: T; depois: T }> {
  const com = async (area: "cozinha" | "cafeteria") => {
    const c = await abrirContagem(db, gerente, { tipo: "item", area, itens: [{ ingredienteId, local: "em_uso" }] });
    const visto = await ver();
    await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste" });
    return visto;
  };
  return { antes: await ver(), outraArea: await com("cafeteria"), aberta: await com("cozinha"), depois: await ver() };
}

it("central de alertas: o aviso do item em contagem some para quem conta e volta", async () => {
  const { nome, ingredienteId, itemId } = await item();
  const unidadeId = gerente.unidadeId!;
  const para = ["cozinheira", "gerente_geral"] as const;
  await criarAviso(db, { unidadeId, paraCargos: para, tipo: "estoque.perto_do_vencimento", texto: `Vence logo: ${nome}`, dados: { itemId, area: "cozinha" } });
  const ve = async (quem: Ator) => JSON.stringify(await centralDeAlertas(db, quem)).includes(nome);
  expect(await nosQuatroMomentos(ingredienteId, async () => [await ve(cozinheira), await ve(gerente)])).toEqual({
    antes: [true, true],
    outraArea: [true, true],
    aberta: [false, true],
    depois: [true, true],
  });
});

it("reposição: a situação e o total do item em contagem somem para quem conta e voltam", async () => {
  const { ingredienteId } = await item();
  await definirLinhas(db, gerente, { ingredienteId, area: "cozinha", saudavel: "800", emergencia: "600" });
  const linhas = async (quem: Ator) => (await linhasDoItem(db, quem, { ingredienteId })).areas.find((x) => x.area === "cozinha")!.situacao;
  const vistas = await nosQuatroMomentos(ingredienteId, async () => [await linhas(cozinheira), await linhas(gerente)]);
  const situacao = vistas.antes[1];
  expect(situacao).toEqual(expect.any(String));
  expect(vistas).toEqual({ antes: [situacao, situacao], outraArea: [situacao, situacao], aberta: [null, situacao], depois: [situacao, situacao] });
  const total = async (quem: Ator) => (await sugerirLinhas(db, quem, { ingredienteId, area: "cozinha", prazoDias: 2 })).total;
  expect(await nosQuatroMomentos(ingredienteId, () => total(gerente))).toEqual({ antes: "500", outraArea: "500", aberta: "500", depois: "500" });
});

it("aviso de validade: espera a contagem da área fechar, para todos; contagem de outra área não segura", async () => {
  const [segurado, livre] = [await item(mais(30)), await item(mais(30))];
  const avisos = async (itemId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'estoque.perto_do_vencimento' AND (dados->>'itemId')::int = ${itemId}`.execute(db)).rows[0]!.n;
  const naCozinha = await abrirContagem(db, gerente, { tipo: "item", area: "cozinha", itens: [{ ingredienteId: segurado.ingredienteId, local: "em_uso" }] });
  const naCafeteria = await abrirContagem(db, gerente, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId: livre.ingredienteId, local: "em_uso" }] });
  const avisar = () => avisarValidades(db, { dia: mais(29), agora: meioDia });
  await avisar();
  expect([await avisos(segurado.itemId), await avisos(livre.itemId)]).toEqual([0, 1]);
  await cancelarContagem(db, gerente, { contagemId: naCozinha.id, observacao: "teste" });
  await cancelarContagem(db, gerente, { contagemId: naCafeteria.id, observacao: "teste" });
  await avisar();
  expect([await avisos(segurado.itemId), await avisos(livre.itemId)]).toEqual([1, 1]);
});
