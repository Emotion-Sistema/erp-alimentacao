/**
 * Segurança S8e do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0227; decisão 0059, adendo S8e; achado da revisão
 * do PR 778). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO.
 * A mesma regra da S8b para mais cinco tabelas: a loja só grava em nome do cliente da sessão da conta desta transação (ou, no
 * aviso do pedido, do link do pedido desta transação):
 *   - o ataque (antes aceito): o aceite (LGPD), o registro da conta, o pedido de convênio, o fim das ofertas no celular e o fim
 *     dos avisos do pedido de OUTRO cliente, sem a sessão ou o link dele: recusados;
 *   - os caminhos de verdade continuam: o "Parar os avisos" pelo link (também do convidado), parar as ofertas no aparelho,
 *     sair da conta (os avisos param), mudar as alergias (o aceite), pedir o convênio, baixar a cópia dos dados.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  contaDaSessao,
  copiaDosDadosDaConta,
  desligarContaDoConvenio,
  desligarContaDoFuncionario,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  inscreverParaAvisos,
  ligarContaAoConvenio,
  ligarOfertasNoAparelho,
  mudarAlergiasDoClube,
  pagarPedidoOnline,
  pararAvisos,
  pararOfertasNoAparelho,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  sairDaContaDoCliente,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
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
  const email = `proprio.${s}.${++n}@exemplo.com`;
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
type Conta = Awaited<ReturnType<typeof novaConta>>;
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
  const chave = `s8e-${randomUUID()}`;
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
  const cat = (await salvarCategoria(db, socio, { nome: `Próprio S8e ${s}` }))
    .id;
  const chapa = (
    await salvarTipoDeProducao(db, socio, {
      nome: `Chapa S8e ${s}`,
      area: "cozinha",
    })
  ).id;
  const carne = (
    await salvarIngrediente(db, socio, {
      nome: `Carne S8e ${s}`,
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
      nome: `Burger S8e ${s}`,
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

describe("em nome de outro cliente (o ataque da revisão do PR 778)", () => {
  it("o aceite (LGPD), o registro e o pedido de convênio da conta de outro: recusados sem sessão e com a sessão de outra conta", async () => {
    const vitima = await novaConta();
    const atacante: Conta = await novaConta();
    for (const q of [
      sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${vitima.contaId}, 'alergias', ${VERSAO_DO_ACEITE_DAS_ALERGIAS})`,
      sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${vitima.contaId}, 'ofertas', ${VERSAO_DO_ACEITE_DAS_OFERTAS})`,
      sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${vitima.contaId}, 'saiu_de_todos')`,
      sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${vitima.contaId}, 'ZZZ-999')`,
    ]) {
      await recusado(comSegredos({}, q));
      await recusado(comSegredos({ sessao: atacante.segredo }, q));
    }
    expect(
      await conta(
        sql`SELECT 1 FROM cliente_aceite WHERE conta_id = ${vitima.contaId} AND tipo <> 'conta'`,
      ),
    ).toBe(0);
    expect(
      await conta(
        sql`SELECT 1 FROM cliente_convenio_pedido WHERE conta_id = ${vitima.contaId}`,
      ),
    ).toBe(0);
  });

  it("o fim das ofertas no celular de outro membro: recusado sem sessão e com a sessão de outra conta; as ofertas continuam", async () => {
    const vitima = await membroComOfertas();
    const atacante = await novaConta();
    const q = sql`INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo) VALUES (${vitima.inscricao}, 'cliente')`;
    await recusado(comSegredos({}, q));
    await recusado(comSegredos({ sessao: atacante.segredo }, q));
    expect(
      await conta(
        sql`SELECT 1 FROM clube_ofertas_inscricao_fim WHERE inscricao_id = ${vitima.inscricao}`,
      ),
    ).toBe(0);
  });

  it("o fim dos avisos do pedido de outro cliente: recusado sem link, com o link de outro pedido e com uma sessão qualquer", async () => {
    const vitima = await pedidoComAvisos();
    const outro = await pedidoComAvisos();
    const atacante = await novaConta();
    const q = sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) VALUES (${vitima.inscricao}, 'cliente')`;
    await recusado(comSegredos({}, q));
    await recusado(comSegredos({ link: outro.link }, q));
    await recusado(comSegredos({ link: randomUUID() }, q));
    await recusado(comSegredos({ sessao: atacante.segredo }, q));
    expect(
      await conta(
        sql`SELECT 1 FROM loja_aviso_inscricao_fim WHERE inscricao_id = ${vitima.inscricao}`,
      ),
    ).toBe(0);
  });

  it("B1 da revisão do PR 797: a entrada no Clube direto pela função, com a conta de outro, é recusada (sem sessão e com a de outra conta)", async () => {
    const vitima = await novaConta();
    const atacante = await novaConta();
    const q = sql`SELECT clube_entrada_conferir(${vitima.contaId}, ${"b".repeat(64)}, 'v1.AA.AA.AA', '1990-05-10'::date, '36010010',
      ${JSON.stringify({ ...ENDERECO, complemento: complementoDeTeste() })}::jsonb, true, ${["ovos"]}::text[], false,
      ${VERSAO_DO_ACEITE_DO_CLUBE}, ${VERSAO_DO_ACEITE_DAS_OFERTAS}, ${VERSAO_DO_ACEITE_DAS_ALERGIAS})`;
    await recusado(comSegredos({}, q));
    await recusado(comSegredos({ sessao: atacante.segredo }, q));
    // Nada gravado: nem os 3 aceites, nem o evento, nem o membro.
    expect(await conta(sql`SELECT 1 FROM cliente_aceite WHERE conta_id = ${vitima.contaId} AND tipo <> 'conta'`)).toBe(0);
    expect(await conta(sql`SELECT 1 FROM clube_membro WHERE conta_id = ${vitima.contaId}`)).toBe(0);
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${vitima.contaId} AND tipo <> 'criada' AND tipo <> 'entrou'`)).toBe(0);
  });

  it("B1 da revisão do PR 797: a inscrição das ofertas com o resumo do aparelho de outro membro é recusada; a dele continua", async () => {
    const vitima = await membroComOfertas();
    const atacante = await membroComOfertas();
    const resumo = (await sql<{ r: Buffer }>`SELECT endpoint_resumo AS r FROM clube_ofertas_inscricao WHERE id = ${vitima.inscricao}`.execute(loja)).rows[0]!.r;
    const sessaoDe = async (c: { segredo: string }) => (await contaDaSessao(loja, c.segredo))!.sessaoId;
    const outro = aparelhoFalso().inscricao;
    const inserir = (c: { contaId: number }, sessao: string, r: Buffer) =>
      sql`INSERT INTO clube_ofertas_inscricao (conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
        VALUES (${c.contaId}, ${sessao}, ${outro.endpoint}, ${outro.keys.p256dh}, ${outro.keys.auth}, ${r})`;
    // Com a própria sessão, mas o resumo do aparelho da vítima: recusado (antes, o gatilho do dono encerrava a dela).
    await recusado(comSegredos({ sessao: atacante.segredo }, inserir(atacante, await sessaoDe(atacante), resumo)));
    // A conta da vítima sem a sessão dela (nenhuma, ou a do atacante).
    await recusado(comSegredos({}, inserir(vitima, await sessaoDe(vitima), resumo)));
    await recusado(comSegredos({ sessao: atacante.segredo }, inserir(vitima, await sessaoDe(vitima), resumo)));
    // A linha certinha da vítima (a sessão dela, o resumo do endereço enviado), mas sem o segredo dela nesta transação.
    const certa = sql`INSERT INTO clube_ofertas_inscricao (conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
      VALUES (${vitima.contaId}, ${await sessaoDe(vitima)}, ${outro.endpoint}, ${outro.keys.p256dh}, ${outro.keys.auth},
        sha256(convert_to(${`loja-aviso:${outro.endpoint}`}, 'UTF8')))`;
    await recusado(comSegredos({}, certa));
    await recusado(comSegredos({ sessao: atacante.segredo }, certa));
    // A sessão do atacante, mas a linha com a sessão de outra conta.
    await recusado(comSegredos({ sessao: atacante.segredo }, inserir(atacante, await sessaoDe(vitima), resumo)));
    expect(await conta(sql`SELECT 1 FROM clube_ofertas_inscricao_fim WHERE inscricao_id = ${vitima.inscricao}`)).toBe(0);
  });

  it("L3 da revisão do PR 797: a sessão encerrada em outra hora, a vencida e várias linhas num comando só: recusadas", async () => {
    const vitima = await novaConta();
    const dono = await novaConta();
    const encerrada = await novaConta();
    const vencida = await novaConta();
    // Encerrada antes (não nesta transação) e vencida: no banco de teste, pelo dono do banco.
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE resumo = sha256(convert_to(${encerrada.segredo}, 'UTF8'))`.execute(db);
    // Vencida: uma sessão da conta com o prazo no passado, gravada pelo dono do banco (no banco de teste).
    const segredoVencido = randomBytes(32).toString("base64url");
    await sql`INSERT INTO cliente_sessao (conta_id, resumo, criada_em, expira_em)
      VALUES (${vencida.contaId}, sha256(convert_to(${segredoVencido}, 'UTF8')), now() - interval '91 days', now() - interval '1 second')`.execute(db);
    const q = (c: { contaId: number }) => sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${c.contaId}, 'saiu')`;
    await recusado(comSegredos({ sessao: encerrada.segredo }, q(encerrada)));
    await recusado(comSegredos({ sessao: segredoVencido }, q(vencida)));
    // Várias linhas num comando só: a do próprio cliente e a de outro. O gatilho confere cada linha: tudo recusado.
    await recusado(
      comSegredos(
        { sessao: dono.segredo },
        sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${dono.contaId}, 'saiu'), (${vitima.contaId}, 'saiu')`,
      ),
    );
    await recusado(
      comSegredos(
        { sessao: dono.segredo },
        sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) SELECT x, 'ofertas', ${VERSAO_DO_ACEITE_DAS_OFERTAS} FROM unnest(${[dono.contaId, vitima.contaId]}::int[]) x`,
      ),
    );
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id IN (${dono.contaId}, ${vitima.contaId}, ${encerrada.contaId}, ${vencida.contaId}) AND tipo = 'saiu'`)).toBe(0);
  });
});

describe("os caminhos de verdade continuam", () => {
  it('o "Parar os avisos" pelo link do pedido (convidado) e parar as ofertas no aparelho', async () => {
    const p = await pedidoComAvisos();
    await pararAvisos(loja, p.link, {
      endpoint: p.aparelho.inscricao.endpoint,
    });
    expect(
      await conta(
        sql`SELECT 1 FROM loja_aviso_inscricao_fim WHERE inscricao_id = ${p.inscricao} AND motivo = 'cliente'`,
      ),
    ).toBe(1);
    const m = await membroComOfertas();
    await pararOfertasNoAparelho(loja, m.segredo, {
      endpoint: m.aparelho.inscricao.endpoint,
    });
    expect(
      await conta(
        sql`SELECT 1 FROM clube_ofertas_inscricao_fim WHERE inscricao_id = ${m.inscricao} AND motivo = 'cliente'`,
      ),
    ).toBe(1);
  });

  it("mudar as alergias (o aceite), pedir o convênio, baixar a cópia e sair da conta (o registro): gravados", async () => {
    const m = await membroComOfertas();
    await mudarAlergiasDoClube(loja, m.segredo, {
      alergias: { alergenicos: ["gluten"], outra: false },
      versao: VERSAO_DO_ACEITE_DAS_ALERGIAS,
    });
    await ligarContaAoConvenio(loja, m.segredo, { codigo: "ZZZ-999" });
    await copiaDosDadosDaConta(loja, m.segredo, {});
    await sairDaContaDoCliente(loja, m.segredo);
    expect(
      await conta(
        sql`SELECT 1 FROM cliente_aceite WHERE conta_id = ${m.contaId} AND tipo = 'alergias'`,
      ),
    ).toBe(1);
    expect(
      await conta(
        sql`SELECT 1 FROM cliente_convenio_pedido WHERE conta_id = ${m.contaId}`,
      ),
    ).toBe(1);
    const tipos = (
      await sql<{
        tipo: string;
      }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${m.contaId} ORDER BY id`.execute(
        db,
      )
    ).rows.map((x) => x.tipo);
    expect(tipos).toEqual(
      expect.arrayContaining([
        "alergias_mudaram",
        "convenio_pedido",
        "copia_baixada",
        "saiu",
      ]),
    );
    // Saiu da conta: as ofertas do aparelho dela terminam (a regra do banco que já existia).
  });
});

/** Roda `fn` com a sessão terminando logo antes da consulta que começa com `inicio` (a outra aba que sai no meio). */
async function comASessaoTerminandoAntesDe<T>(inicio: string, segredo: string, fn: () => Promise<T>): Promise<{ corrida: boolean; r: T | null; e: { codigo?: string; message: string; code?: string } | null }> {
  const original = pg.Client.prototype.query;
  let corrida = true;
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    if (corrida && typeof args[0] === "string" && args[0].trimStart().startsWith(inicio)) {
      corrida = false;
      return sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE resumo = sha256(convert_to(${segredo}, 'UTF8')) AND encerrada_em IS NULL`
        .execute(db)
        .then(() => (original as (...a: unknown[]) => unknown).apply(this, args));
    }
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof pg.Client.prototype.query;
  try {
    const r = await fn();
    return { corrida: !corrida, r, e: null };
  } catch (x) {
    return { corrida: !corrida, r: null, e: x as { codigo?: string; message: string } };
  } finally {
    pg.Client.prototype.query = original;
  }
}
const ENTRE_DE_NOVO = { codigo: "nao_autenticado", message: "Entre na sua conta de novo (o código chega no e-mail)." };
const saidas = async (contaId: number) => conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${contaId} AND tipo = 'saiu'`);

describe("a sessão que termina no meio (revisão do PR 797)", () => {
  it("B2: dois \"Sair\" ao mesmo tempo respondem os dois que saiu; o registro fica um só", async () => {
    // Ao mesmo tempo, de verdade (8 vezes): antes da correção, o segundo dava 42501 em todas.
    for (let i = 0; i < 8; i++) {
      const c = await novaConta();
      const r = await Promise.allSettled([sairDaContaDoCliente(loja, c.segredo), sairDaContaDoCliente(loja, c.segredo)]);
      expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await saidas(c.contaId)).toBe(1);
      expect(await contaDaSessao(loja, c.segredo)).toBeNull();
    }
    // A corrida certa: o outro "Sair" termina entre a leitura da sessão e o fim. Este responde que saiu, sem gravar nada.
    const c = await novaConta();
    const x = await comASessaoTerminandoAntesDe("UPDATE cliente_sessao SET encerrada_em = now() WHERE id", c.segredo, () => sairDaContaDoCliente(loja, c.segredo));
    expect(x).toMatchObject({ corrida: true, r: { ok: true }, e: null });
    expect(await saidas(c.contaId)).toBe(0);
  });

  it("L1: pedir o convênio, parar as ofertas e baixar a cópia com a sessão terminada no meio pedem para entrar de novo", async () => {
    const c = await membroComOfertas();
    const convenio = await comASessaoTerminandoAntesDe("SELECT pg_advisory_xact_lock(hashtext($1))", c.segredo, () => ligarContaAoConvenio(loja, c.segredo, { codigo: "ZZZ-999" }));
    expect(convenio).toMatchObject({ corrida: true, e: ENTRE_DE_NOVO });
    const d = await membroComOfertas();
    const ofertas = await comASessaoTerminandoAntesDe("INSERT INTO clube_ofertas_inscricao_fim", d.segredo, () => pararOfertasNoAparelho(loja, d.segredo, { endpoint: d.aparelho.inscricao.endpoint }));
    expect(ofertas).toMatchObject({ corrida: true, e: ENTRE_DE_NOVO });
    const e = await novaConta();
    const copia = await comASessaoTerminandoAntesDe("INSERT INTO cliente_evento (conta_id, tipo) VALUES ($1, 'copia_baixada')", e.segredo, () => copiaDosDadosDaConta(loja, e.segredo, {}));
    expect(copia).toMatchObject({ corrida: true, e: ENTRE_DE_NOVO });
    // Nada gravado em nenhum dos três.
    expect(await conta(sql`SELECT 1 FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId}`)).toBe(0);
    expect(await conta(sql`SELECT 1 FROM clube_ofertas_inscricao_fim WHERE inscricao_id = ${d.inscricao}`)).toBe(0);
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${e.contaId} AND tipo = 'copia_baixada'`)).toBe(0);
  });

  it("L2: desligar o funcionário e o convênio gravam o fim e o registro juntos (sessão terminada no meio: nenhum dos dois)", async () => {
    const c = await novaConta();
    await sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${c.contaId}, 'ZZZ-998')`.execute(db);
    // A sessão termina depois do fim e antes do registro: os dois desfeitos (antes, o fim ficava sem o registro).
    const x = await comASessaoTerminandoAntesDe("INSERT INTO cliente_evento (conta_id, tipo) VALUES ($1, $2)", c.segredo, () => desligarContaDoConvenio(loja, c.segredo));
    expect(x).toMatchObject({ corrida: true, e: ENTRE_DE_NOVO });
    expect(await conta(sql`SELECT 1 FROM cliente_convenio_fim f JOIN cliente_convenio_pedido p ON p.id = f.pedido_id WHERE p.conta_id = ${c.contaId}`)).toBe(0);
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${c.contaId} AND tipo = 'convenio_desligado'`)).toBe(0);
    // Com a sessão valendo: os dois.
    const d = await novaConta();
    await sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${d.contaId}, 'ZZZ-997')`.execute(db);
    await desligarContaDoConvenio(loja, d.segredo);
    expect(await conta(sql`SELECT 1 FROM cliente_convenio_fim f JOIN cliente_convenio_pedido p ON p.id = f.pedido_id WHERE p.conta_id = ${d.contaId}`)).toBe(1);
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${d.contaId} AND tipo = 'convenio_desligado'`)).toBe(1);
    // O funcionário: sem vínculo, nada a desligar e nenhum registro; a sessão terminada no meio pede para entrar de novo.
    const f = await novaConta();
    const y = await comASessaoTerminandoAntesDe("INSERT INTO cliente_funcionario_fim", f.segredo, () => desligarContaDoFuncionario(loja, f.segredo));
    expect(y.corrida).toBe(true);
    expect(await conta(sql`SELECT 1 FROM cliente_evento WHERE conta_id = ${f.contaId} AND tipo = 'funcionario_desligado'`)).toBe(0);
  });
});
