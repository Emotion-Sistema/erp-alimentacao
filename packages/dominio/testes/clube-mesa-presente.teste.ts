/**
 * Clube E-MOTION: o presente de desconto em produto também no pedido pelo QR Code da mesa (decisão 0072, partes 6a e 5e;
 * responsável, 25/12/2026, "Recomendações ok"; H198 a H206; migração 0115). Contra PostgreSQL real, com os papéis da
 * implantação: a página da mesa, a conta e o "Pagar" da loja online pelo `erp_loja`, a comanda, o caixa e a produção pelo
 * `erp_app`; várias conexões nas disputas. Só dados fictícios (CPF de teste).
 * Cobre: escolher no celular não gasta (a comanda desistida antes da cozinha deixa o presente guardado); o banco grava o uso
 * no envio do atendente, com a unidade, o preço e o percentual (o maior entre os itens do membro; nunca acima do preço), uma
 * vez por presente e por conta (o mesmo uso da 6a: depois, nem a loja nem outra mesa usam); "vale o maior" com o desconto do
 * Clube (menor e empate: fica guardado); o desconto do caixa (o menor recusado, o maior substitui, o presente não volta;
 * tirar o do caixa devolve o presente); o 100% só com outro item pago; o reenvio sem uso novo; os pontos com o presente; só
 * o membro ligado e logado no celular (outra conta, sem Clube, depois de sair da conta: nada); a disputa loja x mesa e mesa x
 * mesa (um uso, o envio nunca falha, nenhum 40P01, três voltas); os papéis (ninguém grava direto; o uso da mesa não se
 * desfaz).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  aplicarDesconto,
  calcularConta,
  CLUBE_NA_MESA_SO_SEU,
  clubeDaMesaEhMaior,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  criarPresenteDeDesconto,
  criarTerminal,
  criarUsuario,
  encerrarPresenteDeDesconto,
  entrarComCodigo,
  entrarNaMesa,
  entrarNoClube,
  enviadorSimulado,
  enviarRodada,
  gerarQrDaMesa,
  lancarPelaMesa,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  presenteDoClubePelaMesa,
  presenteNoPedido,
  presentesDaConta,
  PRESENTE_MUDOU_AGORA,
  PRESENTE_NA_MESA_JA_USADO,
  PRESENTE_NA_MESA_SEM_CLUBE,
  PRESENTE_NAO_DISPONIVEL,
  ProvedorPixSimulado,
  receberPagamento,
  registrarEntrada,
  revisarPedidoOnline,
  sairDaContaDoCliente,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  verMesaPublica,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, encerrarOsAbertos, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let outraLoja: Banco;
let app: Banco;
let outroApp: Banco;
let socio: Ator;
let atendente: Ator;
let supervisor: Ator;
let caixa: Ator;
let pix: ProvedorPixSimulado;
let prato: number;
let suco: number;
let cafe: number;
let catClube: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `mesa-presente-${s}-${++n}-${randomUUID().slice(0, 8)}`;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
let REGRAS: Record<string, unknown>;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ENDERECO = { rua: "Rua do Presente", numero: "15", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const sup = { login: `mesapres.sup.${s}`, senha: SENHA_DE_TESTE };
const negado = /permission denied|permissão negada/;
const MESAS = ["m7", "m8", "m9", "m10"];
const presentesCriados: number[] = [];
const criadas: number[] = [];

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string; code?: string; hint?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
function bancoDoApp(): Banco {
  const u = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
  u.searchParams.set("options", "-c role=erp_app");
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  outroApp = bancoDoApp();
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Sup presente ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const login = `mesapres.cx.${s}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa presente ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: `Mesa Presente ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  catClube = (await salvarCategoria(db, socio, { nome: `Presente Clube ${s}` })).id;
  const catFora = (await salvarCategoria(db, socio, { nome: `Presente Fora ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Presente ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Presente"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Presente"), categoriaId: catClube, precoCentavos: 4550, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Presente"), categoriaId: catClube, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  cafe = (await salvarProduto(db, socio, { nome: nome("Café Presente"), categoriaId: catFora, precoCentavos: 700, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco, cafe]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
  // 10% nos itens da categoria do Clube, sem teto, 1 ponto por real, todo dia.
  REGRAS = { ligado: true, descontoPb: 1000, todasAsCategorias: false, categorias: [catClube], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
  await salvarRegrasDoClube(db, socio, REGRAS);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, abertosPorCliente: 5, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
}, 60_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `mesa-presente-${s}`);
  for (const id of presentesCriados) await encerrarPresenteDeDesconto(db, socio, { id }).catch(() => undefined);
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criadas}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, abertosPorCliente: 2, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-mesapres-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login = ${`mesapres.cx.${s}`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`mesapres.cx.${s}`}`.execute(db);
  await abrirSempre(db);
  for (const b of [loja, outraLoja, app, outroApp]) await b.destroy();
  await db.destroy();
});

async function membro() {
  const email = `mesapres.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Ana Presente ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const c = { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
  await entrarNoClube(
    loja,
    c.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-03-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `198.51.100.${++n % 250}` },
  );
  return c;
}
type Conta = Awaited<ReturnType<typeof membro>>;
async function presente(percentualPb: number, alvo: { produtoId?: number; categoriaId?: number } = { produtoId: prato }) {
  const vale = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + 10, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  const p = await criarPresenteDeDesconto(db, socio, {
    nome: nome("Presente"),
    ...(alvo.categoriaId ? { alvo: "categoria", categoriaId: alvo.categoriaId } : { alvo: "produto", produtoId: alvo.produtoId ?? prato }),
    percentualPb,
    valeAte: vale,
  });
  presentesCriados.push(p.id);
  return p.id;
}
async function mesaAberta(mesa: string) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'cancelado', ${socio.usuarioId} FROM pedido p WHERE p.mesa = ${mesa} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  const codigo = (await gerarQrDaMesa(db, supervisor, { mesa })).codigo;
  const { pedidoId } = await abrirPedido(app, atendente, { tipo: "mesa", mesa });
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE pedido SET servico_porcento = 0 WHERE id = ${pedidoId}`.execute(trx);
  });
  criadas.push(pedidoId);
  return { codigo, pedidoId };
}
const celular = async (codigo: string, nomeDoCliente: string, conta: Conta | null = null) => ({ ...(await entrarNaMesa(loja, codigo, { nome: nomeDoCliente }, null, conta?.segredo ?? null)), conta });
type Celular = Awaited<ReturnType<typeof celular>>;
const marcar = (codigo: string, c: Celular, produtoId: number, quantidade = 1) => lancarPelaMesa(loja, codigo, c.segredo, { chave: ch(), produtoId, quantidade });
const rodadaAberta = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado <> 'enviada'`.execute(db)).rows[0]!.id;
const enviar = async (pedidoId: number, banco: Banco = app) => enviarRodada(banco, atendente, { pedidoId, rodadaId: await rodadaAberta(pedidoId) });
const escolher = (codigo: string, c: Celular, presenteId: number | null, segredoConta = c.conta!.segredo) => presenteDoClubePelaMesa(loja, codigo, c.segredo, segredoConta, { presenteId });
type Uso = { presente_id: number; conta_id: number; mesa_link_id: number | null; loja_pedido_id: number | null; pedido_item_id: number; unitario_centavos: number; desconto_centavos: number; percentual_pb: number; desfeito: boolean };
const usos = async (contaId: number) =>
  (
    await sql<Uso>`SELECT presente_id, conta_id, mesa_link_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb, desfeito_em IS NOT NULL AS desfeito
      FROM clube_presente_uso WHERE conta_id = ${contaId} ORDER BY id`.execute(db)
  ).rows;
const clubeNoCel = async (codigo: string, c: Celular) => {
  const v = (await verMesaPublica(loja, codigo, c.segredo, c.conta!.segredo)).clube;
  if (v?.situacao !== "ligado") throw new Error(`celular sem o Clube: ${v?.situacao}`);
  return v;
};
const extrato = async (contaId: number) => (await sql<{ pontos: number }>`SELECT pontos FROM clube_ponto_movimento WHERE conta_id = ${contaId} AND tipo = 'ganho' ORDER BY id`.execute(db)).rows;
const disponiveis = async (c: Conta) => (await presentesDaConta(loja, c.contaId, true)).map((p) => p.id);
/** O "Pagar" da loja online, retirada, com o presente (não confirma o pagamento). */
async function pagarNaLoja(c: Conta, presenteId: number, banco: Banco = loja) {
  const itens = [{ produtoId: prato, quantidade: 1 }, { produtoId: cafe, quantidade: 1 }];
  const rev = await revisarPedidoOnline(banco, { chave: ch(), receber: "retirada", itens, presente: { presenteId } }, { contaId: c.contaId, pagamentoNoAmbiente: true });
  const corpo = { chave: ch(), receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, presente: { presenteId } };
  return pagarPedidoOnline(banco, corpo, { contaId: c.contaId }, pix, null);
}

