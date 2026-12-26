/**
 * Fotografia do que o envio à cozinha grava linha por linha: o detalhamento do consumo (`pedido_item_consumo`) e os itens do
 * ticket (`producao_ticket_item`). Linhas, ordem dos ids, fração exata, motivo e "sem baixa", e a ordem em relação à outbox
 * (RC-01: uma baixa só, na mesma transação; o evento do ticket depois dos itens dele; desde o PR 4 do plano G3, tudo antes da baixa). Contra PostgreSQL real, dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  enviarRodada,
  estoqueDoItem,
  lancarItem,
  produzirPreparo,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../src/index";
import { enviarRodadaNaTrx } from "../src/pedidos";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let cafe: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const pedidos: number[] = [];
const abrir = async () => {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  pedidos.push(pedidoId);
  return pedidoId;
};
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Envio em lote ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa E ${sufixo}`, area: "cozinha" })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: `Café E ${sufixo}`, area: "cafeteria" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os pedidos daqui saem da fila da produção: outros arquivos medem a espera da cafeteria no mesmo banco.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT id, 'cancelado', ${gerente.usuarioId} FROM pedido WHERE id = ANY(${pedidos}::int[])`.execute(db);
  await db.destroy();
});

const ingrediente = async (base: string, area = "cozinha") => {
  const id = (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase: "g", area })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: id, quantidade: "5000", local: "em_uso", valorCentavos: 1000 }] });
  return id;
};
const produto = (base: string, tipo: number | null, extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: nome(base), categoriaId: cat, precoCentavos: 1500, ...(tipo ? { tipoProducaoId: tipo, tempoPreparoMin: 10 } : {}), ...extra });
const ficha = async (alvo: Record<string, unknown>, itens: { ingredienteId?: number; preparoId?: number; quantidade: string | null }[], rende = "1") => {
  const f = await salvarFicha(db, gerente, { ...alvo, receita: { rende, itens } });
  return { id: f.resumo.id, versao: (await sql<{ v: number }>`SELECT versao_atual_id AS v FROM ficha WHERE id = ${f.resumo.id}`.execute(db)).rows[0]!.v };
};
const saldo = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
const consumoDaRodada = async (rodadaId: number) =>
  (
    await sql<Record<string, unknown> & { id: number }>`
      SELECT c.id::int AS id, c.pedido_item_id, c.produto_id, c.adicional_id, c.ficha_id, c.ficha_versao_id, c.ingrediente_id, c.preparo_id, c.area,
        c.quantidade::text AS quantidade, c.exata, c.sem_baixa, c.motivo
      FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${rodadaId} ORDER BY c.id`.execute(db)
  ).rows;
const itensDosTickets = async (rodadaId: number) =>
  (
    await sql<Record<string, unknown> & { id: number }>`
      SELECT ti.id::int AS id, t.tipo_producao_id AS tipo, ti.pedido_item_id, ti.produto_id, ti.quantidade, ti.descricao
      FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY ti.id`.execute(db)
  ).rows;
const semId = (linhas: (Record<string, unknown> & { id: number })[]) => linhas.map(({ id: _id, ...resto }) => resto);
/** Os ids saem na ordem das linhas, sem pular nenhum (só este teste escreve aqui). */
const seguidos = (linhas: { id: number }[]) => linhas.every((l, k) => l.id === linhas[0]!.id + k);

