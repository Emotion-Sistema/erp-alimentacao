/**
 * A fila da TV de retirada (`painel_fila`, migração 0157; decisão 0077), contra o PostgreSQL de verdade, num banco só deste
 * arquivo (a fila é da unidade inteira: na suíte, os outros arquivos deixam pedidos com senha abertos). A TV lê pelo papel de
 * verdade (`erp_totem`). Cobre: quem entra (as senhas do dia, da unidade da TV, de balcão e retirada) e quem sai (encerrado,
 * entregue pela casa, pronto há mais de 5 minutos, a entrega da loja online); a situação pela cozinha (o último toque que
 * vale: desfeito não conta; item tirado do pedido não segura o pedido; com um item ainda na fila, "preparando"); a hora do
 * pronto; a ordem; o modo e a origem (balcão, totem, app); e que a resposta não leva nome, itens, valores nem número de pedido.
 * A mesa (0162, PR 6; decisão 0077, H10 a H14): o pedido de mesa (sem senha) só no Pronto, como o número da mesa (o gravado pela
 * casa ou o do mapa), pela mesma regra da cozinha, sem o código interno. Os leves da 0171 (decisão 0077, H15 e H16): a rodada nova
 * com a anterior pronta e não entregue tira a mesa da TV até ficar pronta; a rodada só de bebida conta como pronta no envio; a
 * comanda sem rodada enviada nas últimas 12 horas fica fora. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS, permissoesDoTotem } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  areasDasRodadas,
  cadastrarEstacao,
  cadastrarTotem,
  cadastrarTv,
  entregasDosPedidos,
  enviarRodada,
  filaDaTv,
  lancarItem,
  parearTv,
  revogarEstacao,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type FilaDaTv,
} from "../src/index";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste } from "./apoio";

let raiz: Banco;
let db: Banco;
let tvDb: Banco;
let fechar: () => Promise<void>;
let gerente: Ator;
let atendente: Ator;
let cozinheira: number;
let estacao: number;
let estacaoDoElevador: number;
let chapa: number;
let cafe: number;
/** A bebida sem tipo de produção (não vai à cozinha): a rodada só dela não tem item da produção (H16). */
let bebida: number;
let token: string;
let totemId: number;
const s = randomUUID().slice(0, 6);

type Pedido = { pedidoId: number; rodadaId: number; itens: number[]; senha: string };

beforeAll(async () => {
  raiz = bancoDeTeste();
  const b = await abrirBancoSoDoTeste(raiz, "painelfila");
  db = b.isolado;
  fechar = b.fechar;
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_totem TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  await sql.raw(permissoesDoTotem()).execute(db);
  const u = new URL(b.url);
  u.searchParams.set("options", "-c role=erp_totem -c plan_cache_mode=force_generic_plan");
  tvDb = criarBanco(u.href, 3);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = (await atorDoCargo(db, "cozinheira")).usuarioId;
  estacao = (await cadastrarEstacao(db, gerente, { nome: `Chapa da TV ${s}` })).id;
  estacaoDoElevador = (await cadastrarEstacao(db, gerente, { nome: `Elevador da TV ${s}` })).id;
  const cat = (await salvarCategoria(db, gerente, { nome: `TV ${s}` })).id;
  const tipoChapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa TV ${s}`, area: "cozinha" })).id;
  const tipoCafe = (await salvarTipoDeProducao(db, gerente, { nome: `Café TV ${s}`, area: "cafeteria" })).id;
  chapa = (await salvarProduto(db, gerente, { nome: `X-Burger TV ${s}`, categoriaId: cat, precoCentavos: 2590, tipoProducaoId: tipoChapa, tempoPreparoMin: 10 })).id;
  cafe = (await salvarProduto(db, gerente, { nome: `Café TV ${s}`, categoriaId: cat, precoCentavos: 790, tipoProducaoId: tipoCafe, tempoPreparoMin: 2 })).id;
  bebida = (await salvarProduto(db, gerente, { nome: `Refrigerante TV ${s}`, categoriaId: cat, precoCentavos: 690 })).id;
  totemId = (await cadastrarTotem(db, gerente, { nome: `Totem da fila ${s}` })).totemId;
  const g = await cadastrarTv(db, gerente, { nome: `TV da fila ${s}` });
  token = (await parearTv(tvDb, { codigo: g.codigo }, { ip: "10.66.0.1" })).token;
}, 120_000);

afterAll(async () => {
  await tvDb?.destroy();
  await fechar?.();
  await raiz?.destroy();
});

/** Um pedido enviado à cozinha, com a senha do dia (pela regra do banco, uma por pedido; o dono do banco a pede aqui). */
async function pedido(produtos: number[], tipo: "balcao" | "retirada" = "balcao", nome = "Ana Cliente Fictícia", opcoes: { nomeNaTv?: boolean } = {}): Promise<Pedido> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo, nome, ...(opcoes.nomeNaTv ? { nomeNaTv: true } : {}) });
  let rodadaId = 0;
  for (const produtoId of produtos) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const numero = (await sql<{ n: number }>`SELECT pedido_senha_dar(${pedidoId}, now()) AS n`.execute(db)).rows[0]!.n;
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.pedido_item_id`.execute(db)
  ).rows.map((x) => x.id);
  return { pedidoId, rodadaId, itens, senha: textoDaSenha(numero) };
}

