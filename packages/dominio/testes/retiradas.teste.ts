/**
 * Aviso ao atendente, Peguei e Entregue (E15; RC-10 critérios 4 a 6; RC-17 critérios 2 e 4;
 * decisão 0036). Contra PostgreSQL real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  abrirRetiradas,
  cadastrarEstacao,
  desfazerToque,
  pedidosDosToques,
  revisarRetiradas,
  cancelarItemEnviado,
  CODIGO_DE_TESTE,
  cpfFicticio, criarUsuario,
  entrar,
  entregarRetirada,
  entregasDoPedido,
  enviarPeloElevador,
  enviarRodada,
  ErroDeRegra,
  escolherComoReceber,
  escolherTelaDaEstacao,
  lancarItem,
  marcarRodadaEntregue,
  minhasRetiradas,
  pegarRetirada,
  pode,
  registrarEntrada,
  revogarEstacao,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  subirRetiradas,
  tocarItens,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { entrarNaEstacao } from "../src/estacao";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let colega: Ator;
let supervisor: Ator;
let caixa: Ator;
let unidadeId: number;
let cat: number;
let chapa: number;
let cafe: number;
let carne: number;
let coz: number;
let cozinha: { id: number; token: string };
let elevador: { id: number; token: string };
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e15.${cargo.replace("_", ".")}.${++n}.${sufixo}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  colega = await pessoa("atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  caixa = await atorDoCargo(db, "caixa");
  coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cat = (await salvarCategoria(db, gerente, { nome: `Retirada ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa R ${sufixo}`, area: "cozinha" })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: `Cafeteria R ${sufixo}`, area: "cafeteria" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  // Começa sem Elevador na unidade (outros arquivos de teste podem ter deixado um).
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
});
afterAll(async () => {
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  await db.destroy();
});

async function elevadores(): Promise<number[]> {
  return (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows.map((r) => r.id);
}

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Pedido de balcão enviado por `quem`: 2 hambúrgueres (cozinha) e 1 café (cafeteria), ou só um deles. */
async function enviarPedido(opcoes: { quem?: Ator; modo?: "junto" | "partes"; areas?: ("cozinha" | "cafeteria")[] } = {}) {
  const quem = opcoes.quem ?? atendente;
  const areas = opcoes.areas ?? ["cozinha", "cafeteria"];
  const { pedidoId } = await abrirPedido(db, quem, { tipo: "balcao", nome: "Cliente Teste" });
  let rodadaId = 0;
  let burgerPedidoItem = 0;
  let cafePedidoItem = 0;
  if (areas.includes("cozinha")) {
    const burger = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
    const a = await lancarItem(db, quem, { pedidoId, produtoId: burger.id, quantidade: 2 });
    rodadaId = a.rodadaId;
    burgerPedidoItem = a.itemId;
  }
  if (areas.includes("cafeteria")) {
    const cafezinho = await salvarProduto(db, gerente, { nome: nome("Café"), categoriaId: cat, precoCentavos: 500, tipoProducaoId: cafe, tempoPreparoMin: 2 });
    const b = await lancarItem(db, quem, { pedidoId, produtoId: cafezinho.id, quantidade: 1 });
    rodadaId = b.rodadaId;
    cafePedidoItem = b.itemId;
  }
  if (opcoes.modo) await escolherComoReceber(db, quem, { pedidoId, rodadaId, modo: opcoes.modo });
  const r = await enviarRodada(db, quem, { pedidoId, rodadaId });
  const itens = (
    await sql<{ id: number; tipo: number }>`
      SELECT i.id::int AS id, t.tipo_producao_id AS tipo FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      WHERE t.rodada_id = ${rodadaId} ORDER BY i.id`.execute(db)
  ).rows;
  return {
    pedidoId,
    rodadaId,
    tickets: r.tickets.length,
    burgerItem: itens.find((i) => i.tipo === chapa)?.id ?? 0,
    cafeItem: itens.find((i) => i.tipo === cafe)?.id ?? 0,
    burgerPedidoItem,
    cafePedidoItem,
  };
}

