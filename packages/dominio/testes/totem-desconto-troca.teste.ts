/**
 * Totem T3b parte 2b: o desconto da conta do app (funcionário ou Clube) e a troca de pontos no pedido do totem, com a
 * confirmação no celular da própria conta (os 2 dígitos que o totem mostra; decisão 0066, H13; decisões do responsável de
 * 25/12/2026; migração 0151; hipóteses H113 a H124). Contra o PostgreSQL de verdade e com os papéis de verdade: o totem como
 * `erp_totem`, o celular como `erp_loja`, a confirmação do Pix pela gestão (`erp_app`) e pelo worker (`erp_worker`). Cobre: o
 * desconto que vale (o maior, pela regra única) só com a confirmação; o celular que vê o que vai usar e digita os 2 dígitos; os
 * dígitos errados, a confirmação vencida, a conta que saiu do totem, os pontos que não dão, a troca em dobro, duas confirmações
 * ao mesmo tempo (sem 40P01), o servidor do totem adulterado (gravando como `erp_totem`), o funcionário em serviço (desconto de
 * funcionário sim; Clube e troca, não), os pontos tirados e devolvidos uma vez, e a conta do Pago (a nota) fechando com o
 * desconto e o prêmio. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  atorDoTotemTecnico,
  autorizarNoCelular,
  cadastrarTotem,
  calcularConta,
  calcularPrecoDoItem,
  cancelarNoTotem,
  CONFIRMACAO_JA_USADA,
  CONFIRMACAO_NAO_SERVE_NO_CELULAR,
  CONFIRMACAO_NAO_VALE,
  confirmacaoDoTotemNoCelular,
  CONFIRME_A_TROCA_NO_CELULAR,
  confirmarContaNoTotem,
  conectarContaAoTotem,
  conferirEstoque,
  conferirPagamentosOnline,
  CONTA_SAIU_DO_TOTEM,
  contaDaSessao,
  cpfFicticio,
  criarUsuario,
  desconectarDoTotemPeloCelular,
  descontoDaContaNosItens,
  digitosErrados,
  enviadorSimulado,
  entrarComCodigo,
  entrarNoClube,
  ErroDeRegra,
  hashToken,
  inserirItem,
  mudarChaveDoDesconto,
  NADA_PARA_CONFIRMAR,
  pagarNoTotem,
  parearTotem,
  pedirCodigoDeEntrada,
  pedirConfirmacaoNoTotem,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  qrDaContaNoTotem,
  registrarEntrada,
  revisarNoTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPremio,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SEM_TENTATIVAS_NO_CELULAR,
  SENHA_DE_TESTE,
  situacaoDaConfirmacaoNoTotem,
  travarPedido,
  tratarAvisoPix,
  TROCA_SEM_CONTA_NO_TOTEM,
  VERSAO_DO_ACEITE,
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
let cat: number;
let chapa: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.79.${(ips >> 8) & 255}.${ips++ & 255}`;
const negado = /permission denied|permissão negada/;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** 5% no app, 1 ponto por real, validade de 12 meses. */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [] as number[], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua do Totem", numero: "7", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** O prato custa R$ 25,90 na loja; o café do prêmio, R$ 8,00 (o preço do totem é o da loja, H1). */
const PRATO = 2590;
const CAFE = 800;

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
  cat = (await salvarCategoria(db, socio, { nome: `Totem desconto ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa desconto ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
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
const semGatilhos = (q: ReturnType<typeof sql>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await q.execute(trx);
  });

type Totem = TotemNoServidor & { token: string; ref: string };
async function novoTotem(): Promise<Totem> {
  await zerarCodigos();
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${r.totem.id}`.execute(db)).rows[0]!.ref;
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token), ref };
}

/** Uma conta da loja logada num celular (dados fictícios); `clube`: entra no Clube. */
async function novaConta({ clube = true } = {}) {
  const email = `desconto.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Carla Souza ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  if (clube)
    await entrarNoClube(
      loja,
      r.segredo,
      { cpf: cpfFicticio(), nascimento: "1990-03-15", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
      { ip: `198.51.100.${++n % 250}` },
    );
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;

async function conectar(t: Totem, c: Conta) {
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: ip() });
  await confirmarContaNoTotem(totemDb, t.token);
}

/** Alguém da equipe com a conta ligada (vínculo de funcionário); `deTurno`: entrou na gestão (em serviço). */
async function funcionarioDaConta(c: Conta, { deTurno }: { deTurno: boolean }) {
  const login = `totem.desconto.${s}.${++n}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func Desconto ${s} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
  const func = await atorDoCargo(db, "atendente", login);
  await semGatilhos(sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${c.contaId}, ${func.usuarioId})`);
  if (!deTurno) await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
  return Object.assign(func, { login });
}

/** Pontos para trocar (um presente gravado direto: a regra dos presentes tem os próprios testes). */
async function darPontos(contaId: number, pontos: number) {
  await semGatilhos(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
    VALUES (${contaId}, 'presente', ${pontos}, now() + interval '30 days', 'sentimos_falta', ${`membro:${contaId}${++n}`.slice(0, 17)},
      (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`);
}
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.s;

/** Um ingrediente com `emUso` g, o prato (R$ 25,90 na loja) e o café (R$ 8,00 na loja) que gastam 1 g, e o prêmio do café. */
async function base(emUso: string, pontosDoPremio = 100) {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Insumo"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: PRATO, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  const cafe = (await salvarProduto(db, socio, { nome: nome("Café"), categoriaId: cat, precoCentavos: CAFE, precoDeliveryCentavos: 900, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const id of [prato, cafe]) await salvarFicha(db, socio, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const premio = (await salvarPremio(db, socio, { nome: nome("Café do Clube"), pontos: pontosDoPremio, produtoId: cafe })).id;
  return { carne, prato, cafe, premio };
}

