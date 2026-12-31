/**
 * Segurança S8c do papel da loja pública (`erp_loja`), 30/12/2026 (migração 0223; decisão 0059, adendo S8c; achado da sondagem
 * da revisão do PR 773). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO.
 * Na mesa (QR), a loja só grava o evento do PRÓPRIO celular ("Confirmar com o atendente" e "Chamar o atendente") e só lança, muda
 * ou tira o item dele (achado A2 da revisão do PR 777), com o segredo dele nesta transação:
 *   - o ataque (antes aceito): 'encerrou' e 'removida' na sessão do celular de OUTRO cliente, só pelo número, sem o segredo, com
 *     o segredo de outro celular ou inventado: recusado; vários de uma vez também; os eventos da equipe nunca pela loja;
 *   - o item do celular de OUTRO cliente na rodada aberta: a observação ("alergia a amendoim") apagada, a quantidade, a escolha
 *     (os adicionais vão nela), o item tirado e um item lançado em nome dele: recusados;
 *   - os caminhos de verdade continuam: o celular confirma com o atendente e chama o atendente; chamar sem ter entrado; a equipe
 *     tira o celular da mesa (na gestão, outro papel); o dono lança, muda e tira o próprio item.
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
  mudarPelaMesa,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tirarPelaMesa,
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
  for (const c of [vitima, atacante])
    await lancarPelaMesa(loja, codigo, c.segredo, { chave: `s8c-${randomUUID()}`, produtoId: prato, quantidade: 1, observacao: "alergia a amendoim" });
  const sessao = async (segredo: string) =>
    (await sql<{ id: number }>`SELECT id FROM mesa_sessao WHERE resumo = sha256(convert_to(${segredo}, 'UTF8')) AND pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
  const item = async (sessaoId: number) =>
    (await sql<{ id: number; rodada_id: number }>`SELECT id, rodada_id FROM pedido_item WHERE sessao_id = ${sessaoId} ORDER BY id LIMIT 1`.execute(db)).rows[0]!;
  const sv = await sessao(vitima.segredo);
  const sa = await sessao(atacante.segredo);
  return { codigo, pedidoId, vitima: { ...vitima, sessaoId: sv, item: await item(sv) }, atacante: { ...atacante, sessaoId: sa, item: await item(sa) } };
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

describe("o item do celular de outro cliente na mesa (achado A2 da revisão do PR 777)", () => {
  const SO_O_ITEM = /Na mesa, a loja pública só lança, muda ou tira o item do próprio celular \(com o segredo dele, nesta transação\)/;
  const recusadoItem = async (p: Promise<unknown>) => {
    let e: { code?: string; message: string } | null = null;
    try {
      await p;
    } catch (x) {
      e = x as { code?: string; message: string };
    }
    expect(e, "o banco aceitou e era para recusar").not.toBeNull();
    expect(e!.message).toMatch(SO_O_ITEM);
    expect(e!.code).toBe("42501");
  };
  const itemDe = async (id: number) =>
    (await sql<{ quantidade: number; observacao: string | null; escolha: unknown; removido: boolean }>`
      SELECT quantidade, observacao, escolha, removido_em IS NOT NULL AS removido FROM pedido_item WHERE id = ${id}`.execute(db)).rows[0]!;

  const mudancas: [string, (id: number) => ReturnType<typeof sql>][] = [
    ["a observação apagada (\"alergia a amendoim\")", (id) => sql`UPDATE pedido_item SET observacao = NULL WHERE id = ${id}`],
    ["a quantidade", (id) => sql`UPDATE pedido_item SET quantidade = 9 WHERE id = ${id}`],
    ["a escolha e os adicionais (vão no escolha)", (id) => sql`UPDATE pedido_item SET escolha = '{"adicionais":[{"id":1,"quantidade":2}]}'::jsonb WHERE id = ${id}`],
    ["o item tirado", (id) => sql`UPDATE pedido_item SET removido_sessao = sessao_id, removido_em = clock_timestamp() WHERE id = ${id}`],
  ];
  for (const [nome, mudar] of mudancas)
    it(`${nome} no item de outro celular, sem o segredo ou com o do outro: recusado, nada muda`, async () => {
      const m = await mesaComDoisCelulares();
      const id = m.vitima.item.id;
      const antes = await itemDe(id);
      expect(antes).toMatchObject({ quantidade: 1, observacao: "alergia a amendoim", removido: false });
      for (const segredo of [null, m.atacante.segredo]) await recusadoItem(comSegredo(segredo, mudar(id)));
      expect(await itemDe(id)).toEqual(antes);
    });

  it("um item lançado em nome de outro celular: recusado", async () => {
    const m = await mesaComDoisCelulares();
    const lancar = sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, sessao_id, chave)
      VALUES (${m.vitima.item.rodada_id}, ${prato}, 3, 'cliente', ${m.vitima.sessaoId}, ${`s8c-${randomUUID()}`})`;
    for (const segredo of [null, m.atacante.segredo]) await recusadoItem(comSegredo(segredo, lancar));
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item WHERE sessao_id = ${m.vitima.sessaoId}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("revisão do PR 781, L1: com o próprio segredo, 5 pratos em nome de \"Vítima Fictícia\" são recusados (o nome é o do celular)", async () => {
    const m = await mesaComDoisCelulares();
    const lancar = (cliente: string) =>
      comSegredo(
        m.atacante.segredo,
        sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, cliente, sessao_id, chave)
          VALUES (${m.atacante.item.rodada_id}, ${prato}, 5, 'cliente', ${cliente}, ${m.atacante.sessaoId}, ${`s8c-${randomUUID()}`})`,
      );
    await recusadoItem(lancar("Vítima Fictícia"));
    await recusadoItem(lancar("Cliente 1"));
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item WHERE sessao_id = ${m.atacante.sessaoId}`.execute(db)).rows[0]!.n).toBe(1);
    // Com o nome do próprio celular, passa (desfeito no fim).
    await expect(
      loja.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.loja_mesa', ${m.atacante.segredo}, true)`.execute(trx);
        await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, cliente, sessao_id, chave)
          VALUES (${m.atacante.item.rodada_id}, ${prato}, 1, 'cliente', 'Outro Fictício', ${m.atacante.sessaoId}, ${`s8c-${randomUUID()}`})`.execute(trx);
        throw new Error("desfeito pelo teste");
      }),
    ).rejects.toThrow("desfeito pelo teste");
  });

  it("revisão do PR 781, L2: o celular tirado da mesa e a mesa fechada não mudam nem o próprio item", async () => {
    const m = await mesaComDoisCelulares();
    const mudar = (c: { segredo: string; item: { id: number } }) => comSegredo(c.segredo, sql`UPDATE pedido_item SET quantidade = 4 WHERE id = ${c.item.id}`);
    // Tirado da mesa pela equipe (os itens dele saem junto): não lança mais item, nem com o próprio segredo e o próprio nome.
    await cuidarDoCelular(db, atendente, "removida", { pedidoId: m.pedidoId, sessaoId: m.atacante.sessaoId });
    await recusadoItem(
      comSegredo(
        m.atacante.segredo,
        sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, cliente, sessao_id, chave)
          VALUES (${m.atacante.item.rodada_id}, ${prato}, 1, 'cliente', 'Outro Fictício', ${m.atacante.sessaoId}, ${`s8c-${randomUUID()}`})`,
      ),
    );
    // A mesa fechada: nenhum celular dela muda o item.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${m.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    await recusadoItem(mudar(m.vitima));
    expect((await itemDe(m.vitima.item.id)).quantidade).toBe(1);
  });

  it("o dono muda e tira o próprio item pelo celular (com o segredo dele)", async () => {
    const m = await mesaComDoisCelulares();
    await mudarPelaMesa(loja, m.codigo, m.vitima.segredo, { itemId: m.vitima.item.id, quantidade: 2, observacao: "sem cebola" });
    expect(await itemDe(m.vitima.item.id)).toMatchObject({ quantidade: 2, observacao: "sem cebola" });
    await tirarPelaMesa(loja, m.codigo, m.vitima.segredo, { itemId: m.vitima.item.id });
    expect(await itemDe(m.vitima.item.id)).toMatchObject({ removido: true });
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
