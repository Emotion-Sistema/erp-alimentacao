/**
 * Clube E-MOTION, parte 6a: o PRESENTE DE DESCONTO EM PRODUTO (S12, RC-21; decisão 0072, H120 a H128; migração 0107). Contra
 * PostgreSQL real, com os papéis da implantação: o "Pagar" e a conta pela loja pública (`erp_loja`), a gestão pelo `erp_app`,
 * duas conexões da loja na disputa, só dados fictícios (CPF de teste).
 * Cobre: H45 (nunca em reais: nem o formato nem o banco têm campo de valor); só os sócios e o programador criam e encerram; o
 * presente imutável; o desconto calculado só no servidor (a unidade de maior preço, arredondado para baixo, nunca acima do
 * preço, centavos inteiros) e de novo pelo banco; o "vale o maior" (não soma com o Clube, o funcionário ou o convênio); só na
 * retirada (a entrega recusada na revisão, no "Pagar" e no banco); uma vez por presente e por conta; o pedido que não foi
 * feito devolve, o pago e cancelado não; dois "Pagar" ao mesmo tempo (um passa, nenhum 40P01); a ida para a cozinha só com o
 * uso de pé; os papéis.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  calcularConta,
  cancelarPedidoOnlinePago,
  CLUBE_FICA_COM_O_CONVENIO,
  ProvedorCartaoSimulado,
  type ProvedorCartao,
  decidirPedidoDeVinculo,
  gerarMeuCodigoDaLoja,
  ligarContaAoConvenio,
  ligarContaAoFuncionario,
  pausarVenda,
  salvarConvenio,
  salvarPessoaDoConvenio,
  clubeDaConta,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  criarPresenteDeDesconto,
  criarUsuario,
  descontoDoPresente,
  encerrarPresenteDeDesconto,
  encerrarSemPagamento,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  PRESENTE_FICA_GUARDADO,
  PRESENTE_MUDOU_AGORA,
  PRESENTE_NAO_DISPONIVEL,
  PRESENTE_SO_NA_LOJA,
  PRESENTE_SO_PARA_MEMBRO,
  presenteSemItem,
  ProvedorPixSimulado,
  regrasDosPremios,
  registrarEntrada,
  revisarPedidoOnline,
  sairDoClube,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  descontoDaContaNosItens,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  TEXTO_DOS_PRESENTES_DE_DESCONTO,
  textoDoPresenteDeDesconto,
  tratarAvisoPix,
  verClube,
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
  chaveDe, conferenciaDoWorker, encerrarOsAbertos,
  notaEnviadaDoPedido,
  prepararDados,
  telefoneDeTeste,
  zerarJanelaDoCodigoDaLoja,
} from "./apoio";

let db: Banco;
let loja: Banco;
let outraLoja: Banco;
let app: Banco;
let worker: Banco;
let socio: Ator;
let dono: Ator;
let programador: Ator;
let gerente: Ator;
let administrador: Ator;
let caixa: Ator;
let pix: ProvedorPixSimulado;
let almoco: number;
let prato: number;
let suco: number;
let cafe: number;
let desativado: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** Clube ligado, 5% em tudo, sem teto, sem pontos (os pontos não entram aqui). */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, pontosValidadeMeses: null, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;
const criados: number[] = [];

async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string; hint?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string; hint?: string };
  }
  throw new Error("era esperado um erro do banco");
}
async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
function bancoDoApp(papel: "erp_app" | "erp_worker" = "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 3);
}
const hojeMais = async (dias: number) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + ${dias}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  worker = bancoDoApp("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  const login = `prog.presentes.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Presentes ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  gerente = await atorDoCargo(db, "gerente");
  administrador = await atorDoCargo(db, "administrador");
  caixa = await atorDoCargo(db, "caixa");
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  almoco = (await salvarCategoria(db, socio, { nome: `Almoço Presentes ${s}` })).id;
  const bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Presentes ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Presentes ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Presentes"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "50000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Presentes"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Presentes"), categoriaId: almoco, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  cafe = (await salvarProduto(db, socio, { nome: nome("Café Presentes"), categoriaId: bebidas, precoCentavos: 600, tipoProducaoId: chapa, tempoPreparoMin: 1 })).id;
  desativado = (await salvarProduto(db, socio, { nome: nome("Antigo Presentes"), categoriaId: bebidas, precoCentavos: 600, tipoProducaoId: chapa, tempoPreparoMin: 1 })).id;
  for (const p of [prato, suco, cafe, desativado]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  await sql`UPDATE produto SET ativo = false WHERE id = ${desativado}`.execute(db);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, abertosPorCliente: 5, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
}, 60_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `presentes-${s}`);
  // Os presentes deste arquivo saem (os outros arquivos não os veem nas contas).
  for (const id of criados) await encerrarPresenteDeDesconto(db, socio, { id }).catch(() => undefined);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, abertosPorCliente: 2, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, outraLoja, app, worker]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `presentes.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Presentes ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
const ip = () => `198.51.100.${++n % 250}`;
async function membro() {
  const c = await novaConta();
  await entrarNoClube(loja, c.segredo, { cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: ip() });
  return c;
}
const chaveNova = () => chaveDe(`presentes-${s}`);
type Item = { produtoId: number; quantidade: number };
const revisar = (c: Conta | null, itens: Item[], extra: Record<string, unknown> = {}, banco: Banco = loja) =>
  revisarPedidoOnline(banco, { chave: chaveNova(), receber: "retirada", itens, ...extra }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });
type Gravado = { id: number; pedido_id: number; desconto_centavos: number; desconto_tipo: string | null; clube_presente_id: number | null; total_centavos: number; txid: string; pagamento_id: number };
const doPedido = async (chave: string) =>
  (
    await sql<Gravado>`SELECT o.id, o.pedido_id, o.desconto_centavos, o.desconto_tipo, o.clube_presente_id, o.total_centavos, lp.txid, lp.id AS pagamento_id
      FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0];
