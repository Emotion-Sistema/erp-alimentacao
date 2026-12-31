/**
 * Segurança S8g do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0237; decisão 0059, adendo S8g; achado da revisão
 * do PR 797). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO e de DINHEIRO
 * (os pontos, a troca por prêmio e o presente do Clube).
 *   - o ataque (antes aceito): o pedido online com a conta de OUTRO cliente, os avisos do pedido de outro (pelo número da
 *     sessão, ou sem nada no de convidado) e as funções que recebem só o número da conta (o carrinho do Clube, o código de
 *     funcionário, a cortesia de aniversário), sem o segredo da sessão dele: recusados;
 *   - os caminhos de verdade continuam: o pedido da própria conta, os avisos pelo link (convidado e conta).
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  contaDaSessao,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  guardarNaContaDoCliente,
  inscreverParaAvisos,
  ligarOfertasNoAparelho,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import {
  abrirSempre,
  atorDoCargo,
  bancoDaLoja,
  bancoDeTeste,
  complementoDeTeste,
  prepararDados,
  telefoneDeTeste,
} from "./apoio";
import { aparelhoFalso } from "./servidor-de-push-falso";

let db: Banco;
let loja: Banco;
let socio: Ator;
let burger: number;
let pix: ProvedorPixSimulado;
const s = randomUUID()
  .slice(0, 6)
  .replace(/[^a-z0-9]/g, "x");
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({
  dia,
  modo: "todo_horario",
  inicio: null,
  fim: null,
}));
const REGRAS_DO_CLUBE = {
  ligado: true,
  descontoPb: 0,
  todasAsCategorias: true,
  categorias: [],
  tetoDescontoCentavos: null,
  pontosPorReal: 0,
  horarios: TODO_DIA,
};
const REGRAS = {
  aceitaEntrega: true,
  aceitaRetirada: true,
  pedidoMinimoCentavos: 0,
  freteGratisAcimaCentavos: null,
  limitePorFaixa: null,
  faixaMinutos: 30,
  prazoExtraMin: 0,
};
const ENDERECO = {
  rua: "Rua do Próprio Cliente",
  numero: "227",
  bairro: "Centro",
  cidade: "Juiz de Fora",
  uf: "MG",
};
const SO_DO_PROPRIO =
  /só grava em nome do próprio cliente \(o da sessão da conta ou o do link do pedido, nesta transação\)/;

async function recusado(p: Promise<unknown>) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(SO_DO_PROPRIO);
  expect(e!.code).toBe("42501");
}
async function novaConta() {
  const email = `pedido.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(
    loja,
    { email },
    enviadorSimulado,
  );
  const r = await entrarComCodigo(loja, {
    email,
    codigo: codigoDeTeste,
    cadastro: {
      nome: `Cliente Próprio ${s}`,
      telefone: telefoneDeTeste(),
      aceite: true,
      versaoDoAceite: VERSAO_DO_ACEITE,
    },
  });
  if (!r.entrou) throw new Error("não entrou");
  return {
    email,
    segredo: r.segredo,
    contaId: (await contaDaSessao(loja, r.segredo))!.contaId,
  };
}
/** Um membro do Clube com as ofertas aceitas e um aparelho ligado às ofertas. */
async function membroComOfertas() {
  const c = await novaConta();
  await entrarNoClube(
    loja,
    c.segredo,
    {
      cpf: cpfFicticio(),
      nascimento: "1990-05-10",
      cep: "36010-010",
      endereco: { ...ENDERECO, complemento: complementoDeTeste() },
      aceites: {
        clube: VERSAO_DO_ACEITE_DO_CLUBE,
        ofertas: VERSAO_DO_ACEITE_DAS_OFERTAS,
      },
    },
    { ip: `198.51.100.${++n % 250}` },
  );
  const a = aparelhoFalso();
  await ligarOfertasNoAparelho(loja, c.segredo, a.inscricao);
  const inscricao = (
    await sql<{
      id: number;
    }>`SELECT max(id)::int AS id FROM clube_ofertas_inscricao WHERE conta_id = ${c.contaId}`.execute(
      db,
    )
  ).rows[0]!.id;
  return { ...c, aparelho: a, inscricao };
}
/** Um pedido Pix de convidado (esperando o pagamento), com os avisos ligados num aparelho pelo link. */
async function pedidoComAvisos() {
  const chave = `s8g-${randomUUID()}`;
  const { acompanhar } = await pagarPedidoOnline(
    loja,
    {
      chave,
      receber: "retirada",
      itens: [{ produtoId: burger, quantidade: 1 }],
      cliente: { nome: "Convidado Fictício", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 2500,
    },
    { contaId: null },
    pix,
  );
  const a = aparelhoFalso();
  await inscreverParaAvisos(loja, acompanhar, a.inscricao, {
    contaId: null,
    sessaoId: null,
  });
  const inscricao = (
    await sql<{
      id: number;
    }>`SELECT max(i.id)::int AS id FROM loja_aviso_inscricao i JOIN loja_pedido o ON o.id = i.loja_pedido_id WHERE o.chave = loja_chave_resumo(${chave})`.execute(
      db,
    )
  ).rows[0]!.id;
  return { link: acompanhar, aparelho: a, inscricao };
}
const comSegredos = (
  o: { sessao?: string; link?: string },
  q: ReturnType<typeof sql>,
) =>
  loja.transaction().execute(async (trx) => {
    if (o.sessao !== undefined)
      await sql`SELECT set_config('erp.loja_sessao', ${o.sessao}, true)`.execute(
        trx,
      );
    if (o.link !== undefined)
      await sql`SELECT set_config('erp.loja_link', ${o.link}, true)`.execute(
        trx,
      );
    await q.execute(trx);
  });
const conta = async (sqlDe: ReturnType<typeof sql>) =>
  (await sqlDe.execute(db)).rows.length;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  const cat = (await salvarCategoria(db, socio, { nome: `Próprio S8g ${s}` }))
    .id;
  const chapa = (
    await salvarTipoDeProducao(db, socio, {
      nome: `Chapa S8g ${s}`,
      area: "cozinha",
    })
  ).id;
  const carne = (
    await salvarIngrediente(db, socio, {
      nome: `Carne S8g ${s}`,
      unidadeBase: "g",
      area: "cozinha",
    })
  ).id;
  await registrarEntrada(db, socio, {
    itens: [
      {
        ingredienteId: carne,
        quantidade: "100000",
        local: "em_uso",
        valorCentavos: 10_000,
      },
    ],
  });
  burger = (
    await salvarProduto(db, socio, {
      nome: `Burger S8g ${s}`,
      categoriaId: cat,
      precoCentavos: 2500,
      tipoProducaoId: chapa,
      tempoPreparoMin: 10,
    })
  ).id;
  await salvarFicha(db, socio, {
    tipo: "produto",
    produtoId: burger,
    receita: {
      rende: "1",
      itens: [{ ingredienteId: carne, quantidade: "150" }],
    },
  });
  await salvarConfigDaLojaOnline(db, socio, {
    ...REGRAS,
    pagamentoOnline: true,
    porcentoDoLivre: 100,
    porcentoGeralDoLivre: 100,
  });
  pix = new ProvedorPixSimulado(db);
}, 120_000);
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, socio, {
    ...REGRAS,
    pagamentoOnline: false,
  });
  await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
  await abrirSempre(db);
  await loja.destroy();
  await db.destroy();
});

