/**
 * Clube E-MOTION, parte 4: PRÊMIOS, TROCA de pontos e PRESENTES (S12, RC-21; decisão 0072; migração 0095). Contra
 * PostgreSQL real, com os papéis da implantação: o "Pagar" e a conta pela loja pública (`erp_loja`), a confirmação do
 * pagamento, o cancelamento e o worker pela gestão (`erp_app`) e pelo `erp_worker`, duas conexões nas disputas, só dados
 * fictícios (CPF de teste).
 * Cobre: os textos presos à versão; os prêmios em versões (só sócios, o autor, o banco recusando o forjado); o valor de
 * referência; a troca na revisão e no "Pagar" ("preço do dia", saldo, membro, Clube ligado); o prêmio como item comum com
 * UMA baixa pela ficha na liberação (RC-01) e nenhuma baixa ou ticket a mais com aviso repetido; o "vale o maior" só sobre
 * os itens pagos; a troca desfeita no pedido que não foi feito e os pontos que NÃO voltam no pedido devolvido (H17); duas
 * trocas ao mesmo tempo; a ordem dos lotes (os que vencem primeiro); os presentes (desligados até um sócio ligar,
 * boas-vindas no primeiro pedido pago, aniversário, sentimos sua falta); a conta apagada; os papéis.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  apagarContaDoCliente,
  calcularConta,
  codigoDoClubeParaComanda,
  CARTAO_NAO_CONFIRMADO,
  conferirPagamentosOnline,
  decidirPedidoDeVinculo,
  desistirDoPedido,
  FATURA_DESFEITA,
  identificarNaComanda,
  ligarContaAoConvenio,
  PIX_NAO_GERADO,
  ProvedorCartaoSimulado,
  salvarConvenio,
  salvarPessoaDoConvenio,
  type ProvedorCartao,
  type ProvedorPix,
  cancelarPedidoOnlinePago,
  clubeDaConta,
  conferirEstoque,
  criarUsuario,
  contaDaSessao,
  cpfFicticio,
  darPresentesDoClube,
  PresentesDoClubeFalharam,
  encerrarSemPagamento,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  pedirDeNovoDaConta,
  PREMIO_SALDO_NEGATIVO,
  PREMIO_SO_PARA_MEMBRO,
  PRESENTE_SEM_DINHEIRO,
  liberarEntradaDoClube,
  ENTRADA_PARA_CONFERIR,
  PRESENTE_SO_EM_PONTOS,
  PRODUTO_NAO_SERVE_DE_PREMIO,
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
  salvarPremio,
  salvarPresente,
  salvarProduto,
  salvarReferenciaDoPonto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  TEXTO_DO_PRESENTE_ANIVERSARIO,
  TEXTO_DO_PRESENTE_BOAS_VINDAS,
  TEXTO_DO_PRESENTE_SENTIMOS_FALTA,
  TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM,
  TEXTO_DOS_PREMIOS_COMO_TROCA,
  TEXTO_DOS_PREMIOS_NAO_ACUMULA,
  TEXTO_DOS_PREMIOS_PRECO_DO_DIA,
  TEXTO_DOS_PREMIOS_QUANDO_SAEM,
  TEXTO_DOS_PREMIOS_SALDO,
  TEXTOS_DOS_PREMIOS_PROVISORIOS,
  TEXTO_DOS_PONTOS_VALIDADE,
  TROCA_MUDOU_AGORA,
  tratarAvisoPix,
  trocarPontosNaComanda,
  vencerPontosDoClube,
  verClube,
  verPedidoOnline,
  VERSAO_DAS_REGRAS_DOS_PONTOS,
  VERSAO_DAS_REGRAS_DOS_PREMIOS,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  CORTESIA_FORA_DA_SEMANA,
  CORTESIA_INDISPONIVEL,
  CORTESIA_JA_PEDIDA,
  pedirCortesiaDeAniversario,
  PREMIOS_SO_NA_LOJA,
  TEXTO_DOS_PREMIOS_SO_NA_LOJA,
  TEXTO_DOS_PRESENTES_DE_DESCONTO,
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
  chaveDe,
  conferenciaDoWorker,
  TODA_A_FILA, pedidoPagoDeTeste } from "./apoio";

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
let pix: ProvedorPixSimulado;
let cartao: ProvedorCartaoSimulado;
let outroWorker: Banco;
let prato: number;
let suco: number;
let cafe: number;
let grao: number;
let comTamanho: number;
let premioCafe: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
// Telefone e complemento únicos: a entrada no Clube compara com as outras contas do Clube (H44).
const telefone = telefoneDeTeste;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** Clube ligado, 5% em tudo, sem teto, 2 pontos por real, valendo 12 meses. */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;
const PRESENTE_DESLIGADO = { ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 };

async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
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
  const login = `prog.premios.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Prêmios ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  gerente = await atorDoCargo(db, "gerente");
  administrador = await atorDoCargo(db, "administrador");
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  cartao = new ProvedorCartaoSimulado(db);
  outroWorker = bancoDoApp("erp_worker");
  const almoco = (await salvarCategoria(db, socio, { nome: `Almoço Prêmios ${s}` })).id;
  const bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Prêmios ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Prêmios ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Prêmios"), unidadeBase: "g", area: "cozinha" })).id;
  grao = (await salvarIngrediente(db, socio, { nome: nome("Grão Prêmios"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, {
    itens: [
      { ingredienteId: carne, quantidade: "5000", local: "em_uso", valorCentavos: 1000 },
      { ingredienteId: grao, quantidade: "5000", local: "em_uso", valorCentavos: 1000 },
    ],
  });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Prêmios"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Prêmios"), categoriaId: almoco, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  cafe = (await salvarProduto(db, socio, { nome: nome("Café Prêmios"), categoriaId: bebidas, precoCentavos: 600, tipoProducaoId: chapa, tempoPreparoMin: 1 })).id;
  comTamanho = (
    await salvarProduto(db, socio, {
      nome: nome("Açaí Prêmios"),
      categoriaId: bebidas,
      precoCentavos: 1500,
      tipoProducaoId: chapa,
      tempoPreparoMin: 1,
      tamanhos: [
        { nome: "Médio", acrescimoCentavos: 0 },
        { nome: "Grande", acrescimoCentavos: 300 },
      ],
    })
  ).id;
  for (const p of [prato, suco]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  // O café do prêmio baixa 10 g de grão pela ficha (a baixa conferida no teste do RC-01).
  for (const p of [cafe, comTamanho]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: grao, quantidade: "10" }] } });
  await salvarBairroDaLojaOnline(db, socio, { nome: `Centro Prêmios ${s}`, taxaCentavos: 500, minutosEntrega: 15 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, abertosPorCliente: 5, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
  premioCafe = (await salvarPremio(db, socio, { nome: nome("Café do Clube"), pontos: 100, produtoId: cafe, descricao: "Um café coado" })).id;
  for (const tipo of ["boas_vindas", "aniversario"]) await salvarPresente(db, socio, { tipo, ...PRESENTE_DESLIGADO });
  await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO, diasSemPedir: 30 });
}, 60_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `premios-${s}`);
  for (const tipo of ["boas_vindas", "aniversario"]) await salvarPresente(db, socio, { tipo, ...PRESENTE_DESLIGADO });
  await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO, diasSemPedir: 30 });
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  // As regras da loja de volta ao padrão para os outros arquivos (os pedidos esperando o pagamento: 2 por cliente).
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, abertosPorCliente: 2, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, outraLoja, app, worker, outroWorker]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `premios.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Prêmios ${s}`, telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
const ip = () => `198.51.100.${++n % 250}`;
const cadastro = (nascimento = "1990-05-10") => ({ cpf: cpfFicticio(), nascimento, cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } });
async function membro(nascimento?: string) {
  const c = await novaConta();
  await entrarNoClube(loja, c.segredo, cadastro(nascimento), { ip: ip() });
  return c;
}
const DOIS_PRATOS_E_SUCO = () => [
  { produtoId: prato, quantidade: 2 },
  { produtoId: suco, quantidade: 1 },
];
const UM_SUCO = () => [{ produtoId: suco, quantidade: 1 }];
const chaveNova = () => chaveDe(`premios-${s}`);
const revisar = (c: Conta | null, itens: { produtoId: number; quantidade: number }[], extra: Record<string, unknown> = {}) =>
  revisarPedidoOnline(loja, { chave: chaveNova(), receber: "retirada", itens, ...extra }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });

/** Um bairro de entrega desta loja (criado uma vez por arquivo). */
let bairroDoArquivo: number | null = null;
async function bairroDeTeste(): Promise<number> {
  if (bairroDoArquivo === null) {
    const nomeDoBairro = `Bairro Prêmios ${s}`;
    bairroDoArquivo = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 10 })).bairros.find((b) => b.nome === nomeDoBairro)!.id;
  }
  return bairroDoArquivo;
}
const entregaDeTeste = async () => ({ receber: "entrega", bairroId: await bairroDeTeste(), endereco: { rua: "Rua das Flores", numero: "10" } });

type Gravado = { id: number; pedido_id: number; resgate_pontos: number; resgate_centavos: number; total_centavos: number; subtotal_centavos: number; desconto_centavos: number; clube_pontos: number; txid: string; pagamento_id: number };
async function doPedido(chave: string): Promise<Gravado> {
  return (
    await sql<Gravado>`
      SELECT o.id, o.pedido_id, o.resgate_pontos, o.resgate_centavos, o.total_centavos, o.subtotal_centavos, o.desconto_centavos, o.clube_pontos, lp.txid, lp.id AS pagamento_id
      FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
/** Revisa e paga (o "Pagar" pela loja), com os prêmios e os pontos que a revisão mostrou. Não confirma o pagamento. */
async function pagar(c: Conta, itens = UM_SUCO(), premios: number[] = [], extra: Record<string, unknown> = {}, banco: Banco = loja) {
  const rev = await revisar(c, itens, premios.length ? { premios: premios.map((premioId) => ({ premioId })) } : {});
  const chave = chaveNova();
  const corpo = {
    chave,
    receber: "retirada",
    itens,
    forma: "pix",
    totalVistoCentavos: rev.totalCentavos,
    ...(premios.length ? { premios: premios.map((premioId) => ({ premioId })), pontosVistos: rev.resgatePontos } : {}),
    ...extra,
  };
  const r = await pagarPedidoOnline(banco, corpo, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
  return { rev, chave, corpo, r, ...(await doPedido(chave)) };
}
async function confirmar(txid: string) {
  const aviso = (await pix.pagar(txid)).aviso;
  expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
  return aviso;
}
async function pagarEConfirmar(c: Conta, itens = DOIS_PRATOS_E_SUCO(), premios: number[] = []) {
  const p = await pagar(c, itens, premios);
  const aviso = await confirmar(p.txid);
  return { ...p, aviso };
}
type Movimento = { id: number; tipo: string; pontos: number; lote_id: number | null; loja_pedido_id: number | null; presente: string | null; presente_ref: string | null; dias: number | null };
const extrato = async (contaId: number) =>
  (
    await sql<Movimento>`SELECT id::int, tipo, pontos, lote_id::int, loja_pedido_id, presente, presente_ref,
        CASE WHEN tipo IN ('ganho', 'presente') THEN round(extract(epoch FROM expira_em - em) / 86400)::int END AS dias
      FROM clube_ponto_movimento WHERE conta_id = ${contaId} ORDER BY id`.execute(db)
  ).rows;
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT clube_pontos_saldo(${contaId}) AS s`.execute(db)).rows[0]!.s;
const graoNoEstoque = async () =>
  Number((await sql<{ q: string }>`SELECT coalesce(sum(s.quantidade), 0)::numeric(16, 3)::text AS q FROM estoque_saldo s JOIN estoque_item e ON e.id = s.item_id WHERE e.ingrediente_id = ${grao}`.execute(db)).rows[0]!.q);
const autorTecnico = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
const cancelar = (pedidoId: number) =>
  cancelarPedidoOnlinePago(app, gerente, { pedidoId, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
/**
 * Só no banco de teste, pelo superusuário, com os gatilhos desligados nesta transação: o lote passa a ter vencido AGORA
 * (depois dos usos já gravados, como na vida real; um lote vencido antes de uma troca não pagaria a troca: revisão 2 do
 * PR 385, item A).
 */
async function envelhecerLote(loteId: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE clube_ponto_movimento SET expira_em = clock_timestamp() WHERE id = ${loteId}`.execute(trx);
  });
}
/** Dá a uma conta (membro) o saldo de um pedido de 2 pratos e 1 suco: 114 pontos (R$ 57,00 com 5% de desconto x 2). */
async function comPontos(nascimento?: string) {
  const m = await membro(nascimento);
  await pagarEConfirmar(m);
  expect(await saldo(m.contaId)).toBe(114);
  return m;
}
const presentes = async (contaId: number) => (await extrato(contaId)).filter((x) => x.tipo === "presente").map((x) => [x.presente, x.pontos, x.presente_ref, x.dias]);
const premioDe = async (pontos: number, produtoId = cafe) => (await salvarPremio(db, socio, { nome: nome("Prêmio"), pontos, produtoId })).id;

