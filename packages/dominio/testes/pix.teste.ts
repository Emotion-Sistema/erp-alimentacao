/**
 * Pix integrado, parte 1 (E19; decisão 0043), contra PostgreSQL real: gerar (só o caixa, com o caixa aberto,
 * uma por vez), o aviso autêntico vira o Pago pelo mesmo caminho do caixa, aviso repetido (2 e 10 vezes, e ao
 * mesmo tempo em duas conexões) gera UM recebimento, valor diferente, txid desconhecido, assinatura inválida,
 * cobrança vencida e cancelada, conta já paga, caixa fechado, conta dividida, a conferência do worker achando
 * o pagamento sem aviso e o simulador recusado em produção. Segredo do simulador: fictício, só aqui.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  AUTOR_DO_PROVEDOR_PIX,
  ErroDeRegra,
  ProvedorPixSimulado,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  ambientePermiteSimulador,
  calcularConta,
  cancelarCobrancaPix,
  conferirCobrancasPix,
  criarTerminal,
  cpfFicticio, criarUsuario,
  dividirConta,
  enviarRodada,
  conferirPixAntesDeFechar,
  fecharCaixa,
  gerarCobrancaPix,
  lancarItem,
  marcarRodadaEntregue,
  pixNoCaixa,
  provedorPixDoAmbiente,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoPix,
  situacaoDoCaixa,
  tratarAvisoPix,
  tratarPagamentoPix,
  verCobrancaPix,
  type Ator,
  type CobrancaPix,
  type ProvedorPix,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados, TODA_A_FILA } from "./apoio";

const SEGREDO_FICTICIO = "segredo-ficticio-so-para-o-teste-do-pix";
let db: Banco;
let provedor: ProvedorPixSimulado;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-pix-${sufixo}-${++n}`;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function novoCaixaAberto(): Promise<Ator> {
  const login = `pix.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa pix ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Pix ${sufixo} ${n}` })).id;
  await abrirCaixa(db, ator, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return ator;
}

/** Pedidos deste arquivo (encerrados no fim, para não poluir os outros arquivos). */
const criados: number[] = [];
async function pedidoEnviado(itens: [number, number][]) {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  criados.push(pedidoId);
  let rodadaId = 0;
  for (const [preco, quantidade] of itens) {
    const p = await salvarProduto(db, gerente, { nome: `Prod pix ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade })).rodadaId;
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId };
}

const gerar = (pedidoId: number, extra: Record<string, unknown> = {}, quem: Ator = caixa) => gerarCobrancaPix(db, quem, { pedidoId, chave: ch(), ...extra }, provedor);
const txidDe = async (c: CobrancaPix) => (await sql<{ txid: string }>`SELECT txid FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0]!.txid;
const recebimentos = async (pedidoId: number) =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);
const alertasDoPix = async (idPagamento: string) =>
  (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.pix' AND dados ->> 'idPagamento' = ${idPagamento}`.execute(db)).rows;
const fechado = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;

/** Zera a contagem das recusas do minuto (no máximo 20 linhas por minuto): outro arquivo pode ter recusado agora. */
const zerarRecusas = () => sql`DELETE FROM limite_publico WHERE chave LIKE 'pix-recusa:%'`.execute(db);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await zerarRecusas();
  provedor = new ProvedorPixSimulado(db, { segredo: SEGREDO_FICTICIO, env: { NODE_ENV: "test" } });
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Pix ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa pix ${sufixo}`, area: "cozinha" })).id;
  caixa = await novoCaixaAberto();
});
afterAll(async () => {
  // Não polui os outros arquivos (o banco de teste é o mesmo): os pedidos deste arquivo ainda abertos são encerrados
  // (o painel de contas e a tela da produção leem os abertos da loja, em lotes de 200 a 300). Regra de produção: igual.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-pix-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login LIKE ${`pix.cx.${sufixo}.%`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login LIKE ${`pix.cx.${sufixo}.%`}`.execute(db);
  await db.destroy();
});

describe("gerar a cobrança", () => {
  it("o valor é o que falta; o código é claramente de simulação; toque duplo devolve a mesma", async () => {
    const { pedidoId } = await pedidoEnviado([[2990, 1], [1500, 2]]);
    await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 990, recebidoCentavos: 1000, chave: ch() });
    const chave = ch();
    const c = await gerarCobrancaPix(db, caixa, { pedidoId, chave }, provedor);
    expect(c).toMatchObject({ pedidoId, valorCentavos: 5000, estado: "aguardando", pagador: null, simulacao: true });
    expect(c.copiaECola).toContain("SIMULADO");
    expect(c.copiaECola.startsWith("000201")).toBe(false); // não é o formato do Banco Central
    expect(new Date(c.expiraEm).getTime() - new Date(c.agora).getTime()).toBeGreaterThan(14 * 60_000);
    expect((await gerarCobrancaPix(db, caixa, { pedidoId, chave }, provedor)).id).toBe(c.id);
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("aguardando");
    expect(await pixNoCaixa(db, caixa, provedor)).toEqual({ disponivel: true, simulacao: true });
    expect(await pixNoCaixa(db, caixa, null)).toEqual({ disponivel: false, simulacao: false });
  });

  it("uma por vez: gerar outra cancela a anterior; o pagamento da anterior vira alerta e não entra", async () => {
    const { pedidoId } = await pedidoEnviado([[1000, 1]]);
    const a = await gerar(pedidoId);
    const b = await gerar(pedidoId);
    expect((await verCobrancaPix(db, caixa, { id: a.id })).motivoFim).toBe("substituida");
    expect((await verCobrancaPix(db, caixa, { id: b.id })).estado).toBe("aguardando");
    const pago = await provedor.pagar(await txidDe(a));
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["cobranca_cancelada"]);
    expect(await recebimentos(pedidoId)).toBe(0);
    expect(await alertasDoPix(pago.pagamento.idPagamento)).toHaveLength(1);
    // "Receber de outro jeito" cancela; repetir não muda nada.
    expect((await cancelarCobrancaPix(db, caixa, { id: b.id }, provedor)).motivoFim).toBe("receber_de_outro_jeito");
    expect((await cancelarCobrancaPix(db, caixa, { id: b.id }, provedor)).estado).toBe("cancelada");
  });

  it("recusa: atendente, cozinha e sócio (só o caixa), caixa fechado, sem provedor, conta paga, item sem enviar", async () => {
    const { pedidoId } = await pedidoEnviado([[800, 1]]);
    expect((await erroDe(gerar(pedidoId, {}, atendente))).codigo).toBe("sem_permissao");
    expect((await erroDe(gerar(pedidoId, {}, await atorDoCargo(db, "cozinheira")))).codigo).toBe("sem_permissao");
    expect((await erroDe(gerar(pedidoId, {}, gerente))).codigo).toBe("sem_permissao");
    expect((await erroDe(verCobrancaPix(db, atendente, { id: 1 }))).codigo).toBe("sem_permissao");
    // Caixa sem sessão aberta (as mesmas travas do receber).
    const login = `pix.semcaixa.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa sem sessão ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const semSessao = await atorDoCargo(db, "caixa", login);
    expect((await erroDe(gerar(pedidoId, {}, semSessao))).message).toContain("Abra o caixa");
    expect((await erroDe(gerarCobrancaPix(db, caixa, { pedidoId, chave: ch() }, null))).message).toContain("Pix manual");
    // Item marcado e não enviado: não fecha a conta (como o receber).
    const prod = await salvarProduto(db, gerente, { nome: `Marcado pix ${sufixo}`, categoriaId: cat, precoCentavos: 500, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 });
    expect((await erroDe(gerar(pedidoId))).message).toContain("envie ou tire");
    const pago = await pedidoEnviado([[700, 1]]);
    await receberPagamento(db, caixa, { pedidoId: pago.pedidoId, forma: "pix", valorCentavos: 700, chave: ch() });
    expect((await erroDe(gerar(pago.pedidoId))).message).toContain("já foi paga");
    expect(await sql`SELECT 1 FROM pix_cobranca WHERE pedido_id = ${pedidoId}`.execute(db).then((r) => r.rows.length)).toBe(0);
  });
});

describe("o aviso do provedor", () => {
  it("autêntico e valor igual: Pago pelo mesmo caminho do caixa, autor = o provedor, outbox; Pago + Entregue fecha", async () => {
    const { pedidoId, rodadaId } = await pedidoEnviado([[2500, 1]]);
    const c = await gerar(pedidoId);
    const pago = await provedor.pagar(await txidDe(c));
    expect(await tratarAvisoPix(db, provedor, pago.aviso)).toEqual({ autentico: true, resultados: ["pago"] });
    const conta = await calcularConta(db, pedidoId);
    expect(conta).toMatchObject({ quitada: true, saldoCentavos: 0, pagoCentavos: 2500 });
    expect(conta.pagamentos).toHaveLength(1);
    expect(conta.pagamentos[0]).toMatchObject({ forma: "pix", valorCentavos: 2500, por: AUTOR_DO_PROVEDOR_PIX });
    const linha = (await sql<{ por: number | null; pix_cobranca_id: number }>`SELECT por, pix_cobranca_id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ por: null, pix_cobranca_id: c.id });
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("paga");
    const ev = (await sql<{ dados: { pedidoId: number; quitou: boolean } }>`SELECT dados FROM outbox_evento WHERE tipo = 'pagamento.pix_recebido' AND agregado_id = ${String(c.id)}`.execute(db)).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]!.dados).toMatchObject({ pedidoId, quitou: true });
    const aud = (await sql<{ usuario_id: number | null }>`SELECT usuario_id FROM auditoria WHERE alvo_id = ${String(pedidoId)} AND detalhes ->> 'operacao' = 'receber_pix_do_provedor'`.execute(db)).rows;
    expect(aud).toEqual([{ usuario_id: null }]);
    // Pago e não entregue: aberto. Entregue depois: fecha.
    expect(await fechado(pedidoId)).toBeNull();
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await fechado(pedidoId)).toBe("fechado");
  });

  it("Entregue antes e o Pix depois: o provedor fecha o pedido (sem pessoa)", async () => {
    const { pedidoId, rodadaId } = await pedidoEnviado([[1200, 1]]);
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    const c = await gerar(pedidoId);
    await tratarAvisoPix(db, provedor, (await provedor.pagar(await txidDe(c))).aviso);
    const fim = (await sql<{ situacao: string; por: number | null; pix_cobranca_id: number | null }>`SELECT situacao, por, pix_cobranca_id FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0];
    expect(fim).toEqual({ situacao: "fechado", por: null, pix_cobranca_id: c.id });
  });

  it("aviso repetido 2 e depois 10 vezes: um recebimento só, nenhum alerta", async () => {
    const { pedidoId } = await pedidoEnviado([[3300, 1]]);
    const c = await gerar(pedidoId);
    const pago = await provedor.pagar(await txidDe(c));
    const r1 = await tratarAvisoPix(db, provedor, pago.aviso);
    const r2 = await tratarAvisoPix(db, provedor, pago.aviso);
    expect([...r1.resultados, ...r2.resultados]).toEqual(["pago", "repetido"]);
    expect(await recebimentos(pedidoId)).toBe(1);
    for (let i = 0; i < 10; i++) expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([pago.pagamento]))).resultados).toEqual(["repetido"]);
    expect(await recebimentos(pedidoId)).toBe(1);
    expect((await calcularConta(db, pedidoId)).pagoCentavos).toBe(3300);
    const avisos = (await sql<{ resultado: string; n: number }>`SELECT resultado, count(*)::int AS n FROM pix_aviso WHERE id_pagamento = ${pago.pagamento.idPagamento} GROUP BY 1 ORDER BY 1`.execute(db)).rows;
    expect(avisos).toEqual([
      { resultado: "pago", n: 1 },
      { resultado: "repetido", n: 11 },
    ]);
    expect(await alertasDoPix(pago.pagamento.idPagamento)).toHaveLength(0);
  });

  it("dois (e oito) avisos ao mesmo tempo, em conexões separadas: um recebimento só", async () => {
    const outro = bancoDeTeste();
    const terceiro = bancoDeTeste();
    try {
      for (const vezes of [2, 8]) {
        const { pedidoId } = await pedidoEnviado([[1990, 1]]);
        const c = await gerar(pedidoId);
        const pago = await provedor.pagar(await txidDe(c));
        const bancos = [db, outro, terceiro];
        const r = await Promise.all(Array.from({ length: vezes }, (_, i) => tratarAvisoPix(bancos[i % 3]!, provedor, provedor.assinarAviso([pago.pagamento]))));
        const todos = r.flatMap((x) => x.resultados).sort();
        expect(todos.filter((x) => x === "pago")).toHaveLength(1);
        expect(todos.filter((x) => x === "repetido")).toHaveLength(vezes - 1);
        expect(await recebimentos(pedidoId)).toBe(1);
        expect((await calcularConta(db, pedidoId)).quitada).toBe(true);
      }
    } finally {
      await outro.destroy();
      await terceiro.destroy();
    }
  });

  it("o aviso e a conferência do worker ao mesmo tempo: um recebimento só", async () => {
    const outro = bancoDeTeste();
    try {
      const { pedidoId } = await pedidoEnviado([[1450, 1]]);
      const c = await gerar(pedidoId);
      await simularPagamentoPix(db, caixa, { id: c.id, semAviso: true }, provedor);
      const pago = await provedor.pagar(await txidDe(c)); // o banco devolve o mesmo pagamento
      const [, conf] = await Promise.all([
        tratarAvisoPix(outro, provedor, pago.aviso),
        conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0 }),
      ]);
      expect(conf.falhas).toBe(0);
      expect(await recebimentos(pedidoId)).toBe(1);
    } finally {
      await outro.destroy();
    }
  });

  it("valor diferente: não marca Pago, alerta o gerente uma vez; a cobrança sai de espera", async () => {
    const { pedidoId } = await pedidoEnviado([[4000, 1]]);
    const c = await gerar(pedidoId);
    const pago = await provedor.pagar(await txidDe(c), { valorCentavos: 3999 });
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["valor_diferente"]);
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["repetido"]);
    expect(await recebimentos(pedidoId)).toBe(0);
    expect((await calcularConta(db, pedidoId)).quitada).toBe(false);
    const alertas = await alertasDoPix(pago.pagamento.idPagamento);
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toContain("a cobrança era de R$ 40,00");
    const situacao = await verCobrancaPix(db, caixa, { id: c.id });
    expect(situacao).toMatchObject({ estado: "cancelada", motivoFim: "pagamento_para_conferir" });
    const aviso = (await sql<{ para_cargos: string[]; natureza: string }>`SELECT para_cargos, natureza FROM aviso WHERE tipo = 'caixa.pix' AND dados ->> 'idPagamento' = ${pago.pagamento.idPagamento}`.execute(db)).rows[0]!;
    expect(aviso.natureza).toBe("alerta");
    expect([...aviso.para_cargos].sort()).toEqual(["administrador", "dono", "gerente", "gerente_geral"]);
  });

  it("txid desconhecido (ou Pix sem cobrança): registra e alerta UMA vez (mesmo com várias lojas), não paga nada", async () => {
    // Mais de uma loja: o alerta não se repete por loja (vai para a primeira cadastrada).
    await sql`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja extra pix ${sufixo}`} FROM unidade ORDER BY id LIMIT 1`.execute(db);
    const semCobranca = { idPagamento: `SIMPAG${"X".repeat(20)}${sufixo.toUpperCase().replace(/[^A-Z0-9]/g, "0")}`, txid: `SIMULADO${"Z".repeat(18)}${n}`.slice(0, 32), valorCentavos: 1234, pagoEm: new Date() };
    expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([semCobranca]))).resultados).toEqual(["txid_desconhecido"]);
    const semTxid = { ...semCobranca, idPagamento: `${semCobranca.idPagamento.slice(0, 30)}NT`, txid: null };
    expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([semTxid]))).resultados).toEqual(["txid_desconhecido"]);
    expect(await alertasDoPix(semCobranca.idPagamento)).toHaveLength(1);
    expect((await alertasDoPix(semTxid.idPagamento))[0]!.texto).toContain("sem cobrança do sistema");
    expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([semCobranca]))).resultados).toEqual(["repetido"]);
    expect(await alertasDoPix(semCobranca.idPagamento)).toHaveLength(1);
  });

  it("sem autenticidade (assinatura errada, sem assinatura, corpo trocado, aviso velho, outro segredo): recusado e registrado, sem efeito", async () => {
    const { pedidoId } = await pedidoEnviado([[900, 1]]);
    const c = await gerar(pedidoId);
    const pago = await provedor.pagar(await txidDe(c));
    await zerarRecusas();
    const antes = Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_aviso WHERE resultado = 'recusado'`.execute(db)).rows[0]!.n);
    const assinatura = pago.aviso.cabecalhos["x-simulacao-assinatura"]!;
    const errada = { ...pago.aviso, cabecalhos: { ...pago.aviso.cabecalhos, "x-simulacao-assinatura": (assinatura[0] === "a" ? "b" : "a") + assinatura.slice(1) } };
    const semAssinatura = { corpo: pago.aviso.corpo, cabecalhos: {} };
    const corpoTrocado = { ...pago.aviso, corpo: pago.aviso.corpo.replace(/"centavos":\d+/, '"centavos":1') };
    const velho = provedor.assinarAviso([pago.pagamento], Math.floor(Date.now() / 1000) - 3600);
    const deOutro = new ProvedorPixSimulado(db, { segredo: "outro-segredo-ficticio", env: { NODE_ENV: "test" } }).assinarAviso([pago.pagamento]);
    for (const a of [errada, semAssinatura, corpoTrocado, velho, deOutro]) expect(await tratarAvisoPix(db, provedor, a)).toEqual({ autentico: false, resultados: [] });
    expect(await recebimentos(pedidoId)).toBe(0);
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("aguardando");
    const motivos = (await sql<{ motivo: string }>`SELECT motivo FROM pix_aviso WHERE resultado = 'recusado' ORDER BY id DESC LIMIT 5`.execute(db)).rows.map((x) => x.motivo).sort();
    expect(motivos).toEqual(["assinatura_invalida", "assinatura_invalida", "assinatura_invalida", "aviso_fora_da_hora", "sem_assinatura"]);
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_aviso WHERE resultado = 'recusado'`.execute(db)).rows[0]!.n)).toBe(antes + 5);
    // O autêntico ainda paga normalmente.
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["pago"]);
  });

  it("cobrança vencida: paga depois da validade não entra; a conferência expira e o aviso que chega depois alerta", async () => {
    const a = await pedidoEnviado([[1100, 1]]);
    const ca = await gerar(a.pedidoId);
    const tarde = { idPagamento: `SIMPAGTARDE${randomUUID().replace(/-/g, "").slice(0, 21).toUpperCase()}`, txid: await txidDe(ca), valorCentavos: 1100, pagoEm: new Date(Date.parse(ca.expiraEm) + 60_000) };
    expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([tarde]))).resultados).toEqual(["cobranca_expirada"]);
    expect((await verCobrancaPix(db, caixa, { id: ca.id })).estado).toBe("expirada");
    expect(await recebimentos(a.pedidoId)).toBe(0);
    // A conferência do worker expira a vencida (aqui com a margem negativa: "venceu há uma hora").
    const b = await pedidoEnviado([[1300, 1]]);
    const cb = await gerar(b.pedidoId);
    const r = await conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0, margemDeExpiracaoSegundos: -3600, porVolta: TODA_A_FILA });
    expect(r.expiradas).toBeGreaterThanOrEqual(1);
    expect((await verCobrancaPix(db, caixa, { id: cb.id })).estado).toBe("expirada");
    const depois = { idPagamento: `SIMPAGDEPOIS${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`, txid: await txidDe(cb), valorCentavos: 1300, pagoEm: new Date() };
    expect((await tratarAvisoPix(db, provedor, provedor.assinarAviso([depois]))).resultados).toEqual(["cobranca_expirada"]);
    expect(await recebimentos(b.pedidoId)).toBe(0);
    expect(await alertasDoPix(depois.idPagamento)).toHaveLength(1);
  });

  it("conta já paga à mão e depois o aviso: nunca paga duas vezes, alerta", async () => {
    const { pedidoId } = await pedidoEnviado([[2000, 1]]);
    const c = await gerar(pedidoId);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 2000, chave: ch() });
    const pago = await provedor.pagar(await txidDe(c));
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["conta_ja_paga"]);
    expect(await recebimentos(pedidoId)).toBe(1);
    expect((await calcularConta(db, pedidoId)).pagoCentavos).toBe(2000);
    expect((await alertasDoPix(pago.pagamento.idPagamento))[0]!.texto).toContain("Não foi cobrado duas vezes");
  });

  it("caixa de quem gerou já fechou: não entra, alerta (pelo fechamento, a cobrança já foi cancelada)", async () => {
    const outroCaixa = await novoCaixaAberto();
    const { pedidoId } = await pedidoEnviado([[600, 1]]);
    const c = await gerar(pedidoId, {}, outroCaixa);
    await fecharCaixa(db, outroCaixa, { contado: {}, deixado: {}, chave: ch() });
    const pago = await provedor.pagar(await txidDe(c));
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["cobranca_cancelada"]);
    expect(await recebimentos(pedidoId)).toBe(0);
    expect(await alertasDoPix(pago.pagamento.idPagamento)).toHaveLength(1);
    // Defesa: caixa fechado por fora do fechamento (a cobrança ficou esperando): também não entra, alerta.
    const terceiro = await novoCaixaAberto();
    const outro = await pedidoEnviado([[650, 1]]);
    const c2 = await gerar(outro.pedidoId, {}, terceiro);
    const sessao = (await sql<{ sessao_id: number }>`SELECT sessao_id FROM pix_cobranca WHERE id = ${c2.id}`.execute(db)).rows[0]!.sessao_id;
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      VALUES (${sessao}, 0, '{}', 0, '{}', ${ch()}, ${terceiro.usuarioId})`.execute(db);
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${sessao}`.execute(db);
    const pago2 = await provedor.pagar(await txidDe(c2));
    expect((await tratarAvisoPix(db, provedor, pago2.aviso)).resultados).toEqual(["caixa_fechado"]);
    expect(await recebimentos(outro.pedidoId)).toBe(0);
  });

  it("conta dividida: o Pix de cada parte paga a parte; a conta fecha com as duas; dividir depois de gerar vira alerta", async () => {
    const { pedidoId } = await pedidoEnviado([[2999, 1]]);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    expect((await erroDe(gerar(pedidoId))).message).toContain("diga de quem");
    expect((await erroDe(gerar(pedidoId, { pagador: "Caio" }))).message).toContain("não está na divisão");
    const ana = await gerar(pedidoId, { pagador: "ana" });
    expect(ana).toMatchObject({ pagador: "Ana", valorCentavos: 1500 });
    const bia = await gerar(pedidoId, { pagador: "Bia" });
    expect(bia.valorCentavos).toBe(1499);
    expect((await verCobrancaPix(db, caixa, { id: ana.id })).estado).toBe("aguardando"); // uma por parte
    await tratarAvisoPix(db, provedor, (await provedor.pagar(await txidDe(ana))).aviso);
    let conta = await calcularConta(db, pedidoId);
    expect(conta.quitada).toBe(false);
    expect(conta.pagadores.find((p) => p.pagador === "Ana")).toMatchObject({ pagoCentavos: 1500, saldoCentavos: 0 });
    expect(conta.pagamentos[0]!.pagador).toBe("Ana");
    await tratarAvisoPix(db, provedor, (await provedor.pagar(await txidDe(bia))).aviso);
    conta = await calcularConta(db, pedidoId);
    expect(conta).toMatchObject({ quitada: true, pagoCentavos: 2999 });

    // Pix da conta toda gerado antes de dividir: a conta mudou, o dinheiro vira alerta (não entra sem dono).
    const outro = await pedidoEnviado([[1000, 1]]);
    const todo = await gerar(outro.pedidoId);
    await dividirConta(db, caixa, { pedidoId: outro.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    const pago = await provedor.pagar(await txidDe(todo));
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["conta_mudou"]);
    expect(await recebimentos(outro.pedidoId)).toBe(0);
    expect((await alertasDoPix(pago.pagamento.idPagamento))[0]!.texto).toContain("a conta mudou");
  });

  it("item marcado depois de gerar: o Pix entra (o dinheiro é real), mas a conta só fica paga quando o caixa confere", async () => {
    const { pedidoId } = await pedidoEnviado([[1500, 1]]);
    const c = await gerar(pedidoId);
    const prod = await salvarProduto(db, gerente, { nome: `Depois pix ${sufixo}`, categoriaId: cat, precoCentavos: 400, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 });
    expect((await tratarAvisoPix(db, provedor, (await provedor.pagar(await txidDe(c))).aviso)).resultados).toEqual(["pago"]);
    expect(await calcularConta(db, pedidoId)).toMatchObject({ pagoCentavos: 1500, saldoCentavos: 0, quitada: false, naoEnviados: 1 });
  });
});

