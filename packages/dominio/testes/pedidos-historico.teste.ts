/**
 * Histórico de pedidos: busca e linha do tempo (E15 parte 2; RC-17 critérios 1, 3 e 5; decisão 0036).
 * Contra PostgreSQL real. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  abrirRetiradas,
  buscarPedidos,
  cadastrarEstacao,
  cancelarItemEnviado,
  CODIGO_DE_TESTE,
  confirmarTicketsRecebidos,
  criarUsuario,
  entrar,
  entregarRetirada,
  enviarPeloElevador,
  enviarRodada,
  ErroDeRegra,
  escolherComoReceber,
  escolherTelaDaEstacao,
  lancarItem,
  linhaDoTempo,
  opcoesDaBusca,
  pegarRetirada,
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
let aux: number;
let cozinha: { id: number; token: string };
let elevador: { id: number; token: string };
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e15h.${cargo.replace("_", ".")}.${++n}.${sufixo}`;
  await criarUsuario(db, adm, { nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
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
  aux = (await atorDoCargo(db, "auxiliar_cozinha", "auxiliar.cozinha")).usuarioId;
  cat = (await salvarCategoria(db, gerente, { nome: `Histórico ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa H ${sufixo}`, area: "cozinha" })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: `Cafeteria H ${sufixo}`, area: "cafeteria" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
  elevador = await cadastrarEstacao(db, gerente, { nome: nome("Elevador") });
  await escolherTelaDaEstacao(db, gerente, { estacaoId: elevador.id, tela: "elevador", tipos: [] });
  await entrarNaEstacao(db, elevador.token, { usuarioId: aux, codigo: CODIGO_DE_TESTE });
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

/** Pedido de balcão de `quem` com um hambúrguer (2x) e um café; devolve ids úteis. */
async function pedido(quem: Ator, cliente = "Cliente Teste", opcoes: { enviar?: boolean; modo?: "junto" | "partes" } = {}) {
  const burger = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const cafezinho = await salvarProduto(db, gerente, { nome: nome("Café"), categoriaId: cat, precoCentavos: 500, tipoProducaoId: cafe, tempoPreparoMin: 2 });
  const { pedidoId } = await abrirPedido(db, quem, { tipo: "balcao", nome: cliente });
  await lancarItem(db, quem, { pedidoId, produtoId: burger.id, quantidade: 2 });
  const b = await lancarItem(db, quem, { pedidoId, produtoId: cafezinho.id, quantidade: 1 });
  if (opcoes.modo) await escolherComoReceber(db, quem, { pedidoId, rodadaId: b.rodadaId, modo: opcoes.modo });
  if (opcoes.enviar !== false) await enviarRodada(db, quem, { pedidoId, rodadaId: b.rodadaId });
  const itens = (
    await sql<{ id: number; tipo: number; ticket: number }>`
      SELECT i.id::int AS id, t.tipo_producao_id AS tipo, t.id AS ticket FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      WHERE t.rodada_id = ${b.rodadaId} ORDER BY i.id`.execute(db)
  ).rows;
  return {
    pedidoId,
    rodadaId: b.rodadaId,
    burger: burger.nome,
    burgerItem: itens.find((i) => i.tipo === chapa)?.id ?? 0,
    cafeItem: itens.find((i) => i.tipo === cafe)?.id ?? 0,
    tickets: itens.map((i) => i.ticket),
    cafePedidoItem: b.itemId,
  };
}
const toque = (ids: number[], para: "fila" | "preparo" | "pronto") => tocarItens(db, cozinha.token, { ticketItemIds: ids, para });
const ids = async (a: Ator, filtros: Record<string, unknown>) => (await buscarPedidos(db, a, filtros)).pedidos.map((p) => p.id);