describe("as regras dos prêmios para o cliente", () => {
  it("cada texto preso à versão; H17 dito com o mesmo texto das regras dos pontos; os presentes só quando ligados", () => {
    const resumo = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
    const todos = [
      TEXTO_DOS_PREMIOS_COMO_TROCA,
      TEXTO_DOS_PREMIOS_SO_NA_LOJA,
      TEXTO_DOS_PREMIOS_PRECO_DO_DIA,
      TEXTO_DOS_PREMIOS_QUANDO_SAEM,
      TEXTO_DOS_PREMIOS_SALDO,
      TEXTO_DOS_PREMIOS_NAO_ACUMULA,
      TEXTO_DOS_PRESENTES_DE_DESCONTO,
      TEXTO_DO_PRESENTE_BOAS_VINDAS,
      TEXTO_DO_PRESENTE_ANIVERSARIO,
      TEXTO_DO_PRESENTE_SENTIMOS_FALTA,
      TEXTOS_DOS_PREMIOS_PROVISORIOS,
    ].join("\n");
    expect({ v: VERSAO_DAS_REGRAS_DOS_PREMIOS, r: resumo(todos) }).toEqual({ v: "2026-12-29", r: resumo(todos) });
    expect(resumo(todos)).toBe(RESUMO_DOS_TEXTOS_DOS_PREMIOS);
    const sem = regrasDosPremios([]);
    expect(sem).toContain(TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM);
    // Responsável, 24/12/2026: "ganha pontos no delivery, troca só na loja" (também os pontos dos presentes).
    expect(sem[1]).toBe(TEXTO_DOS_PREMIOS_SO_NA_LOJA);
    expect(TEXTO_DOS_PREMIOS_SO_NA_LOJA).toMatch(/só para consumir ou retirar na loja.*nunca vão na entrega.*pontos dos presentes/);
    expect(TEXTO_DOS_PREMIOS_COMO_TROCA).toContain("num pedido para retirar na loja");
    expect(PREMIOS_SO_NA_LOJA).toMatch(/^Prêmios do Clube só para consumir ou retirar na loja/);
    // Os presentes automáticos só quando ligados (o texto dos presentes de desconto, da parte 6a, fica sempre).
    expect(sem.filter((t) => t !== TEXTO_DOS_PRESENTES_DE_DESCONTO).join(" ")).not.toMatch(/Presente/);
    const com = regrasDosPremios([
      { tipo: "boas_vindas", pontos: 50, validadeDias: 30, diasSemPedir: null },
      { tipo: "sentimos_falta", pontos: 1, validadeDias: 1, diasSemPedir: 45 },
    ]);
    expect(com).toContain(
      "Presente de boas-vindas: 50 pontos no seu primeiro pedido pelo app depois de entrar no Clube, quando ele for pago (online ou na entrega), válidos por 30 dias. Se esse pedido for cancelado ou devolvido, os pontos do presente que ainda não venceram saem junto, e o presente volta a valer no próximo pedido pago.",
    );
    expect(com).toContain("Sentimos sua falta: 1 ponto quando você fica 45 dias sem pedir pelo app, válidos por 1 dia.");
    // H55 e H73: a cortesia de aniversário vale na semana dele e só quando a pessoa pede (a validade em dias não entra).
    const aniversario = regrasDosPremios([{ tipo: "aniversario", pontos: 120, validadeDias: 10, diasSemPedir: null }]);
    expect(aniversario.at(-1)).toBe(
      "Cortesia de aniversário: 120 pontos na semana do seu aniversário (do dia do aniversário até o sexto dia depois), uma vez por ano, só quando você pedir. Pelo app, peça no carrinho de um pedido para retirar na loja, no botão “Quero minha cortesia de aniversário”, que aparece só na sua semana; na loja (mesa ou balcão), peça ao atendente com o seu código do Clube. Os pontos valem até o fim do sexto dia depois do aniversário (quem nasceu em 29 de fevereiro: nos anos sem esse dia, a semana começa em 28 de fevereiro).",
    );
    // H45 e H57 (responsável, 23/12/2026): "não existe prêmio em dinheiro". Nenhuma regra dos prêmios e presentes fala em
    // reais ou em valor do ponto (o valor de referência é só da gestão).
    const todasAsRegras = regrasDosPremios([
      { tipo: "boas_vindas", pontos: 50, validadeDias: 30, diasSemPedir: null },
      { tipo: "aniversario", pontos: 120, validadeDias: 10, diasSemPedir: null },
      { tipo: "sentimos_falta", pontos: 1, validadeDias: 1, diasSemPedir: 45 },
    ]).join(" ");
    expect(todasAsRegras).not.toMatch(/R\$|reais|real\b|centavo|valor de referência|vale R/i);
    // A ordem dos lotes mudou na parte 4 (os que vencem primeiro): o texto da validade e a versão das regras dos pontos.
    expect(VERSAO_DAS_REGRAS_DOS_PONTOS).toBe("2026-12-25b");
    expect(TEXTO_DOS_PONTOS_VALIDADE).toContain("os que vencem primeiro vão primeiro");
  });
});

describe("prêmios em versões (só os sócios e o programador)", () => {
  it("cada gravação é uma versão nova com o autor; gravar igual não cria versão; a versão nunca muda", async () => {
    const p = await salvarPremio(db, socio, { nome: nome("Sobremesa"), pontos: 80, produtoId: cafe });
    expect(p.versao).toBe(1);
    const q = await salvarPremio(db, dono, { id: p.id, pontos: 90 });
    expect(q).toMatchObject({ pontos: 90, versao: 2 });
    expect((await salvarPremio(db, dono, { id: p.id, pontos: 90 })).versao).toBe(2);
    const r = await salvarPremio(db, programador, { id: p.id, ativo: false });
    expect(r.versao).toBe(3);
    const v = (
      await sql<{ numero: number; pontos: number; ativo: boolean; por: number }>`SELECT numero, pontos, ativo, por FROM clube_premio_versao WHERE premio_id = ${p.id} ORDER BY numero`.execute(db)
    ).rows;
    expect(v).toEqual([
      { numero: 1, pontos: 80, ativo: true, por: socio.usuarioId },
      { numero: 2, pontos: 90, ativo: true, por: dono.usuarioId },
      { numero: 3, pontos: 90, ativo: false, por: programador.usuarioId },
    ]);
    // Só de inserção, mesmo para o superusuário; a gestão e o worker não gravam versão à mão; prêmio sem autor não grava.
    expect((await erroDoBanco(sql`UPDATE clube_premio_versao SET pontos = 1 WHERE premio_id = ${p.id}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    expect((await erroDoBanco(sql`DELETE FROM clube_premio WHERE id = ${p.id}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    for (const b of [app, worker])
      expect((await erroDoBanco(sql`INSERT INTO clube_premio_versao (premio_id, numero, nome, pontos, ativo) VALUES (${p.id}, 9, 'X', 1, true)`.execute(b))).message).toMatch(negado);
    expect((await erroDoBanco(sql`UPDATE clube_premio SET pontos = 5, atualizado_por = NULL WHERE id = ${p.id}`.execute(db))).message).toMatch(/sem quem gravou/);
  });

  it("só quem tem clube.gerenciar muda prêmio, presente e valor de referência; o produto do prêmio sai como é", async () => {
    for (const quem of [gerente, administrador]) {
      expect((await erroDe(salvarPremio(db, quem, { nome: nome("X"), pontos: 1 }))).codigo).toBe("sem_permissao");
      expect((await erroDe(salvarPresente(db, quem, { tipo: "aniversario" }))).codigo).toBe("sem_permissao");
      expect((await erroDe(salvarReferenciaDoPonto(db, quem, { referencia: 500 }))).codigo).toBe("sem_permissao");
    }
    expect((await erroDe(salvarPremio(db, socio, { nome: nome("Açaí"), pontos: 50, produtoId: comTamanho }))).message).toBe(PRODUTO_NAO_SERVE_DE_PREMIO);
    // O presente só liga em pontos (H45); desligado, o cadastro antigo fica como está.
    expect((await erroDe(salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "desconto_percentual", valor: 1000 }))).message).toBe(PRESENTE_SO_EM_PONTOS);
    expect((await erroDoBanco(sql`UPDATE clube_presente SET ligado = true, beneficio = 'desconto_percentual', valor = 1000 WHERE tipo = 'aniversario'`.execute(db))).message).toMatch(/clube_presente_so_pontos/);
  });

  it("H45 (responsável, 23/12/2026): presente em dinheiro nunca. Nenhum presente PASSA a ser desconto em R$; o guardado assim não liga", async () => {
    // Pela gestão, nem desligado: "desconto em R$" é recusado.
    expect((await erroDe(salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false, beneficio: "desconto_valor", valor: 500 }))).message).toBe(PRESENTE_SEM_DINHEIRO);
    expect((await erroDe(salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "desconto_valor", valor: 500 }))).message).toBe(PRESENTE_SEM_DINHEIRO);
    // Pelo banco, nem pelo superusuário (e nem pela gestão direto na tabela).
    expect((await erroDoBanco(sql`UPDATE clube_presente SET beneficio = 'desconto_valor', valor = 500 WHERE tipo = 'boas_vindas'`.execute(db))).message).toMatch(/em dinheiro/);
    expect((await erroDoBanco(sql`UPDATE clube_presente SET beneficio = 'desconto_valor', valor = 500 WHERE tipo = 'boas_vindas'`.execute(app))).message).toMatch(/em dinheiro/);
    // O cadastro herdado da 0018 que já estava em R$ (montado só aqui, com os gatilhos desligados): fica guardado, desligado;
    // ligar é recusado (pela gestão e pelo banco); dá para trocar para pontos e ligar.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_presente SET ligado = false, beneficio = 'desconto_valor', valor = 500, produto_id = NULL WHERE tipo = 'boas_vindas'`.execute(trx);
    });
    try {
      expect((await erroDe(salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true }))).message).toBe(PRESENTE_SO_EM_PONTOS);
      expect((await erroDoBanco(sql`UPDATE clube_presente SET ligado = true WHERE tipo = 'boas_vindas'`.execute(db))).message).toMatch(/clube_presente_so_pontos/);
      // Mexer só na mensagem do herdado (desligado) continua possível.
      await salvarPresente(db, socio, { tipo: "boas_vindas", mensagem: "Bem-vindo" });
      expect((await sql<{ beneficio: string; ligado: boolean }>`SELECT beneficio, ligado FROM clube_presente WHERE tipo = 'boas_vindas'`.execute(db)).rows[0]).toEqual({ beneficio: "desconto_valor", ligado: false });
    } finally {
      await salvarPresente(db, socio, { tipo: "boas_vindas", ...PRESENTE_DESLIGADO, mensagem: "" });
    }
    expect((await sql<{ beneficio: string }>`SELECT beneficio FROM clube_presente WHERE tipo = 'boas_vindas'`.execute(db)).rows[0]!.beneficio).toBe("pontos");
  });

  it("valor de referência: vazio no começo, só sugestão; os pontos em aberto só como número; esvaziar volta a vazio", async () => {
    const m = await comPontos();
    const antes = await verClube(db, socio);
    expect(antes.pontos.pontosEmAberto).toBeGreaterThanOrEqual(114);
    const depois = await salvarReferenciaDoPonto(db, programador, { referencia: 500 });
    expect(depois).toMatchObject({ referencia: 500, referenciaPor: expect.any(String) });
    expect(depois.valorEmAbertoCentavos).toBe(Math.floor((depois.pontosEmAberto * 500) / 100));
    // O café de R$ 6,00 com o ponto a R$ 0,05: a sugestão é 120 pontos (quem decide é o sócio).
    expect(depois.precos.find((p) => p.produtoId === cafe)).toEqual({ produtoId: cafe, precoCentavos: 600, sugestao: 120 });
    expect(depois.precos.find((p) => p.produtoId === comTamanho)).toBeUndefined();
    expect((await erroDe(salvarReferenciaDoPonto(db, socio, { referencia: 1.5 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarReferenciaDoPonto(db, socio, { referencia: 500, outro: 1 }))).codigo).toBe("dados_invalidos");
    expect((await salvarReferenciaDoPonto(db, socio, { referencia: null })).referencia).toBeNull();
    const linhas = (await sql<{ v: string | null }>`SELECT valor_centavos::text AS v FROM clube_ponto_referencia ORDER BY id DESC LIMIT 2`.execute(db)).rows;
    expect(linhas).toEqual([{ v: null }, { v: "5.00" }]);
    // A gestão nunca grava nada nos pontos de ninguém por aqui.
    expect(await saldo(m.contaId)).toBe(114);
  });
});

