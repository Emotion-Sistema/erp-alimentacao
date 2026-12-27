/**
 * O "Combina com" do totem com dados reais (A4; decisão 0066, H31, adendo de 26/12/2026 e H280 a H285; migração 0169), contra
 * PostgreSQL real, num banco SÓ deste arquivo (cópia do molde com a semente: os produtos dos outros arquivos não entram na
 * conta), com o papel `erp_totem` de verdade e pedidos feitos pelo caminho de verdade (abrir, lançar e enviar à cozinha). Só
 * dados fictícios:
 *  - os mais pedidos juntos, na ordem; só rodadas que foram à cozinha, sem item tirado, sem pedido cancelado, nos últimos 30 dias;
 *  - nunca sobremesa (nem quando é a mais pedida junto);
 *  - não sugere o que acabou, o que não vende no totem nem o próprio produto; volta quando o produto volta;
 *  - sempre uma opção leve (bebida); sem histórico, outras categorias à venda agora, uma de cada;
 *  - o papel do totem não lê os pedidos: só a função estreita, que devolve pares de ids (sem contagem); a gestão, o worker e a
 *    loja não executam a função; token desconhecido ou revogado não recebe nada.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  aVendaNoTotem,
  cadastrarTotem,
  combinaComNoTotem,
  enviarRodada,
  escolherCombina,
  hashToken,
  lancarItem,
  maisPedidosJuntos,
  marcarAcabou,
  marcarVoltou,
  parearTotem,
  revogarTotem,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  tirarItem,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import * as rotaDoCombina from "../../../apps/totem/servidor/rotas-combina";
import { turnosDoDiaTodo } from "../src/semente";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, zerarJanelaDoTotem } from "./apoio";

let compartilhado: Banco;
let iso: { isolado: Banco; url: string; fechar: () => Promise<void> };
let db: Banco;
let totemDb: Banco;
let gerente: Ator;
let atendente: Ator;
/** "Acabou" e "voltou" são da produção (producao.sensivel). */
let cozinheira: Ator;
let totem: TotemNoServidor;
/** O token do totem da unidade A (o do cookie), para as chamadas pela rota. */
let tokenA: string;
const p: Record<string, number> = {};
const cat: Record<string, number> = {};

/** O banco só deste arquivo pelo papel do totem (as mesmas permissões que o papeis.ts aplica). */
async function comoTotem(url: string, dono: Banco): Promise<Banco> {
  const { permissoesDoTotem } = await import("../../banco/src/papeis-regras");
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF; END $$`.execute(dono);
  await sql`GRANT erp_totem TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(dono);
  await sql.raw(permissoesDoTotem()).execute(dono);
  const u = new URL(url);
  u.searchParams.set("options", "-c role=erp_totem");
  return criarBanco(u.href, 3);
}