/** Uma rodada com tudo o que o detalhamento sabe registrar: tamanho, adicionais, combo, sem ficha, ficha pendente e sem tipo. */
async function rodadaCompleta() {
  const pao = await ingrediente("Pão");
  const carne = await ingrediente("Carne");
  const queijo = await ingrediente("Queijo");
  const leite = await ingrediente("Leite", "cafeteria");
  const cru = await ingrediente("Bacon cru");
  const bacon = await ficha({ tipo: "preparo", nome: nome("Bacon pronto"), unidadeRendimento: "g" }, [{ ingredienteId: cru, quantidade: "200" }], "100");
  await produzirPreparo(db, gerente, { preparoId: bacon.id, previsto: "1000", rendimento: "1000" });
  const g = await salvarGrupoDeAdicionais(db, gerente, {
    nome: nome("Extras"),
    maximo: 5,
    itens: [{ nome: "Queijo extra", precoCentavos: 300, maximoPorItem: 3 }, { nome: "Guardanapo", precoCentavos: 0, maximoPorItem: 3 }],
  });
  const [extra, guardanapo] = [g.itens[0]!.id, g.itens[1]!.id];
  const fExtra = await ficha({ tipo: "adicional", adicionalId: extra }, [{ ingredienteId: queijo, quantidade: "15" }]);
  const lanche = await produto("Lanche", chapa, { tamanhos: [{ nome: "Simples", acrescimoCentavos: 0 }, { nome: "Duplo", acrescimoCentavos: 800 }], gruposAdicionais: [g.id] });
  const [simples, duplo] = [lanche.tamanhos[0]!.id, lanche.tamanhos[1]!.id];
  // Rende 3: a fração não é redonda (100/3 g de carne por lanche).
  const fLanche = await ficha({ tipo: "produto", produtoId: lanche.id }, [{ ingredienteId: pao, quantidade: "3" }, { ingredienteId: carne, quantidade: "100" }, { preparoId: bacon.id, quantidade: "30" }], "3");
  const fDuplo = await ficha({ tipo: "tamanho", tamanhoId: duplo }, [{ ingredienteId: carne, quantidade: "200" }, { ingredienteId: pao, quantidade: "2" }]);
  const cafezinho = await produto("Café", cafe);
  const fCafe = await ficha({ tipo: "produto", produtoId: cafezinho.id }, [{ ingredienteId: leite, quantidade: "0.5" }]);
  const suco = await produto("Suco", cafe); // sem ficha
  const pastel = await produto("Pastel", chapa); // ficha pendente
  const fPastel = await ficha({ tipo: "produto", produtoId: pastel.id }, [{ ingredienteId: pao, quantidade: null }]);
  const pronto = await produto("Pronto", null); // não passa pela produção
  const fPronto = await ficha({ tipo: "produto", produtoId: pronto.id }, [{ ingredienteId: queijo, quantidade: "0.001" }, { ingredienteId: leite, quantidade: "700" }], "100");
  const combo = await salvarProduto(db, gerente, {
    nome: nome("Combo"),
    categoriaId: cat,
    precoCentavos: 3000,
    combo: { partes: [{ nome: "Bebida", opcoes: [{ produtoId: cafezinho.id, acrescimoCentavos: 0 }] }, { nome: "Lanche", opcoes: [{ produtoId: lanche.id, tamanhoId: simples, acrescimoCentavos: 0 }] }] },
  });
  const [bebida, comida] = combo.combo!.partes;

  const pedidoId = await abrir();
  const lancar = async (dados: Record<string, unknown>) => lancarItem(db, atendente, { pedidoId, ...dados });
  const obs = `Sem cebola, "bem passado"; {a,b} \\ NULL e 'aspas' ção`;
  const a = await lancar({ produtoId: lanche.id, quantidade: 2, observacao: obs, escolha: { tamanhoId: duplo, adicionais: [{ id: extra, quantidade: 2 }, { id: guardanapo, quantidade: 1 }] } });
  const b = await lancar({ produtoId: suco.id, quantidade: 1, cliente: "NULL" });
  const c = await lancar({ produtoId: combo.id, quantidade: 2, escolha: { combo: [{ parteId: bebida!.id, opcaoId: bebida!.opcoes[0]!.id }, { parteId: comida!.id, opcaoId: comida!.opcoes[0]!.id }] } });
  const d = await lancar({ produtoId: pastel.id, quantidade: 3 });
  const e = await lancar({ produtoId: pronto.id, quantidade: 1 });

  const linha = (item: { itemId: number }, produtoId: number, f: { id: number; versao: number } | null, resto: Record<string, unknown>) => ({
    pedido_item_id: item.itemId, produto_id: produtoId, adicional_id: null, ficha_id: f?.id ?? null, ficha_versao_id: f?.versao ?? null,
    ingrediente_id: null, preparo_id: null, area: null, quantidade: null, exata: null, sem_baixa: null, motivo: null, ...resto,
  });
  const nomePao = (await sql<{ nome: string }>`SELECT nome FROM ingrediente WHERE id = ${pao}`.execute(db)).rows[0]!.nome;
  const cozinha = { area: "cozinha" };
  const consumo = [
    linha(a, lanche.id, fDuplo, { ingrediente_id: carne, ...cozinha, quantidade: "400.0000", exata: "400/1" }),
    linha(a, lanche.id, fDuplo, { ingrediente_id: pao, ...cozinha, quantidade: "4.0000", exata: "4/1" }),
    linha(a, lanche.id, fExtra, { adicional_id: extra, ingrediente_id: queijo, ...cozinha, quantidade: "60.0000", exata: "60/1" }),
    linha(a, lanche.id, null, { adicional_id: guardanapo, sem_baixa: "sem_ficha" }),
    linha(b, suco.id, null, { sem_baixa: "sem_ficha" }),
    linha(c, cafezinho.id, fCafe, { ingrediente_id: leite, area: "cafeteria", quantidade: "1.0000", exata: "1/1" }),
    linha(c, lanche.id, fLanche, { ingrediente_id: pao, ...cozinha, quantidade: "2.0000", exata: "2/1" }),
    linha(c, lanche.id, fLanche, { ingrediente_id: carne, ...cozinha, quantidade: "66.6667", exata: "200/3" }),
    linha(c, lanche.id, fLanche, { preparo_id: bacon.id, ...cozinha, quantidade: "20.0000", exata: "20/1" }),
    // A ficha pendente guarda a ficha, sem a versão, e o motivo.
    linha(d, pastel.id, { id: fPastel.id, versao: 0 }, { ficha_versao_id: null, sem_baixa: "ficha_pendente", motivo: expect.stringMatching(/^A ficha tem pendências: /) }),
    linha(e, pronto.id, fPronto, { ingrediente_id: queijo, ...cozinha, quantidade: "0.0000", exata: "1/100000" }),
    linha(e, pronto.id, fPronto, { ingrediente_id: leite, area: "cafeteria", quantidade: "7.0000", exata: "7/1" }),
  ];
  const nomes = new Map((await sql<{ id: number; nome: string }>`SELECT id, nome FROM produto WHERE id = ANY(${[lanche.id, suco.id, cafezinho.id, pastel.id, combo.id]}::int[])`.execute(db)).rows.map((x) => [x.id, x.nome]));
  const doCombo = `do combo ${nomes.get(combo.id)}`;
  const tickets = [
    { tipo: chapa, pedido_item_id: a.itemId, produto_id: lanche.id, quantidade: 2, descricao: `${nomes.get(lanche.id)} (Duplo) · + 2x Queijo extra · + Guardanapo · Obs.: ${obs}` },
    { tipo: chapa, pedido_item_id: c.itemId, produto_id: lanche.id, quantidade: 2, descricao: `${nomes.get(lanche.id)} (Simples) · ${doCombo}` },
    { tipo: chapa, pedido_item_id: d.itemId, produto_id: pastel.id, quantidade: 3, descricao: nomes.get(pastel.id) },
    { tipo: cafe, pedido_item_id: b.itemId, produto_id: suco.id, quantidade: 1, descricao: `${nomes.get(suco.id)} · Cliente: NULL` },
    { tipo: cafe, pedido_item_id: c.itemId, produto_id: cafezinho.id, quantidade: 2, descricao: `${nomes.get(cafezinho.id)} · ${doCombo}` },
  ];
  return { pedidoId, rodadaId: a.rodadaId, consumo, tickets, carne, nomePao, pastelId: pastel.id, sucoId: suco.id, guardanapo, itens: { a, b, c, d, e } };
}