const corpoDoPedido = () => ({
  chave: `s8g-${randomUUID()}`,
  receber: "retirada",
  itens: [{ produtoId: burger, quantidade: 1 }],
  cliente: { nome: "Cliente Fictício", telefone: telefoneDeTeste() },
  forma: "pix",
  totalVistoCentavos: 2500,
});
/**
 * A loja invadida: o mesmo INSERT do pedido online, mas trocando o segredo da sessão desta transação logo antes (o código
 * da loja confere a sessão antes; quem tem o SQL da loja pula essa conferência e grava direto).
 */
async function comOSegredoTrocadoNoPedido(segredo: string, fn: () => Promise<unknown>): Promise<void> {
  const original = pg.Client.prototype.query as (...a: unknown[]) => Promise<unknown>;
  let doBanco: unknown = null;
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    if (typeof args[0] === "string" && args[0].trimStart().startsWith("INSERT INTO loja_pedido ("))
      return original
        .apply(this, ["SELECT set_config('erp.loja_sessao', $1, true)", [segredo]])
        .then(() => original.apply(this, args))
        .catch((e: unknown) => {
          doBanco = e;
          throw e;
        });
    return original.apply(this, args);
  } as typeof pg.Client.prototype.query;
  try {
    // O código da loja traduz a recusa ("Entre de novo"); o que vale aqui é a recusa do próprio banco, guardada acima.
    await fn().catch(() => undefined);
  } finally {
    pg.Client.prototype.query = original as typeof pg.Client.prototype.query;
  }
  if (doBanco === null) throw new Error("o banco aceitou o pedido");
  throw doBanco;
}
const pedidosDa = (contaId: number) => conta(sql`SELECT 1 FROM loja_pedido WHERE conta_id = ${contaId}`);