describe("a troca na revisão e no Pagar", () => {
  it("o prêmio entra como item no preço do cardápio, fora do subtotal e do desconto; os pontos saem no Pagar, uma vez", async () => {
    const m = await comPontos();
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO(), { premios: [{ premioId: premioCafe }] });
    expect(rev.premios).toEqual([{ premioId: premioCafe, nome: expect.stringContaining("Café do Clube"), pontos: 100, valorCentavos: 600, problema: null }]);
    // "Vale o maior" só sobre os itens pagos: 5% de 6000 (o café do prêmio não entra no desconto nem no subtotal).
    expect(rev).toMatchObject({ subtotalCentavos: 6000, descontoCentavos: 300, totalCentavos: 5700, resgatePontos: 100, resgateCentavos: 600, saldoDePontos: 114, pontosDoClube: 114, podePagar: true });
    const p = await pagar(m, DOIS_PRATOS_E_SUCO(), [premioCafe]);
    expect(p).toMatchObject({ resgate_pontos: 100, resgate_centavos: 600, subtotal_centavos: 6000, desconto_centavos: 300, total_centavos: 5700, clube_pontos: 114 });
    expect(await saldo(m.contaId)).toBe(14);
    // O mesmo carrinho (a mesma chave) de novo: o mesmo pedido, nenhuma troca a mais.
    await pagarPedidoOnline(loja, p.corpo, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate").map((x) => [x.pontos, x.loja_pedido_id])).toEqual([[-100, p.id]]);
    const item = (
      await sql<{ produto_id: number; quantidade: number; total: number; pontos: number }>`
        SELECT i.produto_id, i.quantidade, i.total_centavos AS total, ri.pontos FROM clube_resgate_item ri JOIN pedido_item i ON i.id = ri.pedido_item_id WHERE ri.pedido_id = ${p.pedido_id}`.execute(db)
    ).rows;
    expect(item).toEqual([{ produto_id: cafe, quantidade: 1, total: 600, pontos: 100 }]);
    // O link do pedido mostra o prêmio marcado e a linha da troca.
    expect(p.r.pedido).toMatchObject({ resgatePontos: 100, resgateCentavos: 600, totalCentavos: 5700 });
    expect(p.r.pedido.itens.filter((i) => i.premio).map((i) => i.totalCentavos)).toEqual([600]);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
  });

  it("RC-01: o prêmio baixa a ficha UMA vez, na liberação, junto do pedido; aviso repetido não baixa nem gera ticket de novo", async () => {
    const m = await comPontos();
    const antes = await graoNoEstoque();
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    // Reservado, não baixado.
    expect(await graoNoEstoque()).toBe(antes);
    const aviso = await confirmar(p.txid);
    expect(await graoNoEstoque()).toBe(antes - 10);
    const efeitos = async () =>
      (
        await sql<{ consumos: number; tickets: number; baixas: number }>`SELECT
          (SELECT count(*)::int FROM pedido_item_consumo c JOIN clube_resgate_item ri ON ri.pedido_item_id = c.pedido_item_id WHERE ri.pedido_id = ${p.pedido_id}) AS consumos,
          (SELECT count(*)::int FROM producao_ticket_item ti JOIN clube_resgate_item ri ON ri.pedido_item_id = ti.pedido_item_id WHERE ri.pedido_id = ${p.pedido_id}) AS tickets,
          (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas`.execute(db)
      ).rows[0]!;
    expect(await efeitos()).toEqual({ consumos: 1, tickets: 1, baixas: 1 });
    await tratarAvisoPix(app, pix, aviso);
    await tratarAvisoPix(app, pix, aviso);
    expect(await efeitos()).toEqual({ consumos: 1, tickets: 1, baixas: 1 });
    expect(await graoNoEstoque()).toBe(antes - 10);
    // A conta do pedido: o prêmio é item e a troca é desconto (com o do Clube); o total é o que foi pago.
    const conta = await calcularConta(db, p.pedido_id);
    expect(conta).toMatchObject({ itensCentavos: 1600, totalCentavos: 950, pagoCentavos: 950 });
    expect(conta.desconto).toMatchObject({ centavos: 650, motivo: "Clube E-MOTION (loja online) e Prêmio do Clube E-MOTION (pontos)" });
    // Os pontos ganhos contam só o que foi pago (R$ 9,50 -> 9 reais x 2), nunca o prêmio.
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([
      ["ganho", 114],
      ["resgate", -100],
      ["ganho", 18],
    ]);
    // "Pedir de novo" não devolve o prêmio como item pago.
    const de = await pedirDeNovoDaConta(loja, m.contaId, { ref: p.id });
    expect(de.itens.map((i) => i.nome)).toEqual([expect.stringContaining("Suco Prêmios")]);
  });

  it("preço do dia: o sócio muda os pontos do prêmio depois da revisão; o Pagar recusa sem gravar; o pedido guarda a versão", async () => {
    const m = await comPontos();
    const premio = await premioDe(60);
    const rev = await revisar(m, UM_SUCO(), { premios: [{ premioId: premio }] });
    expect(rev.resgatePontos).toBe(60);
    await salvarPremio(db, socio, { id: premio, pontos: 70 });
    const chave = chaveNova();
    const corpo = { chave, receber: "retirada", itens: UM_SUCO(), forma: "pix", totalVistoCentavos: rev.totalCentavos, premios: [{ premioId: premio }], pontosVistos: 60 };
    expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null))).message).toBe("A troca agora pede 70 pontos. Confira o pedido e toque em Pagar de novo.");
    expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows).toEqual([]);
    // Sem os pontos vistos, também recusa (formato).
    const { pontosVistos: _sem, ...semPontos } = corpo;
    void _sem;
    expect((await erroDe(pagarPedidoOnline(loja, semPontos, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null))).codigo).toBe("dados_invalidos");
    const p = await pagar(m, UM_SUCO(), [premio]);
    expect(p.resgate_pontos).toBe(70);
    const versao = (await sql<{ numero: number }>`SELECT v.numero FROM clube_resgate_item ri JOIN clube_premio_versao v ON v.id = ri.premio_versao_id WHERE ri.pedido_id = ${p.pedido_id}`.execute(db)).rows[0]!;
    expect(versao.numero).toBe(2);
    // Mudar o preço depois não mexe no pedido nem no extrato (o passado nunca é recalculado).
    await salvarPremio(db, socio, { id: premio, pontos: 10 });
    expect((await doPedido(p.chave)).resgate_pontos).toBe(70);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
  });

  it("o que impede: convidado, quem não é membro, quem saiu, Clube desligado, saldo que não cobre, saldo negativo, prêmio fora", async () => {
    const comum = await novaConta();
    expect((await revisar(comum, UM_SUCO(), { premios: [{ premioId: premioCafe }] })).impedimentos).toContain(PREMIO_SO_PARA_MEMBRO);
    expect(
      (await revisarPedidoOnline(loja, { chave: chaveNova(), receber: "retirada", itens: UM_SUCO(), cliente: { nome: "Convidado", telefone: telefone() }, premios: [{ premioId: premioCafe }] }, { contaId: null, pagamentoNoAmbiente: true }))
        .impedimentos,
    ).toContain(PREMIO_SO_PARA_MEMBRO);
    const pobre = await membro();
    const r = await revisar(pobre, UM_SUCO(), { premios: [{ premioId: premioCafe }] });
    expect(r.podePagar).toBe(false);
    expect(r.impedimentos).toContain("Seus pontos não dão para esta troca: você tem 0 pontos e a troca pede 100 pontos.");
    const m = await comPontos();
    // Três prêmios no máximo; cada um, 1 unidade.
    expect((await erroDe(revisar(m, UM_SUCO(), { premios: [1, 2, 3, 4].map(() => ({ premioId: premioCafe })) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(revisar(m, UM_SUCO(), { premios: [{ premioId: premioCafe, quantidade: 2 }] }))).codigo).toBe("dados_invalidos");
    const inativo = await premioDe(5);
    await salvarPremio(db, socio, { id: inativo, ativo: false });
    expect((await revisar(m, UM_SUCO(), { premios: [{ premioId: inativo }] })).premios[0]!.problema).toBe("Este prêmio não existe mais.");
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
    try {
      expect((await revisar(m, UM_SUCO(), { premios: [{ premioId: premioCafe }] })).impedimentos).toContain("A troca de pontos não está disponível agora.");
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    await sairDoClube(loja, m.segredo, { confirmar: true });
    expect((await revisar(m, UM_SUCO(), { premios: [{ premioId: premioCafe }] })).impedimentos).toContain(PREMIO_SO_PARA_MEMBRO);
    expect((await clubeDaConta(loja, m)).premios).toBeNull();
    // Saldo negativo (H17 "A"): sem troca até voltar.
    const neg = await membro();
    const a = await pagarEConfirmar(neg);
    await pagarEConfirmar(neg, UM_SUCO(), [premioCafe]);
    await cancelar(a.pedido_id);
    expect(await saldo(neg.contaId)).toBe(-100 + 18);
    expect((await revisar(neg, UM_SUCO(), { premios: [{ premioId: premioCafe }] })).impedimentos).toContain(PREMIO_SALDO_NEGATIVO);
  });

  it("pontos vencidos (ainda não gravados) não contam para trocar; o Pagar grava o vencimento antes de tirar", async () => {
    const m = await comPontos();
    await envelhecerLote((await extrato(m.contaId))[0]!.id);
    expect((await revisar(m, UM_SUCO(), { premios: [{ premioId: premioCafe }] })).impedimentos).toContain(
      "Seus pontos não dão para esta troca: você tem 0 pontos e a troca pede 100 pontos.",
    );
    expect(await saldo(m.contaId)).toBe(114);
  });

  it("a conta da loja: os prêmios para trocar (sem produto e inativo não aparecem), as regras e o extrato com a troca", async () => {
    const m = await comPontos();
    const semProduto = (await salvarPremio(db, socio, { nome: nome("Brinde"), pontos: 3 })).id;
    const c = await clubeDaConta(loja, m);
    expect(c.premios?.podeTrocar).toBe(true);
    expect(c.premios?.premios.find((p) => p.id === premioCafe)).toEqual({ id: premioCafe, nome: expect.any(String), descricao: "Um café coado", pontos: 100, disponivel: true, motivo: null });
    expect(c.premios?.premios.some((p) => p.id === semProduto)).toBe(false);
    expect(c.premios?.regras).toContain(TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM);
    await pagar(m, UM_SUCO(), [premioCafe]);
    expect((await clubeDaConta(loja, m)).pontos?.extrato[0]).toMatchObject({ tipo: "resgate", pontos: -100, pedidoId: expect.any(Number) });
    // Nada interno na resposta: nem a versão, nem o produto, nem o valor de referência.
    expect(JSON.stringify(c.premios)).not.toMatch(/versao|produtoId|referencia|por"/);
  });
});

describe("a nota fiscal: o prêmio e o desconto do Clube no item (contador, 25/12/2026; decisão 0048, H10)", () => {
  it("o café do prêmio com desconto do valor dele inteiro; os 5% do Clube nos itens pagos, repartidos; o worker (erp_worker) monta a nota", async () => {
    await comNotaFiscal(db, gerente.usuarioId, async () => {
      const m = await comPontos();
      const p = await pagarEConfirmar(m, DOIS_PRATOS_E_SUCO(), [premioCafe]);
      expect(p).toMatchObject({ resgate_centavos: 600, desconto_centavos: 300, total_centavos: 5700 });
      // O banco gravou no Pagar os itens do desconto do Clube: os pagos, nunca o do prêmio (migração 0117).
      const doClube = (await sql<{ produto: number }>`SELECT i.produto_id AS produto FROM loja_pedido_clube_item k JOIN pedido_item i ON i.id = k.pedido_item_id WHERE k.loja_pedido_id = ${p.id} ORDER BY i.id`.execute(db)).rows;
      expect(doClube.map((x) => x.produto)).not.toContain(cafe);
      expect(doClube).toHaveLength(2);
      const r = await notaEnviadaDoPedido(db, worker, p.pedido_id, gerente.usuarioId);
      expect(r.situacao).toBe("autorizada");
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([5000, 1000, 600]);
      expect(r.nota.itens.map((i) => i.descontoCentavos)).toEqual([250, 50, 600]);
      expect(r.nota).toMatchObject({ itensCentavos: 6600, descontoCentavos: 900, descontoForaDosItensCentavos: 0, totalCentavos: 5700 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });
});

describe("troca só na loja (responsável, 24/12/2026: \"ganha pontos no delivery, troca só na loja\")", () => {
  it("na entrega a revisão e o Pagar recusam a troca (nada gravado nem tirado); na retirada vale; a entrega continua dando pontos", async () => {
    const m = await comPontos();
    const entrega = await entregaDeTeste();
    const comPremio = { premios: [{ premioId: premioCafe }] };
    // A revisão: entrega com prêmio não paga, com a mensagem; a troca não entra na conta.
    const r1 = await revisar(m, UM_SUCO(), { ...entrega, ...comPremio });
    expect(r1.impedimentos).toEqual([PREMIOS_SO_NA_LOJA]);
    expect(r1.podePagar).toBe(false);
    expect([r1.resgatePontos, r1.resgateCentavos, r1.premios]).toEqual([0, 0, []]);
    // A retirada com o mesmo prêmio: vale.
    const r2 = await revisar(m, UM_SUCO(), comPremio);
    expect([r2.podePagar, r2.resgatePontos]).toEqual([true, 100]);
    // O "Pagar" de entrega com prêmio (o corpo forjado, como se a tela mandasse): recusado no servidor, nada gravado.
    const chave = chaveNova();
    const e = await erroDe(
      pagarPedidoOnline(loja, { chave, ...entrega, itens: UM_SUCO(), forma: "pix", totalVistoCentavos: r2.totalCentavos + 500, ...comPremio, pontosVistos: 100 }, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null),
    );
    expect(e.message).toBe(PREMIOS_SO_NA_LOJA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect(await saldo(m.contaId)).toBe(114);
    // A entrega sem prêmio dá pontos (ganha no delivery), quando o pagamento é confirmado.
    const r3 = await revisar(m, UM_SUCO(), entrega);
    expect(r3.podePagar).toBe(true);
    expect(r3.pontosDoClube).toBeGreaterThan(0);
    const chave2 = chaveNova();
    await pagarPedidoOnline(loja, { chave: chave2, ...entrega, itens: UM_SUCO(), forma: "pix", totalVistoCentavos: r3.totalCentavos }, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null);
    const g = await doPedido(chave2);
    await confirmar(g.txid);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "ganho" && x.loja_pedido_id === g.id).map((x) => x.pontos)).toEqual([r3.pontosDoClube]);
    // A retirada com prêmio, de verdade: os pontos saem no Pagar.
    const antes = await saldo(m.contaId);
    await pagar(m, UM_SUCO(), [premioCafe]);
    expect(await saldo(m.contaId)).toBe(antes - 100);
  });
});

describe("a troca desfeita e os pontos que não voltam (H17)", () => {
  it("o pedido com prêmio que não foi feito (venceu, valor diferente) devolve os pontos uma vez; a reserva é solta", async () => {
    const m = await comPontos();
    const a = await pagar(m, UM_SUCO(), [premioCafe]);
    expect(await saldo(m.contaId)).toBe(14);
    await encerrarSemPagamento(db, a.pagamento_id, "expirado");
    await encerrarSemPagamento(db, a.pagamento_id, "expirado");
    expect(await saldo(m.contaId)).toBe(114);
    // Pago depois de vencer: vai para a devolução do dinheiro, e os pontos não voltam duas vezes.
    await tratarAvisoPix(app, pix, (await pix.pagar(a.txid)).aviso).catch(() => undefined);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate_desfeito").map((x) => [x.pontos, x.loja_pedido_id])).toEqual([[100, a.id]]);
    // Pago com outro valor (aguardando -> a devolver, nada para a cozinha): os pontos voltam.
    const b = await pagar(m, UM_SUCO(), [premioCafe]);
    expect(await saldo(m.contaId)).toBe(14);
    const aviso = (await pix.pagar(b.txid, { valorCentavos: 1 })).aviso;
    expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["valor_diferente"]);
    expect(await saldo(m.contaId)).toBe(114);
    // Forjado: a troca desfeita de um pedido sem troca, ou de um pedido feito, o banco recusa.
    const feito = await pagarEConfirmar(m, UM_SUCO(), [premioCafe]);
    const desfeito = (pedido: number) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) VALUES (${m.contaId}, 'resgate_desfeito', 100, ${pedido}, ${0})`;
    expect((await erroDoBanco(desfeito(feito.id).execute(db))).message).toMatch(/Troca desfeita de pontos do Clube sem o pedido que não foi feito/);
  });

  it("H17: o pedido feito com prêmio e depois devolvido NÃO devolve os pontos usados; os ganhos saem", async () => {
    const m = await comPontos();
    const p = await pagarEConfirmar(m, DOIS_PRATOS_E_SUCO(), [premioCafe]);
    expect(await saldo(m.contaId)).toBe(14 + 114);
    await cancelar(p.pedido_id);
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([
      ["ganho", 114],
      ["resgate", -100],
      ["ganho", 114],
      ["estorno", -114],
    ]);
    expect(await saldo(m.contaId)).toBe(14);
  });
});

describe("disputas e o banco recusando o forjado", () => {
  it("duas trocas ao mesmo tempo da mesma conta com saldo para uma: uma passa, a outra é recusada; o saldo nunca fica negativo", async () => {
    const m = await comPontos();
    const premio = await premioDe(80);
    const rs = await Promise.allSettled([pagar(m, UM_SUCO(), [premio], {}, loja), pagar(m, UM_SUCO(), [premio], {}, outraLoja)]);
    expect(rs.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const recusa = rs.find((r) => r.status === "rejected") as PromiseRejectedResult;
    // Quem chega depois da trava da conta já revisa sem saldo; se passou da revisão antes, o banco recusa a troca.
    const msg = String((recusa.reason as Error).message);
    expect(msg === TROCA_MUDOU_AGORA || msg.startsWith("Seus pontos não dão para esta troca")).toBe(true);
    expect(await saldo(m.contaId)).toBe(34);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate")).toHaveLength(1);
    await encerrarOsAbertos(db, `premios-${s}`);
  });

  it("loja × comanda (revisão do PR 408, BAIXO 10): a troca pela loja e a troca na comanda da mesma conta, com saldo para uma: só uma passa", async () => {
    const atendente = await atorDoCargo(db, "atendente");
    for (let volta = 0; volta < 3; volta++) {
      const m = await comPontos();
      const premio = await premioDe(80);
      const pedidoId = (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
      await identificarNaComanda(app, atendente, { pedidoId, codigo: (await codigoDoClubeParaComanda(loja, m.segredo, {})).codigo });
      const rs = await Promise.allSettled([
        pagar(m, UM_SUCO(), [premio], {}, loja),
        trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premio, pontosVistos: 80, chave: `troca-${s}-${++n}` }),
      ]);
      expect(rs.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(await saldo(m.contaId)).toBe(34);
      expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate")).toHaveLength(1);
      await desistirDoPedido(app, atendente, { pedidoId });
      await encerrarOsAbertos(db, `premios-${s}`);
    }
  });

  it("o banco recusa: item de prêmio com outros pontos, versão velha, outro produto, 2 unidades; pedido que não soma; troca sem saldo; nenhum papel grava direto", async () => {
    const m = await comPontos();
    const por = await autorTecnico();
    // Um pedido em andamento só para montar os itens (pelo superusuário, como faria a loja, sem o "Pagar").
    // `confirmar`: chega ao COMMIT (a conferência do fim da transação, 0146, roda); sem ele, a transação volta no fim.
    const montar = async (fn: (trx: Banco, pedido: number, item: number) => Promise<unknown>, quantidade = 1, produto = cafe, unitario = 600, confirmar = false) =>
      erroDoBanco(
        db.transaction().execute(async (trx) => {
          const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES ((SELECT id FROM site_unidade), 'retirada', 'delivery', 'Forjado', ${por}) RETURNING id`.execute(trx)).rows[0]!.id;
          const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedido}, 1, ${por}) RETURNING id`.execute(trx)).rows[0]!.id;
          const item = (
            await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, origem, lancado_por, chave) VALUES (${rodada}, ${produto}, ${quantidade}, '{}', 'atendente', ${por}, ${`forjado-${randomUUID()}`}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          await precificar(trx, item, unitario, quantidade);
          await fn(trx, pedido, item);
          if (!confirmar) throw new Error("chegou ao fim sem recusa");
        }),
      );
    /** O preço do cardápio gravado no item, como o "Pagar" grava (o banco confere com loja_item_no_preco_do_cardapio). */
    const precificar = (trx: Banco, item: number, unitario: number, quantidade = 1) =>
      sql`UPDATE pedido_item SET unitario_centavos = ${unitario}, total_centavos = ${unitario * quantidade},
        preco = jsonb_build_object('canal', 'delivery', 'unitarioCentavos', ${unitario}::int, 'baseCentavos', ${unitario}::int, 'tamanho', null, 'adicionais', '[]'::jsonb, 'combo', '[]'::jsonb)
        WHERE id = ${item}`.execute(trx);
    const versao = async (premio: number) => (await sql<{ id: number }>`SELECT max(id) AS id FROM clube_premio_versao WHERE premio_id = ${premio}`.execute(db)).rows[0]!.id;
    const v = await versao(premioCafe);
    const item = (trx: Banco, pedido: number, it: number, o: { pontos?: number; versao?: number; valor?: number } = {}) =>
      sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
        VALUES (${it}, ${pedido}, ${premioCafe}, ${o.versao ?? v}, ${o.pontos ?? 100}, ${o.valor ?? 600})`.execute(trx);
    const recusaItem = /Item de prêmio do Clube que não confere/;
    expect((await montar((trx, p, i) => item(trx, p, i, { pontos: 1 }))).message).toMatch(recusaItem);
    expect((await montar((trx, p, i) => item(trx, p, i, { valor: 1 }))).message).toMatch(recusaItem);
    // Cada caso com o resto certo (o preço do cardápio e o valor do item), para só a regra dele recusar.
    expect((await montar((trx, p, i) => item(trx, p, i, { valor: 1200 }), 2)).message).toMatch(recusaItem);
    expect((await montar((trx, p, i) => item(trx, p, i, { valor: 1000 }), 1, suco, 1000)).message).toMatch(recusaItem);
    // No máximo 3 itens de prêmio por pedido (o quarto é recusado).
    expect(
      (
        await montar(async (trx, p, i) => {
          await item(trx, p, i);
          const rodada = (await sql<{ r: number }>`SELECT rodada_id AS r FROM pedido_item WHERE id = ${i}`.execute(trx)).rows[0]!.r;
          for (let k = 0; k < 3; k++) {
            const outro = (
              await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, origem, lancado_por, chave) VALUES (${rodada}, ${cafe}, 1, '{}', 'atendente', ${por}, ${`forjado-${randomUUID()}`}) RETURNING id`.execute(trx)
            ).rows[0]!.id;
            await precificar(trx, outro, 600);
            await item(trx, p, outro);
          }
        })
      ).message,
    ).toMatch(recusaItem);
    const velho = await premioDe(40);
    const v1 = await versao(velho);
    await salvarPremio(db, socio, { id: velho, pontos: 41 });
    expect(
      (
        await montar((trx, p, i) =>
          sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) VALUES (${i}, ${p}, ${velho}, ${v1}, 40, 600)`.execute(trx),
        )
      ).message,
    ).toMatch(recusaItem);
    // O certo passa; o pedido online que não soma a troca é recusado; com a soma certa e sem saldo, a troca é recusada.
    const pedidoOnline = (trx: Banco, pedido: number, pontos: number, centavos: number, conta = m.contaId, bairro: number | null = null) =>
      sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos,
          clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos)
        VALUES (${pedido}, ${`forjado-${randomUUID().slice(0, 8)}`}, ${conta}, ${bairro === null ? "retirada" : "entrega"}, ${bairro}, 1000, 0, 0, 1000, 0,
          (SELECT 10 * v.pontos_por_real FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), clube_versao_vigente(), ${pontos}, ${centavos})`.execute(trx);
    // Responsável, 24/12/2026: o pedido de ENTREGA com a troca certa (os itens, a soma e o saldo) é recusado pelo banco.
    const bairro = await bairroDeTeste();
    expect((await montar(async (trx, p, i) => { await item(trx, p, i); await pedidoOnline(trx, p, 100, 600, m.contaId, bairro); })).message).toMatch(
      /Prêmio do Clube em pedido de entrega: os prêmios do Clube são só para consumir ou retirar na loja/,
    );
    expect((await montar(async (trx, p, i) => { await item(trx, p, i); await pedidoOnline(trx, p, 99, 600); })).message).toMatch(/Troca por prêmio do Clube que não confere com os itens/);
    expect((await montar(async (trx, p) => pedidoOnline(trx, p, 100, 600))).message).toMatch(/Troca por prêmio do Clube que não confere com os itens/);
    const pobre = await membro();
    expect((await montar(async (trx, p, i) => { await item(trx, p, i); await pedidoOnline(trx, p, 100, 600, pobre.contaId); })).message).toMatch(/Troca de pontos do Clube que não confere com o saldo/);
    // O desconto do Clube nunca conta o item de prêmio (o "vale o maior" só sobre os itens pagos): só o prêmio no pedido e
    // 5% do valor dele como desconto, o banco recusa.
    expect(
      (
        await montar(async (trx, p, i) => {
          await item(trx, p, i);
          await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, clube_versao_id,
              total_centavos, fatura_centavos, clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos)
            VALUES (${p}, ${`forjado-${randomUUID().slice(0, 8)}`}, ${m.contaId}, 'retirada', 1000, 0, 30, 'clube', clube_versao_vigente(), 970, 0,
              (SELECT 9 * v.pontos_por_real FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), clube_versao_vigente(), 100, 600)`.execute(trx);
        })
      ).message,
    ).toMatch(/Desconto do Clube acima do percentual/);
    // 0146 (revisão de segurança de 26/12/2026): a linha certa do prêmio sem o pedido online (os pontos não saem) é recusada
    // no fim da transação, pelo dono do banco e pela loja; com a conferência pedida na hora, logo no INSERT.
    const semPontos = /sem a saída dos pontos na mesma transação/;
    expect((await montar((trx, p, i) => item(trx, p, i), 1, cafe, 600, true)).message).toMatch(semPontos);
    expect((await montar(async (trx, p, i) => { await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx); await item(trx, p, i); }, 1, cafe, 600)).message).toMatch(semPontos);
    expect(
      (
        await montar(async (trx, p, i) => {
          await sql`SET LOCAL ROLE erp_loja`.execute(trx);
          await item(trx, p, i);
        }, 1, cafe, 600, true)
      ).message,
    ).toMatch(semPontos);
    // L1 da revisão do PR 576: o total do pedido online (resgate_pontos) precisa bater com a soma das linhas. A conferência do
    // pedido online (loja_pedido_confere_resgate) já recusa na hora; para isolar a da 0146, o pedido online de 50 pontos (a
    // linha tem 100) e a saída desses 50 entram com os gatilhos desligados SÓ nesses comandos. A conferência da 0146 já está
    // na fila (a linha entrou com os gatilhos ligados) e roda no COMMIT.
    expect(
      (
        await montar(async (trx, p, i) => {
          await item(trx, p, i);
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          const o = (
            await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos,
                fatura_centavos, clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos)
              VALUES (${p}, ${`forjado-${randomUUID().slice(0, 8)}`}, ${m.contaId}, 'retirada', 1000, 0, 0, 1000, 0, 0, NULL, 50, 600) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) VALUES (${m.contaId}, 'resgate', -50, ${o}, ${por})`.execute(trx);
          await sql`SET LOCAL session_replication_role = origin`.execute(trx);
        }, 1, cafe, 600, true)
      ).message,
    ).toMatch(semPontos);
    // Depois de gravado o pedido online, item de prêmio a mais não entra.
    expect((await montar(async (trx, p, i) => { await pedidoOnline(trx, p, 0, 0); await item(trx, p, i); })).message).toMatch(/Item de prêmio do Clube|não mudam depois/);
    // A loja, a gestão e o worker não gravam no extrato; a gestão e o worker não gravam item de prêmio.
    for (const b of [loja, app, worker])
      expect((await erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) VALUES (${m.contaId}, 'resgate', -1, 1, ${por})`.execute(b))).message).toMatch(negado);
    for (const b of [app, worker])
      expect((await erroDoBanco(sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) VALUES (1, 1, 1, 1, 1, 1)`.execute(b))).message).toMatch(negado);
    // A loja não lê o valor de referência nem quem gravou a versão do prêmio.
    expect((await erroDoBanco(sql`SELECT * FROM clube_ponto_referencia`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`SELECT por FROM clube_premio_versao`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`SELECT * FROM clube_ponto_referencia`.execute(worker))).message).toMatch(negado);
    // O worker só lê o catálogo e os presentes (revisão do PR 385, item 6); a função dos presentes é do banco.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_premio, clube_presente`.execute(worker)).rows[0]!.n).toBeGreaterThan(0);
    expect((await erroDoBanco(sql`UPDATE clube_premio SET pontos = pontos WHERE id = ${premioCafe}`.execute(worker))).message).toMatch(negado);
    expect((await erroDoBanco(sql`UPDATE clube_presente SET ligado = ligado WHERE tipo = 'aniversario'`.execute(worker))).message).toMatch(negado);
    expect((await erroDoBanco(sql`INSERT INTO clube_premio (nome, pontos) VALUES ('Intruso', 1)`.execute(worker))).message).toMatch(negado);
    expect(await saldo(m.contaId)).toBe(114);
  });
});

