/**
 * Sangria cega até a recontagem (decisão 0069; responsável: "ESCONDER" em 17/12/2026; H1 a H9 respondidas em 18/12/2026),
 * contra PostgreSQL real, por papel.
 * - Quem reconta e não é sócio (gerente, administrador) não recebe o valor declarado antes da recontagem por nenhuma
 *   leitura da gestão, nem consegue CALCULÁ-LO (H8): fundo + recebido em dinheiro + suprimentos − estornos + quitações −
 *   troco − diferença, nos cenários da revisão do PR 352 (sangria com troco total; sangria e envelope do fechamento com
 *   recontagem parcial; só o envelope do fechamento), pelo relatório, pela auditoria e pelo caixa seguinte do terminal.
 * - Os sócios (sócio investidor e sócio gerente) veem tudo, sempre, sem "Ver o valor" e sem registro; recontam assim mesmo
 *   (menos a sangria que autorizaram).
 * - Exceções de sempre: o operador (digitou), quem aprova ("Ver o valor", e não reconta) e quem não reconta (supervisor,
 *   gravado). Quem viu o valor ou o esperado (contagem surpresa) não reconta: código e banco.
 * - A última recontagem confere o fechamento uma vez só, mesmo com duas recontagens ao mesmo tempo.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  caixaDeAvisos,
  centralDeAlertas,
  conferirFechamento,
  criarAlerta,
  decidirConferencia,
  consultarAuditoria,
  contagemSurpresa,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  fecharCaixa,
  lancarFechamentosConferidos,
  receberPagamento,
  abrirPedido,
  enviarRodada,
  lancarItem,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  type RelatorioDoFechamento,
  conferirFechamento as conferir,
  CARGOS_QUE_VEEM_TUDO,
  faturamentoDoPeriodo,
  vigiarCaixa,
  estornarPagamento,
  montarResumoDoDia,
  iniciarContagemSurpresa,
  lancarMovimentoDoCaixa,
  listarAutorizacoes,
  listarEnvelopes,
  listarFechamentos,
  painelDeHoje,
  pedirAutorizacao,
  recontarEnvelope,
  relatorioDoFechamento,
  responderAutorizacao,
  resumoDoDia,
  situacaoDoCaixa,
  verMinhaAutorizacao,
  verValorDaAutorizacao,
  type Ator,
} from "../src/index";
import { turnosDoDiaTodo } from "../src/semente";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, emCedulas, prepararDados, recontarEnvelopesDoCaixa } from "./apoio";

let db: Banco;
let admin: Ator;
let dono: Ator;
let socioGerente: Ator;
let gerente: Ator;
let gerente2: Ator;
let supervisor: Ator;
let financeiro: Ator;
let programador: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-cega-${sufixo}-${++n}`;
const env = () => `C${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `cega.sup.${sufixo}`, senha: SENHA_DE_TESTE };


async function novoCaixa(): Promise<Ator> {
  const login = `cega.cx.${sufixo}.${++n}`;
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Caixa cega ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  return atorDoCargo(db, "caixa", login);
}
async function abrir(ator: Ator, terminalId: number, fundo: Record<string, number>): Promise<number> {
  const s = await abrirCaixa(db, ator, { terminalId, fundo, checklist: (await situacaoDoCaixa(db, ator)).checklist, justificativa: "Teste da sangria cega", chave: ch() });
  return s.sessao!.id;
}
async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number; terminalId: number }> {
  const ator = await novoCaixa();
  const terminalId = (await criarTerminal(db, admin, { nome: `Cega ${sufixo} ${++n}` })).id;
  return { ator, sessaoId: await abrir(ator, terminalId, { "5000": 2 }), terminalId };
}

let cat = 0;
let tipo = 0;
async function pedidoEnviado(preco: number): Promise<number> {
  const pedidoId = (await abrirPedido(db, gerente, { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Prod cega ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, gerente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, gerente, { pedidoId, rodadaId: r.rodadaId });
  return pedidoId;
}

const somaOuNulo = (xs: (number | null)[]) => xs.reduce<number | null>((t, x) => (t === null || x === null ? null : t + x), 0);
const emDinheiro = (xs: { forma: string; centavos: number | null }[]) => somaOuNulo(xs.filter((x) => x.forma === "dinheiro").map((x) => x.centavos));

/**
 * A conta da revisão do PR 352: com o relatório, a soma dos envelopes do caixa (sangrias e o do fechamento) é
 * fundo + recebido em dinheiro + suprimentos − estornos em dinheiro + quitações em dinheiro − estornos de quitação em
 * dinheiro − troco − diferença. No caso comum a diferença é zero, então ela não é necessária. Nulo: não dá para calcular.
 */
function somaDosEnvelopesPeloRelatorio(r: RelatorioDoFechamento): number | null {
  const suprimentos = somaOuNulo(r.movimentos.filter((m) => m.tipo === "suprimento").map((m) => m.valorCentavos));
  const partes = [r.fundoCentavos, emDinheiro(r.recebido), suprimentos, emDinheiro(r.estornos), emDinheiro(r.quitacoes), emDinheiro(r.estornosDeQuitacao), r.deixadoCentavos];
  if (partes.some((x) => x === null)) return null;
  const [fundo, recebido, sup, est, quit, estQ, troco] = partes as number[];
  return fundo! + recebido! + sup! - est! + quit! - estQ! - troco! - (r.diferencaCentavos ?? 0);
}

/**
 * A mesma conta pela auditoria (o fundo da abertura, o troco do fechamento e os pagamentos em dinheiro do caixa). Nulo:
 * algum número veio escondido.
 */
async function somaDosEnvelopesPelaAuditoria(quem: Ator, sessaoId: number, desde: Date): Promise<number | null> {
  const linhas = [
    ...(await consultarAuditoria(db, quem, { acao: "caixa.operar", de: desde.toISOString(), limite: 200 })),
    ...(await consultarAuditoria(db, quem, { acao: "pagamento.marcar_pago", de: desde.toISOString(), limite: 200 })),
  ];
  const d = (l: { detalhes: unknown }) => l.detalhes as Record<string, unknown>;
  const abrirL = linhas.find((l) => l.alvoTipo === "caixa_sessao" && l.alvoId === String(sessaoId) && d(l).operacao === "abrir");
  const fecharL = linhas.find((l) => l.alvoTipo === "caixa_sessao" && l.alvoId === String(sessaoId) && (d(l).operacao === "fechar" || d(l).operacao === "passagem"));
  if (!abrirL || !fecharL) throw new Error("a auditoria do caixa não foi achada");
  const recebidos = linhas.filter((l) => d(l).operacao === "receber" && d(l).forma === "dinheiro" && d(l).sessaoId === sessaoId).map((l) => d(l).valorCentavos as number | null);
  const partes = [d(abrirL).fundoCentavos as number | null, somaOuNulo(recebidos), d(fecharL).deixadoCentavos as number | null];
  if (partes.some((x) => x === null)) return null;
  return partes[0]! + partes[1]! - partes[2]!;
}

async function idDoEnvelope(numero: string): Promise<number> {
  return (await sql<{ id: number }>`SELECT id FROM caixa_envelope WHERE numero = ${numero}`.execute(db)).rows[0]!.id;
}


/**
 * Procura, em qualquer profundidade, um dos valores em centavos (só em campos de dinheiro: nome terminado em "Centavos" ou
 * "centavos"; números de registro, como ids, não contam) ou um dos textos (ex.: "37,37"). Devolve onde achou, para a
 * mensagem do teste dizer qual leitura vazou.
 */