/** Mais uma rodada do mesmo pedido, enviada à cozinha (a senha continua a da primeira). */
async function outraRodada(p: Pedido, produtos: number[]): Promise<{ rodadaId: number; itens: number[] }> {
  let rodadaId = 0;
  for (const produtoId of produtos) rodadaId = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId, quantidade: 1 })).rodadaId;
  expect(rodadaId).not.toBe(p.rodadaId);
  await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId });
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.pedido_item_id`.execute(db)
  ).rows.map((x) => x.id);
  return { rodadaId, itens };
}

/** Como dono do banco e sem os gatilhos (só no teste): grava o que a comanda e as retiradas gravariam. */
async function semGatilhos(fn: (trx: Banco) => Promise<unknown>) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await fn(trx);
  });
}
/** A rodada é retirada em partes (cozinha e cafeteria separadas). */
const emPartes = (rodadaId: number) =>
  semGatilhos((trx) => sql`INSERT INTO pedido_rodada_receber (rodada_id, modo, por) VALUES (${rodadaId}, 'partes', ${atendente.usuarioId})`.execute(trx));
/** O atendente entregou a parte (tudo, cozinha ou cafeteria) da rodada ao cliente. */
const retiradaEntregue = (p: Pedido, rodadaId: number, parte: "tudo" | "cozinha" | "cafeteria") =>
  semGatilhos(async (trx) => {
    const id = (
      await sql<{ id: number }>`INSERT INTO retirada (rodada_id, pedido_id, unidade_id, parte, locais, para_usuario)
        VALUES (${rodadaId}, ${p.pedidoId}, ${gerente.unidadeId}, ${parte}, ARRAY[${parte === "cafeteria" ? "cafeteria" : "cozinha"}]::text[], ${atendente.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await sql`INSERT INTO retirada_evento (retirada_id, tipo, por) VALUES (${id}, 'entregue', ${atendente.usuarioId})`.execute(trx);
  });
/** O item foi tirado do pedido por inteiro. */
const tirarDoPedido = (item: number) =>
  semGatilhos(async (trx) => {
    const pi = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM producao_ticket_item WHERE id = ${item}`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por) VALUES (${pi}, 1, false, 'Cliente desistiu', ${`tv-${randomUUID()}`}, ${gerente.usuarioId})`.execute(trx);
  });
/** Liga ou desliga o Elevador da unidade: a estação do Elevador passa para a tela "elevador" ou volta para "tudo". */
const elevador = (ligado: boolean) => sql`INSERT INTO estacao_tela (estacao_id, tela, por) VALUES (${estacaoDoElevador}, ${ligado ? "elevador" : "tudo"}, ${gerente.usuarioId})`.execute(db);

/** Um toque da cozinha `haS` segundos atrás (e, se pedido, o desfazer dele logo depois). */
async function tocar(item: number, situacao: "fila" | "preparo" | "pronto" | "enviado", haS = 0, desfeito = false) {
  const em = sql`now() - make_interval(secs => ${haS})`;
  const id = (
    await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
      VALUES (${item}, ${situacao}, ${situacao === "preparo" ? 300 : null}, ${cozinheira}, ${estacao}, ${em}) RETURNING id::text`.execute(db)
  ).rows[0]!.id;
  if (desfeito)
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id, em) VALUES (${item}, 'desfeito', ${id}::bigint, ${cozinheira}, ${estacao}, ${em})`.execute(db);
}

/** Como dono do banco e sem os gatilhos (só no teste): liga uma linha da loja online ao pedido, para a origem. */
async function comoLojaOnline(pedidoId: number, ponto: "totem" | "online", receber: "retirada" | "entrega" = "retirada") {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const bairro =
      receber === "entrega"
        ? (await sql<{ id: number }>`INSERT INTO loja_online_bairro (unidade_id, criado_por) VALUES (${gerente.unidadeId}, ${gerente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id
        : null;
    await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
      VALUES (${pedidoId}, ${`tv-${randomUUID()}`}, ${receber}, ${bairro}, 2590, 0, 0, 2590, ${ponto}, ${ponto === "totem" ? totemId : null})`.execute(trx);
  });
}

const naFila = (f: FilaDaTv, senha: string) => (f.preparando.some((c) => c.senha === senha) ? "preparando" : f.prontos.some((c) => c.senha === senha) ? "pronto" : null);
const cartao = (f: FilaDaTv, senha: string) => [...f.preparando, ...f.prontos].find((c) => c.senha === senha);

/** A hora como a resposta da fila manda: ISO do JavaScript, com milissegundos (`toISOString`). */
const HORA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** O que nunca pode sair na resposta da fila: o nome anotado, os produtos, os valores (R$ 25,90 e R$ 7,90), e as palavras internas. */
const PROIBIDOS_NA_FILA = ["Zuleica", "Fictícia", "X-Burger", "Café", "2590", "790", "pedido", "mesa", "nome"];

/** Uma mesa pronta como a resposta manda: SÓ o número (1 a 999) e a hora ISO. */
const formaDaMesa = (m: unknown) =>
  !!m && typeof m === "object" && Object.keys(m).sort().join() === "mesa,prontoEm" && Number.isInteger((m as { mesa: number }).mesa) &&
  (m as { mesa: number }).mesa >= 1 && (m as { mesa: number }).mesa <= 999 && HORA_ISO.test(String((m as { prontoEm: string }).prontoEm));

/**
 * O dado interno que sobrou na resposta da fila (vazio: nada). As horas (`lidoEm`, `prontoEm`) e as senhas são números que mudam a
 * cada execução e podem ter, POR ACASO, os mesmos dígitos de um valor: a hora "…17.790Z" contém "790" (falha solta no CI do PR 643;
 * cerca de 1 em 1.000 por hora na resposta). Por isso elas são conferidas pela FORMA (a hora ISO estrita; a senha, uma das senhas
 * dadas pela casa) e saem da busca; os textos proibidos são procurados em TODO o resto, inclusive em qualquer campo a mais.
 */