describe("a ordem dos lotes: os que vencem primeiro vão primeiro (decisão da parte 4)", () => {
  it("com a validade menor nos pontos novos, a troca usa primeiro o lote novo que vence antes", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosValidadeMeses: 1 });
    try {
      const b = await pagarEConfirmar(m);
      await pagar(m, UM_SUCO(), [premioCafe]);
      const lotes = (await sql<{ lote_id: number; restante: number }>`SELECT lote_id::int, restante FROM clube_pontos_lotes(${m.contaId})`.execute(db)).rows;
      const ganhos = (await extrato(m.contaId)).filter((x) => x.tipo === "ganho");
      const loteDe = (pedido: number) => ganhos.find((g) => g.loja_pedido_id === pedido)!.id;
      // O lote B (1 mês) vem primeiro e paga a troca de 100: dele sobram 14; o A (12 meses) fica inteiro.
      expect(lotes).toEqual([
        { lote_id: loteDe(b.id), restante: 14 },
        { lote_id: loteDe(a.id), restante: 114 },
      ]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
      await encerrarOsAbertos(db, `premios-${s}`);
    }
  });

  it("a troca desfeita depois de o lote vencer: os pontos voltam ao lote e vencem logo em seguida (o worker também acha)", async () => {
    const m = await comPontos();
    const lote = (await extrato(m.contaId))[0]!.id;
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    await envelhecerLote(lote);
    expect((await vencerPontosDoClube(app)).pontos).toBeGreaterThanOrEqual(14);
    expect(await saldo(m.contaId)).toBe(0);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
    expect(await saldo(m.contaId)).toBe(100);
    const r = await vencerPontosDoClube(worker);
    expect(r.pontos).toBeGreaterThanOrEqual(100);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento").map((x) => [x.pontos, x.lote_id])).toEqual([
      [-14, lote],
      [-100, lote],
    ]);
    expect(await saldo(m.contaId)).toBe(0);
    await vencerPontosDoClube(app);
    // Só esta conta: os outros arquivos de teste rodam no mesmo banco ao mesmo tempo e podem ter um lote vencendo agora.
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento")).toHaveLength(2);
  });
});