const pedido = (prato: number, quantidade = 1, premios: number[] = []) => ({ modo: "aqui", itens: [{ produtoId: prato, quantidade }], ...(premios.length ? { premios: premios.map((premioId) => ({ premioId })) } : {}) });
const revisar = (t: Totem, corpo: Record<string, unknown>) => revisarNoTotem(totemDb, t, corpo, { pix: pixDoTotem });
const pedir = (t: Totem, corpo: Record<string, unknown>) => pedirConfirmacaoNoTotem(totemDb, t, corpo, { pix: pixDoTotem });
const pagar = (t: Totem, corpo: Record<string, unknown>, totalVistoCentavos: number, extra: Record<string, unknown> = {}) =>
  pagarNoTotem(totemDb, t, { ...corpo, chave: `totem-${randomUUID()}`, totalVistoCentavos, comConta: true, ...extra }, pixDoTotem);
/** No celular da própria conta: lê o que o totem pediu e digita os 2 dígitos. */
async function usarNoCelular(c: Conta, digitos: string) {
  const conf = await confirmacaoDoTotemNoCelular(loja, c.segredo);
  // Como o celular de verdade: sem confirmação para ver (já usada, trocada por outra ou a conta saiu), a tela diz que não há o
  // que confirmar. É uma recusa de regra (os testes de corrida aceitam só essas), não um erro.
  if (!conf) throw new ErroDeRegra("conflito", "o celular não viu a confirmação");
  return autorizarNoCelular(loja, c.segredo, { ref: conf.ref, digitos });
}
/** Dígitos certamente errados. */
const outros = (d: string) => String((Number(d) + 37) % 100).padStart(2, "0");