describe("em nome de outro cliente (o ataque da revisão do PR 797)", () => {
  it("o pedido online com a conta de outro: recusado sem o segredo dela e com o segredo de outra conta; nada gravado", async () => {
    const vitima = await novaConta();
    const atacante = await novaConta();
    // O código da loja já recusa sem a sessão da vítima; a loja invadida grava o mesmo pedido sem ela (nenhum segredo, ou o
    // do atacante): o banco recusa.
    for (const segredo of ["", atacante.segredo])
      await recusado(comOSegredoTrocadoNoPedido(segredo, () => pagarPedidoOnline(loja, corpoDoPedido(), { contaId: vitima.contaId, segredoDaConta: vitima.segredo }, pix)));
    expect(await pedidosDa(vitima.contaId)).toBe(0);
    // O da própria conta, com o segredo dela: gravado.
    await pagarPedidoOnline(loja, corpoDoPedido(), { contaId: vitima.contaId, segredoDaConta: vitima.segredo }, pix);
    expect(await pedidosDa(vitima.contaId)).toBe(1);
  });

  it("os avisos do pedido de outro: sem o link (convidado) e, no pedido da conta, só com o número da sessão: recusados", async () => {
    const convidado = await pedidoComAvisos();
    const outro = await pedidoComAvisos();
    const pedidoDe = async (link: string) =>
      (await sql<{ id: number }>`SELECT loja_pedido_id AS id FROM loja_pedido_link WHERE resumo = sha256(convert_to(${`loja-acompanhar:${link}`}, 'UTF8'))`.execute(db)).rows[0]!.id;
    const a = aparelhoFalso().inscricao;
    const inscrever = (pedidoId: number, sessaoId: string | null) =>
      sql`INSERT INTO loja_aviso_inscricao (loja_pedido_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
        VALUES (${pedidoId}, ${sessaoId}, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(convert_to(${`loja-aviso:${a.endpoint}`}, 'UTF8')), 'aguardando')`;
    const p = await pedidoDe(convidado.link);
    await recusado(comSegredos({}, inscrever(p, null)));
    await recusado(comSegredos({ link: outro.link }, inscrever(p, null)));
    // O pedido de uma conta: o número da sessão dela sem o segredo, ou com o segredo de outra conta.
    const dona = await novaConta();
    const atacante = await novaConta();
    const { acompanhar } = await pagarPedidoOnline(loja, corpoDoPedido(), { contaId: dona.contaId, segredoDaConta: dona.segredo }, pix);
    const daConta = await pedidoDe(acompanhar);
    const sessaoDaDona = (await contaDaSessao(loja, dona.segredo))!.sessaoId;
    await recusado(comSegredos({ link: acompanhar }, inscrever(daConta, sessaoDaDona)));
    await recusado(comSegredos({ link: acompanhar, sessao: atacante.segredo }, inscrever(daConta, sessaoDaDona)));
    expect(await conta(sql`SELECT 1 FROM loja_aviso_inscricao WHERE loja_pedido_id = ${daConta}`)).toBe(0);
    // O caminho de verdade: a dona, com o link e o segredo dela.
    await inscreverParaAvisos(loja, acompanhar, aparelhoFalso().inscricao, { contaId: dona.contaId, sessaoId: sessaoDaDona, segredo: dona.segredo });
    expect(await conta(sql`SELECT 1 FROM loja_aviso_inscricao WHERE loja_pedido_id = ${daConta}`)).toBe(1);
  });

  it("as funções que recebem só o número da conta (carrinho do Clube, código de funcionário, cortesia): recusadas sem o segredo", async () => {
    const vitima = await membroComOfertas();
    const atacante = await novaConta();
    for (const q of [
      sql`SELECT clube_carrinho_guardar(${vitima.contaId}, ${`s8g-${randomUUID()}`}, ${JSON.stringify([{ produtoId: burger, quantidade: 1 }])}::jsonb)`,
      sql`SELECT loja_codigo_tentar(${vitima.contaId}, 'ABCDEFGHJK')`,
      sql`SELECT clube_cortesia_pedir(${vitima.contaId})`,
      sql`SELECT * FROM loja_codigo_usar(1, ${vitima.contaId})`,
    ]) {
      await recusado(comSegredos({}, q));
      await recusado(comSegredos({ sessao: atacante.segredo }, q));
    }
    // Nada gravado: nem a tentativa de código na conta da vítima.
    expect(await conta(sql`SELECT 1 FROM loja_codigo_tentativa WHERE conta_id = ${vitima.contaId}`)).toBe(0);
    // Com o segredo da própria conta, a função responde (o código inventado não acha nada).
    await comSegredos({ sessao: vitima.segredo }, sql`SELECT loja_codigo_tentar(${vitima.contaId}, 'ABCDEFGHJK')`);
    expect(await conta(sql`SELECT 1 FROM loja_codigo_tentativa WHERE conta_id = ${vitima.contaId}`)).toBe(1);
  });
});

