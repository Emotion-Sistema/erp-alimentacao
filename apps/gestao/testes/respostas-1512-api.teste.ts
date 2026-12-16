/**
 * Respostas do responsável de 15/12/2026 (decisão 0064), pela API e cargo a cargo, contra PostgreSQL real:
 * 1. "O financeiro vê os Custos do estoque": só para ler (custos.ver_estoque), sem nenhuma área do estoque; tudo o que
 *    grava no estoque continua recusado para ele.
 * 2. "Quem opera a tela da cafeteria: cozinha, atendente e gerentes": entram com o código só no tablet da cafeteria e só
 *    operam essa tela (producao.cafeteria); a cozinha continua como estava. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarEstacao,
  CARGOS,
  CARGOS_DA_CAFETERIA,
  CODIGO_DE_TESTE,
  enviarRodada,
  escolherTelaDaEstacao,
  lancarItem,
  pode,
  registrarEntrada,
  registrarPerda,
  salvarCategoria,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  semear,
  SENHA_DE_TESTE,
  type Ator,
  type Cargo,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { COOKIE_ESTACAO } from "../src/servidor/http";
import * as r from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
const S = randomUUID().slice(0, 6);
let db: Banco;
let gerente: Ator;
let atendente: Ator;

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/** Entra pela API; quem exige segundo fator passa por ele como a pessoa faria (o segredo é zerado só aqui, em teste). */
async function entrarComo(login: string): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
  const { TOTP } = await import("otpauth");
  const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
  expect((await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo }))).status).toBe(200);
  return cookie;
}
const loginDo = (cargo: string) => cargo.replace("_", ".");
const doTablet = (token: string) => `${COOKIE_ESTACAO}=${encodeURIComponent(token)}`;

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
});
afterAll(() => db.destroy());

// ---------------------------------------------------------------- 1. Custos do estoque

