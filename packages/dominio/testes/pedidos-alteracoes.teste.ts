/**
 * Alterar pedido (E13 parte 2; decisões 0011 e 0034): motivo do tipo, atendente só altera o próprio,
 * aviso aos supervisores, aba "Alterações de pedidos" do gerente e desistir da comanda sem envio.
 * Contra PostgreSQL real, só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cancelarItemEnviado,
  conferirEstoque,
  criarUsuario,
  desistirDoPedido,
  enviarRodada,
  ErroDeRegra,
  lancarItem,
  listarAlteracoes,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  verPedido,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let outroAtendente: Ator;
let supervisor: Ator;
let dono: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `alt-${randomUUID()}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  dono = await atorDoCargo(db, "dono");
  await criarUsuario(db, gerente, { nome: `Atendente B ${sufixo}`, login: `alt.atd.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "atendente" });
  outroAtendente = await atorDoCargo(db, "atendente", `alt.atd.${sufixo}`);
  cat = (await salvarCategoria(db, gerente, { nome: `Alterar ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa A ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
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

const produto = async (preco: number) =>
  (await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: preco, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;

/** Pedido no balcão aberto por `quem`, com um item de `qtd` enviado. */
async function enviado(quem: Ator, preco = 1500, qtd = 2) {
  const produtoId = await produto(preco);
  const { pedidoId } = await abrirPedido(db, quem, { tipo: "balcao" });
  const { itemId, rodadaId } = await lancarItem(db, quem, { pedidoId, produtoId, quantidade: qtd });
  await enviarRodada(db, quem, { pedidoId, rodadaId });
  return { pedidoId, itemId, produtoId };
}