describe("conferência de segurança do worker", () => {
  it("acha o pagamento sem aviso e dá o Pago; o aviso que chega depois é repetido", async () => {
    const { pedidoId } = await pedidoEnviado([[1750, 1]]);
    const c = await gerar(pedidoId);
    expect((await simularPagamentoPix(db, caixa, { id: c.id, semAviso: true }, provedor)).estado).toBe("aguardando");
    // Recém-gerada e consultada há pouco: a conferência ainda não consulta esta (as contas da volta são da fila toda, que
    // outros arquivos dividem: o teste olha a cobrança dele).
    await conferirCobrancasPix(db, provedor);
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("aguardando");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_aviso WHERE cobranca_id = ${c.id}`.execute(db)).rows[0]!.n).toBe(0);
    // A fila toda: as cobranças que outros arquivos deixaram aguardando vêm antes desta (apoio.ts, TODA_A_FILA).
    await conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("paga");
    expect((await calcularConta(db, pedidoId)).quitada).toBe(true);
    const tardio = await provedor.pagar(await txidDe(c));
    expect((await tratarAvisoPix(db, provedor, tardio.aviso)).resultados).toEqual(["repetido"]);
    expect(await recebimentos(pedidoId)).toBe(1);
    expect((await sql<{ origem: string }>`SELECT origem FROM pix_aviso WHERE cobranca_id = ${c.id} AND resultado = 'pago'`.execute(db)).rows).toEqual([{ origem: "conferencia" }]);
  });

  it("no máximo 20 por volta e só depois do intervalo", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) ids.push((await gerar((await pedidoEnviado([[100 + i, 1]])).pedidoId)).id);
    // O worker encerrando no meio: termina a cobrança em andamento e não começa outra.
    let perguntou = 0;
    expect((await conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: 2, parar: () => perguntou++ > 0 })).consultadas).toBe(1);
    expect((await conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: 2 })).consultadas).toBe(2);
    await conferirCobrancasPix(db, provedor, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    const conferidas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_cobranca WHERE id = ANY(${ids}::int[]) AND conferida_em IS NOT NULL`.execute(db)).rows[0]!.n;
    expect(conferidas).toBe(3);
    // Consultadas agora há pouco: esperam o intervalo (60 s) antes da próxima consulta.
    expect((await conferirCobrancasPix(db, provedor, { esperaInicialSegundos: 0 })).consultadas).toBe(0);
    expect((await verCobrancaPix(db, caixa, { id: ids[0]! })).estado).toBe("aguardando");
  });

  it("revisão das filas (PR 461): o banco diz 'paga' com um pagamento já tratado (repetido): a cobrança vai para o fim da fila, as outras são conferidas e ela vence", async () => {
    // Um provedor só deste teste (outro nome): a fila dele só tem as cobranças daqui.
    const nome = `fila_${sufixo.replace(/[^a-z0-9]/g, "x")}`;
    const repetida = { idPagamento: `PAGFILA${sufixo}`, txid: null as string | null, valorCentavos: 500, pagoEm: new Date() };
    const consultadas: string[] = [];
    const daFila: ProvedorPix = {
      ...provedorQue(async (txid) => {
        consultadas.push(txid);
        return txid === repetida.txid ? { situacao: "paga", pagamento: { ...repetida } } : { situacao: "ativa" };
      }),
      nome,
    };
    const presa = await gerarCobrancaPix(db, caixa, { pedidoId: (await pedidoEnviado([[500, 1]])).pedidoId, chave: ch() }, daFila);
    const outra = await gerarCobrancaPix(db, caixa, { pedidoId: (await pedidoEnviado([[600, 1]])).pedidoId, chave: ch() }, daFila);
    repetida.txid = await txidDe(presa);
    // O pagamento já foi tratado antes, sem cobrança (o aviso chegou antes de a cobrança ser gravada): o alerta já saiu.
    expect(await tratarPagamentoPix(db, nome, { ...repetida, txid: `NAOEXISTE${sufixo}` }, "aviso")).toBe("txid_desconhecido");
    // Uma por volta: a presa é a mais antiga. Antes ela ficava com a mesma hora e voltava primeiro em toda volta.
    for (let i = 0; i < 3; i++) await conferirCobrancasPix(db, daFila, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: 1 });
    expect(consultadas).toContain(await txidDe(outra));
    expect(consultadas.filter((t) => t === repetida.txid).length).toBeLessThan(3);
    expect(await recebimentos((await verCobrancaPix(db, caixa, { id: presa.id })).pedidoId)).toBe(0);
    // Vencida, a presa expira (antes o "paga" saía da volta antes do passo da validade e ela aguardava para sempre).
    const r = await conferirCobrancasPix(db, daFila, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: 1000, margemDeExpiracaoSegundos: -3600 });
    expect(r.expiradas).toBe(2);
    expect((await verCobrancaPix(db, caixa, { id: presa.id })).estado).toBe("expirada");
    // Nada foi dado como pago e nenhum alerta novo saiu para o pagamento repetido (só o da primeira vez).
    expect(await alertasDoPix(repetida.idPagamento)).toHaveLength(1);
  });
});

