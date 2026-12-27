/**
 * Totem T3b parte 2a: a conta do app conectada ao totem entra no pedido e ganha pontos (decisão 0066, H13 e H14; decisões do
 * responsável de 26/12/2026; migração 0141; hipóteses H100 a H109). Contra o PostgreSQL de verdade e com os papéis de verdade:
 * o totem como `erp_totem`, o celular como `erp_loja`, a confirmação do Pix pela gestão (`erp_app`, o aviso) e pelo worker
 * (`erp_worker`, a conferência). Cobre: a regra única (as duas leituras das entradas dão o mesmo, e a escolha pura dá o mesmo
 * que `descontoDaConta`), a leitura só com a conexão aberta e confirmada, os pontos calculados no "Pagar" e ganhos UMA vez no
 * Pago com a cozinha (aviso repetido, worker junto, as duas confirmações ao mesmo tempo), estornados no cancelamento, o
 * funcionário em serviço sem pontos, o alerta acima de 3 pedidos no dia, a tela e o servidor concordando sobre a conta, as
 * travas sem impasse (40P01) com o celular e o totem mexendo na conexão durante o "Pagar", e o banco recusando o servidor do
 * totem adulterado. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  atorDoTotemTecnico,
  enviarRodadaNaTrx,
  lancarItem,
  cadastrarTotem,
  calcularPrecoDoItem,
  CONTA_MUDOU_NO_TOTEM,
  CARGOS,
  destinoDoAviso,
  pode,
  cancelarPedidoOnlinePago,
  confirmarContaNoTotem,
  conectarContaAoTotem,
  conferirEstoque,
  conferirPagamentosOnline,
  CONTA_ENTROU_NO_TOTEM,
  CONTA_SAIU_DO_TOTEM,
  contaDaSessao,
  cpfFicticio,
  criarUsuario,
  descontoDaConta,
  desconectarContaDoTotem,
  desconectarDoTotemPeloCelular,
  entradasDaConta,
  entradasDaContaNoTotem,
  enviadorSimulado,
  entrarComCodigo,
  entrarNoClube,
  ErroDeRegra,
  escolherDescontoDaConta,
  hashToken,
  inserirItem,
  mudarChaveDoDesconto,
  pagarNoTotem,
  parearTotem,
  pedirCodigoDeEntrada,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  qrDaContaNoTotem,
  registrarEntrada,
  revisarNoTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPresente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDaContaNoTotem,
  situacaoNoTotem,
  travarPedido,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, complementoDeTeste, passarSegundoFator, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let worker: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
let dono: Ator;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let pixDoWorker: ProvedorPixSimulado;
let cat: number;
let chapa: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.78.${(ips >> 8) & 255}.${ips++ & 255}`;
const negado = /permission denied|permissão negada/;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** 5% no app, 1 ponto por real, validade de 12 meses. */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [] as number[], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua do Totem", numero: "5", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const AGORA_NO_WORKER = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } };

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  loja = await bancoDaLoja(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await passarSegundoFator(db, await atorDoCargo(db, "dono"));
  await salvarRegrasDoClube(db, socio, REGRAS);
  cat = (await salvarCategoria(db, socio, { nome: `Totem pontos ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa pontos ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDoWorker = new ProvedorPixSimulado(worker);
});

const zerarCodigos = () => sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%' OR chave LIKE 'totem_conta:%'`.execute(db);

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await zerarCodigos();
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await processarDevolucoesOnline(db, { pix, cartao: null }, { porVolta: 10_000 });
  if (socio) {
    await zerarCodigos();
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false });
  }
  for (const b of [app, worker, loja, totemDb]) await b?.destroy();
  await db?.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
async function erroDoBanco(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("era esperada uma recusa do banco e a gravação foi aceita");
}

type Totem = TotemNoServidor & { token: string; ref: string };
/** Um totem cadastrado e pareado pelo caminho de verdade (a gestão gera o código; o aparelho troca pelo token). */
async function novoTotem(): Promise<Totem> {
  await zerarCodigos();
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${r.totem.id}`.execute(db)).rows[0]!.ref;
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token), ref };
}

/** Uma conta da loja logada num celular (dados fictícios); `clube`: entra no Clube. */
async function novaConta({ clube = true, nomeDaConta = `Joana Pereira ${s}`, alergias = null as { alergenicos: string[]; outra: boolean } | null } = {}) {
  const email = `pontos.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: nomeDaConta, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  if (clube)
    await entrarNoClube(
      loja,
      r.segredo,
      {
        cpf: cpfFicticio(),
        nascimento: "1991-04-12",
        cep: "36010-010",
        endereco: { ...ENDERECO, complemento: complementoDeTeste() },
        ...(alergias ? { alergias } : {}),
        aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(alergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
      },
      { ip: `198.51.100.${++n % 250}` },
    );
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;

/** O totem pede o QR, o celular conecta e (por padrão) a pessoa toca "Sou eu" no totem (H78). */
async function conectar(t: Totem, c: Conta, { confirmar = true } = {}) {
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: ip() });
  if (confirmar) await confirmarContaNoTotem(totemDb, t.token);
}

/** Alguém da equipe com a conta ligada (vínculo de funcionário); `deTurno`: entrou na gestão (em serviço). */
async function funcionarioDaConta(c: Conta, { deTurno }: { deTurno: boolean }) {
  const login = `totem.pontos.${s}.${++n}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func Totem ${s} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
  const func = await atorDoCargo(db, "atendente", login);
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${c.contaId}, ${func.usuarioId})`.execute(trx);
  });
  if (!deTurno) await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
  return Object.assign(func, { login });
}