/** Um pedido de balcão com estes produtos, enviado à cozinha (`enviar: false`: a rodada fica aberta). Devolve o pedido. */
async function pedido(produtos: number[], { enviar = true } = {}): Promise<{ pedidoId: number; itens: number[] }> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const itens: number[] = [];
  let rodadaId = 0;
  for (const produtoId of produtos) {
    const r = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
    itens.push(r.itemId);
    rodadaId = r.rodadaId;
  }
  if (enviar) await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, itens };
}
const vezes = async (n: number, produtos: number[]) => {
  const feitos = [];
  for (let i = 0; i < n; i++) feitos.push(await pedido(produtos));
  return feitos;
};
const combina = (produto: number) => combinaComNoTotem(totemDb, totem, produto);

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "combina");
  db = iso.isolado;
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  totemDb = await comoTotem(iso.url, db);
  // Só os produtos deste arquivo vendem no totem (a semente fica fora da conta).
  await sql`UPDATE produto SET vende_no_totem = false`.execute(db);
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: "Chapa do Combina", area: "cozinha" })).id;
  for (const nome of ["Lanches do Combina", "Porções do Combina", "Bebidas do Combina", "Sobremesas do Combina", "Cafés do Combina", "Saladas do Combina"])
    cat[nome.split(" ")[0]!] = (await salvarCategoria(db, gerente, { nome })).id;
  const novo = async (chave: string, nome: string, categoria: string, precoCentavos: number, extra: Record<string, unknown> = {}) =>
    (p[chave] = (await salvarProduto(db, gerente, { nome, categoriaId: cat[categoria]!, precoCentavos, tipoProducaoId: chapa, tempoPreparoMin: 5, vendeNoTotem: true, ...extra })).id);
  await novo("burger", "Burger do Combina", "Lanches", 3000);
  await novo("batata", "Batata do Combina", "Porções", 2000);
  await novo("onion", "Onion do Combina", "Porções", 2200);
  await novo("acaba", "Mandioca do Combina", "Porções", 1900);
  await novo("foraDoTotem", "Isca do Combina", "Porções", 2500, { vendeNoTotem: false });
  await novo("refri", "Refri do Combina", "Bebidas", 600);
  await novo("agua", "Água do Combina", "Bebidas", 450);
  await novo("torta", "Torta do Combina", "Sobremesas", 1500);
  await novo("cafe", "Café do Combina", "Cafés", 500);
  await novo("salada", "Salada do Combina", "Saladas", 2800);

  // O histórico (balcão, pelo caminho de verdade). A torta é a MAIS pedida junto com o burger: nunca entra.
  await vezes(5, [p.burger!, p.torta!]);
  await vezes(3, [p.burger!, p.batata!]);
  await vezes(4, [p.burger!, p.acaba!]);
  await vezes(4, [p.burger!, p.foraDoTotem!]);
  await vezes(2, [p.burger!, p.onion!]);
  await vezes(2, [p.burger!, p.refri!]);
  await vezes(1, [p.burger!, p.agua!]);
  // Não contam: o pedido cancelado, a rodada que não foi à cozinha, o item tirado e o pedido de mais de 30 dias.
  for (const x of await vezes(6, [p.burger!, p.cafe!]))
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  for (let i = 0; i < 6; i++) await pedido([p.burger!, p.salada!], { enviar: false });
  for (let i = 0; i < 6; i++) {
    const x = await pedido([p.burger!, p.salada!], { enviar: false });
    await tirarItem(db, atendente, { pedidoId: x.pedidoId, itemId: x.itens[1]! });
    await enviarRodada(db, atendente, { pedidoId: x.pedidoId, rodadaId: (await sql<{ id: number }>`SELECT rodada_id AS id FROM pedido_item WHERE id = ${x.itens[0]!}`.execute(db)).rows[0]!.id });
  }
  const antigos = await vezes(6, [p.burger!, p.salada!]);
  // Só no banco deste arquivo: os pedidos "antigos" recuam 40 dias (o pedido não muda pela aplicação; gatilhos desligados aqui).
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE pedido SET aberto_em = now() - interval '40 days' WHERE id = ANY(${antigos.map((x) => x.pedidoId)}::int[])`.execute(trx);
  });
  // O que acabou agora (RC-09): sai das sugestões.
  await marcarAcabou(db, cozinheira, { produtoId: p.acaba! });

  await zerarJanelaDoTotem(db);
  const c = await cadastrarTotem(db, gerente, { nome: "Totem do Combina" });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.93.0.1" });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
  tokenA = r.token;
}, 240_000);
afterAll(async () => {
  await totemDb?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

describe("os mais pedidos juntos (H280, H284)", () => {
  it("o burger: batata (3) e onion (2), e a bebida mais pedida junto (refri) por último; sem torta, sem o que acabou e sem o que não vende no totem", async () => {
    expect(await combina(p.burger!)).toEqual([p.batata!, p.onion!, p.refri!]);
  });

  it("a função do banco: só rodadas que foram à cozinha, sem item tirado, sem cancelado e nos últimos 30 dias; na ordem, até 10", async () => {
    const juntos = await maisPedidosJuntos(totemDb, totem.tokenResumo);
    // A ordem crua do banco (antes do que está à venda e da sobremesa): torta 5, acaba 4 e foraDoTotem 4 (empate: id menor), batata 3...
    const esperado = [p.torta!, ...[p.acaba!, p.foraDoTotem!].sort((a, b) => a - b), p.batata!, ...[p.onion!, p.refri!].sort((a, b) => a - b), p.agua!];
    expect(juntos.get(p.burger!)).toEqual(esperado);
    // O café (só em pedido cancelado) e a salada (rodada aberta, item tirado ou pedido antigo) não aparecem.
    expect(juntos.get(p.burger!)).not.toContain(p.cafe!);
    expect(juntos.get(p.burger!)).not.toContain(p.salada!);
    expect(juntos.get(p.cafe!)).toBeUndefined();
    expect(juntos.get(p.salada!)).toBeUndefined();
    // E o outro lado do par: com a batata, o burger.
    expect(juntos.get(p.batata!)).toEqual([p.burger!]);
  });
});

describe("nunca sobremesa (adendo de 26/12/2026)", () => {
  it("de nenhum produto, nem quando é a mais pedida junto; a torta também não recebe sobremesa", async () => {
    for (const id of Object.values(p)) expect(await combina(id), `produto ${id}`).not.toContain(p.torta!);
    // A regra pura também: a sobremesa sai antes de contar as 3.
    const aVenda = await aVendaNoTotem(totemDb, totem.unidadeId);
    expect(escolherCombina(p.burger!, [p.torta!, p.torta!, p.batata!], aVenda)).not.toContain(p.torta!);
  });
});

describe("só o que está à venda agora no totem (RC-09)", () => {
  it("o que acabou, o que não vende no totem e o próprio produto não entram; o que voltou entra de novo", async () => {
    const aVenda = (await aVendaNoTotem(totemDb, totem.unidadeId)).map((x) => x.id);
    expect(aVenda).not.toContain(p.acaba!);
    expect(aVenda).not.toContain(p.foraDoTotem!);
    expect(await combina(p.burger!)).not.toContain(p.burger!);
    await marcarVoltou(db, cozinheira, { produtoId: p.acaba! });
    try {
      // Voltou: com 4 pedidos junto, passa à frente da batata (3).
      expect(await combina(p.burger!)).toEqual([p.acaba!, p.batata!, p.refri!]);
    } finally {
      await marcarAcabou(db, cozinheira, { produtoId: p.acaba! });
    }
    expect(await combina(p.burger!)).toEqual([p.batata!, p.onion!, p.refri!]);
    // O produto que não está à venda (acabou) não recebe sugestões.
    expect(await combina(p.acaba!)).toEqual([]);
  });
});

describe("a opção leve e sem histórico (H281, H283, H285)", () => {
  it("sem histórico: outras categorias à venda agora, uma de cada (nem a do produto, nem sobremesa), e a bebida mais barata por último", async () => {
    const r = await combina(p.salada!);
    expect(r).toHaveLength(3);
    expect(r.at(-1)).toBe(p.agua!);
    const aVenda = await aVendaNoTotem(totemDb, totem.unidadeId);
    const categoria = (id: number) => aVenda.find((x) => x.id === id)!.categoria.id;
    const duas = r.slice(0, 2).map(categoria);
    expect(new Set(duas).size).toBe(2);
    for (const c of duas) expect([cat.Saladas, cat.Sobremesas, cat.Bebidas]).not.toContain(c);
  });

  it("a bebida mais pedida junto é a leve; sem bebida à venda, nenhuma leve (só as outras)", () => {
    const aVenda = [
      { id: 1, precoCentavos: 3000, categoria: { id: 10, nome: "Lanches", ordem: 1 } },
      { id: 2, precoCentavos: 2000, categoria: { id: 11, nome: "Porções", ordem: 2 } },
      { id: 3, precoCentavos: 900, categoria: { id: 12, nome: "Sucos naturais", ordem: 3 } },
      { id: 4, precoCentavos: 400, categoria: { id: 13, nome: "Refrigerantes", ordem: 4 } },
      { id: 5, precoCentavos: 1500, categoria: { id: 14, nome: "Doces", ordem: 5 } },
      { id: 6, precoCentavos: 2100, categoria: { id: 11, nome: "Porções", ordem: 2 } },
    ];
    // O suco foi o mais pedido junto: é a leve (não a bebida mais barata). O doce nunca.
    expect(escolherCombina(1, [5, 3, 2, 6], aVenda)).toEqual([2, 6, 3]);
    // Sem bebida pedida junto: a mais barata à venda.
    expect(escolherCombina(1, [2], aVenda)).toEqual([2, 4]);
    // Sem bebida à venda: só as outras (até 3).
    expect(escolherCombina(1, [2, 6], aVenda.filter((x) => ![3, 4].includes(x.id)))).toEqual([2, 6]);
  });
});

describe("o papel do totem não lê os pedidos (só a função estreita)", () => {
  it("sem a tabela inteira de pedidos e itens, sem nome, observação ou contato; a função devolve só pares de ids e a posição", async () => {
    const r = (
      await sql<Record<string, boolean | string>>`SELECT
        has_table_privilege('erp_totem', 'pedido', 'SELECT') AS pedido,
        has_table_privilege('erp_totem', 'pedido_item', 'SELECT') AS itens,
        has_column_privilege('erp_totem', 'pedido', 'nome', 'SELECT') AS nome,
        has_column_privilege('erp_totem', 'pedido_item', 'observacao', 'SELECT') AS observacao,
        has_table_privilege('erp_totem', 'loja_pedido_contato', 'SELECT') AS contato,
        has_table_privilege('erp_totem', 'pedido_fim', 'SELECT') AS fim,
        has_function_privilege('erp_totem', 'totem_combina_com(text)', 'EXECUTE') AS totem,
        has_function_privilege('erp_app', 'totem_combina_com(text)', 'EXECUTE') AS app,
        has_function_privilege('erp_worker', 'totem_combina_com(text)', 'EXECUTE') AS worker,
        has_function_privilege('erp_loja', 'totem_combina_com(text)', 'EXECUTE') AS loja,
        (SELECT prosecdef FROM pg_proc WHERE oid = 'totem_combina_com(text)'::regprocedure) AS definidora,
        (SELECT 'search_path=pg_catalog, public, pg_temp' = ANY(proconfig) FROM pg_proc WHERE oid = 'totem_combina_com(text)'::regprocedure) AS caminho_fixo,
        pg_get_function_result('totem_combina_com(text)'::regprocedure) AS colunas`.execute(db)
    ).rows[0]!;
    expect(r).toEqual({
      pedido: false,
      itens: false,
      nome: false,
      observacao: false,
      contato: false,
      fim: false,
      totem: true,
      app: false,
      worker: false,
      loja: false,
      definidora: true,
      caminho_fixo: true,
      colunas: "TABLE(produto_id integer, sugestao_id integer, posicao integer)",
    });
    // (Algumas colunas do pedido o totem já lia antes, para o próprio pedido do totem: o id, a unidade, o tipo. O nome, a observação e
    // o contato, nunca.)
    for (const consulta of [sql`SELECT nome FROM pedido LIMIT 1`, sql`SELECT observacao FROM pedido_item LIMIT 1`, sql`SELECT telefone FROM loja_pedido_contato LIMIT 1`])
      await expect(consulta.execute(totemDb)).rejects.toThrow(/permission denied|permissão negada/);
  });

  it("token desconhecido ou de totem revogado: nada", async () => {
    expect((await maisPedidosJuntos(totemDb, "x".repeat(64))).size).toBe(0);
    await zerarJanelaDoTotem(db);
    const c = await cadastrarTotem(db, gerente, { nome: "Totem revogado do Combina" });
    const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.93.0.2" });
    expect((await maisPedidosJuntos(totemDb, hashToken(r.token))).size).toBeGreaterThan(0);
    await revogarTotem(db, gerente, r.totem.id);
    expect((await maisPedidosJuntos(totemDb, hashToken(r.token))).size).toBe(0);
  });
});

/** A rota do "Combina com" (apps/totem/servidor/rotas-combina.ts) com o cookie deste token, no banco deste arquivo. */
async function pelaRota(token: string, produto: number): Promise<{ status: number; ids: number[] | null }> {
  const r = await rotaDoCombina.combina(new Request(`http://totem.local/api/totem/combina/${produto}`, { headers: { host: "totem.local", cookie: `__Host-erp_totem=${token}` } }), String(produto));
  return { status: r.status, ids: r.status === 200 ? ((await r.json()) as { ids: number[] }).ids : null };
}