describe("simulador nunca em produção", () => {
  it("a configuração recusa o simulador em produção e o Pix integrado fica indisponível", async () => {
    expect(ambientePermiteSimulador({ NODE_ENV: "production" })).toBe(false);
    expect(ambientePermiteSimulador({ NODE_ENV: "production", ERP_AMBIENTE: "homologacao" })).toBe(true);
    expect(ambientePermiteSimulador({ NODE_ENV: "development", ERP_AMBIENTE: "producao" })).toBe(false);
    expect(ambientePermiteSimulador({ NODE_ENV: "test" })).toBe(true);
    // Desligado por padrão: servidor sem NODE_ENV, ou "development" sem declarar, é tratado como produção.
    expect(ambientePermiteSimulador({})).toBe(false);
    expect(ambientePermiteSimulador({ NODE_ENV: "development" })).toBe(false);
    expect(ambientePermiteSimulador({ ERP_AMBIENTE: "desenvolvimento" })).toBe(true);
    expect(ambientePermiteSimulador({ NODE_ENV: "test", ERP_AMBIENTE: "producao" })).toBe(false);
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "production", ERP_PIX_PROVEDOR: "simulador" })).toEqual({ provedor: null, motivo: "simulador_em_producao" });
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "production" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "production", ERP_AMBIENTE: "homologacao" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "production", ERP_PIX_PROVEDOR: "banco_qualquer" })).toEqual({ provedor: null, motivo: "provedor_desconhecido" });
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "production", ERP_AMBIENTE: "homologacao", ERP_PIX_PROVEDOR: "simulador", ERP_CHAVE_SEGREDOS: Buffer.alloc(32, 3).toString("base64") }).motivo).toBe("ok");
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "development" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "development", ERP_PIX_PROVEDOR: "simulador" })).toEqual({ provedor: null, motivo: "simulador_em_producao" });
    expect(provedorPixDoAmbiente(db, {}).motivo).toBe("nao_configurado");
    expect(provedorPixDoAmbiente(db, { ERP_AMBIENTE: "desenvolvimento", ERP_PIX_PROVEDOR: "simulador" }).provedor?.nome).toBe("simulador");
    expect(provedorPixDoAmbiente(db, { NODE_ENV: "test" }).provedor?.nome).toBe("simulador");
    // Segredo fixo de mentira só no teste e no desenvolvimento local; na homologação, só com a chave do cofre.
    expect(() => new ProvedorPixSimulado(db, { env: { NODE_ENV: "development", ERP_AMBIENTE: "desenvolvimento" } }).assinarAviso([])).not.toThrow();
    expect(() => new ProvedorPixSimulado(db, { env: { NODE_ENV: "production" } })).toThrow("nunca liga em produção");
    // Homologação sem a chave do cofre: consultar funciona (o worker), assinar e conferir aviso não.
    const semChave = new ProvedorPixSimulado(db, { env: { NODE_ENV: "production", ERP_AMBIENTE: "homologacao" } });
    expect(() => semChave.assinarAviso([])).toThrow("ERP_CHAVE_SEGREDOS");
    expect(await semChave.consultarCobranca("SIMULADO000000000000000000000000")).toBeNull();
    // Sem provedor (produção): gerar recusa e manda para o Pix manual; simular não existe.
    const { pedidoId } = await pedidoEnviado([[500, 1]]);
    const semProvedor = provedorPixDoAmbiente(db, { NODE_ENV: "production", ERP_PIX_PROVEDOR: "simulador" }).provedor;
    expect((await erroDe(gerarCobrancaPix(db, caixa, { pedidoId, chave: ch() }, semProvedor))).message).toContain("Pix manual");
    expect((await erroDe(simularPagamentoPix(db, caixa, { id: 1 }, semProvedor))).codigo).toBe("nao_encontrado");
    // O Pix manual de hoje continua.
    expect((await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 500, chave: ch() })).quitada).toBe(true);
  });
});