/** Ingrediente com `emUso` g e um prato de R$ 25,00 na loja que gasta 1 g. */
async function base(emUso: string) {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2590, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return { carne, prato: prato.id };
}
const corpo = (prato: number, quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `totem-${randomUUID()}`,
  modo: "aqui",
  itens: [{ produtoId: prato, quantidade }],
  totalVistoCentavos: 2590 * quantidade,
  ...extra,
});
const revisar = (t: Totem, prato: number, quantidade = 1) => revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: prato, quantidade }] }, { pix: pixDoTotem });

/** O que o pedido do totem gravou da conta (lido como dono: o papel do totem não lê). */
async function doPedido(cobrancaId: number) {
  return (
    await sql<{ loja_pedido_id: number; pedido_id: number; conta_id: number | null; clube_pontos: number; versao: number | null; conexao: string | null; txid: string | null }>`
      SELECT o.id AS loja_pedido_id, o.pedido_id, o.conta_id, o.clube_pontos, o.clube_pontos_versao_id AS versao, o.totem_conexao_id AS conexao, lp.txid
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
async function movimentos(lojaPedidoId: number) {
  return (
    await sql<{ tipo: string; pontos: number }>`SELECT tipo, pontos FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId} AND tipo IN ('ganho', 'estorno') ORDER BY id`.execute(db)
  ).rows;
}
const bancoPaga = async (txid: string) => {
  const { aviso } = await pix.pagar(txid);
  return (banco: Banco = app) => tratarAvisoPix(banco, pix, aviso);
};
/** As duas leituras podem cair em minutos vizinhos: o dia tem de ser o mesmo e a hora, no formato "HH:MM". */
function semMinuto<T extends { momento: { dia: number; hora: string } | null }>(e: T) {
  expect(e.momento?.hora).toMatch(/^[0-2][0-9]:[0-5][0-9]$/);
  return { ...e, momento: e.momento ? { dia: e.momento.dia } : null };
}
const versaoVigente = async () => (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;

describe("a regra única: as duas leituras das entradas e a escolha pura (plano, seção A, item 1)", () => {
  it("o totem lê as mesmas entradas que a leitura com cadastro, e a escolha pura dá o mesmo que descontoDaConta (sem convênio)", async () => {
    const t = await novoTotem();
    const carrinho = { itens: [{ indice: 0, categoriaId: cat, quantidade: 2, unitarioCentavos: 2590 }], subtotalCentavos: 5180, taxaCentavos: 0 };
    const casos: { rotulo: string; conta: () => Promise<Conta> }[] = [
      { rotulo: "membro do Clube", conta: () => novaConta() },
      { rotulo: "sem Clube", conta: () => novaConta({ clube: false }) },
      {
        rotulo: "funcionário fora do serviço e membro (vale o maior)",
        conta: async () => {
          const c = await novaConta();
          await funcionarioDaConta(c, { deTurno: false });
          return c;
        },
      },
      {
        rotulo: "funcionário com a chave \"não\"",
        conta: async () => {
          const c = await novaConta();
          const f = await funcionarioDaConta(c, { deTurno: false });
          await mudarChaveDoDesconto(db, dono, f.usuarioId, { ligado: false });
          return c;
        },
      },
      {
        rotulo: "funcionário em serviço",
        conta: async () => {
          const c = await novaConta();
          await funcionarioDaConta(c, { deTurno: true });
          return c;
        },
      },
    ];
    for (const caso of casos) {
      const c = await caso.conta();
      await conectar(t, c);
      const noTotem = await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false });
      expect(noTotem, caso.rotulo).not.toBeNull();
      const { conexaoId, ...entradasDoTotem } = noTotem!;
      expect(conexaoId).toMatch(/^[1-9][0-9]*$/);
      const comCadastro = await entradasDaConta(db, t.unidadeId, c.contaId, { emServico: true });
      expect(semMinuto(entradasDoTotem), caso.rotulo).toEqual(semMinuto(comCadastro));
      const puro = escolherDescontoDaConta(comCadastro, carrinho);
      const antigo = await descontoDaConta(db, t.unidadeId, c.contaId, carrinho, { convenio: false });
      expect(puro.avisos, caso.rotulo).toEqual(antigo.avisos);
      expect(puro.desconto, caso.rotulo).toEqual(antigo.desconto ? { tipo: antigo.desconto.tipo, texto: antigo.desconto.texto, centavos: antigo.desconto.centavos, ...(antigo.desconto.clube ? { clube: antigo.desconto.clube } : {}) } : null);
      await desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" });
    }
  });

  it("categorias desativadas saem do Clube nas duas leituras, e fora do horário do desconto as duas avisam igual", async () => {
    const t = await novoTotem();
    const outra = (await salvarCategoria(db, socio, { nome: `Totem desativada ${s}` })).id;
    const SO_UMA_HORA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "janela", inicio: "03:00", fim: "03:01" }));
    try {
      // A versão guarda as duas; a categoria desativada DEPOIS sai sozinha do Clube (revisão do PR 365, item 7).
      await salvarRegrasDoClube(db, socio, { ...REGRAS, todasAsCategorias: false, categorias: [cat, outra], horarios: SO_UMA_HORA });
      await sql`UPDATE categoria SET ativo = false WHERE id = ${outra}`.execute(db);
      const c = await novaConta();
      await conectar(t, c);
      const { conexaoId: _c, ...noTotem } = (await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false }))!;
      void _c;
      const comCadastro = await entradasDaConta(db, t.unidadeId, c.contaId, { emServico: true });
      expect(semMinuto(noTotem)).toEqual(semMinuto(comCadastro));
      expect(noTotem.regras!.categorias).toEqual([cat]);
      const carrinho = { itens: [{ indice: 0, categoriaId: cat, quantidade: 1, unitarioCentavos: 2590 }], subtotalCentavos: 2590, taxaCentavos: 0 };
      const antigo = await descontoDaConta(db, t.unidadeId, c.contaId, carrinho, { convenio: false });
      expect(escolherDescontoDaConta(noTotem, carrinho).avisos).toEqual(antigo.avisos);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });
});

describe("a leitura do totem só com a conexão aberta e confirmada (H78)", () => {
  it("antes do \"Sou eu\", depois de Sair, no celular desconectado e com o token de outro totem: nada; o Revisar só mostra a conta confirmada", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const outro = await novoTotem();
    const c = await novaConta();
    expect(await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false })).toBeNull();
    expect((await revisar(t, b.prato)).conta).toBeNull();
    await conectar(t, c, { confirmar: false });
    expect((await situacaoDaContaNoTotem(totemDb, t.token, null)).estado).toBe("confirmar");
    expect(await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false })).toBeNull();
    expect((await revisar(t, b.prato)).conta).toBeNull();
    await confirmarContaNoTotem(totemDb, t.token);
    expect((await revisar(t, b.prato, 2)).conta).toMatchObject({ pontos: 51 });
    expect(await entradasDaContaNoTotem(totemDb, outro.tokenResumo, { travar: false })).toBeNull();
    expect((await revisar(outro, b.prato)).conta).toBeNull();
    await desconectarDoTotemPeloCelular(loja, c.segredo);
    expect(await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false })).toBeNull();
    // A conexão com o totem 90 s sem perguntar (desligou, travou) também não vale, mesmo antes da arrumação gravar o fim.
    await conectar(t, c);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE totem_conta_conexao SET visto_em = now() - interval '91 seconds', conectada_em = now() - interval '92 seconds',
        confirmada_em = now() - interval '91 seconds', expira_em = now() - interval '92 seconds' + interval '30 minutes'
        WHERE totem_id = ${t.id} AND encerrada_em IS NULL`.execute(trx);
    });
    expect(await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false })).toBeNull();
  });

  it("o papel do totem não lê conta, Clube, conexões nem o número da conta do pedido; e não grava a conta direto", async () => {
    for (const consulta of [
      sql`SELECT conta_id FROM loja_pedido LIMIT 1`,
      sql`SELECT * FROM totem_conta_conexao LIMIT 1`,
      sql`SELECT * FROM clube_ponto_movimento LIMIT 1`,
      sql`SELECT * FROM clube_membro LIMIT 1`,
      sql`SELECT * FROM cliente_funcionario LIMIT 1`,
      sql`SELECT * FROM clube_regras_versao LIMIT 1`,
      sql`SELECT clube_conta_em_servico(1, 1)`,
      sql`SELECT * FROM loja_funcionario_da_conta(1)`,
      sql`SELECT totem_conta_conexao_vale(NULL::totem_conta_conexao, now())`,
      sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id, conta_id)
        VALUES (1, 'x', 'retirada', 1, 0, 0, 1, 'totem', 1, 1)`,
    ])
      expect(await erroDoBanco(consulta.execute(totemDb))).toMatch(negado);
    // A gestão e o worker não leem as entradas do totem.
    for (const b of [app, worker]) expect(await erroDoBanco(sql`SELECT * FROM totem_conta_entradas('x', false)`.execute(b))).toMatch(negado);
    // Com as travas, só em READ COMMITTED (a releitura depois das travas).
    const t = await novoTotem();
    expect(
      await erroDoBanco(
        totemDb.transaction().setIsolationLevel("repeatable read").execute((trx) => sql`SELECT * FROM totem_conta_entradas(${t.tokenResumo}, true)`.execute(trx)),
      ),
    ).toMatch(/READ COMMITTED/);
  });
});

describe("os pontos: calculados no Pagar, ganhos UMA vez no Pago com a cozinha, estornados no cancelamento (H14; 0094)", () => {
  it("Pagar grava a conta (pelo banco, da conexão) e os pontos; só o Pago com a cozinha dá o ganho; aviso repetido e o worker não dão de novo", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const rev = await revisar(t, b.prato, 2);
    expect(rev).toMatchObject({ totalCentavos: 5180, podePagar: true, conta: { pontos: 51 } });
    const cob = await pagarNoTotem(totemDb, t, corpo(b.prato, 2, { comConta: true }), pixDoTotem);
    const p = await doPedido(cob.cobrancaId);
    expect(p).toMatchObject({ conta_id: c.contaId, clube_pontos: 51, versao: await versaoVigente() });
    expect(p.conexao).toMatch(/^[1-9][0-9]*$/);
    // Esperando o Pix: nenhum ponto.
    expect(await movimentos(p.loja_pedido_id)).toEqual([]);
    const tratar = await bancoPaga(p.txid!);
    expect((await tratar()).resultados).toEqual(["pago"]);
    expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 51 }]);
    // Aviso repetido (gestão), o worker conferindo e o aviso de novo: nada novo.
    await tratar();
    await conferirPagamentosOnline(worker, pixDoWorker, AGORA_NO_WORKER);
    await tratar();
    expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 51 }]);
    // O totem vê os pontos novos da conta (H15, H76).
    expect(await situacaoDaContaNoTotem(totemDb, t.token, null)).toMatchObject({ estado: "conectado", conta: { pontos: 51 } });
    expect((await situacaoNoTotem(totemDb, t, cob.cobrancaId)).estado).toBe("pago");
  });

  it("em sequência: a Ana paga com a conta, toca Sair, a Bia entra e paga; cada pedido dá os pontos à conta que o fez (revisão do PR 639, L5)", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const ana = await novaConta();
    const bia = await novaConta({ nomeDaConta: `Bia Souza ${s}` });
    await conectar(t, ana);
    const daAna = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
    // A Ana sai com o Pix dela ainda aberto (Sair não fecha o Pix: item 5 da lista "Para o T3a, da faxina").
    await desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" });
    expect(await situacaoDaContaNoTotem(totemDb, t.token, null)).toMatchObject({ estado: "livre" });
    await conectar(t, bia);
    const daBia = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 2, { comConta: true }), pixDoTotem)).cobrancaId);
    expect([daAna.conta_id, daBia.conta_id]).toEqual([ana.contaId, bia.contaId]);
    // A Bia paga primeiro; depois alguém paga o QR da Ana: cada ganho na conta do próprio pedido.
    await (await bancoPaga(daBia.txid!))();
    await (await bancoPaga(daAna.txid!))();
    const ganhos = async (lojaPedidoId: number) =>
      (await sql<{ conta: number; pontos: number }>`SELECT conta_id AS conta, pontos FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId} AND tipo = 'ganho'`.execute(db)).rows;
    expect(await ganhos(daAna.loja_pedido_id)).toEqual([{ conta: ana.contaId, pontos: 25 }]);
    expect(await ganhos(daBia.loja_pedido_id)).toEqual([{ conta: bia.contaId, pontos: 51 }]);
  });

  it("o aviso do Pix e a conferência do worker ao mesmo tempo, várias vezes: um ganho só, sem impasse", async () => {
    const b = await base("20");
    for (let i = 0; i < 4; i++) {
      const t = await novoTotem();
      const c = await novaConta();
      await conectar(t, c);
      const cob = await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem);
      const p = await doPedido(cob.cobrancaId);
      const tratar = await bancoPaga(p.txid!);
      const r = await Promise.allSettled([tratar(), conferirPagamentosOnline(worker, pixDoWorker, AGORA_NO_WORKER), tratar(), conferirPagamentosOnline(worker, pixDoWorker, AGORA_NO_WORKER)]);
      expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
      expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 25 }]);
    }
  });

  it("o cancelamento do pedido pago (gerência) estorna os pontos uma vez; o cancelamento repetido não estorna de novo", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const cob = await pagarNoTotem(totemDb, t, corpo(b.prato, 3, { comConta: true }), pixDoTotem);
    const p = await doPedido(cob.cobrancaId);
    await (await bancoPaga(p.txid!))();
    expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 77 }]);
    const chave = `cancela-${randomUUID()}`;
    const cancelar = () => cancelarPedidoOnlinePago(app, socio, { pedidoId: p.pedido_id, motivo: "Cliente desistiu no balcão", materialServe: true, chave }, { pix, cartao: null });
    await cancelar();
    await cancelar();
    expect(await movimentos(p.loja_pedido_id)).toEqual([
      { tipo: "ganho", pontos: 77 },
      { tipo: "estorno", pontos: -77 },
    ]);
  });

  it("o Pix vencido ou cancelado no totem não dá ponto nenhum; o pago que não foi para a cozinha (devolução) também não", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const cob = await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem);
    const p = await doPedido(cob.cobrancaId);
    await conferirPagamentosOnline(worker, pixDoWorker, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } });
    // Pago depois de vencer: não vai para a cozinha (devolução automática), nenhum ganho.
    await (await bancoPaga(p.txid!))();
    expect(await movimentos(p.loja_pedido_id)).toEqual([]);
  });

  it("funcionário em serviço: o Revisar mostra 0 pontos, o Pagar grava 0 e o Pago não dá ganho; fora do serviço, ganha", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    const func = await funcionarioDaConta(c, { deTurno: true });
    await conectar(t, c);
    expect((await revisar(t, b.prato, 2)).conta).toMatchObject({ pontos: 0 });
    const cob = await pagarNoTotem(totemDb, t, corpo(b.prato, 2, { comConta: true }), pixDoTotem);
    const p = await doPedido(cob.cobrancaId);
    expect(p).toMatchObject({ conta_id: c.contaId, clube_pontos: 0, versao: null });
    await (await bancoPaga(p.txid!))();
    expect(await movimentos(p.loja_pedido_id)).toEqual([]);
    // Saiu da gestão (fora do serviço): o próximo pedido ganha.
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
    expect((await revisar(t, b.prato)).conta).toMatchObject({ pontos: 25 });
    const cob2 = await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem);
    const p2 = await doPedido(cob2.cobrancaId);
    await (await bancoPaga(p2.txid!))();
    expect(await movimentos(p2.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 25 }]);
  });

  it("H110: o membro com alergia registrada no Clube: a cozinha recebe o alerta de alergia no pedido do totem (todos os itens dele)", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta({ alergias: { alergenicos: ["gluten"], outra: false } });
    await conectar(t, c);
    const p = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
    await (await bancoPaga(p.txid!))();
    const itens = (await sql<{ id: string }>`SELECT ti.id FROM producao_ticket_item ti JOIN producao_ticket k ON k.id = ti.ticket_id JOIN pedido_rodada r ON r.id = k.rodada_id
      WHERE r.pedido_id = ${p.pedido_id}`.execute(db)).rows.map((x) => x.id);
    expect(itens.length).toBe(1);
    const alertas = (await sql<{ nomes: string[]; outra: boolean }>`SELECT nomes, outra FROM producao_alertas_de_alergia(${itens}::bigint[])`.execute(app)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.nomes.join(" ").toLowerCase()).toMatch(/gl[uú]ten/);
  });

  it("conta sem Clube: o pedido leva a conta e nenhum ponto", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta({ clube: false });
    await conectar(t, c);
    expect((await revisar(t, b.prato)).conta).toMatchObject({ pontos: 0 });
    const p = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
    expect(p).toMatchObject({ conta_id: c.contaId, clube_pontos: 0, versao: null });
    await (await bancoPaga(p.txid!))();
    expect(await movimentos(p.loja_pedido_id)).toEqual([]);
  });

  it("sem teto diário de pontos; acima de 3 pedidos do totem com pontos no dia, os sócios recebem UM alerta por conta", async () => {
    const b = await base("20");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const alertas = async () =>
      (await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'clube_totem_muitos_pedidos' AND dados ->> 'contaId' = ${String(c.contaId)}`.execute(db)).rows;
    for (let i = 1; i <= 5; i++) {
      const p = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
      await (await bancoPaga(p.txid!))();
      expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 25 }]);
      expect((await alertas()).length, `depois do pedido ${i}`).toBe(i <= 3 ? 0 : 1);
    }
    const [a] = await alertas();
    expect(a!.texto).toContain(`conta nº ${c.contaId}`);
    expect(a!.texto).not.toContain("Joana");
    // Os cargos do banco são os que veem os membros do Clube (mudou um, mude o outro), e a central leva à lista de membros.
    expect([...a!.para].sort()).toEqual(CARGOS.filter((x) => pode(x, "clube.ver_membros")).sort());
    expect(destinoDoAviso("dono", "clube_totem_muitos_pedidos", "alerta", {}).destino).toMatchObject({ caminho: "/clube/membros" });
    expect(destinoDoAviso("gerente", "clube_totem_muitos_pedidos", "alerta", {})).toEqual({ visivel: false, destino: null });
  });
});