function vazou(onde: string, v: unknown, numeros: number[], textos: string[]): string[] {
  const achados: string[] = [];
  const andar = (x: unknown, caminho: string) => {
    if (typeof x === "number" && /[cC]entavos$/.test(caminho) && numeros.includes(x)) achados.push(`${onde}${caminho} = ${x}`);
    else if (typeof x === "string" && textos.some((t) => x.includes(t))) achados.push(`${onde}${caminho} = "${x}"`);
    else if (Array.isArray(x)) x.forEach((y, i) => andar(y, `${caminho}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) andar(y, `${caminho}.${k}`);
  };
  andar(v, "");
  return achados;
}

/** Tudo o que a gestão mostra a esta pessoa sobre o caixa: cada leitura, com o nome dela. */
async function leiturasDa(quem: Ator, sessaoId: number, desde: Date): Promise<[string, unknown][]> {
  const l: [string, unknown][] = [
    ["autorizações", await listarAutorizacoes(db, quem).catch(() => null)],
    ["relatório", await relatorioDoFechamento(db, quem, { sessaoId }).catch(() => null)],
    ["fechamentos", (await listarFechamentos(db, quem, { situacao: "todos" }).catch(() => [])).filter((f) => f.sessaoId === sessaoId)],
    ["para conferir", (await listarFechamentos(db, quem, { situacao: "para_conferir" }).catch(() => [])).filter((f) => f.sessaoId === sessaoId)],
    ["cofre", await listarEnvelopes(db, quem, { situacao: "todos" }).catch(() => null)],
    ["resumo do dia", await resumoDoDia(db, quem, {}).catch(() => null)],
    ["caixa de avisos", await caixaDeAvisos(db, quem).catch(() => null)],
    ["central de alertas", await centralDeAlertas(db, quem, {}).catch(() => null)],
    ["hoje", await painelDeHoje(db, quem, {}).catch(() => null)],
  ];
  for (const acao of ["caixa.operar", "caixa.autorizar", "caixa.conferir"])
    l.push([`auditoria ${acao}`, (await consultarAuditoria(db, quem, { acao, de: desde.toISOString(), limite: 200 }).catch(() => [])).map((r) => r.detalhes)]);
  return l;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  admin = await atorDoCargo(db, "administrador");
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  const g2 = `cega.ger.${sufixo}`;
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente dois ${sufixo}`, login: g2, senha: SENHA_DE_TESTE, cargo: "gerente" });
  gerente2 = await atorDoCargo(db, "gerente", g2);
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Sup cega ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  supervisor = await atorDoCargo(db, "supervisor", sup.login);
  cat = (await salvarCategoria(db, gerente, { nome: `Cega ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa cega ${sufixo}`, area: "cozinha" })).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("sangria cega até a recontagem (decisão 0069)", () => {
  it("antes da recontagem, gerente e administrador não recebem o valor; os sócios recebem tudo; quem aprova vê ao aprovar; depois da recontagem, todos veem", async () => {
    const desde = new Date(Date.now() - 1000);
    const { ator: caixa, sessaoId } = await caixaAberto();
    const VALOR = 3737; // R$ 37,37
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos: VALOR }, chave: ch() });
    // O operador vê o valor que digitou.
    expect(p.resumo).toBe("Sangria de R$ 37,37");
    expect((await verMinhaAutorizacao(db, caixa, { id: p.id })).resumo).toBe("Sangria de R$ 37,37");
    // O alerta do pedido sai sem o valor.
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.autorizacao' AND dados->>'pedidoId' = ${String(p.id)}`.execute(db)).rows;
    expect(alerta).toHaveLength(1);
    expect(alerta[0]!.texto).not.toMatch(/R\$|37,37/);
    // Um alerta antigo (de antes da 0085) com o valor no texto: sai sem o valor na caixa de avisos e na central.
    await criarAlerta(db, { unidadeId: gerente.unidadeId!, paraCargos: ["gerente", "gerente_geral"], tipo: "caixa.autorizacao", texto: "Caixa antigo pede autorização: Sangria de R$ 37,37. Abra Atendimento, Autorizações.", dados: { pedidoId: p.id } });

    // Quem reconta e não é sócio (administrador e gerentes) não vê o valor do pedido, nem no "Precisa de você".
    const cegos = { admin, gerente, gerente2 };
    for (const [nome, quem] of Object.entries(cegos)) {
      const x = (await listarAutorizacoes(db, quem)).find((y) => y.id === p.id);
      expect(x, nome).toMatchObject({ resumo: "Sangria", valorEscondido: true, situacao: "esperando" });
      expect(vazou(`${nome} hoje`, await painelDeHoje(db, quem, {}).catch(() => null), [VALOR], ["R$ 37,37"])).toEqual([]);
    }
    // Os sócios veem o valor direto, sem "Ver o valor" e sem ficar gravados como quem viu.
    for (const [nome, quem] of Object.entries({ dono, socioGerente })) {
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id), nome).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
      expect((await verValorDaAutorizacao(db, quem, { id: p.id })).resumo, nome).toBe("Sangria de R$ 37,37");
    }
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE pedido_id = ${p.id} AND usuario_id IN (${dono.usuarioId}, ${socioGerente.usuarioId})`.execute(db)).rows).toHaveLength(0);
    // O financeiro não tem a ação; o caixa não pede o próprio "Ver o valor" (a dele já mostra).
    expect((await erroDe(verValorDaAutorizacao(db, financeiro, { id: p.id }))).codigo).toBe("sem_permissao");
    expect((await erroDe(verValorDaAutorizacao(db, caixa, { id: p.id }))).codigo).toBe("sem_permissao");

    // O supervisor não reconta: vê o valor direto (e fica gravado que viu).
    const doSup = (await listarAutorizacoes(db, supervisor)).find((y) => y.id === p.id);
    expect(doSup).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE pedido_id = ${p.id} AND usuario_id = ${supervisor.usuarioId}`.execute(db)).rows).toHaveLength(1);

    // O gerente que vai aprovar toca em "Ver o valor" (fica gravado; repetir devolve o mesmo) e aprova.
    const visto = await verValorDaAutorizacao(db, gerente, { id: p.id });
    expect(visto).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
    expect(await verValorDaAutorizacao(db, gerente, { id: p.id })).toEqual(visto);
    expect((await listarAutorizacoes(db, gerente)).find((y) => y.id === p.id)?.resumo).toBe("Sangria de R$ 37,37");
    expect((await responderAutorizacao(db, gerente, { id: p.id, aprovado: true })).resumo).toBe("Sangria de R$ 37,37");
    const envSangria = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: VALOR, motivo: "Cofre", envelope: envSangria, autorizacao: { autorizacaoId: p.id }, chave: ch() });
    // Fundo 100,00 - 37,37 = 62,63. Conta tudo e deixa 50,00: o envelope do fechamento é de 12,63.
    await fecharCaixa(db, caixa, { contado: emCedulas(6263), deixado: { "5000": 1 }, envelope: env(), chave: ch() });

    // Administrador e o gerente que não viu: nenhum valor literal (sangria, envelope do fechamento, totais) em nenhuma leitura.
    const segredos = { numeros: [VALOR, 1263, 6263], textos: ["R$ 37,37", "R$ 12,63", "R$ 62,63"] };
    for (const [nome, quem] of Object.entries({ admin, gerente2 })) {
      for (const [leitura, valor] of await leiturasDa(quem, sessaoId, desde)) expect(vazou(`${nome} ${leitura}`, valor, segredos.numeros, segredos.textos)).toEqual([]);
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id), nome).toMatchObject({ resumo: "Sangria", valorEscondido: true, situacao: "usada" });
      expect(somaDosEnvelopesPeloRelatorio(await relatorioDoFechamento(db, quem, { sessaoId })), nome).toBeNull();
      expect(await somaDosEnvelopesPelaAuditoria(quem, sessaoId, desde), nome).toBeNull();
    }
    // O financeiro (não reconta) também não vê os números da gaveta (H3).
    expect(await relatorioDoFechamento(db, financeiro, { sessaoId })).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, diferencaCentavos: null, fundoCentavos: null, numerosEscondidos: true });
    // Os sócios veem tudo antes da recontagem: totais, sangria, envelopes (também no Cofre) e a auditoria.
    for (const [nome, quem] of Object.entries({ dono, socioGerente })) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(r, nome).toMatchObject({ esperadoCentavos: 6263, contadoCentavos: 6263, diferencaCentavos: 0, fundoCentavos: 10000, deixadoCentavos: 5000, numerosEscondidos: false, situacao: "esperando_recontagem" });
      expect(r.movimentos, nome).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: VALOR, envelope: envSangria })]);
      expect(r.envelopes.map((e) => e.declaradoCentavos), nome).toEqual([VALOR, 1263]);
      expect(somaDosEnvelopesPeloRelatorio(r), nome).toBe(VALOR + 1263);
      expect(await somaDosEnvelopesPelaAuditoria(quem, sessaoId, desde), nome).toBe(VALOR + 1263);
      expect((await listarEnvelopes(db, quem)).find((e) => e.numero === envSangria)?.declaradoCentavos, nome).toBe(VALOR);
    }

    // Quem aprovou não reconta (nem sócio); o supervisor não tem a ação.
    const daSangria = await idDoEnvelope(envSangria);
    const doFechamento = (await listarEnvelopes(db, gerente2)).find((e) => e.sessaoId === sessaoId && e.origem === "fechamento")!.id;
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId: daSangria, encontrado: true, contado: emCedulas(VALOR) }))).message).toMatch(/Quem autorizou/);
    expect((await erroDe(recontarEnvelope(db, supervisor, { envelopeId: daSangria, encontrado: true, contado: emCedulas(VALOR) }))).codigo).toBe("sem_permissao");

    // Outro gerente reconta os dois: o valor volta para todos, a conta da gaveta aparece e o sistema confere sozinho.
    await recontarEnvelope(db, gerente2, { envelopeId: daSangria, encontrado: true, contado: emCedulas(VALOR) });
    // Com um envelope ainda no cofre, para o administrador continua tudo escondido (H8), também o valor da sangria recontada.
    const meio = await relatorioDoFechamento(db, admin, { sessaoId });
    expect(meio).toMatchObject({ esperadoCentavos: null, fundoCentavos: null, situacao: "esperando_recontagem" });
    expect(meio.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: null, envelope: envSangria })]);
    expect(meio.envelopes.map((e) => [e.declaradoCentavos, e.recontagem?.contadoCentavos ?? null])).toEqual([[null, null], [null, null]]);
    await recontarEnvelope(db, gerente2, { envelopeId: doFechamento, encontrado: true, contado: emCedulas(1263) });
    for (const quem of [socioGerente, gerente2, admin, financeiro]) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(r).toMatchObject({ esperadoCentavos: 6263, contadoCentavos: 6263, diferencaCentavos: 0, situacao: "conferido", numerosEscondidos: false });
      expect(somaDosEnvelopesPeloRelatorio(r)).toBe(VALOR + 1263);
    }
    for (const quem of [socioGerente, gerente2, admin]) {
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
      const auditoria = await consultarAuditoria(db, quem, { acao: "caixa.operar", de: desde.toISOString(), limite: 200 });
      expect(auditoria.some((r) => r.alvoTipo === "caixa_movimento" && (r.detalhes as Record<string, unknown>).valorCentavos === VALOR)).toBe(true);
      expect(await somaDosEnvelopesPelaAuditoria(quem, sessaoId, desde)).toBe(VALOR + 1263);
    }
  });

  it("dedução (revisão do PR 352), sangria com troco total: nem o relatório, nem a auditoria, nem o caixa seguinte do terminal dão o valor", async () => {
    const desde = new Date(Date.now() - 1000);
    const { ator: caixa, sessaoId, terminalId } = await caixaAberto();
    // Uma venda em dinheiro e outra em Pix: o Pix continua à vista.
    await receberPagamento(db, caixa, { pedidoId: await pedidoEnviado(1100), forma: "dinheiro", valorCentavos: 1100, recebidoCentavos: 1100, chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: await pedidoEnviado(1500), forma: "pix", valorCentavos: 1500, chave: ch() });
    const numero = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 3737, motivo: "Cofre", envelope: numero, autorizacao: sup, chave: ch() });
    // 100,00 + 11,00 − 37,37 = 73,63, e fica tudo de troco (sem envelope do fechamento).
    await fecharCaixa(db, caixa, { contado: emCedulas(7363), deixado: emCedulas(7363), chave: ch() });
    // O caixa seguinte abre no mesmo terminal com o troco (o fundo dele é o troco deste) e passa o caixa.
    const seguinte = await novoCaixa();
    const sessao2 = await abrir(seguinte, terminalId, emCedulas(7363));
    await fecharCaixa(db, seguinte, { contado: emCedulas(7363), deixado: emCedulas(7363), passagem: true, chave: ch() });
    for (const [nome, quem] of Object.entries({ admin, gerente2 })) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(somaDosEnvelopesPeloRelatorio(r), nome).toBeNull();
      expect(r, nome).toMatchObject({ fundoCentavos: null, deixadoCentavos: null, numerosEscondidos: true });
      expect(r.recebido.find((x) => x.forma === "dinheiro")?.centavos, nome).toBeNull();
      expect(r.recebido.find((x) => x.forma === "pix")?.centavos, nome).toBe(1500);
      expect(await somaDosEnvelopesPelaAuditoria(quem, sessaoId, desde), nome).toBeNull();
      // Cada parte da conta, sozinha, também vem sem o valor na auditoria (o pagamento em dinheiro; o Pix continua).
      const pagamentos = (await consultarAuditoria(db, quem, { acao: "pagamento.marcar_pago", de: desde.toISOString(), limite: 200 }))
        .map((l) => l.detalhes as Record<string, unknown>)
        .filter((d) => d.operacao === "receber" && d.sessaoId === sessaoId);
      expect(pagamentos.map((d) => [d.forma, d.valorCentavos]).sort(), nome).toEqual([["dinheiro", null], ["pix", 1500]]);
      // O caixa seguinte: o fundo e o "anterior" diriam o troco deste.
      const r2 = await relatorioDoFechamento(db, quem, { sessaoId: sessao2 });
      expect(r2, nome).toMatchObject({ fundoCentavos: null, anteriorCentavos: null, deixadoCentavos: null, contadoCentavos: null, numerosEscondidos: true });
      expect(await somaDosEnvelopesPelaAuditoria(quem, sessao2, desde), nome).toBeNull();
    }
    // O sócio calcula (vê tudo); recontado o envelope, o gerente também.
    expect(somaDosEnvelopesPeloRelatorio(await relatorioDoFechamento(db, socioGerente, { sessaoId }))).toBe(3737);
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(numero), encontrado: true, contado: emCedulas(3737) });
    expect(somaDosEnvelopesPeloRelatorio(await relatorioDoFechamento(db, admin, { sessaoId }))).toBe(3737);
    expect(await somaDosEnvelopesPelaAuditoria(admin, sessaoId, desde)).toBe(3737);
    expect((await relatorioDoFechamento(db, admin, { sessaoId: sessao2 })).fundoCentavos).toBe(7363);
  });

  it("dedução, sangria e envelope do fechamento com recontagem parcial: o envelope recontado não revela o outro", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    const [s1, fe] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", envelope: s1, autorizacao: sup, chave: ch() });
    // 100 − 20 = 80; conta 80 e deixa 30: o envelope do fechamento é de 50.
    await fecharCaixa(db, caixa, { contado: { "5000": 1, "1000": 3 }, deixado: { "1000": 3 }, envelope: fe, chave: ch() });
    // Recontado só o do fechamento: a resposta a quem recontou e as leituras dos outros não trazem o declarado nem os números.
    const resposta = await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: { "5000": 1 } });
    expect(resposta.recontagem).toMatchObject({ encontrado: true, declaradoCentavos: null, contadoCentavos: null, diferencaCentavos: null });
    for (const [nome, quem] of Object.entries({ admin, gerente, gerente2 })) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(somaDosEnvelopesPeloRelatorio(r), nome).toBeNull();
      expect(r.envelopes.map((e) => [e.origem, e.declaradoCentavos, e.recontagem?.contadoCentavos ?? null, e.recontagem?.diferencaCentavos ?? null]), nome).toEqual([
        ["sangria", null, null, null],
        ["fechamento", null, null, null],
      ]);
      expect(r.movimentos.map((m) => m.valorCentavos), nome).toEqual([null]);
      const noCofre = (await listarEnvelopes(db, quem, { situacao: "todos" })).find((e) => e.numero === fe)!;
      expect(noCofre.recontagem, nome).toMatchObject({ declaradoCentavos: null, contadoCentavos: null, diferencaCentavos: null });
      expect(noCofre.declaradoCentavos, nome).toBeUndefined();
    }
    // O sócio vê tudo, também o resultado da recontagem.
    expect((await listarEnvelopes(db, socioGerente, { situacao: "todos" })).find((e) => e.numero === fe)!.recontagem).toMatchObject({ declaradoCentavos: 5000, diferencaCentavos: 0 });
    // Recontado o último, tudo aparece (o resultado das duas recontagens também).
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(s1), encontrado: true, contado: { "2000": 1 } });
    const r = await relatorioDoFechamento(db, gerente2, { sessaoId });
    expect(somaDosEnvelopesPeloRelatorio(r)).toBe(7000);
    expect(r.envelopes.map((e) => [e.declaradoCentavos, e.recontagem?.diferencaCentavos])).toEqual([[2000, 0], [5000, 0]]);
  });

  it("dedução, só o envelope do fechamento: contado menos o troco não sai; Pix e cartão continuam", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    await receberPagamento(db, caixa, { pedidoId: await pedidoEnviado(3000), forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 3000, chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: await pedidoEnviado(2500), forma: "credito", valorCentavos: 2500, bandeira: "Visa", comprovante: "4242", chave: ch() });
    // 100 + 30 = 130; conta 130, deixa 50: o envelope do fechamento é de 80.
    await fecharCaixa(db, caixa, { contado: { "5000": 2, "2000": 1, "1000": 1 }, deixado: { "5000": 1 }, envelope: env(), chave: ch() });
    for (const [nome, quem] of Object.entries({ admin, gerente })) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(somaDosEnvelopesPeloRelatorio(r), nome).toBeNull();
      expect(r, nome).toMatchObject({ contadoCentavos: null, deixadoCentavos: null, contadoDetalhe: null, deixadoDetalhe: null, fundoCentavos: null, fundoDetalhe: null });
      expect(r.recebido.find((x) => x.forma === "credito")?.centavos, nome).toBe(2500);
      expect(r.recebido.find((x) => x.forma === "dinheiro")?.centavos, nome).toBeNull();
    }
    expect(somaDosEnvelopesPeloRelatorio(await relatorioDoFechamento(db, dono, { sessaoId }))).toBe(8000);
  });

  it("quem viu o valor de um pedido do mesmo caixa (recusado, ou 'Ver o valor' sem aprovar) não reconta; pedido usado em outra sangria não bloqueia; o sócio reconta assim mesmo (código e banco)", async () => {
    const { ator: caixa } = await caixaAberto();
    const pedir = (valorCentavos: number) => pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos }, chave: ch() });
    // P1: o gerente dois e o sócio gerente veem o valor; o gerente dois recusa. P2 (o mesmo valor): o supervisor aprova.
    const p1 = await pedir(1111);
    await verValorDaAutorizacao(db, gerente2, { id: p1.id });
    await verValorDaAutorizacao(db, socioGerente, { id: p1.id });
    await responderAutorizacao(db, gerente2, { id: p1.id, aprovado: false });
    const p2 = await pedir(1111);
    await responderAutorizacao(db, supervisor, { id: p2.id, aprovado: true });
    const e1 = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1111, motivo: "Cofre", envelope: e1, autorizacao: { autorizacaoId: p2.id }, chave: ch() });
    // P3: o gerente dois vê o valor, o supervisor aprova, e a sangria 2 usa o P3. A sangria 3 vem depois, pela senha.
    const p3 = await pedir(700);
    await verValorDaAutorizacao(db, gerente2, { id: p3.id });
    await responderAutorizacao(db, supervisor, { id: p3.id, aprovado: true });
    const [e2, e3] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 700, motivo: "Cofre", envelope: e2, autorizacao: { autorizacaoId: p3.id }, chave: ch() });
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 900, motivo: "Cofre", envelope: e3, autorizacao: sup, chave: ch() });
    const recontar = async (quem: Ator, numero: string, valor: number) => recontarEnvelope(db, quem, { envelopeId: await idDoEnvelope(numero), encontrado: true, contado: emCedulas(valor) });

    // A sangria 1: o gerente dois viu o valor no P1 (recusado, do mesmo caixa, antes da sangria). Código e banco recusam.
    expect((await erroDe(recontar(gerente2, e1, 1111))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await idDoEnvelope(e1)}, true, 1111, '{}', 0, ${gerente2.usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    const recusa = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.conferir' AND resultado = 'recusado'
      AND alvo_tipo = 'caixa_envelope' AND alvo_id = ${String(await idDoEnvelope(e1))} AND detalhes->>'motivo' = 'conhece_o_valor'`.execute(db)).rows[0]!.n;
    expect(recusa).toBe("1");
    // A sangria 2: viu o P3, que é o dela. Recusado.
    expect((await erroDe(recontar(gerente2, e2, 700))).message).toMatch(/já viu o valor/);
    // A sangria 3: o P3 foi usado na sangria 2 (outro valor): o gerente dois reconta.
    expect((await recontar(gerente2, e3, 900)).recontagem).toMatchObject({ encontrado: true });
    // O sócio gerente viu o P1 (sem ficar gravado) e reconta a sangria 1; o administrador, que não viu, a 2.
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE usuario_id = ${socioGerente.usuarioId} AND pedido_id = ${p1.id}`.execute(db)).rows).toHaveLength(0);
    await recontar(socioGerente, e1, 1111);
    await recontar(admin, e2, 700);
    // Para quem viu, o valor do pedido continua aparecendo (ele já sabe); o supervisor ficou entre os que viram.
    expect((await listarAutorizacoes(db, gerente2)).find((y) => y.id === p1.id)?.resumo).toBe("Sangria de R$ 11,11");
    const supViu = (await sql<{ c: boolean }>`SELECT caixa_conhece_o_envelope(${supervisor.usuarioId}, ${await idDoEnvelope(e1)}) AS c`.execute(db)).rows[0]!.c;
    expect(supViu).toBe(true);
    // "Ver o valor" de pedido já respondido, sem a recontagem: recusado (sem o valor) para quem ainda não viu.
    const p4 = await pedir(1300);
    await responderAutorizacao(db, supervisor, { id: p4.id, aprovado: false });
    const naoViu = await erroDe(verValorDaAutorizacao(db, admin, { id: p4.id }));
    expect(naoViu.codigo).toBe("sem_permissao");
    expect(naoViu.message).not.toMatch(/13,00/);
    const naoViuGerente = await erroDe(verValorDaAutorizacao(db, gerente, { id: p4.id }));
    expect(naoViuGerente.codigo).toBe("conflito");
    expect(naoViuGerente.message).not.toMatch(/13,00/);
  });

  it("o supervisor que chama 'Ver o valor' direto (sem a lista) fica gravado como quem viu (H5)", async () => {
    const { ator: caixa } = await caixaAberto();
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos: 4321 }, chave: ch() });
    expect((await verValorDaAutorizacao(db, supervisor, { id: p.id })).resumo).toBe("Sangria de R$ 43,21");
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE pedido_id = ${p.id} AND usuario_id = ${supervisor.usuarioId}`.execute(db)).rows).toHaveLength(1);
  });

  it("quem fez a contagem surpresa num caixa viu o esperado: não reconta nenhum envelope dele, nem os de depois nem o do fechamento (código e banco); o sócio reconta", async () => {
    const { ator: caixa, sessaoId: s } = await caixaAberto();
    const [antes, depois] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2500, motivo: "Cofre", envelope: antes, autorizacao: sup, chave: ch() });
    const contar = async (quem: Ator) => contagemSurpresa(db, quem, { inicioId: (await iniciarContagemSurpresa(db, quem, { sessaoId: s })).inicioId, contado: { "5000": 1, "2000": 1, "500": 1 } });
    expect(await contar(gerente2)).toMatchObject({ esperadoCentavos: 7500, diferencaCentavos: 0 });
    expect(await contar(socioGerente)).toMatchObject({ esperadoCentavos: 7500, diferencaCentavos: 0 });
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1500, motivo: "Cofre", envelope: depois, autorizacao: sup, chave: ch() });
    expect((await erroDe(recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(antes), encontrado: true, contado: { "2000": 1, "500": 1 } }))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await idDoEnvelope(antes)}, true, 2500, '{}', 0, ${gerente2.usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    expect((await erroDe(recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(depois), encontrado: true, contado: { "1000": 1, "500": 1 } }))).message).toMatch(/já viu o valor/);
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(depois), encontrado: true, contado: { "1000": 1, "500": 1 } });
    // Fecha (100 − 25 − 15 = 60, tudo no envelope): para quem não é sócio, os números da contagem surpresa esperam.
    const fe = env();
    await fecharCaixa(db, caixa, { contado: { "5000": 1, "1000": 1 }, deixado: {}, envelope: fe, chave: ch() });
    expect((await relatorioDoFechamento(db, admin, { sessaoId: s })).surpresas).toEqual([
      expect.objectContaining({ contadoCentavos: null, esperadoCentavos: null, diferencaCentavos: null }),
      expect.objectContaining({ contadoCentavos: null, esperadoCentavos: null, diferencaCentavos: null }),
    ]);
    expect((await relatorioDoFechamento(db, dono, { sessaoId: s })).surpresas.map((x) => x.esperadoCentavos)).toEqual([7500, 7500]);
    // O do fechamento também não (a conta com o esperado da surpresa daria o valor dele).
    expect((await erroDe(recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: { "5000": 1, "1000": 1 } }))).message).toMatch(/já viu o valor/);
    // O sócio gerente também fez a contagem surpresa, mas reconta a sangria de antes (vê tudo, e isso é aceito).
    await recontarEnvelope(db, socioGerente, { envelopeId: await idDoEnvelope(antes), encontrado: true, contado: { "2000": 1, "500": 1 } });
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: { "5000": 1, "1000": 1 } });
    expect((await relatorioDoFechamento(db, admin, { sessaoId: s })).surpresas.map((x) => x.esperadoCentavos)).toEqual([7500, 7500]);
    // O alerta da contagem surpresa: com o valor só para os sócios (aqui não passou da tolerância: nenhum alerta).
    expect((await sql`SELECT 1 FROM aviso WHERE tipo = 'caixa.surpresa' AND dados->>'sessaoId' = ${String(s)}`.execute(db)).rows).toHaveLength(0);
  });

  it("alerta da contagem surpresa: com o valor para os sócios, sem o valor para gerência e administrador", async () => {
    const { sessaoId: s } = await caixaAberto();
    const { inicioId } = await iniciarContagemSurpresa(db, gerente2, { sessaoId: s });
    await contagemSurpresa(db, gerente2, { inicioId, contado: { "5000": 1 } });
    const alertas = (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.surpresa' AND dados->>'sessaoId' = ${String(s)} ORDER BY id`.execute(db)).rows;
    expect(alertas).toEqual([
      { para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 50,00/) },
      { para_cargos: ["gerente", "administrador"], texto: expect.not.stringMatching(/R\$/) },
    ]);
  });

  it("alerta de diferença gravado antes da 0085: sem o valor para quem não é sócio enquanto o caixa espera a recontagem", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    await fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: {}, envelope: env(), chave: ch() });
    // Como um alerta antigo: sai na hora do fechamento, com a diferença no texto.
    await criarAlerta(db, { unidadeId: gerente.unidadeId!, paraCargos: ["gerente_geral", "gerente", "dono", "administrador"], tipo: "caixa.diferenca", texto: `Fechamento antigo com diferença de falta de R$ 50,00 (${sufixo}).`, dados: { sessaoId } });
    const antigo = (texto: string) => texto.startsWith("Fechamento antigo") && texto.includes(sufixo);
    const textos = async (quem: Ator) => [
      ...(await caixaDeAvisos(db, quem)).filter((a) => a.tipo === "caixa.diferenca" && antigo(a.texto)).map((a) => a.texto),
      ...(await centralDeAlertas(db, quem, {})).cartoes.filter((c) => c.tipo === "caixa.diferenca" && antigo(c.texto)).map((c) => c.texto),
    ];
    for (const quem of [gerente2, admin]) {
      const t = await textos(quem);
      expect(t.length).toBeGreaterThan(0);
      for (const x of t) expect(x).not.toMatch(/R\$ 50,00/);
    }
    const doSocio = await textos(socioGerente);
    expect(doSocio.length).toBeGreaterThan(0);
    for (const x of doSocio) expect(x).toMatch(/R\$ 50,00/);
    await recontarEnvelope(db, gerente2, { envelopeId: (await listarEnvelopes(db, gerente2)).find((e) => e.sessaoId === sessaoId)!.id, encontrado: true, contado: { "5000": 1 } });
    const depois = await textos(gerente2);
    expect(depois.length).toBeGreaterThan(0);
    for (const x of depois) expect(x).toMatch(/R\$ 50,00/);
  });

  it("a conferência espera a recontagem: sem alerta à gerência nem evento antes (os sócios, na hora); acima da tolerância, o alerta à gerência sai uma vez só na última recontagem", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    const [s1, fe] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", envelope: s1, autorizacao: sup, chave: ch() });
    // Esperado 80,00; conta 50,00 e deixa nada: falta 30,00, com o envelope do fechamento de 50,00.
    await fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: {}, envelope: fe, chave: ch() });
    const alertas = async () =>
      (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(sessaoId)} ORDER BY id`.execute(db)).rows;
    const eventos = async () => (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows.length;
    // H12: os sócios recebem o alerta com o valor na hora; a gerência e o administrador, nada ainda.
    const doSocio = { para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 30,00/) };
    expect(await alertas()).toEqual([doSocio]);
    expect(await eventos()).toBe(0);
    // Com os envelopes do próprio caixa no cofre, nem o sócio confere antes da recontagem: o código recusa (e o banco também).
    expect((await erroDe(conferirFechamento(db, socioGerente, { sessaoId, justificativa: "Antes da recontagem" }))).codigo).toBe("conflito");
    // O "Precisa de você" do gerente não mostra a diferença (a linha dos envelopes pede a recontagem). O do sócio também não
    // mostra "Conferir" enquanto ele não pode conferir (envelope do próprio caixa no cofre; rodada 5, item 5); o caso em que
    // ele pode (só o seguinte segura) está em "rodada 5".
    // Pela frase da diferença (falta, sobra ou diferença de R$ 30,00): "de R$ 30,00" sozinho achava os alertas de outros arquivos
    // ("Pix de R$ 30,00 recebido no pedido online ... depois que a cobrança venceu"), conforme a ordem sorteada (CI do PR 773).
    expect(vazou("hoje", await painelDeHoje(db, gerente2, {}), [], ["falta de R$ 30,00", "sobra de R$ 30,00", "diferença de R$ 30,00"])).toEqual([]);
    expect((await painelDeHoje(db, socioGerente, {})).precisa.filter((p) => p.chave === `fechamento-${sessaoId}`)).toEqual([]);
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(s1), encontrado: true, contado: { "2000": 1 } });
    expect(await alertas()).toEqual([doSocio]);
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: { "5000": 1 } });
    expect(await alertas()).toEqual([doSocio, { para_cargos: ["gerente", "administrador"], texto: expect.stringMatching(/falta de R\$ 30,00/) }]);
    expect(await eventos()).toBe(0);
    const r = await relatorioDoFechamento(db, gerente2, { sessaoId });
    expect(r).toMatchObject({ diferencaCentavos: -3000, situacao: "para_conferir", podeConferir: true });
    await conferirFechamento(db, gerente2, { sessaoId, justificativa: "Troco a mais, conferido" });
    expect(await eventos()).toBe(1);
    expect(await alertas()).toHaveLength(2);
  });

  it("corrida: os dois últimos envelopes recontados ao mesmo tempo, em conexões separadas, dão uma conferência e um lançamento", async () => {
    const db2 = bancoDeTeste();
    const trava = bancoDeTeste();
    try {
      for (let i = 0; i < 4; i++) {
        const { ator: caixa, sessaoId } = await caixaAberto();
        const [s1, fe] = [env(), env()];
        await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", envelope: s1, autorizacao: sup, chave: ch() });
        await fecharCaixa(db, caixa, { contado: { "5000": 1, "1000": 3 }, deixado: {}, envelope: fe, chave: ch() });
        const [a, b] = [await idDoEnvelope(s1), await idDoEnvelope(fe)];
        // Só neste teste: um gatilho faz cada recontagem destes dois envelopes esperar 300 ms logo depois de gravar (antes de
        // decidir a conferência), e uma terceira conexão segura os dois envelopes para as duas saírem juntas. Sem a trava
        // do caixa, cada uma veria a outra ainda sem gravar e ninguém conferiria.
        await sql`CREATE OR REPLACE FUNCTION teste_corrida_espera() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN IF NEW.envelope_id IN (${sql.lit(a)}, ${sql.lit(b)}) THEN PERFORM pg_sleep(0.3); END IF; RETURN NEW; END $f$`.execute(db);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
        await sql`CREATE TRIGGER teste_corrida_espera AFTER INSERT ON caixa_envelope_recontagem FOR EACH ROW EXECUTE FUNCTION teste_corrida_espera()`.execute(db);
        let corrida: Promise<unknown> = Promise.resolve();
        await trava.transaction().execute(async (t) => {
          await sql`SELECT 1 FROM caixa_envelope WHERE id IN (${a}, ${b}) FOR UPDATE`.execute(t);
          corrida = Promise.all([
            recontarEnvelope(db, gerente2, { envelopeId: a, encontrado: true, contado: { "2000": 1 } }),
            recontarEnvelope(db2, admin, { envelopeId: b, encontrado: true, contado: { "5000": 1, "1000": 3 } }),
          ]);
          await new Promise((ok) => setTimeout(ok, 300));
        });
        await corrida;
        const conferencias = (await sql<{ automatica: boolean }>`SELECT automatica FROM caixa_conferencia WHERE sessao_id = ${sessaoId}`.execute(db)).rows;
        expect(conferencias, `rodada ${i}`).toEqual([{ automatica: true }]);
        expect((await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows, `rodada ${i}`).toHaveLength(1);
        await Promise.all([lancarFechamentosConferidos(db), lancarFechamentosConferidos(db2)]);
        expect((await sql`SELECT 1 FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(sessaoId)}`.execute(db)).rows, `rodada ${i}`).toHaveLength(1);
      }
    } finally {
      await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
      await sql`DROP FUNCTION IF EXISTS teste_corrida_espera()`.execute(db);
      await db2.destroy();
      await trava.destroy();
    }
  });
});

describe("rodada 2 da revisão do PR 352 (sondas do revisor)", () => {
  /** Um terminal novo com dois operadores (o caixa seguinte abre com o troco do anterior). */
  async function terminalComDois() {
    const [um, dois] = [await novoCaixa(), await novoCaixa()];
    const terminalId = (await criarTerminal(db, admin, { nome: `Cega T ${sufixo} ${++n}` })).id;
    return { um, dois, terminalId };
  }

  it("ALTO: contagem surpresa no caixa seguinte (N+1) mostra o troco de N; quem a fez não reconta o envelope de N (código e banco); o sócio reconta", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // N-1: abre com 100 e deixa 100 (sem envelope). N: abre com 100, conta 100, deixa 30: envelope do fechamento de 70.
    const nm1 = await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
    const nn = await abrir(um, terminalId, { "5000": 2 });
    const envN = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 1, "1000": 3 }, deixado: { "1000": 3 }, envelope: envN, chave: ch() });
    // N+1 abre com o troco de N.
    const n1 = await abrir(dois, terminalId, { "1000": 3 });
    // O troco de N-1 (o fundo de N) não aparece enquanto N, o seguinte dele, espera; nem o fundo de N.
    const rNm1 = await relatorioDoFechamento(db, gerente2, { sessaoId: nm1 });
    expect(rNm1).toMatchObject({ deixadoCentavos: null, numerosEscondidos: true, situacao: "conferido" });
    expect((await relatorioDoFechamento(db, gerente2, { sessaoId: nn })).fundoCentavos).toBeNull();
    // A contagem surpresa em N+1 mostra o esperado (o troco de N): quem a fez não reconta o envelope de N, nem o de N+1.
    const { inicioId } = await iniciarContagemSurpresa(db, gerente2, { sessaoId: n1 });
    expect((await contagemSurpresa(db, gerente2, { inicioId, contado: { "1000": 3 } })).esperadoCentavos).toBe(3000);
    const contagem = emCedulas(7000);
    expect((await erroDe(recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envN), encontrado: true, contado: contagem }))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await idDoEnvelope(envN)}, true, 7000, '{}', 0, ${gerente2.usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    // O sócio que fez a mesma contagem reconta.
    const { inicioId: i2 } = await iniciarContagemSurpresa(db, socioGerente, { sessaoId: n1 });
    await contagemSurpresa(db, socioGerente, { inicioId: i2, contado: { "1000": 3 } });
    expect((await recontarEnvelope(db, socioGerente, { envelopeId: await idDoEnvelope(envN), encontrado: true, contado: contagem })).recontagem).toMatchObject({ diferencaCentavos: 0 });
    expect((await relatorioDoFechamento(db, gerente2, { sessaoId: nm1 })).deixadoCentavos).toBe(10000);
  });

  it("ALTO (sonda E): quem fez a contagem surpresa no caixa não reconta o envelope do fechamento dele", async () => {
    const { ator: cx, sessaoId } = await caixaAberto();
    const { inicioId } = await iniciarContagemSurpresa(db, gerente2, { sessaoId });
    await contagemSurpresa(db, gerente2, { inicioId, contado: { "5000": 2 } });
    const fe = env();
    await fecharCaixa(db, cx, { contado: { "5000": 1, "2000": 1, "1000": 3 }, deixado: { "1000": 3 }, envelope: fe, chave: ch() });
    expect((await erroDe(recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: emCedulas(7000) }))).message).toMatch(/já viu o valor/);
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: emCedulas(7000) });
  });

  it("MÉDIO (sonda A): a auditoria da recontagem parcial não mostra o contado nem a diferença enquanto o caixa está cego", async () => {
    const desde = new Date(Date.now() - 1000);
    const { ator, sessaoId } = await caixaAberto();
    const [s1, fe] = [env(), env()];
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", envelope: s1, autorizacao: sup, chave: ch() });
    await fecharCaixa(db, ator, { contado: { "5000": 1, "1000": 3 }, deixado: { "1000": 3 }, envelope: fe, chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(fe), encontrado: true, contado: { "5000": 1 } });
    const idFe = String(await idDoEnvelope(fe));
    expect((await relatorioDoFechamento(db, admin, { sessaoId })).numerosEscondidos).toBe(true);
    const linha = async (quem: Ator) =>
      (await consultarAuditoria(db, quem, { acao: "caixa.conferir", de: desde.toISOString(), limite: 200 })).find(
        (l) => l.alvoTipo === "caixa_envelope" && l.resultado === "permitido" && l.alvoId === idFe,
      );
    for (const quem of [admin, gerente]) expect((await linha(quem))!.detalhes).toMatchObject({ contadoCentavos: null, diferencaCentavos: null, oculto: expect.any(String) });
    expect((await linha(socioGerente))!.detalhes).toMatchObject({ contadoCentavos: 5000, diferencaCentavos: 0 });
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(s1), encontrado: true, contado: { "2000": 1 } });
    expect((await linha(gerente))!.detalhes).toMatchObject({ contadoCentavos: expect.any(Number) });
  });

  it("MÉDIO (sonda B): Autorizações não mostram a sangria já recontada enquanto o caixa está cego", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "sangria", valorCentavos: 3737 }, chave: ch() });
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: true });
    const s1 = env();
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 3737, motivo: "Cofre", envelope: s1, autorizacao: { autorizacaoId: p.id }, chave: ch() });
    await fecharCaixa(db, ator, { contado: emCedulas(6263), deixado: { "1000": 1 }, envelope: env(), chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(s1), encontrado: true, contado: emCedulas(3737) });
    expect((await relatorioDoFechamento(db, admin, { sessaoId })).movimentos.map((m) => m.valorCentavos)).toEqual([null]);
    expect((await listarAutorizacoes(db, admin)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria", valorEscondido: true });
    expect((await listarAutorizacoes(db, dono)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria de R$ 37,37" });
  });

  it("MÉDIO: suprimento e estorno em dinheiro escondidos em Autorizações, no alerta e na auditoria do pedido, como a sangria", async () => {
    const desde = new Date(Date.now() - 1000);
    const { ator, sessaoId } = await caixaAberto();
    const pg = await receberPagamento(db, ator, { pedidoId: await pedidoEnviado(1234), forma: "dinheiro", valorCentavos: 1234, recebidoCentavos: 1234, chave: ch() });
    const ps = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 4321 }, chave: ch() });
    const pe = await pedirAutorizacao(db, ator, { contexto: { operacao: "estorno", pagamentoId: pg.pagamentos[0]!.id }, chave: ch() });
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.autorizacao' AND dados->>'pedidoId' IN (${String(ps.id)}, ${String(pe.id)})`.execute(db)).rows;
    expect(alertas).toHaveLength(2);
    for (const a of alertas) expect(a.texto).not.toMatch(/R\$/);
    for (const quem of [admin, gerente2]) {
      const l = await listarAutorizacoes(db, quem);
      expect(l.find((y) => y.id === ps.id), "suprimento").toMatchObject({ resumo: "Suprimento", valorEscondido: true });
      expect(l.find((y) => y.id === pe.id), "estorno").toMatchObject({ resumo: "Estorno em dinheiro", valorEscondido: true });
    }
    expect((await listarAutorizacoes(db, socioGerente)).find((y) => y.id === ps.id)?.resumo).toBe("Suprimento de R$ 43,21");
    // O supervisor aprova (vê o valor); a resposta e o pedido na auditoria saem sem o valor para quem reconta.
    await responderAutorizacao(db, supervisor, { id: ps.id, aprovado: true });
    await responderAutorizacao(db, supervisor, { id: pe.id, aprovado: true });
    await lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 4321, motivo: "Troco", autorizacao: { autorizacaoId: ps.id }, chave: ch() });
    await estornarPagamento(db, ator, { pagamentoId: pg.pagamentos[0]!.id, motivo: "Errado", autorizacao: { autorizacaoId: pe.id } });
    for (const quem of [admin, gerente2]) {
      const linhas = [
        ...(await consultarAuditoria(db, quem, { acao: "caixa.operar", de: desde.toISOString(), limite: 200 })),
        ...(await consultarAuditoria(db, quem, { acao: "caixa.autorizar", de: desde.toISOString(), limite: 200 })),
        ...(await consultarAuditoria(db, quem, { acao: "pagamento.marcar_pago", de: desde.toISOString(), limite: 200 })),
      ];
      expect(vazou("auditoria", linhas.map((l) => l.detalhes), [4321, 1234], ["R$ 43,21", "R$ 12,34"])).toEqual([]);
    }
    // Fechado e recontado: aparece.
    await fecharCaixa(db, ator, { contado: emCedulas(14321), deixado: {}, envelope: env(), chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: (await listarEnvelopes(db, gerente2)).find((e) => e.sessaoId === sessaoId)!.id, encontrado: true, contado: emCedulas(14321) });
    expect((await listarAutorizacoes(db, admin)).find((y) => y.id === ps.id)?.resumo).toBe("Suprimento de R$ 43,21");
  });

  it("BAIXO (sonda C): sócio em outra loja e gerente nesta: na auditoria desta loja ele não vê o valor", async () => {
    const desde = new Date(Date.now() - 1000);
    const login = `cega.g3.${sufixo}`;
    await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente três ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    const gerente3 = await atorDoCargo(db, "gerente", login);
    const { ator } = await caixaAberto();
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 4444, motivo: "Cofre", envelope: env(), autorizacao: sup, chave: ch() });
    const emp = (await sql<{ e: number }>`SELECT empresa_id AS e FROM unidade WHERE id = ${gerente3.unidadeId}`.execute(db)).rows[0]!.e;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${emp}, ${"Outra " + sufixo}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${gerente3.usuarioId}, 'dono', ${outra})`.execute(db);
    const l = (await consultarAuditoria(db, gerente3, { acao: "caixa.operar", de: desde.toISOString(), limite: 200 })).find((x) => x.alvoTipo === "caixa_movimento");
    expect(l!.detalhes).toMatchObject({ valorCentavos: null });
  });

  it("BAIXO: o supervisor que chama 'Ver o valor' direto fica também na auditoria", async () => {
    const { ator: caixa } = await caixaAberto();
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos: 1357 }, chave: ch() });
    await verValorDaAutorizacao(db, supervisor, { id: p.id });
    const r = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.autorizar' AND usuario_id = ${supervisor.usuarioId}
      AND alvo_tipo = 'caixa_autorizacao' AND alvo_id = ${String(p.id)} AND detalhes->>'operacao' = 'ver_valor'`.execute(db)).rows[0]!.n;
    expect(r).toBe("1");
  });

  it("BAIXO: caixa cego só pelo anterior do terminal: 'Recontar o envelope antes' e não confere (código e banco)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    await abrir(um, terminalId, { "5000": 2 });
    const envAnterior = env();
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envAnterior, chave: ch() });
    // O seguinte abre com o troco (50) e fecha com falta (sem envelope): só o anterior tem envelope no cofre.
    const x = await abrir(dois, terminalId, { "5000": 1 });
    await fecharCaixa(db, dois, { contado: { "2000": 1 }, deixado: { "2000": 1 }, chave: ch() });
    const r = await relatorioDoFechamento(db, gerente2, { sessaoId: x });
    expect(r).toMatchObject({ situacao: "esperando_recontagem", podeConferir: false, numerosEscondidos: true, conferencia: null });
    expect((await listarFechamentos(db, gerente2, { situacao: "para_conferir" })).find((f) => f.sessaoId === x)?.situacao).toBe("esperando_recontagem");
    expect((await erroDe(conferir(db, gerente2, { sessaoId: x, justificativa: "Às cegas" }))).message).toMatch(/Reconte antes/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${x}, false, 'Às cegas', ${gerente2.usuarioId})`.execute(db)).rejects.toThrow(/Reconte antes/);
    // Recontado o envelope do anterior, o seguinte aparece e pode ser conferido (o alerta da falta sai agora).
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envAnterior), encontrado: true, contado: { "5000": 1 } });
    expect(await relatorioDoFechamento(db, gerente2, { sessaoId: x })).toMatchObject({ situacao: "para_conferir", podeConferir: true, diferencaCentavos: -3000 });
    // Os sócios receberam na hora do fechamento (H12); a gerência e o administrador, agora.
    expect((await sql<{ para_cargos: string[] }>`SELECT para_cargos FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(x)} ORDER BY id`.execute(db)).rows).toEqual([
      { para_cargos: ["gerente_geral", "dono"] },
      { para_cargos: ["gerente", "administrador"] },
    ]);
  });

  it("caixa com diferença e o seguinte do terminal com envelope no cofre: o gerente não confere até a recontagem do seguinte; o sócio confere já (H12)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // P: abre com 100, conta 50 e deixa 50 (sem envelope): falta de 50, espera o gerente.
    const p = await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
    // X abre com o troco de P e fecha mandando tudo ao cofre: o envelope de X espera.
    await abrir(dois, terminalId, { "5000": 1 });
    const envX = env();
    await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: {}, envelope: envX, chave: ch() });
    expect(await relatorioDoFechamento(db, gerente2, { sessaoId: p })).toMatchObject({ situacao: "esperando_recontagem", motivoDaEspera: "seguinte", numerosEscondidos: true, podeConferir: false, deixadoCentavos: null });
    expect((await erroDe(conferir(db, gerente2, { sessaoId: p, justificativa: "Às cegas" }))).message).toMatch(/caixa seguinte/);
    // O sócio vê os números e, como só o seguinte segura, confere já (H12). O gerente não vê a conferência até o seguinte
    // deixar de estar cego, e o lançamento no financeiro espera.
    expect(await relatorioDoFechamento(db, socioGerente, { sessaoId: p })).toMatchObject({ podeConferir: true, diferencaCentavos: -5000, numerosEscondidos: false });
    expect((await conferir(db, socioGerente, { sessaoId: p, justificativa: "Conferido pelo sócio" })).situacao).toBe("conferido_pelo_gerente");
    // Na central de alertas, o alerta da diferença (que foi para todos, P não estava cego ao fechar) continua aberto para o
    // gerente até o seguinte deixar de estar cego; para o sócio, resolvido.
    const cartao = async (quem: Ator) => (await centralDeAlertas(db, quem, {})).cartoes.find((c) => c.ids.includes(alertaDeP));
    const alertaDeP = (await sql<{ id: string }>`SELECT id::text AS id FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows[0]!.id;
    expect((await cartao(gerente2))?.estado).toBe("aberto");
    expect((await cartao(socioGerente))?.estado).toBe("resolvido");
    const eventos = async () => (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(p)}`.execute(db)).rows.length;
    expect(await eventos()).toBe(0);
    expect(await relatorioDoFechamento(db, gerente2, { sessaoId: p })).toMatchObject({ situacao: "esperando_recontagem", conferencia: null, podeConferir: false });
    expect((await erroDe(conferir(db, gerente2, { sessaoId: p, justificativa: "Às cegas" }))).message).toMatch(/caixa seguinte/);
    await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(envX), encontrado: true, contado: { "5000": 1 } });
    expect(await eventos()).toBe(1);
    expect((await cartao(gerente2))?.estado).toBe("resolvido");
    expect(await relatorioDoFechamento(db, gerente2, { sessaoId: p })).toMatchObject({
      situacao: "conferido_pelo_gerente",
      conferencia: { justificativa: "Conferido pelo sócio" },
      podeConferir: false,
      diferencaCentavos: -5000,
    });
    // P fechou antes de X abrir (sem envelope, nada cego): o alerta foi para todos na hora, uma vez só.
    expect((await sql<{ para_cargos: string[] }>`SELECT para_cargos FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows).toEqual([
      { para_cargos: ["gerente_geral", "gerente", "dono", "administrador"] },
    ]);
  });

  it("BAIXO: resumo do dia com um caixa aberto há mais de um dia esconde também o dia do meio", async () => {
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${"Loja resumo " + sufixo} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const cx = await novoCaixa();
    const t = (await sql<{ id: number }>`INSERT INTO caixa_terminal (unidade_id, nome) VALUES (${u}, ${"T resumo " + sufixo}) RETURNING id`.execute(db)).rows[0]!.id;
    const s = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${u}, ${t}, ${cx.usuarioId}, clock_timestamp() - interval '2 days', 0, '{}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO caixa_envelope (unidade_id, numero, sessao_id, origem, valor_centavos, por) VALUES (${u}, ${env()}, ${s}, 'fechamento', 1000, ${cx.usuarioId})`.execute(db);
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      VALUES (${s}, 1000, '{"1000": 1}', 0, '{}', ${ch()}, ${cx.usuarioId})`.execute(db);
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${s}`.execute(db);
    const ontem = (await sql<{ d: string }>`SELECT to_char(((clock_timestamp() AT TIME ZONE 'America/Sao_Paulo') - interval '1 day')::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect((await montarResumoDoDia(db, u, ontem, { esconder: true })).recebidoCentavos).toBeNull();
    expect((await montarResumoDoDia(db, u, ontem)).recebidoCentavos).toBe(0);
  });
});

describe("rodada 3 da revisão do PR 352: caixa aberto é cego para quem não é sócio", () => {
  let g3: Ator | null = null;
  const gerente3 = () => g3!;
  beforeAll(async () => {
    const login = `cega.r3.${sufixo}`;
    await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente R3 ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    g3 = await atorDoCargo(db, "gerente", login);
  });
  async function terminalComDois() {
    const [um, dois] = [await novoCaixa(), await novoCaixa()];
    const terminalId = (await criarTerminal(db, admin, { nome: `Cega R3 ${sufixo} ${++n}` })).id;
    return { um, dois, terminalId };
  }
  const dinheiroDoResumo = (r: { recebido: { forma: string; centavos: number | null }[] }) => r.recebido.find((x) => x.forma === "dinheiro")?.centavos;

  it("ALTO (sonda F): o resumo do dia não mostra o dinheiro de um caixa aberto sem envelope; Hoje também não; o sócio vê", async () => {
    // Numa loja só deste teste (rodada 4, item 4): na loja de sempre, os caixas cegos dos outros testes do mesmo dia já
    // escondiam o resumo, e a regra "caixa aberto é cego" quebrada passava na suíte inteira.
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${"Loja sonda F " + sufixo} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await turnosDoDiaTodo(db, u);
    // A loja nova nasce com a semana padrão (último pedido às 23h): sempre aberta, como as outras do teste (senão, depois das
    // 23h, o pedido do teste é recusado por estar fora do horário de venda).
    await abrirSempre(db);
    const naLoja = async (cargo: "caixa" | "gerente" | "gerente_geral", apelido: string) => {
      const login = `cega.f.${apelido}.${sufixo}`;
      // Cargo de sócio, só o sócio investidor dá (PR 357, decisão 0011).
      const quemDa = cargo === "gerente_geral" ? dono : admin;
      await criarUsuario(db, { ...quemDa, unidadeId: u }, { cpf: cpfFicticio(), nome: `Sonda F ${apelido} ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId: u });
      const a = await atorDoCargo(db, cargo, login);
      expect(a.unidadeId).toBe(u);
      return a;
    };
    const [cx, gerenteF, socioF] = [await naLoja("caixa", "cx"), await naLoja("gerente", "ger"), await naLoja("gerente_geral", "socio")];
    const adminF = { ...admin, unidadeId: u };
    const terminalId = (await criarTerminal(db, adminF, { nome: `Sonda F ${sufixo}` })).id;
    const catF = (await salvarCategoria(db, gerenteF, { nome: `Sonda F ${sufixo}` })).id;
    const tipoF = (await salvarTipoDeProducao(db, gerenteF, { nome: `Chapa F ${sufixo}`, area: "cozinha" })).id;
    const pedidoF = async (preco: number) => {
      const pedidoId = (await abrirPedido(db, gerenteF, { tipo: "balcao" })).pedidoId;
      const pr = await salvarProduto(db, gerenteF, { nome: `Prod F ${sufixo} ${++n}`, categoriaId: catF, precoCentavos: preco, tipoProducaoId: tipoF, tempoPreparoMin: 5 });
      const r = await lancarItem(db, gerenteF, { pedidoId, produtoId: pr.id, quantidade: 1 });
      await enviarRodada(db, gerenteF, { pedidoId, rodadaId: r.rodadaId });
      return pedidoId;
    };
    await abrir(cx, terminalId, { "5000": 2 });
    // O único caixa da loja: aberto, sem envelope nenhum.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_sessao WHERE unidade_id = ${u}`.execute(db)).rows[0]!.n).toBe(1);
    await receberPagamento(db, cx, { pedidoId: await pedidoF(4321), forma: "dinheiro", valorCentavos: 4321, recebidoCentavos: 4321, chave: ch() });
    await receberPagamento(db, cx, { pedidoId: await pedidoF(1500), forma: "pix", valorCentavos: 1500, chave: ch() });
    for (const quem of [gerenteF, adminF]) {
      const r = await resumoDoDia(db, quem, {});
      expect(r).toMatchObject({ recebidoCentavos: null, estornadoCentavos: null, diferencaCentavos: null });
      expect(dinheiroDoResumo(r)).toBeNull();
      expect(r.recebido.find((x) => x.forma === "pix")?.centavos).toBe(1500);
    }
    expect(vazou("hoje", await painelDeHoje(db, gerenteF, {}), [4321], ["R$ 43,21"])).toEqual([]);
    expect(dinheiroDoResumo(await resumoDoDia(db, socioF, {}))).toBe(4321);
    // Fecha (100 + 43,21, deixa 100: envelope de 43,21): continua escondido para o gerente até a recontagem.
    const fe = env();
    const { sessaoId } = await fecharCaixa(db, cx, { contado: { ...emCedulas(4321), "5000": 2 }, deixado: { "5000": 2 }, envelope: fe, chave: ch() });
    expect(dinheiroDoResumo(await resumoDoDia(db, gerenteF, {}))).toBeNull();
    // Recontado o envelope, o resumo mostra tudo também ao gerente (nada mais cego na loja).
    await recontarEnvelopesDoCaixa(db, gerenteF, sessaoId);
    expect(dinheiroDoResumo(await resumoDoDia(db, gerenteF, {}))).toBe(4321);
  });

  it("ALTO (sonda G): com o caixa seguinte do terminal aberto, o troco do anterior não aparece; fechado o seguinte sem envelope, aparece", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const nn = await abrir(um, terminalId, { "5000": 2 });
    const envN = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envN, chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envN), encontrado: true, contado: emCedulas(7000) });
    expect((await relatorioDoFechamento(db, gerente3(), { sessaoId: nn })).deixadoCentavos).toBe(3000);
    await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
    const r = await relatorioDoFechamento(db, gerente3(), { sessaoId: nn });
    expect(r).toMatchObject({ numerosEscondidos: true, motivoDaEspera: "seguinte_aberto", deixadoCentavos: null, situacao: "conferido" });
    expect((await relatorioDoFechamento(db, dono, { sessaoId: nn })).deixadoCentavos).toBe(3000);
    await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, chave: ch() });
    expect((await relatorioDoFechamento(db, gerente3(), { sessaoId: nn })).deixadoCentavos).toBe(3000);
  });

  it("BAIXO: a conferência automática espera o seguinte do terminal: sai quando ele fecha sem envelope, ou na recontagem do envelope dele", async () => {
    const conferencias = async (id: number) => (await sql`SELECT 1 FROM caixa_conferencia WHERE sessao_id = ${id}`.execute(db)).rows.length;
    // 1. P fecha certo com envelope; X abre antes da recontagem; recontado o de P, P ainda espera (X aberto); X fecha sem envelope: P confere.
    {
      const { um, dois, terminalId } = await terminalComDois();
      const p = await abrir(um, terminalId, { "5000": 2 });
      const envP = env();
      await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envP, chave: ch() });
      await abrir(dois, terminalId, { "5000": 1 });
      await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
      expect(await conferencias(p)).toBe(0);
      expect((await relatorioDoFechamento(db, gerente2, { sessaoId: p })).motivoDaEspera).toBe("seguinte_aberto");
      await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
      expect(await conferencias(p)).toBe(1);
    }
    // 2. Igual, mas X fecha com envelope: P confere na recontagem do envelope de X (e X também).
    {
      const { um, dois, terminalId } = await terminalComDois();
      const p = await abrir(um, terminalId, { "5000": 2 });
      const envP = env();
      await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envP, chave: ch() });
      const x = await abrir(dois, terminalId, { "5000": 1 });
      const envX = env();
      await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: {}, envelope: envX, chave: ch() });
      await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
      expect([await conferencias(p), await conferencias(x)]).toEqual([0, 0]);
      await recontarEnvelope(db, admin, { envelopeId: await idDoEnvelope(envX), encontrado: true, contado: { "5000": 1 } });
      expect([await conferencias(p), await conferencias(x)]).toEqual([1, 1]);
    }
  });

  it("BAIXO: o alerta de estorno rápido em dinheiro: com o valor para os sócios, sem o valor para gerência e administrador", async () => {
    const { ator } = await caixaAberto();
    const pg = await receberPagamento(db, ator, { pedidoId: await pedidoEnviado(2468), forma: "dinheiro", valorCentavos: 2468, recebidoCentavos: 2468, chave: ch() });
    const pagamentoId = pg.pagamentos[0]!.id;
    await estornarPagamento(db, ator, { pagamentoId, motivo: "Errado", autorizacao: sup });
    const alertas = (
      await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.estorno_rapido' AND dados->>'pagamentoId' = ${String(pagamentoId)} ORDER BY id`.execute(db)
    ).rows;
    expect(alertas).toEqual([
      { para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/R\$ 24,68/) },
      { para_cargos: ["gerente", "administrador"], texto: expect.not.stringMatching(/R\$/) },
    ]);
  });

  it("corrida: o último envelope do anterior e o último do seguinte recontados ao mesmo tempo dão a conferência dos dois", async () => {
    const db2 = bancoDeTeste();
    const trava = bancoDeTeste();
    try {
      for (let i = 0; i < 3; i++) {
        const { um, dois, terminalId } = await terminalComDois();
        const p = await abrir(um, terminalId, { "5000": 2 });
        const envP = env();
        await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envP, chave: ch() });
        const x = await abrir(dois, terminalId, { "5000": 1 });
        const envX = env();
        await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: {}, envelope: envX, chave: ch() });
        const [a, b] = [await idDoEnvelope(envP), await idDoEnvelope(envX)];
        // Só neste teste: cada recontagem espera 300 ms depois de gravar, e uma terceira conexão faz as duas saírem juntas.
        await sql`CREATE OR REPLACE FUNCTION teste_corrida_espera() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN IF NEW.envelope_id IN (${sql.lit(a)}, ${sql.lit(b)}) THEN PERFORM pg_sleep(0.3); END IF; RETURN NEW; END $f$`.execute(db);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
        await sql`CREATE TRIGGER teste_corrida_espera AFTER INSERT ON caixa_envelope_recontagem FOR EACH ROW EXECUTE FUNCTION teste_corrida_espera()`.execute(db);
        let corrida: Promise<unknown> = Promise.resolve();
        await trava.transaction().execute(async (t) => {
          await sql`SELECT 1 FROM caixa_envelope WHERE id IN (${a}, ${b}) FOR UPDATE`.execute(t);
          corrida = Promise.all([
            recontarEnvelope(db, gerente2, { envelopeId: a, encontrado: true, contado: { "5000": 1 } }),
            recontarEnvelope(db2, admin, { envelopeId: b, encontrado: true, contado: { "5000": 1 } }),
          ]);
          await new Promise((ok) => setTimeout(ok, 300));
        });
        await corrida;
        const conferencias = (await sql<{ sessao_id: number }>`SELECT sessao_id FROM caixa_conferencia WHERE sessao_id IN (${p}, ${x}) ORDER BY sessao_id`.execute(db)).rows.map((r) => r.sessao_id);
        expect(conferencias, `rodada ${i}`).toEqual([p, x]);
      }
    } finally {
      await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
      await sql`DROP FUNCTION IF EXISTS teste_corrida_espera()`.execute(db);
      await db2.destroy();
      await trava.destroy();
    }
  });

  it("Autorizações: a sangria de um caixa com os próprios envelopes recontados continua escondida enquanto o anterior do terminal espera", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: env(), chave: ch() });
    await abrir(dois, terminalId, { "5000": 1 });
    const p = await pedirAutorizacao(db, dois, { contexto: { operacao: "sangria", valorCentavos: 1919 }, chave: ch() });
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: true });
    const s1 = env();
    await lancarMovimentoDoCaixa(db, dois, { tipo: "sangria", valorCentavos: 1919, motivo: "Cofre", envelope: s1, autorizacao: { autorizacaoId: p.id }, chave: ch() });
    await fecharCaixa(db, dois, { contado: emCedulas(3081), deixado: emCedulas(3081), chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(s1), encontrado: true, contado: emCedulas(1919) });
    expect((await listarAutorizacoes(db, admin)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria", valorEscondido: true });
  });
});