describe("nada se apaga (RC-17)", () => {
  it("cobrança encerrada não muda; aviso e cobrança não se apagam; o banco recusa Pago do provedor fora do caixa da cobrança", async () => {
    const { pedidoId } = await pedidoEnviado([[300, 1]]);
    const c = await gerar(pedidoId);
    await tratarAvisoPix(db, provedor, (await provedor.pagar(await txidDe(c))).aviso);
    await expect(sql`UPDATE pix_cobranca SET estado = 'cancelada', motivo_fim = 'substituida' WHERE id = ${c.id}`.execute(db)).rejects.toThrow("não muda");
    await expect(sql`DELETE FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM pix_aviso WHERE cobranca_id = ${c.id}`.execute(db)).rejects.toThrow();
    const outro = await pedidoEnviado([[300, 1]]);
    const c2 = await gerar(outro.pedidoId);
    const sessao = (await sql<{ sessao_id: number }>`SELECT sessao_id FROM pix_cobranca WHERE id = ${c2.id}`.execute(db)).rows[0]!.sessao_id;
    // A cobrança de outro pedido não serve: o gatilho recusa.
    await expect(
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, pix_cobranca_id) VALUES (${pedidoId}, ${sessao}, 'pix', 300, ${ch()}, NULL, ${c2.id})`.execute(db),
    ).rejects.toThrow("pedido da cobrança");
    // Sem pessoa e sem cobrança: recusado pela restrição.
    await expect(sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por) VALUES (${outro.pedidoId}, ${sessao}, 'pix', 300, ${ch()}, NULL)`.execute(db)).rejects.toThrow();
  });
});