describe("alterar item enviado (decisão 0011)", () => {
  it("grava o tipo do motivo e avisa os supervisores com quem, o que e por quê", async () => {
    const { pedidoId, itemId } = await enviado(atendente);
    const r = await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Trocou por suco", chave: chave() });
    const c = await sql<{ motivo_tipo: string }>`SELECT motivo_tipo FROM pedido_item_cancelamento WHERE id = ${r.cancelamentoId}`.execute(db);
    expect(c.rows[0]!.motivo_tipo).toBe("cliente_trocou");
    const a = await sql<{ texto: string; para_cargos: string[] }>`
      SELECT texto, para_cargos FROM aviso WHERE tipo = 'pedido.item_cancelado' AND (dados->>'cancelamentoId')::int = ${r.cancelamentoId}`.execute(db);
    expect(a.rows[0]!.para_cargos).toEqual(["supervisor"]);
    expect(a.rows[0]!.texto).toMatch(new RegExp(`alterou o pedido ${pedidoId}: tirou 1x .* Cliente trocou: Trocou por suco`));
  });

  it("tipo de motivo fora da lista ou sem tipo é recusado", async () => {
    const { pedidoId, itemId } = await enviado(atendente);
    const e = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "sumiu", motivo: "Qualquer", chave: chave() }));
    expect(e.codigo).toBe("dados_invalidos");
    const sem = await erroDe(cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivo: "Qualquer", chave: chave() }));
    expect(sem.codigo).toBe("dados_invalidos");
  });

  it("atendente só altera o pedido que abriu ou o item que lançou; supervisor altera qualquer um; a recusa fica na auditoria", async () => {
    const { pedidoId, itemId } = await enviado(atendente);
    const e = await erroDe(cancelarItemEnviado(db, outroAtendente, { pedidoId, pedidoItemId: itemId, materialServe: true, motivoTipo: "lancado_errado", motivo: "Errado", chave: chave() }));
    expect(e.codigo).toBe("sem_permissao");
    const aud = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${outroAtendente.usuarioId} AND acao = 'pedidos.alterar' AND resultado = 'recusado' AND alvo_id = ${String(itemId)}`.execute(db);
    expect(aud.rows[0]!.n).toBe(1);
    expect((await verPedido(db, atendente, pedidoId)).rodadas[0]!.itens[0]!.cancelados).toBe(0);
    // O outro atendente lança um item no mesmo pedido: esse ele altera.
    const p2 = await produto(500);
    const dele = await lancarItem(db, outroAtendente, { pedidoId, produtoId: p2, quantidade: 1 });
    await enviarRodada(db, outroAtendente, { pedidoId, rodadaId: dele.rodadaId });
    await cancelarItemEnviado(db, outroAtendente, { pedidoId, pedidoItemId: dele.itemId, materialServe: false, motivoTipo: "lancado_errado", motivo: "Lançado errado", chave: chave() });
    await cancelarItemEnviado(db, supervisor, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Cliente trocou", chave: chave() });
    expect((await verPedido(db, atendente, pedidoId)).contas.itens).toBe(1500);
  });
});

describe("aba Alterações de pedidos (gerente)", () => {
  it("lista quem, quando, o motivo, se voltou ao estoque e o valor; filtra pelo motivo", async () => {
    const { pedidoId, itemId } = await enviado(atendente, 2500, 3);
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itemId, quantidade: 2, materialServe: false, motivoTipo: "lancado_errado", motivo: "Era 1 só", chave: chave() });
    const lista = (await listarAlteracoes(db, gerente, { dias: 1 })).alteracoes;
    const linha = lista.find((x) => x.pedidoId === pedidoId);
    expect(linha).toMatchObject({ quantidade: 2, motivoTipo: "lancado_errado", motivo: "Era 1 só", materialServe: false, valorCentavos: 5000, pedido: `Balcão ${pedidoId}` });
    expect(linha!.por).toBeTruthy();
    expect((await listarAlteracoes(db, dono, { motivo: "cliente_trocou" })).alteracoes.some((x) => x.pedidoId === pedidoId)).toBe(false);
    expect((await listarAlteracoes(db, dono, { motivo: "lancado_errado" })).alteracoes.some((x) => x.pedidoId === pedidoId)).toBe(true);
    // Da mais nova para a mais antiga.
    const ems = lista.map((x) => x.em);
    expect([...ems].sort().reverse()).toEqual(ems);
  });

  it("só dono, administrador e gerente veem; filtro inválido é recusado", async () => {
    for (const quem of [atendente, supervisor]) expect((await erroDe(listarAlteracoes(db, quem))).codigo).toBe("sem_permissao");
    expect((await erroDe(listarAlteracoes(db, null))).codigo).toBe("nao_autenticado");
    expect((await erroDe(listarAlteracoes(db, gerente, { dias: 400 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(listarAlteracoes(db, gerente, { motivo: "x" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(listarAlteracoes(db, gerente, { outra: 1 }))).codigo).toBe("dados_invalidos");
  });
});

describe("desistir da comanda sem envio", () => {
  it("fecha como cancelado só se nada foi para a cozinha; repetir dá o mesmo; fica na auditoria", async () => {
    const produtoId = await produto(1000);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
    const r = await Promise.all([1, 2].map(() => desistirDoPedido(db, atendente, { pedidoId })));
    expect(r.filter((x) => !x.repetido)).toHaveLength(1);
    const f = await sql<{ situacao: string; por: number }>`SELECT situacao, por FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db);
    expect(f.rows).toEqual([{ situacao: "cancelado", por: atendente.usuarioId }]);
    expect((await erroDe(lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 }))).codigo).toBe("conflito");
    const aud = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)} AND detalhes->>'operacao' = 'desistir_sem_envio'`.execute(db);
    expect(aud.rows[0]!.n).toBe(1);
  });

  it("desistir e enviar (ou lançar) na fila do mesmo pedido: o que vem depois do desistir é recusado", async () => {
    for (const segunda of ["enviar", "lancar"] as const) {
      const produtoId = await produto(1000);
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
      // Uma transação segura o pedido; o desistir entra na fila primeiro, a outra ação depois.
      let soltar!: () => void;
      const segurando = new Promise<void>((r) => (soltar = r));
      let travou!: () => void;
      const travado = new Promise<void>((r) => (travou = r));
      const trava = db.transaction().execute(async (trx) => {
        await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
        travou();
        await segurando;
      });
      await travado;
      const des = desistirDoPedido(db, atendente, { pedidoId });
      await new Promise((r) => setTimeout(r, 150));
      // erroDe já fica esperando a recusa: se ela chegar antes do "await" lá embaixo, não vira rejeição sem tratamento
      // (era o "Unhandled Rejection: Este pedido já foi fechado." que aparecia às vezes na suíte inteira).
      const outra = erroDe(segunda === "enviar" ? enviarRodada(db, atendente, { pedidoId, rodadaId }) : lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 }));
      await new Promise((r) => setTimeout(r, 150));
      soltar();
      await trava;
      expect((await des).repetido).toBe(false);
      const e = await outra;
      expect(e.message, segunda).toMatch(/já foi fechado/);
      const tickets = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`.execute(db);
      expect(tickets.rows[0]!.n).toBe(0);
      const itens = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db);
      expect(itens.rows[0]!.n).toBe(1);
    }
  });

  it("dois desistir na fila: o segundo é repetição", async () => {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const r = await Promise.all([1, 2, 3].map(() => desistirDoPedido(db, atendente, { pedidoId })));
    expect(r.filter((x) => !x.repetido)).toHaveLength(1);
  });

  it("atendente não desiste da comanda de outro; supervisor desiste", async () => {
    const produtoId = await produto(1000);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
    expect((await erroDe(desistirDoPedido(db, outroAtendente, { pedidoId }))).codigo).toBe("sem_permissao");
    expect((await desistirDoPedido(db, supervisor, { pedidoId })).repetido).toBe(false);
    expect((await erroDe(desistirDoPedido(db, atendente, { pedidoId }))).codigo).toBe("conflito");
  });

  it("com item na cozinha recusa; pedido inexistente, quem não lança e sem sessão também", async () => {
    const { pedidoId } = await enviado(atendente);
    expect((await erroDe(desistirDoPedido(db, atendente, { pedidoId }))).codigo).toBe("conflito");
    expect((await erroDe(desistirDoPedido(db, atendente, { pedidoId: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(desistirDoPedido(db, atendente, { pedidoId: "1" }))).codigo).toBe("nao_encontrado");
    const caixa = await atorDoCargo(db, "caixa");
    expect((await erroDe(desistirDoPedido(db, caixa, { pedidoId }))).codigo).toBe("sem_permissao");
    expect((await erroDe(desistirDoPedido(db, null, { pedidoId }))).codigo).toBe("nao_autenticado");
  });
});