/** Revisa e paga (o "Pagar" pela loja) com o presente; não confirma o pagamento. */
async function pagar(c: Conta, itens: Item[], presenteId: number | null, banco: Banco = loja, extra: Record<string, unknown> = {}) {
  const presente = presenteId === null ? {} : { presente: { presenteId } };
  const rev = await revisar(c, itens, { ...presente, ...extra }, banco);
  const chave = chaveNova();
  const corpo = { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, ...presente, ...extra };
  const r = await pagarPedidoOnline(banco, corpo, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
  return { rev, chave, corpo, r, ...(await doPedido(chave))! };
}
async function confirmar(txid: string) {
  const aviso = (await pix.pagar(txid)).aviso;
  expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
}
async function presente(o: Partial<{ nome: string; alvo: string; produtoId: number | null; categoriaId: number | null; percentualPb: number; dias: number }> = {}) {
  const alvo = o.alvo ?? "produto";
  const p = await criarPresenteDeDesconto(db, socio, {
    nome: o.nome ?? nome("Presente"),
    alvo,
    ...(alvo === "produto" ? { produtoId: o.produtoId === undefined ? prato : o.produtoId } : { categoriaId: o.categoriaId === undefined ? almoco : o.categoriaId }),
    percentualPb: o.percentualPb ?? 2000,
    valeAte: await hojeMais(o.dias ?? 7),
  });
  criados.push(p.id);
  return p;
}
const usos = async (presenteId: number) =>
  (await sql<{ conta_id: number; desconto_centavos: number; desfeito: boolean }>`SELECT conta_id, desconto_centavos, desfeito_em IS NOT NULL AS desfeito FROM clube_presente_uso WHERE presente_id = ${presenteId} ORDER BY id`.execute(db)).rows;
const DOIS_PRATOS_E_SUCO = (): Item[] => [
  { produtoId: prato, quantidade: 2 },
  { produtoId: suco, quantidade: 1 },
];

describe("o presente nunca é dinheiro (H45) e só os sócios criam", () => {
  it("o texto das regras dos prêmios fala do presente sem falar em reais; o texto do presente na conta", () => {
    const r = regrasDosPremios([]);
    expect(r).toContain(TEXTO_DOS_PRESENTES_DE_DESCONTO);
    expect(TEXTO_DOS_PRESENTES_DE_DESCONTO).toMatch(/uma vez.*retirar na loja ou no pedido pelo QR Code da mesa: nunca na entrega.*vale o maior.*não volta.*nunca é dinheiro/);
    expect(r.join(" ")).not.toMatch(/R\$|reais|real\b|centavo|valor de referência/i);
    expect(textoDoPresenteDeDesconto({ alvo: "produto", percentualPb: 2000 }, "X-Burger")).toBe("20% em 1 unidade de X-Burger");
    expect(textoDoPresenteDeDesconto({ alvo: "produto", percentualPb: 10_000 }, "Café")).toBe("1 Café sem custo, junto de pelo menos 1 item pago");
    expect(textoDoPresenteDeDesconto({ alvo: "categoria", percentualPb: 1250 }, "Lanches")).toBe("12,5% em 1 produto de Lanches (o de maior preço no pedido)");
  });

  it("o cálculo (a mesma regra do banco): a unidade de maior preço, arredondado para baixo, nunca acima do preço, inteiro", () => {
    const itens = [
      { indice: 0, produtoId: 1, categoriaId: 10, unitarioCentavos: 1000 },
      { indice: 1, produtoId: 2, categoriaId: 10, unitarioCentavos: 2599 },
      { indice: 2, produtoId: 3, categoriaId: 20, unitarioCentavos: 9999 },
      { indice: 3, produtoId: 4, categoriaId: 10, unitarioCentavos: 2599 },
    ];
    // Categoria 10: a de maior preço (2599; no empate, a primeira linha); 33,33% -> 866,2... -> 866.
    expect(descontoDoPresente(itens, { alvo: "categoria", produtoId: null, categoriaId: 10, percentualPb: 3333 })).toEqual({ indice: 1, unitarioCentavos: 2599, descontoCentavos: 866 });
    expect(descontoDoPresente(itens, { alvo: "produto", produtoId: 1, categoriaId: null, percentualPb: 10_000 })).toEqual({ indice: 0, unitarioCentavos: 1000, descontoCentavos: 1000 });
    // 0,01% de R$ 10,00 = 0,1 centavo -> 0: não entra (nunca um desconto de zero).
    expect(descontoDoPresente(itens, { alvo: "produto", produtoId: 1, categoriaId: null, percentualPb: 1 })).toBeNull();
    expect(descontoDoPresente(itens, { alvo: "produto", produtoId: 99, categoriaId: null, percentualPb: 5000 })).toBeNull();
    // Fora de 0,01% a 100% (ou quebrado): nada.
    for (const pb of [0, -1, 10_001, 12.5]) expect(descontoDoPresente(itens, { alvo: "produto", produtoId: 1, categoriaId: null, percentualPb: pb })).toBeNull();
  });

  it("só sócios e programador criam e encerram (gerente, administrador e caixa recusados, com a recusa na auditoria); formato estrito sem campo em reais", async () => {
    const valeAte = await hojeMais(5);
    const base = { nome: nome("Natal"), alvo: "produto", produtoId: prato, percentualPb: 1500, valeAte };
    for (const quem of [gerente, administrador, caixa]) {
      expect((await erroDe(criarPresenteDeDesconto(db, quem, base))).codigo).toBe("sem_permissao");
      expect((await erroDe(encerrarPresenteDeDesconto(db, quem, { id: 1 }))).codigo).toBe("sem_permissao");
      expect((await erroDe(verClube(db, caixa))).codigo).toBe("sem_permissao");
    }
    const recusas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'clube_presente_desconto' AND resultado = 'recusado' AND usuario_id = ${gerente.usuarioId}`.execute(db)).rows[0]!.n;
    expect(recusas).toBeGreaterThanOrEqual(2);
    // H45: valor em reais não existe (campo a mais é recusado; o percentual é de 0,01% a 100%, inteiro em pontos-base).
    for (const errado of [
      { ...base, valorCentavos: 500 },
      { ...base, descontoCentavos: 500 },
      { ...base, percentualPb: 0 },
      { ...base, percentualPb: 10_001 },
      { ...base, percentualPb: 12.5 },
      { ...base, alvo: "pedido" },
      { ...base, alvo: "categoria" },
      { ...base, produtoId: undefined },
      { ...base, categoriaId: almoco },
      { ...base, produtoId: desativado },
      { ...base, valeAte: await hojeMais(-1) },
      { ...base, valeAte: await hojeMais(91) },
      { ...base, valeAte: "2026-02-31" },
      { ...base, nome: "x" },
    ])
      expect((await erroDe(criarPresenteDeDesconto(db, socio, errado))).codigo).toBe("dados_invalidos");
    // Os três podem; hoje e 90 dias à frente valem.
    for (const [quem, dias] of [[socio, 0], [dono, 90], [programador, 30]] as const) {
      const p = await criarPresenteDeDesconto(db, quem, { ...base, nome: nome("Natal"), valeAte: await hojeMais(dias) });
      criados.push(p.id);
      expect(p).toMatchObject({ situacao: "valendo", usos: 0, percentualPb: 1500, valeAteDia: await hojeMais(dias), alvo: "produto", produtoId: prato });
    }
    const painel = await verClube(db, gerente);
    expect(painel.presentesDeDesconto.length).toBeGreaterThanOrEqual(3);
    // O banco também: sem campo de valor; percentual fora da faixa; prazo longo; alvo incoerente.
    const por = socio.usuarioId;
    expect((await erroDoBanco(sql`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_por, valor_centavos) VALUES ('X x', 'produto', ${prato}, 100, now() + interval '1 day', ${por}, 1)`.execute(db))).message).toMatch(/valor_centavos/);
    for (const [pb, prazo, alvo] of [[0, "1 day", "produto"], [10_001, "1 day", "produto"], [100, "100 days", "produto"], [100, "1 day", "categoria"]] as const)
      expect((await erroDoBanco(sql`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_por) VALUES ('X x', ${alvo}, ${prato}, ${pb}, now() + ${prazo}::interval, ${por})`.execute(db))).code).toBe("23514");
  });

  it("o presente nunca muda nem se apaga (nem pelo superusuário); encerrar uma vez, com auditoria", async () => {
    const p = await presente();
    expect((await erroDoBanco(sql`UPDATE clube_presente_desconto SET percentual_pb = 10000 WHERE id = ${p.id}`.execute(db))).message).toMatch(/não pode ser alterado/);
    expect((await erroDoBanco(sql`DELETE FROM clube_presente_desconto WHERE id = ${p.id}`.execute(db))).message).toMatch(/não pode ser alterado/);
    for (const b of [app, worker]) expect((await erroDoBanco(sql`UPDATE clube_presente_desconto SET nome = 'Outro' WHERE id = ${p.id}`.execute(b))).message).toMatch(negado);
    const e = await encerrarPresenteDeDesconto(db, programador, { id: p.id, motivo: "Acabou o estoque do produto" });
    expect(e).toMatchObject({ situacao: "encerrado", motivo: "Acabou o estoque do produto", encerradoPor: expect.any(String) });
    expect((await erroDe(encerrarPresenteDeDesconto(db, socio, { id: p.id }))).message).toBe("Este presente já foi encerrado.");
    expect((await erroDe(encerrarPresenteDeDesconto(db, socio, { id: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    expect((await erroDoBanco(sql`UPDATE clube_presente_desconto_fim SET motivo = 'x' WHERE presente_id = ${p.id}`.execute(db))).message).toMatch(/não pode ser alterado/);
    const audit = (await sql<{ op: string }>`SELECT detalhes ->> 'operacao' AS op FROM auditoria WHERE alvo_tipo = 'clube_presente_desconto' AND alvo_id = ${String(p.id)} AND resultado = 'permitido' ORDER BY id`.execute(db)).rows;
    expect(audit.map((a) => a.op)).toEqual(["criar", "encerrar"]);
  });
});

describe("o presente no pedido (só no servidor; vale o maior; só na retirada; uma vez)", () => {
  it("vence o Clube: 20% na unidade do prato; gravado no pedido com o presente; o banco grava o uso; a conta não mostra mais", async () => {
    const m = await membro();
    const p = await presente({ percentualPb: 2000 });
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).toContain(p.id);
    // Clube: 5% de R$ 60,00 = R$ 3,00. Presente: 20% de R$ 25,00 = R$ 5,00 (uma unidade, mesmo com 2 pratos).
    const sem = await revisar(m, DOIS_PRATOS_E_SUCO());
    expect(sem.desconto?.tipo).toBe("clube");
    expect(sem.descontoCentavos).toBe(300);
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } });
    expect(rev.desconto).toEqual({ tipo: "presente", texto: `Presente do Clube: ${p.nome} (20% em 1 unidade de ${p.nomeDoAlvo})` });
    expect(rev).toMatchObject({ descontoCentavos: 500, totalCentavos: 5500, podePagar: true });
    const g = await pagar(m, DOIS_PRATOS_E_SUCO(), p.id);
    expect(g).toMatchObject({ desconto_tipo: "presente", desconto_centavos: 500, clube_presente_id: p.id, total_centavos: 5500 });
    expect(await usos(p.id)).toEqual([{ conta_id: m.contaId, desconto_centavos: 500, desfeito: false }]);
    const uso = (await sql<{ unitario: number; pb: number; produto: number }>`SELECT u.unitario_centavos AS unitario, u.percentual_pb AS pb, i.produto_id AS produto FROM clube_presente_uso u JOIN pedido_item i ON i.id = u.pedido_item_id WHERE u.loja_pedido_id = ${g.id}`.execute(db)).rows[0]!;
    expect(uso).toEqual({ unitario: 2500, pb: 2000, produto: prato });
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).not.toContain(p.id);
    // Uma vez por presente: na revisão seguinte, indisponível (impede o pedido até tirar).
    const de_novo = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } });
    expect(de_novo.impedimentos).toContain(PRESENTE_NAO_DISPONIVEL);
    expect(de_novo.podePagar).toBe(false);
    // Confirmado: vai para a cozinha (o uso de pé); a conta do caixa mostra o desconto do presente.
    await confirmar(g.txid);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${g.pedido_id} AND estado = 'enviada'`.execute(db)).rows[0]!.n).toBe(1);
    const conta = await calcularConta(db, g.pedido_id);
    expect(conta.desconto).toMatchObject({ centavos: 500, motivo: "Presente do Clube E-MOTION (loja online)" });
    expect(conta.totalCentavos).toBe(5500);
    // O passado não muda: encerrar depois não mexe no pedido nem no uso.
    await encerrarPresenteDeDesconto(db, socio, { id: p.id });
    expect((await doPedido(g.chave))!.desconto_centavos).toBe(500);
    expect((await verClube(db, socio)).presentesDeDesconto.find((x) => x.id === p.id)).toMatchObject({ usos: 1, situacao: "encerrado" });
  });

  it("vale o maior: com o Clube maior, o presente não entra e fica guardado (nada de soma)", async () => {
    const m = await membro();
    // 1% de R$ 10,00 = 10 centavos; o Clube dá R$ 3,00.
    const p = await presente({ produtoId: suco, percentualPb: 100 });
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } });
    expect(rev.desconto?.tipo).toBe("clube");
    expect(rev.descontoCentavos).toBe(300);
    expect(rev.avisos).toContain(PRESENTE_FICA_GUARDADO);
    const g = await pagar(m, DOIS_PRATOS_E_SUCO(), p.id);
    expect(g).toMatchObject({ desconto_tipo: "clube", desconto_centavos: 300, clube_presente_id: null });
    expect(await usos(p.id)).toEqual([]);
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).toContain(p.id);
    // Empate: vale o de antes (o Clube). 12% de R$ 25,00 = R$ 3,00 = 5% de R$ 60,00.
    const empate = await presente({ percentualPb: 1200 });
    const r2 = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: empate.id } });
    expect(r2.desconto?.tipo).toBe("clube");
    expect(r2.avisos).toContain(PRESENTE_FICA_GUARDADO);
    // Sem item em que o presente vale: só o aviso (o Clube continua).
    const r3 = await revisar(m, [{ produtoId: cafe, quantidade: 1 }], { presente: { presenteId: empate.id } });
    expect(r3.avisos).toContain(presenteSemItem(empate.nomeDoAlvo, "produto"));
    expect(r3.desconto?.tipo).toBe("clube");
    await encerrarSemPagamento(db, g.pagamento_id, "expirado");
  });

  it("entrega: recusado na revisão e no Pagar (corpo forjado); nada gravado", async () => {
    const m = await membro();
    const p = await presente();
    const bairro = (await salvarBairroDaLojaOnline(db, socio, { nome: `Bairro Presentes ${s}`, taxaCentavos: 500, minutosEntrega: 10 })).bairros.find((b) => b.nome === `Bairro Presentes ${s}`)!.id;
    const entrega = { receber: "entrega", bairroId: bairro, endereco: { rua: "Rua das Flores", numero: "10" } };
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id }, ...entrega });
    expect(rev.impedimentos).toContain(PRESENTE_SO_NA_LOJA);
    expect(rev.podePagar).toBe(false);
    const chave = chaveNova();
    const corpo = { chave, itens: DOIS_PRATOS_E_SUCO(), forma: "pix", totalVistoCentavos: 6000, presente: { presenteId: p.id }, ...entrega };
    expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null))).message).toBe(PRESENTE_SO_NA_LOJA);
    expect(await doPedido(chave)).toBeUndefined();
    expect(await usos(p.id)).toEqual([]);
  });

  it("o que impede: convidado, quem não é membro, quem saiu do Clube, Clube desligado, presente encerrado ou vencido", async () => {
    const p = await presente();
    const comum = await novaConta();
    expect((await revisar(comum, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } })).impedimentos).toContain(PRESENTE_SO_PARA_MEMBRO);
    expect((await clubeDaConta(loja, comum)).presentes).toEqual([]);
    expect(
      (await revisarPedidoOnline(loja, { chave: chaveNova(), receber: "retirada", itens: DOIS_PRATOS_E_SUCO(), cliente: { nome: "Convidado", telefone: telefoneDeTeste() }, presente: { presenteId: p.id } }, { contaId: null, pagamentoNoAmbiente: true }))
        .impedimentos,
    ).toContain(PRESENTE_SO_PARA_MEMBRO);
    const saiu = await membro();
    await sairDoClube(loja, saiu.segredo, { confirmar: true });
    expect((await revisar(saiu, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } })).impedimentos).toContain(PRESENTE_SO_PARA_MEMBRO);
    const m = await membro();
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
    try {
      expect((await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } })).impedimentos).toContain(PRESENTE_SO_PARA_MEMBRO);
      expect((await clubeDaConta(loja, m)).presentes).toEqual([]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    const q = await presente();
    await encerrarPresenteDeDesconto(db, socio, { id: q.id });
    expect((await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: q.id } })).impedimentos).toContain(PRESENTE_NAO_DISPONIVEL);
    // Vencido (montado pelo superusuário no passado).
    const vencido = (
      await sql<{ id: number }>`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_em, criado_por)
        VALUES (${nome("Vencido")}, 'produto', ${prato}, 5000, now() - interval '1 hour', now() - interval '3 days', ${socio.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    criados.push(vencido);
    expect((await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: vencido } })).impedimentos).toContain(PRESENTE_NAO_DISPONIVEL);
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).not.toContain(vencido);
    expect((await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: 2_000_000_000 } })).impedimentos).toContain(PRESENTE_NAO_DISPONIVEL);
    // Formato: um só, só o id.
    expect((await erroDe(revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id, descontoCentavos: 1 } }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(revisar(m, DOIS_PRATOS_E_SUCO(), { presente: [{ presenteId: p.id }] }))).codigo).toBe("dados_invalidos");
  });

  it("categoria: a unidade de maior preço; 100% deixa a unidade sem custo (nunca acima do preço); arredondado para baixo", async () => {
    const m = await membro();
    const p = await presente({ alvo: "categoria", categoriaId: almoco, percentualPb: 10_000 });
    const g = await pagar(m, [{ produtoId: suco, quantidade: 3 }, { produtoId: prato, quantidade: 1 }, { produtoId: cafe, quantidade: 1 }], p.id);
    expect(g).toMatchObject({ desconto_tipo: "presente", desconto_centavos: 2500, total_centavos: 3000 + 2500 + 600 - 2500 });
    const m2 = await membro();
    const q = await presente({ alvo: "categoria", categoriaId: almoco, percentualPb: 3333 });
    // 33,33% de R$ 25,00 = 833,25 -> 833.
    const g2 = await pagar(m2, DOIS_PRATOS_E_SUCO(), q.id);
    expect(g2.desconto_centavos).toBe(833);
    for (const x of [g, g2]) await encerrarSemPagamento(db, x.pagamento_id, "expirado");
  });

  it("o pedido que não foi feito devolve o presente (uma vez); o pedido pago e depois cancelado não devolve (H127)", async () => {
    const m = await membro();
    const p = await presente();
    const a = await pagar(m, DOIS_PRATOS_E_SUCO(), p.id);
    await encerrarSemPagamento(db, a.pagamento_id, "expirado");
    expect(await usos(p.id)).toEqual([{ conta_id: m.contaId, desconto_centavos: 500, desfeito: true }]);
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).toContain(p.id);
    // O desfeito nunca volta a ficar de pé nem muda.
    expect((await erroDoBanco(sql`UPDATE clube_presente_uso SET desfeito_em = NULL WHERE presente_id = ${p.id}`.execute(db))).message).toMatch(/só desfeito, uma vez/);
    expect((await erroDoBanco(sql`DELETE FROM clube_presente_uso WHERE presente_id = ${p.id}`.execute(db))).message).toMatch(/só desfeito, uma vez/);
    // Usa de novo, paga, a gerência cancela: o presente não volta.
    const b = await pagar(m, DOIS_PRATOS_E_SUCO(), p.id);
    await confirmar(b.txid);
    await cancelarPedidoOnlinePago(app, gerente, { pedidoId: b.pedido_id, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
    expect(await usos(p.id)).toEqual([
      { conta_id: m.contaId, desconto_centavos: 500, desfeito: true },
      { conta_id: m.contaId, desconto_centavos: 500, desfeito: false },
    ]);
    expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).not.toContain(p.id);
  });

  it("dois Pagar ao mesmo tempo da mesma conta com o mesmo presente: um passa; o outro recusa sem gravar; nenhuma espera mútua", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const m = await membro();
      const p = await presente();
      const rs = await Promise.allSettled([pagar(m, DOIS_PRATOS_E_SUCO(), p.id, loja), pagar(m, DOIS_PRATOS_E_SUCO(), p.id, outraLoja)]);
      expect(rs.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      const recusa = (rs.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as { message: string; code?: string };
      expect(recusa.code).not.toBe("40P01");
      expect([PRESENTE_MUDOU_AGORA, PRESENTE_NAO_DISPONIVEL]).toContain(recusa.message);
      expect((await usos(p.id)).filter((u) => !u.desfeito)).toHaveLength(1);
      for (const r of rs) if (r.status === "fulfilled") await encerrarSemPagamento(db, r.value.pagamento_id, "expirado");
    }
  });

  it("encerrado entre a revisão e o Pagar: o Pagar recusa (o banco confere de novo), nada gravado nem cobrado", async () => {
    const m = await membro();
    const p = await presente();
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } });
    await encerrarPresenteDeDesconto(db, socio, { id: p.id });
    const chave = chaveNova();
    const corpo = { chave, receber: "retirada", itens: DOIS_PRATOS_E_SUCO(), forma: "pix", totalVistoCentavos: rev.totalCentavos, presente: { presenteId: p.id } };
    expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null))).message).toBe(PRESENTE_NAO_DISPONIVEL);
    expect(await doPedido(chave)).toBeUndefined();
  });
});

describe("a nota fiscal: o desconto do presente e o do Clube no item (contador, 25/12/2026; decisão 0048, H10)", () => {
  const descontos = (n: { itens: { descontoCentavos: number }[] }) => n.itens.map((i) => i.descontoCentavos);

  it("o presente vai no item em que o banco o pôs (o prato), nada no suco; o worker (erp_worker) monta a nota", async () => {
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const m = await membro();
      const p = await presente({ percentualPb: 2000 });
      const g = await pagar(m, DOIS_PRATOS_E_SUCO(), p.id);
      expect(g).toMatchObject({ desconto_tipo: "presente", desconto_centavos: 500 });
      await confirmar(g.txid);
      const r = await notaEnviadaDoPedido(db, worker, g.pedido_id, socio.usuarioId);
      expect(r.situacao).toBe("autorizada");
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([5000, 1000]);
      expect(descontos(r.nota)).toEqual([500, 0]);
      expect(r.nota).toMatchObject({ descontoCentavos: 500, totalCentavos: 5500 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });

  it("o desconto do Clube da loja online: nos itens das categorias da versão (o café de fora fica sem); em todas, repartido", async () => {
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const m = await membro();
      const itens = [
        { produtoId: prato, quantidade: 2 },
        { produtoId: cafe, quantidade: 1 },
      ];
      await salvarRegrasDoClube(db, socio, { ...REGRAS, todasAsCategorias: false, categorias: [almoco] });
      let g: Awaited<ReturnType<typeof pagar>>;
      try {
        g = await pagar(m, itens, null);
      } finally {
        await salvarRegrasDoClube(db, socio, REGRAS);
      }
      // 5% dos pratos (5000) = 250; o café (bebidas) não participa.
      expect(g).toMatchObject({ desconto_tipo: "clube", desconto_centavos: 250 });
      await confirmar(g.txid);
      const r = await notaEnviadaDoPedido(db, worker, g.pedido_id, socio.usuarioId);
      expect(descontos(r.nota)).toEqual([250, 0]);
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
      // Em todas as categorias: 5% de 5600 = 280, repartido na proporção (250 e 30).
      const t = await pagar(m, itens, null);
      expect(t).toMatchObject({ desconto_tipo: "clube", desconto_centavos: 280 });
      await confirmar(t.txid);
      const x = await notaEnviadaDoPedido(db, worker, t.pedido_id, socio.usuarioId);
      expect(descontos(x.nota)).toEqual([250, 30]);
      expect(x.nota).toMatchObject({ descontoCentavos: 280, totalCentavos: 5320 });
      expect(descontoDaNotaFecha(x.nota)).toBe(true);
    });
  });

  it("os itens do Clube ficam gravados no Pagar: trocar a categoria depois não muda a nota; o pedido de antes da 0117 reparte pelos itens pagos", async () => {
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const m = await membro();
      await salvarRegrasDoClube(db, socio, { ...REGRAS, todasAsCategorias: false, categorias: [almoco] });
      let g: Awaited<ReturnType<typeof pagar>>;
      try {
        g = await pagar(m, [{ produtoId: prato, quantidade: 2 }, { produtoId: cafe, quantidade: 1 }], null);
      } finally {
        await salvarRegrasDoClube(db, socio, REGRAS);
      }
      await confirmar(g.txid);
      // O banco gravou, no Pagar, só o prato (o café é de bebidas).
      const gravados = (await sql<{ produto: number }>`SELECT i.produto_id AS produto FROM loja_pedido_clube_item k JOIN pedido_item i ON i.id = k.pedido_item_id WHERE k.loja_pedido_id = ${g.id}`.execute(db)).rows;
      expect(gravados).toEqual([{ produto: prato }]);
      const r = await notaEnviadaDoPedido(db, worker, g.pedido_id, socio.usuarioId);
      expect(descontos(r.nota)).toEqual([250, 0]);
      const agora = async () => [...(await descontoDaContaNosItens(worker, g.pedido_id, await calcularConta(worker, g.pedido_id))).porItem.values()];
      const bebidas = (await sql<{ c: number }>`SELECT categoria_id AS c FROM produto WHERE id = ${cafe}`.execute(db)).rows[0]!.c;
      // O prato vai para bebidas e o café para o almoço: a nota (emitida de novo, ou comparada num novo Pago) não muda.
      await sql`UPDATE produto SET categoria_id = CASE WHEN id = ${prato} THEN ${bebidas}::int ELSE ${almoco}::int END WHERE id IN (${prato}, ${cafe})`.execute(db);
      try {
        expect(await agora()).toEqual([250, 0]);
        // Pedido de antes da 0117 (sem o registro; só no banco de teste): 250 repartido pelos itens pagos, sem olhar a categoria.
        await db.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`DELETE FROM loja_pedido_clube_item WHERE loja_pedido_id = ${g.id}`.execute(trx);
        });
        expect(await agora()).toEqual([224, 26]);
      } finally {
        await sql`UPDATE produto SET categoria_id = CASE WHEN id = ${prato} THEN ${almoco}::int ELSE ${bebidas}::int END WHERE id IN (${prato}, ${cafe})`.execute(db);
      }
      expect(await agora()).toEqual([224, 26]);
      // A gestão não grava direto: quem barra é a permissão (REVOKE). O superusuário sem a marca do gatilho é recusado pela trava
      // contra engano (ela não o protege: ele pode ligar a marca). A loja nem lê.
      const item = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${g.pedido_id} ORDER BY i.id LIMIT 1`.execute(db)).rows[0]!.id;
      expect((await erroDe(sql`INSERT INTO loja_pedido_clube_item (pedido_item_id, loja_pedido_id) VALUES (${item}, ${g.id})`.execute(app))).message).toMatch(negado);
      expect((await erroDe(sql`INSERT INTO loja_pedido_clube_item (pedido_item_id, loja_pedido_id) VALUES (${item}, ${g.id})`.execute(db))).message).toMatch(/só são gravados pelo banco/);
      expect((await erroDe(sql`SELECT count(*) FROM loja_pedido_clube_item`.execute(loja))).message).toMatch(negado);
    });
  });
});

