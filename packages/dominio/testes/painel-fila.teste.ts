/**
 * A fila da TV de retirada (`painel_fila`, migração 0157; decisão 0077), contra o PostgreSQL de verdade, num banco só deste
 * arquivo (a fila é da unidade inteira: na suíte, os outros arquivos deixam pedidos com senha abertos). A TV lê pelo papel de
 * verdade (`erp_totem`). Cobre: quem entra (as senhas do dia, da unidade da TV, de balcão e retirada) e quem sai (encerrado,
 * entregue pela casa, pronto há mais de 5 minutos, a entrega da loja online); a situação pela cozinha (o último toque que
 * vale: desfeito não conta; item tirado do pedido não segura o pedido; com um item ainda na fila, "preparando"); a hora do
 * pronto; a ordem; o modo e a origem (balcão, totem, app); e que a resposta não leva nome, itens, valores, mesa nem número de
 * pedido. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS, permissoesDoTotem } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  cadastrarEstacao,
  cadastrarTotem,
  cadastrarTv,
  enviarRodada,
  filaDaTv,
  lancarItem,
  parearTv,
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
let chapa: number;
let cafe: number;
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
  const cat = (await salvarCategoria(db, gerente, { nome: `TV ${s}` })).id;
  const tipoChapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa TV ${s}`, area: "cozinha" })).id;
  const tipoCafe = (await salvarTipoDeProducao(db, gerente, { nome: `Café TV ${s}`, area: "cafeteria" })).id;
  chapa = (await salvarProduto(db, gerente, { nome: `X-Burger TV ${s}`, categoriaId: cat, precoCentavos: 2590, tipoProducaoId: tipoChapa, tempoPreparoMin: 10 })).id;
  cafe = (await salvarProduto(db, gerente, { nome: `Café TV ${s}`, categoriaId: cat, precoCentavos: 790, tipoProducaoId: tipoCafe, tempoPreparoMin: 2 })).id;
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
async function pedido(produtos: number[], tipo: "balcao" | "retirada" = "balcao", nome = "Ana Cliente Fictícia"): Promise<Pedido> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo, nome });
  let rodadaId = 0;
  for (const produtoId of produtos) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const numero = (await sql<{ n: number }>`SELECT pedido_senha_dar(${pedidoId}, now()) AS n`.execute(db)).rows[0]!.n;
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.pedido_item_id`.execute(db)
  ).rows.map((x) => x.id);
  return { pedidoId, rodadaId, itens, senha: textoDaSenha(numero) };
}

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

  it("a resposta: só senha, hora do pronto, modo e origem; nada de nome, itens, valores, mesa ou número de pedido", async () => {
    const p = await pedido([chapa, cafe], "balcao", "Zuleica Fictícia Teste");
    await tocar(p.itens[0]!, "pronto", 5);
    await tocar(p.itens[1]!, "pronto", 3);
    const f = await filaDaTv(tvDb, token);
    expect(Object.keys(f).sort()).toEqual(["lidoEm", "preparando", "prontos"]);
    for (const c of [...f.preparando, ...f.prontos]) {
      expect(Object.keys(c).sort()).toEqual(["modo", "origem", "prontoEm", "senha"]);
      expect(c.senha).toMatch(/^\d{3,5}$/);
      expect(["aqui", "levar"]).toContain(c.modo);
      expect(["totem", "app", "balcao"]).toContain(c.origem);
    }
    const texto = JSON.stringify(f);
    for (const proibido of ["Zuleica", "Fictícia", "X-Burger", "Café", "2590", "790", "pedido", "mesa", "nome"]) expect(texto).not.toContain(proibido);
    // Direto na função (o que o papel do totem recebe): as mesmas cinco colunas.
    const linhas = (await sql<Record<string, unknown>>`SELECT * FROM painel_fila(${(await import("../src/sessao")).hashToken(token)})`.execute(tvDb)).rows;
    expect(linhas.length).toBeGreaterThan(0);
    for (const l of linhas) expect(Object.keys(l).sort()).toEqual(["modo", "origem", "pronto_em", "senha", "situacao"]);
  });
});