describe("presentes automáticos (desligados até um sócio ligar; só em pontos)", () => {
  /** Hoje no relógio da loja (AAAA-MM-DD) e um nascimento de 1990 neste mês. */
  const hoje = async () => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  const nascidoEsteMes = async () => `1990-${(await hoje()).slice(5, 7)}-01`;
  const nascidoOutroMes = async () => `1990-${String((Number((await hoje()).slice(5, 7)) % 12) + 1).padStart(2, "0")}-01`;
  /** Só no banco de teste: a entrada no Clube (e os pedidos da conta) passam a ser de `dias` atrás. */
  async function envelhecerConta(contaId: number, dias: number) {
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_membro SET entrou_em = entrou_em - make_interval(days => ${dias}) WHERE conta_id = ${contaId}`.execute(trx);
      await sql`UPDATE loja_pedido SET criado_em = criado_em - make_interval(days => ${dias}) WHERE conta_id = ${contaId}`.execute(trx);
    });
  }

  it("desligados: nada no primeiro pedido nem pelo worker", async () => {
    const m = await membro(await nascidoEsteMes());
    await pagarEConfirmar(m);
    await envelhecerConta(m.contaId, 40);
    expect(await darPresentesDoClube(worker)).toBe(0);
    expect(await presentes(m.contaId)).toEqual([]);
  });

  it("boas-vindas: no primeiro pedido pago depois de entrar, uma vez por conta; aviso repetido e o segundo pedido não repetem", async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: 50, validadeDias: 30 });
    try {
      const m = await membro();
      const a = await pagarEConfirmar(m);
      await tratarAvisoPix(app, pix, a.aviso);
      await pagarEConfirmar(m);
      expect(await presentes(m.contaId)).toEqual([["boas_vindas", 50, `pedido:${a.id}`, 30]]);
      expect((await extrato(m.contaId)).find((x) => x.tipo === "presente")!.loja_pedido_id).toBe(a.id);
      // Sair e entrar de novo na mesma conta não dá outra vez (H44: um de pé por conta).
      await sairDoClube(loja, m.segredo, { confirmar: true });
      await entrarNoClube(loja, m.segredo, cadastro(), { ip: ip() });
      await pagarEConfirmar(m);
      expect((await presentes(m.contaId)).length).toBe(1);
      // Quem já tinha pedido antes de ligar o presente não ganha depois (sem retroativo).
      await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false });
      const antigo = await membro();
      await pagarEConfirmar(antigo);
      await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true });
      await pagarEConfirmar(antigo);
      expect(await presentes(antigo.contaId)).toEqual([]);
      // Forjado: boas-vindas fora do primeiro pedido, ou com outro número.
      const g = await pagarEConfirmar(antigo);
      const forjar = (pontos: number) =>
        sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
          VALUES (${antigo.contaId}, 'presente', ${pontos}, ${g.id}, now(), 'boas_vindas', ${`pedido:${g.id}`}, ${0})`.execute(db);
      expect((await erroDoBanco(forjar(50))).message).toMatch(/fora do primeiro pedido pago/);
      expect((await erroDoBanco(forjar(51))).message).toMatch(/não confere com o presente ligado/);
    } finally {
      await salvarPresente(db, socio, { tipo: "boas_vindas", ...PRESENTE_DESLIGADO });
    }
  });

  /** O dia de hoje mais `k` dias no relógio da loja (AAAA-MM-DD). */
  const diaDaLoja = async (k: number) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + ${k}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  /** Um nascimento de 1988 (ano bissexto: o 29/02 existe) no dia de hoje + `k` dias. */
  const nascidoEm = async (k: number) => `1988-${(await diaDaLoja(k)).slice(5)}`;
  /** O lote do presente de aniversário: os pontos, a referência e quando vence. */
  const aniversarioDe = async (contaId: number) =>
    (
      await sql<{ pontos: number; ref: string; expira: Date }>`SELECT pontos, presente_ref AS ref, expira_em AS expira FROM clube_ponto_movimento
        WHERE conta_id = ${contaId} AND tipo = 'presente' AND presente = 'aniversario' ORDER BY id`.execute(db)
    ).rows;
  /** O fim do dia hoje + `k` no fuso da loja, calculado à parte (a meia-noite que começa o dia seguinte). */
  const fimDoDia = async (k: number) =>
    (
      await sql<{ t: Date }>`SELECT ((hoje_na_loja() + ${k}::int + 1)::timestamp AT TIME ZONE (SELECT u.fuso_horario FROM unidade u ORDER BY u.id LIMIT 1)) AS t`.execute(db)
    ).rows[0]!.t;
  /** Só no banco de teste: o nascimento guardado do membro passa a ser outro (pela loja ele não muda, H7). */
  async function mudarNascimento(contaId: number, nascimento: string) {
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_membro_dados SET nascimento = ${nascimento}::date WHERE conta_id = ${contaId}`.execute(trx);
    });
  }

  /** Pede a cortesia pela loja e devolve a mensagem da recusa (ou null, se entrou). */
  const pedir = async (c: { segredo: string }) => {
    try {
      await pedirCortesiaDeAniversario(loja, c.segredo, {});
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };

  it("aniversário (24/12/2026): o worker não dá mais; a cortesia só quando pedida, na semana, uma vez por ano; os pontos só trocam na retirada", async () => {
    const fora = await membro(await nascidoEm(40));
    const hojeNo = await membro(await nascidoEm(40));
    const seisAtras = await membro(await nascidoEm(40));
    const seteAtras = await membro(await nascidoEm(40));
    const amanha = await membro(await nascidoEm(40));
    const saiu = await membro(await nascidoEm(40));
    const semPedir = await membro(await nascidoEm(40));
    await mudarNascimento(hojeNo.contaId, await nascidoEm(0));
    await mudarNascimento(seisAtras.contaId, await nascidoEm(-6));
    await mudarNascimento(seteAtras.contaId, await nascidoEm(-7));
    await mudarNascimento(amanha.contaId, await nascidoEm(1));
    await mudarNascimento(saiu.contaId, await nascidoEm(0));
    await mudarNascimento(semPedir.contaId, await nascidoEm(-2));
    await sairDoClube(loja, saiu.segredo, { confirmar: true });
    // Todos com 1 pedido pago (a regra da 0137; o teste dela é outro).
    for (const c of [hojeNo, seisAtras, seteAtras, amanha, fora, saiu, semPedir]) await pedidoPagoDeTeste(db, c.contaId);
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 120, validadeDias: 10 });
    try {
      // O worker não dá mais o presente de aniversário (nem a quem está na semana).
      await darPresentesDoClube(worker);
      for (const c of [hojeNo, seisAtras, semPedir]) expect(await aniversarioDe(c.contaId)).toEqual([]);
      // A conta mostra a cortesia à disposição (até o 6º dia depois do aniversário), só na semana.
      expect((await clubeDaConta(loja, hojeNo)).cortesia).toEqual({ pontos: 120, ate: await diaDaLoja(6) });
      expect((await clubeDaConta(loja, seisAtras)).cortesia).toEqual({ pontos: 120, ate: await diaDaLoja(0) });
      for (const c of [seteAtras, amanha, fora, saiu]) expect((await clubeDaConta(loja, c)).cortesia).toBeNull();
      // Corpo a mais (a forma de receber que o navegador mandava antes): recusado, nada entra. A cortesia não fica ligada a um
      // pedido; "nunca na entrega" é a garantia da troca, abaixo (revisão do PR 398, item 1).
      expect((await erroDe(pedirCortesiaDeAniversario(loja, hojeNo.segredo, { receber: "retirada" }))).codigo).toBe("dados_invalidos");
      expect(await aniversarioDe(hojeNo.contaId)).toEqual([]);
      // Pedida na retirada: entra; vence no fim do 6º dia depois (hoje + 6), no relógio da loja; a referência é o ano do dia.
      expect(await pedir(hojeNo)).toBeNull();
      expect(await aniversarioDe(hojeNo.contaId)).toEqual([{ pontos: 120, ref: (await diaDaLoja(0)).slice(0, 4), expira: await fimDoDia(6) }]);
      expect((await clubeDaConta(loja, hojeNo)).cortesia).toBeNull();
      // A segunda vez no ano: recusada.
      expect(await pedir(hojeNo)).toBe(CORTESIA_JA_PEDIDA);
      expect(await aniversarioDe(hojeNo.contaId)).toHaveLength(1);
      // 6 dias depois do aniversário: ainda vale, até o fim de hoje (o ano é o do dia do aniversário).
      expect(await pedir(seisAtras)).toBeNull();
      expect(await aniversarioDe(seisAtras.contaId)).toEqual([{ pontos: 120, ref: (await diaDaLoja(-6)).slice(0, 4), expira: await fimDoDia(0) }]);
      // Fora da semana (7 dias depois, amanhã, outro mês): recusada; quem saiu do Clube: indisponível.
      for (const c of [seteAtras, amanha, fora]) expect(await pedir(c)).toBe(CORTESIA_FORA_DA_SEMANA);
      expect(await pedir(saiu)).toBe(CORTESIA_INDISPONIVEL);
      for (const c of [seteAtras, amanha, fora, saiu]) expect(await aniversarioDe(c.contaId)).toEqual([]);
      // O worker depois não repete nem dá a quem não pediu.
      await darPresentesDoClube(worker);
      expect(await aniversarioDe(hojeNo.contaId)).toHaveLength(1);
      expect(await aniversarioDe(semPedir.contaId)).toEqual([]);
      // Forjado: o presente fora da semana, com o ano errado, e o da semana sem ter sido pedido.
      const forjar = (contaId: number, ref: string) =>
        sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por) VALUES (${contaId}, 'presente', 120, now(), 'aniversario', ${ref}, ${0})`.execute(db);
      expect((await erroDoBanco(forjar(seteAtras.contaId, (await diaDaLoja(-7)).slice(0, 4)))).message).toMatch(/fora da semana do aniversário/);
      expect((await erroDoBanco(forjar(amanha.contaId, (await diaDaLoja(1)).slice(0, 4)))).message).toMatch(/fora da semana do aniversário/);
      expect((await erroDoBanco(forjar(semPedir.contaId, (await diaDaLoja(-2)).slice(0, 4)))).message).toMatch(/não foi pedida/);
      // O presente de aniversário de uma conta, chamado direto (sem a cortesia pedida), não entra.
      expect((await sql<{ r: boolean }>`SELECT clube_presente_aniversario(${semPedir.contaId}) AS r`.execute(db)).rows[0]!.r).toBe(false);
      expect(await aniversarioDe(semPedir.contaId)).toEqual([]);
      // Os pontos da cortesia NÃO trocam num pedido de entrega (a revisão e o "Pagar" recusam, nada sai do saldo).
      const entrega = await entregaDeTeste();
      expect((await revisar(hojeNo, UM_SUCO(), { ...entrega, premios: [{ premioId: premioCafe }] })).impedimentos).toEqual([PREMIOS_SO_NA_LOJA]);
      const r1 = await revisar(hojeNo, UM_SUCO(), { premios: [{ premioId: premioCafe }] });
      expect((await erroDe(pagarPedidoOnline(loja, { chave: chaveNova(), ...entrega, itens: UM_SUCO(), forma: "pix", totalVistoCentavos: r1.totalCentavos + 500, premios: [{ premioId: premioCafe }], pontosVistos: 100 }, { contaId: hojeNo.contaId, segredoDaConta: hojeNo.segredo }, pix, null))).message).toBe(PREMIOS_SO_NA_LOJA);
      expect(await saldo(hojeNo.contaId)).toBe(120);
      // Os 120 pontos da cortesia pagam o café de 100 (num pedido de retirada).
      await pagarEConfirmar(hojeNo, UM_SUCO(), [premioCafe]);
      expect(await saldo(hojeNo.contaId)).toBe(20 + 18);
      // O lote da cortesia vence na data dele.
      const lote = (await extrato(hojeNo.contaId)).find((x) => x.tipo === "presente")!.id;
      await envelhecerLote(lote);
      await vencerPontosDoClube(app);
      expect((await extrato(hojeNo.contaId)).filter((x) => x.tipo === "vencimento").map((x) => [x.lote_id, x.pontos])).toEqual([[lote, -20]]);
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ...PRESENTE_DESLIGADO });
    }
  });

  it("aniversário (H71 de 24/12/2026): entrar no Clube dentro da semana dá o DIREITO de pedir naquela semana, não o presente", async () => {
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 70, validadeDias: 10 });
    try {
      const tres = await membro(await nascidoEm(-3));
      await pedidoPagoDeTeste(db, tres.contaId);
      expect(await aniversarioDe(tres.contaId)).toEqual([]);
      expect((await clubeDaConta(loja, tres)).cortesia).toEqual({ pontos: 70, ate: await diaDaLoja(3) });
      expect(await pedir(tres)).toBeNull();
      expect(await aniversarioDe(tres.contaId)).toEqual([{ pontos: 70, ref: (await diaDaLoja(-3)).slice(0, 4), expira: await fimDoDia(3) }]);
      expect((await clubeDaConta(loja, tres)).pontos!.saldo).toBe(70);
      // Fora da semana, ao entrar: nada; sair e entrar de novo na mesma semana não dá de novo o direito.
      const fora = await membro(await nascidoEm(-10));
      expect((await clubeDaConta(loja, fora)).cortesia).toBeNull();
      await sairDoClube(loja, tres.segredo, { confirmar: true });
      await entrarNoClube(loja, tres.segredo, cadastro(await nascidoEm(-3)), { ip: ip() });
      expect((await clubeDaConta(loja, tres)).cortesia).toBeNull();
      expect(await pedir(tres)).toBe(CORTESIA_JA_PEDIDA);
      expect(await aniversarioDe(tres.contaId)).toHaveLength(1);
      // Duas vezes ao mesmo tempo: entra uma só.
      const quatro = await membro(await nascidoEm(-4));
      await pedidoPagoDeTeste(db, quatro.contaId);
      const r = await Promise.all([pedir(quatro), pedir(quatro), pedir(quatro)]);
      expect(r.filter((x) => x === null)).toHaveLength(1);
      expect(r.filter((x) => x !== null).every((x) => x === CORTESIA_JA_PEDIDA)).toBe(true);
      expect(await aniversarioDe(quatro.contaId)).toHaveLength(1);
      // Com a cortesia desligada: indisponível, e a conta não mostra.
      await salvarPresente(db, socio, { tipo: "aniversario", ...PRESENTE_DESLIGADO });
      const cinco = await membro(await nascidoEm(-1));
      expect((await clubeDaConta(loja, cinco)).cortesia).toBeNull();
      expect(await pedir(cinco)).toBe(CORTESIA_INDISPONIVEL);
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ...PRESENTE_DESLIGADO });
    }
  });

  it("aniversário (H55): a semana pelo calendário: virada do ano (28/12 a 03/01), 29/02 em ano que não é bissexto (28/02, H60)", async () => {
    const inicio = async (nascimento: string, hoje: string) =>
      (await sql<{ d: string | null }>`SELECT to_char(clube_aniversario_inicio(${nascimento}::date, ${hoje}::date), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    // Virada do ano: o aniversário de 28/12 vale até 03/01, e a referência é o ano em que a semana começou.
    expect(await inicio("1990-12-28", "2026-12-27")).toBeNull();
    expect(await inicio("1990-12-28", "2026-12-28")).toBe("2026-12-28");
    expect(await inicio("1990-12-28", "2026-12-31")).toBe("2026-12-28");
    expect(await inicio("1990-12-28", "2027-01-03")).toBe("2026-12-28");
    expect(await inicio("1990-12-28", "2027-01-04")).toBeNull();
    expect(await inicio("1990-01-01", "2026-12-31")).toBeNull();
    expect(await inicio("1990-01-01", "2027-01-07")).toBe("2027-01-01");
    // 29/02: nos anos sem esse dia, 28/02 (a semana vai até 06/03); nos bissextos, 29/02 (até 06/03 também).
    expect(await inicio("1988-02-29", "2027-02-27")).toBeNull();
    expect(await inicio("1988-02-29", "2027-02-28")).toBe("2027-02-28");
    expect(await inicio("1988-02-29", "2027-03-06")).toBe("2027-02-28");
    expect(await inicio("1988-02-29", "2027-03-07")).toBeNull();
    expect(await inicio("1988-02-29", "2028-02-28")).toBeNull();
    expect(await inicio("1988-02-29", "2028-02-29")).toBe("2028-02-29");
    expect(await inicio("1988-02-29", "2028-03-06")).toBe("2028-02-29");
    expect(await inicio("1988-02-29", "2100-02-28")).toBe("2100-02-28");
    expect(await inicio("1988-02-29", "2000-02-29")).toBe("2000-02-29");
    // O fim do dia no relógio da loja: a meia-noite do dia seguinte no fuso da loja (fixo aqui: São Paulo, -03:00).
    const fim = (dia: string, fuso: string) => sql<{ t: string }>`SELECT to_char(((${dia}::date + 1)::timestamp AT TIME ZONE ${fuso}) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS t`.execute(db);
    expect((await fim("2026-12-31", "America/Sao_Paulo")).rows[0]!.t).toBe("2027-01-01 03:00");
    const doBanco = (await sql<{ igual: boolean }>`SELECT clube_fim_do_dia_na_loja(date '2027-01-03') = ((date '2027-01-04')::timestamp AT TIME ZONE (SELECT u.fuso_horario FROM unidade u ORDER BY u.id LIMIT 1)) AS igual`.execute(db)).rows[0]!;
    expect(doBanco.igual).toBe(true);
  });

  it("aniversário (H55): o dia é o do relógio da loja, não o do servidor (fuso longe de UTC)", async () => {
    const u = (await sql<{ id: number; fuso: string; h: number }>`SELECT id, fuso_horario AS fuso, extract(hour FROM now() AT TIME ZONE 'UTC')::int AS h FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!;
    // Um fuso em que o dia da loja agora é outro dia em UTC: antes do meio-dia em UTC, 12 h atrás; depois, 14 h à frente.
    const fuso = u.h < 12 ? "Etc/GMT+12" : "Etc/GMT-14";
    const a = await membro(await nascidoEm(40));
    const b = await membro(await nascidoEm(40));
    for (const c of [a, b]) await pedidoPagoDeTeste(db, c.contaId);
    await db.updateTable("unidade").set({ fuso_horario: fuso }).where("id", "=", u.id).execute();
    try {
      const naLoja = await diaDaLoja(0);
      const emUtc = (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
      expect(naLoja).not.toBe(emUtc);
      // A faz aniversário hoje no relógio da loja; B, amanhã no relógio da loja.
      await mudarNascimento(a.contaId, await nascidoEm(0));
      await mudarNascimento(b.contaId, await nascidoEm(1));
      await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 40, validadeDias: 10 });
      expect(await pedir(a)).toBeNull();
      expect(await pedir(b)).toBe(CORTESIA_FORA_DA_SEMANA);
      expect(await aniversarioDe(a.contaId)).toEqual([{ pontos: 40, ref: naLoja.slice(0, 4), expira: await fimDoDia(6) }]);
      expect(await aniversarioDe(b.contaId)).toEqual([]);
      // O fim da semana é a meia-noite do 7º dia NO FUSO DA LOJA.
      const esperado = (await sql<{ t: Date }>`SELECT ((${naLoja}::date + 7)::timestamp AT TIME ZONE ${fuso}) AS t`.execute(db)).rows[0]!.t;
      expect((await aniversarioDe(a.contaId))[0]!.expira).toEqual(esperado);
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ...PRESENTE_DESLIGADO });
      await db.updateTable("unidade").set({ fuso_horario: u.fuso }).where("id", "=", u.id).execute();
    }
  });

  it("sentimos sua falta: depois dos dias sem pedido, uma vez por último pedido; Clube desligado, nada", async () => {
    await salvarPresente(db, socio, { tipo: "sentimos_falta", ligado: true, beneficio: "pontos", valor: 30, validadeDias: 15, diasSemPedir: 20 });
    try {
      // As contas dos outros testes também podem receber (a conta envelhecida acima): conta-se só a deste teste.
      const m = await membro(await nascidoOutroMes());
      const a = await pagarEConfirmar(m);
      await darPresentesDoClube(worker);
      expect(await presentes(m.contaId)).toEqual([]);
      await envelhecerConta(m.contaId, 21);
      await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
      expect(await darPresentesDoClube(worker)).toBe(0);
      await salvarRegrasDoClube(db, socio, REGRAS);
      expect(await darPresentesDoClube(worker)).toBeGreaterThanOrEqual(1);
      expect(await darPresentesDoClube(worker)).toBe(0);
      expect(await presentes(m.contaId)).toEqual([["sentimos_falta", 30, `pedido:${a.id}`, 15]]);
      // Um pedido novo: o prazo recomeça; sem esperar, nada (nem gravado direto, com a referência certa).
      const b = await pagarEConfirmar(m);
      await darPresentesDoClube(worker);
      expect((await presentes(m.contaId)).length).toBe(1);
      const forjar = (ref: string) =>
        erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por) VALUES (${m.contaId}, 'presente', 30, now(), 'sentimos_falta', ${ref}, ${0})`.execute(db));
      expect((await forjar(`pedido:${b.id}`)).message).toMatch(/antes do prazo/);
      expect((await forjar(`pedido:${a.id}`)).message).toMatch(/antes do prazo/);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO, diasSemPedir: 30 });
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });
});

/**
 * Só no banco de teste, pelo superusuário, com os gatilhos desligados: um lote de presente que vence em `dias` (para montar
 * a ordem dos lotes sem esperar o mês do aniversário). A conta dos lotes não depende de quem gravou.
 */
async function presenteDireto(contaId: number, pontos: number, dias: number) {
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return (
      await sql<{ id: number }>`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (${contaId}, 'presente', ${pontos}, clock_timestamp() + make_interval(days => ${dias}), 'aniversario', ${String(2000 + (++n % 900))}, ${await autorTecnico()})
        RETURNING id::int`.execute(trx)
    ).rows[0]!.id;
  });
}
const lotes = async (contaId: number) =>
  (await sql<{ lote_id: number; restante: number }>`SELECT lote_id::int, restante FROM clube_pontos_lotes(${contaId})`.execute(db)).rows;
const restanteDe = async (contaId: number, lote: number) => (await lotes(contaId)).find((l) => l.lote_id === lote)!.restante;

describe("cada uso só gasta os lotes que existiam na hora (revisão do PR 385, item 1)", () => {
  it("presente curto DEPOIS de uma troca: o presente fica inteiro e vence inteiro; a troca continua no lote de antes", async () => {
    const m = await comPontos();
    const a = (await extrato(m.contaId))[0]!.id;
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    expect(await restanteDe(m.contaId, a)).toBe(14);
    const g = await presenteDireto(m.contaId, 50, 1);
    expect(await restanteDe(m.contaId, g)).toBe(50);
    expect(await restanteDe(m.contaId, a)).toBe(14);
    await envelhecerLote(g);
    await vencerPontosDoClube(app);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento").map((x) => [x.lote_id, x.pontos])).toEqual([[g, -50]]);
    expect(await restanteDe(m.contaId, a)).toBe(14);
    expect(await saldo(m.contaId)).toBe(14);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
  });

  it("validade encurtada pelos sócios DEPOIS de uma troca: o lote novo (que vence antes) não paga a troca antiga", async () => {
    const m = await comPontos();
    const a = (await extrato(m.contaId))[0]!.id;
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosValidadeMeses: 1 });
    try {
      const b = await pagarEConfirmar(m);
      const loteB = (await extrato(m.contaId)).find((x) => x.tipo === "ganho" && x.loja_pedido_id === b.id)!.id;
      expect(await lotes(m.contaId)).toEqual([
        { lote_id: loteB, restante: 114 },
        { lote_id: a, restante: 14 },
      ]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
    expect(await restanteDe(m.contaId, a)).toBe(114);
  });

  it("a troca desfeita volta para os mesmos lotes de onde saiu (não para o lote mais novo que vence antes)", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosValidadeMeses: 1 });
    let loteB: number;
    try {
      const b = await pagarEConfirmar(m);
      loteB = (await extrato(m.contaId)).find((x) => x.tipo === "ganho" && x.loja_pedido_id === b.id)!.id;
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    const loteA = (await extrato(m.contaId)).find((x) => x.tipo === "ganho" && x.loja_pedido_id === a.id)!.id;
    const premio = await premioDe(150);
    // A troca de 150: o B (1 mês) vai primeiro, inteiro (114), e o A (12 meses) paga 36.
    const p = await pagar(m, UM_SUCO(), [premio]);
    expect(await restanteDe(m.contaId, loteB)).toBe(0);
    expect(await restanteDe(m.contaId, loteA)).toBe(78);
    // Um presente que vence amanhã chega depois: não entra na troca.
    const g = await presenteDireto(m.contaId, 50, 1);
    expect(await lotes(m.contaId)).toEqual([
      { lote_id: g, restante: 50 },
      { lote_id: loteB, restante: 0 },
      { lote_id: loteA, restante: 78 },
    ]);
    // Desfeita: 114 voltam ao B e 36 ao A; o presente continua com 50.
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
    expect(await lotes(m.contaId)).toEqual([
      { lote_id: g, restante: 50 },
      { lote_id: loteB, restante: 114 },
      { lote_id: loteA, restante: 114 },
    ]);
  });
});

/** Como o presenteDireto, mas já vencido há 1 hora e sem o vencimento gravado (o worker ainda não passou). */
async function presenteVencido(contaId: number, pontos: number) {
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return (
      await sql<{ id: number }>`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (${contaId}, 'presente', ${pontos}, clock_timestamp() - interval '1 hour', 'aniversario', ${String(2000 + (++n % 900))}, ${await autorTecnico()})
        RETURNING id::int`.execute(trx)
    ).rows[0]!.id;
  });
}
/** Só no banco de teste, pelo superusuário, com os gatilhos desligados: um movimento gravado direto (sem o vencimento antes). */
async function movimentoDireto(contaId: number, tipo: "resgate" | "estorno", pontos: number, lojaPedidoId: number, loteId: number | null = null) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, lote_id, por)
      VALUES (${contaId}, ${tipo}, ${pontos}, ${lojaPedidoId}, ${loteId}, ${await autorTecnico()})`.execute(trx);
  });
}