describe("o registro dos itens do Clube só leva categoria ATIVA da versão (2ª revisão do PR 428, BAIXO 1)", () => {
  it("a categoria da versão desativada no meio do Pagar (depois da conferência do desconto): os itens dela não entram no registro", async () => {
    const catTeste = (await salvarCategoria(db, socio, { nome: nome("Categoria que sai") })).id;
    // Um gatilho só deste teste desativa a categoria logo depois de o pedido online nascer, antes do gatilho que grava os itens
    // do Clube (os gatilhos AFTER correm em ordem de nome): a conferência do desconto (BEFORE) já viu a categoria ativa.
    await sql.raw(`CREATE FUNCTION teste_desativa_categoria_${s}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
      BEGIN UPDATE categoria SET ativo = false WHERE id = ${catTeste}; RETURN NULL; END $f$`).execute(db);
    await sql.raw(`CREATE TRIGGER loja_pedido_aaa_teste_${s} AFTER INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION teste_desativa_categoria_${s}()`).execute(db);
    const daCategoria = (await sql<{ c: number }>`SELECT categoria_id AS c FROM produto WHERE id = ${suco}`.execute(db)).rows[0]!.c;
    await sql`UPDATE produto SET categoria_id = ${catTeste} WHERE id = ${suco}`.execute(db);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, todasAsCategorias: false, categorias: [almoco, catTeste] });
    try {
      const m = await membro();
      const g = await pagar(m, DOIS_PRATOS_E_SUCO(), null);
      // A conferência viu as duas categorias ativas: 5% de 6000 = 300.
      expect(g).toMatchObject({ desconto_tipo: "clube", desconto_centavos: 300 });
      expect((await sql<{ ativo: boolean }>`SELECT ativo FROM categoria WHERE id = ${catTeste}`.execute(db)).rows[0]!.ativo).toBe(false);
      const gravados = (await sql<{ produto: number }>`SELECT i.produto_id AS produto FROM loja_pedido_clube_item k JOIN pedido_item i ON i.id = k.pedido_item_id WHERE k.loja_pedido_id = ${g.id}`.execute(db)).rows;
      expect(gravados).toEqual([{ produto: prato }]);
      // O valor não muda (300); só a divisão por item segue o registro: tudo no prato.
      await confirmar(g.txid);
      const porItem = await descontoDaContaNosItens(db, g.pedido_id, await calcularConta(db, g.pedido_id));
      expect([...porItem.porItem.values()]).toEqual([300, 0]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
      await sql.raw(`DROP TRIGGER loja_pedido_aaa_teste_${s} ON loja_pedido; DROP FUNCTION teste_desativa_categoria_${s}()`).execute(db);
      await sql`UPDATE produto SET categoria_id = ${daCategoria} WHERE id = ${suco}`.execute(db);
    }
  });
});