describe("rodada 4 da revisão do PR 352 (H12, cadeia do terminal, ordem das travas)", () => {
  let g4: Ator | null = null;
  const gerente4 = () => g4!;
  beforeAll(async () => {
    const login = `cega.r4.${sufixo}`;
    await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente R4 ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    g4 = await atorDoCargo(db, "gerente", login);
  });
  async function terminalComDois() {
    const [um, dois] = [await novoCaixa(), await novoCaixa()];
    const terminalId = (await criarTerminal(db, admin, { nome: `Cega R4 ${sufixo} ${++n}` })).id;
    return { um, dois, terminalId };
  }
  const alertasDaDiferenca = async (sessaoId: number) =>
    (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(sessaoId)} ORDER BY id`.execute(db)).rows;
  const eventosDe = async (sessaoId: number) =>
    (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows.length;
  const conferenciasDe = async (sessaoId: number) => (await sql<{ automatica: boolean }>`SELECT automatica FROM caixa_conferencia WHERE sessao_id = ${sessaoId}`.execute(db)).rows;
  const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  it("quem vê tudo: a lista do aplicativo (CARGOS_QUE_VEEM_TUDO) e a do banco (caixa_ve_tudo) são a mesma", async () => {
    const cargos = (await sql<{ codigo: string }>`SELECT codigo FROM perfil ORDER BY codigo`.execute(db)).rows.map((x) => x.codigo);
    expect(cargos.length).toBeGreaterThan(5);
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${"Loja ve tudo " + sufixo} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    for (const cargo of cargos) {
      const id = (
        await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, codigo_hash) VALUES (${`Ve tudo ${cargo} ${sufixo}`}, ${`ve.${cargo}.${sufixo}`}, 'x', 'x') RETURNING id`.execute(db)
      ).rows[0]!.id;
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${id}, ${cargo}, ${u})`.execute(db);
      const noBanco = (await sql<{ v: boolean }>`SELECT caixa_ve_tudo(${id}, ${u}) AS v`.execute(db)).rows[0]!.v;
      expect(noBanco, cargo).toBe((CARGOS_QUE_VEEM_TUDO as readonly string[]).includes(cargo));
      // Em outra loja, não.
      expect((await sql<{ v: boolean }>`SELECT caixa_ve_tudo(${id}, ${gerente.unidadeId}) AS v`.execute(db)).rows[0]!.v, cargo).toBe(false);
    }
  });

  it("sonda AL (H12): P fecha com falta de R$ 50,00, X abre, alguém reconta: os sócios têm o alerta na hora e conferem já; a gerência e o financeiro só veem depois do seguinte", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // P: abre com 100, conta 50 e manda tudo ao cofre: falta de 50, envelope de 50.
    const p = await abrir(um, terminalId, { "5000": 2 });
    const envP = env();
    await fecharCaixa(db, um, { contado: { "5000": 1 }, deixado: {}, envelope: envP, chave: ch() });
    // Na hora: só os sócios, com o valor.
    expect(await alertasDaDiferenca(p)).toEqual([{ para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 50,00.*depois da recontagem/) }]);
    const idDoAlerta = (await sql<{ id: string }>`SELECT id::text AS id FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows[0]!.id;
    expect((await caixaDeAvisos(db, gerente4())).some((a) => a.id === idDoAlerta)).toBe(false);
    expect((await caixaDeAvisos(db, admin)).some((a) => a.id === idDoAlerta)).toBe(false);
    expect((await caixaDeAvisos(db, socioGerente)).find((a) => a.id === idDoAlerta)?.texto).toMatch(/falta de R\$ 50,00/);
    // Com o envelope do próprio caixa no cofre, nem o sócio confere (código e banco).
    expect((await erroDe(conferir(db, socioGerente, { sessaoId: p, justificativa: "Antes" }))).message).toMatch(/Reconte antes, no Cofre, os envelopes deste caixa/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${p}, false, 'Antes', ${socioGerente.usuarioId})`.execute(db)).rejects.toThrow(/Reconte antes/);
    // X abre com o troco (nada) e alguém reconta o envelope de P: P continua cego pelo seguinte aberto.
    await abrir(dois, terminalId, {});
    await recontarEnvelope(db, gerente4(), { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
    expect(await alertasDaDiferenca(p)).toHaveLength(1);
    expect(await conferenciasDe(p)).toEqual([]);
    expect(await relatorioDoFechamento(db, gerente4(), { sessaoId: p })).toMatchObject({ motivoDaEspera: "seguinte_aberto", podeConferir: false, diferencaCentavos: null });
    // O gerente não confere (código e banco); o banco também recusa a conferência do sistema.
    expect((await erroDe(conferir(db, gerente4(), { sessaoId: p, justificativa: "Às cegas" }))).message).toMatch(/caixa seguinte/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${p}, false, 'Às cegas', ${gerente4().usuarioId})`.execute(db)).rejects.toThrow(/Reconte antes/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica) VALUES (${p}, true)`.execute(db)).rejects.toThrow();
    // O sócio confere já (código).
    expect(await relatorioDoFechamento(db, socioGerente, { sessaoId: p })).toMatchObject({ podeConferir: true, diferencaCentavos: -5000, motivoDaEspera: "seguinte_aberto" });
    const r = await conferir(db, socioGerente, { sessaoId: p, justificativa: "Falta de R$ 50,00: o operador repõe" });
    expect(r.situacao).toBe("conferido_pelo_gerente");
    // Toque duplo do sócio: o mesmo resultado.
    expect((await conferir(db, socioGerente, { sessaoId: p, justificativa: "Falta de R$ 50,00: o operador repõe" })).situacao).toBe("conferido_pelo_gerente");
    // Sem o evento do financeiro, e para quem não é sócio é como se não houvesse conferência.
    expect(await eventosDe(p)).toBe(0);
    for (const quem of [gerente4(), admin]) {
      expect(await relatorioDoFechamento(db, quem, { sessaoId: p })).toMatchObject({ situacao: "esperando_recontagem", conferencia: null, podeConferir: false });
      expect((await listarFechamentos(db, quem, { situacao: "para_conferir" })).find((f) => f.sessaoId === p)?.situacao).toBe("esperando_recontagem");
      expect((await erroDe(conferir(db, quem, { sessaoId: p, justificativa: "Às cegas" }))).message).toMatch(/caixa seguinte/);
      const aud = await consultarAuditoria(db, quem, { acao: "caixa.conferir", limite: 50 });
      const daConferencia = aud.find((l) => l.alvoTipo === "caixa_sessao" && l.alvoId === String(p) && l.resultado === "permitido");
      expect(daConferencia?.detalhes).toMatchObject({ justificativa: null, oculto: expect.any(String) });
    }
    // O resumo do dia conta este fechamento "para conferir" para quem não é sócio (um a mais do que para o sócio).
    expect((await resumoDoDia(db, gerente4(), {})).paraConferir).toBeGreaterThan((await resumoDoDia(db, socioGerente, {})).paraConferir);
    const fat = await faturamentoDoPeriodo(db, admin, { de: hoje(), ate: hoje() });
    expect(fat.esperando.find((x) => x.sessaoId === p)?.situacao).toBe("para_conferir");
    expect(await relatorioDoFechamento(db, dono, { sessaoId: p })).toMatchObject({ situacao: "conferido_pelo_gerente", conferencia: { justificativa: expect.stringMatching(/50,00/) } });
    // X fecha sem envelope: P deixa de estar cego; agora sai o evento (uma vez), e a gerência vê a conferência do sócio.
    await fecharCaixa(db, dois, { contado: {}, deixado: {}, chave: ch() });
    expect(await eventosDe(p)).toBe(1);
    expect(await relatorioDoFechamento(db, gerente4(), { sessaoId: p })).toMatchObject({ situacao: "conferido_pelo_gerente", diferencaCentavos: -5000, conferencia: { automatica: false } });
    await lancarFechamentosConferidos(db);
    expect((await sql`SELECT 1 FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(p)}`.execute(db)).rows).toHaveLength(1);
    // Já conferido: a gerência não recebe o alerta da diferença (o dos sócios foi o único).
    expect(await alertasDaDiferenca(p)).toHaveLength(1);
  });

  it("H12: sem conferência do sócio, o alerta à gerência sai quando o seguinte deixa de estar cego, sem repetir o dos sócios", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const p = await abrir(um, terminalId, { "5000": 2 });
    const envP = env();
    await fecharCaixa(db, um, { contado: { "5000": 1 }, deixado: {}, envelope: envP, chave: ch() });
    await abrir(dois, terminalId, {});
    await recontarEnvelope(db, gerente4(), { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
    expect(await alertasDaDiferenca(p)).toHaveLength(1);
    await fecharCaixa(db, dois, { contado: {}, deixado: {}, chave: ch() });
    expect(await alertasDaDiferenca(p)).toEqual([
      { para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 50,00/) },
      { para_cargos: ["gerente", "administrador"], texto: expect.stringMatching(/falta de R\$ 50,00/) },
    ]);
    expect(await eventosDe(p)).toBe(0);
    // Dentro da tolerância e cego ao fechar (envelope no cofre): nenhum alerta, nem aos sócios.
    const outro = await terminalComDois();
    const q = await abrir(outro.um, outro.terminalId, { "5000": 2 });
    await fecharCaixa(db, outro.um, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() });
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${q}) AS m`.execute(db)).rows[0]!.m).toBe("proprio");
    expect(await alertasDaDiferenca(q)).toEqual([]);
    await recontarEnvelopesDoCaixa(db, gerente2, q);
  });

  it("H12: fechamento esperando o caixa seguinte aberto há mais de 12 horas: aviso aos sócios, uma vez", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // P fechou há 14 h (sem envelope); X abriu há 13 h com o troco e continua aberto. Direto no banco (só no teste).
    const p = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${um.unidadeId}, ${terminalId}, ${um.usuarioId}, clock_timestamp() - interval '20 hours', 5000, '{"5000": 1}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por, em)
      VALUES (${p}, 5000, '{"5000": 1}', 5000, '{"5000": 1}', ${ch()}, ${um.usuarioId}, clock_timestamp() - interval '14 hours')`.execute(db);
    await sql`INSERT INTO caixa_apuracao (sessao_id, esperado_centavos, diferenca_centavos, tolerancia_centavos) VALUES (${p}, 5000, 0, 0)`.execute(db);
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() - interval '14 hours' WHERE id = ${p}`.execute(db);
    const x = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, anterior_centavos, checklist, chave)
        VALUES (${dois.unidadeId}, ${terminalId}, ${dois.usuarioId}, clock_timestamp() - interval '13 hours', 5000, '{"5000": 1}', 5000, '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${p}) AS m`.execute(db)).rows[0]!.m).toBe("seguinte_aberto");
    const avisos = async () =>
      (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.esperando_seguinte' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows;
    // Com erro ao avisar deste fechamento (um gatilho só do teste), a vigia segue, o erro sobe no fim e ele avisa na volta seguinte.
    await sql.raw(`CREATE FUNCTION teste_esperando_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.tipo = 'esperando_seguinte' AND NEW.chave = '${p}' THEN RAISE EXCEPTION 'erro do teste'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER teste_esperando_falha BEFORE INSERT ON caixa_vigia_alerta FOR EACH ROW EXECUTE FUNCTION teste_esperando_falha();`).execute(db);
    try {
      await expect(vigiarCaixa(db)).rejects.toThrow(`1 item com erro (os outros seguiram). O primeiro, fechamento ${p}: erro do teste`);
    } finally {
      await sql`DROP FUNCTION teste_esperando_falha CASCADE`.execute(db);
    }
    expect(await avisos()).toEqual([]);
    const r = await vigiarCaixa(db);
    expect(r.esperando).toBeGreaterThanOrEqual(1);
    expect(await avisos()).toEqual([{ para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/^Fechamento do caixa .* esperando o caixa seguinte fechar/) }]);
    await vigiarCaixa(db);
    expect(await avisos()).toHaveLength(1);
    // Chega aos sócios, não ao gerente.
    expect((await caixaDeAvisos(db, socioGerente)).some((a) => a.tipo === "caixa.esperando_seguinte" && a.texto.includes("esperando o caixa seguinte"))).toBe(true);
    expect((await caixaDeAvisos(db, gerente4())).some((a) => a.tipo === "caixa.esperando_seguinte")).toBe(false);
    // Fecha X (não fica aberto para os outros testes): P confere sozinho.
    await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
    expect(await conferenciasDe(p)).toEqual([{ automatica: true }]);
    expect(x).toBeGreaterThan(p);
  });

  it("H12: seguinte aberto há menos de 12 horas, ou fechamento já conferido: sem aviso", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const p = await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
    await abrir(dois, terminalId, { "5000": 2 });
    await vigiarCaixa(db);
    expect((await sql`SELECT 1 FROM aviso WHERE tipo = 'caixa.esperando_seguinte' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows).toHaveLength(0);
    await fecharCaixa(db, dois, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
  });

  it("cadeia (item 5): o troco de S passa pela passagem de caixa X até Y; Y fica cego pelo envelope de S, e quem contou Y não reconta S", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // S: abre com 100, conta 100, deixa 30: envelope de 70 no cofre.
    const s = await abrir(um, terminalId, { "5000": 2 });
    const envS = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envS, chave: ch() });
    // X: passagem de caixa, sem vendas (abre com 30, passa os 30 adiante, sem envelope).
    const x = await abrir(dois, terminalId, { "1000": 3 });
    await fecharCaixa(db, dois, { contado: { "1000": 3 }, deixado: { "1000": 3 }, passagem: true, chave: ch() });
    // Y abre com os 30 (o troco de S).
    const y = await abrir(um, terminalId, { "1000": 3 });
    for (const id of [x, y]) {
      const r = await relatorioDoFechamento(db, gerente4(), { sessaoId: id }).catch(() => null);
      if (r) expect(r, `caixa ${id}`).toMatchObject({ fundoCentavos: null, anteriorCentavos: null, numerosEscondidos: true });
    }
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${y}) AS m`.execute(db)).rows[0]!.m).toBe("aberto");
    // A contagem surpresa em Y mostra o esperado (os 30 de S): quem a fez não reconta o envelope de S (código e banco).
    const { inicioId } = await iniciarContagemSurpresa(db, gerente4(), { sessaoId: y });
    expect((await contagemSurpresa(db, gerente4(), { inicioId, contado: { "1000": 3 } })).esperadoCentavos).toBe(3000);
    expect((await erroDe(recontarEnvelope(db, gerente4(), { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) }))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await idDoEnvelope(envS)}, true, 7000, '{}', 0, ${gerente4().usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    // Y fecha sem envelope: fica cego pelo envelope de S, pela cadeia ("anterior"), e não confere.
    await fecharCaixa(db, um, { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch() });
    const ry = await relatorioDoFechamento(db, gerente4(), { sessaoId: y });
    expect(ry).toMatchObject({ motivoDaEspera: "anterior", numerosEscondidos: true, fundoCentavos: null, anteriorCentavos: null, situacao: "esperando_recontagem" });
    expect(await conferenciasDe(y)).toEqual([]);
    // Recontado o envelope de S (por quem não contou Y), Y aparece e confere sozinho, na mesma recontagem.
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) });
    expect(await relatorioDoFechamento(db, gerente4(), { sessaoId: y })).toMatchObject({ fundoCentavos: 3000, numerosEscondidos: false });
    expect(await conferenciasDe(y)).toEqual([{ automatica: true }]);
    expect(await conferenciasDe(s)).toEqual([{ automatica: true }]);
  });

  it("cadeia (item 5): com a passagem de caixa X no meio e Y aberto, o troco de S não aparece; Y fecha sem envelope e S confere", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // S: abre com 100, conta 100, deixa 30 (envelope de 70). X: passagem, sem vendas. Y abre com os 30.
    const s = await abrir(um, terminalId, { "5000": 2 });
    const envS = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envS, chave: ch() });
    const x = await abrir(dois, terminalId, { "1000": 3 });
    await fecharCaixa(db, dois, { contado: { "1000": 3 }, deixado: { "1000": 3 }, passagem: true, chave: ch() });
    await abrir(um, terminalId, { "1000": 3 });
    // Recontado o envelope de S, o troco dele (o fundo de Y, aberto) ainda não aparece: S cego pela cadeia; X também.
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) });
    expect(await relatorioDoFechamento(db, gerente4(), { sessaoId: s })).toMatchObject({ motivoDaEspera: "seguinte_aberto", deixadoCentavos: null, numerosEscondidos: true });
    expect((await relatorioDoFechamento(db, gerente4(), { sessaoId: x })).motivoDaEspera).toBe("seguinte_aberto");
    expect((await relatorioDoFechamento(db, dono, { sessaoId: s })).deixadoCentavos).toBe(3000);
    expect(await conferenciasDe(s)).toEqual([]);
    // Y fecha sem envelope: S e X deixam de estar cegos e conferem no mesmo fechamento.
    await fecharCaixa(db, um, { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch() });
    expect((await relatorioDoFechamento(db, gerente4(), { sessaoId: s })).deixadoCentavos).toBe(3000);
    expect(await conferenciasDe(s)).toEqual([{ automatica: true }]);
    expect(await conferenciasDe(x)).toEqual([{ automatica: true }]);
  });

  it("cadeia (item 5): a cadeia para no caixa que teve envelope (o seguinte do seguinte com vendas e envelope não segura o primeiro)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const s = await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: env(), chave: ch() });
    await recontarEnvelopesDoCaixa(db, gerente2, s);
    // X tem envelope (recontado): o fundo de Y vem do troco de X, não de S.
    const x = await abrir(dois, terminalId, { "5000": 1 });
    const envX = env();
    await fecharCaixa(db, dois, { contado: { "2000": 2, "1000": 1 }, deixado: { "2000": 1 }, envelope: envX, chave: ch() });
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envX), encontrado: true, contado: emCedulas(3000) });
    await abrir(um, terminalId, { "2000": 1 });
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${s}) AS m`.execute(db)).rows[0]!.m).toBeNull();
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${x}) AS m`.execute(db)).rows[0]!.m).toBe("seguinte_aberto");
    await fecharCaixa(db, um, { contado: { "2000": 1 }, deixado: { "2000": 1 }, chave: ch() });
  });

  it("corrida (item 3): o fechamento do caixa seguinte e a recontagem do envelope do anterior ao mesmo tempo terminam os dois, e o anterior confere uma vez", async () => {
    const db2 = bancoDeTeste();
    const trava = bancoDeTeste();
    // Quantas conexões deste banco esperam uma trava agora.
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(trava)).rows[0]!.n;
    const ate = async (cond: () => Promise<boolean>) => {
      for (let i = 0; i < 100 && !(await cond()); i++) await new Promise((ok) => setTimeout(ok, 20));
    };
    try {
      for (let i = 0; i < 4; i++) {
        const { um, dois, terminalId } = await terminalComDois();
        const p = await abrir(um, terminalId, { "5000": 2 });
        const envP = env();
        await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envP, chave: ch() });
        const x = await abrir(dois, terminalId, { "5000": 1 });
        const envelopeId = await idDoEnvelope(envP);
        // Atraso plantado: uma terceira conexão segura um dos dois caixas; o fechamento de X começa primeiro e fica
        // esperando; a recontagem do envelope de P vem depois e também espera. Soltando, os dois terminam.
        // - Rodadas pares, segura X: com a ordem trocada no FECHAMENTO (X antes de P), ele seguraria X e esperaria P, e a
        //   recontagem seguraria P e esperaria X.
        // - Rodadas ímpares, segura P: com a ordem trocada na RECONTAGEM (X antes de P), ela seguraria X e esperaria P, e o
        //   fechamento, com P, esperaria X.
        // Nos dois casos o banco derruba um deles ("deadlock detected").
        const segurado = i % 2 === 0 ? x : p;
        let juntos: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);
        await trava.transaction().execute(async (t) => {
          await sql`SELECT 1 FROM caixa_sessao WHERE id = ${segurado} FOR UPDATE`.execute(t);
          const antes = await esperando();
          const fechar = fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
          await ate(async () => (await esperando()) > antes);
          const recontar = recontarEnvelope(db2, gerente4(), { envelopeId, encontrado: true, contado: { "5000": 1 } });
          await ate(async () => (await esperando()) > antes + 1);
          juntos = Promise.allSettled([fechar, recontar]);
          await new Promise((ok) => setTimeout(ok, 100));
        });
        const resultado = await juntos;
        expect(resultado.map((r) => (r.status === "rejected" ? String((r as PromiseRejectedResult).reason) : "ok")), `rodada ${i}`).toEqual(["ok", "ok"]);
        expect(await conferenciasDe(p), `rodada ${i}`).toEqual([{ automatica: true }]);
        expect(await eventosDe(p), `rodada ${i}`).toBe(1);
        expect(await conferenciasDe(x), `rodada ${i}`).toEqual([{ automatica: true }]);
      }
    } finally {
      await db2.destroy();
      await trava.destroy();
    }
  });

  it("corrida: o fechamento do seguinte e a última recontagem do caixa de antes do anterior decidem o anterior uma vez (o fechamento trava o anterior)", async () => {
    const db2 = bancoDeTeste();
    const trava = bancoDeTeste();
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(trava)).rows[0]!.n;
    const ate = async (cond: () => Promise<boolean>) => {
      for (let k = 0; k < 100 && !(await cond()); k++) await new Promise((ok) => setTimeout(ok, 20));
    };
    try {
      for (let i = 0; i < 3; i++) {
        const { um, dois, terminalId } = await terminalComDois();
        // PP: envelope de 50 esperando. P: envelope de 30 já recontado (P cego só pelo anterior PP e pelo seguinte X).
        const pp = await abrir(um, terminalId, { "5000": 2 });
        const envPP = env();
        await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envPP, chave: ch() });
        const p = await abrir(dois, terminalId, { "5000": 1 });
        await fecharCaixa(db, dois, { contado: { "2000": 2, "1000": 1 }, deixado: { "2000": 1 }, envelope: env(), chave: ch() });
        await recontarEnvelopesDoCaixa(db, gerente2, p);
        const x = await abrir(um, terminalId, { "2000": 1 });
        expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${p}) AS m`.execute(db)).rows[0]!.m, `rodada ${i}`).toBe("anterior");
        const [a] = [await idDoEnvelope(envPP)];
        // Só neste teste: a recontagem do envelope de PP e o fechamento de X esperam 300 ms logo depois de gravar (antes de
        // decidir a conferência de P). Sem a trava de P no fechamento, cada um veria o outro ainda sem gravar (P ainda cego)
        // e ninguém conferiria P.
        await sql`CREATE OR REPLACE FUNCTION teste_corrida_espera() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN
            IF TG_TABLE_NAME = 'caixa_envelope_recontagem' THEN
              IF NEW.envelope_id = ${sql.lit(a)} THEN PERFORM pg_sleep(0.3); END IF;
            ELSIF NEW.sessao_id = ${sql.lit(x)} THEN PERFORM pg_sleep(0.3);
            END IF;
            RETURN NEW;
          END $f$`.execute(db);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_fechamento`.execute(db);
        await sql`CREATE TRIGGER teste_corrida_espera AFTER INSERT ON caixa_envelope_recontagem FOR EACH ROW EXECUTE FUNCTION teste_corrida_espera()`.execute(db);
        await sql`CREATE TRIGGER teste_corrida_espera AFTER INSERT ON caixa_fechamento FOR EACH ROW EXECUTE FUNCTION teste_corrida_espera()`.execute(db);
        // Uma terceira conexão segura o envelope de PP e o caixa X: as duas saem juntas quando ela solta.
        let juntos: Promise<unknown> = Promise.resolve();
        await trava.transaction().execute(async (t) => {
          await sql`SELECT 1 FROM caixa_envelope WHERE id = ${a} FOR UPDATE`.execute(t);
          await sql`SELECT 1 FROM caixa_sessao WHERE id = ${x} FOR UPDATE`.execute(t);
          const antes = await esperando();
          juntos = Promise.all([
            recontarEnvelope(db2, gerente4(), { envelopeId: a, encontrado: true, contado: { "5000": 1 } }),
            fecharCaixa(db, um, { contado: { "2000": 1 }, deixado: { "2000": 1 }, chave: ch() }),
          ]);
          await ate(async () => (await esperando()) >= antes + 2);
        });
        await juntos;
        expect(await conferenciasDe(p), `rodada ${i}`).toEqual([{ automatica: true }]);
        expect(await eventosDe(p), `rodada ${i}`).toBe(1);
        expect(await conferenciasDe(pp), `rodada ${i}`).toEqual([{ automatica: true }]);
        expect(await conferenciasDe(x), `rodada ${i}`).toEqual([{ automatica: true }]);
      }
    } finally {
      await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_envelope_recontagem`.execute(db);
      await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_fechamento`.execute(db);
      await sql`DROP FUNCTION IF EXISTS teste_corrida_espera()`.execute(db);
      await db2.destroy();
      await trava.destroy();
    }
  });
});