describe("L1 da revisão do PR 797: a sessão nula na linha", () => {
  it("a inscrição das ofertas e a dos avisos do pedido da conta, sem a sessão na linha: recusadas logo na regra da loja", async () => {
    const m = await membroComOfertas();
    const a = aparelhoFalso().inscricao;
    // Sem sessão nenhuma nesta transação e sem a sessão na linha ("nula com nula", que antes passava pela regra da loja).
    await recusado(
      comSegredos(
        {},
        sql`INSERT INTO clube_ofertas_inscricao (conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
          VALUES (${m.contaId}, NULL, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(convert_to(${`loja-aviso:${a.endpoint}`}, 'UTF8')))`,
      ),
    );
    const { acompanhar } = await pagarPedidoOnline(loja, corpoDoPedido(), { contaId: m.contaId, segredoDaConta: m.segredo }, pix);
    const pedido = (await sql<{ id: number }>`SELECT loja_pedido_id AS id FROM loja_pedido_link WHERE resumo = sha256(convert_to(${`loja-acompanhar:${acompanhar}`}, 'UTF8'))`.execute(db)).rows[0]!.id;
    await recusado(
      comSegredos(
        { link: acompanhar },
        sql`INSERT INTO loja_aviso_inscricao (loja_pedido_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
          VALUES (${pedido}, NULL, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(convert_to(${`loja-aviso:${a.endpoint}`}, 'UTF8')), 'aguardando')`,
      ),
    );
  });
});