/** O simulador com a consulta trocada: um banco que nunca responde, ou que dá erro. */
function provedorQue(consultar: ProvedorPix["consultarCobranca"]): ProvedorPix {
  return { nome: "simulador", simulacao: true, criarCobranca: (e) => provedor.criarCobranca(e), consultarCobranca: consultar, conferirAviso: (a) => provedor.conferirAviso(a), devolver: (e) => provedor.devolver(e), consultarDevolucao: (c) => provedor.consultarDevolucao(c) };
}
const mudo = provedorQue(() => new Promise(() => undefined));
const comErro = provedorQue(() => Promise.reject(new Error("banco fora do ar (teste)")));

describe("banco que não responde (revisão)", () => {
  it("a conferência não trava: consulta sem resposta é falha, a volta termina e a cobrança vai para o fim da fila", async () => {
    const { pedidoId } = await pedidoEnviado([[910, 1]]);
    const c = await gerar(pedidoId);
    const inicio = Date.now();
    const r = await conferirCobrancasPix(db, mudo, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA, esperaDoProvedorMs: 150 });
    expect(Date.now() - inicio).toBeLessThan(150 * (r.falhas + 2) + 3000);
    expect(r.falhas).toBeGreaterThanOrEqual(1);
    expect(r.pagas).toBe(0);
    const s = (await sql<{ estado: string; conferida: boolean }>`SELECT estado, conferida_em IS NOT NULL AS conferida FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0];
    expect(s).toEqual({ estado: "aguardando", conferida: true });
    // Consultada (mesmo com falha): espera o intervalo antes de tentar de novo.
    expect((await conferirCobrancasPix(db, comErro, { esperaInicialSegundos: 0, esperaDoProvedorMs: 150 })).consultadas + (await conferirCobrancasPix(db, comErro, { esperaInicialSegundos: 0, esperaDoProvedorMs: 150 })).falhas).toBe(0);
  });

  it("vencida expira mesmo com a consulta falhando (nunca como paga); o pagamento que o banco avisar depois vira alerta", async () => {
    const { pedidoId } = await pedidoEnviado([[920, 1]]);
    const c = await gerar(pedidoId);
    const r = await conferirCobrancasPix(db, comErro, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA, margemDeExpiracaoSegundos: -3600, esperaDoProvedorMs: 150 });
    expect(r.falhas).toBeGreaterThanOrEqual(1);
    expect(r.expiradas).toBeGreaterThanOrEqual(1);
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("expirada");
    expect(await recebimentos(pedidoId)).toBe(0);
    // O cliente tinha pago dentro do prazo (a confirmação atrasou): o alerta não diz "já tinha vencido".
    const pago = await provedor.pagar(await txidDe(c));
    expect((await tratarAvisoPix(db, provedor, pago.aviso)).resultados).toEqual(["cobranca_expirada"]);
    const [alerta] = await alertasDoPix(pago.pagamento.idPagamento);
    expect(alerta!.texto).toContain("pago dentro do prazo");
    expect(alerta!.texto).not.toContain("já tinha vencido");
    expect(await recebimentos(pedidoId)).toBe(0);
  });

  it("gerar com o banco mudo: recusa em pouco tempo e não grava nada", async () => {
    const { pedidoId } = await pedidoEnviado([[930, 1]]);
    const lento: ProvedorPix = { ...provedorQue((t) => provedor.consultarCobranca(t)), criarCobranca: () => new Promise(() => undefined) };
    const e = await erroDe(gerarCobrancaPix(db, caixa, { pedidoId, chave: ch() }, lento, { esperaDoProvedorMs: 150 }));
    expect(e.message).toContain("não respondeu");
    expect((await sql`SELECT 1 FROM pix_cobranca WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toHaveLength(0);
  });

  /**
   * O tempo de sempre (10 s), sem `esperaDoProvedorMs` e sem esperar 10 s de verdade: o relógio do vitest (só setTimeout e
   * clearTimeout) só anda quando o teste manda; a hora, o banco e as promessas seguem de verdade (como em fiscal.teste.ts).
   */
  it("o banco tem 10 s para responder: aos 9.999 ms o Pix ainda sai; aos 10.000 ms sem resposta, recusa", async () => {
    for (const responde of [true, false]) {
      const { pedidoId } = await pedidoEnviado([[940, 1]]);
      let chamou = () => undefined as void;
      const chamado = new Promise<void>((r) => (chamou = r));
      let soltar = () => undefined as void;
      const solto = new Promise<void>((r) => (soltar = r));
      const segura: ProvedorPix = {
        ...provedorQue((t) => provedor.consultarCobranca(t)),
        criarCobranca: async (c) => {
          chamou();
          await solto;
          return provedor.criarCobranca(c);
        },
      };
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldClearNativeTimers: true });
      let r: CobrancaPix | ErroDeRegra;
      try {
        const gerando = gerarCobrancaPix(db, caixa, { pedidoId, chave: ch() }, segura).catch((e: unknown) => {
          if (e instanceof ErroDeRegra) return e;
          throw e;
        });
        await chamado;
        vi.advanceTimersByTime(9_999);
        if (responde) soltar();
        else vi.advanceTimersByTime(1);
        r = await gerando;
      } finally {
        vi.useRealTimers();
      }
      if (responde) expect(r).toMatchObject({ estado: "aguardando", valorCentavos: 940 });
      else expect((r as ErroDeRegra).message).toContain("não respondeu");
      expect((await sql`SELECT 1 FROM pix_cobranca WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toHaveLength(responde ? 1 : 0);
    }
  });
});

describe("antes de cancelar ou trocar, pergunta ao banco (revisão)", () => {
  it("Gerar outro com a anterior já paga no banco: o Pago entra e não gera outra", async () => {
    const { pedidoId } = await pedidoEnviado([[1600, 1]]);
    const a = await gerar(pedidoId);
    await provedor.pagar(await txidDe(a)); // pago "por fora": o aviso ainda não chegou
    const b = await gerar(pedidoId);
    expect(b).toMatchObject({ id: a.id, estado: "paga" });
    expect(await recebimentos(pedidoId)).toBe(1);
    expect((await calcularConta(db, pedidoId)).quitada).toBe(true);
    expect((await sql`SELECT 1 FROM pix_cobranca WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toHaveLength(1);
  });

  it("Receber de outro jeito com o Pix já pago no banco: não cancela, o Pago entra", async () => {
    const { pedidoId } = await pedidoEnviado([[1700, 1]]);
    const c = await gerar(pedidoId);
    await provedor.pagar(await txidDe(c));
    expect(await cancelarCobrancaPix(db, caixa, { id: c.id }, provedor)).toMatchObject({ estado: "paga" });
    expect(await recebimentos(pedidoId)).toBe(1);
    // Com o banco mudo, o cancelamento segue (e um pagamento que chegar depois vira alerta).
    const outro = await pedidoEnviado([[1800, 1]]);
    const c2 = await gerar(outro.pedidoId);
    expect(await cancelarCobrancaPix(db, caixa, { id: c2.id }, mudo, { esperaDoProvedorMs: 150 })).toMatchObject({ estado: "cancelada", motivoFim: "receber_de_outro_jeito" });
  });

  it("cancelar e simular só no caixa que gerou, com ele aberto", async () => {
    const { pedidoId } = await pedidoEnviado([[1900, 1]]);
    const c = await gerar(pedidoId);
    const outroCaixa = await novoCaixaAberto();
    expect((await erroDe(cancelarCobrancaPix(db, outroCaixa, { id: c.id }, provedor))).message).toContain("outro caixa");
    expect((await erroDe(simularPagamentoPix(db, outroCaixa, { id: c.id }, provedor))).message).toContain("outro caixa");
    const login = `pix.fechado.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa fechado ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const semSessao = await atorDoCargo(db, "caixa", login);
    expect((await erroDe(cancelarCobrancaPix(db, semSessao, { id: c.id }, provedor))).message).toContain("Abra o caixa");
    expect((await verCobrancaPix(db, caixa, { id: c.id })).estado).toBe("aguardando");
    await cancelarCobrancaPix(db, caixa, { id: c.id }, provedor);
  });
});

describe("fechar o caixa com Pix esperando (revisão)", () => {
  it("pergunta ao banco: o pago entra neste caixa; o resto é cancelado; o pagamento que vier depois alerta", async () => {
    const cx = await novoCaixaAberto();
    const a = await pedidoEnviado([[2100, 1]]);
    const b = await pedidoEnviado([[2200, 1]]);
    const ca = await gerar(a.pedidoId, {}, cx);
    const cb = await gerar(b.pedidoId, {}, cx);
    expect((await situacaoDoCaixa(db, cx)).sessao?.pixAguardando).toBe(2);
    await provedor.pagar(await txidDe(ca)); // pago, aviso perdido
    expect(await conferirPixAntesDeFechar(db, cx, provedor)).toEqual({ pagos: 1, esperando: 1, semResposta: 0 });
    expect(await recebimentos(a.pedidoId)).toBe(1);
    const sessao = (await sql<{ sessao_id: number }>`SELECT sessao_id FROM pix_cobranca WHERE id = ${ca.id}`.execute(db)).rows[0]!.sessao_id;
    expect((await sql<{ sessao_id: number }>`SELECT sessao_id FROM pedido_pagamento WHERE pedido_id = ${a.pedidoId}`.execute(db)).rows[0]!.sessao_id).toBe(sessao);
    expect((await fecharCaixa(db, cx, { contado: {}, deixado: {}, chave: ch() })).pixCancelados).toBe(1);
    expect(await verCobrancaPix(db, caixa, { id: cb.id })).toMatchObject({ estado: "cancelada", motivoFim: "caixa_fechado" });
    const tarde = await provedor.pagar(await txidDe(cb));
    expect((await tratarAvisoPix(db, provedor, tarde.aviso)).resultados).toEqual(["cobranca_cancelada"]);
    expect(await recebimentos(b.pedidoId)).toBe(0);
    expect(await alertasDoPix(tarde.pagamento.idPagamento)).toHaveLength(1);
  });

  it("fechar direto (sem consultar antes) também não deixa Pix esperando num caixa fechado", async () => {
    const cx = await novoCaixaAberto();
    const { pedidoId } = await pedidoEnviado([[2300, 1]]);
    const c = await gerar(pedidoId, {}, cx);
    expect((await fecharCaixa(db, cx, { contado: {}, deixado: {}, chave: ch() })).pixCancelados).toBe(1);
    expect((await verCobrancaPix(db, caixa, { id: c.id })).motivoFim).toBe("caixa_fechado");
  });
});

describe("avisos recusados não enchem a tabela (revisão)", () => {
  it("acima de 20 recusas no minuto, as outras só são contadas", async () => {
    // A janela de agora e a próxima já cheias: nenhuma linha nova, mesmo se o minuto virar no meio do teste.
    await sql`INSERT INTO limite_publico (chave, janela, contagem) VALUES
      ('pix-recusa:simulador', date_trunc('minute', now()), 100), ('pix-recusa:simulador', date_trunc('minute', now()) + interval '1 minute', 100)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = 100`.execute(db);
    const antes = Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_aviso WHERE resultado = 'recusado'`.execute(db)).rows[0]!.n);
    for (let i = 0; i < 5; i++) expect((await tratarAvisoPix(db, provedor, { corpo: "{}", cabecalhos: {} })).autentico).toBe(false);
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_aviso WHERE resultado = 'recusado'`.execute(db)).rows[0]!.n)).toBe(antes);
    await zerarRecusas();
    await tratarAvisoPix(db, provedor, { corpo: "{}", cabecalhos: {} });
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pix_aviso WHERE resultado = 'recusado'`.execute(db)).rows[0]!.n)).toBe(antes + 1);
  });
});