const pronto = (...ids: number[]) => tocarItens(db, cozinha.token, { ticketItemIds: ids, para: "pronto" });
const retiradasDe = async (pedidoId: number) =>
  (
    await sql<{ id: number; parte: string; locais: string[]; para_usuario: number }>`
      SELECT id, parte, locais, para_usuario FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)
  ).rows;
const eventosDe = async (retiradaId: number) =>
  (await sql<{ tipo: string; por: number | null }>`SELECT tipo, por FROM retirada_evento WHERE retirada_id = ${retiradaId} ORDER BY id`.execute(db)).rows;
const contar = async (tabela: "estoque_movimento" | "producao_ticket", pedidoId: number) =>
  tabela === "estoque_movimento"
    ? Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n)
    : Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);
const aguardando = async (a: Ator) => (await minhasRetiradas(db, a)).aguardando;

describe("sem Elevador na unidade: a cozinha conta quando fica pronta", () => {
  it("tudo junto (padrão): um aviso só quando as duas áreas acabam, com os dois lugares de busca (critério 4)", async () => {
    const p = await enviarPedido();
    await pronto(p.burgerItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toEqual([]);
    await pronto(p.cafeItem);
    expect((await abrirRetiradas(db, { pedidoIds: [p.pedidoId] })).abertas).toBe(1);
    expect((await abrirRetiradas(db, { pedidoIds: [p.pedidoId] })).abertas).toBe(0);
    const [r] = await retiradasDe(p.pedidoId);
    expect(r!.parte).toBe("tudo");
    expect([...r!.locais].sort()).toEqual(["cafeteria", "cozinha"]);
    expect(r!.para_usuario).toBe(atendente.usuarioId);
    const meu = (await aguardando(atendente)).find((x) => x.id === r!.id)!;
    expect(meu.paraMim).toBe(true);
    expect(meu.subiu).toBe(false);
    expect(meu.itens.map((i) => i.quantidade).sort()).toEqual([1, 2]);
    // O colega não recebe antes de subir.
    expect((await aguardando(colega)).some((x) => x.id === r!.id)).toBe(false);
  });

  it("o que ficar pronto, pode trazer: um aviso por área, cada um com o seu lugar (critério 4)", async () => {
    const p = await enviarPedido({ modo: "partes" });
    expect((await entregasDoPedido(db, p.pedidoId)).get(p.rodadaId)!.modo).toBe("partes");
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect((await retiradasDe(p.pedidoId)).map((r) => [r.parte, r.locais])).toEqual([["cafeteria", ["cafeteria"]]]);
    await pronto(p.burgerItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect((await retiradasDe(p.pedidoId)).map((r) => [r.parte, r.locais])).toEqual([
      ["cafeteria", ["cafeteria"]],
      ["cozinha", ["cozinha"]],
    ]);
    const itens = (await aguardando(atendente)).filter((x) => x.pedidoId === p.pedidoId).map((x) => x.itens.map((i) => i.quantidade));
    expect(itens).toEqual([[1], [2]]);
  });

  it("como receber só muda antes do envio; vale a última escolha", async () => {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" });
    const burger = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger.id, quantidade: 1 });
    await escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: "partes" });
    await escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: "partes" });
    await escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: "junto" });
    expect((await sql<{ modo: string }>`SELECT modo FROM pedido_rodada_receber WHERE rodada_id = ${rodadaId} ORDER BY id`.execute(db)).rows.map((r) => r.modo)).toEqual(["partes", "junto"]);
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect((await erroDe(escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: "partes" }))).codigo).toBe("conflito");
    expect((await erroDe(escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: "outro" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherComoReceber(db, caixa, { pedidoId, rodadaId, modo: "junto" }))).codigo).toBe("sem_permissao");
    // O banco também recusa escolher depois do envio.
    await expect(sql`INSERT INTO pedido_rodada_receber (rodada_id, modo, por) VALUES (${rodadaId}, 'partes', ${atendente.usuarioId})`.execute(db)).rejects.toThrow();
  });

  it("item tirado por inteiro não conta: o aviso sai só com a área que restou", async () => {
    const p = await enviarPedido();
    await cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.cafePedidoItem, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Desistiu do café", chave: randomUUID() });
    await pronto(p.burgerItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const r = await retiradasDe(p.pedidoId);
    expect(r.map((x) => [x.parte, x.locais])).toEqual([["tudo", ["cozinha"]]]);
  });

  it("toque duplo e vários chamados ao mesmo tempo: um aviso só (critério 6)", async () => {
    const p = await enviarPedido();
    await Promise.all([pronto(p.burgerItem, p.cafeItem), pronto(p.burgerItem, p.cafeItem)]);
    await Promise.all(Array.from({ length: 6 }, () => abrirRetiradas(db, { pedidoIds: [p.pedidoId] })));
    await Promise.all([abrirRetiradas(db), abrirRetiradas(db)]);
    const r = await retiradasDe(p.pedidoId);
    expect(r).toHaveLength(1);
    await Promise.all([subirRetiradas(db, { agora: new Date(Date.now() + 61_000) }), subirRetiradas(db, { agora: new Date(Date.now() + 61_000) })]);
    expect(await eventosDe(r[0]!.id)).toEqual([{ tipo: "subiu", por: null }]);
  });
});

describe("Peguei, subida e Entregue (critério 5 do RC-10; critério 4 do RC-17)", () => {
  it("sem Peguei em 60 s sobe para todos; quem pegar primeiro fica com ele", async () => {
    const p = await enviarPedido();
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    // Antes de 60 s: só para quem enviou.
    await subirRetiradas(db);
    expect(await eventosDe(id)).toEqual([]);
    expect((await erroDe(pegarRetirada(db, colega, { retiradaId: id }))).codigo).toBe("conflito");
    // O supervisor ainda não vê.
    expect((await aguardando(supervisor)).some((x) => x.id === id)).toBe(false);
    // Passou 1 minuto: sobe uma vez.
    expect((await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) })).subiram).toBeGreaterThanOrEqual(1);
    await subirRetiradas(db, { agora: new Date(Date.now() + 120_000) });
    expect(await eventosDe(id)).toEqual([{ tipo: "subiu", por: null }]);
    const doColega = (await aguardando(colega)).find((x) => x.id === id)!;
    expect([doColega.paraMim, doColega.subiu, doColega.paraQuem]).toEqual([true, true, expect.stringContaining("Pessoa e15.atendente")]);
    // O supervisor vê o que subiu, mas não pega (não marca entregue).
    const sup = await minhasRetiradas(db, supervisor);
    expect(sup.aguardando.some((x) => x.id === id)).toBe(true);
    expect(sup.podePegar).toBe(false);
    expect((await erroDe(pegarRetirada(db, supervisor, { retiradaId: id }))).codigo).toBe("sem_permissao");
    // Os dois tocam Peguei ao mesmo tempo: um fica, o outro ouve quem pegou.
    const r = await Promise.allSettled([pegarRetirada(db, colega, { retiradaId: id }), pegarRetirada(db, atendente, { retiradaId: id })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const erro = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((erro.reason as ErroDeRegra).codigo).toBe("conflito");
    expect((erro.reason as ErroDeRegra).message).toMatch(/já pegou/);
    const ev = await eventosDe(id);
    expect(ev.filter((e) => e.tipo === "peguei")).toHaveLength(1);
    const quemPegou = ev.find((e) => e.tipo === "peguei")!.por === colega.usuarioId ? colega : atendente;
    const outro = quemPegou === colega ? atendente : colega;
    // Repetir o Peguei não muda nada; para o outro, sai da faixa; para quem pegou, vai para "a entregar".
    await pegarRetirada(db, quemPegou, { retiradaId: id });
    expect((await eventosDe(id)).filter((e) => e.tipo === "peguei")).toHaveLength(1);
    expect((await aguardando(outro)).some((x) => x.id === id)).toBe(false);
    expect((await minhasRetiradas(db, quemPegou)).aEntregar.map((x) => x.id)).toContain(id);
    // Entregue: só quem pegou; repetir não muda nada.
    expect((await erroDe(entregarRetirada(db, outro, { retiradaId: id }))).codigo).toBe("conflito");
    await entregarRetirada(db, quemPegou, { retiradaId: id });
    await entregarRetirada(db, quemPegou, { retiradaId: id });
    expect((await eventosDe(id)).map((e) => e.tipo)).toEqual(["subiu", "peguei", "entregue"]);
    expect((await minhasRetiradas(db, quemPegou)).aEntregar.some((x) => x.id === id)).toBe(false);
    const entrega = (await entregasDoPedido(db, p.pedidoId)).get(p.rodadaId)!;
    expect(entrega.entregue).toBe(true);
    expect(entrega.entreguePor).toBe(quemPegou.nome);
    expect(entrega.entregueEm).not.toBeNull();
  });

  it("Entregue antes do Peguei é recusado; quem enviou pega direto, sem esperar subir", async () => {
    const p = await enviarPedido({ areas: ["cafeteria"] });
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    expect((await erroDe(entregarRetirada(db, atendente, { retiradaId: id }))).codigo).toBe("conflito");
    await pegarRetirada(db, atendente, { retiradaId: id });
    // Pegou: não sobe mais.
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    expect((await eventosDe(id)).map((e) => e.tipo)).toEqual(["peguei"]);
  });

  it("no modo partes, a rodada só fica entregue quando todas as partes foram entregues", async () => {
    const p = await enviarPedido({ modo: "partes" });
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const [a, b] = await retiradasDe(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: a!.id });
    await entregarRetirada(db, atendente, { retiradaId: a!.id });
    expect((await entregasDoPedido(db, p.pedidoId)).get(p.rodadaId)!.entregue).toBe(false);
    await pegarRetirada(db, atendente, { retiradaId: b!.id });
    await entregarRetirada(db, atendente, { retiradaId: b!.id });
    expect((await entregasDoPedido(db, p.pedidoId)).get(p.rodadaId)!.entregue).toBe(true);
  });

  it("quem enviou não está no turno: o aviso já nasce para todos", async () => {
    const fora = await pessoa("atendente");
    const p = await enviarPedido({ quem: fora });
    // Entrou há dois dias e a sessão ainda vale: o turno dela já acabou.
    await db.updateTable("sessao").set({ criada_em: sql<Date>`now() - interval '2 days'` }).where("id", "=", fora.sessaoId!).execute();
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    expect(await eventosDe(id)).toEqual([{ tipo: "subiu", por: null }]);
    expect((await aguardando(colega)).some((x) => x.id === id && x.subiu)).toBe(true);
  });

  it("Entregue da rodada inteira na comanda: uma vez, sem aviso depois; o caixa não marca", async () => {
    const p = await enviarPedido();
    expect((await erroDe(marcarRodadaEntregue(db, caixa, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }))).codigo).toBe("sem_permissao");
    await Promise.all([
      marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }),
      marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }),
    ]);
    expect((await sql`SELECT 1 FROM pedido_rodada_entregue WHERE rodada_id = ${p.rodadaId}`.execute(db)).rows).toHaveLength(1);
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toEqual([]);
    const e = (await entregasDoPedido(db, p.pedidoId)).get(p.rodadaId)!;
    expect(e.entregue).toBe(true);
    expect(e.entreguePor).toBe(atendente.nome);
  });

  it("atendente marca Entregue, mas não marca Pago (só o caixa)", () => {
    expect(pode("atendente", "pedidos.marcar_entregue")).toBe(true);
    expect(pode("atendente", "pagamento.marcar_pago")).toBe(false);
    expect(pode("caixa", "pagamento.marcar_pago")).toBe(true);
    expect(pode("caixa", "pedidos.marcar_entregue")).toBe(false);
  });

  it("outra unidade não vê nem pega o aviso", async () => {
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Filial ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
    // Uma sessão de atendente que trabalha na filial.
    const deFora: Ator = { ...(await pessoa("atendente")), unidadeId: filial };
    const p = await enviarPedido();
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    expect((await aguardando(deFora)).some((x) => x.id === id)).toBe(false);
    expect((await erroDe(pegarRetirada(db, deFora, { retiradaId: id }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(marcarRodadaEntregue(db, deFora, { pedidoId: p.pedidoId, rodadaId: p.rodadaId }))).codigo).toBe("nao_encontrado");
  });

  it("dados inválidos e campos a mais são recusados", async () => {
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: "1" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: 1, extra: true }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: 2_147_483_647 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(minhasRetiradas(db, null))).codigo).toBe("nao_autenticado");
  });
});

/** Pedido de balcão com dois produtos diferentes da mesma área (um item de produção cada). */
async function doisDaMesmaArea(area: "cozinha" | "cafeteria") {
  const tipo = area === "cozinha" ? chapa : cafe;
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" });
  let rodadaId = 0;
  for (let k = 0; k < 2; k++) {
    const prod = await salvarProduto(db, gerente, { nome: nome(area === "cozinha" ? "Burger" : "Café"), categoriaId: cat, precoCentavos: 900, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    if (area === "cozinha") await salvarFicha(db, gerente, { tipo: "produto", produtoId: prod.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
    rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 })).rodadaId;
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const ids = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.id`.execute(db)
  ).rows.map((r) => r.id);
  return { pedidoId, rodadaId, a: ids[0]!, b: ids[1]! };
}
const ultimoToque = async (ticketItemId: number) =>
  Number((await sql<{ id: string }>`SELECT e.id::text AS id FROM producao_item_evento e WHERE e.ticket_item_id = ${ticketItemId} ORDER BY e.id DESC LIMIT 1`.execute(db)).rows[0]!.id);