describe("o estorno e o lote vencido que o banco ainda não gravou (revisão 2 do PR 385, item A)", () => {
  it("cancelado o pedido: o presente vencido e não gravado vence inteiro antes; a troca que o lote estornado segurava vai para o lote que vale", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    const loteA = (await extrato(m.contaId))[0]!.id;
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    expect(await restanteDe(m.contaId, loteA)).toBe(14);
    const g = await presenteVencido(m.contaId, 50);
    const f = await presenteDireto(m.contaId, 150, 300);
    await cancelar(a.pedido_id);
    // No próprio cancelamento: primeiro o vencimento devido (o presente inteiro), depois o estorno do lote A (114).
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento" || x.tipo === "estorno").map((x) => [x.tipo, x.lote_id, x.pontos])).toEqual([
      ["vencimento", g, -50],
      ["estorno", loteA, -114],
    ]);
    // A troca de 100 que o A segurava passa para o F (o G já tinha vencido): sobram 50 no F. Sem a correção: 100 (o G
    // "pagava" 50 da troca e nunca vencia).
    expect(await restanteDe(m.contaId, g)).toBe(0);
    expect(await restanteDe(m.contaId, f)).toBe(50);
    expect(await saldo(m.contaId)).toBe(50);
    await vencerPontosDoClube(app);
    expect(await saldo(m.contaId)).toBe(50);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
    expect(await restanteDe(m.contaId, f)).toBe(150);
    expect(await saldo(m.contaId)).toBe(150);
  });

  it("a conta dos lotes nunca usa um lote já vencido na hora do uso (troca ou estorno), mesmo sem o vencimento gravado", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    const loteA = (await extrato(m.contaId))[0]!.id;
    const g = await presenteVencido(m.contaId, 50);
    // A troca de 30 gravada direto, sem o vencimento antes: o G vence antes do A, mas já venceu; quem paga é o A.
    await movimentoDireto(m.contaId, "resgate", -30, a.id);
    expect(await restanteDe(m.contaId, g)).toBe(50);
    expect(await restanteDe(m.contaId, loteA)).toBe(84);
    const f = await presenteDireto(m.contaId, 150, 300);
    // O estorno do A gravado direto: os 30 da troca passam para o F, não para o G vencido.
    await movimentoDireto(m.contaId, "estorno", -114, a.id, loteA);
    expect(await lotes(m.contaId)).toEqual([
      { lote_id: g, restante: 50 },
      { lote_id: f, restante: 120 },
      { lote_id: loteA, restante: 0 },
    ]);
    // O presente vencido sai já (não fica para o worker que roda nos outros testes ao mesmo tempo).
    expect((await sql<{ v: number }>`SELECT clube_pontos_vencer(${m.contaId}) AS v`.execute(db)).rows[0]!.v).toBe(50);
  });
});

