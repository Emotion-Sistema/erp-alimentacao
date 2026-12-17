/**
 * Respostas do responsável de 15/12/2026 (decisão 0064), pela API e cargo a cargo, contra PostgreSQL real:
 * 1. "O financeiro vê os Custos do estoque": só para ler (custos.ver_estoque), sem nenhuma área do estoque; tudo o que
 *    grava no estoque continua recusado para ele.
 * 2. "Quem opera a tela da cafeteria: cozinha, atendente e gerentes" e, em 16/12/2026, "Supervisor também pode atuar na
 *    cafeteria. Cafeteria é cafeteria, cozinha é cozinha": entram com o código só no tablet da cafeteria e só operam essa
 *    tela (producao.cafeteria); a cozinha continua como estava. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  abrirContagem,
  abrirPedido,
  cancelarContagem,
  cadastrarEstacao,
  CARGOS,
  CARGOS_DA_CAFETERIA,
  CODIGO_DE_TESTE,
  desligarUsuario,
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
  tirarCargo,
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

  it("H1: item com contagem aberta fica fora do valor do financeiro (contagem cega) e dentro do valor do gerente", async () => {
    const fin = await entrarComo("financeiro");
    const ger = await entrarComo("gerente");
    type Valor = { areas: { area: string; valorCentavos: string }[]; totalCentavos: string };
    const cafeteria = async (cookie: string) => {
      const v = (await (await r.verValorDoEstoque(req("/api/estoque/relatorios/valor", "GET", cookie))).json()) as Valor;
      return BigInt(v.areas.find((a) => a.area === "cafeteria")?.valorCentavos ?? "0");
    };
    // Outros arquivos de teste podem ter deixado contagens abertas neste banco (itens que só o gerente vê): a conta usa a
    // diferença de antes e depois desta contagem, nunca o valor inteiro.
    const finAntes = await cafeteria(fin);
    const gerAntes = await cafeteria(ger);
    expect(gerAntes >= finAntes).toBe(true);
    // O leite: 1000 ml por R$ 6,00, menos 100 ml de perda = 900 ml a R$ 0,006/ml = R$ 5,40.
    const c = await abrirContagem(db, gerente, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId: itemCafe }] });
    try {
      expect(finAntes - (await cafeteria(fin))).toBe(540n);
      expect(await cafeteria(ger)).toBe(gerAntes);
    } finally {
      await cancelarContagem(db, gerente, { contagemId: c.id, observacao: "teste da H1" });
    }
    // Contagem fechada ou cancelada: o item volta ao valor do financeiro.
    expect(await cafeteria(fin)).toBe(finAntes);
  });
});

// ---------------------------------------------------------------- 2. Tela da cafeteria

describe("tela da cafeteria (decisão 0064): cozinha, atendente, supervisor e gerentes", () => {
  const pessoa = new Map<Cargo, number>();
  let tipoCafe = 0;
  let tipoChapa = 0;
  let tabletCafe = "";
  let tabletChapa = "";
  let tabletMisto = "";
  let estacaoCafe = 0;
  let itemCafe = 0;
  let itemBurger = 0;
  let produtoCafe = 0;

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
    produtoCafe = cafezinho.id;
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

  it.each(CARGOS)("%s: entra e opera a tela da cafeteria só se for da cozinha, atendente, supervisor ou gerente", async (cargo) => {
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

  it("tela da cozinha e tela mista: atendente, supervisor e gerentes não entram; a cozinha entra e opera como antes", async () => {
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

  it("o gerente troca a tela da cafeteria para a da cozinha: quem não opera a cozinha sai na hora, com registro; a cozinha fica", async () => {
    const presenca = (cargo: Cargo) =>
      sql<{ saiu_em: Date | null; motivo_saida: string | null }>`SELECT saiu_em, motivo_saida FROM estacao_presenca WHERE estacao_id = ${estacaoCafe} AND usuario_id = ${pessoa.get(cargo)} ORDER BY id DESC LIMIT 1`.execute(db);
    const ativas = async () =>
      (await sql<{ usuario_id: number }>`SELECT usuario_id FROM estacao_presenca WHERE estacao_id = ${estacaoCafe} AND saiu_em IS NULL AND ativa_desde IS NOT NULL`.execute(db)).rows.map((x) => x.usuario_id);
    const antes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estacao_presenca WHERE estacao_id = ${estacaoCafe}`.execute(db);
    // A cozinheira entra primeiro e o supervisor por último: quem está ativo na hora da troca é alguém que vai sair.
    expect((await entrarNo(tabletCafe, "cozinheira")).status).toBe(200);
    expect((await entrarNo(tabletCafe, "atendente")).status).toBe(200);
    expect((await entrarNo(tabletCafe, "supervisor")).status).toBe(200);
    expect(await ativas()).toEqual([pessoa.get("supervisor")]);
    try {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoChapa] });
      // Saiu o ativo e só a cozinheira ficou: ela vira a ativa na mesma hora (ajustarAtivas), sem tocar na foto.
      expect(await ativas()).toEqual([pessoa.get("cozinheira")]);
      // Atendente e supervisor saíram (hora e motivo gravados); a presença continua lá: nada é apagado.
      for (const c of ["atendente", "supervisor"] as const) {
        const p = (await presenca(c)).rows[0]!;
        expect(p.saiu_em, c).not.toBeNull();
        expect(p.motivo_saida, c).toBe("saiu");
        const reg = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get(c)} AND acao = 'estacao.sair' AND alvo_id = ${estacaoCafe} AND detalhes->>'motivo' = 'tela_trocada' AND (detalhes->>'por')::int = ${gerente.usuarioId}`.execute(db);
        expect(reg.rows[0]!.n, `${c}: saída registrada em nome dele`).toBe(1);
      }
      expect((await presenca("cozinheira")).rows[0]!.saiu_em).toBeNull();
      const depois = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estacao_presenca WHERE estacao_id = ${estacaoCafe}`.execute(db);
      expect(depois.rows[0]!.n).toBe(antes.rows[0]!.n + 3);
      const troca = await sql<{ sairam: number[] }>`SELECT detalhes->'sairam' AS sairam FROM auditoria WHERE acao = 'estacoes.gerenciar' AND alvo_id = ${estacaoCafe} AND detalhes->>'operacao' = 'tela' ORDER BY id DESC LIMIT 1`.execute(db);
      expect([...troca.rows[0]!.sairam].sort()).toEqual([pessoa.get("atendente"), pessoa.get("supervisor")].sort());
      // Só a cozinheira ficou: ela é a ativa (o toque sai em nome dela) e a equipe é a da cozinha.
      const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", tabletCafe))).json()) as { cafeteria: boolean; podeOperar: boolean; pessoas: { id: number }[] };
      expect([tela.cafeteria, tela.podeOperar]).toEqual([false, true]);
      expect(tela.pessoas.some((p) => p.id === pessoa.get("atendente"))).toBe(false);
      expect((await tocar(tabletCafe, itemBurger, "preparo")).status).toBe(200);
      const ev = await sql<{ por: number }>`SELECT por FROM producao_item_evento WHERE ticket_item_id = ${itemBurger} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(ev.rows[0]!.por).toBe(pessoa.get("cozinheira"));
      // O atendente não volta a entrar enquanto a tela for a da cozinha.
      expect((await entrarNo(tabletCafe, "atendente")).status).toBe(404);
    } finally {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE estacao_id = ${estacaoCafe} AND saiu_em IS NULL`.execute(db);
    }
  });

  it("corrida: o atendente digita o código enquanto o gerente troca a tela para a da cozinha; ele não fica preso no tablet", async () => {
    // Uma conexão à parte segura a linha do atendente. A entrada passa pela conferência da tela (ainda da cafeteria) e
    // para no código (que grava na linha dele). Aí o gerente troca a tela e a linha é solta. Sem depender de relógio:
    // a troca só acontece depois que o banco mostra a entrada esperando por esta conexão.
    const trava = criarBanco(process.env.DATABASE_URL_TESTE!, 1);
    try {
      const resposta = await trava.connection().execute(async (c) => {
        await sql`BEGIN`.execute(c);
        const pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(c)).rows[0]!.pid;
        await sql`SELECT id FROM usuario WHERE id = ${pessoa.get("atendente")} FOR UPDATE`.execute(c);
        const entrada = entrarNo(tabletCafe, "atendente");
        try {
          for (let i = 0; ; i++) {
            const n = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`.execute(db);
            if (n.rows[0]!.n > 0) break;
            if (i > 400) throw new Error("a entrada não chegou a esperar pela linha do atendente");
            await new Promise((ok) => setTimeout(ok, 25));
          }
          await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoChapa] });
        } finally {
          await sql`ROLLBACK`.execute(c);
        }
        return entrada;
      });
      expect(resposta.status, "a entrada é recusada: a tela já é da cozinha").toBe(404);
      const aberta = await sql<{ n: number }>`SELECT count(*)::int AS n FROM estacao_presenca WHERE estacao_id = ${estacaoCafe} AND usuario_id = ${pessoa.get("atendente")} AND saiu_em IS NULL`.execute(db);
      expect(aberta.rows[0]!.n, "atendente preso no tablet da cozinha").toBe(0);
      const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND acao = 'estacao.entrar' AND resultado = 'recusado' AND alvo_id = ${estacaoCafe} AND detalhes->>'motivo' = 'tela_trocada'`.execute(db);
      expect(recusa.rows[0]!.n, "a recusa fica registrada").toBe(1);
      // A cozinha continua entrando na tela nova.
      expect((await entrarNo(tabletCafe, "cozinheira")).status).toBe(200);
    } finally {
      await trava.destroy();
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE estacao_id = ${estacaoCafe} AND saiu_em IS NULL`.execute(db);
    }
  });

  // ------------------------------------------------ 3ª revisão (16/12/2026): travas, filas e corridas, sem relógio
  // Em cada teste, uma conexão à parte segura uma linha (a estação, um item, uma presença ou um usuário). As operações
  // são disparadas e o teste espera o banco mostrar cada uma parada na trava antes de soltar a linha.

  const novoTablet = async (nome: string, tipos: number[]) => {
    const e = await cadastrarEstacao(db, gerente, { nome: `${nome} ${S}` });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "tipos", tipos });
    return { id: e.id, tablet: doTablet(e.token) };
  };
  const abertas = async (estacaoId: number) =>
    (await sql<{ usuario_id: number; ativa: boolean }>`SELECT usuario_id, ativa_desde IS NOT NULL AS ativa FROM estacao_presenca WHERE estacao_id = ${estacaoId} AND saiu_em IS NULL ORDER BY usuario_id`.execute(db)).rows;
  const fecharTudo = (ids: number[]) => sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE estacao_id = ANY(${ids}::int[]) AND saiu_em IS NULL`.execute(db);
  const ativo = (cargo: Cargo) => [{ usuario_id: pessoa.get(cargo)!, ativa: true }];
  const novoItemCafe = async () => {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Toque" });
    const l = await lancarItem(db, atendente, { pedidoId, produtoId: produtoCafe, quantidade: 1 });
    const env = await enviarRodada(db, atendente, { pedidoId, rodadaId: l.rodadaId });
    return Number((await sql<{ id: string }>`SELECT i.id::text AS id FROM producao_ticket_item i WHERE i.ticket_id = ANY(${env.tickets.map((t) => t.ticketId)}::int[])`.execute(db)).rows[0]!.id);
  };
  /** Acompanha uma operação disparada sem esperar: `feito` diz se já terminou; `r` dá o resultado (ou o erro) depois. */
  function acompanhar<T>(p: Promise<T>) {
    const a = { feito: false, r: undefined as unknown as Promise<{ ok: true; v: T } | { ok: false; erro: unknown }> };
    a.r = p.then(
      (v) => { a.feito = true; return { ok: true as const, v }; },
      (erro: unknown) => { a.feito = true; return { ok: false as const, erro }; },
    );
    return a;
  }
  const status = async (a: ReturnType<typeof acompanhar<Response>>) => {
    const x = await a.r;
    return x.ok ? x.v.status : `erro: ${String(x.erro)}`;
  };
  /** Espera `n` conexões deste banco paradas numa trava; devolve "pronto" se `terminou()` antes (a operação não esperou). */
  async function esperarNaTrava(n: number, terminou: () => boolean): Promise<"esperando" | "pronto"> {
    for (let i = 0; ; i++) {
      if (terminou()) return "pronto";
      const q = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(db);
      if (q.rows[0]!.n >= n) return "esperando";
      if (i > 400) throw new Error(`não chegaram ${n} operações esperando na trava`);
      await new Promise((ok) => setTimeout(ok, 25));
    }
  }
  /**
   * Numa conexão à parte: abre a transação, `segurar` trava uma linha, `enquanto` dispara as operações; depois solta.
   * `enquanto` recebe a conexão: o que ela gravar só vale com `confirmar` (senão é desfeito ao soltar).
   */
  async function segurando<T>(segurar: (c: Banco) => Promise<unknown>, enquanto: (c: Banco) => Promise<T>, confirmar = false): Promise<T> {
    const trava = criarBanco(process.env.DATABASE_URL_TESTE!, 1);
    try {
      return await trava.connection().execute(async (c) => {
        await sql`BEGIN`.execute(c);
        let ok = false;
        try {
          await segurar(c);
          const v = await enquanto(c);
          ok = true;
          return v;
        } finally {
          await sql.raw(ok && confirmar ? "COMMIT" : "ROLLBACK").execute(c);
        }
      });
    } finally {
      await trava.destroy();
    }
  }
  const trocarPara = (estacaoId: number, tipos: number[]) => escolherTelaDaEstacao(db, gerente, { estacaoId, tela: "tipos", tipos });

  it("K: a troca chega antes à trava da estação e a entrada do atendente fica na fila atrás dela; ele é recusado e não fica preso", async () => {
    // Pega a conferência da tela feita fora da transação (antes da trava): ali a tela ainda é a da cafeteria.
    const t = await novoTablet("FilaTrava", [tipoCafe]);
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const entrada = acompanhar(entrarNo(t.tablet, "atendente"));
          return { troca, entrada, trocaEsperou, entradaEsperou: await esperarNaTrava(2, () => entrada.feito) };
        },
      );
      expect([x.trocaEsperou, x.entradaEsperou], "as duas ficaram na fila da estação").toEqual(["esperando", "esperando"]);
      expect((await x.troca.r).ok).toBe(true);
      expect(await status(x.entrada), "a entrada relê a tela depois da trava").toBe(404);
      expect(await abertas(t.id), "atendente preso no tablet da cozinha").toEqual(ativo("cozinheira"));
      const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND acao = 'estacao.entrar' AND resultado = 'recusado' AND alvo_id = ${t.id} AND detalhes->>'motivo' = 'tela_trocada'`.execute(db);
      expect(recusa.rows[0]!.n).toBe(1);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("mudar a área de um tipo que a tela mostra (cafeteria para cozinha): quem não opera mais a tela sai, com registro; o tablet que não mostra o tipo não muda", async () => {
    const tipoX = (await salvarTipoDeProducao(db, gerente, { nome: `Cafe X ${S}`, area: "cafeteria" })).id;
    const tipoY = (await salvarTipoDeProducao(db, gerente, { nome: `Cafe Y ${S}`, area: "cafeteria" })).id;
    const soX = await novoTablet("So X", [tipoX]);
    const xEy = await novoTablet("X e Y", [tipoX, tipoY]);
    const soY = await novoTablet("So Y", [tipoY]);
    try {
      expect((await entrarNo(soX.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(soX.tablet, "atendente")).status).toBe(200); // o atendente é o ativo
      expect((await entrarNo(xEy.tablet, "gerente")).status).toBe(200);
      expect((await entrarNo(soY.tablet, "supervisor")).status).toBe(200);
      await salvarTipoDeProducao(db, gerente, { id: tipoX, area: "cozinha" });
      // "Só X" virou da cozinha: o atendente sai e a cozinheira, sozinha, vira a ativa. "X e Y" virou mista (só a cozinha
      // opera): o gerente sai. "Só Y" continua da cafeteria: o supervisor fica.
      expect(await abertas(soX.id)).toEqual(ativo("cozinheira"));
      expect(await abertas(xEy.id)).toEqual([]);
      expect(await abertas(soY.id)).toEqual(ativo("supervisor"));
      for (const [c, estacaoId] of [["atendente", soX.id], ["gerente", xEy.id]] as const) {
        const p = await sql<{ motivo: string }>`SELECT motivo_saida AS motivo FROM estacao_presenca WHERE estacao_id = ${estacaoId} AND usuario_id = ${pessoa.get(c)} ORDER BY id DESC LIMIT 1`.execute(db);
        expect(p.rows[0]!.motivo, c).toBe("saiu");
        const reg = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get(c)} AND acao = 'estacao.sair' AND alvo_id = ${estacaoId}
          AND detalhes->>'motivo' = 'area_do_tipo' AND (detalhes->>'tipoId')::int = ${tipoX} AND (detalhes->>'por')::int = ${gerente.usuarioId}`.execute(db);
        expect(reg.rows[0]!.n, `${c}: saída registrada em nome dele`).toBe(1);
      }
      const gravacao = await sql<{ sairam: unknown }>`SELECT detalhes->'sairam' AS sairam FROM auditoria WHERE acao = 'cadastros.gerenciar' AND alvo_tipo = 'tipo_producao' AND alvo_id = ${tipoX} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(gravacao.rows[0]!.sairam).toEqual([
        { estacaoId: soX.id, usuarios: [pessoa.get("atendente")] },
        { estacaoId: xEy.id, usuarios: [pessoa.get("gerente")] },
      ]);
      const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", soX.tablet))).json()) as { cafeteria: boolean; pessoas: { id: number }[] };
      expect(tela.cafeteria).toBe(false);
      expect(tela.pessoas.some((p) => p.id === pessoa.get("atendente"))).toBe(false);
      // Voltar a área para a cafeteria não tira ninguém: a cozinha opera as duas.
      await salvarTipoDeProducao(db, gerente, { id: tipoX, area: "cafeteria" });
      expect(await abertas(soX.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([soX.id, xEy.id, soY.id]);
    }
  });

  it("corrida: a troca de tela lê a área de um tipo enquanto o gerente muda essa área; a gravação do tipo espera a troca e o atendente não fica preso", async () => {
    // A troca para no meio (depois de ler a área do tipo novo, ao fechar uma presença vencida que outra conexão segura).
    // Sem a trava da lista de tipos na troca, a gravação do tipo passava na frente sem ver o tablet (a tela nova ainda
    // não estava gravada) e a troca terminava com a área velha: o atendente ficava preso.
    const tipoX = (await salvarTipoDeProducao(db, gerente, { nome: `Cafe Corrida ${S}`, area: "cafeteria" })).id;
    const t = await novoTablet("Corrida area", [tipoCafe]);
    try {
      expect((await entrarNo(t.tablet, "auxiliar_cozinha")).status).toBe(200);
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200);
      await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '10 hours', expira_em = now() - interval '3 hours'
        WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("auxiliar_cozinha")} AND saiu_em IS NULL`.execute(db);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("auxiliar_cozinha")} AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoX]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const area = acompanhar(salvarTipoDeProducao(db, gerente, { id: tipoX, area: "cozinha" }));
          return { troca, area, trocaEsperou, areaEsperou: await esperarNaTrava(2, () => area.feito) };
        },
      );
      expect((await x.troca.r).ok).toBe(true);
      expect((await x.area.r).ok).toBe(true);
      expect(await abertas(t.id), "atendente preso (a área mudou no meio da troca)").toEqual(ativo("cozinheira"));
      expect([x.trocaEsperou, x.areaEsperou], "a gravação do tipo esperou a troca").toEqual(["esperando", "esperando"]);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("estender na fila atrás da troca: o atendente que acabou de sair não estende o turno; a recusa fica registrada em nome dele", async () => {
    const t = await novoTablet("Estender", [tipoCafe]);
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200); // ativo
      const turno = sql<{ fim: Date; usadas: number }>`SELECT expira_em AS fim, prorrogacoes AS usadas FROM estacao_presenca WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("cozinheira")} AND saiu_em IS NULL`;
      const antes = (await turno.execute(db)).rows[0]!;
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const estender = acompanhar(r.estenderTurnoEstacao(req("/api/estacao/estender", "POST", t.tablet)));
          return { troca, estender, trocaEsperou, estenderEsperou: await esperarNaTrava(2, () => estender.feito) };
        },
      );
      expect([x.trocaEsperou, x.estenderEsperou]).toEqual(["esperando", "esperando"]);
      expect((await x.troca.r).ok).toBe(true);
      expect(await status(x.estender), "estender em nome de quem já saiu").toBe(409);
      const aud = await sql<{ resultado: string; usuario_id: number; motivo: string | null }>`SELECT resultado, usuario_id, detalhes->>'motivo' AS motivo FROM auditoria WHERE acao = 'estacao.estender' AND alvo_id = ${t.id} ORDER BY id`.execute(db);
      expect(aud.rows).toEqual([{ resultado: "recusado", usuario_id: pessoa.get("atendente"), motivo: "ativo_mudou" }]);
      expect((await turno.execute(db)).rows[0]).toEqual(antes);
      expect(await abertas(t.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("toque e troca de tela: o toque segura a estação (FOR SHARE) e a troca espera ele acabar; o toque fica com quem ainda estava na tela", async () => {
    const t = await novoTablet("Toque", [tipoCafe]);
    const item = await novoItemCafe();
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200); // ativo
      const x = await segurando(
        (c) => sql`SELECT id FROM producao_ticket_item WHERE id = ${item} FOR UPDATE`.execute(c),
        async () => {
          const toque = acompanhar(tocar(t.tablet, item, "preparo"));
          const toqueEsperou = await esperarNaTrava(1, () => toque.feito);
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          return { toque, troca, toqueEsperou, trocaEsperou: await esperarNaTrava(2, () => troca.feito) };
        },
      );
      // Sem a trava, a troca passava na frente: o atendente saía e o toque era gravado depois, em nome dele.
      expect([x.toqueEsperou, x.trocaEsperou], "a troca esperou o toque").toEqual(["esperando", "esperando"]);
      expect(await status(x.toque)).toBe(200);
      expect((await x.troca.r).ok).toBe(true);
      const ev = await sql<{ por: number; antes_da_saida: boolean }>`SELECT x.por, x.em <= p.saiu_em AS antes_da_saida FROM producao_item_evento x, estacao_presenca p
        WHERE x.ticket_item_id = ${item} AND p.estacao_id = ${t.id} AND p.usuario_id = ${pessoa.get("atendente")} ORDER BY x.id DESC, p.id DESC LIMIT 1`.execute(db);
      expect(ev.rows[0]).toEqual({ por: pessoa.get("atendente"), antes_da_saida: true });
      expect(await abertas(t.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("toque na fila atrás da troca: com a estação travada, o toque relê quem está ativo e é recusado; nada é gravado em nome de quem saiu", async () => {
    const t = await novoTablet("Toque fila", [tipoCafe]);
    const item = await novoItemCafe();
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200); // ativo
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const toque = acompanhar(tocar(t.tablet, item, "preparo"));
          return { toque, troca, trocaEsperou, toqueEsperou: await esperarNaTrava(2, () => toque.feito) };
        },
      );
      expect([x.trocaEsperou, x.toqueEsperou]).toEqual(["esperando", "esperando"]);
      expect((await x.troca.r).ok).toBe(true);
      expect(await status(x.toque), "toque em nome de quem já saiu").toBe(409);
      const ev = await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_item_evento WHERE ticket_item_id = ${item}`.execute(db);
      expect(ev.rows[0]!.n).toBe(0);
      const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND acao = 'producao.cafeteria' AND resultado = 'recusado' AND alvo_id = ${t.id} AND detalhes->>'motivo' = 'ativo_mudou'`.execute(db);
      expect(recusa.rows[0]!.n).toBe(1);
      expect(await abertas(t.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("desfazer na fila atrás da troca: recusado do mesmo jeito; o toque do atendente continua valendo", async () => {
    const t = await novoTablet("Desfazer fila", [tipoCafe]);
    const item = await novoItemCafe();
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200); // ativo
      expect((await tocar(t.tablet, item, "preparo")).status).toBe(200);
      const eventoId = await ultimoEvento(item);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const desfazer = acompanhar(r.desfazerNaProducao(req("/api/estacao/producao/desfazer", "POST", t.tablet, { eventoId })));
          return { troca, desfazer, trocaEsperou, desfazerEsperou: await esperarNaTrava(2, () => desfazer.feito) };
        },
      );
      expect([x.trocaEsperou, x.desfazerEsperou]).toEqual(["esperando", "esperando"]);
      expect((await x.troca.r).ok).toBe(true);
      expect(await status(x.desfazer)).toBe(409);
      const ev = await sql<{ situacao: string; por: number }>`SELECT situacao, por FROM producao_item_evento WHERE ticket_item_id = ${item} ORDER BY id`.execute(db);
      expect(ev.rows).toEqual([{ situacao: "preparo", por: pessoa.get("atendente") }]);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("sem impasse: a limpeza das presenças vencidas (a cada leitura do tablet) e a troca de tela travam na mesma ordem, estação e depois presença", async () => {
    // A troca trava a estação e para ao gravar a tela nova (a linha de quem trocou está segura). A leitura do tablet tenta
    // fechar a presença vencida. Antes, a leitura travava a presença e depois a estação, e a troca o contrário: impasse.
    const t = await novoTablet("Vencida ordem", [tipoCafe]);
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200);
      await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '10 hours', expira_em = now() - interval '3 hours'
        WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("atendente")} AND saiu_em IS NULL`.execute(db);
      const x = await segurando(
        (c) => sql`SELECT id FROM usuario WHERE id = ${gerente.usuarioId} FOR UPDATE`.execute(c),
        async () => {
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          const trocaEsperou = await esperarNaTrava(1, () => troca.feito);
          const leitura = acompanhar(r.telaEstacao(req("/api/estacao", "GET", t.tablet)));
          return { troca, leitura, trocaEsperou, leituraEsperou: await esperarNaTrava(2, () => leitura.feito) };
        },
      );
      expect([x.trocaEsperou, x.leituraEsperou]).toEqual(["esperando", "esperando"]);
      const troca = await x.troca.r;
      expect(troca.ok ? "ok" : String(troca.erro)).toBe("ok");
      expect(await status(x.leitura)).toBe(200);
      const p = await sql<{ motivo: string }>`SELECT motivo_saida AS motivo FROM estacao_presenca WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("atendente")} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(p.rows[0]!.motivo).toBe("expirou");
      expect(await abertas(t.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("sem impasse: duas pessoas da cozinha trocam de tablet ao mesmo tempo, cada uma para o da outra; as duas entram", async () => {
    // A entrada trava as duas estações (a nova e a de onde a pessoa sai) juntas, em ordem de id. Antes travava a nova e,
    // no fim, a antiga: duas entradas cruzadas se travavam.
    const a = await novoTablet("Cruz A", [tipoChapa]);
    const b = await novoTablet("Cruz B", [tipoChapa]);
    try {
      expect((await entrarNo(a.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(b.tablet, "auxiliar_cozinha")).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE usuario_id = ANY(${[pessoa.get("cozinheira")!, pessoa.get("auxiliar_cozinha")!]}::int[]) AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const paraB = acompanhar(entrarNo(b.tablet, "cozinheira"));
          const bEsperou = await esperarNaTrava(1, () => paraB.feito);
          const paraA = acompanhar(entrarNo(a.tablet, "auxiliar_cozinha"));
          return { paraA, paraB, bEsperou, aEsperou: await esperarNaTrava(2, () => paraA.feito) };
        },
      );
      expect([x.bEsperou, x.aEsperou]).toEqual(["esperando", "esperando"]);
      expect([await status(x.paraB), await status(x.paraA)]).toEqual([200, 200]);
      expect(await abertas(a.id)).toEqual(ativo("auxiliar_cozinha"));
      expect(await abertas(b.id)).toEqual(ativo("cozinheira"));
    } finally {
      await fecharTudo([a.id, b.id]);
    }
  });

  // ------------------------------------------------ 4ª revisão (16/12/2026): tirar cargo e desligar na ordem das travas
  // Tirar cargo e desligar travavam a linha da pessoa primeiro e o tablet por último; a entrada, o "Sair" e a troca de
  // tela travam o tablet primeiro. Agora os dois travam os tablets onde a pessoa está, depois a linha dela.

  /** Uma pessoa nova com estes cargos (e o código de teste), só para um teste: tirar cargo e desligar mexem nela. */
  const novaPessoa = async (nome: string, cargos: Cargo[]) => {
    const hash = (await sql<{ h: string }>`SELECT codigo_hash AS h FROM usuario WHERE login = ${`cafe.cozinheira.${S}`}`.execute(db)).rows[0]!.h;
    const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    const login = `ordem.${nome}.${randomUUID().slice(0, 6)}`.toLowerCase().replace(/[^a-z0-9.]/g, "");
    const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, codigo_hash) VALUES (${`Ordem ${nome} ${S}`}, ${login}, ${hash}, ${hash}) RETURNING id`.execute(db)).rows[0]!;
    for (const c of cargos) await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u.id}, ${c}, ${unidade})`.execute(db);
    return u.id;
  };
  const entrarId = (tablet: string, usuarioId: number) => r.entrarEstacao(req("/api/estacao/entrar", "POST", tablet, { usuarioId, codigo: CODIGO_DE_TESTE }));
  const sairId = (tablet: string, usuarioId: number) => r.sairEstacao(req("/api/estacao/sair", "POST", tablet, { usuarioId }));
  const resultado = async <T,>(a: ReturnType<typeof acompanhar<T>>) => {
    const x = await a.r;
    return x.ok ? "ok" : String((x.erro as { code?: string }).code ?? x.erro);
  };
  /** Espera a operação terminar (sem prazo de relógio no resultado: só não deixa o teste parado para sempre). */
  async function esperarTerminar(a: { feito: boolean }, oQue: string) {
    for (let i = 0; !a.feito; i++) {
      if (i > 400) throw new Error(`${oQue} não terminou`);
      await new Promise((ok) => setTimeout(ok, 25));
    }
  }
  const ultimaPresenca = async (estacaoId: number, usuarioId: number) =>
    (await sql<{ aberta: boolean; motivo: string | null }>`SELECT saiu_em IS NULL AS aberta, motivo_saida AS motivo FROM estacao_presenca
      WHERE estacao_id = ${estacaoId} AND usuario_id = ${usuarioId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];

  it("sem impasse (prova L): a pessoa troca de tablet enquanto o gerente tira um cargo dela; as duas passam", async () => {
    // A entrada trava o tablet antigo (id menor) e para no novo (um toque o segura). Tirar cargo chega depois. Antes ele
    // travava a pessoa, fechava a presença do tablet antigo e parava nele; a entrada, solta, pedia a pessoa: impasse.
    const antigo = await novoTablet("L antigo", [tipoChapa]);
    const novo = await novoTablet("L novo", [tipoChapa]);
    const p = await novaPessoa("L", ["cozinheira", "atendente"]);
    try {
      expect(antigo.id).toBeLessThan(novo.id);
      expect((await entrarId(antigo.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${novo.id} FOR SHARE`.execute(c),
        async () => {
          const entrada = acompanhar(entrarId(novo.tablet, p));
          const entradaEsperou = await esperarNaTrava(1, () => entrada.feito);
          const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "cozinheira" }));
          return { entrada, tira, entradaEsperou, tiraEsperou: await esperarNaTrava(2, () => tira.feito) };
        },
      );
      expect([x.entradaEsperou, x.tiraEsperou]).toEqual(["esperando", "esperando"]);
      expect(await status(x.entrada)).toBe(200);
      expect(await resultado(x.tira), "tirar cargo").toBe("ok");
      // Tirar cargo refez a transação com o tablet novo e tirou a pessoa dele (entrou com o cargo da cozinha).
      expect(await ultimaPresenca(antigo.id, p)).toEqual({ aberta: false, motivo: "outra_estacao" });
      expect(await ultimaPresenca(novo.id, p)).toEqual({ aberta: false, motivo: "saiu" });
    } finally {
      await fecharTudo([antigo.id, novo.id]);
    }
  });

  it("tirar cargo confere de novo os tablets com a pessoa travada: se ela entrou em outro no meio, refaz e trava esse tablet antes de mexer", async () => {
    // Uma conexão segura a linha do cargo (tirar cargo para ali, já com o tablet e a pessoa travados). Sem a nova
    // conferência, ele seguia com o tablet antigo travado e travava o novo só no fim, depois da pessoa (fora da ordem).
    const antigo = await novoTablet("Refaz antigo", [tipoChapa]);
    const novo = await novoTablet("Refaz novo", [tipoChapa]);
    const p = await novaPessoa("Refaz", ["cozinheira", "atendente"]);
    try {
      expect((await entrarId(antigo.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM usuario_perfil WHERE usuario_id = ${p} AND perfil_codigo = 'cozinheira' AND removido_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const y = await segurando(
            (c) => sql`SELECT id FROM estacao WHERE id = ${novo.id} FOR SHARE`.execute(c),
            async () => {
              const entrada = acompanhar(entrarId(novo.tablet, p));
              const entradaEsperou = await esperarNaTrava(1, () => entrada.feito);
              const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "cozinheira" }));
              return { entrada, tira, entradaEsperou, tiraEsperou: await esperarNaTrava(2, () => tira.feito) };
            },
          );
          // O tablet novo foi solto: a entrada termina; tirar cargo lê a lista de novo e para na linha do cargo.
          await esperarTerminar(y.entrada, "a entrada");
          const tiraParou = await esperarNaTrava(1, () => y.tira.feito);
          const novoTravado = await sql`SELECT id FROM estacao WHERE id = ${novo.id} FOR SHARE NOWAIT`.execute(db).then(
            () => "livre",
            (e: { code?: string }) => (e.code === "55P03" ? "travado" : String(e)),
          );
          return { ...y, tiraParou, novoTravado };
        },
      );
      expect([x.entradaEsperou, x.tiraEsperou, x.tiraParou]).toEqual(["esperando", "esperando", "esperando"]);
      expect(await status(x.entrada)).toBe(200);
      expect(x.novoTravado, "tirar cargo já segura o tablet novo antes de mexer na pessoa").toBe("travado");
      expect(await resultado(x.tira)).toBe("ok");
      expect(await ultimaPresenca(novo.id, p)).toEqual({ aberta: false, motivo: "saiu" });
    } finally {
      await fecharTudo([antigo.id, novo.id]);
    }
  });

  it("sem impasse (prova P): tirar cargo e o 'Sair' da própria pessoa ao mesmo tempo; o Sair encontra a pessoa já fora", async () => {
    // A presença está segura numa conexão. Tirar cargo para nela; o "Sair" (que trava o tablet e depois a presença) chega
    // depois. Antes, tirar cargo pegava a presença e pedia o tablet que o "Sair" segurava: impasse.
    const t = await novoTablet("P sair", [tipoChapa]);
    const p = await novaPessoa("P", ["cozinheira", "atendente"]);
    try {
      expect((await entrarId(t.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE estacao_id = ${t.id} AND usuario_id = ${p} AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "cozinheira" }));
          const tiraEsperou = await esperarNaTrava(1, () => tira.feito);
          const sai = acompanhar(sairId(t.tablet, p));
          return { tira, sai, tiraEsperou, saiEsperou: await esperarNaTrava(2, () => sai.feito) };
        },
      );
      expect([x.tiraEsperou, x.saiEsperou]).toEqual(["esperando", "esperando"]);
      expect(await resultado(x.tira), "tirar cargo").toBe("ok");
      expect(await status(x.sai), "o Sair chega depois: a pessoa já não está no tablet").toBe(404);
      expect(await ultimaPresenca(t.id, p)).toEqual({ aberta: false, motivo: "saiu" });
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("sem impasse: desligar a pessoa e o 'Sair' dela ao mesmo tempo (mesma ordem de tirar cargo)", async () => {
    const t = await novoTablet("P desligar", [tipoChapa]);
    const p = await novaPessoa("Desliga", ["cozinheira"]);
    try {
      expect((await entrarId(t.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE estacao_id = ${t.id} AND usuario_id = ${p} AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const desliga = acompanhar(desligarUsuario(db, gerente, p));
          const desligaEsperou = await esperarNaTrava(1, () => desliga.feito);
          const sai = acompanhar(sairId(t.tablet, p));
          return { desliga, sai, desligaEsperou, saiEsperou: await esperarNaTrava(2, () => sai.feito) };
        },
      );
      expect([x.desligaEsperou, x.saiEsperou]).toEqual(["esperando", "esperando"]);
      expect(await resultado(x.desliga), "desligar").toBe("ok");
      expect(await status(x.sai)).toBe(404);
      expect(await ultimaPresenca(t.id, p)).toEqual({ aberta: false, motivo: "desligado" });
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("sem impasse: tirar cargo e a troca de tela que tira a mesma pessoa (a saída fica registrada em nome dela, o que segura a linha dela)", async () => {
    // A troca de tela trava o tablet, fecha a presença do atendente e grava `estacao.sair` em nome dele: a auditoria aponta
    // para a linha dele (chave estrangeira) e espera quem a segura. Antes, tirar cargo segurava essa linha e pedia a
    // presença que a troca já tinha fechado: impasse. Agora tirar cargo trava o tablet antes e a troca espera.
    const t = await novoTablet("Troca tira", [tipoCafe]);
    const p = await novaPessoa("Troca", ["atendente", "caixa"]);
    try {
      expect((await entrarId(t.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM usuario WHERE id = ${p} FOR UPDATE`.execute(c),
        async () => {
          const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "atendente" }));
          const tiraEsperou = await esperarNaTrava(1, () => tira.feito);
          const troca = acompanhar(trocarPara(t.id, [tipoChapa]));
          return { tira, troca, tiraEsperou, trocaEsperou: await esperarNaTrava(2, () => troca.feito) };
        },
      );
      expect([x.tiraEsperou, x.trocaEsperou]).toEqual(["esperando", "esperando"]);
      expect(await resultado(x.tira), "tirar cargo").toBe("ok");
      expect(await resultado(x.troca), "troca de tela").toBe("ok");
      // Saiu pela retirada do cargo; a troca, que veio depois, já não o encontrou no tablet.
      expect(await ultimaPresenca(t.id, p)).toEqual({ aberta: false, motivo: "saiu" });
      const pelaTroca = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${p} AND acao = 'estacao.sair' AND detalhes->>'motivo' = 'tela_trocada'`.execute(db);
      expect(pelaTroca.rows[0]!.n).toBe(0);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it.each(["ainda aberta", "já fechada como vencida por outra leitura"])(
    "o turno acaba no meio do toque (presença %s): 'Seu turno acabou. Entre de novo.' e o motivo turno_acabou, não 'a tela mudou'",
    async (caso) => {
      // A limpeza das vencidas roda antes da transação do toque. A conexão à parte segura o tablet e, com o toque parado
      // na trava, faz o turno acabar (grava o fim no passado). Sem relógio.
      const t = await novoTablet(caso === "ainda aberta" ? "Turno toque aberta" : "Turno toque fechada", [tipoCafe]);
      const item = await novoItemCafe();
      try {
        expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
        const x = await segurando(
          (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
          async (c) => {
            const toque = acompanhar(tocar(t.tablet, item, "preparo"));
            const toqueEsperou = await esperarNaTrava(1, () => toque.feito);
            await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '10 hours', expira_em = now() - interval '1 minute' WHERE estacao_id = ${t.id} AND saiu_em IS NULL`.execute(c);
            if (caso !== "ainda aberta") {
              await sql`UPDATE estacao_presenca SET saiu_em = expira_em, motivo_saida = 'expirou', ativa_desde = NULL WHERE estacao_id = ${t.id} AND saiu_em IS NULL`.execute(c);
            }
            return { toque, toqueEsperou };
          },
          true,
        );
        expect(x.toqueEsperou).toBe("esperando");
        const resp = await (await x.toque.r as { ok: true; v: Response }).v;
        expect(resp.status).toBe(401);
        expect(((await resp.json()) as { mensagem: string }).mensagem).toBe("Seu turno acabou. Entre de novo.");
        const ev = await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_item_evento WHERE ticket_item_id = ${item}`.execute(db);
        expect(ev.rows[0]!.n).toBe(0);
        const aud = await sql<{ motivo: string }>`SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${pessoa.get("cozinheira")} AND resultado = 'recusado' AND alvo_id = ${t.id} ORDER BY id`.execute(db);
        expect(aud.rows).toEqual([{ motivo: "turno_acabou" }]);
      } finally {
        await fecharTudo([t.id]);
      }
    },
  );

  it("o turno acaba no meio do 'Estender': 'Seu turno acabou. Entre de novo.' e o motivo turno_acabou; nada é estendido", async () => {
    const t = await novoTablet("Turno estender", [tipoCafe]);
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async (c) => {
          const estender = acompanhar(r.estenderTurnoEstacao(req("/api/estacao/estender", "POST", t.tablet)));
          const estenderEsperou = await esperarNaTrava(1, () => estender.feito);
          await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '10 hours', expira_em = now() - interval '1 minute' WHERE estacao_id = ${t.id} AND saiu_em IS NULL`.execute(c);
          return { estender, estenderEsperou };
        },
        true,
      );
      expect(x.estenderEsperou).toBe("esperando");
      const resp = await (await x.estender.r as { ok: true; v: Response }).v;
      expect(resp.status).toBe(401);
      expect(((await resp.json()) as { mensagem: string }).mensagem).toBe("Seu turno acabou. Entre de novo.");
      const aud = await sql<{ resultado: string; motivo: string }>`SELECT resultado, detalhes->>'motivo' AS motivo FROM auditoria WHERE acao = 'estacao.estender' AND alvo_id = ${t.id} ORDER BY id`.execute(db);
      expect(aud.rows).toEqual([{ resultado: "recusado", motivo: "turno_acabou" }]);
      const p = await sql<{ usadas: number }>`SELECT prorrogacoes AS usadas FROM estacao_presenca WHERE estacao_id = ${t.id} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(p.rows[0]!.usadas).toBe(0);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("com o tablet travado, o toque confere de novo se o cargo de quem está ativo ainda opera a tela (a tela vira da cozinha no meio, sem tirar ninguém)", async () => {
    // Pega a conferência do cargo dentro de `aindaOpera`. A área do tipo muda direto no banco (sem a regra que tira quem
    // não opera): o atendente continua ativo no tablet, e só essa conferência barra o toque dele na tela da cozinha.
    const tipoX = (await salvarTipoDeProducao(db, gerente, { nome: `Cafe Opera ${S}`, area: "cafeteria" })).id;
    const cat = (await salvarCategoria(db, gerente, { nome: `Cafe Opera ${S}` })).id;
    const prod = await salvarProduto(db, gerente, { nome: `Café Opera ${S}`, categoriaId: cat, precoCentavos: 500, tipoProducaoId: tipoX, tempoPreparoMin: 2 });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Opera" });
    const l = await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 });
    const env = await enviarRodada(db, atendente, { pedidoId, rodadaId: l.rodadaId });
    const item = Number((await sql<{ id: string }>`SELECT i.id::text AS id FROM producao_ticket_item i WHERE i.ticket_id = ANY(${env.tickets.map((x) => x.ticketId)}::int[])`.execute(db)).rows[0]!.id);
    const t = await novoTablet("Cargo opera", [tipoX]);
    try {
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async (c) => {
          const toque = acompanhar(tocar(t.tablet, item, "preparo"));
          const toqueEsperou = await esperarNaTrava(1, () => toque.feito);
          await sql`UPDATE tipo_producao SET area = 'cozinha' WHERE id = ${tipoX}`.execute(c);
          return { toque, toqueEsperou };
        },
        true,
      );
      expect(x.toqueEsperou).toBe("esperando");
      expect(await abertas(t.id), "o atendente continua ativo: só a conferência do cargo barra").toEqual(ativo("atendente"));
      expect(await status(x.toque)).toBe(409);
      const ev = await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_item_evento WHERE ticket_item_id = ${item}`.execute(db);
      expect(ev.rows[0]!.n).toBe(0);
      const aud = await sql<{ motivo: string }>`SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND resultado = 'recusado' AND alvo_id = ${t.id} ORDER BY id`.execute(db);
      expect(aud.rows).toEqual([{ motivo: "ativo_mudou" }]);
    } finally {
      await sql`UPDATE tipo_producao SET area = 'cafeteria' WHERE id = ${tipoX}`.execute(db);
      await fecharTudo([t.id]);
    }
  });

  // ------------------------------------------------ 5ª revisão (16/12/2026): a entrada também na ordem dos tablets
  // A entrada lia "de onde a pessoa sai" antes de travar e não conferia de novo com a pessoa travada (prova R: impasse);
  // e não relia se a pessoa continuava ativa e com o mesmo cargo (provas S e T). O laço de refazer só era exercitado até a
  // 2ª tentativa (prova Q). Também sem relógio: cada passo espera o banco mostrar a operação parada atrás de uma conexão.

  /** Conexão à parte com a transação aberta; `fechar` grava (COMMIT) ou desfaz (ROLLBACK) e solta as travas. */
  async function conexao() {
    const b = criarBanco(process.env.DATABASE_URL_TESTE!, 1);
    let liberar!: (como: "COMMIT" | "ROLLBACK") => void;
    const fim = new Promise<"COMMIT" | "ROLLBACK">((ok) => (liberar = ok));
    let pronta!: (x: { c: Banco; pid: number }) => void;
    const aberta = new Promise<{ c: Banco; pid: number }>((ok) => (pronta = ok));
    const feito = b
      .connection()
      .execute(async (c) => {
        await sql`BEGIN`.execute(c);
        pronta({ c, pid: (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(c)).rows[0]!.pid });
        await sql.raw(await fim).execute(c);
      })
      .finally(() => b.destroy());
    const { c, pid } = await aberta;
    return { c, pid, fechar: async (como: "COMMIT" | "ROLLBACK") => { liberar(como); await feito; } };
  }
  /** Espera alguma conexão parada atrás da conexão `pid` (ou que a operação acompanhada termine antes: "pronto"). */
  async function esperarAtrasDe(pid: number, terminou: () => boolean): Promise<"esperando" | "pronto"> {
    for (let i = 0; ; i++) {
      if (terminou()) return "pronto";
      const q = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`.execute(db);
      if (q.rows[0]!.n > 0) return "esperando";
      if (i > 400) throw new Error(`ninguém parou atrás da conexão ${pid}`);
      await new Promise((ok) => setTimeout(ok, 25));
    }
  }
  /** Muda a pessoa de tablet direto no banco, pela conexão `c` (que já segura um tablet ou a pessoa). */
  const moverDireto = async (c: Banco, usuarioId: number, de: number, para: number) => {
    await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'outra_estacao', ativa_desde = NULL WHERE usuario_id = ${usuarioId} AND estacao_id = ${de} AND saiu_em IS NULL`.execute(c);
    await sql`INSERT INTO estacao_presenca (estacao_id, usuario_id, cargo, expira_em, ativa_desde) VALUES (${para}, ${usuarioId}, 'cozinheira', now() + interval '2 hours', now())`.execute(c);
  };
  const recusasDaEntrada = async (usuarioId: number, estacaoId: number) =>
    (await sql<{ motivo: string }>`SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${usuarioId} AND acao = 'estacao.entrar' AND resultado = 'recusado' AND alvo_id = ${estacaoId} ORDER BY id`.execute(db)).rows.map((x) => x.motivo);
  const cargosDe = async (usuarioId: number) =>
    (await sql<{ c: string }>`SELECT perfil_codigo AS c FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND removido_em IS NULL ORDER BY 1`.execute(db)).rows.map((x) => x.c);
  const auditoriasDeTirar = async (usuarioId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'usuarios.gerenciar' AND alvo_id = ${usuarioId} AND detalhes->>'operacao' = 'tirar_cargo'`.execute(db)).rows[0]!.n;

  it.each(["atendente", "cozinheira"] as const)(
    "sem impasse (prova R): a entrada lê 'de onde sai' velho (a pessoa entrou em outro tablet no meio) contra tirar cargo (%s); a entrada refaz",
    async (tirado) => {
      // A entrada em E lê que a pessoa não está em nenhum tablet e para em E. A pessoa entra em F. A entrada em E pega E e
      // para na pessoa; tirar cargo trava F e para na pessoa atrás dela. Sem a nova conferência, a entrada fechava a
      // presença em F e pedia F (preso por tirar cargo), que esperava a pessoa (presa pela entrada): impasse (40P01, 500).
      const E = await novoTablet(`R E ${tirado}`, [tipoChapa]);
      const F = await novoTablet(`R F ${tirado}`, [tipoChapa]);
      const p = await novaPessoa(`R ${tirado}`, ["cozinheira", "atendente"]);
      try {
        const h1 = await conexao();
        await sql`SELECT id FROM estacao WHERE id = ${E.id} FOR SHARE`.execute(h1.c);
        const entradaE = acompanhar(entrarId(E.tablet, p));
        const w1 = await esperarAtrasDe(h1.pid, () => entradaE.feito);
        expect((await entrarId(F.tablet, p)).status, "entra em F").toBe(200);
        const h2 = await conexao();
        await sql`SELECT id FROM usuario WHERE id = ${p} FOR UPDATE`.execute(h2.c);
        await h1.fechar("ROLLBACK");
        const w2 = await esperarAtrasDe(h2.pid, () => entradaE.feito);
        const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: tirado }));
        const w3 = await esperarNaTrava(2, () => tira.feito);
        await h2.fechar("ROLLBACK");
        expect([w1, w2, w3]).toEqual(["esperando", "esperando", "esperando"]);
        expect(await resultado(tira), "tirar cargo").toBe("ok");
        expect(await cargosDe(p)).toEqual(["atendente", "cozinheira"].filter((c) => c !== tirado));
        if (tirado === "atendente") {
          // O cargo de entrada (cozinheira) continua: a entrada refaz com F na lista e passa.
          expect(await status(entradaE), "entrada em E").toBe(200);
          expect(await abertas(E.id)).toEqual([{ usuario_id: p, ativa: true }]);
          expect(await ultimaPresenca(F.id, p)).toEqual({ aberta: false, motivo: "outra_estacao" });
        } else {
          // O cargo de entrada foi tirado no meio: a entrada é recusada (409) e não grava a presença com o cargo tirado.
          expect(await status(entradaE), "entrada em E").toBe(409);
          expect(await abertas(E.id)).toEqual([]);
          expect(await ultimaPresenca(F.id, p)).toEqual({ aberta: false, motivo: "saiu" });
          expect(await recusasDaEntrada(p, E.id)).toEqual(["cargos_mudaram"]);
        }
      } finally {
        await fecharTudo([E.id, F.id]);
      }
    },
  );

  it("prova S: desligar segura o tablet antigo; a entrada em outro tablet espera e é recusada (a pessoa já foi desligada)", async () => {
    const A = await novoTablet("S A", [tipoChapa]);
    const B = await novoTablet("S B", [tipoChapa]);
    const outra = await novaPessoa("S outra", ["cozinheira"]);
    const p = await novaPessoa("S", ["cozinheira"]);
    try {
      expect((await entrarId(B.tablet, outra)).status).toBe(200);
      expect((await entrarId(A.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE estacao_id = ${A.id} AND usuario_id = ${p} AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const desliga = acompanhar(desligarUsuario(db, gerente, p));
          const desligaEsperou = await esperarNaTrava(1, () => desliga.feito);
          // O código já foi lido com a pessoa ativa; a entrada para atrás de desligar.
          const entrada = acompanhar(entrarId(B.tablet, p));
          return { desliga, entrada, desligaEsperou, entradaEsperou: await esperarNaTrava(2, () => entrada.feito) };
        },
      );
      expect([x.desligaEsperou, x.entradaEsperou]).toEqual(["esperando", "esperando"]);
      expect(await resultado(x.desliga), "desligar").toBe("ok");
      expect(await status(x.entrada), "a entrada de quem acabou de ser desligado").toBe(404);
      // Nenhuma presença ativa para quem foi desligado; a outra pessoa continua a ativa em B.
      expect(await abertas(B.id)).toEqual([{ usuario_id: outra, ativa: true }]);
      expect(await recusasDaEntrada(p, B.id)).toEqual(["desligado"]);
    } finally {
      await fecharTudo([A.id, B.id]);
    }
  });

  it("prova T: tirar cargo segura o tablet antigo; a entrada em outro tablet espera e é recusada (o cargo de entrada foi tirado)", async () => {
    const A = await novoTablet("T A", [tipoChapa]);
    const B = await novoTablet("T B", [tipoChapa]);
    const outra = await novaPessoa("T outra", ["cozinheira"]);
    const p = await novaPessoa("T", ["cozinheira", "atendente"]);
    try {
      expect((await entrarId(B.tablet, outra)).status).toBe(200);
      expect((await entrarId(A.tablet, p)).status).toBe(200);
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao_presenca WHERE estacao_id = ${A.id} AND usuario_id = ${p} AND saiu_em IS NULL FOR UPDATE`.execute(c),
        async () => {
          const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "cozinheira" }));
          const tiraEsperou = await esperarNaTrava(1, () => tira.feito);
          const entrada = acompanhar(entrarId(B.tablet, p));
          return { tira, entrada, tiraEsperou, entradaEsperou: await esperarNaTrava(2, () => entrada.feito) };
        },
      );
      expect([x.tiraEsperou, x.entradaEsperou]).toEqual(["esperando", "esperando"]);
      expect(await resultado(x.tira), "tirar cargo").toBe("ok");
      expect(await status(x.entrada), "a entrada com o cargo já tirado").toBe(409);
      expect(await abertas(B.id)).toEqual([{ usuario_id: outra, ativa: true }]);
      expect(await recusasDaEntrada(p, B.id)).toEqual(["cargos_mudaram"]);
    } finally {
      await fecharTudo([A.id, B.id]);
    }
  });

  it("prova Q: tirar cargo refaz no máximo 3 vezes; a pessoa troca de tablet nas 3 e ele desiste com 409, sem gravar nada", async () => {
    const [A, B, C, D] = [await novoTablet("Q A", [tipoChapa]), await novoTablet("Q B", [tipoChapa]), await novoTablet("Q C", [tipoChapa]), await novoTablet("Q D", [tipoChapa])];
    const p = await novaPessoa("Q", ["cozinheira", "atendente"]);
    try {
      expect((await entrarId(A.tablet, p)).status).toBe(200);
      const h1 = await conexao();
      await sql`SELECT id FROM usuario WHERE id = ${p} FOR UPDATE`.execute(h1.c);
      const tira = acompanhar(tirarCargo(db, gerente, p, { cargo: "cozinheira" }));
      const w1 = await esperarAtrasDe(h1.pid, () => tira.feito); // tentativa 1: A travado, parada na pessoa
      const h2 = await conexao();
      await sql`SELECT id FROM estacao WHERE id = ${B.id} FOR SHARE`.execute(h2.c);
      await moverDireto(h1.c, p, A.id, B.id);
      await h1.fechar("COMMIT");
      const w2 = await esperarAtrasDe(h2.pid, () => tira.feito); // tentativa 2 parada em B
      const h3 = await conexao();
      await sql`SELECT id FROM estacao WHERE id = ${C.id} FOR SHARE`.execute(h3.c);
      await moverDireto(h2.c, p, B.id, C.id);
      await h2.fechar("COMMIT");
      const w3 = await esperarAtrasDe(h3.pid, () => tira.feito); // tentativa 3 parada em C
      await moverDireto(h3.c, p, C.id, D.id);
      await h3.fechar("COMMIT"); // tentativa 3 vê D: desiste
      expect([w1, w2, w3]).toEqual(["esperando", "esperando", "esperando"]);
      const t = await tira.r;
      expect(t.ok ? "ok" : `${(t.erro as { codigo?: string }).codigo} ${(t.erro as Error).message}`).toBe("conflito Essa pessoa acabou de entrar em outro tablet. Tente de novo.");
      expect(await cargosDe(p), "nenhum cargo tirado").toEqual(["atendente", "cozinheira"]);
      expect(await auditoriasDeTirar(p)).toBe(0);
      expect(await abertas(D.id), "a pessoa continua em D").toEqual([{ usuario_id: p, ativa: true }]);
    } finally {
      await fecharTudo([A.id, B.id, C.id, D.id]);
    }
  });

  it("a entrada também refaz no máximo 3 vezes: a pessoa troca de tablet nas 3 e ela desiste com 409, registrado, sem gravar nada", async () => {
    const [A, B, C, D] = [await novoTablet("Q2 A", [tipoChapa]), await novoTablet("Q2 B", [tipoChapa]), await novoTablet("Q2 C", [tipoChapa]), await novoTablet("Q2 D", [tipoChapa])];
    const X = await novoTablet("Q2 X", [tipoChapa]);
    const p = await novaPessoa("Q2", ["cozinheira"]);
    try {
      expect(A.id).toBeLessThan(X.id);
      expect((await entrarId(A.tablet, p)).status).toBe(200);
      const h1 = await conexao();
      await sql`SELECT id FROM estacao WHERE id = ${A.id} FOR SHARE`.execute(h1.c);
      const entrada = acompanhar(entrarId(X.tablet, p));
      const w1 = await esperarAtrasDe(h1.pid, () => entrada.feito); // tentativa 1 parada em A
      const h2 = await conexao();
      await sql`SELECT id FROM estacao WHERE id = ${B.id} FOR SHARE`.execute(h2.c);
      await moverDireto(h1.c, p, A.id, B.id);
      await h1.fechar("COMMIT"); // tentativa 1 vê B, que não travou: refaz
      const w2 = await esperarAtrasDe(h2.pid, () => entrada.feito);
      const h3 = await conexao();
      await sql`SELECT id FROM estacao WHERE id = ${C.id} FOR SHARE`.execute(h3.c);
      await moverDireto(h2.c, p, B.id, C.id);
      await h2.fechar("COMMIT");
      const w3 = await esperarAtrasDe(h3.pid, () => entrada.feito);
      await moverDireto(h3.c, p, C.id, D.id);
      await h3.fechar("COMMIT"); // tentativa 3 vê D: desiste
      expect([w1, w2, w3]).toEqual(["esperando", "esperando", "esperando"]);
      expect(await status(entrada)).toBe(409);
      expect(await abertas(X.id), "nada gravado em X").toEqual([]);
      expect(await abertas(D.id)).toEqual([{ usuario_id: p, ativa: true }]);
      expect(await recusasDaEntrada(p, X.id)).toEqual(["outro_tablet"]);
    } finally {
      await fecharTudo([A.id, B.id, C.id, D.id, X.id]);
    }
  });

  it("outra pessoa fica ativa enquanto o toque espera na trava, sem o turno acabar: 'A tela mudou' (409, ativo_mudou), não 'Seu turno acabou'", async () => {
    // Pega a conferência do relógio em `turnoAcabou`: a presença de quem tocou continua aberta e o turno dele não acabou.
    const t = await novoTablet("Ativo troca", [tipoCafe]);
    const item = await novoItemCafe();
    try {
      expect((await entrarNo(t.tablet, "cozinheira")).status).toBe(200);
      expect((await entrarNo(t.tablet, "atendente")).status).toBe(200); // ativo
      const x = await segurando(
        (c) => sql`SELECT id FROM estacao WHERE id = ${t.id} FOR UPDATE`.execute(c),
        async (c) => {
          const toque = acompanhar(tocar(t.tablet, item, "preparo"));
          const toqueEsperou = await esperarNaTrava(1, () => toque.feito);
          // Como o toque na foto (`ativarNaEstacao`): ninguém ativo, depois a cozinheira ativa.
          await sql`UPDATE estacao_presenca SET ativa_desde = NULL WHERE estacao_id = ${t.id} AND saiu_em IS NULL`.execute(c);
          await sql`UPDATE estacao_presenca SET ativa_desde = now() WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("cozinheira")!} AND saiu_em IS NULL`.execute(c);
          return { toque, toqueEsperou };
        },
        true,
      );
      expect(x.toqueEsperou).toBe("esperando");
      const turno = await sql<{ aberta: boolean; vale: boolean }>`SELECT saiu_em IS NULL AS aberta, expira_em > now() AS vale FROM estacao_presenca
        WHERE estacao_id = ${t.id} AND usuario_id = ${pessoa.get("atendente")} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(turno.rows[0], "o atendente continua no tablet e o turno dele não acabou").toEqual({ aberta: true, vale: true });
      const resp = await (await x.toque.r as { ok: true; v: Response }).v;
      expect(resp.status).toBe(409);
      expect(((await resp.json()) as { mensagem: string }).mensagem).toMatch(/^A tela mudou/);
      const ev = await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_item_evento WHERE ticket_item_id = ${item}`.execute(db);
      expect(ev.rows[0]!.n).toBe(0);
      const aud = await sql<{ motivo: string }>`SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND resultado = 'recusado' AND alvo_id = ${t.id} ORDER BY id`.execute(db);
      expect(aud.rows).toEqual([{ motivo: "ativo_mudou" }]);
    } finally {
      await fecharTudo([t.id]);
    }
  });

  it("troca de tela com o turno de alguém já acabado: essa pessoa sai como 'expirou', na hora do fim do turno, e não como tela trocada", async () => {
    expect((await entrarNo(tabletCafe, "atendente")).status).toBe(200);
    const desde = (await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM auditoria`.execute(db)).rows[0]!.id;
    // O turno dele acabou há 3 horas e ninguém abriu o tablet desde então (a presença ainda não foi fechada).
    await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '10 hours', expira_em = now() - interval '3 hours' WHERE estacao_id = ${estacaoCafe} AND saiu_em IS NULL`.execute(db);
    try {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoChapa] });
      const p = await sql<{ motivo: string; na_hora: boolean }>`SELECT motivo_saida AS motivo, saiu_em = expira_em AS na_hora FROM estacao_presenca
        WHERE estacao_id = ${estacaoCafe} AND usuario_id = ${pessoa.get("atendente")} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(p.rows[0]).toEqual({ motivo: "expirou", na_hora: true });
      const trocada = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${pessoa.get("atendente")} AND acao = 'estacao.sair' AND alvo_id = ${estacaoCafe} AND detalhes->>'motivo' = 'tela_trocada' AND id > ${desde}::bigint`.execute(db);
      expect(trocada.rows[0]!.n).toBe(0);
      const troca = await sql<{ sairam: number[] }>`SELECT detalhes->'sairam' AS sairam FROM auditoria WHERE acao = 'estacoes.gerenciar' AND alvo_id = ${estacaoCafe} AND detalhes->>'operacao' = 'tela' ORDER BY id DESC LIMIT 1`.execute(db);
      expect(troca.rows[0]!.sairam).toEqual([]);
    } finally {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL WHERE estacao_id = ${estacaoCafe} AND saiu_em IS NULL`.execute(db);
    }
  });

  it("voltar a tela para a da cafeteria não tira ninguém: a cozinha opera as duas", async () => {
    expect((await entrarNo(tabletCafe, "auxiliar_cozinha")).status).toBe(200);
    try {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoChapa] });
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      const p = await sql<{ saiu_em: Date | null }>`SELECT saiu_em FROM estacao_presenca WHERE estacao_id = ${estacaoCafe} AND usuario_id = ${pessoa.get("auxiliar_cozinha")} ORDER BY id DESC LIMIT 1`.execute(db);
      expect(p.rows[0]!.saiu_em).toBeNull();
    } finally {
      await escolherTelaDaEstacao(db, gerente, { estacaoId: estacaoCafe, tela: "tipos", tipos: [tipoCafe] });
      await sairDo(tabletCafe, "auxiliar_cozinha");
    }
  });

  it("código pessoal: atendente, supervisor e gerentes definem o próprio; caixa e financeiro continuam sem", async () => {
    try {
      for (const c of CARGOS) {
        const cookie = await entrarComo(loginDo(c));
        const resp = await r.meuCodigo(req("/api/eu/codigo", "POST", cookie, { codigo: "4827" }));
        const temCodigo = (CARGOS_DA_CAFETERIA as readonly string[]).includes(c);
        expect(resp.status, c).toBe(temCodigo ? 200 : 400);
      }
    } finally {
      // Volta o código de teste da cozinha (outros arquivos entram com ele), mesmo se uma conferência acima falhar.
      await sql`UPDATE usuario SET codigo_hash = (SELECT codigo_hash FROM usuario WHERE login = ${`cafe.cozinheira.${S}`}) WHERE login IN ('cozinheira', 'auxiliar.cozinha')`.execute(db);
      await sql`UPDATE usuario SET codigo_hash = NULL WHERE login IN ('atendente', 'supervisor', 'gerente', 'gerente.geral')`.execute(db);
    }
  });

  it("H6: quem desbloqueia códigos não desbloqueia o próprio (supervisor e gerentes agora têm código); o de outra pessoa, sim", async () => {
    const outro = pessoa.get("atendente")!;
    const supervisor = await atorDoCargo(db, "supervisor");
    await sql`UPDATE usuario SET codigo_bloqueado_em = now() WHERE id = ANY(${[outro, supervisor.usuarioId]}::int[])`.execute(db);
    try {
      const cookie = await entrarComo("supervisor");
      const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number };
      const proprio = await r.desbloquearCodigoDoUsuario(req(`/api/usuarios/${eu.id}/desbloquear-codigo`, "POST", cookie, {}), { id: String(eu.id) });
      expect(proprio.status).toBe(403);
      const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${eu.id} AND acao = 'codigos.desbloquear' AND resultado = 'recusado' AND alvo_id = ${eu.id} AND detalhes->>'motivo' = 'proprio_codigo'`.execute(db);
      expect(recusa.rows[0]!.n).toBe(1);
      const aindaBloqueado = await sql<{ b: boolean }>`SELECT codigo_bloqueado_em IS NOT NULL AS b FROM usuario WHERE id = ${eu.id}`.execute(db);
      expect(aindaBloqueado.rows[0]!.b).toBe(true);
      // O de outra pessoa da unidade, como antes.
      expect((await r.desbloquearCodigoDoUsuario(req(`/api/usuarios/${outro}/desbloquear-codigo`, "POST", cookie, {}), { id: String(outro) })).status).toBe(200);
    } finally {
      await sql`UPDATE usuario SET codigo_bloqueado_em = NULL, codigo_erros = 0 WHERE id = ANY(${[outro, supervisor.usuarioId]}::int[])`.execute(db);
    }
  });
});