describe("rodada 5 da revisão do PR 352 (a cadeia, Resumo de dias passados, corrida do sócio, avisos)", () => {
  let g5: Ator | null = null;
  const gerente5 = () => g5!;
  beforeAll(async () => {
    const login = `cega.r5.${sufixo}`;
    await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente R5 ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    g5 = await atorDoCargo(db, "gerente", login);
  });
  async function terminalComDois() {
    const [um, dois] = [await novoCaixa(), await novoCaixa()];
    const terminalId = (await criarTerminal(db, admin, { nome: `Cega R5 ${sufixo} ${++n}` })).id;
    return { um, dois, terminalId };
  }
  const motivo = async (id: number) => (await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${id}) AS m`.execute(db)).rows[0]!.m;
  const frente = async (id: number) => (await sql<{ id: number }>`SELECT id FROM caixa_cadeia_frente(${id}) AS id`.execute(db)).rows.map((x) => x.id);
  const atras = async (id: number) => (await sql<{ id: number }>`SELECT id FROM caixa_cadeia_atras(${id}) AS id`.execute(db)).rows.map((x) => x.id);
  const esperamAtras = async (id: number) => (await sql<{ id: number }>`SELECT id FROM caixa_esperam_atras(${id}) AS id`.execute(db)).rows.map((x) => x.id);
  const conferenciasDe = async (id: number) => (await sql<{ automatica: boolean }>`SELECT automatica FROM caixa_conferencia WHERE sessao_id = ${id}`.execute(db)).rows;
  const eventosDe = async (id: number) =>
    (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(id)}`.execute(db)).rows.length;
  const alertasDaDiferenca = async (id: number) =>
    (await sql<{ para_cargos: string[] }>`SELECT para_cargos FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(id)} ORDER BY id`.execute(db)).rows.map((x) => x.para_cargos);
  const fecharSemEnvelope = (ator: Ator, cedulas: Record<string, number>) => fecharCaixa(db, ator, { contado: cedulas, deixado: cedulas, chave: ch() });

  it("cadeia: num terminal sem envelope, o caixa aberto deixa cego só ele e o anterior imediato (o conferido à vista de todos para a cadeia nos dois sentidos; H13)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const p1 = await abrir(um, terminalId, { "5000": 2 });
    await fecharSemEnvelope(um, { "5000": 2 });
    const p2 = await abrir(dois, terminalId, { "5000": 2 });
    await fecharSemEnvelope(dois, { "5000": 2 });
    expect([await conferenciasDe(p1), await conferenciasDe(p2)]).toEqual([[{ automatica: true }], [{ automatica: true }]]);
    expect([await eventosDe(p1), await eventosDe(p2)]).toEqual([1, 1]);
    const q = await abrir(um, terminalId, { "5000": 2 });
    // O troco de P2 é o fundo de Q (aberto): P2 fica cego. Para frente, a cadeia de P1 para em P2, conferido à vista de
    // todos (o troco de P1 já apareceu): P1 continua à vista (H13, 19/12/2026, a regra da rodada 5).
    expect([await motivo(p1), await motivo(p2), await motivo(q)]).toEqual([null, "seguinte_aberto", "aberto"]);
    expect(await frente(p1)).toEqual([p2]);
    expect(await frente(p2)).toEqual([q]);
    // Para trás, a cadeia de Q para no conferido à vista de todos (P2): nada esperava atrás dele.
    expect(await atras(q)).toEqual([p2]);
    // A conta ao contrário (as travas do fechamento de Q) também para em P2: só P2 tem Q na cadeia para frente.
    expect(await esperamAtras(q)).toEqual([p2]);
    expect((await relatorioDoFechamento(db, gerente5(), { sessaoId: p1 })).deixadoCentavos).toBe(10000);
    expect((await relatorioDoFechamento(db, gerente5(), { sessaoId: p2 })).deixadoCentavos).toBeNull();
    expect((await relatorioDoFechamento(db, dono, { sessaoId: p2 })).deixadoCentavos).toBe(10000);
    await fecharSemEnvelope(um, { "5000": 2 });
    expect([await motivo(p1), await motivo(p2), await motivo(q)]).toEqual([null, null, null]);
    expect((await relatorioDoFechamento(db, gerente5(), { sessaoId: p2 })).deixadoCentavos).toBe(10000);
  });

  it("cadeia: nos dois sentidos, o caixa sem conferência (ou com a conferência guardada do sócio) continua e o conferido à vista de todos para", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const s = await abrir(um, terminalId, { "5000": 2 });
    await fecharSemEnvelope(um, { "5000": 2 });
    // X: sem envelope, com falta de 50 (acima da tolerância): fica sem conferência.
    const x = await abrir(dois, terminalId, { "5000": 2 });
    await fecharSemEnvelope(dois, { "5000": 1 });
    expect(await conferenciasDe(x)).toEqual([]);
    const y = await abrir(um, terminalId, { "5000": 1 });
    expect(await frente(s)).toEqual([x, y]);
    expect(await atras(y)).toEqual([x, s]);
    expect([await motivo(s), await motivo(x)]).toEqual(["seguinte_aberto", "seguinte_aberto"]);
    // O sócio confere X já (H12): a conferência fica guardada, sem o evento, e a cadeia continua passando por X nos dois
    // sentidos.
    await conferir(db, socioGerente, { sessaoId: x, justificativa: "Falta de 50: o operador repõe" });
    expect(await eventosDe(x)).toBe(0);
    expect(await atras(y)).toEqual([x, s]);
    expect(await frente(s)).toEqual([x, y]);
    expect(await motivo(s)).toBe("seguinte_aberto");
    // Y fecha sem envelope: o evento de X sai; daí em diante X para a cadeia nos dois sentidos.
    await fecharSemEnvelope(um, { "5000": 1 });
    expect(await eventosDe(x)).toBe(1);
    expect([await motivo(s), await motivo(x), await motivo(y)]).toEqual([null, null, null]);
    expect(await atras(y)).toEqual([x]);
    const z = await abrir(dois, terminalId, { "5000": 1 });
    expect(await frente(s)).toEqual([x]);
    expect(await frente(x)).toEqual([y]);
    expect(await atras(z)).toEqual([y]);
    expect([await motivo(s), await motivo(x), await motivo(y)]).toEqual([null, null, "seguinte_aberto"]);
    await fecharSemEnvelope(dois, { "5000": 1 });
    expect([await motivo(s), await motivo(x), await motivo(y), await motivo(z)]).toEqual([null, null, null, null]);
  });

  it("cadeia: fundo zero ou troco zero declarados não param a cadeia (sondas N2 e N3 da rodada 6: o dinheiro passa de mão em mão com a diferença justificada)", async () => {
    // N2: S deixa 30 e manda 70 ao cofre (esperando). X declara fundo zero (o anterior era 30), conta os 30 e passa adiante
    // (sobra de 30). Y abre com os 30; quem faz a contagem surpresa em Y vê o esperado de 30 (o troco de S).
    {
      const { um, dois, terminalId } = await terminalComDois();
      const s = await abrir(um, terminalId, { "5000": 2 });
      const envS = env();
      await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envS, chave: ch() });
      const x = await abrir(dois, terminalId, {});
      await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, passagem: true, chave: ch() });
      const y = await abrir(um, terminalId, { "2000": 1, "1000": 1 });
      const { inicioId } = await iniciarContagemSurpresa(db, gerente5(), { sessaoId: y });
      expect((await contagemSurpresa(db, gerente5(), { inicioId, contado: { "2000": 1, "1000": 1 } })).esperadoCentavos).toBe(3000);
      await fecharSemEnvelope(um, { "2000": 1, "1000": 1 });
      expect(await atras(y)).toEqual([x, s]);
      expect([await motivo(s), await motivo(x), await motivo(y)]).toEqual(["proprio", "anterior", "anterior"]);
      expect(await relatorioDoFechamento(db, gerente2, { sessaoId: y })).toMatchObject({ numerosEscondidos: true, fundoCentavos: null, deixadoCentavos: null });
      expect(await conferenciasDe(y)).toEqual([]);
      // Quem fez a contagem surpresa em Y não reconta S (código e banco).
      expect((await erroDe(recontarEnvelope(db, gerente5(), { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) }))).message).toMatch(/já viu o valor/);
      await expect(
        sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
          VALUES (${await idDoEnvelope(envS)}, true, 7000, '{}', 0, ${gerente5().usuarioId})`.execute(db),
      ).rejects.toThrow(/já viu o valor/);
      // Outro gerente reconta: Y aparece e confere sozinho na mesma recontagem.
      await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) });
      expect([await motivo(s), await motivo(x), await motivo(y)]).toEqual([null, null, null]);
      expect(await conferenciasDe(y)).toEqual([{ automatica: true }]);
      expect((await relatorioDoFechamento(db, gerente2, { sessaoId: y })).fundoCentavos).toBe(3000);
    }
    // N3: S deixa 30 (envelope de 70 esperando). X abre com os 30 e declara troco zero (falta 30; o dinheiro foi passado
    // à mão). Y abre com os 30 (anterior zero, sobra justificada).
    {
      const { um, dois, terminalId } = await terminalComDois();
      const s = await abrir(um, terminalId, { "5000": 2 });
      await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: env(), chave: ch() });
      const x = await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
      await fecharSemEnvelope(dois, {});
      const y = await abrir(um, terminalId, { "2000": 1, "1000": 1 });
      await fecharSemEnvelope(um, { "2000": 1, "1000": 1 });
      expect(await atras(y)).toEqual([x, s]);
      expect([await motivo(s), await motivo(x), await motivo(y)]).toEqual(["proprio", "anterior", "anterior"]);
      expect(await relatorioDoFechamento(db, gerente2, { sessaoId: y })).toMatchObject({ numerosEscondidos: true, fundoCentavos: null });
      expect(await conferenciasDe(y)).toEqual([]);
      await recontarEnvelopesDoCaixa(db, gerente2, s);
      expect(await motivo(y)).toBeNull();
      expect(await conferenciasDe(y)).toEqual([{ automatica: true }]);
    }
  });

  it("cadeia: o seguinte é o caixa cujo anterior é este (um caixa sem o anterior registrado não segura o de antes)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const s = await abrir(um, terminalId, { "5000": 2 });
    await fecharSemEnvelope(um, { "5000": 2 });
    // Direto no banco (só no teste): um caixa aberto depois, sem o "anterior" (como a primeira abertura do terminal).
    const x = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${dois.unidadeId}, ${terminalId}, ${dois.usuarioId}, 10000, '{"5000": 2}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect(await atras(x)).toEqual([]);
    expect(await frente(s)).toEqual([]);
    expect(await motivo(s)).toBeNull();
    await fecharSemEnvelope(dois, { "5000": 2 });
  });

  it("Resumo de dias passados: um caixa aberto (ou com envelope esperando) num terminal sem envelope esconde só o dia do anterior imediato; o de antes dele, conferido, continua à vista (sonda N4, limite aceito: H13)", async () => {
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${"Loja resumo R5 " + sufixo} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await turnosDoDiaTodo(db, u);
    const adminU = { ...admin, unidadeId: u };
    const naLoja = async (cargo: "caixa" | "gerente", apelido: string) => {
      const login = `cega.r5.${apelido}.${sufixo}`;
      await criarUsuario(db, adminU, { cpf: cpfFicticio(), nome: `R5 ${apelido} ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId: u });
      return atorDoCargo(db, cargo, login);
    };
    const [cx, gerenteU] = [await naLoja("caixa", "cx"), await naLoja("gerente", "ger")];
    const terminalId = (await criarTerminal(db, adminU, { nome: `Resumo R5 ${sufixo}` })).id;
    // A (há 5 dias) e B (há 4 dias): sem envelope, troco todo na gaveta, conferidos pelo sistema. Direto no banco (só no teste).
    const passado = async (dias: number, anterior: number | null) => {
      const id = (
        await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, anterior_centavos, checklist, chave)
          VALUES (${u}, ${terminalId}, ${cx.usuarioId}, clock_timestamp() - make_interval(days => ${dias}), 10000, '{"5000": 2}', ${anterior}, '[]', ${ch()}) RETURNING id`.execute(db)
      ).rows[0]!.id;
      await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por, em)
        VALUES (${id}, 10000, '{"5000": 2}', 10000, '{"5000": 2}', ${ch()}, ${cx.usuarioId}, clock_timestamp() - make_interval(days => ${dias}) + interval '10 minutes')`.execute(db);
      await sql`INSERT INTO caixa_apuracao (sessao_id, esperado_centavos, diferenca_centavos, tolerancia_centavos) VALUES (${id}, 10000, 0, 0)`.execute(db);
      await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() - make_interval(days => ${dias}) + interval '10 minutes' WHERE id = ${id}`.execute(db);
      await decidirConferencia(db, id);
      expect(await eventosDe(id)).toBe(1);
      return id;
    };
    const diaDe = async (id: number) =>
      (await sql<{ d: string }>`SELECT to_char(aberta_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d FROM caixa_sessao WHERE id = ${id}`.execute(db)).rows[0]!.d;
    const a = await passado(5, null);
    const b = await passado(4, 10000);
    expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(a) })).recebidoCentavos).toBe(0);
    const c = (await abrirCaixa(db, cx, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, cx)).checklist, chave: ch() })).sessao!.id;
    // O troco de B é o fundo de C (aberto): o dia de B fica escondido. A cadeia de A para em B, conferido à vista de todos:
    // o dia de A continua à vista (H13, 19/12/2026: a regra da rodada 5; a da rodada 6 escondia os dias dos até 100 caixas
    // de antes).
    expect([await motivo(a), await motivo(b)]).toEqual([null, "seguinte_aberto"]);
    expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(a) })).recebidoCentavos).toBe(0);
    expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(b) })).recebidoCentavos).toBeNull();
    // C fecha com envelope esperando: o dia de B continua escondido; o de A, à vista.
    await fecharCaixa(db, cx, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() });
    expect([await motivo(a), await motivo(b), await motivo(c)]).toEqual([null, "seguinte", "proprio"]);
    expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(a) })).recebidoCentavos).toBe(0);
    expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(b) })).recebidoCentavos).toBeNull();
    const [ger2] = [await naLoja("gerente", "ger2")];
    await recontarEnvelopesDoCaixa(db, ger2, c);
    for (const x of [a, b]) expect((await resumoDoDia(db, gerenteU, { dia: await diaDe(x) })).recebidoCentavos, `dia de ${x}`).toBe(0);
  });

  it("item 2: com o caixa cego pelo anterior (envelope no cofre), nem o sócio confere (código e banco)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const p = await abrir(um, terminalId, { "5000": 2 });
    const envP = env();
    await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envP, chave: ch() });
    const x = await abrir(dois, terminalId, { "5000": 1 });
    await fecharSemEnvelope(dois, { "5000": 1 });
    expect(await motivo(x)).toBe("anterior");
    expect((await relatorioDoFechamento(db, socioGerente, { sessaoId: x })).podeConferir).toBe(false);
    expect((await erroDe(conferir(db, socioGerente, { sessaoId: x, justificativa: "Sócio antes da recontagem" }))).message).toMatch(/caixa anterior deste terminal/);
    await expect(
      sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${x}, false, 'Sócio antes', ${socioGerente.usuarioId})`.execute(db),
    ).rejects.toThrow(/Reconte antes/);
    expect(await conferenciasDe(x)).toEqual([]);
    // Recontado o envelope de P, X confere sozinho (e P também).
    await recontarEnvelope(db, gerente5(), { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
    expect([await conferenciasDe(p), await conferenciasDe(x)]).toEqual([[{ automatica: true }], [{ automatica: true }]]);
  });

  it("item 3, corrida: o sócio confere enquanto o seguinte recebe a última recontagem ou fecha; o evento do financeiro sai uma vez", async () => {
    const db2 = bancoDeTeste();
    const olhar = bancoDeTeste();
    const dormindo = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`.execute(olhar)).rows[0]!.n;
    try {
      for (const jeito of ["recontagem", "fechamento", "recontagem", "fechamento"] as const) {
        const { um, dois, terminalId } = await terminalComDois();
        // X fecha com falta de 50 (envelope de 50); Y abre com nada; o envelope de X é recontado: X cego só pelo seguinte.
        const x = await abrir(um, terminalId, { "5000": 2 });
        const envX = env();
        await fecharCaixa(db, um, { contado: { "5000": 1 }, deixado: {}, envelope: envX, chave: ch() });
        await abrir(dois, terminalId, {});
        await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envX), encontrado: true, contado: { "5000": 1 } });
        let ultimo: () => Promise<unknown>;
        if (jeito === "recontagem") {
          const envY = env();
          await fecharCaixa(db, dois, { contado: { "2000": 1 }, deixado: {}, envelope: envY, chave: ch() });
          const idY = await idDoEnvelope(envY);
          ultimo = () => recontarEnvelope(db2, gerente5(), { envelopeId: idY, encontrado: true, contado: { "2000": 1 } });
        } else ultimo = () => fecharCaixa(db2, dois, { contado: {}, deixado: {}, chave: ch() });
        expect(await motivo(x), jeito).toBe(jeito === "recontagem" ? "seguinte" : "seguinte_aberto");
        // Atraso plantado (só neste teste): a conferência do sócio espera 500 ms depois de gravar, antes de terminar. Sem a
        // trava de X na conferência, a recontagem (ou o fechamento) de Y terminaria nesse meio-tempo sem ver a conferência,
        // e ela ficaria gravada como guardada, sem o evento: fora do faturamento para sempre.
        await sql`CREATE OR REPLACE FUNCTION teste_corrida_espera() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN IF NEW.sessao_id = ${sql.lit(x)} THEN PERFORM pg_sleep(0.5); END IF; RETURN NEW; END $f$`.execute(db);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_conferencia`.execute(db);
        await sql`CREATE TRIGGER teste_corrida_espera AFTER INSERT ON caixa_conferencia FOR EACH ROW EXECUTE FUNCTION teste_corrida_espera()`.execute(db);
        const conferindo = conferir(db, socioGerente, { sessaoId: x, justificativa: "Sócio confere na corrida" });
        for (let k = 0; k < 100 && (await dormindo()) === 0; k++) await new Promise((ok) => setTimeout(ok, 10));
        const resultado = await Promise.allSettled([conferindo, ultimo()]);
        await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_conferencia`.execute(db);
        expect(resultado.map((r) => (r.status === "rejected" ? String((r as PromiseRejectedResult).reason) : "ok")), jeito).toEqual(["ok", "ok"]);
        expect(await conferenciasDe(x), jeito).toEqual([{ automatica: false }]);
        expect(await eventosDe(x), jeito).toBe(1);
        expect(await motivo(x), jeito).toBeNull();
        // Já conferido pelo sócio: a gerência não recebe o alerta da diferença (o dos sócios, na hora, foi o único).
        expect(await alertasDaDiferenca(x), jeito).toEqual([["gerente_geral", "dono"]]);
      }
    } finally {
      await sql`DROP TRIGGER IF EXISTS teste_corrida_espera ON caixa_conferencia`.execute(db);
      await sql`DROP FUNCTION IF EXISTS teste_corrida_espera()`.execute(db);
      await db2.destroy();
      await olhar.destroy();
    }
  });

  it("item 4: o aviso de caixa parado não sai com o envelope do próprio caixa no cofre (só quando o seguinte é o que segura)", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    // P fechou há 14 h com um envelope de 50 no cofre; X abriu há 13 h com o troco e continua aberto. Direto no banco.
    const p = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${um.unidadeId}, ${terminalId}, ${um.usuarioId}, clock_timestamp() - interval '20 hours', 10000, '{"5000": 2}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por, em)
      VALUES (${p}, 10000, '{"5000": 2}', 5000, '{"5000": 1}', ${ch()}, ${um.usuarioId}, clock_timestamp() - interval '14 hours')`.execute(db);
    const numero = env();
    await sql`INSERT INTO caixa_envelope (unidade_id, numero, sessao_id, origem, valor_centavos, por) VALUES (${um.unidadeId}, ${numero}, ${p}, 'fechamento', 5000, ${um.usuarioId})`.execute(db);
    await sql`INSERT INTO caixa_apuracao (sessao_id, esperado_centavos, diferenca_centavos, tolerancia_centavos) VALUES (${p}, 10000, 0, 0)`.execute(db);
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() - interval '14 hours' WHERE id = ${p}`.execute(db);
    await sql`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, anterior_centavos, checklist, chave)
      VALUES (${dois.unidadeId}, ${terminalId}, ${dois.usuarioId}, clock_timestamp() - interval '13 hours', 5000, '{"5000": 1}', 5000, '[]', ${ch()})`.execute(db);
    expect(await motivo(p)).toBe("proprio");
    expect(await frente(p)).toHaveLength(1);
    await vigiarCaixa(db);
    expect((await sql`SELECT 1 FROM aviso WHERE tipo = 'caixa.esperando_seguinte' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows).toHaveLength(0);
    // Recontado o envelope, P passa a esperar só o seguinte: agora o aviso sai (uma vez).
    await recontarEnvelope(db, gerente5(), { envelopeId: await idDoEnvelope(numero), encontrado: true, contado: { "5000": 1 } });
    expect(await motivo(p)).toBe("seguinte_aberto");
    await vigiarCaixa(db);
    expect((await sql`SELECT 1 FROM aviso WHERE tipo = 'caixa.esperando_seguinte' AND dados->>'sessaoId' = ${String(p)}`.execute(db)).rows).toHaveLength(1);
    await fecharSemEnvelope(dois, { "5000": 1 });
    expect(await conferenciasDe(p)).toEqual([{ automatica: true }]);
  });

  it("item 5: no Hoje, o sócio vê 'Conferir' só quando pode conferir (o caixa cego só pelo seguinte); o gerente, depois", async () => {
    const { um, dois, terminalId } = await terminalComDois();
    const p = await abrir(um, terminalId, { "5000": 2 });
    const envP = env();
    await fecharCaixa(db, um, { contado: { "5000": 1 }, deixado: {}, envelope: envP, chave: ch() });
    const linha = async (quem: Ator) => (await painelDeHoje(db, quem, {})).precisa.find((x) => x.chave === `fechamento-${p}`);
    // Envelope do próprio caixa no cofre: nem o sócio confere, então a linha não aparece.
    expect(await motivo(p)).toBe("proprio");
    expect(await linha(socioGerente)).toBeUndefined();
    await abrir(dois, terminalId, {});
    await recontarEnvelope(db, gerente5(), { envelopeId: await idDoEnvelope(envP), encontrado: true, contado: { "5000": 1 } });
    expect(await motivo(p)).toBe("seguinte_aberto");
    expect(await linha(socioGerente)).toMatchObject({ botao: "Conferir", texto: expect.stringMatching(/falta de R\$ 50,00/) });
    expect(await linha(gerente5())).toBeUndefined();
    await fecharSemEnvelope(dois, {});
    expect(await linha(gerente5())).toMatchObject({ botao: "Conferir", texto: expect.stringMatching(/falta de R\$ 50,00/) });
    await conferir(db, gerente5(), { sessaoId: p, justificativa: "Falta de 50: o operador repõe" });
    expect(await linha(socioGerente)).toBeUndefined();
  });
});