describe("correções da revisão", () => {
  it("item que ninguém tocou segura o aviso: dois cafés, um pronto e o outro não, não avisam", async () => {
    const p = await doisDaMesmaArea("cafeteria");
    await pronto(p.a);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    await abrirRetiradas(db);
    expect(await retiradasDe(p.pedidoId)).toEqual([]);
    await pronto(p.b);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toHaveLength(1);
  });

  it("Pronto desfeito: o aviso sai da faixa e não aceita Peguei; pronto de novo, nasce outro (uma vez)", async () => {
    const p = await enviarPedido({ areas: ["cafeteria"] });
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const primeira = (await retiradasDe(p.pedidoId))[0]!.id;
    await desfazerToque(db, cozinha.token, { eventoId: await ultimoToque(p.cafeItem) });
    expect(await pedidosDosToques(db, { eventoIds: [await ultimoToque(p.cafeItem)] })).toEqual([p.pedidoId]);
    await Promise.all([revisarRetiradas(db, { pedidoIds: [p.pedidoId] }), revisarRetiradas(db)]);
    expect((await eventosDe(primeira)).map((e) => e.tipo)).toEqual(["desfeito"]);
    expect((await aguardando(atendente)).some((x) => x.id === primeira)).toBe(false);
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: primeira }))).message).toMatch(/desfez/);
    // Desfeito não sobe para todos.
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    expect((await eventosDe(primeira)).map((e) => e.tipo)).toEqual(["desfeito"]);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toHaveLength(1);
    await pronto(p.cafeItem);
    await Promise.all([abrirRetiradas(db, { pedidoIds: [p.pedidoId] }), abrirRetiradas(db, { pedidoIds: [p.pedidoId] })]);
    const r = await retiradasDe(p.pedidoId);
    expect(r).toHaveLength(2);
    expect((await aguardando(atendente)).map((x) => x.id)).toContain(r[1]!.id);
    // Continua pronto: revisar não desfaz.
    await revisarRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await eventosDe(r[1]!.id)).toEqual([]);
  });

  it("um aviso com erro não segura os seguintes, ao abrir e ao desfazer; o erro sobe no fim e a próxima volta tenta de novo", async () => {
    // Três pedidos prontos e o do MEIO com erro: em qualquer ordem que a volta os trate, há um depois dele.
    const pedidos = [await enviarPedido({ areas: ["cozinha"] }), await enviarPedido({ areas: ["cozinha"] }), await enviarPedido({ areas: ["cozinha"] })];
    const doMeio = pedidos[1]!;
    const filtro = { pedidoIds: pedidos.map((p) => p.pedidoId) };
    const comErro = async (tabela: "retirada" | "retirada_evento", quando: string, fazer: () => Promise<void>) => {
      await sql.raw(`CREATE FUNCTION teste_erro_retirada() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${quando} THEN RAISE EXCEPTION 'erro do teste'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER zz_teste_erro BEFORE INSERT ON ${tabela} FOR EACH ROW EXECUTE FUNCTION teste_erro_retirada();`).execute(db);
      try {
        await fazer();
      } finally {
        await sql.raw(`DROP TRIGGER zz_teste_erro ON ${tabela}; DROP FUNCTION teste_erro_retirada();`).execute(db);
      }
    };
    const quantos = () => Promise.all(pedidos.map(async (p) => (await retiradasDe(p.pedidoId)).length));

    for (const p of pedidos) await pronto(p.burgerItem);
    await comErro("retirada", `NEW.pedido_id = ${doMeio.pedidoId}`, async () => {
      await expect(abrirRetiradas(db, filtro)).rejects.toThrow(`1 item com erro (os outros seguiram). O primeiro, rodada ${doMeio.rodadaId}: erro do teste`);
      expect(await quantos()).toEqual([1, 0, 1]);
      // Enquanto o erro continuar, a volta diz de novo e não repete os outros.
      await expect(abrirRetiradas(db, filtro)).rejects.toThrow("erro do teste");
      expect(await quantos()).toEqual([1, 0, 1]);
    });
    expect(await abrirRetiradas(db, filtro)).toEqual({ abertas: 1 });
    expect(await quantos()).toEqual([1, 1, 1]);

    for (const p of pedidos) await desfazerToque(db, cozinha.token, { eventoId: await ultimoToque(p.burgerItem) });
    const retiradas = await Promise.all(pedidos.map(async (p) => (await retiradasDe(p.pedidoId))[0]!.id));
    const desfeitas = async () => (await Promise.all(retiradas.map(eventosDe))).map((e) => e.filter((x) => x.tipo === "desfeito").length);
    await comErro("retirada_evento", `NEW.tipo = 'desfeito' AND NEW.retirada_id = ${retiradas[1]!}`, async () => {
      await expect(revisarRetiradas(db, filtro)).rejects.toThrow(`1 item com erro (os outros seguiram). O primeiro, retirada ${retiradas[1]!}: erro do teste`);
      expect(await desfeitas()).toEqual([1, 0, 1]);
    });
    expect(await revisarRetiradas(db, filtro)).toEqual({ desfeitas: 1 });
    expect(await desfeitas()).toEqual([1, 1, 1]);
  });

  it("enviado por quem não pega (supervisor): o aviso já nasce para todos", async () => {
    const p = await enviarPedido({ quem: supervisor, areas: ["cafeteria"] });
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    expect(await eventosDe(id)).toEqual([{ tipo: "subiu", por: null }]);
    await pegarRetirada(db, atendente, { retiradaId: id });
  });

  it("pedido encerrado ou rodada já entregue: Peguei e Entregue recusados, nada sobe", async () => {
    const p = await enviarPedido({ areas: ["cafeteria"] });
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    await marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: id }))).codigo).toBe("conflito");
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    expect(await eventosDe(id)).toEqual([]);
    expect((await aguardando(atendente)).some((x) => x.id === id)).toBe(false);

    const q = await enviarPedido({ areas: ["cafeteria"] });
    await pronto(q.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [q.pedidoId] });
    const outro = (await retiradasDe(q.pedidoId))[0]!.id;
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${q.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect((await erroDe(pegarRetirada(db, atendente, { retiradaId: outro }))).message).toMatch(/fechado/);
    expect((await erroDe(marcarRodadaEntregue(db, atendente, { pedidoId: q.pedidoId, rodadaId: q.rodadaId }))).message).toMatch(/fechado/);
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    expect(await eventosDe(outro)).toEqual([]);
  });
});