describe("a tela e o servidor concordam sobre a conta (H102)", () => {
  it("a tela com conta e o servidor sem; a tela sem conta e o servidor com; a conexão sem o \"Sou eu\" não conta", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    expect((await erroDe(pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem))).message).toBe(CONTA_SAIU_DO_TOTEM);
    await conectar(t, c, { confirmar: false });
    // Sem o "Sou eu": é como se não houvesse conta (o pedido sai sem ela).
    const semConta = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1), pixDoTotem)).cobrancaId);
    expect(semConta).toMatchObject({ conta_id: null, clube_pontos: 0, conexao: null });
    await confirmarContaNoTotem(totemDb, t.token);
    expect((await erroDe(pagarNoTotem(totemDb, t, corpo(b.prato, 1), pixDoTotem))).message).toBe(CONTA_ENTROU_NO_TOTEM);
    // Nada ficou preso: o pedido recusado não reservou estoque (a transação voltou).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id = ${t.id}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("travas na ordem do plano: sem impasse (40P01) com a conexão mexendo durante o Pagar", () => {
  it("Pagar com conta x Desconectar no celular x situação no totem x Sair x a conta indo para outro totem x a confirmação de outro pedido da conta", async () => {
    const b = await base("60");
    for (let rodada = 0; rodada < 6; rodada++) {
      const t = await novoTotem();
      const outro = await novoTotem();
      const c = await novaConta();
      await conectar(t, c);
      // Um pedido da conta esperando o Pix, que será confirmado no meio do Pagar seguinte.
      const anterior = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
      const tratar = await bancoPaga(anterior.txid!);
      const qrDoOutro = await qrDaContaNoTotem(totemDb, outro.token);
      const mexer = [
        () => desconectarDoTotemPeloCelular(loja, c.segredo),
        () => situacaoDaContaNoTotem(totemDb, t.token, null),
        () => desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" }),
        () => conectarContaAoTotem(loja, c.segredo, { codigo: qrDoOutro.codigo, totemRef: outro.ref }, { ip: ip() }),
        () => conferirPagamentosOnline(worker, pixDoWorker, AGORA_NO_WORKER),
      ];
      const r = await Promise.allSettled([pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem), tratar(), mexer[rodada % mexer.length]!(), situacaoDaContaNoTotem(totemDb, t.token, null)]);
      const pagar = r[0]!;
      // O Pagar ou passa com a conta, ou é recusado com a frase de sempre (a conexão acabou antes dele); nunca impasse.
      if (pagar.status === "fulfilled") expect((await doPedido(pagar.value.cobrancaId)).conta_id).toBe(c.contaId);
      else expect((pagar.reason as Error).message, `rodada ${rodada}`).toBe(CONTA_SAIU_DO_TOTEM);
      for (const x of r.slice(1)) expect(x.status === "rejected" ? String((x as PromiseRejectedResult).reason) : "ok", `rodada ${rodada}`).toBe("ok");
      expect(await movimentos(anterior.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 25 }]);
      // Os pedidos esperando o Pix desta rodada saem (o estoque volta), para a próxima.
      await conferirPagamentosOnline(worker, pixDoWorker, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } });
    }
  });
});