describe("Custos do estoque (decisão 0064): o financeiro vê, só para ler", () => {
  // De 300 dias atrás até amanhã (o dia da loja pode estar um dia atrás do dia em UTC).
  const dia = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);
  const periodo = `desde=${dia(-300)}&ate=${dia(1)}`;
  const cuidaDeArea = (c: Cargo) => pode(c, "estoque.cozinha") || pode(c, "estoque.salao");
  const leTodas = (c: Cargo) => pode(c, "custos.ver_estoque") || (pode(c, "estoque.cozinha") && pode(c, "estoque.salao"));
  let itemCafe = 0;

  beforeAll(async () => {
    // Uma perda na cafeteria (área do salão) e outra na cozinha, para o relatório ter o que mostrar.
    const cafe = (await salvarIngrediente(db, gerente, { nome: `Leite custos ${S}`, unidadeBase: "ml", area: "cafeteria" })).id;
    const carne = (await salvarIngrediente(db, gerente, { nome: `Carne custos ${S}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: cafe, quantidade: "1000", local: "em_uso", valorCentavos: 600 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 4000 }] });
    await registrarPerda(db, gerente, { ingredienteId: cafe, quantidade: "100", area: "cafeteria", local: "em_uso", motivo: "estragou" });
    await registrarPerda(db, gerente, { ingredienteId: carne, quantidade: "100", area: "cozinha", local: "em_uso", motivo: "estragou" });
    itemCafe = cafe;
  });

  it.each(CARGOS)("%s: perdas, contagens e valor do estoque; valor em reais só para quem vê todas as áreas com custos.ver", async (cargo) => {
    const cookie = await entrarComo(loginDo(cargo));
    const abre = cuidaDeArea(cargo) || pode(cargo, "custos.ver_estoque");
    const comValor = pode(cargo, "custos.ver") && leTodas(cargo);
    const perdas = await r.verRelatorioDePerdas(req(`/api/estoque/relatorios/perdas?${periodo}`, "GET", cookie));
    const contagens = await r.verRelatorioDeContagens(req(`/api/estoque/relatorios/contagens?${periodo}`, "GET", cookie));
    const valor = await r.verValorDoEstoque(req("/api/estoque/relatorios/valor", "GET", cookie));
    expect([perdas.status, contagens.status, valor.status], cargo).toEqual([abre ? 200 : 403, abre ? 200 : 403, comValor ? 200 : 403]);
    if (abre) {
      const p = (await perdas.json()) as { totalCentavos: string | null };
      expect(p.totalCentavos !== null, `${cargo}: valor das perdas`).toBe(comValor);
    }
  });

  it("financeiro: as três partes da tela com valor, de todas as áreas e de uma área só", async () => {
    const fin = await entrarComo("financeiro");
    const p = (await (await r.verRelatorioDePerdas(req(`/api/estoque/relatorios/perdas?${periodo}`, "GET", fin))).json()) as { itens: { itemId: number; valorCentavos: string | null }[]; totalCentavos: string };
    expect(BigInt(p.totalCentavos)).toBeGreaterThan(0n);
    const ger = (await (await r.verRelatorioDePerdas(req(`/api/estoque/relatorios/perdas?${periodo}`, "GET", await entrarComo("gerente")))).json()) as typeof p;
    // O mesmo relatório que o gerente vê (quem cuida de todas as áreas).
    expect(p).toEqual(ger);
    const soCafe = await r.verRelatorioDePerdas(req(`/api/estoque/relatorios/perdas?${periodo}&area=cafeteria`, "GET", fin));
    expect(soCafe.status).toBe(200);
    const doCafe = (await soCafe.json()) as typeof p;
    expect(doCafe.itens.map((i) => i.itemId)).toEqual(expect.arrayContaining([expect.any(Number)]));
    expect(doCafe.itens.every((i) => i.valorCentavos !== null)).toBe(true);
    const valor = (await (await r.verValorDoEstoque(req("/api/estoque/relatorios/valor", "GET", fin))).json()) as { areas: { area: string }[]; totalCentavos: string };
    expect(valor.areas.map((a) => a.area)).toEqual(expect.arrayContaining(["cozinha", "cafeteria"]));
    expect(BigInt(valor.totalCentavos)).toBeGreaterThan(0n);
    const contagens = await r.verRelatorioDeContagens(req(`/api/estoque/relatorios/contagens?${periodo}`, "GET", fin));
    expect(((await contagens.json()) as { faltaCentavos: string | null }).faltaCentavos).not.toBeNull();
    expect(itemCafe).toBeGreaterThan(0);
  });

  it("financeiro: nada do estoque que grava ou mostra o saldo; cada recusa fica na auditoria", async () => {
    const fin = await entrarComo("financeiro");
    const eu = (await (await r.quemSouEu(req("/api/eu", "GET", fin))).json()) as { id: number };
    // Uma por vez (cada chamada só começa quando a anterior termina).
    const tentativas: [string, () => Promise<Response>][] = [
      ["painel", () => r.verPainelDoEstoque(req("/api/estoque", "GET", fin))],
      ["entrada", () => r.darEntrada(req("/api/estoque/entradas", "POST", fin, { itens: [{ ingredienteId: itemCafe, quantidade: "1", local: "em_uso" }] }))],
      ["perda", () => r.lancarPerda(req("/api/estoque/perda", "POST", fin, { ingredienteId: itemCafe, quantidade: "1", area: "cafeteria", local: "em_uso", motivo: "estragou" }))],
      ["transferir", () => r.transferirNoEstoque(req("/api/estoque/transferir", "POST", fin, {}))],
      ["bloquear", () => r.bloquearNoEstoque(req("/api/estoque/bloquear", "POST", fin, {}))],
      ["contagem", () => r.novaContagem(req("/api/estoque/contagens", "POST", fin, { area: "cafeteria" }))],
      ["contagem rápida", () => r.contagemRapida(req("/api/estoque/contagens/rapida", "POST", fin, {}))],
      ["produzir", () => r.produzirUmPreparo(req("/api/estoque/produzir", "POST", fin, {}))],
      ["linhas", () => r.gravarLinhas(req("/api/estoque/linhas", "POST", fin, {}))],
      ["entradas (lista)", () => r.verEntradas(req("/api/estoque/entradas", "GET", fin))],
      ["desfazer", () => r.desfazerUmMovimento(req("/api/estoque/desfazer", "POST", fin, {}))],
    ];
    for (const [nome, chamar] of tentativas) expect((await chamar()).status, nome).toBe(403);
    const recusas = await db.selectFrom("auditoria").select((eb) => eb.fn.countAll<string>().as("n")).where("usuario_id", "=", eu.id).where("resultado", "=", "recusado").where("acao", "in", ["estoque.cozinha", "estoque.desfazer"]).executeTakeFirstOrThrow();
    expect(Number(recusas.n)).toBeGreaterThanOrEqual(tentativas.length);
    // Nenhum movimento do estoque em nome do financeiro.
    const movs = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE autor_id = ${eu.id}`.execute(db);
    expect(movs.rows[0]!.n).toBe(0);
  });
});

// ---------------------------------------------------------------- 2. Tela da cafeteria

describe("tela da cafeteria (decisão 0064): cozinha, atendente e gerentes", () => {
  const pessoa = new Map<Cargo, number>();
  let tipoCafe = 0;
  let tipoChapa = 0;
  let tabletCafe = "";
  let tabletChapa = "";
  let tabletMisto = "";
  let estacaoCafe = 0;
  let itemCafe = 0;
  let itemBurger = 0;

  beforeAll(async () => {
    // Uma pessoa nova por cargo, todas COM código (até quem não deveria ter: mostra que o código sozinho não abre a tela).
    const hash = (await sql<{ h: string }>`SELECT codigo_hash AS h FROM usuario WHERE login = 'cozinheira'`.execute(db)).rows[0]!.h;
    const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    for (const c of CARGOS) {
      const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, codigo_hash) VALUES (${`Cafe ${c} ${S}`}, ${`cafe.${c}.${S}`.replace(/_/g, "")}, ${hash}, ${hash}) RETURNING id`.execute(db)).rows[0]!;
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u.id}, ${c}, ${unidade})`.execute(db);
      pessoa.set(c, u.id);
    }
    tipoCafe = (await salvarTipoDeProducao(db, gerente, { nome: `Cafeteria R ${S}`, area: "cafeteria" })).id;
    tipoChapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa R ${S}`, area: "cozinha" })).id;
    const novo = async (nome: string, tipos: number[]) => {
      const e = await cadastrarEstacao(db, gerente, { nome: `${nome} ${S}` });
      await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "tipos", tipos });
      return e;
    };
    const cafe = await novo("Cafe", [tipoCafe]);
    tabletCafe = doTablet(cafe.token);
    estacaoCafe = cafe.id;
    tabletChapa = doTablet((await novo("Chapa", [tipoChapa])).token);
    tabletMisto = doTablet((await novo("Misto", [tipoCafe, tipoChapa])).token);
    // Um pedido com um café e um hambúrguer, enviado pelo atendente.
    const cat = (await salvarCategoria(db, gerente, { nome: `Cafe R ${S}` })).id;
    const cafezinho = await salvarProduto(db, gerente, { nome: `Café R ${S}`, categoriaId: cat, precoCentavos: 500, tipoProducaoId: tipoCafe, tempoPreparoMin: 2 });
    const burger = await salvarProduto(db, gerente, { nome: `Burger R ${S}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipoChapa, tempoPreparoMin: 10 });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Cafe" });
    await lancarItem(db, atendente, { pedidoId, produtoId: cafezinho.id, quantidade: 1 });
    const b = await lancarItem(db, atendente, { pedidoId, produtoId: burger.id, quantidade: 1 });
    const env = await enviarRodada(db, atendente, { pedidoId, rodadaId: b.rodadaId });
    const itens = (
      await sql<{ id: string; tipo: number }>`SELECT i.id::text AS id, t.tipo_producao_id AS tipo FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
        WHERE t.id = ANY(${env.tickets.map((t) => t.ticketId)}::int[])`.execute(db)
    ).rows;
    itemCafe = Number(itens.find((i) => i.tipo === tipoCafe)!.id);
    itemBurger = Number(itens.find((i) => i.tipo === tipoChapa)!.id);
  });

  const entrarNo = (tablet: string, cargo: Cargo) => r.entrarEstacao(req("/api/estacao/entrar", "POST", tablet, { usuarioId: pessoa.get(cargo), codigo: CODIGO_DE_TESTE }));
  const sairDo = (tablet: string, cargo: Cargo) => r.sairEstacao(req("/api/estacao/sair", "POST", tablet, { usuarioId: pessoa.get(cargo) }));
  const tocar = (tablet: string, id: number, para: string) => r.tocarNaProducao(req("/api/estacao/producao/tocar", "POST", tablet, { ticketItemIds: [id], para }));
  const ultimoEvento = async (id: number) => Number((await sql<{ id: string }>`SELECT max(id)::text AS id FROM producao_item_evento WHERE ticket_item_id = ${id}`.execute(db)).rows[0]!.id);

  it.each(CARGOS)("%s: entra e opera a tela da cafeteria só se for da cozinha, atendente ou gerente", async (cargo) => {
    const opera = (CARGOS_DA_CAFETERIA as readonly string[]).includes(cargo);
    const entrou = await entrarNo(tabletCafe, cargo);
    expect(entrou.status, `${cargo} entra`).toBe(opera ? 200 : 404);
    const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", tabletCafe))).json()) as { cafeteria: boolean; podeOperar: boolean; pessoas: { id: number }[] };
    expect(tela.cafeteria).toBe(true);
    // A foto da pessoa só aparece no tablet da cafeteria para quem o opera.
    expect(tela.pessoas.some((p) => p.id === pessoa.get(cargo)), `${cargo} na equipe da cafeteria`).toBe(opera);
    if (!opera) return;
    expect(tela.podeOperar, `${cargo} vê os botões`).toBe(true);
    const t = await tocar(tabletCafe, itemCafe, "preparo");
    expect(t.status, `${cargo} toca Iniciar`).toBe(200);
    expect(((await t.json()) as { mudados: number[] }).mudados).toEqual([itemCafe]);
    const ev = await sql<{ por: number; situacao: string }>`SELECT por, situacao FROM producao_item_evento WHERE ticket_item_id = ${itemCafe} ORDER BY id DESC LIMIT 1`.execute(db);
    expect(ev.rows[0]).toEqual({ por: pessoa.get(cargo), situacao: "preparo" });
    // Desfazer (mesmo tablet, até 30 s): o café volta a Novo para o próximo cargo.
    const d = await r.desfazerNaProducao(req("/api/estacao/producao/desfazer", "POST", tabletCafe, { eventoId: await ultimoEvento(itemCafe) }));
    expect(d.status, `${cargo} desfaz`).toBe(200);
    expect((await r.estenderTurnoEstacao(req("/api/estacao/estender", "POST", tabletCafe))).status, `${cargo} estende o turno`).toBe(200);
    expect((await sairDo(tabletCafe, cargo)).status).toBe(200);
  });

  it("tela da cozinha e tela mista: atendente e gerentes não entram; a cozinha entra e opera como antes", async () => {
    for (const c of ["atendente", "gerente", "gerente_geral", "supervisor", "caixa"] as const) {
      expect((await entrarNo(tabletChapa, c)).status, `${c} na chapa`).toBe(404);
      expect((await entrarNo(tabletMisto, c)).status, `${c} na tela mista`).toBe(404);
    }
    expect((await entrarNo(tabletChapa, "cozinheira")).status).toBe(200);
    expect((await tocar(tabletChapa, itemBurger, "fila")).status).toBe(200);
    expect((await sairDo(tabletChapa, "cozinheira")).status).toBe(200);
    expect((await entrarNo(tabletMisto, "auxiliar_cozinha")).status).toBe(200);
    const t = await tocar(tabletMisto, itemCafe, "fila");
    expect(t.status).toBe(200);
    expect((await sairDo(tabletMisto, "auxiliar_cozinha")).status).toBe(200);
  });

  it("a permissão é conferida em cada toque: caixa posto à força no tablet é recusado (403) e a recusa fica registrada", async () => {
    // Não dá para o caixa entrar (teste acima); aqui a presença é gravada direto, como se a regra de entrada falhasse.
    await sql`INSERT INTO estacao_presenca (estacao_id, usuario_id, cargo, expira_em, ativa_desde) VALUES (${estacaoCafe}, ${pessoa.get("caixa")}, 'caixa', now() + interval '1 hour', now())`.execute(db);
    try {
      const t = await tocar(tabletCafe, itemCafe, "pronto");
      expect(t.status).toBe(403);
      const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get("caixa")} AND acao = 'producao.cafeteria' AND resultado = 'recusado'`.execute(db);
      expect(recusa.rows[0]!.n).toBe(1);
    } finally {
      await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE usuario_id = ${pessoa.get("caixa")} AND saiu_em IS NULL`.execute(db);
    }
  });

  it("o gerente troca a tela da cafeteria para a da cozinha com o atendente dentro: o toque seguinte é recusado", async () => {
    expect((await entrarNo(tabletCafe, "atendente")).status).toBe(200);
    try {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoChapa] });
      const t = await tocar(tabletCafe, itemBurger, "preparo");
      expect(t.status).toBe(403);
      const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", tabletCafe))).json()) as { cafeteria: boolean; podeOperar: boolean };
      expect([tela.cafeteria, tela.podeOperar]).toEqual([false, false]);
    } finally {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      await sairDo(tabletCafe, "atendente");
    }
  });

  it("código pessoal: atendente e gerentes definem o próprio; caixa, supervisor e financeiro continuam sem", async () => {
    for (const c of CARGOS) {
      const cookie = await entrarComo(loginDo(c));
      const resp = await r.meuCodigo(req("/api/eu/codigo", "POST", cookie, { codigo: "4827" }));
      const temCodigo = (CARGOS_DA_CAFETERIA as readonly string[]).includes(c);
      expect(resp.status, c).toBe(temCodigo ? 200 : 400);
    }
    // Volta o código de teste da cozinha (outros arquivos entram com ele).
    await sql`UPDATE usuario SET codigo_hash = (SELECT codigo_hash FROM usuario WHERE login = ${`cafe.cozinheira.${S}`}) WHERE login IN ('cozinheira', 'auxiliar.cozinha')`.execute(db);
    await sql`UPDATE usuario SET codigo_hash = NULL WHERE login IN ('atendente', 'gerente', 'gerente.geral')`.execute(db);
  });
});