/** O que o pedido do totem gravou (lido como dono: o papel do totem não lê). */
async function doPedido(cobrancaId: number) {
  return (
    await sql<{
      loja_pedido_id: number;
      pedido_id: number;
      conta_id: number | null;
      subtotal: number;
      desconto: number;
      tipo: string | null;
      clube_versao: number | null;
      total: number;
      pontos: number;
      resgate_pontos: number;
      resgate_centavos: number;
      autorizacao: string | null;
      valor: number;
      txid: string | null;
    }>`SELECT o.id AS loja_pedido_id, o.pedido_id, o.conta_id, o.subtotal_centavos AS subtotal, o.desconto_centavos AS desconto, o.desconto_tipo AS tipo,
        o.clube_versao_id AS clube_versao, o.total_centavos AS total, o.clube_pontos AS pontos, o.resgate_pontos, o.resgate_centavos,
        o.totem_autorizacao_id AS autorizacao, lp.valor_centavos AS valor, lp.txid
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
/** O desconto da nota, somado item por item (tem de fechar com o desconto da conta). */
const somaNaNota = (d: { porItem: Map<number, number>; foraDosItensCentavos: number }) => [...d.porItem.values()].reduce((t, x) => t + x, 0) + d.foraDosItensCentavos;
const movimentosDaTroca = async (lojaPedidoId: number) =>
  (await sql<{ tipo: string; pontos: number }>`SELECT tipo, pontos FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId} ORDER BY id`.execute(db)).rows;
const bancoPaga = async (txid: string) => {
  const { aviso } = await pix.pagar(txid);
  return () => tratarAvisoPix(app, pix, aviso);
};

/**
 * Monta um pedido do totem direto, NO PAPEL DO TOTEM, sem o domínio (como um servidor do totem adulterado): o prato, os prêmios
 * pedidos (o item e a linha da troca) e o loja_pedido com o desconto e a autorização que mandar. Desfaz sempre no fim.
 */
async function gravarDireto(
  t: Totem,
  prato: number,
  extra: {
    conexao: string | null;
    autorizacao?: string | null;
    desconto?: { tipo: "funcionario" | "clube" | "convenio"; centavos: number } | null;
    premio?: { premioId: number; produtoId: number; pontos: number; valor?: number } | null;
    pontos?: number;
  },
) {
  const ACEITO = "aceito";
  // O que o papel do totem não lê (a versão do prêmio e a das regras): lido antes, como dono, e mandado como número.
  const versaoDoPremio = extra.premio ? (await sql<{ id: number }>`SELECT clube_premio_vigente(${extra.premio.premioId}) AS id`.execute(db)).rows[0]!.id : null;
  const versaoDoClube = (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
  try {
    await totemDb.transaction().execute(async (trx) => {
      const ator = await atorDoTotemTecnico(trx, t.unidadeId);
      const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      const linha = await travarPedido(trx, ator, p);
      const r = await inserirItem(trx, t.unidadeId, linha, { pedidoId: p, produtoId: prato, quantidade: 1 }, { usuarioId: ator.usuarioId });
      const preco = await calcularPrecoDoItem(trx, prato, "loja", {});
      await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
      let resgate = { pontos: 0, centavos: 0 };
      if (extra.premio) {
        const ri = await inserirItem(trx, t.unidadeId, linha, { pedidoId: p, produtoId: extra.premio.produtoId, quantidade: 1 }, { usuarioId: ator.usuarioId });
        const pp = await calcularPrecoDoItem(trx, extra.premio.produtoId, "loja", {});
        await sql`UPDATE pedido_item SET unitario_centavos = ${pp.unitarioCentavos}, total_centavos = ${pp.unitarioCentavos}, preco = ${JSON.stringify(pp)}::jsonb WHERE id = ${ri.itemId}`.execute(trx);
        await sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
          VALUES (${ri.itemId}, ${p}, ${extra.premio.premioId}, ${versaoDoPremio}, ${extra.premio.pontos}, ${extra.premio.valor ?? pp.unitarioCentavos})`.execute(trx);
        resgate = { pontos: extra.premio.pontos, centavos: extra.premio.valor ?? pp.unitarioCentavos };
      }
      const d = extra.desconto ?? null;
      const lp = (
        await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, clube_versao_id,
            total_centavos, ponto_de_venda, totem_id, totem_conexao_id, clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos, totem_autorizacao_id)
          VALUES (${p}, ${`totem-${randomUUID()}`}, 'retirada', ${preco.unitarioCentavos}, 0, ${d?.centavos ?? 0}, ${d?.tipo ?? null}::text,
            ${d?.tipo === "clube" ? versaoDoClube : null}::int, ${preco.unitarioCentavos - (d?.centavos ?? 0)}, 'totem', ${t.id}, ${extra.conexao}::bigint,
            ${extra.pontos ?? 0}, ${extra.pontos ? versaoDoClube : null}::int, ${resgate.pontos}, ${resgate.centavos}, ${extra.autorizacao ?? null}::bigint) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lp}, 'pix', 'simulador', ${preco.unitarioCentavos - (d?.centavos ?? 0)})`.execute(trx);
      await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
      throw new Error(ACEITO);
    });
  } catch (e) {
    return (e as Error).message;
  }
  return "?";
}
const conexaoAberta = async (t: Totem) => (await sql<{ id: string }>`SELECT id FROM totem_conta_conexao WHERE totem_id = ${t.id} AND encerrada_em IS NULL`.execute(db)).rows[0]!.id;

describe("o desconto do Clube no totem, com os 2 dígitos no celular (H113)", () => {
  it("o Revisar mostra o desconto sem aplicar; o totem pede, o celular vê o que vai usar e digita; com a confirmação o total cai e o Pago fecha a conta", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    // Antes de confirmar: o desconto aparece (o do Clube, 5% do app), mas não entra no total.
    const antes = await revisar(t, pedido(b.prato));
    expect(antes).toMatchObject({ subtotalCentavos: PRATO, descontoCentavos: 0, totalCentavos: PRATO, podePagar: true });
    expect(antes.conta).toMatchObject({ desconto: { tipo: "clube", centavos: 129 }, autorizada: false, precisaConfirmar: true, pontos: 25 });
    expect(antes.conta!.desconto!.texto).toMatch(/Clube E-MOTION/);
    // Sem a conta conectada, ninguém vê a confirmação no celular.
    expect(await confirmacaoDoTotemNoCelular(loja, c.segredo)).toBeNull();
    const pedida = await pedir(t, pedido(b.prato));
    expect(pedida).toMatchObject({ descontoCentavos: 129, resgatePontos: 0, totalCentavos: PRATO - 129 });
    expect(pedida.digitos).toMatch(/^[0-9]{2}$/);
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, pedida.autorizacaoId)).toEqual({ estado: "aguardando" });
    // O celular da própria conta vê o tipo de verdade, o valor e o total, nunca os 2 dígitos.
    const noCelular = await confirmacaoDoTotemNoCelular(loja, c.segredo);
    expect(noCelular).toMatchObject({ desconto: { tipo: "clube", centavos: 129 }, subtotalCentavos: PRATO, totalCentavos: PRATO - 129, premios: [], autorizada: false, tentativasRestantes: 3 });
    expect(JSON.stringify(noCelular)).not.toContain(`"${pedida.digitos}"`);
    // Pagar com a confirmação ainda esperando: recusado, nada gravado.
    expect((await erroDe(pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: pedida.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
    expect(await usarNoCelular(c, pedida.digitos)).toEqual({ autorizada: true });
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, pedida.autorizacaoId)).toEqual({ estado: "autorizada" });
    const depois = await revisar(t, { ...pedido(b.prato), autorizacaoId: pedida.autorizacaoId });
    expect(depois).toMatchObject({ descontoCentavos: 129, totalCentavos: PRATO - 129, podePagar: true, conta: { autorizada: true, precisaConfirmar: false, pontos: 24 } });
    const cob = await pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: pedida.autorizacaoId });
    expect(cob.valorCentavos).toBe(PRATO - 129);
    const p = await doPedido(cob.cobrancaId);
    expect(p).toMatchObject({ conta_id: c.contaId, subtotal: PRATO, desconto: 129, tipo: "clube", total: PRATO - 129, valor: PRATO - 129, pontos: 24, autorizacao: pedida.autorizacaoId });
    expect(p.clube_versao).not.toBeNull();
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, pedida.autorizacaoId)).toEqual({ estado: "usada" });
    expect(await confirmacaoDoTotemNoCelular(loja, c.segredo)).toBeNull();
    // O Pago: a conta do pedido (o que o caixa e a nota veem) fecha com o valor pago; o desconto vai para os itens da nota.
    expect((await (await bancoPaga(p.txid!))()).resultados).toEqual(["pago"]);
    const conta = await calcularConta(db, p.pedido_id);
    expect(conta.totalCentavos).toBe(PRATO - 129);
    expect(somaNaNota(await descontoDaContaNosItens(db, p.pedido_id, conta))).toBe(129);
    expect((await sql<{ pontos: number }>`SELECT pontos FROM clube_ponto_movimento WHERE loja_pedido_id = ${p.loja_pedido_id} AND tipo = 'ganho'`.execute(db)).rows).toEqual([{ pontos: 24 }]);
  });

  it("vale o maior: funcionário (fora do serviço) e membro, o de funcionário; a tela do totem não diz \"funcionário\", o celular diz", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await funcionarioDaConta(c, { deTurno: false });
    await conectar(t, c);
    const r = await revisar(t, pedido(b.prato, 2));
    const centavos = Math.round((2 * PRATO * 15) / 100);
    expect(r.conta!.desconto).toEqual({ tipo: "funcionario", texto: "Desconto da sua conta do app", centavos });
    const pedida = await pedir(t, pedido(b.prato, 2));
    expect((await confirmacaoDoTotemNoCelular(loja, c.segredo))!.desconto).toEqual({ tipo: "funcionario", texto: "Desconto de funcionário", centavos });
    await usarNoCelular(c, pedida.digitos);
    const p = await doPedido((await pagar(t, pedido(b.prato, 2), 2 * PRATO - centavos, { autorizacaoId: pedida.autorizacaoId })).cobrancaId);
    expect(p).toMatchObject({ desconto: centavos, tipo: "funcionario", clube_versao: null, total: 2 * PRATO - centavos });
    expect((await (await bancoPaga(p.txid!))()).resultados).toEqual(["pago"]);
  });

  it("funcionário em serviço: o desconto de funcionário vale; o do Clube e a troca, não (decisão de 25/12, item 2)", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 500);
    const func = await funcionarioDaConta(c, { deTurno: true });
    await conectar(t, c);
    const r = await revisar(t, pedido(b.prato, 1, [b.premio]));
    expect(r.conta).toMatchObject({ desconto: { tipo: "funcionario" }, disponiveis: [], saldo: null, pontos: 0 });
    expect(r.impedimentos).toContain("Tire do pedido o prêmio que não está disponível.");
    // Saiu da gestão (fora do serviço): a troca volta a aparecer; o desconto de funcionário continua o maior.
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
    const fora = await revisar(t, pedido(b.prato, 1, [b.premio]));
    expect(fora.conta).toMatchObject({ desconto: { tipo: "funcionario" }, saldo: 500, resgatePontos: 100 });
    expect(fora.conta!.disponiveis.map((x) => x.premioId)).toContain(b.premio);
  });

  it("sem desconto nem prêmio: nada para confirmar; o pedido sem confirmação paga o preço cheio", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta({ clube: false });
    await conectar(t, c);
    expect((await revisar(t, pedido(b.prato))).conta).toMatchObject({ desconto: null, precisaConfirmar: false, disponiveis: [] });
    expect((await erroDe(pedir(t, pedido(b.prato)))).message).toBe(NADA_PARA_CONFIRMAR);
    // Membro que paga sem confirmar: preço cheio, sem desconto (e os pontos do preço cheio).
    const t2 = await novoTotem();
    const m = await novaConta();
    await conectar(t2, m);
    const p = await doPedido((await pagar(t2, pedido(b.prato), PRATO)).cobrancaId);
    expect(p).toMatchObject({ desconto: 0, tipo: null, total: PRATO, pontos: 25, autorizacao: null });
  });
});

describe("os erros da confirmação: dígitos errados, vencida, a conta que saiu, o pedido que mudou", () => {
  it("dígitos errados contam: \"restam 2\", \"resta 1\", e o 3º encerra; o totem vê encerrada e o Pagar recusa", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato));
    const errado = outros(pedida.digitos);
    expect((await erroDe(usarNoCelular(c, errado))).message).toBe(digitosErrados(2));
    expect((await confirmacaoDoTotemNoCelular(loja, c.segredo))!.tentativasRestantes).toBe(2);
    expect((await erroDe(usarNoCelular(c, errado))).message).toBe(digitosErrados(1));
    expect((await erroDe(usarNoCelular(c, errado))).message).toBe(SEM_TENTATIVAS_NO_CELULAR);
    expect(await confirmacaoDoTotemNoCelular(loja, c.segredo)).toBeNull();
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, pedida.autorizacaoId)).toEqual({ estado: "encerrada" });
    // Agora nem os certos servem (pela ref antiga: a MESMA mensagem de sempre).
    const ref = (await sql<{ ref: string }>`SELECT ref FROM totem_conta_autorizacao WHERE id = ${pedida.autorizacaoId}::bigint`.execute(db)).rows[0]!.ref;
    expect((await erroDe(autorizarNoCelular(loja, c.segredo, { ref, digitos: pedida.digitos }))).message).toBe(CONFIRMACAO_NAO_SERVE_NO_CELULAR);
    expect((await erroDe(pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: pedida.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
    // Formato errado nem chega ao banco (não conta erro).
    const nova = await pedir(t, pedido(b.prato));
    expect((await erroDe(usarNoCelular(c, "7"))).message).toMatch(/2 números/);
    expect((await confirmacaoDoTotemNoCelular(loja, c.segredo))!.tentativasRestantes).toBe(3);
    // Pedir de novo encerra a anterior (substituída): o celular só vê a nova.
    const terceira = await pedir(t, pedido(b.prato));
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, nova.autorizacaoId)).toEqual({ estado: "encerrada" });
    expect(await usarNoCelular(c, terceira.digitos)).toEqual({ autorizada: true });
  });

  it("confirmação vencida (10 minutos): o celular não vê, não autoriza; a autorizada que venceu não paga", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const vencer = (id: string) =>
      semGatilhos(sql`UPDATE totem_conta_autorizacao SET pedida_em = now() - interval '11 minutes', expira_em = now() - interval '1 minute' WHERE id = ${id}::bigint`);
    const p1 = await pedir(t, pedido(b.prato));
    const ref = (await confirmacaoDoTotemNoCelular(loja, c.segredo))!.ref;
    await vencer(p1.autorizacaoId);
    expect(await confirmacaoDoTotemNoCelular(loja, c.segredo)).toBeNull();
    expect((await erroDe(autorizarNoCelular(loja, c.segredo, { ref, digitos: p1.digitos }))).message).toBe(CONFIRMACAO_NAO_SERVE_NO_CELULAR);
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, p1.autorizacaoId)).toEqual({ estado: "vencida" });
    const p2 = await pedir(t, pedido(b.prato));
    await usarNoCelular(c, p2.digitos);
    await vencer(p2.autorizacaoId);
    expect((await revisar(t, { ...pedido(b.prato), autorizacaoId: p2.autorizacaoId })).conta!.autorizada).toBe(false);
    expect((await erroDe(pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: p2.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
  });

  it("a conta que saiu do totem: a autorização não vale (nem conectando de novo: é de outra conexão); o celular não autoriza depois de sair", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const p1 = await pedir(t, pedido(b.prato));
    await usarNoCelular(c, p1.digitos);
    await desconectarDoTotemPeloCelular(loja, c.segredo);
    expect((await erroDe(pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: p1.autorizacaoId }))).message).toBe(CONTA_SAIU_DO_TOTEM);
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, p1.autorizacaoId)).toEqual({ estado: "encerrada" });
    await conectar(t, c);
    expect((await erroDe(pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: p1.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
    // Pediu, saiu antes de digitar: o celular não autoriza mais.
    const p2 = await pedir(t, pedido(b.prato));
    const ref = (await confirmacaoDoTotemNoCelular(loja, c.segredo))!.ref;
    await desconectarDoTotemPeloCelular(loja, c.segredo);
    expect((await erroDe(autorizarNoCelular(loja, c.segredo, { ref, digitos: p2.digitos }))).message).toBe(CONFIRMACAO_NAO_SERVE_NO_CELULAR);
  });

  it("outra conta não autoriza a confirmação de quem está no totem (mesmo com a ref e os dígitos certos)", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    const outra = await novaConta();
    await conectar(t, c);
    const p1 = await pedir(t, pedido(b.prato));
    const ref = (await confirmacaoDoTotemNoCelular(loja, c.segredo))!.ref;
    expect(await confirmacaoDoTotemNoCelular(loja, outra.segredo)).toBeNull();
    expect((await erroDe(autorizarNoCelular(loja, outra.segredo, { ref, digitos: p1.digitos }))).message).toBe(CONFIRMACAO_NAO_SERVE_NO_CELULAR);
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, t, p1.autorizacaoId)).toEqual({ estado: "aguardando" });
    // Sem sessão: pede para entrar.
    expect((await erroDe(autorizarNoCelular(loja, "segredo-inventado", { ref, digitos: p1.digitos }))).codigo).toBe("nao_autenticado");
  });

  it("o pedido mudou depois de autorizar (mais um item): a confirmação não vale para o pedido novo; o de antes ainda paga", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const p1 = await pedir(t, pedido(b.prato));
    await usarNoCelular(c, p1.digitos);
    expect((await revisar(t, { ...pedido(b.prato, 2), autorizacaoId: p1.autorizacaoId })).conta).toMatchObject({ autorizada: false, precisaConfirmar: true });
    expect((await erroDe(pagar(t, pedido(b.prato, 2), 2 * PRATO - 259, { autorizacaoId: p1.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
    // A confirmação de outro totem: para este, não existe.
    const outro = await novoTotem();
    expect(await situacaoDaConfirmacaoNoTotem(totemDb, outro, p1.autorizacaoId)).toEqual({ estado: "nao_existe" });
    expect((await doPedido((await pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: p1.autorizacaoId })).cobrancaId)).desconto).toBe(129);
  });
});

describe("a troca de pontos no totem (H114, H117)", () => {
  it("o prêmio entra com a confirmação: os pontos saem UMA vez no Pagar (toque duplo e a mesma confirmação não tiram de novo) e o Pago fecha a conta", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 300);
    await conectar(t, c);
    const r = await revisar(t, pedido(b.prato, 1, [b.premio]));
    expect(r.conta!.disponiveis.map((x) => x.premioId)).toContain(b.premio);
    expect(r.conta).toMatchObject({ saldo: 300, resgatePontos: 100, premios: [{ premioId: b.premio, pontos: 100, valorCentavos: CAFE, disponivel: true }], precisaConfirmar: true });
    expect(r.impedimentos).toEqual([CONFIRME_A_TROCA_NO_CELULAR]);
    expect(r.podePagar).toBe(false);
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    expect(pedida).toMatchObject({ resgatePontos: 100, descontoCentavos: 129 });
    expect((await confirmacaoDoTotemNoCelular(loja, c.segredo))!).toMatchObject({ premios: [expect.stringContaining("Café do Clube")], resgatePontos: 100 });
    await usarNoCelular(c, pedida.digitos);
    const corpo = { ...pedido(b.prato, 1, [b.premio]), chave: `totem-${randomUUID()}`, totalVistoCentavos: PRATO - 129, comConta: true, autorizacaoId: pedida.autorizacaoId };
    const cob = await pagarNoTotem(totemDb, t, corpo, pixDoTotem);
    // Toque duplo (a mesma chave): a mesma cobrança, nada novo.
    expect((await pagarNoTotem(totemDb, t, corpo, pixDoTotem)).cobrancaId).toBe(cob.cobrancaId);
    // A mesma confirmação num pedido novo (troca em dobro): recusada, nada tirado de novo.
    expect((await erroDe(pagar(t, pedido(b.prato, 1, [b.premio]), PRATO - 129, { autorizacaoId: pedida.autorizacaoId }))).message).toBe(CONFIRMACAO_JA_USADA);
    const p = await doPedido(cob.cobrancaId);
    expect(p).toMatchObject({ subtotal: PRATO, desconto: 129, total: PRATO - 129, resgate_pontos: 100, resgate_centavos: CAFE, valor: PRATO - 129 });
    expect(await movimentosDaTroca(p.loja_pedido_id)).toEqual([{ tipo: "resgate", pontos: -100 }]);
    expect(await saldo(c.contaId)).toBe(200);
    const itens = (await sql<{ produto_id: number; total: number; premio: boolean }>`
      SELECT i.produto_id, i.total_centavos AS total, EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id) AS premio
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${p.pedido_id} ORDER BY i.id`.execute(db)).rows;
    expect(itens).toEqual([
      { produto_id: b.prato, total: PRATO, premio: false },
      { produto_id: b.cafe, total: CAFE, premio: true },
    ]);
    expect((await (await bancoPaga(p.txid!))()).resultados).toEqual(["pago"]);
    const conta = await calcularConta(db, p.pedido_id);
    expect(conta.totalCentavos).toBe(PRATO - 129);
    expect(somaNaNota(await descontoDaContaNosItens(db, p.pedido_id, conta))).toBe(129 + CAFE);
    // Ganhou os pontos do que pagou (24), uma vez; a troca, uma vez.
    expect(await movimentosDaTroca(p.loja_pedido_id)).toEqual([
      { tipo: "resgate", pontos: -100 },
      { tipo: "ganho", pontos: 24 },
    ]);
  });

  it("pontos que não dão: o Revisar avisa, o banco não pede a confirmação; o saldo que cai depois de autorizar faz o Pagar recusar, sem nada gravado", async () => {
    const b = await base("10", 120);
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 100);
    await conectar(t, c);
    const r = await revisar(t, pedido(b.prato, 1, [b.premio]));
    expect(r.impedimentos[0]).toMatch(/Seus pontos não dão para esta troca/);
    expect((await erroDe(pedir(t, pedido(b.prato, 1, [b.premio])))).message).toMatch(/Seus pontos não dão/);
    // Direto no banco (o servidor do totem pulando o Revisar): sem_pontos.
    const versao = (await sql<{ id: number }>`SELECT clube_premio_vigente(${b.premio}) AS id`.execute(db)).rows[0]!.id;
    expect((await sql<{ resultado: string }>`SELECT resultado FROM totem_conta_pedir_confirmacao(${t.tokenResumo}, NULL, 0, ${PRATO}, ${[versao]}::int[])`.execute(totemDb)).rows[0]!.resultado).toBe("sem_pontos");
    await darPontos(c.contaId, 50);
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    await usarNoCelular(c, pedida.digitos);
    // Outro gasto tira os pontos (um movimento gravado direto: a troca online tem os próprios testes).
    await semGatilhos(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por) VALUES (${c.contaId}, 'conta_apagada', -100, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`);
    expect((await erroDe(pagar(t, pedido(b.prato, 1, [b.premio]), PRATO - 129, { autorizacaoId: pedida.autorizacaoId }))).message).toMatch(/Seus pontos não dão para esta troca/);
    // Direto no banco, com a autorização certa: a troca que o saldo não cobre é recusada pelo banco (a conferência do movimento).
    expect(
      await gravarDireto(t, b.prato, {
        conexao: await conexaoAberta(t),
        autorizacao: pedida.autorizacaoId,
        desconto: { tipo: "clube", centavos: 129 },
        premio: { premioId: b.premio, produtoId: b.cafe, pontos: 120 },
        pontos: 24,
      }),
    ).toMatch(/Troca de pontos do Clube que não confere/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id = ${t.id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("o Pix cancelado no totem devolve os pontos da troca (uma vez); prêmio sem a conta conectada: recusado", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 200);
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    await usarNoCelular(c, pedida.digitos);
    const cob = await pagar(t, pedido(b.prato, 1, [b.premio]), PRATO - 129, { autorizacaoId: pedida.autorizacaoId });
    const p = await doPedido(cob.cobrancaId);
    expect(await saldo(c.contaId)).toBe(100);
    await cancelarNoTotem(totemDb, t, cob.cobrancaId, pixDoTotem);
    await cancelarNoTotem(totemDb, t, cob.cobrancaId, pixDoTotem);
    expect(await movimentosDaTroca(p.loja_pedido_id)).toEqual([
      { tipo: "resgate", pontos: -100 },
      { tipo: "resgate_desfeito", pontos: 100 },
    ]);
    expect(await saldo(c.contaId)).toBe(200);
    const semConta = await novoTotem();
    expect((await revisar(semConta, pedido(b.prato, 1, [b.premio]))).impedimentos).toContain(TROCA_SEM_CONTA_NO_TOTEM);
  });
});