describe("a senha do dia com o Clube da MESMA conta (0155, revisão do PR 624, B1): sem impasse (40P01)", () => {
  /**
   * Na confirmação do totem, a rodada vira 'enviada' antes de a cobrança virar 'pago'; os adiados disparam na ordem dos
   * eventos: os da rodada (o da senha do balcão, 0155, por último) e depois os da cobrança (os pontos do Clube, que pegam
   * clube_pontos:<conta>, e depois a senha do totem). Se o gatilho da rodada desse a senha ao totem, o totem pegaria o contador e
   * DEPOIS o Clube, enquanto a confirmação do app de retirada da mesma conta pega o Clube e depois o contador: impasse. Aqui a
   * outra transação faz o mesmo que a confirmação do app: segura a trava da conta e, depois, o contador (pelo envio de verdade de
   * um pedido do balcão, com o gatilho dele disparado na hora), enquanto o totem da mesma conta confirma.
   */
  it("o totem da conta com pontos confirma enquanto outra transação segura a trava da conta e depois pega o contador", async () => {
    const b = await base("10");
    const atendente = await atorDoCargo(db, "atendente");
    const cafe = (await salvarProduto(db, socio, { nome: nome("Café"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
    for (let rodada = 0; rodada < 3; rodada++) {
      const t = await novoTotem();
      const c = await novaConta();
      await conectar(t, c);
      const p = await doPedido((await pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
      expect(p).toMatchObject({ conta_id: c.contaId, clube_pontos: 25 });
      const tratar = await bancoPaga(p.txid!);
      const balcao = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Balcão" })).pedidoId;
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId: balcao, produtoId: cafe, quantidade: 1 });
      let segura = false;
      const esperandoAConta = async () =>
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid::bigint = (hashtext(${`clube_pontos:${c.contaId}`})::bigint & 4294967295)`.execute(db))
          .rows[0]!.n > 0;
      const r = await Promise.allSettled([
        db.transaction().execute(async (trx) => {
          await sql`SELECT pg_advisory_xact_lock(hashtext(${`clube_pontos:${c.contaId}`}))`.execute(trx);
          segura = true;
          // Espera o totem chegar na trava da conta (no COMMIT dele, pelos pontos), e só então pega o contador.
          for (let i = 0; i < 200 && !(await esperandoAConta()); i++) await new Promise((ok) => setTimeout(ok, 20));
          await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: atendente.unidadeId! }, { pedidoId: balcao, rodadaId }, null);
          await sql`SET CONSTRAINTS ultima_trava_senha_do_balcao IMMEDIATE`.execute(trx);
        }),
        (async () => {
          while (!segura) await new Promise((ok) => setTimeout(ok, 10));
          return tratar();
        })(),
      ]);
      expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason)), `rodada ${rodada}`).toEqual([]);
      expect((r[1] as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados).toEqual(["pago"]);
      expect(await movimentos(p.loja_pedido_id)).toEqual([{ tipo: "ganho", pontos: 25 }]);
      // Os dois com senha, seguidas: o balcão (que pegou o contador primeiro) e o totem.
      const s = (await sql<{ pedido_id: number; numero: number }>`SELECT pedido_id, numero FROM pedido_senha WHERE pedido_id IN (${balcao}, ${p.pedido_id}) ORDER BY numero`.execute(db)).rows;
      expect(s.map((x) => x.pedido_id)).toEqual([balcao, p.pedido_id]);
      expect(s[1]!.numero).toBe(s[0]!.numero + 1);
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${balcao}, 'cancelado', ${socio.usuarioId})`.execute(db);
    }
  }, 120_000);
});

describe("o banco recusa o servidor do totem adulterado (sabotagens no banco)", () => {
  /**
   * Monta um pedido do totem direto (sem o domínio, como um servidor do totem adulterado), NO PAPEL DO TOTEM (`erp_totem`; revisão
   * do PR 538, B2), e grava o loja_pedido com o que for pedido e a cobrança. `banco: db` (o dono) só para conferir a defesa do
   * banco no que o papel do totem nem consegue mandar (a conta). Desfaz sempre no fim (aceito: "aceito"; recusado: a mensagem).
   */
  async function gravarDireto(
    t: Totem,
    prato: number,
    extra: { conexao?: string | null; conta?: number | null; pontos?: number; versao?: number | null },
    banco: Banco = totemDb,
  ) {
    const ACEITO = "aceito";
    try {
      await banco.transaction().execute(async (trx) => {
        const ator = await atorDoTotemTecnico(trx, t.unidadeId);
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const linha = await travarPedido(trx, ator, p);
        const r = await inserirItem(trx, t.unidadeId, linha, { pedidoId: p, produtoId: prato, quantidade: 1 }, { usuarioId: ator.usuarioId });
        const preco = await calcularPrecoDoItem(trx, prato, "loja", {});
        await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
        // A conta só entra na lista quando mandada (o papel do totem não tem o INSERT dela: a lista já seria recusada).
        const lp = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id,
            totem_conexao_id, clube_pontos, clube_pontos_versao_id${extra.conta !== undefined ? sql`, conta_id` : sql``})
          VALUES (${p}, ${`totem-${randomUUID()}`}, 'retirada', ${preco.unitarioCentavos}, 0, 0, ${preco.unitarioCentavos}, 'totem', ${t.id},
            ${extra.conexao ?? null}::bigint, ${extra.pontos ?? 0}, ${extra.versao ?? null}::int${extra.conta !== undefined ? sql`, ${extra.conta}::int` : sql``}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lp}, 'pix', 'simulador', ${preco.unitarioCentavos})`.execute(trx);
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
        throw new Error(ACEITO);
      });
    } catch (e) {
      return (e as Error).message;
    }
    return "?";
  }
  const conexaoAberta = async (t: Totem) =>
    (await sql<{ id: string }>`SELECT id FROM totem_conta_conexao WHERE totem_id = ${t.id} AND encerrada_em IS NULL`.execute(db)).rows[0]?.id ?? null;
  const ultimaConexao = async (t: Totem) => (await sql<{ id: string }>`SELECT id FROM totem_conta_conexao WHERE totem_id = ${t.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;

  it("conta sem conexão, conexão sem \"Sou eu\", de outro totem, encerrada ou com outra conta: recusado; a certa passa e a conta vem dela", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const outro = await novoTotem();
    const c = await novaConta();
    const intrusa = await novaConta();
    const v = await versaoVigente();
    const SO_PELA_CONEXAO = /só entra no pedido do totem/;
    // A conta sem a conexão: o papel do totem nem consegue mandar a conta; e o banco recusa mesmo de quem consegue (o dono).
    expect(await gravarDireto(t, b.prato, { conta: c.contaId, pontos: 25, versao: v })).toMatch(negado);
    expect(await gravarDireto(t, b.prato, { conta: c.contaId, pontos: 25, versao: v }, db)).toMatch(SO_PELA_CONEXAO);
    // Conexão sem o "Sou eu".
    await conectar(t, c, { confirmar: false });
    expect(await gravarDireto(t, b.prato, { conexao: await conexaoAberta(t), pontos: 25, versao: v })).toMatch(SO_PELA_CONEXAO);
    await confirmarContaNoTotem(totemDb, t.token);
    const certa = (await conexaoAberta(t))!;
    // A conexão de outro totem; a certa com a conta de outra pessoa.
    expect(await gravarDireto(outro, b.prato, { conexao: certa, pontos: 25, versao: v })).toMatch(SO_PELA_CONEXAO);
    expect(await gravarDireto(t, b.prato, { conexao: certa, conta: intrusa.contaId, pontos: 25, versao: v })).toMatch(negado);
    expect(await gravarDireto(t, b.prato, { conexao: certa, conta: intrusa.contaId, pontos: 25, versao: v }, db)).toMatch(SO_PELA_CONEXAO);
    // A certa: aceita (a conta vem da conexão, mesmo sem mandar).
    expect(await gravarDireto(t, b.prato, { conexao: certa, pontos: 25, versao: v })).toBe("aceito");
    // Os pontos errados (a mais, a menos, sem versão, zero com pontos esperados): recusados, exatos no totem.
    for (const errado of [{ pontos: 26, versao: v }, { pontos: 24, versao: v }, { pontos: 25, versao: null }, { pontos: 0, versao: null }])
      expect(await gravarDireto(t, b.prato, { conexao: certa, ...errado })).toMatch(/Pontos do Clube que não conferem/);
    // Desconto sem a conexão e sem a autorização do celular: recusado (parte 2b, migração 0151).
    expect(
      await erroDoBanco(
        sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos, ponto_de_venda, totem_id)
          VALUES (1, ${`totem-${randomUUID()}`}, 'retirada', 100, 0, 10, 'funcionario', 90, 'totem', ${t.id})`.execute(db),
      ),
    ).toMatch(/loja_pedido_do_totem|desconto|check/i);
    // Encerrada: recusada.
    await desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" });
    expect(await gravarDireto(t, b.prato, { conexao: await ultimaConexao(t), pontos: 25, versao: v })).toMatch(SO_PELA_CONEXAO);
    // A conexão no pedido online: recusada.
    expect(
      await erroDoBanco(
        sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, totem_conexao_id)
          VALUES (1, ${`online-${randomUUID()}`}, 'retirada', 100, 0, 0, 100, ${certa}::bigint)`.execute(db),
      ),
    ).toMatch(/loja_pedido_conexao_so_no_totem/);
  });

  it("B1 (revisão do PR 538): a sessão da conta encerrada e a conexão vencida (30 min): a leitura não responde e o banco recusa", async () => {
    const b = await base("10");
    const v = await versaoVigente();
    const SO_PELA_CONEXAO = /só entra no pedido do totem/;
    const semGatilhos = (q: ReturnType<typeof sql>) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await q.execute(trx);
      });
    // A sessão da conta (o login no celular) acaba e ninguém arrumou a conexão ainda: só a regra da conexão que vale protege.
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const cx = (await conexaoAberta(t))!;
    expect(await gravarDireto(t, b.prato, { conexao: cx, pontos: 25, versao: v })).toBe("aceito");
    await semGatilhos(sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${c.contaId} AND encerrada_em IS NULL`);
    expect(await conexaoAberta(t)).toBe(cx);
    expect(await entradasDaContaNoTotem(totemDb, t.tokenResumo, { travar: false })).toBeNull();
    expect(await gravarDireto(t, b.prato, { conexao: cx, pontos: 25, versao: v })).toMatch(SO_PELA_CONEXAO);
    // A conexão passou dos 30 minutos (o totem seguiu perguntando, mas ninguém arrumou): recusada.
    const t2 = await novoTotem();
    const c2 = await novaConta();
    await conectar(t2, c2);
    const cx2 = (await conexaoAberta(t2))!;
    expect(await gravarDireto(t2, b.prato, { conexao: cx2, pontos: 25, versao: v })).toBe("aceito");
    await semGatilhos(sql`UPDATE totem_conta_conexao SET conectada_em = now() - interval '31 minutes', expira_em = now() - interval '1 minute',
      confirmada_em = now() - interval '30 minutes', visto_em = now() WHERE id = ${cx2}::bigint`);
    expect(await entradasDaContaNoTotem(totemDb, t2.tokenResumo, { travar: false })).toBeNull();
    expect(await gravarDireto(t2, b.prato, { conexao: cx2, pontos: 25, versao: v })).toMatch(SO_PELA_CONEXAO);
  });
});

describe("B4 (revisão do PR 538): a conta muda no meio do Pagar, e a pessoa vê a frase do que fazer", () => {
  /** Segura o "Pagar" na trava do estoque (depois das travas da conta), faz `mexer` e solta. Devolve o erro do "Pagar" (ou nulo). */
  async function noMeioDoPagar(carne: number, pagar: () => Promise<unknown>, mexer: () => Promise<unknown>) {
    let soltar!: () => void;
    const solto = new Promise<void>((r) => (soltar = r));
    let travou!: () => void;
    const travado = new Promise<void>((r) => (travou = r));
    const trava = db.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM estoque_item WHERE ingrediente_id = ${carne} FOR UPDATE`.execute(trx);
      travou();
      await solto;
    });
    await travado;
    const p = pagar().then(
      () => null,
      (e: unknown) => e,
    );
    let parado = false;
    for (let i = 0; i < 200 && !parado; i++) {
      parado = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF e%'`.execute(db)).rows[0]!.n > 0;
      if (!parado) await new Promise((r) => setTimeout(r, 25));
    }
    expect(parado, "o Pagar parou na trava do estoque").toBe(true);
    await mexer();
    soltar();
    await trava;
    return p;
  }

  it("a sessão da conta acaba no meio: \"Sua conta do app saiu do totem\"; a pessoa entra no turno no meio: \"Os pontos mudaram\"; nada gravado", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const e1 = await noMeioDoPagar(
      b.carne,
      () => pagarNoTotem(totemDb, t, corpo(b.prato, 1, { comConta: true }), pixDoTotem),
      () =>
        db.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${c.contaId} AND encerrada_em IS NULL`.execute(trx);
        }),
    );
    expect(e1).toBeInstanceOf(ErroDeRegra);
    expect((e1 as ErroDeRegra).message).toBe(CONTA_SAIU_DO_TOTEM);
    // Entrou no turno no meio (o código calculou os pontos fora do serviço; o banco vê em serviço).
    const t2 = await novoTotem();
    const c2 = await novaConta();
    const func = await funcionarioDaConta(c2, { deTurno: false });
    await conectar(t2, c2);
    expect((await revisar(t2, b.prato)).conta).toMatchObject({ pontos: 25 });
    const e2 = await noMeioDoPagar(
      b.carne,
      () => pagarNoTotem(totemDb, t2, corpo(b.prato, 1, { comConta: true }), pixDoTotem),
      () => atorDoCargo(db, "atendente", func.login),
    );
    expect(e2).toBeInstanceOf(ErroDeRegra);
    expect((e2 as ErroDeRegra).message).toBe(CONTA_MUDOU_NO_TOTEM);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id IN (${t.id}, ${t2.id})`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("o presente de boas-vindas no totem (revisão do PR 538, M1; decisão de 26/12, item 2)", () => {
  beforeAll(async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: 30, validadeDias: 30 });
  });
  afterAll(async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
  });
  const presentes = async (contaId: number) =>
    (
      await sql<{ pedido: number; pontos: number }>`SELECT loja_pedido_id AS pedido, pontos FROM clube_ponto_movimento
        WHERE conta_id = ${contaId} AND tipo = 'presente' AND presente = 'boas_vindas' ORDER BY id`.execute(db)
    ).rows;
  const pagarEConfirmar = async (t: Totem, prato: number) => {
    const p = await doPedido((await pagarNoTotem(totemDb, t, corpo(prato, 1, { comConta: true }), pixDoTotem)).cobrancaId);
    await (await bancoPaga(p.txid!))();
    return p;
  };

  it("fora do serviço: o presente no 1º pedido pago do totem; no 2º, não", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const p1 = await pagarEConfirmar(t, b.prato);
    expect(await presentes(c.contaId)).toEqual([{ pedido: p1.loja_pedido_id, pontos: 30 }]);
    await pagarEConfirmar(t, b.prato);
    expect(await presentes(c.contaId)).toEqual([{ pedido: p1.loja_pedido_id, pontos: 30 }]);
  });

  it("em serviço: nem pontos nem presente, e o pedido não conta como o primeiro; fora do serviço, depois, o presente sai", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    const func = await funcionarioDaConta(c, { deTurno: true });
    await conectar(t, c);
    const emServico = await pagarEConfirmar(t, b.prato);
    expect((await sql<{ s: boolean }>`SELECT totem_em_servico AS s FROM loja_pedido WHERE id = ${emServico.loja_pedido_id}`.execute(db)).rows[0]!.s).toBe(true);
    expect(await movimentos(emServico.loja_pedido_id)).toEqual([]);
    expect(await presentes(c.contaId)).toEqual([]);
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
    const fora = await pagarEConfirmar(t, b.prato);
    expect((await sql<{ s: boolean }>`SELECT totem_em_servico AS s FROM loja_pedido WHERE id = ${fora.loja_pedido_id}`.execute(db)).rows[0]!.s).toBe(false);
    expect(await presentes(c.contaId)).toEqual([{ pedido: fora.loja_pedido_id, pontos: 30 }]);
    // A condição do presente de aniversário (0137: a conta tem pedido pago, encerrado como fechado) segue a mesma regra: o pedido
    // feito em serviço não conta; o de fora do serviço, conta. O fim "fechado" gravado direto (o Entregue tem os próprios testes).
    const fechar = (pedidoId: number) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', (SELECT id FROM usuario ORDER BY id LIMIT 1))`.execute(trx);
      });
    const temPedidoPago = async () => (await sql<{ s: boolean }>`SELECT clube_conta_tem_pedido_pago(${c.contaId}) AS s`.execute(db)).rows[0]!.s;
    await fechar(emServico.pedido_id);
    expect(await temPedidoPago()).toBe(false);
    await fechar(fora.pedido_id);
    expect(await temPedidoPago()).toBe(true);
  });
});