describe("L1 da revisão do PR 806: o login de verdade da loja (erp_loja com senha, como na homologação)", () => {
  it("as quatro funções, chamadas com o login da loja (sem papel posto na conexão) e sem o segredo: recusadas", async () => {
    const vitima = await membroComOfertas();
    // O papel da loja com login e senha só durante este teste (no banco de teste; a homologação entra assim, pelo compose).
    const senha = randomBytes(18).toString("base64url");
    await sql.raw(`ALTER ROLE erp_loja LOGIN PASSWORD '${senha}'`).execute(db);
    const u = new URL(urlDoBancoDeTeste());
    u.username = "erp_loja";
    u.password = senha;
    u.searchParams.delete("options");
    const login = criarBanco(u.href, 1);
    try {
      // Quem está na conexão: o próprio erp_loja, sem SET ROLE.
      expect((await sql<{ s: string; r: string }>`SELECT session_user::text AS s, current_setting('role') AS r`.execute(login)).rows[0]).toEqual({ s: "erp_loja", r: "none" });
      for (const q of [
        sql`SELECT clube_carrinho_guardar(${vitima.contaId}, ${`s8g-${randomUUID()}`}, ${JSON.stringify([{ produtoId: burger, quantidade: 1 }])}::jsonb)`,
        sql`SELECT loja_codigo_tentar(${vitima.contaId}, 'ABCDEFGHJK')`,
        sql`SELECT clube_cortesia_pedir(${vitima.contaId})`,
        sql`SELECT * FROM loja_codigo_usar(1, ${vitima.contaId})`,
      ])
        await recusado(q.execute(login));
      expect(await conta(sql`SELECT 1 FROM loja_codigo_tentativa WHERE conta_id = ${vitima.contaId}`)).toBe(0);
    } finally {
      await login.destroy();
      await sql`ALTER ROLE erp_loja NOLOGIN PASSWORD NULL`.execute(db);
    }
  });
});

describe("L2 e L3 da revisão do PR 806: a sessão que termina no meio", () => {
  /** A sessão termina logo antes da consulta que começa com `inicio` (a outra aba que sai). */
  async function terminandoAntesDe(inicio: string, segredo: string, fn: () => Promise<unknown>) {
    const original = pg.Client.prototype.query as (...a: unknown[]) => Promise<unknown>;
    let corrida = false;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      if (!corrida && typeof args[0] === "string" && args[0].trimStart().startsWith(inicio)) {
        corrida = true;
        return sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE resumo = sha256(convert_to(${segredo}, 'UTF8')) AND encerrada_em IS NULL`
          .execute(db)
          .then(() => original.apply(this, args));
      }
      return original.apply(this, args);
    } as typeof pg.Client.prototype.query;
    try {
      return { corrida, e: await fn().then(() => null, (x: unknown) => x as { codigo?: string; message: string }) };
    } finally {
      pg.Client.prototype.query = original as typeof pg.Client.prototype.query;
    }
  }
  const ENTRE_DE_NOVO = { codigo: "nao_autenticado", message: "Entre na sua conta de novo (o código chega no e-mail)." };

  it("guardar o carrinho do Clube e ligar os avisos do pedido da conta pedem para entrar de novo (nunca o erro cru)", async () => {
    const m = await membroComOfertas();
    const carrinho = await terminandoAntesDe("SELECT clube_carrinho_guardar", m.segredo, () =>
      guardarNaContaDoCliente(loja, m.segredo, { carrinho: [{ produtoId: burger, quantidade: 1 }], chave: `s8g-${randomUUID()}` }),
    );
    expect(carrinho.e).toMatchObject(ENTRE_DE_NOVO);
    const d = await novaConta();
    const { acompanhar } = await pagarPedidoOnline(loja, corpoDoPedido(), { contaId: d.contaId, segredoDaConta: d.segredo }, pix);
    const sessaoId = (await contaDaSessao(loja, d.segredo))!.sessaoId;
    const avisos = await terminandoAntesDe("INSERT INTO loja_aviso_inscricao", d.segredo, () =>
      inscreverParaAvisos(loja, acompanhar, aparelhoFalso().inscricao, { contaId: d.contaId, sessaoId, segredo: d.segredo }),
    );
    expect(avisos.e).toMatchObject(ENTRE_DE_NOVO);
  });
});

