/**
 * O "Acompanhe" público sem conta (ideia 28, S4; decisão 0076; migração 0158), contra PostgreSQL real, só dados fictícios.
 * A página é lida pela loja no papel restrito dela (`erp_loja`). Cobre:
 *  - o link: um por pedido, o MESMO em toda chamada (dez ao mesmo tempo, reenvio à cozinha, chamada de novo depois), só para
 *    pedido com senha (o balcão desde o 1º envio, 0155; a mesa e o delivery nunca), e o banco com só o sal e o resumo (nunca o
 *    segredo);
 *  - a situação (na fila, preparando, pronto, entregue, cancelado), a posição pela fila da cozinha por tipo de produção ("Você
 *    é o próximo", "Você é o 2º") e a previsão (no pedido do app, com o prazo a mais da casa, a mesma conta do link do app);
 *  - a resposta só com a senha, a situação, a posição, a previsão e a hora: nada de nome, itens, valores, telefone, mesa ou id;
 *  - o vencimento (D8): 2 h depois do fim do pedido e no máximo até a meia-noite do dia da senha, no fuso da unidade;
 *  - errado, vencido e inexistente dão o MESMO nulo; ler e dar o link não mexem em estoque, ticket nem senha (RC-01);
 *  - as permissões: a loja só pela função estreita, a regra com o instante de ninguém, o worker sem a tabela.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  abrirRetiradas,
  acompanhePublico,
  CAMPOS_DO_ACOMPANHE,
  cadastrarEstacao,
  chaveDoAcompanhe,
  CODIGO_DE_TESTE,
  conferirChaveDoAcompanhe,
  conferirEstoque,
  enviarRodada,
  entregarRetirada,
  lancarItem,
  linkDoAcompanhe,
  pagarPedidoOnline,
  pegarRetirada,
  ProvedorPixSimulado,
  registrarEntrada,
  resumoDoAcompanhe,
  revisarPedidoOnline,
  revogarEstacao,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  segredoDoAcompanhe,
  simularPagamentoOnline,
  textoDaPosicao,
  tocarItens,
  verPedidoOnline,
  respostaDoAcompanhe,
  type AcompanhePublico,
  type Ator,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, mesaLivreDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let gerente: Ator;
let atendente: Ator;
let unidadeId: number;
let cafe: number;
let burger: number;
let cozinha: { id: number; token: string };
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_CLIENTE = `Cliente Secreto ${s}`;
const OBSERVACAO = `Sem cebola segredo ${s}`;
const PRAZO_EXTRA = 30;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: PRAZO_EXTRA };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const k = chaveDoAcompanhe()!;
/** Pedidos de balcão deste arquivo que ficaram abertos (cancelados no fim: as telas leem os abertos da loja). */
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  loja = await bancoDaLoja(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  unidadeId = gerente.unidadeId!;
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria Acompanhe") })).id;
  // Um tipo de produção só deste arquivo: a fila dele tem só os pedidos daqui (a posição é exata).
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa Acompanhe"), area: "cozinha" })).id;
  cafe = (await salvarProduto(db, gerente, { nome: nome("Café Acompanhe"), categoriaId: cat, precoCentavos: 1234, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne Acompanhe"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger Acompanhe"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  // Elevador deixado por outro arquivo da rodada (producao-telas): com ele, o "Pronto" da cozinha ainda não abre a retirada
  // (falta o "Enviado"). Como retiradas-corrida e lgpd-telefone-calote, os elevadores da unidade saem antes (CI do PR 730).
  for (const e of (
    await sql<{ id: number }>`SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows)
    await revogarEstacao(db, gerente, e.id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  // Começa sem Elevador na unidade (outro arquivo pode ter deixado um; com ele, o Pronto da cozinha não abre a retirada e o
  // teste do Entregue não acha a retirada: CI do PR 740, depois de producao-telas.teste.ts).
  const elevadores = await sql<{ id: number }>`
    SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
    WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db);
  for (const e of elevadores.rows) await revogarEstacao(db, gerente, e.id);
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet Acompanhe") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, prazoExtraMin: 0, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  for (const b of [loja, app, worker]) await b.destroy();
  await db.destroy();
});

/**
 * Um pedido de balcão com um item (com observação e nome, que nunca podem aparecer), enviado à cozinha: a senha do dia nasce
 * no 1º envio, pelo gatilho da 0155. `enviar: false`: fica com a rodada aberta, ainda sem senha.
 */
async function balcao(o: { enviar?: boolean; produtoId?: number } = {}): Promise<number> {
  // Com o nome marcado para a TV (0156): mesmo assim, o nome nunca sai no Acompanhe.
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: NOME_DO_CLIENTE, nomeNaTv: true })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: o.produtoId ?? cafe, quantidade: 1, observacao: OBSERVACAO });
  if (o.enviar === false) return pedidoId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  expect((await efeitos(pedidoId)).senhas).toBe(1);
  return pedidoId;
}
const ticketItens = async (pedidoId: number) =>
  (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
const tocar = async (pedidoId: number, para: "fila" | "preparo" | "pronto") => tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(pedidoId), para });
/** O "Acompanhe" como a loja lê (papel erp_loja). */
/**
 * Toda resposta, em TODA situação (na fila, preparando, pronto, entregue, cancelado), só com a lista fechada de campos e a
 * previsão só com o texto e o horário (revisão do PR 627, L1): conferido a cada leitura deste arquivo.
 */
