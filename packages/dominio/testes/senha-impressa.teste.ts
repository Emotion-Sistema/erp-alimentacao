/**
 * O papel da senha do balcão (plano da senha para todos, PR 9; decisão 0077, adendo do PR 9), contra PostgreSQL real, com a
 * gestão no papel dela (`erp_app`), só dados fictícios:
 *  - a senha do papel é a do pedido (nascida no 1º envio), com o tipo e a hora; o link do QR é o do Acompanhe (um por pedido);
 *  - imprimir de novo (em sequência e 6 ao mesmo tempo): a MESMA senha e o MESMO link; nenhum ticket, baixa, rodada, evento
 *    da outbox ou senha a mais (RC-01); só a linha da auditoria de cada impressão, sem o segredo;
 *  - antes do envio: recusa, e não gasta número;
 *  - quem pode: quem vê a comanda (o atendente, o caixa); a cozinha não; mesa e pedido fechado (para quem só lança), "não
 *    encontrado"; o caixa vê a senha na conta;
 *  - sem a chave do Acompanhe: o papel sai sem QR, com a senha.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  chaveDoAcompanhe,
  enviarRodada,
  lancarItem,
  linkDoAcompanhe,
  MESAS_DA_LOJA,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  senhaParaImprimir,
  verConta,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
let app: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cozinha: Ator;
let prato: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const criados: number[] = [];
const chave = () => chaveDoAcompanhe({ ERP_CHAVE_ACOMPANHE: Buffer.alloc(32, 9).toString("base64") });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  app = await bancoDoPapel(db, "erp_app");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  cozinha = await atorDoCargo(db, "cozinheira");
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria Papel") })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa Papel"), area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne Papel"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: nome("Burger Papel"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
}, 120_000);
async function encerrar() {
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  criados.length = 0;
}
afterEach(encerrar);
afterAll(async () => {
  await encerrar();
  await app.destroy();
  await db.destroy();
});

async function pedido(tipo: "balcao" | "retirada" | "mesa", enviar = true): Promise<number> {
  const abrir = tipo === "mesa" ? { tipo, mesa: await mesaLivre() } : { tipo, nome: "Cliente Papel" };
  const pedidoId = (await abrirPedido(app, atendente, abrir)).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(app, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
  if (enviar) await enviarRodada(app, atendente, { pedidoId, rodadaId });
  return pedidoId;
}
async function mesaLivre(): Promise<string> {
  const abertas = new Set(
    (await sql<{ mesa: string }>`SELECT p.mesa FROM pedido p WHERE p.mesa IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db)).rows.map((x) => x.mesa),
  );
  return [...MESAS_DA_LOJA].reverse().find((m) => !abertas.has(m.codigo))!.codigo;
}
/** O que o RC-01 não deixa repetir: tickets, baixas, rodadas, eventos da outbox e senhas. */
async function contagens() {
  return (
    await sql<Record<string, string>>`SELECT
      (SELECT count(*) FROM producao_ticket)::text AS tickets, (SELECT count(*) FROM producao_ticket_item)::text AS itens_do_ticket,
      (SELECT count(*) FROM estoque_movimento)::text AS movimentos, (SELECT count(*) FROM estoque_movimento_item)::text AS baixas,
      (SELECT count(*) FROM pedido_rodada)::text AS rodadas, (SELECT count(*) FROM outbox_evento)::text AS outbox,
      (SELECT count(*) FROM pedido_senha)::text AS senhas, (SELECT coalesce(sum(ultima), 0) FROM pedido_senha_dia)::text AS contador,
      (SELECT count(*) FROM pedido_acompanhe)::text AS links`.execute(db)
  ).rows[0]!;
}
const impressoes = async (pedidoId: number) =>
  (await sql<{ detalhes: Record<string, unknown>; usuario_id: number }>`SELECT detalhes, usuario_id FROM auditoria WHERE acao = 'pedido.senha_impressa' AND alvo_id = ${String(pedidoId)} ORDER BY id`.execute(db)).rows;