function dadoInternoNaFila(f: FilaDaTv, senhasDaCasa: ReadonlySet<string>, proibidos: readonly string[] = PROIBIDOS_NA_FILA): string[] {
  const problemas: string[] = [];
  if (typeof f.lidoEm !== "string" || !HORA_ISO.test(f.lidoEm)) problemas.push(`lidoEm fora da forma: ${String(f.lidoEm)}`);
  const semOsNumeros = (c: FilaDaTv["preparando"][number]) => {
    if (c.prontoEm !== null && (typeof c.prontoEm !== "string" || !HORA_ISO.test(c.prontoEm))) problemas.push(`prontoEm fora da forma: ${String(c.prontoEm)}`);
    if (!senhasDaCasa.has(c.senha)) problemas.push(`senha que não é da casa: ${String(c.senha)}`);
    return { ...c, senha: "#", prontoEm: c.prontoEm === null ? null : "#" };
  };
  // As mesas (0162): conferidas pela FORMA (só o número e a hora; o código da mesa, "m5", nunca) e fora da busca do texto.
  for (const m of f.mesas ?? []) if (!formaDaMesa(m)) problemas.push(`mesa fora da forma: ${JSON.stringify(m)}`);
  const { mesas: _mesas, ...semMesas } = f;
  void _mesas;
  const resto = JSON.stringify({ ...semMesas, lidoEm: "#", preparando: f.preparando.map(semOsNumeros), prontos: f.prontos.map(semOsNumeros) });
  for (const p of proibidos) if (resto.includes(p)) problemas.push(`"${p}" na resposta`);
  return problemas;
}

describe("a busca do dado interno na fila não confunde a hora nem a senha com um valor (falha solta do PR 643)", () => {
  const casa = new Set(["001", "790", "2590"]);
  const fixa: FilaDaTv = {
    preparando: [{ senha: "790", prontoEm: null, modo: "aqui", origem: "balcao" }],
    prontos: [{ senha: "2590", prontoEm: "2026-12-27T05:41:02.790Z", modo: "levar", origem: "totem" }],
    mesas: [{ mesa: 12, prontoEm: "2026-12-27T05:41:30.790Z" }],
    lidoEm: "2026-12-27T05:42:17.790Z",
  };

  it("a hora e a senha com os dígitos de um valor: a busca antiga (texto solto) acusava; a de agora, não", () => {
    // A busca antiga, no JSON inteiro: "790" está na hora e na senha, sem valor nenhum na resposta.
    expect(JSON.stringify(fixa)).toContain("790");
    expect(dadoInternoNaFila(fixa, casa)).toEqual([]);
  });

  it("sabotagem: o valor, o nome ou o produto em qualquer campo; hora fora da forma; senha que não é da casa: acusado", () => {
    const um = fixa.prontos[0]!;
    const casos: [string, FilaDaTv, RegExp][] = [
      ["valor num campo a mais", { ...fixa, prontos: [{ ...um, totalCentavos: 790 } as typeof um] }, /"790"/],
      ["valor no fim da hora", { ...fixa, lidoEm: `${fixa.lidoEm} 2590` }, /lidoEm fora da forma/],
      ["valor no lugar da hora", { ...fixa, prontos: [{ ...um, prontoEm: "790" }] }, /prontoEm fora da forma/],
      ["valor no lugar da senha", { ...fixa, prontos: [{ ...um, senha: "2591" }] }, /senha que não é da casa/],
      ["produto na origem", { ...fixa, prontos: [{ ...um, origem: "Café" as typeof um.origem }] }, /"Café"/],
      ["nome num campo a mais da resposta", { ...fixa, nome: "Zuleica" } as FilaDaTv, /"Zuleica"|"nome"/],
      // A mesa (0162): o código interno, o nome ou o valor no cartão da mesa; número fora da faixa; hora fora da forma.
      ["código da mesa no lugar do número", { ...fixa, mesas: [{ mesa: "m12" as unknown as number, prontoEm: fixa.mesas[0]!.prontoEm }] }, /mesa fora da forma/],
      ["nome num campo a mais da mesa", { ...fixa, mesas: [{ ...fixa.mesas[0]!, nome: "Zuleica" } as FilaDaTv["mesas"][number]] }, /mesa fora da forma/],
      ["mesa 0", { ...fixa, mesas: [{ ...fixa.mesas[0]!, mesa: 0 }] }, /mesa fora da forma/],
      ["valor no lugar da hora da mesa", { ...fixa, mesas: [{ ...fixa.mesas[0]!, prontoEm: "790" }] }, /mesa fora da forma/],
      ["mesa num cartão de senha", { ...fixa, prontos: [{ ...um, mesa: 12 } as typeof um] }, /"mesa"/],
    ];
    for (const [caso, f, esperado] of casos) expect(dadoInternoNaFila(f, casa).join(" | "), caso).toMatch(esperado);
  });
});

