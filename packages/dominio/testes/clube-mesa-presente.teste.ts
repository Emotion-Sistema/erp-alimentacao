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
  aplicarConvenio,
  aplicarDesconto,
  cancelarItemEnviado,
  dividirConta,
  ENCERROU,
  encerrarPelaMesa,
  estornarPagamento,
  salvarConvenio,
  salvarPessoaDoConvenio,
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
import {
  abrirSempre,
  atorDoCargo,
  bancoDaLoja,
  bancoDeTeste,
  comNotaFiscal,
  complementoDeTeste,
  descontoDaNotaFecha,
  encerrarOsAbertos,
  notaEnviadaDoPedido,
  prepararDados,
  telefoneDeTeste,
} from "./apoio";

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
let semFicha: number;
let outroSemFicha: number;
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
  // Sem ficha técnica (sem baixa de estoque): a disputa das travas das contas no envio sem as travas do estoque no meio.
  semFicha = (await salvarProduto(db, socio, { nome: nome("Sanduíche Presente"), categoriaId: catClube, precoCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  outroSemFicha = (await salvarProduto(db, socio, { nome: nome("Torta Presente"), categoriaId: catClube, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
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

describe("o presente do Clube pelo celular da mesa (H198 a H208)", () => {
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

  it("revisão do PR 427 (1): duas comandas com as mesmas duas contas trocadas (o primeiro envio de uma, o presente da outra), ao mesmo tempo: nenhum 40P01", async () => {
    // Uma pausa entre o gatilho da 0112 (as travas do primeiro envio) e o do presente torna a disputa certa (só neste teste).
    await sql`CREATE OR REPLACE FUNCTION teste_pausa_do_envio() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.8); RETURN NULL; END $$`.execute(db);
    await sql`CREATE TRIGGER pedido_rodada_clube_db_pausa AFTER UPDATE OF estado ON pedido_rodada FOR EACH ROW WHEN (NEW.estado = 'enviada') EXECUTE FUNCTION teste_pausa_do_envio()`.execute(db);
    try {
      for (let volta = 0; volta < 2; volta++) {
        const ana = await membro();
        const bia = await membro();
        const pa = await presente(5000, { produtoId: semFicha });
        const pb = await presente(5000, { produtoId: semFicha });
        const x = await mesaAberta(MESAS[0]!);
        const y = await mesaAberta(MESAS[1]!);
        // X: a Ana já mandou algo (a vez dela já decidida em X); Y: a Bia também.
        const ax = await celular(x.codigo, "Ana", ana);
        const by = await celular(y.codigo, "Bia", bia);
        await marcar(x.codigo, ax, outroSemFicha);
        await enviar(x.pedidoId);
        await marcar(y.codigo, by, outroSemFicha);
        await enviar(y.pedidoId);
        // Agora: em X, o primeiro envio da Bia e o presente da Ana; em Y, o primeiro envio da Ana e o presente da Bia.
        const bx = await celular(x.codigo, "Bia", bia);
        const ay = await celular(y.codigo, "Ana", ana);
        await marcar(x.codigo, ax, semFicha);
        await escolher(x.codigo, ax, pa);
        await marcar(x.codigo, bx, outroSemFicha);
        await marcar(y.codigo, by, semFicha);
        await escolher(y.codigo, by, pb);
        await marcar(y.codigo, ay, outroSemFicha);
        const [rx, ry] = [await rodadaAberta(x.pedidoId), await rodadaAberta(y.pedidoId)];
        const r = await Promise.allSettled([
          enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: rx }),
          enviarRodada(outroApp, atendente, { pedidoId: y.pedidoId, rodadaId: ry }),
        ]);
        expect(r.filter((z) => z.status === "rejected").map((z) => String((z as PromiseRejectedResult).reason))).toEqual([]);
        expect((await usos(ana.contaId)).map((u) => u.presente_id)).toEqual([pa]);
        expect((await usos(bia.contaId)).map((u) => u.presente_id)).toEqual([pb]);
      }
    } finally {
      await sql`DROP TRIGGER pedido_rodada_clube_db_pausa ON pedido_rodada`.execute(db);
      await sql`DROP FUNCTION teste_pausa_do_envio()`.execute(db);
    }
  });

  it("H203: o convênio pago pela empresa depois do presente substitui o desconto (mesmo menor, H192); o presente não volta", async () => {
    const dono = await atorDoCargo(db, "dono");
    const c = await salvarConvenio(db, dono, {
      regras: {
        empresa: `Empresa Presente ${s} ${++n}`,
        cnpj: null,
        contato: null,
        ativo: true,
        vigenciaInicio: "2026-01-01",
        vigenciaFim: null,
        desconto: { tipo: "valor", valorCentavos: 800 },
        categorias: null,
        dias: [0, 1, 2, 3, 4, 5, 6],
        horario: null,
        identificacao: "codigo",
        quemPaga: "empresa",
        limite: null,
        canais: ["salao", "balcao", "retirada"],
        unidadesOnline: 1,
      },
    });
    const cracha = `CPE${s}${n}`;
    await salvarPessoaDoConvenio(db, dono, { convenioId: c.id, nome: `Pessoa Presente ${n}`, codigo: cracha });
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    const it1 = await marcar(x.codigo, a, prato);
    await marcar(x.codigo, a, cafe);
    await escolher(x.codigo, a, p);
    await enviar(x.pedidoId);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(1365);
    const conta = await aplicarConvenio(app, caixa, { pedidoId: x.pedidoId, convenioId: c.id, identificacao: { codigo: cracha }, itens: [{ itemId: it1.itemId, quantidade: 1 }], chave: ch() });
    expect(conta).toMatchObject({ clubeDaMesaCentavos: 0, desconto: { tipo: "convenio", centavos: 800 } });
    expect((await usos(ana.contaId)).map((u) => u.desfeito)).toEqual([false]);
    expect(await disponiveis(ana)).not.toContain(p);
  });

  it("o presente encerrado ou vencido entre a escolha e o envio não entra (e some do celular)", async () => {
    const encerrado = await presente(3000);
    const vencido = await presente(3000);
    const ana = await membro();
    const bia = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    const b = await celular(x.codigo, "Bia", bia);
    await marcar(x.codigo, a, prato);
    await marcar(x.codigo, b, prato);
    await escolher(x.codigo, a, encerrado);
    await escolher(x.codigo, b, vencido);
    await encerrarPresenteDeDesconto(db, socio, { id: encerrado });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_presente_desconto SET criado_em = now() - interval '2 days', vale_ate = now() - interval '1 second' WHERE id = ${vencido}`.execute(trx);
    });
    expect((await clubeNoCel(x.codigo, a)).presente).toBeNull();
    expect((await clubeNoCel(x.codigo, b)).presente).toBeNull();
    await enviar(x.pedidoId);
    expect([...(await usos(ana.contaId)), ...(await usos(bia.contaId))]).toEqual([]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(910);
  });

  it("o produto do presente desativado entre a escolha e o envio: some do celular e o envio do item é recusado; o presente não entra (como na loja, B2 do PR 411)", async () => {
    const p = await presente(5000, { produtoId: outroSemFicha });
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, outroSemFicha);
    await marcar(x.codigo, a, prato);
    await escolher(x.codigo, a, p);
    await sql`UPDATE produto SET ativo = false WHERE id = ${outroSemFicha}`.execute(db);
    try {
      expect((await clubeNoCel(x.codigo, a)).presente).toBeNull();
      // O produto fora de venda já impede o envio dele (o atendente tira ou troca); nada do presente é gravado.
      expect((await erroDe(enviar(x.pedidoId))).message).toMatch(/fora de venda/);
      expect(await usos(ana.contaId)).toEqual([]);
    } finally {
      await sql`UPDATE produto SET ativo = true WHERE id = ${outroSemFicha}`.execute(db);
    }
  });

  it("para depois: o item do presente que fica para a rodada seguinte leva o presente no envio dela (na cópia)", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    const it1 = await marcar(x.codigo, a, prato);
    const cafe1 = await marcar(x.codigo, a, cafe);
    await escolher(x.codigo, a, p);
    await enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: await rodadaAberta(x.pedidoId), itens: [cafe1.itemId] });
    expect(await usos(ana.contaId)).toEqual([]);
    const copia = (await sql<{ id: number }>`SELECT id FROM pedido_item WHERE veio_de = ${it1.itemId}`.execute(db)).rows[0]!.id;
    await enviar(x.pedidoId);
    expect((await usos(ana.contaId)).map((u) => [u.pedido_item_id, u.desconto_centavos])).toEqual([[copia, 1365]]);
  });

  it("a divisão por valor soma o total exato com o presente; a reabertura tira os pontos e o presente fica; o item do presente cancelado depois da cozinha: a conta não fica negativa e o uso fica", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    const it1 = await marcar(x.codigo, a, prato);
    await marcar(x.codigo, a, cafe);
    await escolher(x.codigo, a, p);
    await enviar(x.pedidoId);
    await dividirConta(app, caixa, { pedidoId: x.pedidoId, regras: [{ itemId: it1.itemId, modo: "valor", pagadores: ["Ana", "Bia"], pesos: [3000, 1550] }], chave: ch() });
    const c = await calcularConta(app, x.pedidoId);
    expect(c.totalCentavos).toBe(3885);
    expect(c.pagadores.reduce((t, q) => t + q.totalCentavos, 0)).toBe(c.totalCentavos);
    for (const q of c.pagadores) await receberPagamento(app, caixa, { pedidoId: x.pedidoId, forma: "pix", valorCentavos: q.totalCentavos, pagador: q.pagador, chave: ch() });
    expect((await extrato(ana.contaId)).map((e) => e.pontos)).toEqual([38]);
    for (const pg of (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${x.pedidoId} ORDER BY id`.execute(db)).rows)
      await estornarPagamento(app, caixa, { pagamentoId: pg.id, motivo: "Errado", autorizacao: sup });
    expect((await sql<{ t: string; p: number }>`SELECT tipo AS t, pontos AS p FROM clube_ponto_movimento WHERE conta_id = ${ana.contaId} ORDER BY id`.execute(db)).rows).toEqual([
      { t: "ganho", p: 38 },
      { t: "estorno", p: -38 },
    ]);
    expect((await usos(ana.contaId)).map((u) => u.desfeito)).toEqual([false]);
    // O prato do presente cancelado depois da cozinha: o desconto sai com ele (a conta só com o café), o uso fica (H202).
    await cancelarItemEnviado(app, supervisor, { pedidoId: x.pedidoId, pedidoItemId: it1.itemId, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Caiu no chão", chave: ch() });
    const depois = await calcularConta(app, x.pedidoId);
    expect(depois).toMatchObject({ clubeDaMesaCentavos: 0, totalCentavos: 700 });
    expect(depois.totalCentavos).toBeGreaterThanOrEqual(0);
    expect((await usos(ana.contaId)).map((u) => u.desfeito)).toEqual([false]);
    expect(await disponiveis(ana)).not.toContain(p);
  });

  it("dois membros com presente na mesma comanda: cada um o seu, cada um nos seus itens", async () => {
    const pa = await presente(3000);
    const pb = await presente(5000, { produtoId: semFicha });
    const ana = await membro();
    const bia = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    const b = await celular(x.codigo, "Bia", bia);
    const ia = await marcar(x.codigo, a, prato);
    const ib = await marcar(x.codigo, b, semFicha);
    await marcar(x.codigo, b, cafe);
    await escolher(x.codigo, a, pa);
    await escolher(x.codigo, b, pb);
    await enviar(x.pedidoId);
    expect((await usos(ana.contaId)).map((u) => [u.pedido_item_id, u.desconto_centavos])).toEqual([[ia.itemId, 1365]]);
    expect((await usos(bia.contaId)).map((u) => [u.pedido_item_id, u.desconto_centavos])).toEqual([[ib.itemId, 1500]]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(1365 + 1500);
  });

  it("o funcionário membro que volta ao serviço antes do envio: os itens não são dele e o presente não entra (BAIXO 1 do PR 419)", async () => {
    const m = await membro();
    const login = `mesapres.func.${s}.${++n}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func Presente ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const func = await atorDoCargo(db, "atendente", login);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${m.contaId}, ${func.usuarioId})`.execute(trx);
    });
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
    const p = await presente(3000);
    const x = await mesaAberta(MESAS[0]!);
    const c = await celular(x.codigo, "Rui", m);
    await marcar(x.codigo, c, prato);
    await escolher(x.codigo, c, p);
    await atorDoCargo(db, "atendente", login); // voltou ao serviço
    await enviar(x.pedidoId);
    expect(await usos(m.contaId)).toEqual([]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos ?? 0).toBe(0);
  });

  it("depois de \"Confirmar com o atendente\", a escolha espera (no servidor e no banco)", async () => {
    const p = await presente(3000);
    const ana = await membro();
    const x = await mesaAberta(MESAS[0]!);
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await encerrarPelaMesa(loja, x.codigo, a.segredo);
    expect((await erroDe(escolher(x.codigo, a, p))).message).toBe(ENCERROU);
    expect((await erroDe(sql`SELECT clube_mesa_presente(${a.segredo}, ${ana.segredo}, ${p})`.execute(loja))).message).toMatch(/pediu para confirmar/);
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

describe("a nota fiscal: o presente da mesa no produto do presente (contador, 25/12/2026; decisão 0048, H10)", () => {
  it("o presente usado pela mesa vai no item do presente (o prato da Ana); nada no café dela nem no suco da Bia", async () => {
    const u = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
    u.searchParams.set("options", "-c role=erp_worker");
    const worker = criarBanco(u.href, 2);
    try {
      await comNotaFiscal(db, socio.usuarioId, async () => {
        const p = await presente(3000); // 30% em 1 prato: 1365 (no lugar dos 455 do Clube)
        const ana = await membro();
        const x = await mesaAberta(MESAS[3]!);
        const a = await celular(x.codigo, "Ana", ana);
        const b = await celular(x.codigo, "Bia");
        await marcar(x.codigo, a, prato);
        await marcar(x.codigo, a, cafe);
        await marcar(x.codigo, b, suco);
        expect(await escolher(x.codigo, a, p)).toEqual({ escolhido: p });
        await enviar(x.pedidoId);
        const conta = await calcularConta(app, x.pedidoId);
        await receberPagamento(app, caixa, { pedidoId: x.pedidoId, forma: "pix", valorCentavos: conta.saldoCentavos, chave: ch() });
        const r = await notaEnviadaDoPedido(db, worker, x.pedidoId, socio.usuarioId);
        expect(r.situacao).toBe("autorizada");
        expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([4550, 700, 1000]);
        expect(r.nota.itens.map((i) => i.descontoCentavos)).toEqual([1365, 0, 0]);
        expect(r.nota).toMatchObject({ descontoCentavos: 1365, totalCentavos: 6250 - 1365 });
        expect(descontoDaNotaFecha(r.nota)).toBe(true);
      });
    } finally {
      await worker.destroy();
    }
  });
});