describe("rodada 6 da revisão do PR 352 (sonda N1, limite aceito na H13; fundo e troco zero; 101º; ordem das travas)", () => {
  let g6: Ator | null = null;
  const gerente6 = () => g6!;
  beforeAll(async () => {
    const login = `cega.r6.${sufixo}`;
    await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente R6 ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    g6 = await atorDoCargo(db, "gerente", login);
  });
  async function terminalComTres() {
    const [um, dois, tres] = [await novoCaixa(), await novoCaixa(), await novoCaixa()];
    const terminalId = (await criarTerminal(db, admin, { nome: `Cega R6 ${sufixo} ${++n}` })).id;
    return { um, dois, tres, terminalId };
  }
  const motivo = async (id: number) => (await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${id}) AS m`.execute(db)).rows[0]!.m;
  const frente = async (id: number) => (await sql<{ id: number }>`SELECT id FROM caixa_cadeia_frente(${id}) AS id`.execute(db)).rows.map((x) => x.id);
  const atras = async (id: number) => (await sql<{ id: number }>`SELECT id FROM caixa_cadeia_atras(${id}) AS id`.execute(db)).rows.map((x) => x.id);
  const corte = async (id: number) => (await sql<{ c: number | null }>`SELECT caixa_cadeia_atras_corte(${id}) AS c`.execute(db)).rows[0]!.c;
  const eventosDe = async (id: number) =>
    (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(id)}`.execute(db)).rows.length;
  const conferenciasDe = async (id: number) => (await sql<{ automatica: boolean }>`SELECT automatica FROM caixa_conferencia WHERE sessao_id = ${id}`.execute(db)).rows;

  for (const ordem of ["W recontado antes de X abrir", "W recontado com X aberto"] as const)
    it(`sonda N1 (${ordem}), limite aceito (H13): W recontado, X passagem sem vendas conferida, Y aberto e depois com envelope esperando; o troco de W (o fundo de Y) fica à vista`, async () => {
      // LIMITE ACEITO pelo responsável em 19/12/2026 (decisão 0069, H13: "aceitar o limite"). A cadeia para frente para no
      // conferido à vista de todos (X), como na rodada 5: W fica à vista com Y aberto, e o troco de W é o fundo de Y. Com
      // as vendas em dinheiro de Y somadas à mão (H10; nenhuma tela mostra a soma), o gerente chega ao envelope de Y. A
      // regra que fechava isso (rodada 6) deixava cegos, com um caixa aberto, até 100 fechamentos de antes no terminal. Se
      // este teste falhar porque W ficou cego, a regra para frente mudou: reveja a H13 antes.
      const { um, dois, tres, terminalId } = await terminalComTres();
      // W: abre com 100, conta 100 e deixa 30 (envelope de 70).
      const w = await abrir(um, terminalId, { "5000": 2 });
      const envW = env();
      await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envW, chave: ch() });
      if (ordem === "W recontado antes de X abrir") await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envW), encontrado: true, contado: emCedulas(7000) });
      // X: passagem de caixa, sem vendas (abre com os 30 e passa os 30 adiante); confere ao fechar.
      const x = await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
      if (ordem === "W recontado com X aberto") {
        await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envW), encontrado: true, contado: emCedulas(7000) });
        expect(await motivo(w)).toBe("seguinte_aberto");
      }
      await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, passagem: true, chave: ch() });
      expect([await eventosDe(w), await eventosDe(x)]).toEqual([1, 1]);
      expect([await motivo(w), await motivo(x)]).toEqual([null, null]);
      expect((await relatorioDoFechamento(db, gerente6(), { sessaoId: w })).deixadoCentavos).toBe(3000);
      // Y abre com os 30. A cadeia de W para em X (conferido à vista de todos): W continua à vista (o limite); X, o anterior
      // imediato de Y, fica cego.
      const y = await abrir(tres, terminalId, { "2000": 1, "1000": 1 });
      expect(await frente(w)).toEqual([x]);
      expect(await frente(x)).toEqual([y]);
      expect([await motivo(w), await motivo(x), await motivo(y)]).toEqual([null, "seguinte_aberto", "aberto"]);
      expect(await relatorioDoFechamento(db, gerente6(), { sessaoId: w })).toMatchObject({ numerosEscondidos: false, deixadoCentavos: 3000 });
      expect(await relatorioDoFechamento(db, gerente6(), { sessaoId: x })).toMatchObject({ numerosEscondidos: true, deixadoCentavos: null, fundoCentavos: null });
      // Y vende 41,00 em dinheiro e manda tudo ao cofre (envelope de 71,00 esperando). W continua à vista; X e Y, não.
      await receberPagamento(db, tres, { pedidoId: await pedidoEnviado(4100), forma: "dinheiro", valorCentavos: 4100, recebidoCentavos: 4100, chave: ch() });
      const envY = env();
      await fecharCaixa(db, tres, { contado: emCedulas(7100), deixado: {}, envelope: envY, chave: ch() });
      expect([await motivo(w), await motivo(x), await motivo(y)]).toEqual([null, "seguinte", "proprio"]);
      const rW = await relatorioDoFechamento(db, gerente6(), { sessaoId: w });
      expect(rW).toMatchObject({ numerosEscondidos: false, deixadoCentavos: 3000 });
      expect(somaDosEnvelopesPeloRelatorio(rW)).toBe(7000);
      expect(await relatorioDoFechamento(db, gerente6(), { sessaoId: x })).toMatchObject({ numerosEscondidos: true, deixadoCentavos: null, fundoCentavos: null });
      // O que o limite NÃO dá pronto: o relatório de Y esconde o fundo, o recebido em dinheiro e o troco, e a conta dele
      // não fecha. O envelope de Y (71,00) só sai do troco de W (30,00) somado à mão às vendas em dinheiro de Y (41,00).
      const rY = await relatorioDoFechamento(db, gerente6(), { sessaoId: y });
      expect(rY).toMatchObject({ numerosEscondidos: true, fundoCentavos: null, deixadoCentavos: null });
      expect(somaDosEnvelopesPeloRelatorio(rY)).toBeNull();
      // Pela auditoria, o mesmo: o fechamento de W à vista, a passagem X escondida.
      const aud = await consultarAuditoria(db, gerente6(), { acao: "caixa.operar", limite: 200 });
      const fechamentosDe = (id: number) => aud.filter((l) => l.alvoTipo === "caixa_sessao" && l.alvoId === String(id) && "deixadoCentavos" in (l.detalhes as object));
      for (const id of [w, x]) expect(fechamentosDe(id).length, `auditoria do caixa ${id}`).toBeGreaterThan(0);
      for (const l of fechamentosDe(w)) expect((l.detalhes as { deixadoCentavos: unknown }).deixadoCentavos, `auditoria do caixa ${w}`).toBe(3000);
      for (const l of fechamentosDe(x)) expect((l.detalhes as { deixadoCentavos: unknown }).deixadoCentavos, `auditoria do caixa ${x}`).toBeNull();
      // O sócio vê tudo.
      expect((await relatorioDoFechamento(db, dono, { sessaoId: x })).deixadoCentavos).toBe(3000);
      // Ver o troco de W não é "ver o valor" (H13): o gerente que olhou W reconta Y. Tudo volta a aparecer, e Y confere sozinho.
      await recontarEnvelope(db, gerente6(), { envelopeId: await idDoEnvelope(envY), encontrado: true, contado: emCedulas(7100) });
      expect([await motivo(w), await motivo(x), await motivo(y)]).toEqual([null, null, null]);
      expect((await relatorioDoFechamento(db, gerente6(), { sessaoId: x })).deixadoCentavos).toBe(3000);
      expect(await conferenciasDe(y)).toEqual([{ automatica: true }]);
      expect([await eventosDe(w), await eventosDe(x), await eventosDe(y)]).toEqual([1, 1, 1]);
    });

  it("cadeia para frente com dois passos sem conferência: Q (envelope recontado com Y aberto), a passagem M e Y; o fechamento de Y confere Q e M", async () => {
    const { um, dois, tres, terminalId } = await terminalComTres();
    // Q: deixa 30 e manda 70 ao cofre. M: passagem (cega pelo envelope de Q, fica sem conferência). Y abre com os 30.
    const q = await abrir(um, terminalId, { "5000": 2 });
    const envQ = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envQ, chave: ch() });
    const m = await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
    await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, passagem: true, chave: ch() });
    const y = await abrir(tres, terminalId, { "2000": 1, "1000": 1 });
    expect([await motivo(q), await motivo(m), await motivo(y)]).toEqual(["proprio", "anterior", "aberto"]);
    // Recontado o envelope de Q com Y aberto: Q e M continuam cegos por Y (M não foi conferido, a cadeia passa por ele).
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envQ), encontrado: true, contado: emCedulas(7000) });
    expect(await frente(q)).toEqual([m, y]);
    expect([await motivo(q), await motivo(m)]).toEqual(["seguinte_aberto", "seguinte_aberto"]);
    expect([await conferenciasDe(q), await conferenciasDe(m)]).toEqual([[], []]);
    expect((await sql<{ id: number }>`SELECT id FROM caixa_esperam_atras(${y}) AS id`.execute(db)).rows.map((x) => x.id)).toEqual([m, q]);
    // Y fecha sem envelope: o fechamento trava e decide os dois (Q, dois passos atrás, também): conferidos uma vez.
    await fecharCaixa(db, tres, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, chave: ch() });
    for (const id of [q, m, y]) {
      expect(await motivo(id), `caixa ${id}`).toBeNull();
      expect(await conferenciasDe(id), `caixa ${id}`).toEqual([{ automatica: true }]);
      expect(await eventosDe(id), `caixa ${id}`).toBe(1);
    }
  });

  it("cadeia de 4 caixas para trás e para frente: S com envelope esperando, três passagens e Y; quem contou Y não reconta S; uma recontagem confere todos", async () => {
    const { um, dois, terminalId } = await terminalComTres();
    const s = await abrir(um, terminalId, { "5000": 2 });
    const envS = env();
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: envS, chave: ch() });
    const passagens: number[] = [];
    for (let i = 0; i < 3; i++) {
      const quem = i % 2 === 0 ? dois : um;
      passagens.push(await abrir(quem, terminalId, { "2000": 1, "1000": 1 }));
      await fecharCaixa(db, quem, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, passagem: true, chave: ch() });
    }
    const [x1, x2, x3] = passagens as [number, number, number];
    const y = await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
    // A contagem surpresa em Y mostra os 30 (o troco de S, quatro caixas antes).
    const { inicioId } = await iniciarContagemSurpresa(db, gerente6(), { sessaoId: y });
    expect((await contagemSurpresa(db, gerente6(), { inicioId, contado: { "2000": 1, "1000": 1 } })).esperadoCentavos).toBe(3000);
    await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, chave: ch() });
    expect(await atras(y)).toEqual([x3, x2, x1, s]);
    expect(await corte(y)).toBeNull();
    expect(await frente(s)).toEqual([x1, x2, x3, y]);
    expect([await motivo(x1), await motivo(x2), await motivo(x3), await motivo(y)]).toEqual(["anterior", "anterior", "anterior", "anterior"]);
    for (const id of [x1, x2, x3, y]) expect(await conferenciasDe(id), `caixa ${id}`).toEqual([]);
    expect(await relatorioDoFechamento(db, gerente2, { sessaoId: y })).toMatchObject({ numerosEscondidos: true, fundoCentavos: null });
    expect((await erroDe(recontarEnvelope(db, gerente6(), { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) }))).message).toMatch(/já viu o valor/);
    await recontarEnvelope(db, gerente2, { envelopeId: await idDoEnvelope(envS), encontrado: true, contado: emCedulas(7000) });
    for (const id of [s, x1, x2, x3, y]) {
      expect(await motivo(id), `caixa ${id}`).toBeNull();
      expect(await conferenciasDe(id), `caixa ${id}`).toEqual([{ automatica: true }]);
      expect(await eventosDe(id), `caixa ${id}`).toBe(1);
    }
  });

  it("cadeias rápidas = passo a passo: caixa_cadeia_atras e caixa_cadeia_frente dão o mesmo que andar com caixa_sessao_anterior (ou _seguinte) e caixa_passa_adiante_sem_conferencia, em todos os caixas do banco de teste", { timeout: 300_000 }, async () => {
    // Um terminal deste teste: S com envelope esperando, três passagens, um caixa sem o anterior registrado (direto no banco)
    // e W depois dele (aberto durante a conta); mais tudo o que os outros testes deixaram (passagens, envelopes,
    // conferências, sócio, cadeias longas, caixas passados à mão).
    const { um, dois, terminalId } = await terminalComTres();
    const s = await abrir(um, terminalId, { "5000": 2 });
    await fecharCaixa(db, um, { contado: { "5000": 1, "2000": 2, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, envelope: env(), chave: ch() });
    const meio: number[] = [];
    for (let i = 0; i < 3; i++) {
      meio.push(await abrir(dois, terminalId, { "2000": 1, "1000": 1 }));
      await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, passagem: true, chave: ch() });
    }
    const z = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${um.unidadeId}, ${terminalId}, ${um.usuarioId}, 3000, '{"2000": 1, "1000": 1}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    await fecharCaixa(db, um, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, chave: ch() });
    const w = await abrir(dois, terminalId, { "2000": 1, "1000": 1 });
    const linhas = (
      await sql<{ id: number; terminal: number; atras: number[]; atras_passo: number[]; frente: number[]; frente_passo: number[]; esperam_atras: number[]; esperam_frente: number[] }>`
        SELECT s.id, s.terminal_id AS terminal,
          (SELECT coalesce(array_agg(a.id), '{}') FROM caixa_esperam_atras(s.id) AS a(id)) AS esperam_atras,
          (SELECT coalesce(array_agg(f.id), '{}') FROM caixa_esperam_frente(s.id) AS f(id)) AS esperam_frente,
          (SELECT coalesce(array_agg(a.id ORDER BY a.n), '{}') FROM caixa_cadeia_atras(s.id) WITH ORDINALITY AS a(id, n)) AS atras,
          (WITH RECURSIVE c(id, passos) AS (
              SELECT caixa_sessao_anterior(s.id), 1
              UNION ALL
              SELECT caixa_sessao_anterior(c.id), c.passos + 1 FROM c
              WHERE c.id IS NOT NULL AND c.passos < caixa_cadeia_limite() AND caixa_passa_adiante_sem_conferencia(c.id))
            SELECT coalesce(array_agg(c.id ORDER BY c.passos) FILTER (WHERE c.id IS NOT NULL), '{}') FROM c) AS atras_passo,
          (SELECT coalesce(array_agg(f.id ORDER BY f.n), '{}') FROM caixa_cadeia_frente(s.id) WITH ORDINALITY AS f(id, n)) AS frente,
          (WITH RECURSIVE c(id, passos) AS (
              SELECT caixa_sessao_seguinte(s.id), 1
              UNION ALL
              SELECT caixa_sessao_seguinte(c.id), c.passos + 1 FROM c
              WHERE c.id IS NOT NULL AND c.passos < caixa_cadeia_limite() AND caixa_passa_adiante_sem_conferencia(c.id))
            SELECT coalesce(array_agg(c.id ORDER BY c.passos) FILTER (WHERE c.id IS NOT NULL), '{}') FROM c) AS frente_passo
        FROM caixa_sessao s`.execute(db)
    ).rows;
    expect(linhas.length).toBeGreaterThanOrEqual(6);
    const [x1, x2, x3] = meio as [number, number, number];
    const de = (id: number) => linhas.find((l) => l.id === id)!;
    expect([de(x3).atras, de(s).frente, de(z).atras, de(z).frente, de(w).atras]).toEqual([[x2, x1, s], [x1, x2, x3], [], [w], [z]]);
    expect(linhas.filter((l) => JSON.stringify(l.atras) !== JSON.stringify(l.atras_passo) || JSON.stringify(l.frente) !== JSON.stringify(l.frente_passo))).toEqual([]);
    // As travas (contas ao contrário): cada caixa que tem C na cadeia para frente está em caixa_esperam_atras(C), e cada um
    // que tem C na cadeia para trás, em caixa_esperam_frente(C). Senão o fechamento ou a recontagem de C não travaria (nem
    // decidiria) quem espera por ele. Em todos os caixas do banco de teste; neste terminal, também a conta exata.
    const quemTemNaFrente = new Map<number, number[]>();
    const quemTemAtras = new Map<number, number[]>();
    for (const l of linhas) {
      for (const c of l.frente) quemTemNaFrente.set(c, [...(quemTemNaFrente.get(c) ?? []), l.id]);
      for (const c of l.atras) quemTemAtras.set(c, [...(quemTemAtras.get(c) ?? []), l.id]);
    }
    const faltando = linhas.flatMap((l) => [
      ...(quemTemNaFrente.get(l.id) ?? []).filter((q) => !l.esperam_atras.includes(q)).map((q) => `${q} tem ${l.id} na frente, fora de caixa_esperam_atras`),
      ...(quemTemAtras.get(l.id) ?? []).filter((q) => !l.esperam_frente.includes(q)).map((q) => `${q} tem ${l.id} atrás, fora de caixa_esperam_frente`),
    ]);
    expect(faltando).toEqual([]);
    const ordenado = (xs: number[] | undefined) => [...(xs ?? [])].sort((a, b) => a - b);
    for (const l of linhas.filter((x) => x.terminal === terminalId)) {
      expect(ordenado(l.esperam_atras), `caixa ${l.id}`).toEqual(ordenado(quemTemNaFrente.get(l.id)));
      expect(ordenado(l.esperam_frente), `caixa ${l.id}`).toEqual(ordenado(quemTemAtras.get(l.id)));
    }
    await fecharCaixa(db, dois, { contado: { "2000": 1, "1000": 1 }, deixado: { "2000": 1, "1000": 1 }, chave: ch() });
    await recontarEnvelopesDoCaixa(db, gerente2, s);
  });

  it("corrida: as recontagens de dois caixas vizinhos com envelope, ao mesmo tempo, travam em ordem de número e terminam as duas", async () => {
    const db2 = bancoDeTeste();
    const trava = bancoDeTeste();
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(trava)).rows[0]!.n;
    const ate = async (cond: () => Promise<boolean>) => {
      for (let k = 0; k < 150 && !(await cond()); k++) await new Promise((ok) => setTimeout(ok, 20));
    };
    try {
      for (let i = 0; i < 3; i++) {
        const { um, dois, terminalId } = await terminalComTres();
        // PP e P (o seguinte), os dois com envelope esperando; P é o último do terminal.
        const pp = await abrir(um, terminalId, { "5000": 2 });
        const envPP = env();
        await fecharCaixa(db, um, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: envPP, chave: ch() });
        const p = await abrir(dois, terminalId, { "5000": 1 });
        const envP = env();
        await fecharCaixa(db, dois, { contado: { "5000": 1 }, deixado: {}, envelope: envP, chave: ch() });
        expect([await motivo(pp), await motivo(p)], `rodada ${i}`).toEqual(["proprio", "proprio"]);
        const [ePP, eP] = [await idDoEnvelope(envPP), await idDoEnvelope(envP)];
        // Atraso plantado: uma terceira conexão segura PP. A recontagem de PP (trava PP e depois P) chega primeiro e espera
        // por PP; a de P vem depois. Em ordem de número, a de P também começa por PP e espera atrás da primeira. Fora de
        // ordem (P antes de PP), ela seguraria P e esperaria PP, e a de PP, com PP, esperaria P: o banco derrubaria uma
        // delas ("deadlock detected").
        let juntos: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);
        await trava.transaction().execute(async (t) => {
          await sql`SELECT 1 FROM caixa_sessao WHERE id = ${pp} FOR UPDATE`.execute(t);
          const antes = await esperando();
          const primeira = recontarEnvelope(db, gerente2, { envelopeId: ePP, encontrado: true, contado: { "5000": 1 } });
          await ate(async () => (await esperando()) > antes);
          const segunda = recontarEnvelope(db2, gerente6(), { envelopeId: eP, encontrado: true, contado: { "5000": 1 } });
          await ate(async () => (await esperando()) > antes + 1);
          juntos = Promise.allSettled([primeira, segunda]);
          await new Promise((ok) => setTimeout(ok, 100));
        });
        const resultado = await juntos;
        expect(resultado.map((r) => (r.status === "rejected" ? String((r as PromiseRejectedResult).reason) : "ok")), `rodada ${i}`).toEqual(["ok", "ok"]);
        for (const id of [pp, p]) {
          expect(await conferenciasDe(id), `rodada ${i}, caixa ${id}`).toEqual([{ automatica: true }]);
          expect(await eventosDe(id), `rodada ${i}, caixa ${id}`).toBe(1);
        }
      }
    } finally {
      await db2.destroy();
      await trava.destroy();
    }
  });
});