describe("o que o envio à cozinha grava (fotografia)", () => {
  it("detalhamento e itens do ticket: as mesmas linhas, na mesma ordem de ids, com tamanho, adicional, combo, sem ficha e pendência", async () => {
    const x = await rodadaCompleta();
    const r = await enviarRodada(db, atendente, { pedidoId: x.pedidoId, rodadaId: x.rodadaId });
    const consumo = await consumoDaRodada(x.rodadaId);
    expect(semId(consumo)).toEqual(x.consumo);
    expect(seguidos(consumo)).toBe(true);
    expect(consumo.find((l) => l.sem_baixa === "ficha_pendente")!.motivo).toContain(x.nomePao);
    const itens = await itensDosTickets(x.rodadaId);
    expect(semId(itens)).toEqual(x.tickets);
    expect(seguidos(itens)).toBe(true);
    // O que a tela recebe segue a mesma ordem.
    expect(r.semBaixa.map((s) => [s.pedidoItemId, s.produtoId, s.adicionalId, s.motivo])).toEqual([
      [x.itens.a.itemId, x.consumo[0]!.produto_id, x.guardanapo, "sem_ficha"],
      [x.itens.b.itemId, x.sucoId, null, "sem_ficha"],
      [x.itens.d.itemId, x.pastelId, null, "ficha_pendente"],
    ]);
    expect(r.tickets.flatMap((t) => t.itens.map((i) => ({ tipo: t.tipoProducaoId, pedido_item_id: i.pedidoItemId, produto_id: i.produtoId, quantidade: i.quantidade, descricao: i.descricao })))).toEqual(x.tickets);
    // 5000 - 400 (duplo) - 200/3 (combo), uma vez só.
    expect(Number(await saldo(x.carne))).toBeCloseTo(4533.3333, 4);
  });

  it("rodada só com item sem tipo de produção: detalhamento gravado, nenhum ticket, só o evento da rodada", async () => {
    const agua = await produto("Água", null);
    const pedidoId = await abrir();
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: agua.id, quantidade: 1 });
    expect(await enviarRodada(db, atendente, { pedidoId, rodadaId })).toMatchObject({ repetido: false, movimentoId: null, tickets: [] });
    expect(semId(await consumoDaRodada(rodadaId))).toEqual([expect.objectContaining({ pedido_item_id: itemId, sem_baixa: "sem_ficha", area: null, quantidade: null, exata: null, motivo: null })]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM outbox_evento WHERE dados->>'rodadaId' = ${String(rodadaId)} ORDER BY id`.execute(db)).rows).toEqual([{ tipo: "pedido.rodada_enviada" }]);
  });

  it("a ordem na transação: detalhamento, em cada ticket os itens antes do evento da outbox, a baixa (com a trava do estoque) e por fim o da rodada", async () => {
    const x = await rodadaCompleta();
    const passos = await db.transaction().execute(async (trx) => {
      await sql`CREATE TEMP TABLE passos_do_envio (n serial, tabela text, ref text) ON COMMIT DROP`.execute(trx);
      await sql`CREATE FUNCTION pg_temp.anotar_passo() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          INSERT INTO pg_temp.passos_do_envio (tabela, ref) VALUES (TG_TABLE_NAME, CASE TG_TABLE_NAME
            WHEN 'producao_ticket_item' THEN to_jsonb(NEW)->>'ticket_id' WHEN 'outbox_evento' THEN (to_jsonb(NEW)->>'tipo') || ' ' || (to_jsonb(NEW)->>'agregado_id') ELSE '' END);
          RETURN NULL;
        END $$`.execute(trx);
      for (const t of ["estoque_movimento", "pedido_item_consumo", "producao_ticket_item", "outbox_evento"])
        await sql`CREATE TRIGGER zz_anotar_passo AFTER INSERT ON ${sql.table(t)} FOR EACH ROW EXECUTE FUNCTION pg_temp.anotar_passo()`.execute(trx);
      const r = await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: atendente.unidadeId! }, { pedidoId: x.pedidoId, rodadaId: x.rodadaId }, null);
      const lidos = (await sql<{ tabela: string; ref: string }>`SELECT tabela, ref FROM passos_do_envio ORDER BY n`.execute(trx)).rows.map((p) => `${p.tabela} ${p.ref}`.trim());
      for (const t of ["estoque_movimento", "pedido_item_consumo", "producao_ticket_item", "outbox_evento"]) await sql`DROP TRIGGER zz_anotar_passo ON ${sql.table(t)}`.execute(trx);
      return { lidos, tickets: r.tickets.map((t) => t.ticketId) };
    });
    const [t1, t2] = passos.tickets;
    // Plano G3, PR 4 (decisão 0027, "trava do estoque mais curta"): o que não depende da baixa vem ANTES dela, na mesma
    // transação; a baixa (o movimento, logo depois da trava do estoque) fica perto do fim, e a linha do item presa menos tempo.
    expect(passos.lidos).toEqual([
      ...x.consumo.map(() => "pedido_item_consumo"),
      ...[1, 2, 3].map(() => `producao_ticket_item ${t1}`),
      `outbox_evento producao.ticket_criado ${t1}`,
      ...[1, 2].map(() => `producao_ticket_item ${t2}`),
      `outbox_evento producao.ticket_criado ${t2}`,
      "estoque_movimento",
      `outbox_evento pedido.rodada_enviada ${x.rodadaId}`,
    ]);
  });

  it("erro numa linha do meio (detalhamento ou ticket) desfaz tudo, com a baixa; depois o envio passa uma vez só", async () => {
    const x = await rodadaCompleta();
    const nada = async () => {
      expect(await consumoDaRodada(x.rodadaId)).toEqual([]);
      expect(await itensDosTickets(x.rodadaId)).toEqual([]);
      expect((await sql`SELECT 1 FROM outbox_evento WHERE dados->>'rodadaId' = ${String(x.rodadaId)}`.execute(db)).rows).toEqual([]);
      expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${x.rodadaId}`.execute(db)).rows[0]!.estado).toBe("aberta");
      expect(await saldo(x.carne)).toBe("5000");
    };
    for (const [tabela, item] of [["pedido_item_consumo", x.itens.d.itemId], ["producao_ticket_item", x.itens.c.itemId]] as const) {
      const envio = db.transaction().execute(async (trx) => {
        await sql`CREATE FUNCTION pg_temp.falhar_no_item() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN IF NEW.pedido_item_id = TG_ARGV[0]::int THEN RAISE EXCEPTION 'falha de propósito' USING ERRCODE = 'check_violation'; END IF; RETURN NEW; END $$`.execute(trx);
        await sql`CREATE TRIGGER zz_falhar BEFORE INSERT ON ${sql.table(tabela)} FOR EACH ROW EXECUTE FUNCTION pg_temp.falhar_no_item(${sql.lit(String(item))})`.execute(trx);
        await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: atendente.unidadeId! }, { pedidoId: x.pedidoId, rodadaId: x.rodadaId }, null);
      });
      await expect(envio, tabela).rejects.toMatchObject({ code: "23514", message: "falha de propósito" });
      await nada();
    }
    await enviarRodada(db, atendente, { pedidoId: x.pedidoId, rodadaId: x.rodadaId });
    expect(semId(await consumoDaRodada(x.rodadaId))).toEqual(x.consumo);
  });

  it("dois envios simultâneos do mesmo pedido: um detalhamento, um conjunto de tickets, uma baixa", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const x = await rodadaCompleta();
      const rs = await Promise.all([atendente, gerente].map((q) => enviarRodada(db, q, { pedidoId: x.pedidoId, rodadaId: x.rodadaId })));
      expect(rs.map((r) => r.repetido).sort()).toEqual([false, true]);
      expect({ ...rs[0], repetido: null }).toEqual({ ...rs[1], repetido: null });
      expect(semId(await consumoDaRodada(x.rodadaId))).toEqual(x.consumo);
      expect(semId(await itensDosTickets(x.rodadaId))).toEqual(x.tickets);
      expect(Number(await saldo(x.carne))).toBeCloseTo(4533.3333, 4);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento WHERE dados->>'rodadaId' = ${String(x.rodadaId)}`.execute(db)).rows[0]!.n).toBe(3);
    }
  });

  it("produto sem tipo de produção: o preparo sai da área dele no estoque (cafeteria), não da cozinha", async () => {
    const po = await ingrediente("Pó", "cafeteria");
    const calda = await ficha({ tipo: "preparo", nome: nome("Calda da cafeteria"), unidadeRendimento: "g" }, [{ ingredienteId: po, quantidade: "100" }], "100");
    // Ainda não há tela que escolha a área do preparo: a linha dele nasce aqui já na cafeteria, e a produção entra nela.
    await sql`INSERT INTO estoque_item (preparo_id, area_preparo) VALUES (${calda.id}, 'cafeteria')`.execute(db);
    await produzirPreparo(db, gerente, { preparoId: calda.id, previsto: "100", rendimento: "100" });
    const pronto = await produto("Pronto da cafeteria", null);
    const f = await ficha({ tipo: "produto", produtoId: pronto.id }, [{ preparoId: calda.id, quantidade: "10" }]);
    const pedidoId = await abrir();
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: pronto.id, quantidade: 3 });
    const r = await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect(semId(await consumoDaRodada(rodadaId))).toEqual([
      { pedido_item_id: itemId, produto_id: pronto.id, adicional_id: null, ficha_id: f.id, ficha_versao_id: f.versao, ingrediente_id: null, preparo_id: calda.id, area: "cafeteria", quantidade: "30.0000", exata: "30/1", sem_baixa: null, motivo: null },
    ]);
    // A baixa, uma vez só, na mesma área.
    const linhas = await sql<{ area: string; quantidade: string }>`SELECT l.area, sum(l.quantidade)::numeric(16,4)::text AS quantidade FROM estoque_movimento_linha l
      WHERE l.movimento_id = ${r.movimentoId}::bigint GROUP BY l.area`.execute(db);
    expect(linhas.rows).toEqual([{ area: "cafeteria", quantidade: "-30.0000" }]);
    expect((await estoqueDoItem(db, gerente, { preparoId: calda.id })).total).toBe("70");
  });
});