describe("a fila da TV (painel_fila)", () => {
  it("quem entra e quem sai, pela cozinha e pelo balcão", { timeout: 60_000 }, async () => {
    const novo = await pedido([chapa]);
    const naChapa = await pedido([chapa]);
    await tocar(naChapa.itens[0]!, "preparo", 60);
    const pronto = await pedido([chapa], "retirada");
    await tocar(pronto.itens[0]!, "preparo", 200);
    await tocar(pronto.itens[0]!, "pronto", 30);
    const subiu = await pedido([chapa]);
    await tocar(subiu.itens[0]!, "enviado", 10);
    const velho = await pedido([chapa]);
    await tocar(velho.itens[0]!, "pronto", 5 * 60 + 5);
    const desfeito = await pedido([chapa]);
    await tocar(desfeito.itens[0]!, "pronto", 20, true);
    const metade = await pedido([chapa, cafe]);
    await tocar(metade.itens[0]!, "pronto", 20);
    const entregue = await pedido([chapa]);
    await tocar(entregue.itens[0]!, "pronto", 20);
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${entregue.rodadaId}, ${atendente.usuarioId})`.execute(db);
    const encerrado = await pedido([chapa]);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${encerrado.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    // O café foi tirado do pedido (cancelado inteiro): o pedido fica pronto com a chapa pronta.
    const semCafe = await pedido([chapa, cafe]);
    await tocar(semCafe.itens[0]!, "pronto", 15);
    const item = (await sql<{ pedido_item_id: number }>`SELECT pedido_item_id FROM producao_ticket_item WHERE id = ${semCafe.itens[1]!}`.execute(db)).rows[0]!.pedido_item_id;
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por) VALUES (${item}, 1, false, 'Cliente desistiu', ${`tv-${randomUUID()}`}, ${gerente.usuarioId})`.execute(trx);
    });

    const f = await filaDaTv(tvDb, token);
    expect(naFila(f, novo.senha)).toBe("preparando");
    expect(naFila(f, naChapa.senha)).toBe("preparando");
    expect(naFila(f, pronto.senha)).toBe("pronto");
    expect(naFila(f, subiu.senha)).toBe("pronto");
    expect(naFila(f, velho.senha)).toBeNull();
    expect(naFila(f, desfeito.senha)).toBe("preparando");
    expect(naFila(f, metade.senha)).toBe("preparando");
    expect(naFila(f, entregue.senha)).toBeNull();
    expect(naFila(f, encerrado.senha)).toBeNull();
    expect(naFila(f, semCafe.senha)).toBe("pronto");

    // A hora do pronto: a do último toque que vale (o pronto há 30 s), no relógio do servidor.
    const c = cartao(f, pronto.senha)!;
    const ha = (new Date(f.lidoEm).getTime() - new Date(c.prontoEm!).getTime()) / 1000;
    expect(ha).toBeGreaterThanOrEqual(29);
    expect(ha).toBeLessThan(40);
    expect(cartao(f, novo.senha)!.prontoEm).toBeNull();
    // O modo: balcão é "comer aqui"; retirada, "levar". A origem: o balcão.
    expect(cartao(f, novo.senha)).toEqual({ senha: novo.senha, prontoEm: null, modo: "aqui", origem: "balcao" });
    expect(cartao(f, pronto.senha)).toMatchObject({ modo: "levar", origem: "balcao" });

    // A ordem: preparando pela senha mais antiga primeiro; prontos pelo mais recente primeiro.
    const minhasP = f.preparando.map((x) => x.senha).filter((x) => [novo, naChapa, desfeito, metade].some((p) => p.senha === x));
    expect(minhasP).toEqual([novo.senha, naChapa.senha, desfeito.senha, metade.senha]);
    const minhasR = f.prontos.map((x) => x.senha).filter((x) => [pronto, subiu, semCafe].some((p) => p.senha === x));
    expect(minhasR).toEqual([subiu.senha, semCafe.senha, pronto.senha]);

    // Pronto de novo depois de desfeito: sai do "preparando".
    await tocar(desfeito.itens[0]!, "pronto", 0);
    expect(naFila(await filaDaTv(tvDb, token), desfeito.senha)).toBe("pronto");
  });

  it("a origem: o totem e o app (retirada); a entrega da loja online não entra", async () => {
    const doTotem = await pedido([chapa]);
    await comoLojaOnline(doTotem.pedidoId, "totem");
    const doTotemLevar = await pedido([chapa], "retirada");
    await comoLojaOnline(doTotemLevar.pedidoId, "totem");
    const doApp = await pedido([chapa], "retirada");
    await comoLojaOnline(doApp.pedidoId, "online");
    const entrega = await pedido([chapa], "retirada");
    await comoLojaOnline(entrega.pedidoId, "online", "entrega");
    const f = await filaDaTv(tvDb, token);
    expect(cartao(f, doTotem.senha)).toMatchObject({ modo: "aqui", origem: "totem" });
    expect(cartao(f, doTotemLevar.senha)).toMatchObject({ modo: "levar", origem: "totem" });
    expect(cartao(f, doApp.senha)).toMatchObject({ modo: "levar", origem: "app" });
    expect(cartao(f, entrega.senha)).toBeUndefined();
  });

  it("só a unidade da TV e só hoje (o dia da unidade)", async () => {
    const hoje = await pedido([chapa]);
    // Uma senha de ontem (como dono, sem os gatilhos): não entra.
    const ontem = await pedido([chapa]);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_senha_dia (unidade_id, dia, ultima) SELECT unidade_id, dia - 1, 1 FROM pedido_senha WHERE pedido_id = ${ontem.pedidoId} ON CONFLICT DO NOTHING`.execute(trx);
      await sql`UPDATE pedido_senha SET dia = dia - 1, numero = 1 WHERE pedido_id = ${ontem.pedidoId}`.execute(trx);
    });
    const f = await filaDaTv(tvDb, token);
    expect(naFila(f, hoje.senha)).toBe("preparando");
    // O número de hoje que ela tinha não é de mais ninguém hoje: some da fila.
    expect(naFila(f, ontem.senha)).toBeNull();

    // A TV de outra unidade (cadastrada lá) não vê nada desta.
    const empresa = (await sql<{ empresa_id: number }>`SELECT empresa_id FROM unidade WHERE id = ${gerente.unidadeId}`.execute(db)).rows[0]!.empresa_id;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${`Filial da fila ${s}`}) RETURNING id`.execute(db)).rows[0]!.id;
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO painel_tv (unidade_id, nome, criado_em, criado_por, pareado_em, pareado_por, token_resumo, codigo_id)
        SELECT ${outra}, 'TV da filial', now() - interval '1 minute', ${gerente.usuarioId}, now(), ${gerente.usuarioId}, ${"a".repeat(64)}, min(id) FROM painel_tv_codigo`.execute(trx);
    });
    expect((await sql`SELECT * FROM painel_fila(${"a".repeat(64)})`.execute(tvDb)).rows).toEqual([]);
  });

  it("a resposta: só senha, hora do pronto, modo e origem (e as mesas à parte); nada de nome (nem com o nome na TV marcado), itens, valores ou número de pedido", async () => {
    // O PR 3 (0156): o cliente escolheu o nome na TV. A porta da TV continua sem devolver nome (entra num PR próprio).
    const p = await pedido([chapa, cafe], "balcao", "Zuleica Fictícia Teste", { nomeNaTv: true });
    expect((await sql<{ nome_na_tv: boolean; nome: string }>`SELECT nome_na_tv, nome FROM pedido WHERE id = ${p.pedidoId}`.execute(db)).rows[0]).toEqual({ nome_na_tv: true, nome: "Zuleica Fictícia Teste" });
    await tocar(p.itens[0]!, "pronto", 5);
    await tocar(p.itens[1]!, "pronto", 3);
    const f = await filaDaTv(tvDb, token);
    expect(Object.keys(f).sort()).toEqual(["lidoEm", "mesas", "preparando", "prontos"]);
    for (const c of [...f.preparando, ...f.prontos]) {
      expect(Object.keys(c).sort()).toEqual(["modo", "origem", "prontoEm", "senha"]);
      expect(c.senha).toMatch(/^\d{3,5}$/);
      expect(["aqui", "levar"]).toContain(c.modo);
      expect(["totem", "app", "balcao"]).toContain(c.origem);
    }
    // Nada de nome, produto, valor ou palavra interna; as horas e as senhas, conferidas pela forma (as senhas, contra as dadas pela casa).
    const senhasDaCasa = new Set((await sql<{ numero: number }>`SELECT numero FROM pedido_senha`.execute(db)).rows.map((x) => textoDaSenha(x.numero)));
    expect(dadoInternoNaFila(f, senhasDaCasa)).toEqual([]);
    // Direto na função (o que o papel do totem recebe): as sete colunas (0162); nas linhas das senhas, a mesa vem nula.
    const linhas = (await sql<Record<string, unknown>>`SELECT * FROM painel_fila(${(await import("../src/sessao")).hashToken(token)})`.execute(tvDb)).rows;
    expect(linhas.length).toBeGreaterThan(0);
    for (const l of linhas) {
      expect(Object.keys(l).sort()).toEqual(["mesa", "mesa_numero", "modo", "origem", "pronto_em", "senha", "situacao"]);
      if (l.senha !== null) expect([l.mesa, l.mesa_numero]).toEqual([null, null]);
    }
  });

  it("com o Elevador, a cozinha só fica pronta quando sobe (\"enviado\"); sem ele, o \"pronto\" da chapa já vale", async () => {
    const naChapa = await pedido([chapa]);
    await tocar(naChapa.itens[0]!, "pronto", 40);
    const subiu = await pedido([chapa]);
    await tocar(subiu.itens[0]!, "pronto", 50);
    await tocar(subiu.itens[0]!, "enviado", 20);
    const cafeteria = await pedido([cafe]);
    await tocar(cafeteria.itens[0]!, "pronto", 10);
    let f = await filaDaTv(tvDb, token);
    expect([naFila(f, naChapa.senha), naFila(f, subiu.senha), naFila(f, cafeteria.senha)]).toEqual(["pronto", "pronto", "pronto"]);
    await elevador(true);
    try {
      f = await filaDaTv(tvDb, token);
      expect(naFila(f, naChapa.senha)).toBe("preparando");
      expect(naFila(f, subiu.senha)).toBe("pronto");
      // A cafeteria não passa pelo Elevador.
      expect(naFila(f, cafeteria.senha)).toBe("pronto");
      // A hora do pronto, com o Elevador, é a da subida (há 20 s), não a da chapa (há 50 s).
      const ha = (new Date(f.lidoEm).getTime() - new Date(cartao(f, subiu.senha)!.prontoEm!).getTime()) / 1000;
      expect(ha).toBeGreaterThanOrEqual(19);
      expect(ha).toBeLessThan(30);
      await tocar(naChapa.itens[0]!, "enviado", 0);
      expect(naFila(await filaDaTv(tvDb, token), naChapa.senha)).toBe("pronto");
    } finally {
      await elevador(false);
    }
  });

  it("a rodada já entregue não segura a situação: rodada 1 entregue sem toque e rodada 2 pronta dão \"pronto\"", async () => {
    const p = await pedido([chapa]);
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${p.rodadaId}, ${atendente.usuarioId})`.execute(db);
    const r2 = await outraRodada(p, [chapa]);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBe("preparando");
    await tocar(r2.itens[0]!, "pronto", 5);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBe("pronto");
    // Entregue também a segunda: sai da TV.
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${r2.rodadaId}, ${atendente.usuarioId})`.execute(db);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBeNull();
  });

  /**
   * Paridade com o TypeScript: a fila repete no banco duas regras que moram no domínio, as entregas das rodadas
   * (`entregasDosPedidos`) e o que está pronto em cada área (`areasDasRodadas`, com e sem Elevador). Pedido a pedido: está
   * na fila se alguma rodada ainda não foi entregue; está "pronto" se todas as áreas dessas rodadas estão prontas. Se uma das
   * duas regras mudar sem a outra, este teste falha.
   */
  it("paridade com entregasDosPedidos e areasDasRodadas, pedido a pedido, com e sem Elevador", { timeout: 60_000 }, async () => {
    const todos: Pedido[] = [];
    const novo = async (produtos: number[]) => {
      const p = await pedido(produtos);
      todos.push(p);
      return p;
    };
    // Situação.
    const naChapa = await novo([chapa]);
    await tocar(naChapa.itens[0]!, "pronto", 30);
    await tocar((await novo([chapa])).itens[0]!, "enviado", 30);
    await tocar((await novo([cafe])).itens[0]!, "pronto", 30);
    const doisProntos = await novo([chapa, cafe]);
    await tocar(doisProntos.itens[0]!, "pronto", 30);
    await tocar(doisProntos.itens[1]!, "pronto", 30);
    const umNaFila = await novo([chapa, cafe]);
    await tocar(umNaFila.itens[0]!, "enviado", 30);
    await tocar(umNaFila.itens[1]!, "fila", 30);
    await novo([chapa]);
    const desfeito = await novo([chapa]);
    await tocar(desfeito.itens[0]!, "enviado", 30, true);
    // Retirada "tudo" entregue (junto).
    const tudo = await novo([chapa, cafe]);
    await tocar(tudo.itens[0]!, "enviado", 30);
    await tocar(tudo.itens[1]!, "pronto", 30);
    await retiradaEntregue(tudo, tudo.rodadaId, "tudo");
    // Em partes: as duas áreas entregues; só a cozinha entregue; a cafeteria tirada do pedido e a cozinha entregue.
    const partes = await novo([chapa, cafe]);
    await emPartes(partes.rodadaId);
    await retiradaEntregue(partes, partes.rodadaId, "cozinha");
    await retiradaEntregue(partes, partes.rodadaId, "cafeteria");
    const metade = await novo([chapa, cafe]);
    await emPartes(metade.rodadaId);
    await tocar(metade.itens[0]!, "enviado", 30);
    await retiradaEntregue(metade, metade.rodadaId, "cozinha");
    const metadePronta = await novo([chapa, cafe]);
    await emPartes(metadePronta.rodadaId);
    await tocar(metadePronta.itens[0]!, "pronto", 30);
    await tocar(metadePronta.itens[1]!, "pronto", 30);
    await retiradaEntregue(metadePronta, metadePronta.rodadaId, "cafeteria");
    const semCafe = await novo([chapa, cafe]);
    await emPartes(semCafe.rodadaId);
    await tirarDoPedido(semCafe.itens[1]!);
    await retiradaEntregue(semCafe, semCafe.rodadaId, "cozinha");
    // "Tudo" marcado numa rodada em partes também vale; e a área tirada inteira não conta.
    const tudoEmPartes = await novo([chapa]);
    await emPartes(tudoEmPartes.rodadaId);
    await retiradaEntregue(tudoEmPartes, tudoEmPartes.rodadaId, "tudo");
    const soCafeTirado = await novo([chapa, cafe]);
    await tocar(soCafeTirado.itens[0]!, "pronto", 30);
    await tirarDoPedido(soCafeTirado.itens[1]!);
    // Duas rodadas: a primeira entregue pela comanda, a segunda pronta.
    const duas = await novo([chapa]);
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${duas.rodadaId}, ${atendente.usuarioId})`.execute(db);
    await tocar((await outraRodada(duas, [chapa])).itens[0]!, "pronto", 30);

    const conferir = async (rotulo: string) => {
      const f = await filaDaTv(tvDb, token);
      const ids = todos.map((p) => p.pedidoId);
      const entregas = await entregasDosPedidos(db, ids);
      const areas = await areasDasRodadas(db, { pedidoIds: ids, comRetirada: true });
      const esperados: (string | null)[] = [];
      for (const p of todos) {
        const abertas = [...(entregas.get(p.pedidoId) ?? new Map()).entries()].filter(([, e]) => !e.entregue).map(([id]) => id);
        const esperado = abertas.length === 0 ? null : areas.filter((a) => abertas.includes(a.rodada_id)).every((a) => a.pronta) ? "pronto" : "preparando";
        esperados.push(esperado);
        expect(naFila(f, p.senha), `${rotulo}: pedido ${p.pedidoId}`).toBe(esperado);
      }
      return esperados;
    };
    // Sem depender do que outro teste deixou: a estação do Elevador passa por "elevador" e volta para "tudo" (vale a última).
    await elevador(true);
    await elevador(false);
    const sem = await conferir("sem Elevador");
    // O teste exercita os três resultados.
    expect(new Set(sem)).toEqual(new Set([null, "pronto", "preparando"]));
    let com: (string | null)[];
    await elevador(true);
    try {
      com = await conferir("com Elevador");
      expect(com).not.toEqual(sem);
    } finally {
      await elevador(false);
    }

    // Uma estação na tela Elevador e depois revogada: deixa de contar (a regra de areasDasRodadas olha só as que valem). O
    // "pronto" da chapa volta a valer, e a paridade continua batendo.
    const outra = (await cadastrarEstacao(db, gerente, { nome: `Elevador revogado da TV ${randomUUID().slice(0, 6)}` })).id;
    await sql`INSERT INTO estacao_tela (estacao_id, tela, por) VALUES (${outra}, 'elevador', ${gerente.usuarioId})`.execute(db);
    expect(await conferir("Elevador valendo")).toEqual(com);
    expect(naFila(await filaDaTv(tvDb, token), naChapa.senha)).toBe("preparando");
    await revogarEstacao(db, gerente, outra);
    expect(naFila(await filaDaTv(tvDb, token), naChapa.senha)).toBe("pronto");
    expect(await conferir("Elevador revogado")).toEqual(sem);
  });
});

