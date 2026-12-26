/**
 * O que a baixa do envio à cozinha grava no estoque, linha por linha (RC-01; faxina, item 49): os pacotes que saem e a ordem
 * deles, a passagem do guardado, o mesmo item em duas áreas, a venda liberada com falta no meio, o que outro pedido reservou, a
 * reposição com os avisos na ordem, a recusa que não deixa rastro e vários envios disputando os mesmos itens. Contra PostgreSQL
 * real, em banco só deste arquivo de cada teste (os números das linhas e dos avisos contam).
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  consumoDaFicha,
  criarUsuario,
  cpfFicticio,
  definirLinhas,
  enviarRodada,
  lancarItem,
  registrarEntrada,
  reservarRodada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
} from "../src/index";
import { motorDoEstoque } from "../src/estoque";
import { enviarRodadaNaTrx } from "../src/pedidos";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const sup = { login: "sup.envio.lote", senha: SENHA_DE_TESTE };

async function loja(banco: Banco) {
  const gerente = await atorDoCargo(banco, "gerente_geral");
  const atendente = await atorDoCargo(banco, "atendente");
  await criarUsuario(banco, gerente, { cpf: cpfFicticio(), nome: "Sup envio lote", login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const cat = (await salvarCategoria(banco, gerente, { nome: "Envio lote" })).id;
  const chapa = (await salvarTipoDeProducao(banco, gerente, { nome: "Chapa lote", area: "cozinha" })).id;
  const cafe = (await salvarTipoDeProducao(banco, gerente, { nome: "Café lote", area: "cafeteria" })).id;
  const nomes = new Map<number, string>();
  /** Ingrediente da cozinha com as entradas dadas: "em_uso 10 2099-01-01" (e a área, se for outra). */
  const ingrediente = async (nome: string, ...entradas: string[]) => {
    const ingredienteId = (await salvarIngrediente(banco, gerente, { nome, unidadeBase: "g", area: "cozinha" })).id;
    for (const e of entradas) {
      const [local, quantidade, validade, area] = e.split(" ");
      await registrarEntrada(banco, gerente, { itens: [{ ingredienteId, local, quantidade, valorCentavos: Number(quantidade) * 10, ...(validade && validade !== "-" ? { validade } : {}), ...(area ? { area } : {}) }] });
    }
    nomes.set((await banco.selectFrom("estoque_item").select("id").where("ingrediente_id", "=", ingredienteId).executeTakeFirst())?.id ?? 0, nome);
    return ingredienteId;
  };
  const produto = async (nome: string, itens: Record<number, string>, tipo = chapa) => {
    const id = (await salvarProduto(banco, gerente, { nome, categoriaId: cat, precoCentavos: 1000, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
    await salvarFicha(banco, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: Object.entries(itens).map(([i, quantidade]) => ({ ingredienteId: Number(i), quantidade })) } });
    return id;
  };
  const comanda = async (...produtos: [number, number][]) => {
    const { pedidoId } = await abrirPedido(banco, atendente, { tipo: "balcao" });
    let rodadaId = 0;
    for (const [produtoId, quantidade] of produtos) rodadaId = (await lancarItem(banco, atendente, { pedidoId, produtoId, quantidade })).rodadaId;
    return { pedidoId, rodadaId };
  };
  /** As linhas do movimento, na ordem dos ids: "Pão cozinha em_uso 01-01 -5" (com * na passagem automática). */
  const linhas = async (movimentoId: string | null) =>
    (
      await sql<{ item_id: number; t: string }>`
        SELECT l.item_id, concat_ws(' ', l.area, l.local, to_char(o.validade, 'MM-DD'), trim_scale(l.quantidade)) || CASE WHEN l.automatica THEN '*' ELSE '' END AS t
        FROM estoque_movimento_linha l JOIN estoque_lote o ON o.id = l.lote_id WHERE l.movimento_id = ${movimentoId}::bigint ORDER BY l.id`.execute(banco)
    ).rows.map((x) => `${nomes.get(x.item_id)} ${x.t}`);
  const resumo = async (movimentoId: string | null) =>
    (
      await sql<{ item_id: number; t: string }>`SELECT item_id, concat_ws(' ', trim_scale(quantidade), valor_centavos, 'fica', trim_scale(quantidade_depois), valor_depois, 'faltou', trim_scale(faltou)) AS t
        FROM estoque_movimento_item WHERE movimento_id = ${movimentoId}::bigint ORDER BY item_id`.execute(banco)
    ).rows.map((x) => `${nomes.get(x.item_id)} ${x.t}`);
  return { gerente, atendente, cafe, nomes, ingrediente, produto, comanda, linhas, resumo };
}
/** Quantos registros a baixa e o envio deixaram no banco. */
const contagem = async (banco: Banco) =>
  (
    await sql`SELECT (SELECT count(*) FROM estoque_movimento)::int AS movimentos, (SELECT count(*) FROM estoque_movimento_linha)::int AS linhas, (SELECT count(*) FROM pedido_item_consumo)::int AS consumo,
      (SELECT count(*) FROM producao_ticket)::int AS tickets, (SELECT count(*) FROM outbox_evento)::int AS outbox, (SELECT sum(quantidade) FROM estoque_saldo)::text AS saldo,
      (SELECT count(*) FROM aviso)::int AS avisos, (SELECT count(*) FROM estoque_reposicao_evento)::int AS eventos`.execute(banco)
  ).rows[0];

