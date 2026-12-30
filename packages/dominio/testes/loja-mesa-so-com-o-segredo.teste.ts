/**
 * Segurança S8c do papel da loja pública (`erp_loja`), 30/12/2026 (migração 0223; decisão 0059, adendo S8c; achado da sondagem
 * da revisão do PR 773). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO.
 * Na mesa (QR), a loja só grava o evento do PRÓPRIO celular ("Confirmar com o atendente" e "Chamar o atendente"), com o segredo
 * dele nesta transação:
 *   - o ataque (antes aceito): 'encerrou' e 'removida' na sessão do celular de OUTRO cliente, só pelo número, sem o segredo, com
 *     o segredo de outro celular ou inventado: recusado; vários de uma vez também; os eventos da equipe nunca pela loja;
 *   - os caminhos de verdade continuam: o celular confirma com o atendente e chama o atendente; chamar sem ter entrado; a equipe
 *     tira o celular da mesa (na gestão, outro papel).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  chamarPelaMesa,
  cuidarDoCelular,
  encerrarPelaMesa,
  entrarNaMesa,
  gerarQrDaMesa,
  lancarPelaMesa,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let prato: number;
const s = randomUUID().slice(0, 6);
const MESA = "m11";
const SO_DO_CELULAR = /só grava o evento do próprio celular na mesa \(com o segredo dele, nesta transação\)/;

async function recusado(p: Promise<unknown>) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(SO_DO_CELULAR);
  expect(e!.code).toBe("42501");
}

/** A mesa livre (fecha o que estiver aberto, como o caixa faria), com QR novo, aberta pelo atendente, e dois celulares nela. */
async function mesaComDoisCelulares() {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${MESA} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  const codigo = (await gerarQrDaMesa(db, supervisor, { mesa: MESA })).codigo;
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: MESA });
  const vitima = await entrarNaMesa(loja, codigo, { nome: "Vítima Fictícia" });
  const atacante = await entrarNaMesa(loja, codigo, { nome: "Outro Fictício" });
  for (const c of [vitima, atacante]) await lancarPelaMesa(loja, codigo, c.segredo, { chave: `s8c-${randomUUID()}`, produtoId: prato, quantidade: 1 });
  const sessao = async (segredo: string) =>
    (await sql<{ id: number }>`SELECT id FROM mesa_sessao WHERE resumo = sha256(convert_to(${segredo}, 'UTF8')) AND pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
  return { codigo, pedidoId, vitima: { ...vitima, sessaoId: await sessao(vitima.segredo) }, atacante: { ...atacante, sessaoId: await sessao(atacante.segredo) } };
}
const comSegredo = (segredo: string | null, q: ReturnType<typeof sql>) =>
  loja.transaction().execute(async (trx) => {
    if (segredo !== null) await sql`SELECT set_config('erp.loja_mesa', ${segredo}, true)`.execute(trx);
    await q.execute(trx);
  });
const eventos = async (sessaoId: number) =>
  (await sql<{ tipo: string }>`SELECT tipo FROM mesa_sessao_evento WHERE sessao_id = ${sessaoId} ORDER BY id`.execute(db)).rows.map((x) => x.tipo);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  const cat = (await salvarCategoria(db, gerente, { nome: `Mesa S8c ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa S8c ${s}`, area: "cozinha" })).id;
  const ing = (await salvarIngrediente(db, gerente, { nome: `Carne S8c ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato S8c ${s}`, categoriaId: cat, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "100" }] } });
}, 120_000);
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${MESA} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  await loja.destroy();
  await db.destroy();
});

describe("o evento na sessão do celular de outro cliente (o ataque da sondagem)", () => {
  it("'encerrou' e 'chamou' sem o segredo, com o de outro celular, inventado ou vazio: recusados", async () => {
    const m = await mesaComDoisCelulares();
    const inventado = randomBytes(24).toString("base64url");
    for (const q of [
      sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo) VALUES (${m.vitima.sessaoId}, 'encerrou')`,
      sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, motivo) VALUES (${m.vitima.sessaoId}, 'chamou', 'conta')`,
    ])
      for (const segredo of [null, m.atacante.segredo, inventado, ""]) await recusado(comSegredo(segredo, q));
    expect(await eventos(m.vitima.sessaoId)).toEqual([]);
    // A vítima continua na mesa e pede mais.
    await lancarPelaMesa(loja, m.codigo, m.vitima.segredo, { chave: `s8c-${randomUUID()}`, produtoId: prato, quantidade: 1 });
  });

  it("os eventos da equipe ('removida', 'voltou', 'enviado', 'atendido', com um `por`) nunca pela loja, nem com o segredo certo", async () => {
    const m = await mesaComDoisCelulares();
    for (const tipo of ["removida", "voltou", "enviado", "atendido"])
      await recusado(comSegredo(m.vitima.segredo, sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${m.vitima.sessaoId}, ${tipo}, ${atendente.usuarioId})`));
    // O 'encerrou' com um `por` (o celular não tem `por`) também não.
    await recusado(comSegredo(m.vitima.segredo, sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${m.vitima.sessaoId}, 'encerrou', ${atendente.usuarioId})`));
    expect(await eventos(m.vitima.sessaoId)).toEqual([]);
  });

  it("vários celulares de uma vez (com o segredo de um deles): recusado, nenhum evento", async () => {
    const m = await mesaComDoisCelulares();
    await recusado(
      comSegredo(m.atacante.segredo, sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo) VALUES (${m.atacante.sessaoId}, 'encerrou'), (${m.vitima.sessaoId}, 'encerrou')`),
    );
    expect([...(await eventos(m.vitima.sessaoId)), ...(await eventos(m.atacante.sessaoId))]).toEqual([]);
  });
});

describe("os caminhos de verdade continuam", () => {
  it("o celular confirma com o atendente e chama o atendente; chamar sem ter entrado; a equipe tira o celular da mesa", async () => {
    const m = await mesaComDoisCelulares();
    await chamarPelaMesa(loja, m.codigo, m.vitima.segredo, { motivo: "ajustar" });
    await encerrarPelaMesa(loja, m.codigo, m.vitima.segredo);
    expect(await eventos(m.vitima.sessaoId)).toEqual(["chamou", "encerrou"]);
    await chamarPelaMesa(loja, m.codigo, null, { motivo: "outro" });
    await cuidarDoCelular(db, atendente, "removida", { pedidoId: m.pedidoId, sessaoId: m.atacante.sessaoId });
    expect(await eventos(m.atacante.sessaoId)).toEqual(["removida"]);
  });
});