/** Um pedido de MESA (a comanda, sem senha) com estes produtos, enviado à cozinha. */
async function pedidoDeMesa(codigo: string, produtos: number[]): Promise<{ pedidoId: number; rodadaId: number; itens: number[] }> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: codigo });
  let rodadaId = 0;
  for (const produtoId of produtos) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.pedido_item_id`.execute(db)
  ).rows.map((x) => x.id);
  return { pedidoId, rodadaId, itens };
}
const mesaNaFila = (f: FilaDaTv, numero: number) => f.mesas.find((m) => m.mesa === numero);
/** A mesa não vira cartão de senha (nem no Preparando, nem no Pronto). */
const semCartaoDeSenha = (f: FilaDaTv, senhasAntes: number) => expect(f.preparando.length + f.prontos.length).toBe(senhasAntes);
const encerrar = (pedidoId: number) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);

describe("a mesa no Pronto (0162; plano da senha, PR 6; decisão 0077, H10 a H14)", () => {
  it("o pedido de mesa só aparece pronto, como \"Mesa 5\" (o número do mapa), com a hora do pronto; entregue, sai", async () => {
    const antes = await filaDaTv(tvDb, token);
    const senhasAntes = antes.preparando.length + antes.prontos.length;
    const m = await pedidoDeMesa("m5", [chapa, cafe]);
    // Enviado, na fila e em preparo: a mesa NÃO aparece (D5: só no Pronto) e não vira cartão de senha. Direto na função também
    // (o que o papel do totem recebe): nenhuma linha de mesa fora do Pronto (o domínio filtra de novo, por garantia).
    let f = await filaDaTv(tvDb, token);
    expect(mesaNaFila(f, 5)).toBeUndefined();
    semCartaoDeSenha(f, senhasAntes);
    const { hashToken } = await import("../src/sessao");
    const foraDoPronto = await sql<{ n: number }>`SELECT count(*)::int AS n FROM painel_fila(${hashToken(token)}) WHERE mesa IS NOT NULL AND situacao <> 'pronto'`.execute(tvDb);
    expect(foraDoPronto.rows[0]!.n).toBe(0);
    await tocar(m.itens[0]!, "pronto", 40);
    f = await filaDaTv(tvDb, token);
    expect(mesaNaFila(f, 5)).toBeUndefined();
    // Tudo pronto (a chapa há 40 s, o café há 12 s): a mesa entra no Pronto com a hora do último toque.
    await tocar(m.itens[1]!, "pronto", 12);
    f = await filaDaTv(tvDb, token);
    const c = mesaNaFila(f, 5)!;
    expect(Object.keys(c).sort()).toEqual(["mesa", "prontoEm"]);
    const ha = (new Date(f.lidoEm).getTime() - new Date(c.prontoEm).getTime()) / 1000;
    expect(ha).toBeGreaterThanOrEqual(11);
    expect(ha).toBeLessThan(25);
    semCartaoDeSenha(f, senhasAntes);
    // A casa entregou a rodada: sai da TV.
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${m.rodadaId}, ${atendente.usuarioId})`.execute(db);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 5)).toBeUndefined();
    await encerrar(m.pedidoId);
  });

  it("o número que a casa gravou vale (não o do mapa); a mesa de mais de 5 minutos e a do pedido encerrado não aparecem", async () => {
    await sql`INSERT INTO mesa_numero (unidade_id, codigo, numero, atualizado_por) VALUES (${gerente.unidadeId}, 'm6', 42, ${gerente.usuarioId})`.execute(db);
    const gravada = await pedidoDeMesa("m6", [chapa]);
    await tocar(gravada.itens[0]!, "pronto", 10);
    const velha = await pedidoDeMesa("m7", [chapa]);
    await tocar(velha.itens[0]!, "pronto", 5 * 60 + 5);
    const encerrada = await pedidoDeMesa("m8", [chapa]);
    await tocar(encerrada.itens[0]!, "pronto", 10);
    await encerrar(encerrada.pedidoId);
    const f = await filaDaTv(tvDb, token);
    expect(mesaNaFila(f, 42)).toBeDefined();
    expect(mesaNaFila(f, 6)).toBeUndefined();
    expect(mesaNaFila(f, 7)).toBeUndefined();
    expect(mesaNaFila(f, 8)).toBeUndefined();
    for (const p of [gravada, velha]) await encerrar(p.pedidoId);
  });

  it("a mesma regra da cozinha: com o Elevador, o \"pronto\" da chapa ainda não; a rodada entregue não segura; a 2ª rodada pronta volta", async () => {
    const m = await pedidoDeMesa("m10", [chapa]);
    await tocar(m.itens[0]!, "pronto", 20);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 10)).toBeDefined();
    await elevador(true);
    try {
      expect(mesaNaFila(await filaDaTv(tvDb, token), 10)).toBeUndefined();
      await tocar(m.itens[0]!, "enviado", 5);
      expect(mesaNaFila(await filaDaTv(tvDb, token), 10)).toBeDefined();
    } finally {
      await elevador(false);
    }
    // A 1ª rodada entregue; a 2ª ainda na cozinha: some. Pronta: volta.
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${m.rodadaId}, ${atendente.usuarioId})`.execute(db);
    const rodadaId = (await lancarItem(db, atendente, { pedidoId: m.pedidoId, produtoId: cafe, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: m.pedidoId, rodadaId });
    const item = (await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId}`.execute(db)).rows[0]!.id;
    expect(mesaNaFila(await filaDaTv(tvDb, token), 10)).toBeUndefined();
    await tocar(item, "pronto", 3);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 10)).toBeDefined();
    await encerrar(m.pedidoId);
  });

  it("H15 (0171): rodada nova com a anterior pronta e não entregue: a mesa sai da TV até a nova ficar pronta (a regra das senhas)", async () => {
    const m = await pedidoDeMesa("m1", [chapa]);
    await tocar(m.itens[0]!, "pronto", 30);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 1)).toBeDefined();
    // A 2ª rodada (com item da produção) enviada, a 1ª ainda não entregue: a mesa sai (o item novo segura, como na senha).
    const rodadaId = (await lancarItem(db, atendente, { pedidoId: m.pedidoId, produtoId: cafe, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: m.pedidoId, rodadaId });
    const item = (await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId}`.execute(db)).rows[0]!.id;
    expect(mesaNaFila(await filaDaTv(tvDb, token), 1)).toBeUndefined();
    await tocar(item, "preparo", 2);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 1)).toBeUndefined();
    // A 2ª pronta: volta, com a hora do toque novo (não a da 1ª).
    await tocar(item, "pronto", 1);
    const f = await filaDaTv(tvDb, token);
    const ha = (new Date(f.lidoEm).getTime() - new Date(mesaNaFila(f, 1)!.prontoEm).getTime()) / 1000;
    expect(ha).toBeLessThan(15);
    // A mesma regra da senha, no mesmo passo a passo: a senha também some com a rodada nova e volta quando ela fica pronta.
    const p = await pedido([chapa]);
    await tocar(p.itens[0]!, "pronto", 30);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBe("pronto");
    const nova = await outraRodada(p, [cafe]);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBe("preparando");
    await tocar(nova.itens[0]!, "pronto", 1);
    expect(naFila(await filaDaTv(tvDb, token), p.senha)).toBe("pronto");
    await encerrar(m.pedidoId);
    await encerrar(p.pedidoId);
  });

  it("H16 (0171): rodada nova só de bebida (sem item da produção), com a anterior pronta há mais de 5 minutos e não entregue: a mesa volta, com a hora do envio", async () => {
    const m = await pedidoDeMesa("m2", [chapa]);
    await tocar(m.itens[0]!, "pronto", 6 * 60);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 2)).toBeUndefined();
    // A rodada só de bebida (o produto sem tipo de produção: não vai à cozinha) enviada agora: pronta no envio, a mesa volta.
    const rodadaId = (await lancarItem(db, atendente, { pedidoId: m.pedidoId, produtoId: bebida, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: m.pedidoId, rodadaId });
    const semProducao = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_ticket WHERE rodada_id = ${rodadaId}`.execute(db)).rows[0]!.n;
    expect(semProducao).toBe(0);
    let f = await filaDaTv(tvDb, token);
    const c = mesaNaFila(f, 2)!;
    expect(c).toBeDefined();
    const ha = (new Date(f.lidoEm).getTime() - new Date(c.prontoEm).getTime()) / 1000;
    expect(ha).toBeLessThan(15);
    // O envio da bebida há mais de 5 minutos (como dono, sem os gatilhos: a hora gravada do envio): sai de novo.
    await semGatilhos((trx) => sql`UPDATE pedido_rodada SET enviada_em = now() - interval '6 minutes' WHERE id = ${rodadaId}`.execute(trx));
    expect(mesaNaFila(await filaDaTv(tvDb, token), 2)).toBeUndefined();
    // De volta ao envio de agora (na TV); a bebida entregue (o "Entregue" da comanda) e a 1ª ainda não: a hora volta a ser a do
    // toque antigo, e a mesa sai.
    await semGatilhos((trx) => sql`UPDATE pedido_rodada SET enviada_em = now() WHERE id = ${rodadaId}`.execute(trx));
    expect(mesaNaFila(await filaDaTv(tvDb, token), 2)).toBeDefined();
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${rodadaId}, ${atendente.usuarioId})`.execute(db);
    f = await filaDaTv(tvDb, token);
    expect(mesaNaFila(f, 2)).toBeUndefined();
    await encerrar(m.pedidoId);
  });

  it("L1 (0171): a comanda com a última rodada enviada há mais de 12 horas fica fora (a busca não lê o histórico inteiro)", async () => {
    const m = await pedidoDeMesa("m3", [chapa]);
    await tocar(m.itens[0]!, "pronto", 5);
    expect(mesaNaFila(await filaDaTv(tvDb, token), 3)).toBeDefined();
    await semGatilhos((trx) => sql`UPDATE pedido_rodada SET enviada_em = now() - interval '12 hours 1 minute' WHERE id = ${m.rodadaId}`.execute(trx));
    expect(mesaNaFila(await filaDaTv(tvDb, token), 3)).toBeUndefined();
    await semGatilhos((trx) => sql`UPDATE pedido_rodada SET enviada_em = now() - interval '11 hours 59 minutes' WHERE id = ${m.rodadaId}`.execute(trx));
    expect(mesaNaFila(await filaDaTv(tvDb, token), 3)).toBeDefined();
    await encerrar(m.pedidoId);
  });

  it("só a unidade da TV; a resposta da mesa só com o número e a hora (nada do código, nome, itens ou valores)", async () => {
    // Uma mesa pronta de OUTRA unidade (como dono, sem os gatilhos): a rodada enviada agora, sem nada na produção (pronta desde o
    // envio). Não entra.
    const empresa = (await sql<{ empresa_id: number }>`SELECT empresa_id FROM unidade WHERE id = ${gerente.unidadeId}`.execute(db)).rows[0]!.empresa_id;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${`Filial da mesa ${s}`}) RETURNING id`.execute(db)).rows[0]!.id;
    await semGatilhos(async (trx) => {
      const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, aberto_por) VALUES (${outra}, 'mesa', 'm11', ${atendente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em) VALUES (${p}, 1, 'enviada', ${atendente.usuarioId}, ${atendente.usuarioId}, now())`.execute(trx);
    });
    const daqui = await pedidoDeMesa("m9", [chapa]);
    await tocar(daqui.itens[0]!, "pronto", 8);
    const f = await filaDaTv(tvDb, token);
    expect(mesaNaFila(f, 9)).toBeDefined();
    expect(mesaNaFila(f, 11)).toBeUndefined();
    const senhasDaCasa = new Set((await sql<{ numero: number }>`SELECT numero FROM pedido_senha`.execute(db)).rows.map((x) => textoDaSenha(x.numero)));
    expect(dadoInternoNaFila(f, senhasDaCasa)).toEqual([]);
    expect(JSON.stringify(f.mesas)).not.toMatch(/"m\d+"/);
    await encerrar(daqui.pedidoId);
  });
});
