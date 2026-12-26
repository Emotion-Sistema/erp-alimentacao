/**
 * O toque desfeito na cozinha não conta na previsão (RC-10): nem no tempo medido, nem no relatório dos tempos, nem no aviso de
 * "uma área pronta esperando a outra"; nem no Desfazer do tablet e no aviso de pedido parado. Banco só deste teste (o cálculo dos tempos é da base inteira).
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  acompanharEstimativas,
  avisarParados,
  cadastrarEstacao,
  calcularTemposMedidos,
  CODIGO_DE_TESTE,
  desfazerToque,
  enviarRodada,
  escolherTelaDaEstacao,
  lancarItem,
  relatorioDosTempos,
  salvarCategoria,
  salvarConfigDaEstimativa,
  salvarProduto,
  salvarTipoDeProducao,
  tocarItens,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

async function cozinha(banco: Banco) {
  const gerente = await atorDoCargo(banco, "gerente_geral");
  const atendente = await atorDoCargo(banco, "atendente");
  const cozinheira = (await atorDoCargo(banco, "cozinheira")).usuarioId;
  await salvarConfigDaEstimativa(banco, gerente, { elevadorMin: 2, embalagemMin: 2, pioraMin: 60, filaAlertaMin: 60, areaAtrasoMin: 5 });
  const estacao = (await cadastrarEstacao(banco, gerente, { nome: "Tablet do toque desfeito" })).id;
  const cat = (await salvarCategoria(banco, gerente, { nome: "Toque desfeito" })).id;
  const produto = async (nome: string, area: "cozinha" | "cafeteria") => {
    const tipo = (await salvarTipoDeProducao(banco, gerente, { nome: `${nome} (tipo)`, area })).id;
    return (await salvarProduto(banco, gerente, { nome, categoriaId: cat, precoCentavos: 1000, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
  };
  /** Envia um pedido com uma unidade de cada linha e devolve os itens do ticket, na ordem do lançamento. */
  const enviar = async (produtos: number[]) => {
    const { pedidoId } = await abrirPedido(banco, atendente, { tipo: "balcao", nome: "Cliente Teste" });
    let rodadaId = 0;
    for (const [i, produtoId] of produtos.entries()) rodadaId = (await lancarItem(banco, atendente, { pedidoId, produtoId, quantidade: 1, observacao: `nº ${i}` })).rodadaId;
    await enviarRodada(banco, atendente, { pedidoId, rodadaId });
    const itens = (
      await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.pedido_item_id`.execute(banco)
    ).rows.map((x) => x.id);
    return { pedidoId, rodadaId, itens };
  };
  /** Toque `haS` segundos antes de `base` (negativo: depois), com o desfazer dele em seguida, se pedido. */
  const tocar = async (item: number, situacao: "preparo" | "pronto", base: Date, haS: number, desfeito = false) => {
    const em = sql`${base}::timestamptz - make_interval(secs => ${haS})`;
    const id = (
      await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
        VALUES (${item}, ${situacao}, ${situacao === "preparo" ? 300 : null}, ${cozinheira}, ${estacao}, ${em}) RETURNING id::text`.execute(banco)
    ).rows[0]!.id;
    if (desfeito)
      await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id, em) VALUES (${item}, 'desfeito', ${id}::bigint, ${cozinheira}, ${estacao}, ${em})`.execute(banco);
  };
  return { gerente, produto, enviar, tocar };
}

it("tempo medido: o Iniciar e o Pronto desfeitos ficam de fora", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "toquemedido", async (banco) => {
    const { produto, enviar, tocar } = await cozinha(banco);
    const [certo, engano] = [await produto("Lanche certo", "cozinha"), await produto("Lanche engano", "cozinha")];
    const base = new Date();
    // 20 itens feitos em 200 s, cada um com um Iniciar por engano 100 s antes e um Pronto por engano no meio, os dois desfeitos.
    for (const item of (await enviar(Array<number>(20).fill(certo))).itens) {
      await tocar(item, "preparo", base, 1100, true);
      await tocar(item, "preparo", base, 1000);
      await tocar(item, "pronto", base, 950, true);
      await tocar(item, "pronto", base, 800);
    }
    // 20 itens com o Iniciar desfeito e só o Pronto: não há de onde contar.
    for (const item of (await enviar(Array<number>(20).fill(engano))).itens) {
      await tocar(item, "preparo", base, 1000, true);
      await tocar(item, "pronto", base, 800);
    }
    expect((await calcularTemposMedidos(banco, { forcar: true })).calculou).toBe(true);
    const medidos = (await sql<{ produto_id: number; segundos: number; amostras: number }>`
      SELECT produto_id, segundos, amostras FROM produto_tempo_medido WHERE produto_id IN (${certo}, ${engano}) AND dia_semana IS NULL`.execute(banco)).rows;
    expect(medidos).toEqual([{ produto_id: certo, segundos: 200, amostras: 20 }]);
  }));

it("relatório dos tempos: pronto é o primeiro Pronto que não foi desfeito; só com desfeito, ainda falta", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "toquerelat", async (banco) => {
    const { gerente, produto, enviar, tocar } = await cozinha(banco);
    const lanche = await produto("Lanche", "cozinha");
    const a = await enviar([lanche]);
    await acompanharEstimativas(banco, { rodadaIds: [a.rodadaId], soPrometido: true });
    const enviada = (await sql<{ em: Date }>`SELECT enviada_em AS em FROM pedido_rodada WHERE id = ${a.rodadaId}`.execute(banco)).rows[0]!.em;
    // Um minuto depois do envio, por engano (desfeito): a rodada continua na produção. O que vale, duas horas depois.
    await tocar(a.itens[0]!, "pronto", enviada, -60, true);
    expect(await relatorioDosTempos(banco, gerente, { dias: 1 })).toMatchObject({ total: 1, noPrazo: 0, atrasadas: 0, pendentes: 1 });
    await tocar(a.itens[0]!, "pronto", enviada, -7200);
    const r = await relatorioDosTempos(banco, gerente, { dias: 1 });
    expect(r).toMatchObject({ total: 1, noPrazo: 0, atrasadas: 1, pendentes: 0 });
    expect(r.piores.map((x) => x.prontaEm)).toEqual([new Date(enviada.getTime() + 7_200_000).toISOString()]);
  }));

it("uma área pronta esperando a outra: conta desde o Pronto que vale, não do desfeito depois dele", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "toquearea", async (banco) => {
    const { produto, enviar, tocar } = await cozinha(banco);
    const [lanche, cafe] = [await produto("Lanche", "cozinha"), await produto("Café", "cafeteria")];
    const p = await enviar([lanche, cafe]);
    const agora = new Date();
    // O café está pronto há 6 minutos (o limite é 5); um segundo Pronto, há 1 minuto, foi desfeito.
    await tocar(p.itens[1]!, "pronto", agora, 360);
    await tocar(p.itens[1]!, "pronto", agora, 60, true);
    expect((await acompanharEstimativas(banco, { rodadaIds: [p.rodadaId] })).areasAtrasadas).toBe(1);
  }));

it("no tablet: desfeito o último toque, o anterior também pode ser desfeito, um por vez", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "toquedesfaz", async (banco) => {
    const { gerente, produto, enviar } = await cozinha(banco);
    const cozinheira = (await atorDoCargo(banco, "cozinheira")).usuarioId;
    const tablet = await cadastrarEstacao(banco, gerente, { nome: "Tablet que desfaz" });
    await escolherTelaDaEstacao(banco, gerente, { estacaoId: tablet.id, tela: "geral" });
    await entrarNaEstacao(banco, tablet.token, { usuarioId: cozinheira, codigo: CODIGO_DE_TESTE });
    const item = (await enviar([await produto("Lanche", "cozinha")])).itens[0]!;
    const toque = async (para: "fila" | "preparo") => {
      await tocarItens(banco, tablet.token, { ticketItemIds: [item], para });
      return (await sql<{ id: number }>`SELECT max(id)::int AS id FROM producao_item_evento WHERE ticket_item_id = ${item}`.execute(banco)).rows[0]!.id;
    };
    const [fila, preparo] = [await toque("fila"), await toque("preparo")];
    await expect(desfazerToque(banco, tablet.token, { eventoId: fila })).rejects.toThrow("Outro toque veio depois");
    expect(await desfazerToque(banco, tablet.token, { eventoId: preparo })).toEqual({ desfeito: preparo });
    expect(await desfazerToque(banco, tablet.token, { eventoId: fila })).toEqual({ desfeito: fila });
  }));

it("pedido parado: um toque desfeito não conta como 'alguém já pegou'", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "toqueparado", async (banco) => {
    const { produto, enviar, tocar } = await cozinha(banco);
    const lanche = await produto("Lanche", "cozinha");
    const [pego, engano] = [await enviar([lanche]), await enviar([lanche])];
    const agora = new Date();
    await tocar(pego.itens[0]!, "preparo", agora, 0);
    await tocar(engano.itens[0]!, "preparo", agora, 0, true);
    expect(await avisarParados(banco, { agora: new Date(agora.getTime() + 6 * 60_000) })).toEqual({ avisados: 1 });
    const parados = (await sql<{ rodada_id: number }>`SELECT t.rodada_id FROM producao_ticket_parado x JOIN producao_ticket t ON t.id = x.ticket_id`.execute(banco)).rows.map((x) => x.rodada_id);
    expect(parados).toEqual([engano.rodadaId]);
  }));