describe("queda e retomada com ponto gasto (pedido da faxina, adendo do PR 562, item 4)", () => {
  it("troca paga com Pix que vence: o mesmo Pagar repetido (a página recarregou) não tira de novo; o worker encerra e devolve uma vez; pago depois de vencer, não dá ganho nem devolve de novo", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 300);
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    await usarNoCelular(c, pedida.digitos);
    const corpo = { ...pedido(b.prato, 1, [b.premio]), chave: `totem-${randomUUID()}`, totalVistoCentavos: PRATO - 129, comConta: true, autorizacaoId: pedida.autorizacaoId };
    const cob = await pagarNoTotem(totemDb, t, corpo, pixDoTotem);
    // A retomada (a mesma chave, depois de recarregar): a mesma cobrança, nada tirado de novo.
    expect((await pagarNoTotem(totemDb, t, corpo, pixDoTotem)).cobrancaId).toBe(cob.cobrancaId);
    const p = await doPedido(cob.cobrancaId);
    expect(await saldo(c.contaId)).toBe(200);
    // O Pix vence sem pagar: o worker encerra e os pontos voltam, uma vez (duas voltas do worker).
    const VENCIDO = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } };
    await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), VENCIDO);
    await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), VENCIDO);
    expect(await movimentosDaTroca(p.loja_pedido_id)).toEqual([
      { tipo: "resgate", pontos: -100 },
      { tipo: "resgate_desfeito", pontos: 100 },
    ]);
    expect(await saldo(c.contaId)).toBe(300);
    // Pago depois de vencer: não vai para a cozinha (devolução automática), não dá ganho e não devolve os pontos de novo.
    await (await bancoPaga(p.txid!))();
    expect(await movimentosDaTroca(p.loja_pedido_id)).toEqual([
      { tipo: "resgate", pontos: -100 },
      { tipo: "resgate_desfeito", pontos: 100 },
    ]);
    expect(await saldo(c.contaId)).toBe(300);
  });
});