function soOsCampos<T extends AcompanhePublico | null>(r: T): T {
  if (r) {
    expect(Object.keys(r).sort(), `campos na situação ${r.situacao}`).toEqual([...CAMPOS_DO_ACOMPANHE].sort());
    if (r.previsao) expect(Object.keys(r.previsao).sort()).toEqual(["previstoPara", "texto"]);
  }
  return r;
}
const ver = async (segredo: string) => soOsCampos(await acompanhePublico(loja, segredo));
const senhaDe = async (pedidoId: number) => textoDaSenha((await sql<{ n: number }>`SELECT numero AS n FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number; movimentos: number; senhas: number; links: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos,
        (SELECT count(*)::int FROM pedido_senha WHERE pedido_id = ${pedidoId}) AS senhas,
        (SELECT count(*)::int FROM pedido_acompanhe WHERE pedido_id = ${pedidoId}) AS links`.execute(db)
  ).rows[0]!;

describe("o link do Acompanhe (um por pedido, só o resumo no banco)", () => {
  it("o mesmo segredo em toda chamada: dez ao mesmo tempo, depois de um reenvio à cozinha e de novo; uma linha só; o banco sem o segredo", async () => {
    const pedidoId = await balcao();
    const dez = await Promise.all(Array.from({ length: 10 }, () => linkDoAcompanhe(app, pedidoId)));
    expect(new Set(dez).size).toBe(1);
    const segredo = dez[0]!;
    expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Reenvio: uma rodada nova enviada à cozinha (a senha e o link ficam os mesmos).
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: cafe, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect((await efeitos(pedidoId)).senhas).toBe(1);
    expect(await linkDoAcompanhe(app, pedidoId)).toBe(segredo);
    expect(await linkDoAcompanhe(db, pedidoId)).toBe(segredo);
    const linhas = (await sql<{ sal: Buffer; resumo: Buffer; texto: string }>`SELECT sal, resumo, row_to_json(a)::text AS texto FROM pedido_acompanhe a WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(linhas).toHaveLength(1);
    expect([linhas[0]!.sal.length, linhas[0]!.resumo.length]).toEqual([16, 32]);
    expect(linhas[0]!.resumo.equals(resumoDoAcompanhe(segredo))).toBe(true);
    // Nem o segredo nem o seu formato binário ficam no banco (nem na linha do link nem nos limites).
    expect(linhas[0]!.texto).not.toContain(segredo);
    expect(linhas[0]!.texto).not.toContain(Buffer.from(segredo, "base64url").toString("hex"));
    // O segredo sai do sal e da chave: outra chave (o cofre trocado) não refaz o mesmo link e não devolve um que não abre.
    expect(segredoDoAcompanhe(k, pedidoId, linhas[0]!.sal)).toBe(segredo);
    expect(await linkDoAcompanhe(app, pedidoId, chaveDoAcompanhe({ ERP_CHAVE_ACOMPANHE: randomBytes(32).toString("base64") }))).toBeNull();
    expect(await linkDoAcompanhe(app, pedidoId)).toBe(segredo);
  });

  it("sem senha do dia (a mesa, o delivery, o balcão antes do 1º envio), sem chave no servidor ou pedido inválido: nenhum link", async () => {
    // O balcão com o item lançado e ainda não enviado: sem senha, sem link.
    const antesDoEnvio = await balcao({ enviar: false });
    expect(await linkDoAcompanhe(app, antesDoEnvio)).toBeNull();
    expect(await efeitos(antesDoEnvio)).toMatchObject({ senhas: 0, links: 0 });
    // A mesa enviada à cozinha: nunca ganha senha (0155, D2), nunca tem link.
    const mesa = (await abrirPedido(db, atendente, { tipo: "mesa", mesa: await mesaLivreDeTeste(db, { unidadeId, dosMeus: criados }) })).pedidoId;
    criados.push(mesa);
    const daMesa = await lancarItem(db, atendente, { pedidoId: mesa, produtoId: cafe, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: mesa, rodadaId: daMesa.rodadaId });
    expect(await linkDoAcompanhe(app, mesa)).toBeNull();
    expect(await efeitos(mesa)).toMatchObject({ tickets: 1, senhas: 0, links: 0 });
    // O delivery (entregar no endereço), pago e na cozinha: sem senha, sem link.
    const nomeDoBairro = nome("Bairro Acompanhe");
    const bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === nomeDoBairro)!.id;
    const corpo = {
      chave: `acompanhe-${randomUUID()}`,
      receber: "entrega",
      bairroId,
      endereco: { rua: "Rua do Delivery", numero: "10" },
      itens: [{ produtoId: burger, quantidade: 1 }],
      cliente: { nome: "Bia Entrega Souza", telefone: telefoneDeTeste() },
    };
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null, segredoDaConta: null }, pix);
    await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(worker, { pix: new ProvedorPixSimulado(worker) }) });
    const delivery = (await sql<{ p: number }>`SELECT pedido_id AS p FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.p;
    expect((await efeitos(delivery)).baixas).toBe(1);
    expect(await linkDoAcompanhe(app, delivery)).toBeNull();
    expect(await efeitos(delivery)).toMatchObject({ senhas: 0, links: 0 });
    // O mesmo balcão depois do 1º envio: a senha do dia e o link; a resposta só com a lista fechada, sem o nome anotado (nem com
    // o "sim" da TV) e sem a observação.
    await enviarRodada(db, atendente, { pedidoId: antesDoEnvio, rodadaId: (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${antesDoEnvio}`.execute(db)).rows[0]!.id });
    const segredo = (await linkDoAcompanhe(app, antesDoEnvio))!;
    expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const publico = (await ver(segredo))!;
    expect(publico).toMatchObject({ senha: await senhaDe(antesDoEnvio), situacao: "na_fila" });
    for (const proibido of [NOME_DO_CLIENTE, "Cliente Secreto", OBSERVACAO, "Café Acompanhe", "12,34", "pedidoId", "mesa", "nome", "itens", "Centavos"])
      expect(JSON.stringify(publico)).not.toContain(proibido);
    // Sem a chave no servidor: nenhum link (nem para o balcão com senha).
    const comSenha = await balcao();
    expect(await linkDoAcompanhe(app, comSenha, null)).toBeNull();
    expect((await efeitos(comSenha)).links).toBe(0);
    await expect(linkDoAcompanhe(app, 0)).rejects.toThrow("Pedido inválido.");
    await expect(linkDoAcompanhe(app, 2_147_483_648)).rejects.toThrow("Pedido inválido.");
  });
});

describe("a página pública (papel da loja)", () => {
  it("só a senha, a situação, a posição, a previsão e a hora; na fila, preparando, pronto e entregue; posição pela fila do tipo", async () => {
    // Um tipo de produção só deste caso: a fila dele tem só A e B (a posição é exata).
    const cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria fila") })).id;
    const tipo = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa fila"), area: "cozinha" })).id;
    const produtoId = (await salvarProduto(db, gerente, { nome: nome("Café Acompanhe fila"), categoriaId: cat, precoCentavos: 1234, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
    const a = await balcao({ produtoId });
    const b = await balcao({ produtoId });
    const [sa, sb] = [(await linkDoAcompanhe(app, a))!, (await linkDoAcompanhe(app, b))!];
    const antes = { a: await efeitos(a), b: await efeitos(b) };

    let ra = (await ver(sa))!;
    let rb = (await ver(sb))!;
    // A lista fechada: nada de nome, itens, valores, telefone, mesa ou id interno.
    expect(Object.keys(ra).sort()).toEqual([...CAMPOS_DO_ACOMPANHE].sort());
    expect(Object.keys(ra.previsao!).sort()).toEqual(["previstoPara", "texto"]);
    const texto = JSON.stringify([ra, rb]);
    for (const proibido of [NOME_DO_CLIENTE, OBSERVACAO, "Café Acompanhe", "12,34", "pedidoId", "unidade", "mesa", "nome", "itens", "Centavos"])
      expect(texto).not.toContain(proibido);
    expect(ra).toMatchObject({ senha: await senhaDe(a), situacao: "na_fila", aFrente: 0 });
    expect(rb).toMatchObject({ senha: await senhaDe(b), situacao: "na_fila", aFrente: 1 });
    expect([textoDaPosicao(ra.aFrente!), textoDaPosicao(rb.aFrente!)]).toEqual(["Você é o próximo", "Você é o 2º"]);
    expect(textoDaPosicao(3)).toBe("Você é o 4º");
    expect(Date.parse(rb.previsao!.previstoPara)).toBeGreaterThanOrEqual(Date.parse(ra.previsao!.previstoPara));

    await tocar(a, "preparo");
    ra = (await ver(sa))!;
    expect(ra).toMatchObject({ situacao: "preparando", aFrente: null });
    expect(ra.previsao).not.toBeNull();
    await tocar(a, "pronto");
    ra = (await ver(sa))!;
    expect(ra).toMatchObject({ situacao: "pronto", aFrente: null, previsao: null });
    // Com A pronto, B passa a ser o próximo.
    rb = (await ver(sb))!;
    expect(rb).toMatchObject({ situacao: "na_fila", aFrente: 0 });
    // O atendente toca Peguei e Entregue: entregue (o link ainda vale, 2 h depois do fim; aqui o pedido nem acabou: falta o Pago).
    await abrirRetiradas(db, { pedidoIds: [a] });
    const retirada = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${a} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await pegarRetirada(db, atendente, { retiradaId: retirada });
    expect((await ver(sa))!.situacao).toBe("pronto");
    await entregarRetirada(db, atendente, { retiradaId: retirada });
    expect((await ver(sa))!).toMatchObject({ situacao: "entregue", aFrente: null, previsao: null });

    // Cancelado: aparece cancelado (sem fila nem previsão) enquanto vale.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${b}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect((await ver(sb))!).toMatchObject({ senha: await senhaDe(b), situacao: "cancelado", aFrente: null, previsao: null });

    // Ler (20 vezes) e dar o link de novo não geram baixa, ticket, senha nem outro link (RC-01).
    for (let i = 0; i < 20; i++) await ver(sa);
    await linkDoAcompanhe(app, a);
    const depois = { a: await efeitos(a), b: await efeitos(b) };
    expect({ ...depois.a, movimentos: 0 }).toEqual({ ...antes.a, movimentos: 0 });
    expect(depois.b.tickets).toBe(antes.b.tickets);
    expect(await conferirEstoque(db)).toEqual([]);
  });

  it("pedido do app para retirar (senha da 0147): a mesma previsão do link do app, com o prazo a mais da casa", async () => {
    const corpo = { chave: `acompanhe-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Ana Maria Souza", telefone: telefoneDeTeste() } };
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null, segredoDaConta: null }, pix);
    await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(worker, { pix: new ProvedorPixSimulado(worker) }) });
    const pedidoId = (await sql<{ p: number }>`SELECT pedido_id AS p FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.p;
    const segredo = (await linkDoAcompanhe(app, pedidoId))!;
    expect(segredo).not.toBe(r.acompanhar);
    const publico = (await ver(segredo))!;
    expect(publico).toMatchObject({ senha: await senhaDe(pedidoId), situacao: "na_fila" });
    // O link do app (com tudo) e o Acompanhe (só o mínimo) dizem o mesmo horário: a mesma conta, com o prazo a mais (lidos em
    // instantes diferentes, podem cair dos dois lados de um arredondamento de 5 minutos).
    const doApp = (await verPedidoOnline(loja, r.acompanhar, { simulacao: true, env: DURANTE }))!;
    expect(Math.abs(Date.parse(publico.previsao!.previstoPara) - Date.parse(doApp.acompanhamento!.previsao!.previstoPara!))).toBeLessThanOrEqual(5 * 60_000);
    expect(Date.parse(publico.previsao!.previstoPara) - Date.parse(publico.calculadoEm)).toBeGreaterThanOrEqual(PRAZO_EXTRA * 60_000);
    expect(JSON.stringify(publico)).not.toContain("Ana");
  });
});

// ---------------------------------------------------------------- vencimento (D8), com o instante escolhido

/** Uma unidade só deste caso (o contador de senhas de outro dia não se mistura com o dos outros testes). */
async function novaLoja(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja Acompanhe")} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
}
/**
 * Só no teste: um pedido enviado à cozinha num instante escolhido (no passado), com a senha pelo miolo e o link gravado
 * direto (pelo dono do banco; o link de verdade só nasce enquanto vale). Devolve o pedido e o segredo.
 */
async function pedidoEm(u: number, em: string): Promise<{ pedidoId: number; segredo: string }> {
  const autor = gerente.usuarioId;
  const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${u}, 'balcao', ${NOME_DO_CLIENTE}, 'loja', ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(db);
  await sql`SELECT pedido_senha_dar(${p}, ${em}::timestamptz)`.execute(db);
  const sal = randomBytes(16);
  const segredo = segredoDoAcompanhe(k, p, sal);
  await sql`INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES (${p}, ${sal}, ${resumoDoAcompanhe(segredo)})`.execute(db);
  return { pedidoId: p, segredo };
}
/** Pelo dono do banco, num instante escolhido (a regra com o instante não é de nenhum papel). */
const verEm = async (segredo: string, quando: string) => soOsCampos(await acompanhePublico(db, segredo, { agora: new Date(quando) }));

describe("o vencimento (D8): 2 h depois do fim e no máximo até o fim do dia da senha", () => {
  it("fim do pedido: vale até 2 h depois; depois, o mesmo nulo do link errado", async () => {
    const u = await novaLoja();
    const { pedidoId, segredo } = await pedidoEm(u, "2026-06-10T12:00:00-03:00");
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId}, '2026-06-10T13:00:00-03:00')`.execute(db);
    expect((await verEm(segredo, "2026-06-10T12:30:00-03:00"))?.situacao).toBe("cancelado");
    expect((await verEm(segredo, "2026-06-10T14:59:59-03:00"))?.situacao).toBe("cancelado");
    expect(await verEm(segredo, "2026-06-10T15:00:00-03:00")).toBeNull();
    expect(await verEm(segredo, "2026-06-10T15:00:01-03:00")).toBeNull();
    // Vencido agora: nem a loja lê nem a gestão dá o link (o mesmo pedido).
    expect(await ver(segredo)).toBeNull();
    expect(await linkDoAcompanhe(app, pedidoId)).toBeNull();
  });

  it("sem fim: vale até a meia-noite do dia da senha no fuso da unidade, não no fuso da sessão (e o fim tarde também para na meia-noite)", async () => {
    const u = await novaLoja();
    const { segredo } = await pedidoEm(u, "2026-06-10T21:00:00-03:00");
    expect((await verEm(segredo, "2026-06-10T23:59:59-03:00"))?.senha).toMatch(/^\d{3,}$/);
    expect(await verEm(segredo, "2026-06-11T00:00:00-03:00")).toBeNull();
    // O fuso da sessão não conta.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL TIME ZONE 'Asia/Tokyo'`.execute(trx);
      expect(soOsCampos(await acompanhePublico(trx, segredo, { agora: new Date("2026-06-10T23:30:00-03:00") }))).not.toBeNull();
      expect(await acompanhePublico(trx, segredo, { agora: new Date("2026-06-11T00:00:01-03:00") })).toBeNull();
    });
    // Fim às 23h: as 2 h passariam da meia-noite, mas o dia acabou antes.
    const tarde = await pedidoEm(u, "2026-06-10T22:00:00-03:00");
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${tarde.pedidoId}, 'cancelado', ${gerente.usuarioId}, '2026-06-10T23:00:00-03:00')`.execute(db);
    expect(await verEm(tarde.segredo, "2026-06-10T23:59:00-03:00")).not.toBeNull();
    expect(await verEm(tarde.segredo, "2026-06-11T00:30:00-03:00")).toBeNull();
  });

  it("errado, fora do formato, vencido e inexistente: o MESMO nulo, pela mesma consulta", async () => {
    const u = await novaLoja();
    const vencido = await pedidoEm(u, "2026-06-09T12:00:00-03:00");
    const certo = await balcao();
    const segredoCerto = (await linkDoAcompanhe(app, certo))!;
    for (const errado of [vencido.segredo, randomBytes(32).toString("base64url"), segredoCerto.slice(0, -2) + "zz", "curto", "", "x".repeat(500), "%00", null, 42, { a: 1 }])
      expect(await acompanhePublico(loja, errado)).toBeNull();
    expect(await ver(segredoCerto)).not.toBeNull();
  });
});

describe("a saída única da resposta", () => {
  it("respostaDoAcompanhe copia só a lista fechada (um campo a mais, em qualquer situação, não sai)", () => {
    const comSobra = { senha: "007", situacao: "cancelado", aFrente: null, previsao: { texto: "em 10 min", previstoPara: "2026-06-10T15:00:00.000Z", pedidoId: 9 }, calculadoEm: "2026-06-10T14:50:00.000Z", nome: "Fulano", pedidoId: 9 };
    const r = respostaDoAcompanhe(comSobra as unknown as AcompanhePublico);
    expect(r).toEqual({ senha: "007", situacao: "cancelado", aFrente: null, previsao: { texto: "em 10 min", previstoPara: "2026-06-10T15:00:00.000Z" }, calculadoEm: "2026-06-10T14:50:00.000Z" });
  });
});

describe("a chave do link (ERP_CHAVE_ACOMPANHE, só no cofre)", () => {
  it("de mentira só nos testes e no desenvolvimento; fora deles, sem a chave ou com uma torta, nula; torta recusa a partida, faltando dá a mensagem do registro", () => {
    const valor = randomBytes(32).toString("base64");
    expect(chaveDoAcompanhe({ NODE_ENV: "test" })).not.toBeNull();
    expect(conferirChaveDoAcompanhe({ NODE_ENV: "test" })).toBeNull();
    expect(chaveDoAcompanhe({ ERP_AMBIENTE: "desenvolvimento" })).not.toBeNull();
    for (const env of [{ NODE_ENV: "production" }, { ERP_AMBIENTE: "homologacao" }, { ERP_AMBIENTE: "treino" }, { ERP_AMBIENTE: "producao", NODE_ENV: "test" }]) {
      expect(chaveDoAcompanhe(env), JSON.stringify(env)).toBeNull();
      // Faltando: a mensagem clara para o registro (o compose é quem exige no ar); torta: recusa a partida.
      expect(conferirChaveDoAcompanhe(env)).toMatch(/ERP_CHAVE_ACOMPANHE vazia/);
      expect(() => conferirChaveDoAcompanhe({ ...env, ERP_CHAVE_ACOMPANHE: "curta" })).toThrow(/32 bytes em base64/);
      expect(conferirChaveDoAcompanhe({ ...env, ERP_CHAVE_ACOMPANHE: valor })).toBeNull();
    }
    // A mensagem nunca leva o valor da chave.
    try {
      conferirChaveDoAcompanhe({ NODE_ENV: "production", ERP_CHAVE_ACOMPANHE: valor.slice(0, 20) });
    } catch (e) {
      expect((e as Error).message).not.toContain(valor.slice(0, 20));
    }
    // A mesma chave dá o mesmo link; outra chave, outro (e a chave das entregas não entra mais na conta).
    const sal = randomBytes(16);
    const k1 = chaveDoAcompanhe({ ERP_CHAVE_ACOMPANHE: valor, NODE_ENV: "production" })!;
    expect(segredoDoAcompanhe(k1, 7, sal)).toBe(segredoDoAcompanhe(chaveDoAcompanhe({ ERP_CHAVE_ACOMPANHE: valor })!, 7, sal));
    expect(segredoDoAcompanhe(k1, 7, sal)).not.toBe(segredoDoAcompanhe(k, 7, sal));
  });
});

describe("permissões", () => {
  it("a loja só pela função estreita; a regra com o instante de ninguém; a gestão grava o link; o worker sem a tabela", async () => {
    const msg = async (p: Promise<unknown>) => String(await p.then(() => "ok", (e: Error) => e.message));
    expect(await msg(sql`SELECT * FROM pedido_acompanhe LIMIT 1`.execute(loja))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM acompanhe_do_link_em(${randomBytes(32)}, now())`.execute(loja))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM acompanhe_do_link_em(${randomBytes(32)}, now())`.execute(app))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM acompanhe_do_link(${randomBytes(32)})`.execute(app))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM acompanhe_do_link(${randomBytes(32)})`.execute(worker))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM pedido_acompanhe LIMIT 1`.execute(worker))).toMatch(/permission denied/);
    expect(await msg(sql`SELECT * FROM acompanhe_do_link(${randomBytes(32)})`.execute(loja))).toBe("ok");
    // Só de inserção (RC-17): nem a gestão nem o dono mudam ou apagam um link.
    const p = await balcao();
    await linkDoAcompanhe(app, p);
    expect(await msg(sql`UPDATE pedido_acompanhe SET sal = ${randomBytes(16)} WHERE pedido_id = ${p}`.execute(app))).not.toBe("ok");
    expect(await msg(sql`DELETE FROM pedido_acompanhe WHERE pedido_id = ${p}`.execute(db))).not.toBe("ok");
  });
});