describe("linha do tempo (critérios 1 e 5)", () => {
  it("pedido que percorre todas as etapas mostra cada uma, com autor, lugar e hora; os tempos batem com os registros", async () => {
    const p = await pedido(atendente, "Cliente Linha", { modo: "partes" });
    await confirmarTicketsRecebidos(db, cozinha.token, { ticketIds: [...new Set(p.tickets)] });
    await toque([p.burgerItem], "fila");
    await toque([p.burgerItem, p.cafeItem], "preparo");
    await toque([p.burgerItem, p.cafeItem], "pronto");
    await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId });
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    const rids = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${p.pedidoId} ORDER BY id`.execute(db)).rows.map((r) => r.id);
    expect(rids).toHaveLength(2);
    await subirRetiradas(db, { agora: new Date(Date.now() + 61_000) });
    for (const rid of rids) {
      await pegarRetirada(db, colega, { retiradaId: rid });
      await entregarRetirada(db, colega, { retiradaId: rid });
    }
    await cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: p.cafePedidoItem, quantidade: 1, materialServe: false, motivoTipo: "lancado_errado", motivo: "Lançou a mais", chave: randomUUID() });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'fechado', ${supervisor.usuarioId})`.execute(db);

    const l = await linhaDoTempo(db, gerente, p.pedidoId);
    expect(l.rotulo).toBe("Balcão: Cliente Linha");
    expect(l.situacao).toBe("fechado");
    const tipos = new Set(l.eventos.map((e) => e.tipo));
    for (const t of ["pedido", "item", "receber", "envio", "estoque", "cozinha", "producao", "alteracao", "aviso", "entrega", "fim"]) expect(tipos, t).toContain(t);
    const texto = (t: RegExp) => l.eventos.find((e) => t.test(e.texto))!;
    expect(texto(/^Pedido \d+ aberto/).quem).toBe(atendente.nome);
    expect(texto(/^Como receber: o que ficar pronto, pode trazer/).quem).toBe(atendente.nome);
    expect(texto(/^Enviou para a produção \(3 itens\)/).quem).toBe(atendente.nome);
    expect(texto(/^A tela recebeu/).onde).toContain("Tablet");
    expect(texto(/^Iniciou o preparo: 2x/).quem).toBe((await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${coz}`.execute(db)).rows[0]!.nome);
    expect(texto(/^Enviado pelo elevador/).onde).toContain("Elevador");
    expect(texto(/^Pronto para buscar \(parte da cozinha\): aviso para/).texto).toContain(atendente.nome);
    expect(texto(/^Ninguém pegou/).atraso).toBe(true);
    expect(texto(/^Peguei/).quem).toBe(colega.nome);
    expect(texto(/^Entregue/).quem).toBe(colega.nome);
    expect(texto(/^Tirou 1x .* depois do envio\. Lançado errado: Lançou a mais\. Material virou perda/).quem).toBe(atendente.nome);
    expect(texto(/^Pedido fechado/).quem).toBe(supervisor.nome);
    // Cada evento tem hora; em ordem; o tempo desde o anterior bate com as horas.
    for (let i = 1; i < l.eventos.length; i++) {
      const a = Date.parse(l.eventos[i - 1]!.em);
      const b = Date.parse(l.eventos[i]!.em);
      expect(b).toBeGreaterThanOrEqual(a);
      expect(l.eventos[i]!.desdeAnteriorS).toBe(Math.round((b - a) / 1000));
    }
    // Tempo de preparo do hambúrguer = Pronto menos Iniciar, gravados no banco; padrão 10 min.
    const reg = (
      await sql<{ situacao: string; em: Date }>`SELECT situacao, em FROM producao_item_evento WHERE ticket_item_id = ${p.burgerItem} ORDER BY id`.execute(db)
    ).rows;
    const preparo = l.tempos[0]!.etapas.find((e) => e.rotulo.endsWith(": preparo") && e.rotulo.startsWith(p.burger))!;
    const esperado = (reg.find((r) => r.situacao === "pronto")!.em.getTime() - reg.find((r) => r.situacao === "preparo")!.em.getTime()) / 1000;
    expect(preparo.segundos).toBeCloseTo(esperado, 3);
    expect(preparo.padraoS).toBe(600);
    expect(preparo.atraso).toBe(false);
    const nomes = l.tempos[0]!.etapas.map((e) => e.rotulo);
    expect(nomes).toEqual(expect.arrayContaining(["Até a cozinha ver", "Até pegar (cozinha)", "Até pegar (cafeteria)", "Até entregar (cozinha)", "Do envio até a entrega"]));
    // Subiu para todos (gravado como se 1 minuto tivesse passado): o Peguei veio depois do aviso; não é atraso de verdade aqui.
    expect(l.tempos[0]!.etapas.find((e) => e.rotulo === "Até pegar (cozinha)")!.padraoS).toBe(60);
    expect(l.tempos[0]!.etapas.some((e) => e.rotulo.endsWith(": no elevador"))).toBe(true);
  });

  it("alterar ou apagar registro antigo do pedido é recusado pelo banco, e a linha do tempo não muda (critério 2)", async () => {
    const p = await pedido(atendente, "Cliente Imutavel");
    await toque([p.cafeItem], "preparo");
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'fechado', ${supervisor.usuarioId})`.execute(db);
    const antes = await linhaDoTempo(db, gerente, p.pedidoId);
    const tentativas = [
      sql`DELETE FROM pedido WHERE id = ${p.pedidoId}`,
      sql`DELETE FROM pedido_item WHERE rodada_id = ${p.rodadaId}`,
      sql`UPDATE pedido_rodada SET criada_em = criada_em - interval '1 hour' WHERE id = ${p.rodadaId}`,
      sql`UPDATE producao_ticket_item SET quantidade = quantidade WHERE id = ${p.cafeItem}`,
      sql`UPDATE producao_item_evento SET em = em - interval '1 hour' WHERE ticket_item_id = ${p.cafeItem}`,
      sql`DELETE FROM producao_item_evento WHERE ticket_item_id = ${p.cafeItem}`,
      sql`UPDATE pedido_fim SET situacao = 'cancelado' WHERE pedido_id = ${p.pedidoId}`,
      sql`DELETE FROM pedido_fim WHERE pedido_id = ${p.pedidoId}`,
      sql`UPDATE outbox_evento SET criado_em = criado_em WHERE id = (SELECT max(id) FROM outbox_evento)`,
    ];
    // Cada tentativa é recusada pelo gatilho do banco (não por erro de digitação na consulta).
    for (const t of tentativas) {
      const erro = await t.execute(db).then(
        () => null,
        (e: Error) => e.message,
      );
      expect(erro).not.toBeNull();
      expect(erro).not.toMatch(/does not exist|syntax|não existe/);
      expect(erro).toMatch(/RC-17|não|enviad/i);
    }
    expect(await linhaDoTempo(db, gerente, p.pedidoId)).toEqual(antes);
  });

  it("preparo acima do padrão e toque desfeito aparecem como tal", async () => {
    const p = await pedido(atendente);
    await toque([p.cafeItem], "preparo");
    // Iniciou há 5 min (o café tem padrão de 2 min).
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
              VALUES (${p.cafeItem}, 'preparo', 120, ${coz}, ${cozinha.id}, now() - interval '5 minutes')`.execute(db);
    await toque([p.cafeItem], "pronto");
    const l = await linhaDoTempo(db, gerente, p.pedidoId);
    // O Iniciar que vale é o último gravado (há 5 min): Pronto agora passou do padrão de 2 min.
    expect(l.eventos.find((e) => e.texto.startsWith("Pronto: 1x"))!.atraso).toBe(true);
    expect(l.tempos[0]!.etapas.find((e) => e.rotulo.endsWith(": preparo"))!.atraso).toBe(true);
    const ultimo = (await sql<{ id: string }>`SELECT e.id::text AS id FROM producao_item_evento e WHERE e.ticket_item_id = ${p.cafeItem} ORDER BY e.id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id) VALUES (${p.cafeItem}, 'desfeito', ${ultimo}::bigint, ${coz}, ${cozinha.id})`.execute(db);
    const l2 = await linhaDoTempo(db, gerente, p.pedidoId);
    expect(l2.eventos.some((e) => e.texto.startsWith("Desfez o último toque"))).toBe(true);
    expect(l2.eventos.map((e) => e.texto)).toContainEqual(expect.stringMatching(/^Pronto: 1x.*\(desfeito\)/));
  });
});

describe("busca (critério 3) e quem vê o quê", () => {
  it("cada filtro devolve o pedido certo", async () => {
    const a = await pedido(atendente, `Ana ${sufixo}`);
    const b = await pedido(colega, `Bia ${sufixo}`, { enviar: false });
    await toque([a.burgerItem], "preparo");
    const todos = async (f: Record<string, unknown>) => ids(gerente, f);
    expect(await todos({ numero: a.pedidoId })).toEqual([a.pedidoId]);
    expect(await todos({ cliente: `ana ${sufixo}` })).toEqual([a.pedidoId]);
    expect(await todos({ cliente: `Bia ${sufixo}` })).toEqual([b.pedidoId]);
    expect(await todos({ produto: a.burger })).toEqual([a.pedidoId]);
    expect(await todos({ atendente: colega.usuarioId, cliente: sufixo })).toEqual([b.pedidoId]);
    expect(await todos({ cozinha: coz, cliente: `Ana ${sufixo}` })).toEqual([a.pedidoId]);
    expect(await todos({ canal: "balcao", numero: a.pedidoId })).toEqual([a.pedidoId]);
    expect(await todos({ canal: "mesa", numero: a.pedidoId })).toEqual([]);
    expect(await todos({ situacao: "aberto", numero: a.pedidoId })).toEqual([a.pedidoId]);
    expect(await todos({ situacao: "entregue", numero: a.pedidoId })).toEqual([]);
    // Valor: 2 x 25,00 + 5,00 = 55,00 enviados; o pedido não enviado vale 0.
    expect(await todos({ valorDe: 5500, valorAte: 5500, cliente: sufixo })).toEqual([a.pedidoId]);
    expect(await todos({ valorAte: 0, cliente: sufixo })).toEqual([b.pedidoId]);
    // Data e hora (no fuso da unidade).
    const hoje = (await sql<{ d: string; h: string }>`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d, to_char(now() AT TIME ZONE 'America/Sao_Paulo' - interval '1 hour', 'HH24:MI') AS h`.execute(db)).rows[0]!;
    expect(await todos({ de: hoje.d, ate: hoje.d, numero: a.pedidoId })).toEqual([a.pedidoId]);
    expect(await todos({ de: "2020-01-01", ate: "2020-01-02", numero: a.pedidoId })).toEqual([]);
    if (hoje.h < "23:00") expect(await todos({ horaDe: hoje.h, numero: a.pedidoId })).toEqual([a.pedidoId]);
    // Linha da lista.
    const linha = (await buscarPedidos(db, gerente, { numero: a.pedidoId })).pedidos[0]!;
    expect(linha).toMatchObject({ rotulo: `Balcão: Ana ${sufixo}`, canal: "balcao", abertoPor: atendente.nome, itens: 3, totalCentavos: 5500, situacao: "aberto" });
  });

  it("situações: entregue (marcada na comanda ou pelas retiradas), fechado e cancelado", async () => {
    const e = await pedido(atendente, `Entregue ${sufixo}`);
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${e.rodadaId}, ${atendente.usuarioId})`.execute(db);
    const f = await pedido(atendente, `Fechado ${sufixo}`);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${f.pedidoId}, 'fechado', ${supervisor.usuarioId})`.execute(db);
    const c = await pedido(atendente, `Cancelado ${sufixo}`);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${c.pedidoId}, 'cancelado', ${supervisor.usuarioId})`.execute(db);
    // Pode trazer: entregue só quando as duas partes forem entregues.
    const pt = await pedido(atendente, `Partes ${sufixo}`, { modo: "partes" });
    await toque([pt.burgerItem, pt.cafeItem], "pronto");
    await enviarPeloElevador(db, elevador.token, { pedidoId: pt.pedidoId });
    await abrirRetiradas(db, { pedidoIds: [pt.pedidoId] });
    const rets = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pt.pedidoId} ORDER BY id`.execute(db)).rows;
    expect(rets).toHaveLength(2);
    await pegarRetirada(db, atendente, { retiradaId: rets[0]!.id });
    await entregarRetirada(db, atendente, { retiradaId: rets[0]!.id });
    expect((await buscarPedidos(db, gerente, { numero: pt.pedidoId })).pedidos[0]!.situacao).toBe("aberto");
    await pegarRetirada(db, atendente, { retiradaId: rets[1]!.id });
    await entregarRetirada(db, atendente, { retiradaId: rets[1]!.id });
    const situacao = async (id: number) => (await buscarPedidos(db, gerente, { numero: id })).pedidos[0]!.situacao;
    expect([await situacao(e.pedidoId), await situacao(f.pedidoId), await situacao(c.pedidoId), await situacao(pt.pedidoId)]).toEqual(["entregue", "fechado", "cancelado", "entregue"]);
    expect(await ids(gerente, { situacao: "cancelado", cliente: sufixo })).toEqual([c.pedidoId]);
  });

  it("atendente vê só os próprios; supervisor, caixa e gerente veem todos; outra unidade não vê", async () => {
    const meu = await pedido(atendente, `Meu ${sufixo}`);
    const dele = await pedido(colega, `Dele ${sufixo}`);
    expect(await ids(atendente, { cliente: `${sufixo}` })).toContain(meu.pedidoId);
    expect(await ids(atendente, { cliente: `${sufixo}` })).not.toContain(dele.pedidoId);
    expect(await ids(atendente, { numero: dele.pedidoId })).toEqual([]);
    expect((await erroDe(linhaDoTempo(db, atendente, dele.pedidoId))).codigo).toBe("nao_encontrado");
    expect((await linhaDoTempo(db, atendente, meu.pedidoId)).id).toBe(meu.pedidoId);
    for (const quem of [supervisor, caixa, gerente]) expect(await ids(quem, { numero: dele.pedidoId })).toEqual([dele.pedidoId]);
    // Filtros de pessoas só para quem vê todos.
    expect(await opcoesDaBusca(db, atendente)).toEqual({ verTodos: false, atendentes: [], cozinha: [] });
    const op = await opcoesDaBusca(db, supervisor);
    expect(op.atendentes.map((p) => p.id)).toEqual(expect.arrayContaining([atendente.usuarioId, colega.usuarioId]));
    expect(op.cozinha.map((p) => p.id)).toContain(coz);
    // Outra unidade.
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Filial ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
    const deFora: Ator = { ...supervisor, unidadeId: filial };
    expect(await ids(deFora, { numero: dele.pedidoId })).toEqual([]);
    expect((await erroDe(linhaDoTempo(db, deFora, dele.pedidoId))).codigo).toBe("nao_encontrado");
    // Sem permissão: cozinheira não vê pedidos aqui.
    const cozinheira = await atorDoCargo(db, "cozinheira");
    expect((await erroDe(buscarPedidos(db, cozinheira, {}))).codigo).toBe("sem_permissao");
  });

  it("filtros inválidos e campos a mais são recusados; busca com curinga não escapa", async () => {
    expect((await erroDe(buscarPedidos(db, gerente, { numero: "1" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarPedidos(db, gerente, { de: "04/12/2026" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarPedidos(db, gerente, { horaDe: "25:00" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarPedidos(db, gerente, { situacao: "pago" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarPedidos(db, gerente, { extra: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarPedidos(db, gerente, { cliente: "x".repeat(41) }))).codigo).toBe("dados_invalidos");
    expect(await ids(gerente, { cliente: "%", numero: 1 })).toEqual([]);
    expect((await erroDe(linhaDoTempo(db, gerente, "abc"))).codigo).toBe("nao_encontrado");
    expect((await erroDe(buscarPedidos(db, null, {}))).codigo).toBe("nao_autenticado");
  });

  it("mesa: pelo número da mesa", async () => {
    // Uma mesa livre (outros testes podem ter deixado mesa aberta).
    let achado: { pedidoId: number; numero: number } | null = null;
    for (let numero = 2; numero <= 20 && !achado; numero++) {
      try {
        achado = { pedidoId: (await abrirPedido(db, atendente, { tipo: "mesa", mesa: `m${numero}` })).pedidoId, numero };
      } catch (e) {
        if (!(e instanceof ErroDeRegra)) throw e;
      }
    }
    const { pedidoId, numero } = achado!;
    expect(await ids(gerente, { mesa: numero, numero: pedidoId })).toEqual([pedidoId]);
    expect(await ids(gerente, { mesa: numero + 1, numero: pedidoId })).toEqual([]);
    expect((await linhaDoTempo(db, gerente, pedidoId)).canal).toBe("mesa");
  });
});