/** Só no banco deste arquivo: um pedido enviado à cozinha gravado direto (gatilhos desligados), numa unidade qualquer. */
async function pedidoDireto(unidade: number, produtos: number[]) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'balcao', 'loja', ${atendente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    const rodadaId = (
      await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em)
        VALUES (${pedidoId}, 1, 'enviada', ${atendente.usuarioId}, ${atendente.usuarioId}, now()) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    for (const produtoId of produtos)
      await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${rodadaId}, ${produtoId}, 1, ${atendente.usuarioId})`.execute(trx);
  });
}

describe("cada unidade com os seus pedidos (revisão do PR 646, B1, e a memória vazia de 15 s, L3)", () => {
  let unidadeB = 0;
  let tokenB = "";
  const ambiente = { ...process.env };

  beforeAll(async () => {
    delete process.env.ERP_TOTEM_UNIDADE;
    rotaDoCombina.usarBancoDoCombina(() => totemDb);
    // A unidade B, aberta o dia todo e com turnos o dia todo; os produtos são os mesmos (o cadastro é da empresa).
    unidadeB = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja B do Combina' FROM unidade WHERE id = ${totem.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    // O horário da unidade nova nasce com ela (a semana padrão); aqui, aberta o dia todo, como a A.
    await sql`UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00' WHERE unidade_id = ${unidadeB}`.execute(db);
    await turnosDoDiaTodo(db, unidadeB);
    // O totem da unidade B: cadastrado pelo gerente trabalhando nela (só neste banco).
    await sql`UPDATE usuario_perfil SET unidade_id = ${unidadeB} WHERE usuario_id = ${gerente.usuarioId}`.execute(db);
    try {
      const naB = await atorDoCargo(db, "gerente_geral");
      await zerarJanelaDoTotem(db);
      const c = await cadastrarTotem(db, naB, { nome: "Totem da loja B do Combina" });
      const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.93.0.3" });
      expect(r.totem.unidadeId).toBe(unidadeB);
      tokenB = r.token;
    } finally {
      await sql`UPDATE usuario_perfil SET unidade_id = ${totem.unidadeId} WHERE usuario_id = ${gerente.usuarioId}`.execute(db);
    }
  }, 120_000);
  afterAll(() => {
    process.env = ambiente;
  });

  it("pela rota, os dois totens um logo depois do outro: cada um com a sua unidade; a vazia fica guardada só 15 s; o banco não mistura", async () => {
    const base = Date.now();
    let mais = 0;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => base + mais);
    try {
      // A unidade A (com histórico) e, logo depois, a B (ainda sem nenhum pedido): a B não recebe os pares da A.
      expect(await pelaRota(tokenA, p.burger!)).toEqual({ status: 200, ids: [p.batata!, p.onion!, p.refri!] });
      expect(await pelaRota(tokenB, p.burger!)).toEqual({ status: 200, ids: [p.batata!, p.cafe!, p.agua!] });
      // Os primeiros pedidos da B (o burger com a salada, que na A nunca contou).
      for (let i = 0; i < 3; i++) await pedidoDireto(unidadeB, [p.burger!, p.salada!]);
      // Ainda dentro dos 15 s, a leitura vazia da B vale; depois deles, os pedidos da B já contam (não 10 minutos).
      mais = rotaDoCombina.VAZIO_VALE_MS - 1_000;
      expect((await pelaRota(tokenB, p.burger!)).ids).toEqual([p.batata!, p.cafe!, p.agua!]);
      mais = rotaDoCombina.VAZIO_VALE_MS + 1_000;
      expect((await pelaRota(tokenB, p.burger!)).ids).toEqual([p.salada!, p.batata!, p.agua!]);
      // E a A continua com os dela (a memória é por unidade).
      expect((await pelaRota(tokenA, p.burger!)).ids).toEqual([p.batata!, p.onion!, p.refri!]);
    } finally {
      relogio.mockRestore();
    }
    // Direto na função do banco: a B só com os pares da B; a A sem a salada.
    const daB = await maisPedidosJuntos(totemDb, hashToken(tokenB));
    expect(Object.fromEntries(daB)).toEqual({ [p.burger!]: [p.salada!], [p.salada!]: [p.burger!] });
    expect((await maisPedidosJuntos(totemDb, totem.tokenResumo)).get(p.burger!)).not.toContain(p.salada!);
  });

  // 403, como em todas as rotas do totem (rotas.teste.ts: "de outra unidade: 403 em todas"); o revogado é 401.
  it("o servidor do totem de uma unidade (ERP_TOTEM_UNIDADE) recusa o totem da outra: 403, sem sugestões", async () => {
    process.env.ERP_TOTEM_UNIDADE = String(totem.unidadeId);
    try {
      expect(await pelaRota(tokenB, p.burger!)).toEqual({ status: 403, ids: null });
      expect((await pelaRota(tokenA, p.burger!)).status).toBe(200);
    } finally {
      delete process.env.ERP_TOTEM_UNIDADE;
    }
  });
});

describe("o que está à venda renova a cada 15 s na rota (revisão do PR 646, L1)", () => {
  it("o produto que acabou ainda aparece antes dos 15 s e some depois", async () => {
    rotaDoCombina.usarBancoDoCombina(() => totemDb);
    const base = Date.now();
    let mais = 0;
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => base + mais);
    await marcarVoltou(db, cozinheira, { produtoId: p.acaba! });
    let acabou = false;
    try {
      expect((await pelaRota(tokenA, p.burger!)).ids).toEqual([p.acaba!, p.batata!, p.refri!]);
      await marcarAcabou(db, cozinheira, { produtoId: p.acaba! });
      acabou = true;
      mais = rotaDoCombina.A_VENDA_VALE_MS - 1_000;
      expect((await pelaRota(tokenA, p.burger!)).ids).toEqual([p.acaba!, p.batata!, p.refri!]);
      mais = rotaDoCombina.A_VENDA_VALE_MS + 1_000;
      expect((await pelaRota(tokenA, p.burger!)).ids).toEqual([p.batata!, p.onion!, p.refri!]);
    } finally {
      relogio.mockRestore();
      if (!acabou) await marcarAcabou(db, cozinheira, { produtoId: p.acaba! });
    }
  });
});