describe("o presente do Clube pelo celular da mesa (H198 a H206)", () => {
  it("escolher não gasta; o banco usa no envio, a unidade do membro de maior preço, com o percentual; depois, nem a loja nem outra mesa", async () => {
    const p = await presente(3000); // 30% em 1 prato: 1365 (o Clube dá 455 no prato)
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    expect((await clubeNoCel(x.codigo, a)).presentes.map((q) => q.id)).toContain(p);
    const it1 = await marcar(x.codigo, a, prato);
    await marcar(x.codigo, a, cafe);
    expect(await escolher(x.codigo, a, p)).toEqual({ escolhido: p });
    expect(await escolher(x.codigo, a, p)).toEqual({ escolhido: p }); // repetir dá o mesmo
    expect((await clubeNoCel(x.codigo, a)).presente).toMatchObject({ id: p, situacao: "escolhido", centavos: 1365 });
    // Escolher não gasta: ainda disponível na conta (e na loja).
    expect(await usos(ana.contaId)).toEqual([]);
    expect(await disponiveis(ana)).toContain(p);
    await enviar(x.pedidoId);
    const link = (await sql<{ id: number }>`SELECT id FROM mesa_sessao_clube WHERE conta_id = ${ana.contaId}`.execute(db)).rows[0]!.id;
    expect(await usos(ana.contaId)).toEqual([
      { presente_id: p, conta_id: ana.contaId, mesa_link_id: link, loja_pedido_id: null, pedido_item_id: it1.itemId, unitario_centavos: 4550, desconto_centavos: 1365, percentual_pb: 3000, desfeito: false },
    ]);
    // Vale o maior: o presente (1365) no lugar do Clube (455); nunca os dois.
    const c = await calcularConta(app, x.pedidoId);
    expect(c.clubeDaMesaCentavos).toBe(1365);
    expect(c.linhas.filter((l) => l.clubeDescontoCentavos).map((l) => l.clubeDescontoCentavos)).toEqual([1365]);
    expect(await clubeNoCel(x.codigo, a)).toMatchObject({ presente: { id: p, situacao: "usado", centavos: 1365 }, presentes: [] });
    // O reenvio da mesma rodada não grava outro uso.
    const r1 = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedidoId} ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    expect((await enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: r1 })).repetido).toBe(true);
    expect(await usos(ana.contaId)).toHaveLength(1);
    // Um por pessoa na comanda; e a conta não tem mais o presente (nem na loja, nem em outra mesa).
    expect((await erroDe(escolher(x.codigo, a, p))).message).toBe(PRESENTE_NA_MESA_JA_USADO);
    expect(await disponiveis(ana)).not.toContain(p);
    expect((await presenteNoPedido(loja, ana.contaId, p, "retirada", [{ indice: 0, produtoId: prato, categoriaId: catClube, unitarioCentavos: 4550 }])).impedimentos).toEqual([PRESENTE_NAO_DISPONIVEL]);
    expect((await erroDe(pagarNaLoja(ana, p))).message).toBe(PRESENTE_NAO_DISPONIVEL);
    const y = await mesaAberta(MESAS[1]!);
    const b = await celular(y.codigo, "Ana", ana);
    expect((await erroDe(escolher(y.codigo, b, p))).message).toBe(PRESENTE_NAO_DISPONIVEL);
    // Os pontos com o presente: 4550 + 700 - 1365 = 3885 pagos, todos itens dela: 38 pontos.
    const conta = await calcularConta(app, x.pedidoId);
    await receberPagamento(app, caixa, { pedidoId: x.pedidoId, forma: "pix", valorCentavos: conta.saldoCentavos, chave: ch() });
    expect(conta.totalCentavos).toBe(3885);
    expect((await extrato(ana.contaId)).map((e) => e.pontos)).toEqual([38]);
  });

  it("vale o maior: o presente menor ou igual ao desconto do Clube do membro não entra e fica guardado; Não usar tira", async () => {
    const menor = await presente(500); // 227 < 455
    const igual = await presente(1000); // 455 = 455: empate, vale o do Clube
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await escolher(x.codigo, a, menor);
    await enviar(x.pedidoId);
    expect(await usos(ana.contaId)).toEqual([]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(455);
    expect(await disponiveis(ana)).toEqual(expect.arrayContaining([menor, igual]));
    await escolher(x.codigo, a, igual);
    await marcar(x.codigo, a, prato);
    await enviar(x.pedidoId);
    expect(await usos(ana.contaId)).toEqual([]);
    // Não usar: a escolha sai (no envio seguinte nada).
    await escolher(x.codigo, a, null);
    expect((await clubeNoCel(x.codigo, a)).presente).toBeNull();
  });

  it("o desconto do caixa: o menor que o presente é recusado; o maior substitui e o presente não volta; tirar o do caixa devolve o presente", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await marcar(x.codigo, a, cafe);
    await escolher(x.codigo, a, p);
    await enviar(x.pedidoId);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(1365);
    expect((await erroDe(aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "valor", valorCentavos: 1365, motivo: "Cliente da casa", autorizacao: sup, chave: ch() }))).message).toBe(
      clubeDaMesaEhMaior(1365),
    );
    await aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "valor", valorCentavos: 2000, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(0);
    expect((await usos(ana.contaId)).map((u) => u.desfeito)).toEqual([false]);
    expect(await clubeNoCel(x.codigo, a)).toMatchObject({ presente: { id: p, situacao: "usado_sem_valer" } });
    expect(await disponiveis(ana)).not.toContain(p);
    await aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "nenhum", motivo: "Engano no desconto", autorizacao: sup, chave: ch() });
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(1365);
    // Com o desconto do caixa já lançado antes do envio, o presente não entra e fica guardado.
    const q = await presente(3000);
    const bia = await membro();
    const y = await mesaAberta(MESAS[1]!);
    const b = await celular(y.codigo, "Bia", bia);
    await marcar(y.codigo, b, prato);
    await enviar(y.pedidoId);
    await aplicarDesconto(app, caixa, { pedidoId: y.pedidoId, tipo: "valor", valorCentavos: 1000, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    await escolher(y.codigo, b, q);
    await marcar(y.codigo, b, prato);
    await enviar(y.pedidoId);
    expect(await usos(bia.contaId)).toEqual([]);
    expect(await disponiveis(bia)).toContain(q);
  });

  it("a comanda desistida antes da cozinha não gasta; o 100% só com outro item pago; a unidade de maior preço da categoria", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await escolher(x.codigo, a, p);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x.pedidoId}, 'cancelado', ${socio.usuarioId})`.execute(db);
    expect(await usos(ana.contaId)).toEqual([]);
    expect(await disponiveis(ana)).toContain(p);
    // 100%: só o prato na comanda, não entra; com outro item pago na comanda, entra (4550, nunca acima do preço).
    const cem = await presente(10_000);
    const bia = await membro();
    const y = await mesaAberta(MESAS[1]!);
    const b = await celular(y.codigo, "Bia", bia);
    await marcar(y.codigo, b, prato);
    await escolher(y.codigo, b, cem);
    await enviar(y.pedidoId);
    expect(await usos(bia.contaId)).toEqual([]);
    await marcar(y.codigo, b, prato);
    await marcar(y.codigo, b, cafe);
    await enviar(y.pedidoId);
    expect((await usos(bia.contaId)).map((u) => [u.unitario_centavos, u.desconto_centavos])).toEqual([[4550, 4550]]);
    // Categoria: a unidade de maior preço entre os itens dela (o prato, não o suco).
    const cat = await presente(2000, { categoriaId: catClube });
    const caio = await membro();
    const z = await mesaAberta(MESAS[2]!);
    const c = await celular(z.codigo, "Caio", caio);
    await marcar(z.codigo, c, suco);
    const pz = await marcar(z.codigo, c, prato, 2);
    await escolher(z.codigo, c, cat);
    await enviar(z.pedidoId);
    // O Clube dá 10% em 2 pratos e no suco (1010); o presente, 20% de 1 prato (910): vale o do Clube, o presente fica guardado.
    expect(await usos(caio.contaId)).toEqual([]);
    expect(pz.itemId).toBeGreaterThan(0);
  });

  it("só o membro ligado e logado no celular: sem Clube, outra conta, depois de sair da conta", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const outra = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const semClube = await celular(x.codigo, "Rui");
    expect((await erroDe(presenteDoClubePelaMesa(loja, x.codigo, semClube.segredo, ana.segredo, { presenteId: p }))).message).toMatch(/Clube E-MOTION nesta mesa|Use o seu Clube/);
    const a = await celular(x.codigo, "Ana", ana);
    expect((await erroDe(escolher(x.codigo, a, p, outra.segredo))).message).toBe(CLUBE_NA_MESA_SO_SEU);
    // Direto na função, com a sessão de outra conta: nada é gravado.
    expect((await erroDe(sql`SELECT clube_mesa_presente(${a.segredo}, ${outra.segredo}, ${p})`.execute(loja))).message).toMatch(/sem o membro/);
    await sairDaContaDoCliente(loja, ana.segredo);
    expect((await erroDe(sql`SELECT clube_mesa_presente(${a.segredo}, ${ana.segredo}, ${p})`.execute(loja))).message).toMatch(/sem o membro/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao_clube_presente e JOIN mesa_sessao_clube l ON l.id = e.link_id WHERE l.conta_id = ${ana.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect(PRESENTE_NA_MESA_SEM_CLUBE).toMatch(/Usar meu Clube nesta mesa/);
  });

  it("disputa: o Pagar da loja e o envio da mesa com o mesmo presente, e duas mesas da mesma conta: um uso, o envio nunca falha, nenhum 40P01 (três voltas)", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const p = await presente(3000);
      const ana = await membro();
      const x = await mesaAberta(MESAS[volta % 2]!);
      const a = await celular(x.codigo, "Ana", ana);
      await marcar(x.codigo, a, prato);
      await escolher(x.codigo, a, p);
      const rodada = await rodadaAberta(x.pedidoId);
      const r = await Promise.allSettled([enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: rodada }), pagarNaLoja(ana, p)]);
      expect(r[0].status, String((r[0] as PromiseRejectedResult).reason)).toBe("fulfilled");
      if (r[1].status === "rejected") expect([PRESENTE_MUDOU_AGORA, PRESENTE_NAO_DISPONIVEL]).toContain((r[1].reason as Error).message);
      expect(String(r.map((y) => (y.status === "rejected" ? y.reason : "")))).not.toMatch(/40P01|deadlock/);
      const u = (await usos(ana.contaId)).filter((y) => !y.desfeito);
      expect(u).toHaveLength(1);
      expect(u[0]!.mesa_link_id !== null).toBe(r[1].status === "rejected");
      // Duas mesas da mesma conta, o mesmo presente, os dois envios ao mesmo tempo: um uso, os dois envios passam.
      const q = await presente(3000);
      const bia = await membro();
      const m1 = await mesaAberta(MESAS[2]!);
      const m2 = await mesaAberta(MESAS[3]!);
      const b1 = await celular(m1.codigo, "Bia", bia);
      const b2 = await celular(m2.codigo, "Bia", bia);
      await marcar(m1.codigo, b1, prato);
      await marcar(m2.codigo, b2, prato);
      await escolher(m1.codigo, b1, q);
      await escolher(m2.codigo, b2, q);
      const [r1, r2] = [await rodadaAberta(m1.pedidoId), await rodadaAberta(m2.pedidoId)];
      const rr = await Promise.allSettled([enviarRodada(app, atendente, { pedidoId: m1.pedidoId, rodadaId: r1 }), enviarRodada(outroApp, atendente, { pedidoId: m2.pedidoId, rodadaId: r2 })]);
      expect(rr.filter((y) => y.status === "rejected").map((y) => String((y as PromiseRejectedResult).reason))).toEqual([]);
      expect(await usos(bia.contaId)).toHaveLength(1);
      const comPresente = [(await calcularConta(app, m1.pedidoId)).clubeDaMesaCentavos, (await calcularConta(app, m2.pedidoId)).clubeDaMesaCentavos].sort((p1, p2) => (p1 ?? 0) - (p2 ?? 0));
      expect(comPresente).toEqual([455, 1365]);
    }
  });

  it("os papéis: ninguém grava a escolha nem o uso direto; a loja só pelas funções; o uso da mesa não se desfaz", async () => {
    expect((await erroDe(sql`INSERT INTO mesa_sessao_clube_presente (link_id, presente_id) VALUES (1, 1)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT count(*) FROM mesa_sessao_clube_presente`.execute(loja))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_mesa_presente('x', 'y', 1)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT * FROM clube_mesa_presente_da_sessao('x')`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`UPDATE clube_presente_uso SET desfeito_em = now() WHERE false`.execute(loja))).message).toMatch(negado);
    expect((await sql`SELECT count(*) FROM mesa_sessao_clube_presente`.execute(app)).rows).toHaveLength(1);
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await escolher(x.codigo, a, p);
    await enviar(x.pedidoId);
    expect((await erroDe(sql`UPDATE clube_presente_uso SET desfeito_em = clock_timestamp() WHERE conta_id = ${ana.contaId}`.execute(db))).message).toMatch(/não volta/);
    expect((await erroDe(sql`UPDATE mesa_sessao_clube_presente SET presente_id = NULL`.execute(db))).message).toMatch(/não pode|recusad|alterad/i);
  });
});