describe("concorrência: duas confirmações ao mesmo tempo e a confirmação junto com o Pagar, sem impasse (40P01)", () => {
  it("quatro \"Usar\" com os dígitos certos ao mesmo tempo: todos respondem autorizada, gravada uma vez; certos e errados juntos: sem impasse", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato));
    const r = await Promise.allSettled([1, 2, 3, 4].map(() => usarNoCelular(c, pedida.digitos)));
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
    const linha = (await sql<{ erros: number; autorizada: boolean }>`SELECT erros, autorizada_em IS NOT NULL AS autorizada FROM totem_conta_autorizacao WHERE id = ${pedida.autorizacaoId}::bigint`.execute(db)).rows[0]!;
    expect(linha).toEqual({ erros: 0, autorizada: true });
    const outra = await pedir(t, pedido(b.prato));
    const misto = await Promise.allSettled([usarNoCelular(c, outros(outra.digitos)), usarNoCelular(c, outra.digitos), usarNoCelular(c, outros(outra.digitos))]);
    for (const x of misto) if (x.status === "rejected") expect(x.reason).toBeInstanceOf(ErroDeRegra);
    expect(JSON.stringify(misto)).not.toMatch(/40P01|deadlock/);
  });

  it("dois Pagar com a mesma confirmação ao mesmo tempo: um pedido só; Pagar x Usar x pedir de novo x Desconectar no celular: sem impasse", async () => {
    const b = await base("60");
    const t = await novoTotem();
    const c = await novaConta();
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato));
    await usarNoCelular(c, pedida.digitos);
    const dois = await Promise.allSettled([1, 2].map(() => pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: pedida.autorizacaoId })));
    expect(dois.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = dois.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(recusa.reason).toBeInstanceOf(ErroDeRegra);
    expect(recusa.reason.message).toBe(CONFIRMACAO_JA_USADA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_autorizacao_id = ${pedida.autorizacaoId}::bigint`.execute(db)).rows[0]!.n).toBe(1);
    const cob = (dois.find((x) => x.status === "fulfilled") as PromiseFulfilledResult<{ cobrancaId: number }>).value;
    await cancelarNoTotem(totemDb, t, cob.cobrancaId, pixDoTotem);
    for (let rodada = 0; rodada < 5; rodada++) {
      const tt = await novoTotem();
      const cc = await novaConta();
      await conectar(tt, cc);
      const pp = await pedir(tt, pedido(b.prato));
      await usarNoCelular(cc, pp.digitos);
      const tudo = await Promise.allSettled([
        pagar(tt, pedido(b.prato), PRATO - 129, { autorizacaoId: pp.autorizacaoId }),
        usarNoCelular(cc, pp.digitos),
        pedir(tt, pedido(b.prato)),
        rodada % 2 ? desconectarDoTotemPeloCelular(loja, cc.segredo) : confirmacaoDoTotemNoCelular(loja, cc.segredo),
      ]);
      for (const x of tudo) if (x.status === "rejected") expect(x.reason, String(x.reason)).toBeInstanceOf(ErroDeRegra);
      for (const x of tudo)
        if (x.status === "fulfilled" && x.value && typeof x.value === "object" && "cobrancaId" in x.value) await cancelarNoTotem(totemDb, tt, (x.value as { cobrancaId: number }).cobrancaId, pixDoTotem);
    }
  });
});

describe("o banco recusa o servidor do totem adulterado (gravando como erp_totem; nota B2 da revisão do PR 538)", () => {
  const SEM_AUTORIZACAO = /sem a confirmação no celular da conta/;

  it("o totem não autoriza sozinho: não lê nem grava a autorização, não chama o \"Usar\" do celular; a gestão e o worker também não", async () => {
    for (const consulta of [
      sql`SELECT * FROM totem_conta_autorizacao LIMIT 1`,
      sql`UPDATE totem_conta_autorizacao SET autorizada_em = now() WHERE false`,
      sql`SELECT * FROM totem_conta_autorizar('x', gen_random_uuid(), '00')`,
      sql`SELECT * FROM totem_conta_confirmacao_do_celular('x')`,
      sql`SELECT totem_conta_saldo_para_trocar(1)`,
      sql`SELECT * FROM clube_resgate_item LIMIT 1`,
      sql`SELECT desconto_tipo FROM loja_pedido LIMIT 1`,
    ])
      expect(await erroDoBanco(consulta.execute(totemDb))).toMatch(negado);
    for (const b of [app, worker]) {
      expect(await erroDoBanco(sql`SELECT * FROM totem_conta_autorizacao LIMIT 1`.execute(b))).toMatch(negado);
      expect(await erroDoBanco(sql`SELECT * FROM totem_conta_autorizar('x', gen_random_uuid(), '00')`.execute(b))).toMatch(negado);
      expect(await erroDoBanco(sql`SELECT * FROM totem_conta_pedir_confirmacao('x', NULL, 0, 1, '{}')`.execute(b))).toMatch(negado);
    }
    // A loja (o celular) não pede a confirmação nem lê os prêmios pelo totem.
    expect(await erroDoBanco(sql`SELECT * FROM totem_conta_pedir_confirmacao('x', NULL, 0, 1, '{}')`.execute(loja))).toMatch(negado);
    expect(await erroDoBanco(sql`SELECT * FROM totem_conta_premios('x')`.execute(loja))).toMatch(negado);
    // A autorização não guarda o totem: vale pela conexão (nota B2).
    const colunas = (await sql<{ c: string }>`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'totem_conta_autorizacao'`.execute(db)).rows.map((x) => x.c);
    expect(colunas).toContain("conexao_id");
    expect(colunas.some((x) => /totem/.test(x))).toBe(false);
  });

  it("desconto sem autorização, aguardando, de outra conexão, com outro valor ou tipo, convênio, e troca sem autorização: recusados; a certa passa", async () => {
    const b = await base("20");
    const t = await novoTotem();
    const outro = await novoTotem();
    const c = await novaConta();
    const d = await novaConta();
    await darPontos(c.contaId, 300);
    await conectar(t, c);
    await conectar(outro, d);
    const cx = await conexaoAberta(t);
    const cxOutro = await conexaoAberta(outro);
    // Sem autorização.
    expect(await gravarDireto(t, b.prato, { conexao: cx, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toMatch(SEM_AUTORIZACAO);
    const pedida = await pedir(t, pedido(b.prato));
    // Aguardando (o celular ainda não autorizou).
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toMatch(SEM_AUTORIZACAO);
    await usarNoCelular(c, pedida.digitos);
    // A autorização de OUTRA conexão (a do outro totem, autorizada pela outra conta), num pedido com a conexão deste.
    const doOutro = await pedir(outro, pedido(b.prato));
    await usarNoCelular(d, doOutro.digitos);
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: doOutro.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toMatch(SEM_AUTORIZACAO);
    // A autorização desta conexão num pedido que diz ser do outro totem (com a conexão de lá): a conexão manda, recusado.
    expect(await gravarDireto(outro, b.prato, { conexao: cxOutro, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toMatch(SEM_AUTORIZACAO);
    // Outro valor (a mais e a menos), outro tipo, convênio.
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 128 }, pontos: 24 })).toMatch(SEM_AUTORIZACAO);
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 500 }, pontos: 20 })).toMatch(/desconto|Desconto/);
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "funcionario", centavos: 129 }, pontos: 24 })).toMatch(/funcionário|autoriza|confirmação/i);
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "convenio", centavos: 129 }, pontos: 24 })).toMatch(/sem a confirmação no celular|loja_pedido_do_totem/);
    // Um prêmio que a autorização não tem.
    expect(
      await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, premio: { premioId: b.premio, produtoId: b.cafe, pontos: 100 }, pontos: 24 }),
    ).toMatch(SEM_AUTORIZACAO);
    // O prêmio com os pontos ou o valor errados: o item é recusado.
    expect(await gravarDireto(t, b.prato, { conexao: cx, premio: { premioId: b.premio, produtoId: b.cafe, pontos: 1 }, pontos: 25 })).toMatch(/Item de prêmio do Clube que não confere/);
    expect(await gravarDireto(t, b.prato, { conexao: cx, premio: { premioId: b.premio, produtoId: b.cafe, pontos: 100, valor: 1 }, pontos: 25 })).toMatch(/Item de prêmio do Clube que não confere/);
    // A certa: aceita.
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toBe("aceito");
    // Usada de verdade num pedido (pelo Pagar), a mesma autorização num pedido montado direto: o banco recusa (uso único).
    const usada = await pagar(t, pedido(b.prato), PRATO - 129, { autorizacaoId: pedida.autorizacaoId });
    expect(await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, pontos: 24 })).toMatch(/loja_pedido_autorizacao_uso/);
    await cancelarNoTotem(totemDb, t, usada.cobrancaId, pixDoTotem);
    // Sem conexão (sem conta) com a autorização: recusado.
    expect(await gravarDireto(t, b.prato, { conexao: null, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 } })).toMatch(/conexão|loja_pedido_autorizacao_com_conexao|loja_pedido_do_totem/);
  });

  it("revisão do PR 567, L1: gravando direto, um prêmio trocado por outro de mesmos pontos e a autorização vencida: o banco recusa", async () => {
    const b = await base("20");
    const outroPremio = (await salvarPremio(db, socio, { nome: nome("Outro café do Clube"), pontos: 100, produtoId: b.cafe })).id;
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 300);
    await conectar(t, c);
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    await usarNoCelular(c, pedida.digitos);
    const cx = await conexaoAberta(t);
    const comPremio = (premioId: number) => ({ conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube" as const, centavos: 129 }, premio: { premioId, produtoId: b.cafe, pontos: 100 }, pontos: 24 });
    // O certo passa; o outro prêmio (os mesmos pontos, o mesmo valor, o mesmo desconto): só a lista dos prêmios muda, e recusa.
    expect(await gravarDireto(t, b.prato, comPremio(b.premio))).toBe("aceito");
    expect(await gravarDireto(t, b.prato, comPremio(outroPremio))).toMatch(SEM_AUTORIZACAO);
    // Vencida (os 10 minutos), com tudo o mais certo: recusa.
    await semGatilhos(sql`UPDATE totem_conta_autorizacao SET pedida_em = now() - interval '11 minutes', expira_em = now() - interval '1 minute' WHERE id = ${pedida.autorizacaoId}::bigint`);
    expect(await gravarDireto(t, b.prato, comPremio(b.premio))).toMatch(SEM_AUTORIZACAO);
    expect(await saldo(c.contaId)).toBe(300);
  });

  it("revisão do PR 567, L2: só o papel do totem abre pedido com o autor técnico do totem (nem a gestão, nem a loja, nem mudando depois)", async () => {
    const t = await novoTotem();
    const autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
    const abrir = (b: Banco) => sql`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, 'balcao', 'loja', ${autor})`.execute(b);
    const SO_O_TOTEM = /Só o totem abre pedido com o autor técnico do totem|permission denied|permissão negada/;
    expect(await erroDoBanco(abrir(app))).toMatch(/Só o totem abre pedido com o autor técnico do totem/);
    expect(await erroDoBanco(abrir(worker))).toMatch(SO_O_TOTEM);
    expect(await erroDoBanco(abrir(loja))).toMatch(SO_O_TOTEM);
    const outro = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${t.unidadeId}, 'balcao', 'loja', ${socio.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    expect(await erroDoBanco(sql`UPDATE pedido SET aberto_por = ${autor} WHERE id = ${outro}`.execute(app))).toMatch(/Só o totem abre pedido com o autor técnico do totem/);
  });

  it("autorizado fora do serviço, a pessoa entra no turno: o Clube e a troca não entram (o Pagar recusa; direto no banco, também); nada sai do saldo", async () => {
    const b = await base("10");
    const t = await novoTotem();
    const c = await novaConta();
    await darPontos(c.contaId, 300);
    const func = await funcionarioDaConta(c, { deTurno: false });
    // A chave "não" do desconto de funcionário: sobra o Clube, que vale fora do serviço.
    await mudarChaveDoDesconto(db, dono, func.usuarioId, { ligado: false });
    await conectar(t, c);
    expect((await revisar(t, pedido(b.prato, 1, [b.premio]))).conta!.desconto).toMatchObject({ tipo: "clube", centavos: 129 });
    const pedida = await pedir(t, pedido(b.prato, 1, [b.premio]));
    await usarNoCelular(c, pedida.digitos);
    // Entrou no turno (a gestão): em serviço.
    await atorDoCargo(db, "atendente", func.login);
    expect((await erroDe(pagar(t, pedido(b.prato, 1, [b.premio]), PRATO - 129, { autorizacaoId: pedida.autorizacaoId }))).message).toBe(CONFIRMACAO_NAO_VALE);
    // O servidor do totem adulterado, com a mesma autorização: o banco recusa o Clube e a troca em serviço.
    const cx = await conexaoAberta(t);
    expect(
      await gravarDireto(t, b.prato, { conexao: cx, autorizacao: pedida.autorizacaoId, desconto: { tipo: "clube", centavos: 129 }, premio: { premioId: b.premio, produtoId: b.cafe, pontos: 100 } }),
    ).toMatch(/Em serviço/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE totem_id = ${t.id}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await saldo(c.contaId)).toBe(300);
  });
});