describe("a troca desfeita quando a cobrança falha ou fica incerta (revisão do PR 385, item 2)", () => {
  const tokenDe = (r: "A" | "R") => `SIMTOK${r}${randomBytes(12).toString("hex")}`;
  const pagarComCartao = async (c: Conta, provedor: ProvedorCartao, r: "A" | "R" = "A") => {
    const itens = UM_SUCO();
    const rev = await revisar(c, itens, { premios: [{ premioId: premioCafe }] });
    const chave = chaveNova();
    const corpo = { chave, receber: "retirada", itens, forma: "cartao", cartaoToken: tokenDe(r), totalVistoCentavos: rev.totalCentavos, premios: [{ premioId: premioCafe }], pontosVistos: rev.resgatePontos };
    const resultado = await pagarPedidoOnline(loja, corpo, { contaId: c.contaId, segredoDaConta: c.segredo, conferencia: conferenciaDoWorker(worker, { pix, cartao: provedor }) }, pix, provedor).then(
      () => null,
      (e: Error) => e,
    );
    const o = (
      await sql<{ id: number; estado: string; motivo: string | null }>`SELECT o.id, lp.estado, lp.motivo FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    return { resultado, ...o };
  };
  const desfeitas = async (contaId: number, lojaPedido: number) =>
    (await extrato(contaId)).filter((x) => x.tipo === "resgate_desfeito" && x.loja_pedido_id === lojaPedido).map((x) => x.pontos);

  it("cartão recusado pela operadora: falhou, os pontos voltam uma vez", async () => {
    const m = await comPontos();
    const r = await pagarComCartao(m, cartao, "R");
    expect([r.estado, r.motivo]).toEqual(["falhou", "cartao_recusado"]);
    expect(await desfeitas(m.contaId, r.id)).toEqual([100]);
    expect(await saldo(m.contaId)).toBe(114);
  });

  it("o provedor não gerou o Pix: falhou, os pontos voltam uma vez", async () => {
    const m = await comPontos();
    const quebrado = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("fora do ar")) } as unknown as ProvedorPix;
    const itens = UM_SUCO();
    const rev = await revisar(m, itens, { premios: [{ premioId: premioCafe }] });
    const chave = chaveNova();
    const corpo = { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, premios: [{ premioId: premioCafe }], pontosVistos: 100 };
    expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: m.contaId, segredoDaConta: m.segredo }, quebrado, null))).message).toBe(PIX_NAO_GERADO);
    const o = (await sql<{ id: number; estado: string }>`SELECT o.id, lp.estado FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
    expect(o.estado).toBe("falhou");
    expect(await desfeitas(m.contaId, o.id)).toEqual([100]);
    expect(await saldo(m.contaId)).toBe(114);
  });

  it("cartão incerto: os pontos voltam na hora; cobrado depois (vai para a devolução), não voltam de novo", async () => {
    const m = await comPontos();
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
    const r = await pagarComCartao(m, caiuDepois);
    expect(r.resultado?.message).toBe(CARTAO_NAO_CONFIRMADO);
    expect(r.estado).toBe("incerto");
    expect(await desfeitas(m.contaId, r.id)).toEqual([100]);
    await conferirPagamentosOnline(app, pix, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    expect((await sql<{ e: string }>`SELECT lp.estado AS e FROM loja_pagamento lp WHERE lp.loja_pedido_id = ${r.id}`.execute(db)).rows[0]!.e).toBe("estorno_pendente");
    expect(await desfeitas(m.contaId, r.id)).toEqual([100]);
    expect(await saldo(m.contaId)).toBe(114);
  });
});

describe("prêmio com convênio da empresa (revisão do PR 385, item 3)", () => {
  let almocoDoConvenio = 0;
  let pratoDoConvenio = 0;
  beforeAll(async () => {
    almocoDoConvenio = (await salvarCategoria(db, socio, { nome: `Almoço Convênio Prêmios ${s}` })).id;
    const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Convênio Prêmios ${s}`, area: "cozinha" })).id;
    const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Convênio"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
    pratoDoConvenio = (await salvarProduto(db, socio, { nome: nome("Prato Convênio"), categoriaId: almocoDoConvenio, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: pratoDoConvenio, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  });
  /** Um convênio da empresa (20% no almoço, a empresa paga) e uma conta do Clube ligada a ele, aprovada, com 200 pontos. */
  async function membroComConvenio() {
    const cpfConv = cpfFicticio();
    const regras = {
      empresa: nome("Empresa Prêmio"), cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null,
      desconto: { tipo: "porcento", porcento: 20 }, categorias: [almocoDoConvenio], dias: [0, 1, 2, 3, 4, 5, 6], horario: null,
      identificacao: "cpf", quemPaga: "empresa", limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
      canais: ["salao", "balcao", "delivery"], unidadesOnline: 5,
    };
    const convenioId = (await salvarConvenio(db, dono, { regras })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Prêmio"), cpf: cpfConv });
    const m = await membro();
    await ligarContaAoConvenio(loja, m.segredo, { cpf: cpfConv });
    const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${m.contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
    await presenteDireto(m.contaId, 200, 300);
    return { ...m, convenioId };
  }
  const faturaDo = async (pedidoId: number) =>
    (
      await sql<{ valor: number; estornado: boolean; motivo: string | null }>`
        SELECT p.valor_centavos AS valor, e.pagamento_id IS NOT NULL AS estornado, e.motivo FROM pedido_pagamento p
        LEFT JOIN pedido_pagamento_estorno e ON e.pagamento_id = p.id WHERE p.pedido_id = ${pedidoId} AND p.forma = 'fatura_empresa'`.execute(db)
    ).rows;
  const pagarConvenio = async (c: Conta, itens: { produtoId: number; quantidade: number }[]) => {
    const rev = await revisar(c, itens, { premios: [{ premioId: premioCafe }] });
    const chave = chaveNova();
    await pagarPedidoOnline(
      loja,
      { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, aPagarVistoCentavos: rev.aPagarCentavos, premios: [{ premioId: premioCafe }], pontosVistos: rev.resgatePontos },
      { contaId: c.contaId, segredoDaConta: c.segredo },
      pix,
      null,
    );
    const o = (
      await sql<{ id: number; pedido_id: number; fatura_centavos: number; txid: string | null; pagamento_id: number | null }>`
        SELECT o.id, o.pedido_id, o.fatura_centavos, lp.txid, lp.id AS pagamento_id FROM loja_pedido o LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    return { rev, ...o };
  };
  const premioFora = async (pedidoId: number) =>
    (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto d CROSS JOIN LATERAL jsonb_array_elements(d.itens) e
        JOIN clube_resgate_item ri ON ri.pedido_item_id::text = e ->> 'itemId' WHERE d.pedido_id = ${pedidoId}`.execute(db)
    ).rows[0]!.n;

  it("a empresa paga uma parte: o prêmio fora do convênio e da fatura; confirmado, a troca fica e o prêmio baixa a ficha", async () => {
    const m = await membroComConvenio();
    const antes = await graoNoEstoque();
    const p = await pagarConvenio(m, [
      { produtoId: pratoDoConvenio, quantidade: 1 },
      { produtoId: suco, quantidade: 1 },
    ]);
    // 20% do prato (5,00) pelo convênio; a empresa paga o prato com desconto (20,00); o suco (10,00) online. O café da troca
    // fica fora do convênio e da fatura.
    expect(p.rev).toMatchObject({ descontoCentavos: 500, totalCentavos: 3000, faturaEmpresaCentavos: 2000, aPagarCentavos: 1000, resgatePontos: 100, resgateCentavos: 600 });
    expect(await premioFora(p.pedido_id)).toBe(0);
    await confirmar(p.txid!);
    expect(await graoNoEstoque()).toBe(antes - 10);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate").map((x) => x.pontos)).toEqual([-100]);
    expect(await faturaDo(p.pedido_id)).toEqual([{ valor: 2000, estornado: false, motivo: null }]);
  });

  it("a empresa paga tudo (confirmado no Pagar, sem cobrança): a troca fica, o prêmio vai para a cozinha com o pedido", async () => {
    const m = await membroComConvenio();
    const antes = await graoNoEstoque();
    const p = await pagarConvenio(m, [{ produtoId: pratoDoConvenio, quantidade: 1 }]);
    expect(p.rev).toMatchObject({ totalCentavos: 2000, faturaEmpresaCentavos: 2000, aPagarCentavos: 0, resgatePontos: 100 });
    expect(p.pagamento_id).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND estado = 'enviada'`.execute(db)).rows[0]!.n).toBe(1);
    expect(await graoNoEstoque()).toBe(antes - 10);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate").map((x) => x.pontos)).toEqual([-100]);
  });

  it("Pix vencido: a fatura da empresa e os pontos voltam, uma vez cada", async () => {
    const m = await membroComConvenio();
    const p = await pagarConvenio(m, [
      { produtoId: pratoDoConvenio, quantidade: 1 },
      { produtoId: suco, quantidade: 1 },
    ]);
    expect(await saldo(m.contaId)).toBe(100);
    await encerrarSemPagamento(db, p.pagamento_id!, "expirado");
    await encerrarSemPagamento(db, p.pagamento_id!, "expirado");
    expect(await faturaDo(p.pedido_id)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA }]);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate_desfeito").map((x) => x.pontos)).toEqual([100]);
    expect(await saldo(m.contaId)).toBe(200);
  });

  it("forjado: o item de prêmio dentro do desconto do convênio é recusado na fatura (no Pagar) e na ida para a cozinha", async () => {
    const m = await membroComConvenio();
    const p = await pagarConvenio(m, [
      { produtoId: pratoDoConvenio, quantidade: 1 },
      { produtoId: suco, quantidade: 1 },
    ]);
    const item = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${p.pedido_id}`.execute(db)).rows[0]!.id;
    const forjar = (trx: Banco) =>
      sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
        SELECT pedido_id, tipo, porcento, valor_centavos, itens || jsonb_build_array(jsonb_build_object('itemId', ${item}::int, 'quantidade', 1)), motivo, autorizado_por,
          ${`forjado-${randomUUID()}`}, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia
        FROM pedido_desconto WHERE pedido_id = ${p.pedido_id} ORDER BY id DESC LIMIT 1`.execute(trx);
    // Na fatura (a função que o "Pagar" usa para lançar a parte da empresa), numa transação desfeita.
    const naFatura = await erroDoBanco(
      db.transaction().execute(async (trx) => {
        await forjar(trx);
        await sql`SELECT loja_fatura_online_confere(${p.pedido_id}, ${p.id}, ${m.convenioId}, pessoa, 2000) FROM (SELECT convenio_pessoa_id AS pessoa FROM loja_pedido WHERE id = ${p.id}) x`.execute(trx);
      }),
    );
    expect(naFatura.message).toMatch(/Item de prêmio do Clube no desconto do convênio/);
    // Gravado (pelo superusuário): a confirmação do pagamento não leva o pedido para a cozinha.
    await forjar(db);
    expect(await premioFora(p.pedido_id)).toBe(1);
    const aviso = (await pix.pagar(p.txid!)).aviso;
    expect((await erroDoBanco(tratarAvisoPix(app, pix, aviso))).message).toMatch(/A troca por prêmio do Clube não confere/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${p.pedido_id} AND estado = 'enviada'`.execute(db)).rows[0]!.n).toBe(0);
    await encerrarSemPagamento(db, p.pagamento_id!, "expirado");
  });
});

describe("o dinheiro dos pontos só para quem muda o Clube (revisão do PR 385, item 5)", () => {
  it("dono, sócio gerente e programador recebem a referência e os valores; gerente e administrador, não", async () => {
    await salvarReferenciaDoPonto(db, socio, { referencia: 500 });
    try {
      for (const quem of [socio, dono, programador]) {
        const p = (await verClube(db, quem)).pontos;
        expect(p).toMatchObject({ financeiro: true, referencia: 500 });
        expect(p.valorEmAbertoCentavos).not.toBeNull();
        expect(p.precos.length).toBeGreaterThan(0);
      }
      for (const quem of [gerente, administrador]) {
        const p = (await verClube(db, quem)).pontos;
        expect(p).toEqual({ referencia: null, referenciaPor: null, referenciaEm: null, pontosEmAberto: expect.any(Number), valorEmAbertoCentavos: null, precos: [], financeiro: false });
      }
    } finally {
      await salvarReferenciaDoPonto(db, socio, { referencia: null });
    }
  });
});

describe("H59: o presente de boas-vindas sai com o pedido cancelado e volta a valer (decisão do coordenador, 23/12/2026)", () => {
  it("cancelado o pedido que deu as boas-vindas, o que não venceu do presente sai por estorno; o próximo pedido pago ganha de novo", async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: 50, validadeDias: 30 });
    try {
      const m = await membro();
      const a = await pagarEConfirmar(m);
      const bv = (await extrato(m.contaId)).find((x) => x.tipo === "presente")!;
      expect([bv.pontos, bv.presente_ref]).toEqual([50, `pedido:${a.id}`]);
      await cancelar(a.pedido_id);
      const estornos = (await extrato(m.contaId)).filter((x) => x.tipo === "estorno").map((x) => [x.lote_id, x.pontos]);
      expect(estornos).toContainEqual([bv.id, -50]);
      expect(await saldo(m.contaId)).toBe(0);
      const b = await pagarEConfirmar(m);
      expect(await presentes(m.contaId)).toEqual([
        ["boas_vindas", 50, `pedido:${a.id}`, 30],
        ["boas_vindas", 50, `pedido:${b.id}`, 30],
      ]);
      // Um terceiro pedido não ganha (o de pé é o do pedido B).
      await pagarEConfirmar(m);
      expect((await presentes(m.contaId)).length).toBe(2);
      expect(await saldo(m.contaId)).toBe(114 + 50 + 114);
    } finally {
      await salvarPresente(db, socio, { tipo: "boas_vindas", ...PRESENTE_DESLIGADO });
    }
  });
});

describe("entrada liberada na conferência (H44)", () => {
  it("a pessoa liberada pelo gerente ganha as boas-vindas no primeiro pedido pago e, na semana do aniversário, o direito de pedir a cortesia", async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: 50, validadeDias: 30 });
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 30, validadeDias: 10 });
    try {
      const hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'MM-DD') AS d`.execute(db)).rows[0]!.d;
      const a = await novaConta();
      const dados = cadastro(`1988-${hoje}`);
      await entrarNoClube(loja, a.segredo, dados, { ip: ip() });
      // Outra conta com o mesmo nascimento e o mesmo endereço: fica para conferir, sem presente nenhum.
      const b = await novaConta();
      const e = await erroDe(entrarNoClube(loja, b.segredo, { ...cadastro(`1988-${hoje}`), endereco: dados.endereco }, { ip: ip() }));
      expect(e.message).toBe(ENTRADA_PARA_CONFERIR);
      expect(await presentes(b.contaId)).toEqual([]);
      const id = (await sql<{ id: number }>`SELECT id::int AS id FROM clube_entrada_conferencia WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.id;
      await liberarEntradaDoClube(app, gerente, { id, motivo: "Irmãs na mesma casa" });
      // Liberada na semana do aniversário: a cortesia NÃO entra sozinha (24/12/2026); ela fica à disposição para pedir.
      expect(await presentes(b.contaId)).toEqual([]);
      await pedidoPagoDeTeste(db, b.contaId);
      expect((await clubeDaConta(loja, b)).cortesia).toMatchObject({ pontos: 30 });
      await pedirCortesiaDeAniversario(loja, b.segredo, {});
      expect((await presentes(b.contaId)).map((x) => [x[0], x[1]])).toEqual([["aniversario", 30]]);
      // As boas-vindas no primeiro pedido pago depois da liberação.
      const p = await pagarEConfirmar(b);
      expect((await presentes(b.contaId)).filter((x) => x[0] === "boas_vindas")).toEqual([["boas_vindas", 50, `pedido:${p.id}`, 30]]);
    } finally {
      await salvarPresente(db, socio, { tipo: "boas_vindas", ...PRESENTE_DESLIGADO });
      await salvarPresente(db, socio, { tipo: "aniversario", ...PRESENTE_DESLIGADO });
    }
  });
});

describe("os presentes do worker, uma conta por transação (migração 0210; revisões dos PRs 752, L2, e 762)", () => {
  /** Contas que já podem receber o "sentimos sua falta" (entraram há 40 dias, sem pedido), em ordem de número. */
  async function esquecidas(quantas: number) {
    const ms: Awaited<ReturnType<typeof membro>>[] = [];
    for (let i = 0; i < quantas; i++) ms.push(await membro());
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_membro SET entrou_em = entrou_em - interval '40 days' WHERE conta_id = ANY(${ms.map((m) => m.contaId)}::int[])`.execute(trx);
    });
    return ms;
  }
  /**
   * Um erro (não de conferência: SQLSTATE P0001) no presente das contas escolhidas, só neste banco de teste, durante `fazer`.
   * `contas` é uma condição SQL sobre NEW.conta_id.
   */
  async function comErroNoPresente<T>(contas: string, fazer: () => Promise<T>): Promise<T> {
    await sql.raw(`CREATE FUNCTION teste_erro_no_presente() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF (${contas}) AND NEW.tipo = 'presente' THEN RAISE EXCEPTION 'erro de teste numa conta'; END IF; RETURN NEW; END $$`).execute(db);
    await sql`CREATE TRIGGER a_teste_erro_no_presente BEFORE INSERT ON clube_ponto_movimento FOR EACH ROW EXECUTE FUNCTION teste_erro_no_presente()`.execute(db);
    try {
      return await fazer();
    } finally {
      await sql`DROP TRIGGER a_teste_erro_no_presente ON clube_ponto_movimento`.execute(db);
      await sql`DROP FUNCTION teste_erro_no_presente()`.execute(db);
    }
  }
  const sentimos = async (conta: number) => (await presentes(conta)).filter((x) => x[0] === "sentimos_falta");
  const LIGADO = { tipo: "sentimos_falta", ligado: true, beneficio: "pontos", valor: 7, validadeDias: 10, diasSemPedir: 20 } as const;

  it("um erro numa conta não para as outras (o registro leva só os códigos); dois workers ao mesmo tempo dão o presente uma vez", async () => {
    const [m1, m2] = await esquecidas(2);
    await salvarPresente(db, socio, LIGADO);
    try {
      const registros: [number, string[]][] = [];
      const n = await comErroNoPresente(`NEW.conta_id = ${m1!.contaId}`, () => darPresentesDoClube(worker, undefined, (f, c) => registros.push([f, c])));
      expect(n).toBeGreaterThanOrEqual(1);
      expect(registros).toEqual([[1, ["P0001"]]]);
      expect(await sentimos(m1!.contaId)).toEqual([]);
      expect(await sentimos(m2!.contaId)).toHaveLength(1);
      // Dois workers ao mesmo tempo (cada conta na sua transação, uma trava só): a primeira conta recebe uma vez.
      const r = await Promise.all([darPresentesDoClube(worker), darPresentesDoClube(outroWorker)]);
      expect(r.every((x) => x >= 0)).toBe(true);
      expect(await sentimos(m1!.contaId)).toHaveLength(1);
      expect(await sentimos(m2!.contaId)).toHaveLength(1);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO });
    }
  });

  it("L1 do PR 762: com o limite 2 e as contas com erro na frente, a lista continua a partir da última tentada, até acabar", async () => {
    const [e1, e2, b1, b2, b3] = await esquecidas(5);
    await salvarPresente(db, socio, LIGADO);
    try {
      // Todas as contas antes de b1 dão erro (e1, e2 e as que outros testes deixaram esperando): ficam na frente da lista.
      const registros: [number, string[]][] = [];
      const n = await comErroNoPresente(`NEW.conta_id < ${b1!.contaId}`, () => darPresentesDoClube(worker, 2, (f, c) => registros.push([f, c])));
      expect(n).toBe(3);
      for (const m of [b1, b2, b3]) expect(await sentimos(m!.contaId)).toHaveLength(1);
      for (const m of [e1, e2]) expect(await sentimos(m!.contaId)).toEqual([]);
      expect(registros).toHaveLength(1);
      expect(registros[0]![0]).toBeGreaterThanOrEqual(2);
      expect(registros[0]![1]).toEqual(["P0001"]);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO });
    }
  });

  it("L2 do PR 762: com falha e nenhum presente dado, a volta termina como falha (só os códigos, sem dado da conta)", async () => {
    const [m] = await esquecidas(1);
    await salvarPresente(db, socio, LIGADO);
    try {
      const registros: [number, string[]][] = [];
      const erro = await comErroNoPresente("true", () => darPresentesDoClube(worker, undefined, (f, c) => registros.push([f, c])).then(
        () => null,
        (e: unknown) => e,
      ));
      expect(erro).toBeInstanceOf(PresentesDoClubeFalharam);
      expect((erro as PresentesDoClubeFalharam).codigos).toEqual(["P0001"]);
      expect((erro as Error).message).not.toMatch(new RegExp(`\\b${m!.contaId}\\b`));
      expect(registros).toHaveLength(1);
      expect(registros[0]![1]).toEqual(["P0001"]);
      // Depois, sem o erro: entra (e nenhuma falha).
      expect(await darPresentesDoClube(worker)).toBeGreaterThanOrEqual(1);
      expect(await sentimos(m!.contaId)).toHaveLength(1);
      // Sem ninguém para receber e sem falha: zero, sem erro.
      expect(await darPresentesDoClube(worker)).toBe(0);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO });
    }
  });

  /**
   * L3 e L4 do PR 762: a conferência e o valor do presente valem DEPOIS da trava da conta. A volta lista a conta; outra
   * transação segura a trava dela; o presente começa e espera; no meio, muda o que a regra confere; a trava sai.
   * `semAGuardaDoExtrato`: o presente roda sem os gatilhos do extrato (só neste banco de teste), para que só a conferência da
   * própria função decida (a guarda do extrato, da 0201, também recusa o presente fora do prazo ou com o Clube desligado).
   */
  async function comMudancaNoMeio(conta: number, mudar: () => Promise<void>, semAGuardaDoExtrato = false) {
    const ref = (await sql<{ ref: string }>`SELECT ref FROM clube_presentes_candidatas(1, ${conta})`.execute(worker)).rows[0]?.ref;
    expect(ref).toBeDefined();
    let dar: Promise<boolean> | null = null;
    await db.connection().execute(async (c) => {
      await sql`BEGIN`.execute(c);
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_pontos:' || ${conta}::int))`.execute(c);
      const presente = sql<{ ok: boolean }>`SELECT clube_presente_sentimos_falta_dar(${conta}, ${ref!}) AS ok`;
      dar = (
        semAGuardaDoExtrato
          ? db.transaction().execute(async (trx) => {
              await sql`SET LOCAL session_replication_role = replica`.execute(trx);
              return presente.execute(trx);
            })
          : presente.execute(worker)
      ).then((r) => r.rows[0]!.ok);
      // O presente esperando a trava da conta.
      for (let i = 0; i < 500; i++) {
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND datname = current_database()`.execute(db)).rows[0]!.n;
        if (esperando > 0) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      await mudar();
      await sql`COMMIT`.execute(c);
    });
    return dar!;
  }

  it("L3 do PR 762: a conta que pediu depois da lista e o Clube desligado no meio não recebem (a conferência é depois da trava)", async () => {
    const [m1, m2] = await esquecidas(2);
    // A primeira já tem um pedido (de 40 dias atrás): "pediu depois da lista" é esse pedido voltar a ser de agora.
    const a = await pagarEConfirmar(m1!);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido SET criado_em = criado_em - interval '40 days' WHERE id = ${a.id}`.execute(trx);
    });
    await salvarPresente(db, socio, LIGADO);
    try {
      expect(
        await comMudancaNoMeio(m1!.contaId, async () => {
          await db.transaction().execute(async (trx) => {
            await sql`SET LOCAL session_replication_role = replica`.execute(trx);
            await sql`UPDATE loja_pedido SET criado_em = clock_timestamp() WHERE id = ${a.id}`.execute(trx);
          });
        }, true),
      ).toBe(false);
      expect(await sentimos(m1!.contaId)).toEqual([]);
      try {
        expect(await comMudancaNoMeio(m2!.contaId, async () => void (await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false })), true)).toBe(false);
      } finally {
        await salvarRegrasDoClube(db, socio, REGRAS);
      }
      expect(await sentimos(m2!.contaId)).toEqual([]);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO });
    }
  });

  it("L4 do PR 762: o valor do presente mudado no meio é o que entra (lido depois da trava)", async () => {
    const [m] = await esquecidas(1);
    await salvarPresente(db, socio, LIGADO);
    try {
      expect(await comMudancaNoMeio(m!.contaId, async () => void (await salvarPresente(db, socio, { ...LIGADO, valor: 11 })))).toBe(true);
      expect((await sentimos(m!.contaId)).map((x) => x[1])).toEqual([11]);
    } finally {
      await salvarPresente(db, socio, { tipo: "sentimos_falta", ...PRESENTE_DESLIGADO });
    }
  });
});

describe("apagar a conta com troca em andamento", () => {
  it("zera o saldo (com a troca); a troca desfeita depois não grava nada", async () => {
    const m = await comPontos();
    const p = await pagar(m, UM_SUCO(), [premioCafe]);
    await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
    expect(await saldo(m.contaId)).toBe(0);
    await encerrarSemPagamento(db, p.pagamento_id, "expirado");
    expect((await extrato(m.contaId)).map((x) => x.tipo)).toEqual(["ganho", "resgate", "conta_apagada"]);
    expect(await saldo(m.contaId)).toBe(0);
    expect(await verPedidoOnline(loja, "x".repeat(43))).toBeNull();
  });
});

/** O resumo dos textos dos prêmios na versão 2026-12-29 (as boas-vindas também no pagar na entrega; mudou o texto, mude a versão e este resumo). */
const RESUMO_DOS_TEXTOS_DOS_PREMIOS = "5a55983a34463211";