describe("o papel da senha do balcão (PR 9)", () => {
  it("a senha do pedido, o tipo, a hora e o link do Acompanhe (um por pedido)", async () => {
    const id = await pedido("balcao");
    const p = await senhaParaImprimir(app, atendente, id, chave());
    expect(p.senha).toBe((await senhaDoPedido(db, id))!.texto);
    expect(p.tipo).toBe("balcao");
    expect(p.dia).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(p.hora).toMatch(/^\d{2}:\d{2}$/);
    expect(p.segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await linkDoAcompanhe(app, id, chave())).toBe(p.segredo);
    const r = await senhaParaImprimir(app, atendente, await pedido("retirada"), chave());
    expect(r.tipo).toBe("retirada");
    expect(r.senha).not.toBe(p.senha);
  });

  it("imprimir de novo (em sequência e 6 ao mesmo tempo): a mesma senha e o mesmo link, sem ticket, baixa nem senha a mais", async () => {
    const id = await pedido("balcao");
    const antes = await contagens();
    // As 6 primeiras juntas (ninguém pediu o link antes): a corrida da gravação do sal dá um link só.
    const juntas = await Promise.all(Array.from({ length: 6 }, (_, i) => senhaParaImprimir(app, i % 2 ? caixa : atendente, id, chave())));
    const primeira = juntas[0]!;
    for (const j of juntas) expect(j).toEqual(primeira);
    expect(primeira.segredo).not.toBeNull();
    const depoisDaPrimeira = await contagens();
    // As primeiras impressões só gravam o sal do link, uma vez.
    expect({ ...depoisDaPrimeira, links: antes.links }).toEqual(antes);
    expect(Number(depoisDaPrimeira.links) - Number(antes.links)).toBe(1);
    const outras = [
      await senhaParaImprimir(app, atendente, id, chave()),
      await senhaParaImprimir(app, caixa, id, chave()),
      ...(await Promise.all(Array.from({ length: 6 }, (_, i) => senhaParaImprimir(app, i % 2 ? caixa : atendente, id, chave())))),
    ];
    for (const o of outras) expect(o).toEqual(primeira);
    expect(await contagens()).toEqual(depoisDaPrimeira);
    // Uma linha da auditoria por impressão, com quem imprimiu, e nunca o segredo.
    const linhas = await impressoes(id);
    expect(linhas).toHaveLength(14);
    expect(new Set(linhas.map((l) => l.usuario_id))).toEqual(new Set([atendente.usuarioId, caixa.usuarioId]));
    for (const l of linhas) expect(JSON.stringify(l.detalhes)).not.toContain(primeira.segredo!);
  });

  it("antes do envio à cozinha: recusa, e o número não é gasto", async () => {
    const id = await pedido("balcao", false);
    const antes = await contagens();
    await expect(senhaParaImprimir(app, atendente, id, chave())).rejects.toMatchObject({ codigo: "conflito" });
    expect(await contagens()).toEqual(antes);
  });

  it("quem pode: quem vê a comanda; a cozinha não; mesa e fechado (para quem só lança) não existem; o caixa vê na conta", async () => {
    const id = await pedido("balcao");
    await expect(senhaParaImprimir(app, cozinha, id, chave())).rejects.toMatchObject({ codigo: "sem_permissao" });
    await expect(senhaParaImprimir(app, null, id, chave())).rejects.toMatchObject({ codigo: "nao_autenticado" });
    await expect(senhaParaImprimir(app, atendente, await pedido("mesa"), chave())).rejects.toMatchObject({ codigo: "nao_encontrado" });
    await expect(senhaParaImprimir(app, atendente, 2_000_000_000, chave())).rejects.toMatchObject({ codigo: "nao_encontrado" });
    await expect(senhaParaImprimir(app, atendente, "1", chave())).rejects.toMatchObject({ codigo: "nao_encontrado" });
    // Outra unidade e o canal delivery: o MESMO código e a MESMA mensagem do pedido que não existe.
    const igualAoInexistente = { codigo: "nao_encontrado", message: "Pedido não encontrado." };
    await expect(senhaParaImprimir(app, atendente, 2_000_000_000, chave())).rejects.toMatchObject(igualAoInexistente);
    const outraUnidade = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja Papel")} FROM unidade WHERE id = ${atendente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await expect(senhaParaImprimir(app, { ...caixa, unidadeId: outraUnidade }, id, chave())).rejects.toMatchObject(igualAoInexistente);
    await expect(senhaParaImprimir(app, { ...atendente, unidadeId: outraUnidade }, id, chave())).rejects.toMatchObject(igualAoInexistente);
    // Um pedido com senha do canal delivery (como a retirada do app, que ganha senha no pagamento): também não existe. O pedido
    // nasce aqui pelo dono do banco, e a senha pelo mesmo miolo da confirmação do app (pedido_senha_dar).
    const doDelivery = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${atendente.unidadeId}, 'retirada', 'delivery', 'Cliente Papel', ${atendente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    criados.push(doDelivery);
    const { rodadaId } = await lancarItem(app, atendente, { pedidoId: doDelivery, produtoId: prato, quantidade: 1 });
    await enviarRodada(app, atendente, { pedidoId: doDelivery, rodadaId });
    await sql`SELECT pedido_senha_dar(${doDelivery}, now())`.execute(db);
    expect(await senhaDoPedido(db, doDelivery)).not.toBeNull();
    await expect(senhaParaImprimir(app, caixa, doDelivery, chave())).rejects.toMatchObject(igualAoInexistente);
    const senha = (await senhaDoPedido(db, id))!.texto;
    expect((await verConta(app, caixa, { pedidoId: id })).senha).toBe(senha);
    await encerrar();
    await expect(senhaParaImprimir(app, atendente, id, chave())).rejects.toMatchObject({ codigo: "nao_encontrado" });
    expect((await senhaParaImprimir(app, caixa, id, chave())).senha).toBe(senha);
  });

  it("sem a chave do Acompanhe: o papel sai com a senha e sem o QR", async () => {
    const id = await pedido("retirada");
    const p = await senhaParaImprimir(app, atendente, id, null);
    expect(p.senha).toBe((await senhaDoPedido(db, id))!.texto);
    expect(p.segredo).toBeNull();
    expect((await impressoes(id))[0]!.detalhes).toEqual({ comQr: false });
  });
});