describe("o Programador vê tudo, como os sócios (decisões 0011 e 0069, migração 0092)", () => {
  it("antes da recontagem, o Programador vê a sangria, os envelopes e o valor esperado do fechamento, igual aos sócios; o administrador e o caixa continuam sem ver", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    const VALOR = 4242; // R$ 42,42
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos: VALOR }, chave: ch() });
    // Como os sócios: o valor direto, sem "Ver o valor" e sem ficar gravado como quem viu.
    for (const [nome, quem] of Object.entries({ dono, programador }))
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id), nome).toMatchObject({ resumo: "Sangria de R$ 42,42", valorEscondido: false });
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE pedido_id = ${p.id} AND usuario_id = ${programador.usuarioId}`.execute(db)).rows).toHaveLength(0);
    expect((await listarAutorizacoes(db, admin)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria", valorEscondido: true });
    await responderAutorizacao(db, socioGerente, { id: p.id, aprovado: true });
    const envSangria = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: VALOR, motivo: "Cofre", envelope: envSangria, autorizacao: { autorizacaoId: p.id }, chave: ch() });
    // Fundo 100,00 - 42,42 = 57,58. Conta tudo e deixa 50,00: o envelope do fechamento é de 7,58.
    await fecharCaixa(db, caixa, { contado: emCedulas(5758), deixado: { "5000": 1 }, envelope: env(), chave: ch() });

    for (const [nome, quem] of Object.entries({ dono, programador })) {
      const r = await relatorioDoFechamento(db, quem, { sessaoId });
      expect(r, nome).toMatchObject({ esperadoCentavos: 5758, contadoCentavos: 5758, diferencaCentavos: 0, fundoCentavos: 10000, deixadoCentavos: 5000, numerosEscondidos: false, situacao: "esperando_recontagem" });
      expect(r.envelopes.map((e) => e.declaradoCentavos), nome).toEqual([VALOR, 758]);
      expect((await listarEnvelopes(db, quem)).find((e) => e.numero === envSangria)?.declaradoCentavos, nome).toBe(VALOR);
    }
    // O administrador (não é sócio) continua sem ver antes da recontagem.
    expect(await relatorioDoFechamento(db, admin, { sessaoId })).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, fundoCentavos: null, numerosEscondidos: true });
    // O caixa continua não vendo: não abre os fechamentos, e a tela dele não diz o esperado nem o envelope.
    expect((await erroDe(relatorioDoFechamento(db, caixa, { sessaoId }))).codigo).toBe("sem_permissao");
    expect((await erroDe(listarFechamentos(db, caixa, { situacao: "todos" }))).codigo).toBe("sem_permissao");
    expect(vazou("situação do caixa", await situacaoDoCaixa(db, caixa), [5758, 758], ["R$ 57,58", "R$ 7,58"])).toEqual([]);
    // No banco, a mesma regra: o programador vê tudo nesta loja; o caixa, não.
    const veTudo = async (id: number) => (await sql<{ v: boolean }>`SELECT caixa_ve_tudo(${id}, ${gerente.unidadeId}) AS v`.execute(db)).rows[0]!.v;
    expect(await veTudo(programador.usuarioId)).toBe(true);
    expect(await veTudo(caixa.usuarioId)).toBe(false);
  });
});