it("pacotes, passagem do guardado e o mesmo item em duas áreas: as linhas na ordem, o resumo e o custo", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "loteordem", async (banco) => {
    const l = await loja(banco);
    // Em uso não basta: vem do guardado (o que vence antes primeiro) e passa pelo em uso; um pacote nunca teve em uso.
    const pao = await l.ingrediente("Pão", "em_uso 5 2099-03-01", "em_uso 2 2099-01-01", "guardado 4 2099-02-01", "guardado 9 2099-05-01", "em_uso 50 - cafeteria");
    const carne = await l.ingrediente("Carne", "em_uso 100 -");
    const lanche = await l.produto("Lanche", { [pao]: "6", [carne]: "7.5" });
    const pingado = await l.produto("Pingado", { [pao]: "1" }, l.cafe);
    const r = await enviarRodada(banco, l.atendente, await l.comanda([lanche, 2], [pingado, 3]));
    expect(await l.linhas(r.movimentoId)).toEqual([
      "Pão cafeteria em_uso -3",
      "Pão cozinha em_uso 01-01 -2",
      "Pão cozinha em_uso 03-01 -5",
      "Pão cozinha guardado 02-01 -4*",
      "Pão cozinha guardado 05-01 -1*",
      "Pão cozinha em_uso 02-01 4*",
      "Pão cozinha em_uso 02-01 -4",
      "Pão cozinha em_uso 05-01 1*",
      "Pão cozinha em_uso 05-01 -1",
      "Carne cozinha em_uso -15",
    ]);
    expect(await l.resumo(r.movimentoId)).toEqual(["Pão -15 -150 fica 55 550 faltou 0", "Carne -15 -150 fica 85 850 faltou 0"]);
    // O pacote que só passou pelo em uso fica com a linha de saldo zerada, como sempre.
    const saldos = await sql<{ t: string }>`SELECT concat_ws(' ', s.area, s.local, to_char(o.validade, 'MM-DD'), trim_scale(s.quantidade)) AS t FROM estoque_saldo s JOIN estoque_lote o ON o.id = s.lote_id
      JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${pao} ORDER BY s.area, s.local, o.validade NULLS LAST`.execute(banco);
    expect(saldos.rows.map((x) => x.t)).toEqual([
      "cafeteria em_uso 47", "cozinha em_uso 01-01 0", "cozinha em_uso 02-01 0", "cozinha em_uso 03-01 0", "cozinha em_uso 05-01 0", "cozinha guardado 02-01 0", "cozinha guardado 05-01 8",
    ]);
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("falta no meio: sem liberar, recusa com todos os itens e nada fica gravado; liberado, baixa o que há e registra a falta de cada um", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotefalta", async (banco) => {
    const l = await loja(banco);
    const [a, b, c, d] = [await l.ingrediente("Alface", "em_uso 50 -"), await l.ingrediente("Bacon", "em_uso 3 -", "guardado 4 -"), await l.ingrediente("Cebola", "em_uso 50 -"), await l.ingrediente("Dill", "guardado 1 -")];
    const lanche = await l.produto("Lanche", { [a]: "5", [b]: "10", [c]: "2", [d]: "4" });
    const x = await l.comanda([lanche, 1]);
    const antes = await contagem(banco);
    // A recusa cedo (enviarRodada) e a recusa com a trava (enviarRodadaNaTrx sem ela), pela gestão: a mesma conta.
    const recusa = `Não dá para enviar: sem saldo: "Bacon" (precisa 10 g, há 7 g livre em Alimentos da cozinha); "Dill" (precisa 4 g, há 1 g livre em Alimentos da cozinha). O supervisor ou o gerente pode liberar com a senha.`;
    await expect(enviarRodada(banco, l.gerente, x)).rejects.toMatchObject({ codigo: "conflito", message: recusa });
    const gerente = { ...l.gerente, unidadeId: l.gerente.unidadeId! };
    await expect(banco.transaction().execute((trx) => enviarRodadaNaTrx(trx, gerente, x, null))).rejects.toMatchObject({ codigo: "conflito", message: recusa });
    expect(await contagem(banco)).toEqual(antes);
    const r = await enviarRodada(banco, l.atendente, { ...x, liberacao: sup });
    expect(await l.linhas(r.movimentoId)).toEqual([
      "Alface cozinha em_uso -5", "Bacon cozinha em_uso -3", "Bacon cozinha guardado -4*", "Bacon cozinha em_uso 4*", "Bacon cozinha em_uso -4", "Cebola cozinha em_uso -2",
      "Dill cozinha guardado -1*", "Dill cozinha em_uso 1*", "Dill cozinha em_uso -1",
    ]);
    expect(await l.resumo(r.movimentoId)).toEqual(["Alface -5 -50 fica 45 450 faltou 0", "Bacon -7 -70 fica 0 0 faltou 3", "Cebola -2 -20 fica 48 480 faltou 0", "Dill -1 -10 fica 0 0 faltou 3"]);
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("reservado por outro pedido: a venda não o gasta, nem liberada; a própria reserva vira a baixa", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotereserva", async (banco) => {
    const l = await loja(banco);
    const [a, b] = [await l.ingrediente("Alface", "em_uso 50 -"), await l.ingrediente("Bacon", "em_uso 6 -", "guardado 6 -")];
    const lanche = await l.produto("Lanche", { [a]: "5", [b]: "4" });
    const reservado = await l.comanda([lanche, 2]);
    await reservarRodada(banco, l.atendente, reservado);
    expect((await sql<{ t: string }>`SELECT concat_ws(' ', area, trim_scale(quantidade)) AS t FROM estoque_reserva_linha ORDER BY item_id`.execute(banco)).rows.map((x) => x.t)).toEqual(["cozinha 10", "cozinha 8"]);
    const antes = await contagem(banco);
    const outro = await l.comanda([lanche, 2]);
    await expect(enviarRodada(banco, l.gerente, outro)).rejects.toThrow(/"Bacon" \(precisa 8 g, há 4 g livre/);
    await expect(enviarRodada(banco, l.atendente, { ...outro, liberacao: sup })).rejects.toThrow(/"Bacon" \(o que há está reservado para pedido aguardando pagamento\)/);
    expect(await contagem(banco)).toEqual(antes);
    await enviarRodada(banco, l.atendente, await l.comanda([lanche, 1])); // cabe no que sobra
    const r = await enviarRodada(banco, l.atendente, reservado);
    expect(await l.linhas(r.movimentoId)).toEqual(["Alface cozinha em_uso -10", "Bacon cozinha em_uso -2", "Bacon cozinha guardado -6*", "Bacon cozinha em_uso 6*", "Bacon cozinha em_uso -6"]);
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("a reserva na cafeteria não segura o mesmo item na cozinha, nem o contrário", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotearea", async (banco) => {
    const l = await loja(banco);
    const leite = await l.ingrediente("Leite", "em_uso 10 -", "em_uso 10 - cafeteria");
    const [doce, pingado] = [await l.produto("Doce", { [leite]: "10" }), await l.produto("Pingado", { [leite]: "10" }, l.cafe)];
    const reservado = await l.comanda([pingado, 1]);
    await reservarRodada(banco, l.atendente, reservado);
    // Todo o leite da cafeteria está reservado; o da cozinha está inteiro para vender.
    await expect(enviarRodada(banco, l.gerente, await l.comanda([pingado, 1]))).rejects.toThrow(/"Leite" \(precisa 10 g, há 0 g livre em Cafeteria\)/);
    const gerente = { ...l.gerente, unidadeId: l.gerente.unidadeId! };
    const daCozinha = await l.comanda([doce, 1]);
    // Pelos dois caminhos: só com a conferência travada (a transação é desfeita) e com a recusa cedo antes.
    const desfazer = new Error("desfeito");
    await expect(banco.transaction().execute(async (trx) => {
      expect(await l.linhas((await enviarRodadaNaTrx(trx, gerente, daCozinha, null)).movimentoId)).toEqual([]); // ainda não gravado para quem está fora
      throw desfazer;
    })).rejects.toBe(desfazer);
    expect(await l.linhas((await enviarRodada(banco, l.gerente, daCozinha)).movimentoId)).toEqual(["Leite cozinha em_uso -10"]);
    expect(await l.linhas((await enviarRodada(banco, l.atendente, reservado)).movimentoId)).toEqual(["Leite cafeteria em_uso -10"]);
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("dois itens que não podem mais ser vendidos: sai a recusa do primeiro da comanda", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "loterecusas", async (banco) => {
    const l = await loja(banco);
    const a = await l.ingrediente("Alface", "em_uso 50 -");
    const [boa, um, dois] = [await l.produto("Boa", { [a]: "1" }), await l.produto("Primeira", { [a]: "1" }), await l.produto("Segunda", { [a]: "1" })];
    const [ida, volta] = [await l.comanda([boa, 1], [um, 1], [dois, 1]), await l.comanda([dois, 1], [um, 1], [boa, 1])];
    await sql`UPDATE produto SET ativo = false WHERE id IN (${um}, ${dois})`.execute(banco);
    const antes = await contagem(banco);
    const recusa = (x: { pedidoId: number; rodadaId: number }) => enviarRodada(banco, l.atendente, x).then(() => "aceito", (e: Error) => e.message);
    const [r1, r2] = [await recusa(ida), await recusa(volta)];
    expect([r1, r2]).toEqual([expect.stringContaining("Primeira"), expect.stringContaining("Segunda")]);
    expect([r1.includes("Segunda"), r2.includes("Primeira")]).toEqual([false, false]);
    expect(await contagem(banco)).toEqual(antes);
  }));

it("reposição: cada item avaliado uma vez, com os avisos e os eventos na ordem dos itens; o estado gravado é o de agora", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotereposicao", async (banco) => {
    const l = await loja(banco);
    const [a, b, c, d] = [await l.ingrediente("Alface", "em_uso 100 -"), await l.ingrediente("Bacon", "em_uso 5 -", "guardado 95 -"), await l.ingrediente("Cebola", "em_uso 10 -"), await l.ingrediente("Dill", "em_uso 500 -")];
    await definirLinhas(banco, l.gerente, { ingredienteId: a, area: "cozinha", saudavel: "95", emergencia: "20" });
    await definirLinhas(banco, l.gerente, { ingredienteId: b, area: "cozinha", saudavel: "300", emergencia: "92", abastecimento: "4" });
    const lanche = await l.produto("Lanche", { [a]: "10", [b]: "10", [c]: "10", [d]: "10" });
    const antes = (await sql<{ n: string }>`SELECT coalesce(max(id), 0)::text AS n FROM aviso`.execute(banco)).rows[0]!.n;
    const r = await enviarRodada(banco, l.atendente, await l.comanda([lanche, 1]));
    const avisos = (await sql<{ tipo: string; prioridade: string; item: number; mov: string }>`SELECT tipo, prioridade, (dados->>'itemId')::int AS item, dados->>'movimentoId' AS mov FROM aviso WHERE id > ${antes}::bigint AND tipo LIKE 'estoque.%' ORDER BY id`.execute(banco)).rows;
    expect(avisos.map((x) => `${l.nomes.get(x.item)} ${x.tipo} ${x.prioridade}`)).toEqual([
      "Alface estoque.repor normal", "Bacon estoque.emergencia urgente", "Bacon estoque.usando_guardado urgente", "Bacon estoque.abastecer normal", "Cebola estoque.esgotado urgente",
    ]);
    expect(new Set(avisos.map((x) => x.mov))).toEqual(new Set([r.movimentoId]));
    const eventos = (await sql<{ item_id: number; t: string }>`SELECT item_id, concat_ws(' ', tipo, de, para, trim_scale(quantidade), aviso_id IS NOT NULL) AS t FROM estoque_reposicao_evento WHERE movimento_id = ${r.movimentoId}::bigint ORDER BY id`.execute(banco)).rows;
    expect(eventos.map((x) => `${l.nomes.get(x.item_id)} ${x.t}`)).toEqual([
      "Alface situacao saudavel repor 90 t", "Bacon situacao repor emergencia 90 t", "Bacon usando_guardado nao sim 90 t", "Bacon abastecer nao sim 90 t", "Cebola situacao saudavel esgotado 0 t",
    ]);
    const estados = (await sql<{ item_id: number; t: string }>`SELECT item_id, concat_ws(' ', area, situacao, usando_guardado, abastecer, trim_scale(em_uso), trim_scale(guardado)) AS t FROM estoque_reposicao_estado WHERE movimento_id = ${r.movimentoId}::bigint ORDER BY item_id`.execute(banco)).rows;
    expect(estados.map((x) => `${l.nomes.get(x.item_id)} ${x.t}`)).toEqual(["Alface cozinha repor f f 90 0", "Bacon cozinha emergencia t t 0 90", "Cebola cozinha esgotado f f 0 0", "Dill cozinha saudavel f f 490 0"]);
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("doze envios ao mesmo tempo, itens em ordens trocadas, saldo para oito: oito passam uma vez só, quatro são recusados, nada negativo", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "lotecorrida", async (banco) => {
    const l = await loja(banco);
    const [a, b, c] = [await l.ingrediente("Alface", "em_uso 25 -", "guardado 15 -"), await l.ingrediente("Bacon", "em_uso 1000 -"), await l.ingrediente("Cebola", "em_uso 1000 -", "guardado 9 -")];
    const [um, dois] = [await l.produto("Um", { [a]: "2", [b]: "1" }), await l.produto("Dois", { [c]: "1", [b]: "1", [a]: "3" })];
    const comandas = [];
    for (let k = 0; k < 12; k++) comandas.push(await l.comanda(...((k % 2 ? [[um, 1], [dois, 1]] : [[dois, 1], [um, 1]]) as [number, number][])));
    const r = await Promise.allSettled(comandas.map((x) => enviarRodada(banco, l.atendente, x)));
    const passaram = r.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
    const recusas = r.flatMap((x) => (x.status === "rejected" ? [String(x.reason.message)] : []));
    expect(passaram).toHaveLength(8);
    for (const m of recusas) expect(m).toMatch(/^Não dá para enviar: sem saldo: "Alface"/);
    expect(new Set(passaram.map((x) => x.movimentoId)).size).toBe(8);
    const total = async (i: number) => (await sql<{ q: string }>`SELECT trim_scale(quantidade)::text AS q FROM estoque_item WHERE ingrediente_id = ${i}`.execute(banco)).rows[0]!.q;
    expect([await total(a), await total(b), await total(c)]).toEqual(["0", "984", "1001"]);
    // Um ticket por rodada enviada e o reenvio não baixa de novo.
    const antes = await contagem(banco);
    for (const x of comandas) await enviarRodada(banco, l.atendente, x).catch(() => null);
    expect(await contagem(banco)).toEqual(antes);
    expect(antes).toMatchObject({ tickets: 8 });
    expect(await conferirEstoque(banco)).toEqual([]);
  }));

it("preço já gravado no Pagar não muda no envio; ficha desligada vai sem baixa; cada ficha recusada diz o seu motivo", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotefichas", async (banco) => {
    const l = await loja(banco);
    const a = await l.ingrediente("Alface", "em_uso 50 -");
    const [boa, desligada, fora] = [await l.produto("Boa", { [a]: "5" }), await l.produto("Desligada", { [a]: "5" }), await l.produto("Fora", { [a]: "5" })];
    const fichaDe = async (produtoId: number) => (await sql<{ id: number }>`SELECT id FROM ficha WHERE produto_id = ${produtoId}`.execute(banco)).rows[0]!.id;
    const [fBoa, fDesligada, fFora] = [await fichaDe(boa), await fichaDe(desligada), await fichaDe(fora)];
    await sql`UPDATE ficha SET ativo = false WHERE id = ${fDesligada}`.execute(banco);
    const x = await l.comanda([boa, 2], [desligada, 1]);
    await sql`UPDATE pedido_item SET unitario_centavos = 777, total_centavos = 1554, preco = '{"gravado":"no Pagar"}' WHERE rodada_id = ${x.rodadaId} AND produto_id = ${boa}`.execute(banco);
    const r = await enviarRodada(banco, l.atendente, x);
    expect((await sql`SELECT unitario_centavos, total_centavos, preco->>'gravado' AS gravado FROM pedido_item WHERE rodada_id = ${x.rodadaId} ORDER BY id`.execute(banco)).rows).toEqual([
      { unitario_centavos: 777, total_centavos: 1554, gravado: "no Pagar" },
      { unitario_centavos: 1000, total_centavos: 1000, gravado: null },
    ]);
    expect(r.semBaixa).toEqual([expect.objectContaining({ produtoId: desligada, motivo: "sem_ficha" })]);
    expect(await l.linhas(r.movimentoId)).toEqual(["Alface cozinha em_uso -10"]);
    // De uma em uma: a mesma recusa que o lote guarda para cada ficha.
    await sql`UPDATE produto SET ativo = false WHERE id = ${fora}`.execute(banco);
    expect((await consumoDaFicha(banco, fBoa)).consumo).toHaveLength(1);
    await expect(consumoDaFicha(banco, fDesligada)).rejects.toMatchObject({ codigo: "conflito", message: "A ficha está desligada." });
    await expect(consumoDaFicha(banco, fFora)).rejects.toMatchObject({ codigo: "conflito", message: "O item desta ficha saiu do cardápio." });
    await expect(consumoDaFicha(banco, 2_000_000_000)).rejects.toMatchObject({ codigo: "nao_encontrado", message: "Ficha não encontrada." });
  }));

it("tirar de um pacote que não tem saldo é erro (não cria saldo nem grava linha)", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "lotepacote", async (banco) => {
    const l = await loja(banco);
    const a = await l.ingrediente("Alface", "em_uso 50 -");
    const lote = (await sql<{ id: number; item: number }>`SELECT o.id, o.item_id AS item FROM estoque_lote o JOIN estoque_item e ON e.id = o.item_id WHERE e.ingrediente_id = ${a}`.execute(banco)).rows[0]!;
    const antes = await contagem(banco);
    const m = motorDoEstoque;
    const tirar = banco.transaction().execute(async (trx) => {
      const itens = await m.travarItens(trx, [lote.item]);
      const mov = await m.novoMovimento(trx, { tipo: "perda", autorId: l.gerente.usuarioId, motivo: "estragou" });
      const lancamento = new m.Lancamento(trx, mov, itens);
      await lancamento.mexer(lote.item, lote.id, "cozinha", "guardado", false, -10n);
    });
    await expect(tirar).rejects.toThrow("Saída de um saldo que não existe.");
    expect(await contagem(banco)).toEqual(antes);
  }));

it("as idas ao banco não crescem com o número de ingredientes nem de itens (o tempo com o estoque travado)", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "loteidas", async (banco) => {
    const l = await loja(banco);
    const ingredientes: number[] = [];
    for (let k = 0; k < 12; k++) ingredientes.push(await l.ingrediente(`Item ${k}`, "em_uso 1 -", "guardado 500 -"));
    const produto = (nome: string, quais: number[]) => l.produto(nome, Object.fromEntries(quais.map((i) => [i, "2"])));
    const simples = await produto("Simples", ingredientes.slice(0, 1));
    const cheios = [await produto("Cheio A", ingredientes.slice(0, 6)), await produto("Cheio B", ingredientes.slice(4, 12)), await produto("Cheio C", ingredientes)];
    // O primeiro envio de cada item avisa que começou a usar o guardado; aqui interessa o caso comum, sem aviso novo.
    await enviarRodada(banco, l.atendente, await l.comanda([cheios[2]!, 1]));
    const idas = async (...produtos: [number, number][]) => {
      const x = await l.comanda(...produtos);
      let n = 0;
      const contado = banco.withPlugin({ transformQuery: (a) => (n++, a.node), transformResult: async (a) => a.result });
      await contado.transaction().execute((trx) => enviarRodadaNaTrx(trx, { ...l.atendente, unidadeId: l.atendente.unidadeId! }, x, null, { recusarSemTravar: true }));
      return n;
    };
    expect(await idas([cheios[0]!, 1], [cheios[1]!, 2], [cheios[2]!, 1])).toBe(await idas([simples, 1]));
  }));
