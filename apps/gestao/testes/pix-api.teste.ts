/**
 * Pix integrado pela API (E19 parte 1; decisão 0043), contra PostgreSQL real: as rotas do caixa (gerar com o
 * QR, situação, simular) e a rota PÚBLICA do aviso do provedor: só o provedor ligado, assinatura conferida,
 * aviso repetido sem segundo recebimento, corpo com tamanho máximo, limite de requisições e resposta sem nada
 * interno. Segredo do simulador: fictício, só aqui.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  criarTerminal,
  cpfFicticio, criarUsuario,
  enviarRodada,
  lancarItem,
  ProvedorPixSimulado,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  semear,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  type Ator,
  type CobrancaPix,
} from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { BASE, entrarPelaApi, req } from "./ajudas-da-api";

let db: Banco;
let provedor: ProvedorPixSimulado;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cookieDoCaixa: string;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `pix-api-${sufixo}-${++n}`;

/** O que o banco mandaria: o corpo exatamente como foi assinado e os cabeçalhos dele. */
function avisoPelaRede(aviso: { corpo: string; cabecalhos: Record<string, string> }, provedorNome = "simulador", extra: Record<string, string> = {}) {
  return r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/${provedorNome}`, { method: "POST", headers: { ...aviso.cabecalhos, ...extra }, body: aviso.corpo }), { provedor: provedorNome });
}

const entrarComo = async (login: string) => (await entrarPelaApi(db, login)).cookie;

/** Pedidos deste arquivo (encerrados no fim, para não poluir os outros arquivos). */
const criados: number[] = [];
async function pedidoEnviado(preco: number): Promise<number> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  criados.push(pedidoId);
  const p = await salvarProduto(db, gerente, { nome: `Prod pix api ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

/** O turno aberto do caixa (a API exige o da tela nas ações do caixa; revisão do PR 784). */
const turnoDoCaixa = async () => ((await (await r.verCaixa(req("/api/caixa", "GET", cookieDoCaixa))).json()) as { sessao: { id: number } }).sessao.id;
async function gerarPelaApi(pedidoId: number): Promise<CobrancaPix> {
  const resp = await r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", cookieDoCaixa, { pedidoId, chave: ch(), turno: await turnoDoCaixa() }));
  expect(resp.status).toBe(200);
  return (await resp.json()) as CobrancaPix;
}
const txidDe = async (id: number) => (await sql<{ txid: string }>`SELECT txid FROM pix_cobranca WHERE id = ${id}`.execute(db)).rows[0]!.txid;
const recebimentos = async (pedidoId: number) => Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  provedor = new ProvedorPixSimulado(db, { segredo: "segredo-ficticio-do-teste-da-api-pix", env: { NODE_ENV: "test" } });
  r.usarProvedorPix(() => provedor);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Pix api ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa pix api ${sufixo}`, area: "cozinha" })).id;
  const login = `pix.api.cx.${sufixo}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa pix api ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Pix api ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  cookieDoCaixa = await entrarComo(login);
});
afterAll(async () => {
  r.usarProvedorPix(() => null);
  delete process.env.CONFIAR_PROXY;
  // Não polui os outros arquivos (o banco de teste é o mesmo): os pedidos deste arquivo ainda abertos são encerrados
  // (o painel de contas e a tela da produção leem os abertos da loja, em lotes de 200 a 300). Regra de produção: igual.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-pix-api-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("rotas do caixa", () => {
  it("gerar devolve o QR em SVG; a situação vira Pago depois de simular; sem provedor, indisponível", async () => {
    expect(await (await r.verPixDoCaixa(req("/api/caixa/pix", "GET", cookieDoCaixa))).json()).toEqual({ disponivel: true, simulacao: true });
    const pedidoId = await pedidoEnviado(2150);
    const c = await gerarPelaApi(pedidoId);
    expect(c).toMatchObject({ estado: "aguardando", valorCentavos: 2150, simulacao: true });
    expect(c.qrSvg).toMatch(/^<svg/);
    const sit = (await (await r.verPixDoCaixa(req(`/api/caixa/pix?id=${c.id}`, "GET", cookieDoCaixa))).json()) as CobrancaPix;
    expect(sit.estado).toBe("aguardando");
    const simulado = await r.simularPixNoCaixa(req("/api/caixa/pix/simular", "POST", cookieDoCaixa, { id: c.id }));
    expect(simulado.status).toBe(200);
    const pago = (await (await r.verPixDoCaixa(req(`/api/caixa/pix?id=${c.id}`, "GET", cookieDoCaixa))).json()) as CobrancaPix;
    expect(pago.estado).toBe("paga");
    expect(pago.qrSvg).toBeUndefined();
    expect(await recebimentos(pedidoId)).toBe(1);
    // Com o provedor desligado (produção sem banco real): indisponível, e simular não existe.
    r.usarProvedorPix(() => null);
    try {
      expect(await (await r.verPixDoCaixa(req("/api/caixa/pix", "GET", cookieDoCaixa))).json()).toEqual({ disponivel: false, simulacao: false });
      expect((await r.simularPixNoCaixa(req("/api/caixa/pix/simular", "POST", cookieDoCaixa, { id: c.id }))).status).toBe(404);
      expect((await r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", cookieDoCaixa, { pedidoId: await pedidoEnviado(100), chave: ch(), turno: await turnoDoCaixa() }))).status).toBe(409);
    } finally {
      r.usarProvedorPix(() => provedor);
    }
  });

  it("atendente e cozinha não geram, não veem e não simulam (403)", async () => {
    for (const login of ["atendente", "cozinheira"]) {
      const cookie = await entrarComo(login);
      expect((await r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", cookie, { pedidoId: 1, chave: ch() }))).status).toBe(403);
      expect((await r.verPixDoCaixa(req("/api/caixa/pix?id=1", "GET", cookie))).status).toBe(403);
      expect((await r.simularPixNoCaixa(req("/api/caixa/pix/simular", "POST", cookie, { id: 1 }))).status).toBe(403);
      expect((await r.cancelarPixNoCaixa(req("/api/caixa/pix/cancelar", "POST", cookie, { id: 1 }))).status).toBe(403);
    }
    // Sem login nenhum: 401.
    expect((await r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", undefined, { pedidoId: 1, chave: ch() }))).status).toBe(401);
  });
});

describe("rota pública do aviso", () => {
  it("aviso autêntico: 200 só com {ok:true}; repetido: 200 e nenhum segundo recebimento", async () => {
    const pedidoId = await pedidoEnviado(3100);
    const c = await gerarPelaApi(pedidoId);
    const pago = await provedor.pagar(await txidDe(c.id));
    for (let i = 0; i < 3; i++) {
      const resp = await avisoPelaRede(pago.aviso);
      expect(resp.status).toBe(200);
      expect(await resp.text()).toBe('{"ok":true}');
    }
    expect(await recebimentos(pedidoId)).toBe(1);
  });

  it("outro provedor no endereço, ou nenhum ligado: 404 sem detalhe", async () => {
    const aviso = provedor.assinarAviso([{ idPagamento: "SIMPAGOUTRO000000000000000000000", txid: null, valorCentavos: 100, pagoEm: new Date() }]);
    const resp = await avisoPelaRede(aviso, "banco_inventado");
    expect(resp.status).toBe(404);
    expect(await resp.text()).toBe('{"erro":"nao_encontrado"}');
    r.usarProvedorPix(() => null);
    try {
      expect((await avisoPelaRede(aviso)).status).toBe(404);
    } finally {
      r.usarProvedorPix(() => provedor);
    }
  });

  it("assinatura inválida: 401 sem dizer por quê; registrado como recusado; nada pago", async () => {
    const pedidoId = await pedidoEnviado(1800);
    const c = await gerarPelaApi(pedidoId);
    const pago = await provedor.pagar(await txidDe(c.id));
    const resp = await avisoPelaRede(pago.aviso, "simulador", { "x-simulacao-assinatura": "0".repeat(64) });
    expect(resp.status).toBe(401);
    expect(await resp.text()).toBe('{"erro":"recusado"}');
    expect(await recebimentos(pedidoId)).toBe(0);
    const sem = await r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", body: "isto não é um aviso" }), { provedor: "simulador" });
    expect(sem.status).toBe(401);
  });

  it("corpo grande demais: recusado antes de ler tudo (pelo tamanho declarado e, sem ele, contando)", async () => {
    const grande = "x".repeat(r.AVISO_PIX_BYTES + 1);
    const declarado = await r.receberAvisoPix(
      new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", headers: { "content-length": String(grande.length) }, body: grande }),
      { provedor: "simulador" },
    );
    expect(declarado.status).toBe(413);
    expect(await declarado.text()).toBe('{"erro":"recusado"}');
    const semTamanho = await r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", body: grande }), { provedor: "simulador" });
    expect(semTamanho.status).toBe(413);
    // No limite exato ainda é lido (e recusado pela assinatura).
    const noLimite = await r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", body: "x".repeat(r.AVISO_PIX_BYTES) }), { provedor: "simulador" });
    expect(noLimite.status).toBe(401);
    // Corpo que nem é texto UTF-8: 400 (não é "grande demais").
    const binario = await r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) }), { provedor: "simulador" });
    expect(binario.status).toBe(400);
    expect(await binario.text()).toBe('{"erro":"recusado"}');
  });

  it("muitas requisições do mesmo endereço: 429 (outro endereço continua)", async () => {
    process.env.CONFIAR_PROXY = "1";
    const lixo = { corpo: "{}", cabecalhos: { "x-forwarded-for": "203.0.113.77" } };
    let barrado = 0;
    let passou = 0;
    // Uma janela de 1 minuto: no pior caso a contagem vira de janela no meio, então até 2 x 120.
    for (let i = 0; i < 2 * r.AVISOS_PIX_POR_MINUTO_POR_ENDERECO + 5 && barrado === 0; i++) {
      const resp = await avisoPelaRede(lixo);
      if (resp.status === 429) {
        barrado++;
        expect(await resp.text()).toBe('{"erro":"muitas_requisicoes"}');
      } else passou++;
    }
    expect(barrado).toBe(1);
    expect(passou).toBeGreaterThanOrEqual(r.AVISOS_PIX_POR_MINUTO_POR_ENDERECO);
    expect((await avisoPelaRede({ corpo: "{}", cabecalhos: { "x-forwarded-for": "198.51.100.9" } })).status).toBe(401);
    delete process.env.CONFIAR_PROXY;
  });
});

describe("o turno da tela é obrigatório pela API (revisão do PR 784)", () => {
  it("gerar Pix, receber e fechar sem o turno (a aba com o JavaScript antigo): 409 turno_outro, nada muda", async () => {
    const pedidoId = await pedidoEnviado(1200);
    const semTurno = async (resp: Response) => {
      expect(resp.status).toBe(409);
      expect(((await resp.json()) as { dados?: unknown }).dados).toEqual({ codigo: "turno_outro" });
    };
    await semTurno(await r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", cookieDoCaixa, { pedidoId, chave: ch() })));
    await semTurno(await r.receberNoCaixa(req("/api/caixa/receber", "POST", cookieDoCaixa, { pedidoId, forma: "pix", valorCentavos: 1200, chave: ch() })));
    await semTurno(await r.fecharOCaixa(req("/api/caixa/fechar", "POST", cookieDoCaixa, { contado: {}, deixado: {}, chave: ch() })));
    expect(await recebimentos(pedidoId)).toBe(0);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_cobranca WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe("0");
    // O caixa continua aberto; com o turno, recebe.
    const turno = await turnoDoCaixa();
    expect((await r.receberNoCaixa(req("/api/caixa/receber", "POST", cookieDoCaixa, { pedidoId, forma: "pix", valorCentavos: 1200, chave: ch(), turno }))).status).toBe(200);
    expect(await recebimentos(pedidoId)).toBe(1);
  });

  const codigoDe = async (resp: Response) => ({ status: resp.status, dados: ((await resp.json()) as { dados?: unknown }).dados });
  const TURNO_OUTRO = { status: 409, dados: { codigo: "turno_outro" } };

  it("L-d: o estorno e o Pago da conta zerada sem o turno: 409 turno_outro; com o turno, seguem", async () => {
    const turno = await turnoDoCaixa();
    const pedidoId = await pedidoEnviado(1300);
    expect((await r.receberNoCaixa(req("/api/caixa/receber", "POST", cookieDoCaixa, { pedidoId, forma: "pix", valorCentavos: 1300, chave: ch(), turno }))).status).toBe(200);
    const pagamentoId = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    const estorno = { pagamentoId, motivo: "Cobrado errado", autorizacao: { login: "supervisor", senha: SENHA_DE_TESTE } };
    expect(await codigoDe(await r.estornarNoCaixa(req("/api/caixa/estorno", "POST", cookieDoCaixa, estorno)))).toEqual(TURNO_OUTRO);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagamentoId}`.execute(db)).rows[0]!.n).toBe("0");
    expect((await r.estornarNoCaixa(req("/api/caixa/estorno", "POST", cookieDoCaixa, { ...estorno, turno }))).status).toBe(200);
    // O Pago da conta zerada: sem o turno, recusado antes de olhar a conta; com ele, a conta (ainda com saldo) responde.
    expect(await codigoDe(await r.quitarContaZerada(req("/api/caixa/quitar", "POST", cookieDoCaixa, { pedidoId })))).toEqual(TURNO_OUTRO);
    const comTurno = await codigoDe(await r.quitarContaZerada(req("/api/caixa/quitar", "POST", cookieDoCaixa, { pedidoId, turno })));
    expect(comTurno.status).toBe(409);
    expect(comTurno.dados).toBeUndefined();
  });

  it("L-a: a quitação da conta do funcionário sem o turno: 409 turno_outro; com o turno, segue; o Pago do motoboy de entrega que não existe: 404", async () => {
    const turno = await turnoDoCaixa();
    const quitar = { funcionarioId: atendente.usuarioId, forma: "pix", valorCentavos: 100, chave: ch() };
    expect(await codigoDe(await r.quitarFuncionario(req("/api/caixa/funcionario/quitar", "POST", cookieDoCaixa, quitar)))).toEqual(TURNO_OUTRO);
    expect(await codigoDe(await r.quitarFuncionario(req("/api/caixa/funcionario/quitar", "POST", cookieDoCaixa, { ...quitar, turno: turno + 1000 })))).toEqual(TURNO_OUTRO);
    // Com o turno, a regra de sempre responde (o atendente não deve nada aqui): 409 sem código.
    const comTurno = await codigoDe(await r.quitarFuncionario(req("/api/caixa/funcionario/quitar", "POST", cookieDoCaixa, { ...quitar, chave: ch(), turno })));
    expect(comTurno.status).toBe(409);
    expect(comTurno.dados).toBeUndefined();
    // O Pago do motoboy confere o turno depois do recebimento e da repetição (revisão do PR 795, L2): com a entrega que não
    // existe, 404 com ou sem o turno. O turno_outro com uma entrega de verdade está em entregas-na-entrega.teste.ts.
    const motoboy = { chave: randomUUID(), entregaId: 2_000_000_000, forma: "dinheiro", valorVistoCentavos: 100 };
    expect((await r.receberDoMotoboyEMarcarPago(req("/api/caixa/prestacao/receber", "POST", cookieDoCaixa, motoboy))).status).toBe(404);
    expect((await r.receberDoMotoboyEMarcarPago(req("/api/caixa/prestacao/receber", "POST", cookieDoCaixa, { ...motoboy, turno }))).status).toBe(404);
  });

  it("L-b: abrir o caixa sem o operador ou com outro operador: 409 operador_outro, nada abre", async () => {
    const sit = (await (await r.verCaixa(req("/api/caixa", "GET", cookieDoCaixa))).json()) as { operadorId: number; checklist: string[]; sessao: { id: number } };
    const abrir = { terminalId: 2_000_000_000, fundo: {}, checklist: sit.checklist, chave: ch() };
    for (const corpo of [abrir, { ...abrir, operador: atendente.usuarioId }]) {
      const resp = await r.abrirOCaixa(req("/api/caixa/abrir", "POST", cookieDoCaixa, corpo));
      expect(resp.status).toBe(409);
      expect(((await resp.json()) as { dados?: unknown }).dados).toEqual({ codigo: "operador_outro" });
    }
    // Com o operador certo, a regra de sempre responde (o terminal não existe).
    expect((await r.abrirOCaixa(req("/api/caixa/abrir", "POST", cookieDoCaixa, { ...abrir, operador: sit.operadorId }))).status).toBe(404);
    expect((await situacaoDoCaixa(db, caixa)).sessao!.id).toBe(sit.sessao.id);
  });
});

describe("fechar o caixa com Pix esperando", () => {
  it("a rota de fechar pergunta ao banco antes: o pago entra, o resto é cancelado, e a resposta diz quantos", async () => {
    const pago = await pedidoEnviado(2500);
    const naoPago = await pedidoEnviado(2600);
    const cp = await gerarPelaApi(pago);
    const cn = await gerarPelaApi(naoPago);
    await provedor.pagar(await txidDe(cp.id)); // pago no banco, aviso perdido
    const sit = (await (await r.verCaixa(req("/api/caixa", "GET", cookieDoCaixa))).json()) as { sessao: { pixAguardando: number } };
    expect(sit.sessao.pixAguardando).toBeGreaterThanOrEqual(2);
    const resp = await r.fecharOCaixa(req("/api/caixa/fechar", "POST", cookieDoCaixa, { contado: {}, deixado: {}, chave: ch(), turno: await turnoDoCaixa() }));
    expect(resp.status).toBe(200);
    const corpo = (await resp.json()) as { pixPagos: number; pixCancelados: number };
    // Pelo menos este (um teste anterior deixou outro Pix pago no banco só com avisos inválidos: ele também entra).
    expect(corpo.pixPagos).toBeGreaterThanOrEqual(1);
    expect(corpo.pixCancelados).toBeGreaterThanOrEqual(1);
    expect(await recebimentos(pago)).toBe(1);
    expect(await recebimentos(naoPago)).toBe(0);
    expect((await sql<{ motivo_fim: string }>`SELECT motivo_fim FROM pix_cobranca WHERE id = ${cn.id}`.execute(db)).rows[0]!.motivo_fim).toBe("caixa_fechado");
  });
});