describe("com Elevador na unidade: a cozinha conta quando o Elevador envia", () => {
  it("pronto na cozinha não avisa; Enviar no Elevador avisa o atendente certo com elevador + cafeteria (critério 5)", async () => {
    elevador = await cadastrarEstacao(db, gerente, { nome: nome("Elevador") });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: elevador.id, tela: "elevador", tipos: [] });
    // Outra pessoa no Elevador (cada pessoa fica ativa num tablet só).
    const aux = (await atorDoCargo(db, "auxiliar_cozinha", "auxiliar.cozinha")).usuarioId;
    await entrarNaEstacao(db, elevador.token, { usuarioId: aux, codigo: CODIGO_DE_TESTE });
    const p = await enviarPedido({ quem: colega });
    const baixas = await contar("estoque_movimento", p.pedidoId);
    const tickets = await contar("producao_ticket", p.pedidoId);
    await pronto(p.burgerItem, p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toEqual([]);
    await Promise.all([enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId }), enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })]);
    await Promise.all([abrirRetiradas(db, { pedidoIds: [p.pedidoId] }), abrirRetiradas(db, { pedidoIds: [p.pedidoId] })]);
    const r = await retiradasDe(p.pedidoId);
    expect(r).toHaveLength(1);
    expect([...r[0]!.locais].sort()).toEqual(["cafeteria", "elevador"]);
    expect(r[0]!.para_usuario).toBe(colega.usuarioId);
    expect((await aguardando(colega)).some((x) => x.id === r[0]!.id)).toBe(true);
    expect((await aguardando(atendente)).some((x) => x.id === r[0]!.id)).toBe(false);
    // Peguei e Entregue não baixam estoque nem criam ticket (RC-01).
    await pegarRetirada(db, colega, { retiradaId: r[0]!.id });
    await entregarRetirada(db, colega, { retiradaId: r[0]!.id });
    expect(await contar("estoque_movimento", p.pedidoId)).toBe(baixas);
    expect(await contar("producao_ticket", p.pedidoId)).toBe(tickets);
    expect(baixas).toBeGreaterThan(0);
  });

  it("dois hambúrgueres: o Elevador envia um (o outro ninguém tocou) e não sai aviso", async () => {
    const p = await doisDaMesmaArea("cozinha");
    await pronto(p.a);
    await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId });
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect(await retiradasDe(p.pedidoId)).toEqual([]);
    await pronto(p.b);
    await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId });
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect((await retiradasDe(p.pedidoId)).map((r) => r.locais)).toEqual([["elevador"]]);
  });
});

describe("histórico imutável (RC-17 critério 2)", () => {
  it("o banco recusa alterar ou apagar avisos, escolhas e entregas", async () => {
    const p = await enviarPedido({ areas: ["cafeteria"] });
    await pronto(p.cafeItem);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const id = (await retiradasDe(p.pedidoId))[0]!.id;
    await pegarRetirada(db, atendente, { retiradaId: id });
    await marcarRodadaEntregue(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId });
    await expect(sql`UPDATE retirada SET para_usuario = ${colega.usuarioId} WHERE id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM retirada WHERE id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE retirada_evento SET por = ${colega.usuarioId} WHERE retirada_id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM retirada_evento WHERE retirada_id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE pedido_rodada_entregue SET em = now() WHERE rodada_id = ${p.rodadaId}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM pedido_rodada_entregue WHERE rodada_id = ${p.rodadaId}`.execute(db)).rejects.toThrow();
    await expect(sql`TRUNCATE retirada_evento`.execute(db)).rejects.toThrow();
  });
});