describe("o banco recusa o forjado", () => {
  it("desconto diferente do presente, acima do preço, presente vencido ou já usado, entrega, não membro; o uso só pelo banco; papéis", async () => {
    const m = await membro();
    const p = await presente({ percentualPb: 2000 });
    const por = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const bairro = (await sql<{ id: number }>`SELECT id FROM loja_online_bairro ORDER BY id LIMIT 1`.execute(db)).rows[0]?.id ?? null;
    /** Um pedido montado pelo superusuário (como faria a loja, sem o "Pagar"): 1 prato a R$ 25,00; a transação sempre desfaz. */
    const montar = (fn: (trx: Banco, pedido: number) => Promise<unknown>) =>
      erroDoBanco(
        db.transaction().execute(async (trx) => {
          const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES ((SELECT id FROM site_unidade), 'retirada', 'delivery', 'Forjado', ${por}) RETURNING id`.execute(trx)).rows[0]!.id;
          const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedido}, 1, ${por}) RETURNING id`.execute(trx)).rows[0]!.id;
          const item = (
            await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, origem, lancado_por, chave) VALUES (${rodada}, ${prato}, 1, '{}', 'atendente', ${por}, ${`forjado-${randomUUID()}`}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          await sql`UPDATE pedido_item SET unitario_centavos = 2500, total_centavos = 2500,
            preco = jsonb_build_object('canal', 'delivery', 'unitarioCentavos', 2500, 'baseCentavos', 2500, 'tamanho', null, 'adicionais', '[]'::jsonb, 'combo', '[]'::jsonb) WHERE id = ${item}`.execute(trx);
          await fn(trx, pedido);
          throw new Error("chegou ao fim sem recusa");
        }),
      );
    const online = (trx: Banco, pedido: number, o: { desconto?: number; presente?: number | null; conta?: number; tipo?: string | null; entrega?: boolean } = {}) => {
      const desconto = o.desconto ?? 500;
      return sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, clube_presente_id,
          total_centavos, fatura_centavos, clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos)
        VALUES (${pedido}, ${`forjado-${randomUUID().slice(0, 8)}`}, ${o.conta ?? m.contaId}, ${o.entrega ? "entrega" : "retirada"}, ${o.entrega ? bairro : null}, 2500, 0, ${desconto},
          ${o.tipo === undefined ? "presente" : o.tipo}, ${o.presente === undefined ? p.id : o.presente}, ${2500 - desconto}, 0, 0, NULL, 0, 0)`.execute(trx);
    };
    const confere = /Desconto do presente do Clube que não confere/;
    // O certo passa (e grava o uso, desfeito com a transação).
    expect((await montar((trx, pedido) => online(trx, pedido))).message).toBe("chegou ao fim sem recusa");
    for (const desconto of [499, 501, 2500, 2600, 1]) expect((await montar((trx, pedido) => online(trx, pedido, { desconto }))).message).toMatch(confere);
    // Desconto negativo ou zero com o tipo do presente: as regras do pedido recusam.
    for (const desconto of [0, -1]) expect((await montar((trx, pedido) => online(trx, pedido, { desconto }))).code).toBe("23514");
    // O tipo e o presente andam juntos.
    expect((await montar((trx, pedido) => online(trx, pedido, { presente: null }))).message).toMatch(/loja_pedido_presente|encerrado ou vencido/);
    expect((await montar((trx, pedido) => online(trx, pedido, { tipo: null, desconto: 0 }))).message).toMatch(/loja_pedido_presente/);
    if (bairro !== null) expect((await montar((trx, pedido) => online(trx, pedido, { entrega: true }))).hint).toBe("presente_so_na_loja");
    const comum = await novaConta();
    expect((await montar((trx, pedido) => online(trx, pedido, { conta: comum.contaId }))).message).toMatch(/sem membro ativo/);
    const vencido = (
      await sql<{ id: number }>`INSERT INTO clube_presente_desconto (nome, alvo, produto_id, percentual_pb, vale_ate, criado_em, criado_por)
        VALUES (${nome("Vencido")}, 'produto', ${prato}, 2000, now() - interval '1 minute', now() - interval '2 days', ${socio.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    criados.push(vencido);
    expect((await montar((trx, pedido) => online(trx, pedido, { presente: vencido }))).message).toMatch(/encerrado ou vencido/);
    // Já usado por esta conta: recusado (o uso de verdade, pelo "Pagar").
    const g = await pagar(m, [{ produtoId: prato, quantidade: 1 }], p.id);
    expect((await montar((trx, pedido) => online(trx, pedido))).message).toMatch(/já usado/);
    // O índice único sozinho (o gatilho fica de fora, gravando o uso direto pelo superusuário): um uso de pé por conta.
    const duplo = await erroDoBanco(sql`INSERT INTO clube_presente_uso (presente_id, conta_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb)
      SELECT ${p.id}, ${m.contaId}, o.id, u.pedido_item_id, 2500, 500, 2000 FROM loja_pedido o, clube_presente_uso u
      WHERE u.loja_pedido_id = ${g.id} AND o.id <> ${g.id} AND NOT EXISTS (SELECT 1 FROM clube_presente_uso x WHERE x.loja_pedido_id = o.id) LIMIT 1`.execute(db));
    expect(duplo).toMatchObject({ code: "23505", constraint: "clube_presente_um_uso" });
    // Nenhum papel grava ou muda o uso direto.
    for (const b of [loja, app, worker])
      expect(
        (await erroDoBanco(sql`INSERT INTO clube_presente_uso (presente_id, conta_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb) VALUES (${p.id}, ${m.contaId}, ${g.id}, 1, 1, 1, 1)`.execute(b))).message,
      ).toMatch(negado);
    for (const b of [loja, app]) expect((await erroDoBanco(sql`UPDATE clube_presente_uso SET desfeito_em = now() WHERE presente_id = ${p.id}`.execute(b))).message).toMatch(negado);
    // A loja não lê quem criou nem o motivo do fim; o worker não lê nada; a gestão lê os usos.
    expect((await erroDoBanco(sql`SELECT criado_por FROM clube_presente_desconto`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`SELECT motivo FROM clube_presente_desconto_fim`.execute(loja))).message).toMatch(negado);
    for (const t of ["clube_presente_desconto", "clube_presente_desconto_fim", "clube_presente_uso"]) expect((await erroDoBanco(sql`SELECT count(*) FROM ${sql.table(t)}`.execute(worker))).message).toMatch(negado);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_presente_uso WHERE presente_id = ${p.id}`.execute(app)).rows[0]!.n).toBe(1);
    // A ida para a cozinha só com o uso de pé: com o uso desfeito à força (o superusuário, só aqui), a confirmação não manda.
    await sql`UPDATE clube_presente_uso SET desfeito_em = clock_timestamp() WHERE loja_pedido_id = ${g.id}`.execute(db);
    const aviso = (await pix.pagar(g.txid)).aviso;
    await tratarAvisoPix(app, pix, aviso).catch(() => undefined);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${g.pedido_id} AND estado = 'enviada'`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("revisão do PR 411", () => {
  /** Os convênios criados aqui, desligados no fim (a busca pelo CPF fica mais lenta a cada convênio ativo). */
  const conveniosDoTeste: { id: number; regras: Record<string, unknown> }[] = [];
  async function ligarConvenio(c: Conta, porcento: number, quemPaga: "empresa" | "pessoa") {
    const cpf = cpfFicticio();
    const regras = {
      empresa: nome("Empresa Presentes"), cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null,
      desconto: { tipo: "porcento", porcento }, categorias: [almoco], dias: [0, 1, 2, 3, 4, 5, 6], horario: null,
      identificacao: "cpf", quemPaga, limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 }, canais: ["salao", "balcao", "delivery"], unidadesOnline: 5,
    };
    const convenioId = (await salvarConvenio(db, dono, { regras })).id;
    conveniosDoTeste.push({ id: convenioId, regras });
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Presentes"), cpf });
    await ligarContaAoConvenio(loja, c.segredo, { cpf });
    const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
  }
  async function ligarFuncionario(c: Conta) {
    await zerarJanelaDoCodigoDaLoja(db);
    const login = `presentes.func.${s}.${++n}`;
    await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Funcionário Presentes ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const g = await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "atendente", login), {});
    await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, { ip: null });
  }

  it("M1: contra o funcionário: o funcionário maior fica (o presente guardado, sem uso); no empate, o funcionário; o presente maior vence", { timeout: 60_000 }, async () => {
    const m = await membro();
    await ligarFuncionario(m);
    const sem = await revisar(m, DOIS_PRATOS_E_SUCO());
    expect(sem.desconto?.tipo).toBe("funcionario");
    const f = sem.descontoCentavos;
    // O presente no prato (R$ 25,00): menor, igual e maior que o do funcionário.
    expect(f * 4).toBeLessThanOrEqual(10_000);
    const menor = await presente({ percentualPb: (f - 1) * 4 });
    const igual = await presente({ percentualPb: f * 4 });
    const maior = await presente({ percentualPb: 10_000 });
    for (const p of [menor, igual]) {
      const r = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: p.id } });
      expect([r.desconto?.tipo, r.descontoCentavos]).toEqual(["funcionario", f]);
      expect(r.avisos).toContain(PRESENTE_FICA_GUARDADO);
    }
    const g = await pagar(m, DOIS_PRATOS_E_SUCO(), igual.id);
    expect(g).toMatchObject({ desconto_tipo: "funcionario", desconto_centavos: f, clube_presente_id: null });
    expect(await usos(igual.id)).toEqual([]);
    const r = await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: maior.id } });
    expect([r.desconto?.tipo, r.descontoCentavos]).toEqual(["presente", 2500]);
    expect(r.avisos).not.toContain(PRESENTE_FICA_GUARDADO);
    const h = await pagar(m, DOIS_PRATOS_E_SUCO(), maior.id);
    expect(h).toMatchObject({ desconto_tipo: "presente", desconto_centavos: 2500, clube_presente_id: maior.id });
    for (const x of [g, h]) await encerrarSemPagamento(db, x.pagamento_id, "expirado");
  });

  it("M1 (H27): o convênio pago pela empresa que vence o funcionário tira o presente, mesmo maior (com o aviso); pago pela pessoa, o presente disputa", { timeout: 60_000 }, async () => {
    try {
      const maior = await presente({ percentualPb: 10_000 });
      // Convênio da empresa 30% dos itens do almoço (R$ 60,00 -> R$ 18,00): o presente (R$ 25,00) não entra.
      const a = await membro();
      await ligarConvenio(a, 30, "empresa");
      const ra = await revisar(a, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: maior.id } });
      expect([ra.desconto?.tipo, ra.descontoCentavos]).toEqual(["convenio", 1800]);
      expect(ra.faturaEmpresaCentavos).toBeGreaterThan(0);
      expect(ra.avisos).toContain(PRESENTE_FICA_GUARDADO);
      expect(ra.avisos).toContain(CLUBE_FICA_COM_O_CONVENIO);
      // Com o funcionário também (15% de R$ 60,00 = R$ 9,00, menor que o convênio): continua o convênio, sem o presente.
      await ligarFuncionario(a);
      const rb = await revisar(a, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: maior.id } });
      expect([rb.desconto?.tipo, rb.descontoCentavos]).toEqual(["convenio", 1800]);
      expect(rb.avisos).toContain(PRESENTE_FICA_GUARDADO);
      // Convênio pago pela PESSOA: vale o maior (o presente), sem o aviso.
      const d = await membro();
      await ligarConvenio(d, 30, "pessoa");
      const rd = await revisar(d, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: maior.id } });
      expect([rd.desconto?.tipo, rd.descontoCentavos, rd.faturaEmpresaCentavos]).toEqual(["presente", 2500, 0]);
      expect(rd.avisos).not.toContain(PRESENTE_FICA_GUARDADO);
    } finally {
      for (const c of conveniosDoTeste.splice(0)) await salvarConvenio(db, dono, { id: c.id, regras: { ...c.regras, ativo: false }, motivo: "Fim do teste dos presentes" });
    }
  });

  it("M2 (H127): o presente volta em todo pedido não feito: falhou, incerto, vencido pelo worker (erp_worker), loja fechada e valor diferente (a devolver)", { timeout: 60_000 }, async () => {
    type Gravado = { pagamento_id: number; pedido_id: number; txid: string };
    const comPix = (m: Conta, presenteId: number): Promise<Gravado> => pagar(m, DOIS_PRATOS_E_SUCO(), presenteId);
    /** O "Pagar" com cartão (simulador): recusado pela operadora, ou cobrado e sem confirmação (incerto). */
    const comCartao = (provedor: ProvedorCartao, r: "A" | "R") => async (m: Conta, presenteId: number): Promise<Gravado> => {
      const itens = DOIS_PRATOS_E_SUCO();
      const rev = await revisar(m, itens, { presente: { presenteId } });
      const chave = chaveNova();
      const corpo = { chave, receber: "retirada", itens, forma: "cartao", cartaoToken: `SIMTOK${r}${randomBytes(12).toString("hex")}`, totalVistoCentavos: rev.totalCentavos, presente: { presenteId } };
      await pagarPedidoOnline(loja, corpo, { contaId: m.contaId, segredoDaConta: m.segredo, conferencia: conferenciaDoWorker(worker, { pix, cartao: provedor }) }, pix, provedor).catch(() => undefined);
      return (await doPedido(chave))!;
    };
    const cartao = new ProvedorCartaoSimulado(db);
    const caiuDepois: ProvedorCartao = {
      nome: cartao.nome,
      simulacao: true,
      tokenValido: (t) => cartao.tokenValido(t),
      cobrarCartao: async (e) => (await cartao.cobrarCartao(e), Promise.reject(new Error("caiu"))),
      consultarCobranca: () => Promise.reject(new Error("fora")),
      conferirAviso: (a) => cartao.conferirAviso(a),
      devolver: (e) => cartao.devolver(e),
      consultarDevolucao: (k) => cartao.consultarDevolucao(k),
    };
    const volta = async (estado: string, fazer: (g: Gravado) => Promise<unknown>, pagarComo: (m: Conta, presenteId: number) => Promise<Gravado> = comPix) => {
      const m = await membro();
      const p = await presente();
      const g = await pagarComo(m, p.id);
      await fazer(g);
      const lp = (await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE id = ${g.pagamento_id}`.execute(db)).rows[0]!.e;
      expect([estado, lp]).toEqual([estado, estado.startsWith("estorno_pendente") ? "estorno_pendente" : estado]);
      expect(await usos(p.id)).toEqual([{ conta_id: m.contaId, desconto_centavos: 500, desfeito: true }]);
      expect((await clubeDaConta(loja, m)).presentes.map((x) => x.id)).toContain(p.id);
      // Nunca vai para a cozinha.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${g.pedido_id} AND estado = 'enviada'`.execute(db)).rows[0]!.n).toBe(0);
    };
    // O cartão recusado pela operadora (falhou) e o cartão cobrado sem confirmação (incerto).
    await volta("falhou", async () => undefined, comCartao(cartao, "R"));
    await volta("incerto", async () => undefined, comCartao(caiuDepois, "A"));
    // Vencido: o encerramento do Pix vencido com o papel do worker (erp_worker), o mesmo que a conferência dele chama.
    await volta("expirado", (g) => encerrarSemPagamento(worker, g.pagamento_id, "expirado"));
    // O cliente pagou e a loja não fez o pedido: a loja pausou no meio (loja fechada) ou o valor não bateu. A devolver.
    await volta("estorno_pendente:loja_fechada", async (g) => {
      await pausarVenda(db, socio, { canal: "delivery", minutos: 30, motivo: "Teste do presente" });
      try {
        expect((await tratarAvisoPix(app, pix, (await pix.pagar(g.txid)).aviso)).resultados).toEqual(["loja_fechada"]);
      } finally {
        await abrirSempre(db);
      }
    });
    await volta("estorno_pendente:valor_diferente", async (g) => {
      expect((await tratarAvisoPix(app, pix, (await pix.pagar(g.txid, { valorCentavos: 1 })).aviso)).resultados).toEqual(["valor_diferente"]);
    });
  });

  it("B1: motivo de 1 letra ou recusado pelo banco: dados inválidos, nunca erro do sistema", async () => {
    const p = await presente();
    const e = await erroDe(encerrarPresenteDeDesconto(db, socio, { id: p.id, motivo: "x" }));
    expect([e.codigo, e.message]).toEqual(["dados_invalidos", "Motivo: pelo menos 2 letras (ou deixe vazio)."]);
    // Vazio vale (sem motivo).
    expect((await encerrarPresenteDeDesconto(db, socio, { id: p.id, motivo: "  " })).motivo).toBeNull();
  });

  it("B2: presente de produto ou de categoria desativados não aparece nem entra; reativado, volta", async () => {
    const m = await membro();
    const noCafe = await presente({ produtoId: cafe, percentualPb: 5000 });
    const naCategoria = await presente({ alvo: "categoria", categoriaId: almoco, percentualPb: 5000 });
    const ids = async () => (await clubeDaConta(loja, m)).presentes.map((x) => x.id);
    expect(await ids()).toEqual(expect.arrayContaining([noCafe.id, naCategoria.id]));
    await sql`UPDATE produto SET ativo = false WHERE id = ${cafe}`.execute(db);
    await sql`UPDATE categoria SET ativo = false WHERE id = ${almoco}`.execute(db);
    try {
      expect(await ids()).not.toContain(noCafe.id);
      expect(await ids()).not.toContain(naCategoria.id);
      // O desconto não entra por um presente indisponível (o carrinho com o café só serve se o café estiver à venda).
      expect((await revisar(m, DOIS_PRATOS_E_SUCO(), { presente: { presenteId: naCategoria.id } })).impedimentos).toContain(PRESENTE_NAO_DISPONIVEL);
    } finally {
      await sql`UPDATE produto SET ativo = true WHERE id = ${cafe}`.execute(db);
      await sql`UPDATE categoria SET ativo = true WHERE id = ${almoco}`.execute(db);
    }
    expect(await ids()).toEqual(expect.arrayContaining([noCafe.id, naCategoria.id]));
  });

  it("B3 e B4: a loja lê dos usos só o presente, a conta e se foi desfeito; os textos dizem 'num pedido para retirar na loja'", async () => {
    expect((await erroDoBanco(sql`SELECT loja_pedido_id FROM clube_presente_uso LIMIT 1`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`SELECT desconto_centavos FROM clube_presente_uso LIMIT 1`.execute(loja))).message).toMatch(negado);
    await sql`SELECT presente_id, conta_id, desfeito_em FROM clube_presente_uso LIMIT 1`.execute(loja);
    expect(PRESENTE_SO_NA_LOJA).toBe("Presentes do Clube só num pedido para retirar na loja ou pelo QR Code da mesa, nunca na entrega. Para usar o presente aqui, escolha Retirar na loja.");
    expect(TEXTO_DOS_PRESENTES_DE_DESCONTO).not.toMatch(/consumir/);
    // B6: o de 100% avisa que precisa de outro item pago (no texto do presente e nas regras).
    expect(textoDoPresenteDeDesconto({ alvo: "categoria", percentualPb: 10_000 }, "Lanches")).toBe("1 produto de Lanches sem custo (o de maior preço no pedido), junto de pelo menos 1 item pago");
    expect(TEXTO_DOS_PRESENTES_DE_DESCONTO).toContain("O presente que deixa o produto sem custo (100%) precisa de pelo menos um outro item pago no mesmo pedido.");
  });
});

