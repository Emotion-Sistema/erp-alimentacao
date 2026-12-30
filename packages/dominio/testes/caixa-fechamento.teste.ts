/**
 * Conferência do fechamento (E18 parte 1; RC-13 §5, critérios 5 e 6; decisão 0039), contra PostgreSQL real:
 * o operador fecha às cegas, o sistema apura o esperado e a diferença; dentro da tolerância confere sozinho,
 * acima alerta o gerente e espera a conferência com justificativa; o evento para o financeiro sai uma vez só;
 * quem vê e quem confere; nada se apaga.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarDesconto,
  caixaDeAvisos,
  conferirFechamento,
  criarTerminal,
  cpfFicticio, criarUsuario,
  enviarRodada,
  estornarPagamento,
  fecharCaixa,
  lancarItem,
  lancarMovimentoDoCaixa,
  caixasAbertos,
  desbloquearCaixa,
  enviarResumosDoDia,
  iniciarContagemSurpresa,
  resumoDoDia,
  contagemSurpresa,
  dinheiroEsperado,
  estornarQuitacao,
  quitacoesDoMeuCaixa,
  saldoDoFuncionario,
  lerAjustesDoCaixa,
  listarEnvelopes,
  listarFechamentos,
  recontarEnvelope,
  receberPagamento,
  relatorioDoFechamento,
  salvarAjustesDoCaixa,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados, recontarEnvelopesDoCaixa, valoresNaResposta } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
/** Número de envelope novo (o número não se repete na loja). */
const env = () => `E${Date.now().toString(36)}${++n}`.slice(-20);
const ch = () => `teste-fech-${sufixo}-${++n}`;
const sup = { login: `fech.sup.${sufixo}`, senha: SENHA_DE_TESTE };

/** Caixa novo com o caixa aberto num terminal novo (fundo de R$ 100,00). */
async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `fech.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa fech ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Fech ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}

async function pedidoEnviado(preco: number): Promise<number> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Prod fech ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  return pedidoId;
}

/** Reconta todos os envelopes do caixa que esperam (decisão 0069), como o gerente (o padrão). */
const recontarTudo = (sessaoId: number, quem: Ator = gerente) => recontarEnvelopesDoCaixa(db, quem, sessaoId);

const eventos = async (sessaoId: number) =>
  Number(
    (await sql<{ n: string }>`SELECT count(*)::text AS n FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows[0]!.n,
  );

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup fech ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  cat = (await salvarCategoria(db, gerente, { nome: `Fech ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fech ${sufixo}`, area: "cozinha" })).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("fechamento conferido pelo sistema", () => {
  it("contado igual ao esperado: conferido sozinho, um evento para o financeiro, relatório completo", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const pedidoA = await pedidoEnviado(3000);
    await receberPagamento(db, ator, { pedidoId: pedidoA, forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 5000, chave: ch() });
    const pedidoB = await pedidoEnviado(2500);
    await aplicarDesconto(db, ator, { pedidoId: pedidoB, tipo: "valor", valorCentavos: 500, motivo: "Cliente fiel", autorizacao: sup, chave: ch() });
    await receberPagamento(db, ator, { pedidoId: pedidoB, forma: "credito", valorCentavos: 2000, bandeira: "Visa", comprovante: "1234", chave: ch() });
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 4000, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() });
    // Esperado: 100,00 + 30,00 - 40,00 = 90,00.
    const fim = await fecharCaixa(db, ator, { contado: { "5000": 1, "2000": 2 }, deixado: { "5000": 1 }, envelope: env(), chave: ch() });
    // O operador nunca vê o esperado nem a diferença; pixCancelados (E19) é só quantos Pix esperando foram cancelados.
    expect(fim).toEqual({ sessaoId, pixCancelados: 0 });
    // Decisão 0069: com os envelopes no cofre, nada de números da gaveta nem de conferência (nem pelo sistema).
    expect(await eventos(sessaoId)).toBe(0);
    const cego = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(cego).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, diferencaCentavos: null, contadoDetalhe: null, situacao: "esperando_recontagem", esperandoRecontagem: true, podeConferir: false, conferencia: null });
    await recontarTudo(sessaoId);
    expect(await eventos(sessaoId)).toBe(1);
    const r = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(r).toMatchObject({ esperadoCentavos: 9000, contadoCentavos: 9000, diferencaCentavos: 0, situacao: "conferido", fundoCentavos: 10000, deixadoCentavos: 5000, podeConferir: false });
    expect(r.recebido).toEqual([
      { forma: "credito", bandeira: "Visa", quantidade: 1, centavos: 2000 },
      { forma: "dinheiro", bandeira: null, quantidade: 1, centavos: 3000 },
    ]);
    expect(r.descontos).toEqual([expect.objectContaining({ pedidoId: pedidoB, tipo: "valor", motivo: "Cliente fiel" })]);
    // Recontagem cega: com o envelope da sangria ainda no cofre, o relatório não traz o número nem o valor (parte 7 da 0042).
    expect(cego.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: null, envelope: null, paraRecontar: true })]);
    expect(r.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: 4000, paraRecontar: false })]);
    expect(r.conferencia).toMatchObject({ automatica: true, por: null });
    // Conferir de novo o que já está conferido: recusado, e o evento continua único.
    expect((await erroDe(conferirFechamento(db, gerente, { sessaoId, justificativa: "Tudo certo" }))).codigo).toBe("conflito");
    expect(await eventos(sessaoId)).toBe(1);
  });

  it("diferença dentro da tolerância (R$ 2,00) também confere sozinho", async () => {
    const { ator, sessaoId } = await caixaAberto();
    await fecharCaixa(db, ator, { contado: { "5000": 2, "100": 2 }, deixado: {}, envelope: env(), chave: ch() });
    await recontarTudo(sessaoId);
    const r = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(r).toMatchObject({ diferencaCentavos: 200, toleranciaCentavos: 200, situacao: "conferido" });
  });
});

describe("o esperado com tudo que mexe na gaveta", () => {
  it("suprimento soma; estorno em dinheiro tira da gaveta de quem estorna, mesmo de pagamento de outro caixa", async () => {
    const a = await caixaAberto();
    const pedido = await pedidoEnviado(4000);
    const pagto = await receberPagamento(db, a.ator, { pedidoId: pedido, forma: "dinheiro", valorCentavos: 4000, recebidoCentavos: 4000, chave: ch() });
    const pagamentoId = pagto.pagamentos[0]!.id;
    // A fecha com 100 + 40 = 140: confere.
    await fecharCaixa(db, a.ator, { contado: { "5000": 2, "2000": 2 }, deixado: {}, envelope: env(), chave: ch() });
    await recontarTudo(a.sessaoId);
    const ra = await relatorioDoFechamento(db, gerente, { sessaoId: a.sessaoId });
    expect(ra).toMatchObject({ esperadoCentavos: 14000, situacao: "conferido" });
    // B faz suprimento de 10 e estorna o pagamento de A (40 saem da gaveta de B): 100 + 10 - 40 = 70.
    const b = await caixaAberto();
    await lancarMovimentoDoCaixa(db, b.ator, { tipo: "suprimento", valorCentavos: 1000, motivo: "Troco", autorizacao: sup, chave: ch() });
    await estornarPagamento(db, b.ator, { pagamentoId, motivo: "Lançado no pedido errado", autorizacao: sup });
    await fecharCaixa(db, b.ator, { contado: { "5000": 1, "1000": 2 }, deixado: {}, envelope: env(), chave: ch() });
    await recontarTudo(b.sessaoId);
    const rb = await relatorioDoFechamento(db, gerente, { sessaoId: b.sessaoId });
    expect(rb).toMatchObject({ esperadoCentavos: 7000, diferencaCentavos: 0, situacao: "conferido" });
    expect(rb.estornos).toEqual([expect.objectContaining({ pedidoId: pedido, forma: "dinheiro", centavos: 4000 })]);
    // O relatório de A não muda depois do estorno feito em B (recebido bruto, como no esperado gravado).
    expect((await relatorioDoFechamento(db, gerente, { sessaoId: a.sessaoId })).recebido).toEqual(ra.recebido);
    expect(ra.recebido).toEqual([{ forma: "dinheiro", bandeira: null, quantidade: 1, centavos: 4000 }]);
  });
});

describe("fechamento com diferença acima da tolerância", () => {
  it("R$ 2,01 com a tolerância padrão já espera o gerente; o caixa não recebe o alerta", async () => {
    const { ator, sessaoId } = await caixaAberto();
    await fecharCaixa(db, ator, { contado: { "5000": 2, "200": 1, "1": 1 }, deixado: {}, envelope: env(), chave: ch() });
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).situacao).toBe("esperando_recontagem");
    await recontarTudo(sessaoId);
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).situacao).toBe("para_conferir");
    expect((await caixaDeAvisos(db, ator)).some((a) => a.natureza === "alerta")).toBe(false);
  });

  it("espera o gerente, alerta gerente/dono/administrador e o gerente confere com justificativa", async () => {
    const { ator, sessaoId } = await caixaAberto();
    // Falta R$ 20,00.
    const fim = await fecharCaixa(db, ator, { contado: { "5000": 1, "1000": 3 }, deixado: {}, envelope: env(), chave: ch() });
    expect(Object.keys(fim).sort()).toEqual(["pixCancelados", "sessaoId"]);
    expect(await eventos(sessaoId)).toBe(0);
    // Decisão 0069: antes da recontagem do envelope, nem o alerta à gerência (com a diferença) nem a conferência (código e
    // banco). Os sócios, que veem tudo, recebem o alerta na hora (H12).
    const alertaDaDiferenca = async () =>
      (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(sessaoId)} ORDER BY id`.execute(db)).rows;
    expect(await alertaDaDiferenca()).toEqual([{ para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 20,00/) }]);
    expect((await listarFechamentos(db, gerente, { situacao: "para_conferir" })).find((f) => f.sessaoId === sessaoId)).toMatchObject({
      esperadoCentavos: null,
      contadoCentavos: null,
      diferencaCentavos: null,
      situacao: "esperando_recontagem",
    });
    expect((await erroDe(conferirFechamento(db, gerente, { sessaoId, justificativa: "Conferido às cegas" }))).message).toMatch(/Reconte antes/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${sessaoId}, false, 'Às cegas', ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/Reconte antes/);
    await recontarTudo(sessaoId);
    const pendentes = await listarFechamentos(db, gerente, { situacao: "para_conferir" });
    expect(pendentes.find((f) => f.sessaoId === sessaoId)).toMatchObject({ diferencaCentavos: -2000, situacao: "para_conferir" });
    const alerta = (
      await sql<{ natureza: string; prioridade: string; para_cargos: string[]; texto: string }>`
        SELECT natureza, prioridade, para_cargos, texto FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(sessaoId)} ORDER BY id`.execute(db)
    ).rows;
    // Depois da recontagem, a gerência e o administrador (os sócios já tinham recebido na hora).
    expect(alerta).toEqual([
      { natureza: "alerta", prioridade: "urgente", para_cargos: ["gerente_geral", "dono"], texto: expect.stringMatching(/falta de R\$ 20,00/) },
      { natureza: "alerta", prioridade: "urgente", para_cargos: ["gerente", "administrador"], texto: expect.stringMatching(/falta de R\$ 20,00/) },
    ]);
    // Chega à caixa de avisos do gerente (no turno ou não).
    expect((await caixaDeAvisos(db, gerente)).some((a) => a.natureza === "alerta" && a.texto.includes("falta de R$ 20,00"))).toBe(true);

    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).podeConferir).toBe(true);
    expect((await erroDe(conferirFechamento(db, gerente, { sessaoId, justificativa: " " }))).codigo).toBe("dados_invalidos");
    const dados = { sessaoId, justificativa: "Troco dado a mais, conferido na câmera" };
    const [a, b] = await Promise.all([conferirFechamento(db, gerente, dados), conferirFechamento(db, gerente, dados)]);
    expect(a.situacao).toBe("conferido_pelo_gerente");
    expect(b.conferencia).toMatchObject({ automatica: false, justificativa: dados.justificativa, por: expect.any(String) });
    expect(await eventos(sessaoId)).toBe(1);
    expect((await erroDe(conferirFechamento(db, gerente, { sessaoId, justificativa: "Outra coisa" }))).codigo).toBe("conflito");
    expect((await listarFechamentos(db, gerente, { situacao: "para_conferir" })).some((f) => f.sessaoId === sessaoId)).toBe(false);
  });

  it("a tolerância é do gerente: com R$ 0,00, um centavo já espera a conferência", async () => {
    const antes = await lerAjustesDoCaixa(db, gerente);
    try {
      const aj = await salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: antes.limiteGavetaCentavos, toleranciaCentavos: 0, checklist: antes.checklist });
      expect(aj.toleranciaCentavos).toBe(0);
      // Os sócios e o administrador ficam sabendo da mudança (decisão 0041).
      const aviso = (await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.tolerancia' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
      expect(aviso).toEqual({ para_cargos: ["dono", "gerente_geral", "administrador"], texto: expect.stringMatching(/para R\$ 0,00/) });
      // Salvar sem dizer a tolerância mantém a atual.
      expect((await salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: antes.limiteGavetaCentavos, checklist: antes.checklist })).toleranciaCentavos).toBe(0);
      const { ator, sessaoId } = await caixaAberto();
      await fecharCaixa(db, ator, { contado: { "5000": 2, "1": 1 }, deixado: {}, envelope: env(), chave: ch() });
      await recontarTudo(sessaoId);
      expect((await relatorioDoFechamento(db, gerente, { sessaoId })).situacao).toBe("para_conferir");
    } finally {
      await salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: antes.limiteGavetaCentavos, toleranciaCentavos: antes.toleranciaCentavos, checklist: antes.checklist });
    }
  });
});

describe("quem vê e quem confere", () => {
  it("caixa e supervisor não veem; financeiro vê e não confere; o banco recusa o operador conferindo o próprio", async () => {
    const { ator, sessaoId } = await caixaAberto();
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, envelope: env(), chave: ch() });
    const supervisor = await atorDoCargo(db, "supervisor", sup.login);
    for (const quem of [ator, supervisor, atendente]) {
      expect((await erroDe(listarFechamentos(db, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(relatorioDoFechamento(db, quem, { sessaoId }))).codigo).toBe("sem_permissao");
      expect((await erroDe(conferirFechamento(db, quem, { sessaoId, justificativa: "Conferido" }))).codigo).toBe("sem_permissao");
    }
    const financeiro = await atorDoCargo(db, "financeiro");
    const r = await relatorioDoFechamento(db, financeiro, { sessaoId });
    expect(r.situacao).toBe("para_conferir");
    expect(r.podeConferir).toBe(false);
    expect((await erroDe(conferirFechamento(db, financeiro, { sessaoId, justificativa: "Conferido" }))).codigo).toBe("sem_permissao");
    // O banco segura: o operador não confere o próprio, e "automática" acima da tolerância não entra.
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por) VALUES (${sessaoId}, false, 'Eu mesmo', ${ator.usuarioId})`.execute(db)).rejects.toThrow(/próprio fechamento/);
    await expect(sql`INSERT INTO caixa_conferencia (sessao_id, automatica) VALUES (${sessaoId}, true)`.execute(db)).rejects.toThrow(/acima da tolerância/);
    expect((await erroDe(relatorioDoFechamento(db, gerente, { sessaoId: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(listarFechamentos(db, gerente, { situacao: "x" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(listarFechamentos(db, gerente, { dia: "2026-02-30" }))).codigo).toBe("dados_invalidos");
    expect(await listarFechamentos(db, gerente, { dia: "2026-02-28" })).toEqual([]);
    expect((await erroDe(conferirFechamento(db, gerente, { sessaoId, justificativa: "😀😀" }))).codigo).toBe("dados_invalidos");
  });

  it("nada se apaga nem muda: apuração e conferência", async () => {
    const { ator, sessaoId } = await caixaAberto();
    await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() });
    await recontarTudo(sessaoId);
    await expect(sql`UPDATE caixa_apuracao SET diferenca_centavos = 0 WHERE sessao_id = ${sessaoId}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM caixa_conferencia WHERE sessao_id = ${sessaoId}`.execute(db)).rejects.toThrow();
  });
});

describe("cofre e envelopes (parte 2)", () => {
  it("fechar com dinheiro para o cofre pede o número do envelope", async () => {
    const { ator } = await caixaAberto();
    expect((await erroDe(fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: { "5000": 1 }, chave: ch() }))).message).toMatch(/número do envelope/);
  });

  it("o gerente reconta às cegas: exato confere, diferença pede observação e alerta, sumido também", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const [envSangria, envFecha] = [env(), env()];
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, envelope: envSangria, chave: ch() });
    // Fundo 100 - 30 = 70; conta 70, deixa 20: envelope de 50.
    await fecharCaixa(db, ator, { contado: { "5000": 1, "1000": 2 }, deixado: { "1000": 2 }, envelope: envFecha, chave: ch() });
    const pendentes = await listarEnvelopes(db, gerente);
    const doCaixa = pendentes.filter((e) => e.sessaoId === sessaoId);
    expect(doCaixa.map((e) => [e.numero, e.origem])).toEqual([[envSangria, "sangria"], [envFecha, "fechamento"]]);
    // Às cegas: a lista não traz o valor (campo por campo: um id deste banco compartilhado pode ser 3000 por acaso).
    // A forma (sem o declarado, que é só dos sócios) e, campo por campo, nenhum dos valores.
    for (const e of doCaixa) expect(Object.keys(e).sort()).toEqual(["em", "id", "numero", "operador", "origem", "recontagem", "sessaoId", "terminal"]);
    expect(doCaixa.map((e) => e.recontagem)).toEqual([null, null]);
    expect(valoresNaResposta(doCaixa, [3000, 5000], { semChaveCentavos: true })).toEqual([]);
    const [sang, fecha] = doCaixa;
    // O operador não reconta o próprio (nem tem a ação); o financeiro vê e não reconta.
    expect((await erroDe(recontarEnvelope(db, ator, { envelopeId: fecha!.id, encontrado: true, contado: { "5000": 1 } }))).codigo).toBe("sem_permissao");
    const financeiro = await atorDoCargo(db, "financeiro");
    expect((await listarEnvelopes(db, financeiro)).some((e) => e.id === fecha!.id)).toBe(true);
    expect((await erroDe(recontarEnvelope(db, financeiro, { envelopeId: fecha!.id, encontrado: true, contado: { "5000": 1 } }))).codigo).toBe("sem_permissao");
    // Exato: confere, sem alerta. Decisão 0069 (H8): com a sangria ainda no cofre, o resultado sai sem os números.
    const ok = await recontarEnvelope(db, gerente, { envelopeId: fecha!.id, encontrado: true, contado: { "5000": 1 } });
    expect(ok.recontagem).toMatchObject({ encontrado: true, declaradoCentavos: null, contadoCentavos: null, diferencaCentavos: null });
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId: fecha!.id, encontrado: true, contado: { "5000": 1 } }))).codigo).toBe("conflito");
    // Diferença: sem observação, recusa sem dizer o valor; depois de 2 tentativas, só com observação (mesmo batendo).
    const e1 = await erroDe(recontarEnvelope(db, gerente, { envelopeId: sang!.id, encontrado: true, contado: { "2000": 1 } }));
    expect(e1.message).toMatch(/não bate/);
    expect(e1.message).not.toMatch(/R\$/);
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId: sang!.id, encontrado: true, contado: { "1000": 1 } }))).message).toMatch(/Escreva a observação/);
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId: sang!.id, encontrado: true, contado: { "2000": 1, "1000": 1 } }))).message).toMatch(/Escreva a observação/);
    const dif = await recontarEnvelope(db, gerente, { envelopeId: sang!.id, encontrado: true, contado: { "2000": 1 }, observacao: "Contado duas vezes, faltam 10" });
    // O último do caixa: agora os números aparecem.
    expect(dif.recontagem).toMatchObject({ diferencaCentavos: -1000, observacao: "Contado duas vezes, faltam 10" });
    expect((await listarEnvelopes(db, gerente, { situacao: "todos" })).find((e) => e.id === fecha!.id)!.recontagem).toMatchObject({ declaradoCentavos: 5000, contadoCentavos: 5000, diferencaCentavos: 0 });
    const alertas = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.envelope' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows;
    expect(alertas).toEqual([{ texto: expect.stringMatching(/falta de R\$ 10,00/) }]);
    // O relatório do fechamento mostra os envelopes com declarado e recontagem.
    const r = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(r.envelopes).toEqual([
      expect.objectContaining({ numero: envSangria, declaradoCentavos: 3000, recontagem: expect.objectContaining({ diferencaCentavos: -1000 }) }),
      expect.objectContaining({ numero: envFecha, declaradoCentavos: 5000, recontagem: expect.objectContaining({ diferencaCentavos: 0 }) }),
    ]);
    expect((await listarEnvelopes(db, gerente)).some((e) => e.sessaoId === sessaoId)).toBe(false);
  });

  it("recontagem cega no relatório (layout parte 7): envelope para recontar sem número nem valor; depois da recontagem, tudo", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const [s1, s2, fe] = [env(), env(), env()];
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre 1", autorizacao: sup, envelope: s1, chave: ch() });
    await lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 1000, motivo: "Troco", autorizacao: sup, chave: ch() });
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre 2", autorizacao: sup, envelope: s2, chave: ch() });
    // 100 - 20 + 10 - 30 = 60; deixa 10 de troco: envelope do fechamento de 50.
    await fecharCaixa(db, ator, { contado: { "5000": 1, "1000": 1 }, deixado: { "1000": 1 }, envelope: fe, chave: ch() });
    const antes = await relatorioDoFechamento(db, gerente, { sessaoId });
    // Para recontar: a sangria não traz o número nem o valor, e o envelope não traz o declarado. Decisão 0069 (H8): o
    // suprimento também vem sem o valor (entra na conta que daria o envelope).
    expect(antes.movimentos.map((m) => [m.tipo, m.valorCentavos, m.envelope, m.paraRecontar])).toEqual([
      ["sangria", null, null, true],
      ["suprimento", null, null, false],
      ["sangria", null, null, true],
    ]);
    expect(antes.envelopes.map((e) => [e.numero, e.origem, e.declaradoCentavos, e.recontagem])).toEqual([
      [s1, "sangria", null, null],
      [s2, "sangria", null, null],
      [fe, "fechamento", null, null],
    ]);
    // Nada na resposta liga um número de envelope a um valor. Decisão 0069: os totais da gaveta também esperam (com eles
    // dava para deduzir: contado menos o troco é o envelope do fechamento; o esperado desconta as sangrias).
    // Campo por campo, não no texto inteiro: um id (do caixa, da sessão, do movimento) pode ser 2000 ou 13000 por acaso.
    expect(valoresNaResposta(antes.movimentos, [2000, 3000])).toEqual([]);
    expect(valoresNaResposta(antes.envelopes, [2000, 3000, 5000])).toEqual([]);
    expect(antes).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, diferencaCentavos: null, contadoDetalhe: null, situacao: "esperando_recontagem" });
    // A leitura continua com a mesma permissão: o caixa e o supervisor não leem o relatório.
    for (const quem of [ator, await atorDoCargo(db, "supervisor")]) expect((await erroDe(relatorioDoFechamento(db, quem, { sessaoId }))).codigo).toBe("sem_permissao");
    // No cofre, os mesmos envelopes seguem sem valor antes da recontagem.
    const doCaixa = (await listarEnvelopes(db, gerente)).filter((e) => e.sessaoId === sessaoId);
    expect(doCaixa.map((e) => e.numero)).toEqual([s1, s2, fe]);
    for (const e of doCaixa) expect(Object.keys(e).sort()).toEqual(["em", "id", "numero", "operador", "origem", "recontagem", "sessaoId", "terminal"]);
    expect(doCaixa.map((e) => e.recontagem)).toEqual([null, null, null]);
    expect(valoresNaResposta(doCaixa, [2000, 3000, 5000], { semChaveCentavos: true })).toEqual([]);
    // Recontados s1 e o do fechamento: o relatório passa a trazer o número de s1, mas, com s2 ainda no cofre, nenhum valor
    // (decisão 0069, H8: um envelope recontado revelaria o outro pela conta).
    const id = (n: string) => doCaixa.find((e) => e.numero === n)!.id;
    await recontarEnvelope(db, gerente, { envelopeId: id(s1), encontrado: true, contado: { "2000": 1 } });
    await recontarEnvelope(db, gerente, { envelopeId: id(fe), encontrado: true, contado: { "5000": 1 } });
    const depois = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(depois.movimentos.map((m) => [m.tipo, m.valorCentavos, m.envelope, m.paraRecontar])).toEqual([
      ["sangria", null, s1, false],
      ["suprimento", null, null, false],
      ["sangria", null, null, true],
    ]);
    expect(depois.envelopes.map((e) => [e.numero, e.declaradoCentavos, e.recontagem?.diferencaCentavos ?? null])).toEqual([
      [s1, null, null],
      [s2, null, null],
      [fe, null, null],
    ]);
    // Um envelope ainda no cofre basta para os totais continuarem escondidos.
    expect(depois).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, diferencaCentavos: null, situacao: "esperando_recontagem" });
    // O último recontado: os totais voltam e o sistema confere sozinho (sem diferença).
    await recontarEnvelope(db, gerente, { envelopeId: id(s2), encontrado: true, contado: { "2000": 1, "1000": 1 } });
    const fim = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(fim).toMatchObject({ esperadoCentavos: 6000, contadoCentavos: 6000, diferencaCentavos: 0, situacao: "conferido", esperandoRecontagem: false });
    expect(fim.movimentos.map((m) => [m.tipo, m.valorCentavos, m.envelope])).toEqual([
      ["sangria", 2000, s1],
      ["suprimento", 1000, null],
      ["sangria", 3000, s2],
    ]);
    expect(fim.envelopes.map((e) => [e.numero, e.declaradoCentavos, e.recontagem?.diferencaCentavos ?? null])).toEqual([
      [s1, 2000, 0],
      [s2, 3000, 0],
      [fe, 5000, 0],
    ]);
  });

  it("envelope não encontrado pede observação e alerta; o banco segura o operador e a conta errada", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const numero = env();
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 2500, motivo: "Cofre", autorizacao: sup, envelope: numero, chave: ch() });
    const envelopeId = (await listarEnvelopes(db, gerente)).find((e) => e.numero === numero)!.id;
    await expect(sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, observacao, por)
      VALUES (${envelopeId}, true, 2500, '{}', 0, null, ${ator.usuarioId})`.execute(db)).rejects.toThrow(/próprio envelope/);
    await expect(sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, observacao, por)
      VALUES (${envelopeId}, true, 2500, '{}', 1, 'x x x', ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/não confere/);
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId, encontrado: false, contado: {} }))).codigo).toBe("dados_invalidos");
    const r = await recontarEnvelope(db, gerente, { envelopeId, encontrado: false, contado: { "5000": 3 }, observacao: "Não estava no cofre" });
    // Decisão 0069: o caixa ainda está aberto (cego para quem não é sócio): o resultado sai sem os números.
    expect(r.recontagem).toMatchObject({ encontrado: false, contadoCentavos: null, diferencaCentavos: null });
    const doSocio = (await listarEnvelopes(db, await atorDoCargo(db, "gerente_geral"), { situacao: "todos" })).find((e) => e.id === envelopeId)!;
    expect(doSocio.recontagem).toMatchObject({ encontrado: false, contadoCentavos: 0, diferencaCentavos: -2500 });
    const a = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.envelope' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows;
    expect(a).toEqual([{ texto: expect.stringMatching(/não foi encontrado/) }]);
    expect((await erroDe(listarEnvelopes(db, ator))).codigo).toBe("sem_permissao");
  });
});

describe("cofre: achados da revisão da parte 2", () => {
  it("resposta perdida: repetir a sangria com o mesmo envelope não lança de novo; outro valor ou outra chave com outro envelope é recusado", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const numero = env();
    const d = { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", autorizacao: sup, envelope: numero };
    await lancarMovimentoDoCaixa(db, ator, { ...d, chave: ch() });
    // A tela trocou a chave depois do erro de rede e o operador lançou de novo com o mesmo envelope.
    await lancarMovimentoDoCaixa(db, ator, { ...d, chave: ch() });
    const n = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_movimento WHERE sessao_id = ${sessaoId}`.execute(db)).rows[0]!.n;
    expect(n).toBe("1");
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { ...d, valorCentavos: 2001, chave: ch() }))).message).toMatch(/Confira a lista de sangrias/);
    // A mesma chave com outro envelope (a resposta se perdeu e a pessoa trocou o envelope): o anterior já entrou, nada entra de
    // novo (revisão do PR 732; antes só dizia "Chave já usada.").
    const k = ch();
    await lancarMovimentoDoCaixa(db, ator, { ...d, envelope: env(), chave: k });
    const antes = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_movimento WHERE sessao_id = ${sessaoId}`.execute(db)).rows[0]!.n;
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { ...d, envelope: env(), chave: k }))).message).toMatch(/já tinha entrado, com outro valor, motivo ou envelope/);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_movimento WHERE sessao_id = ${sessaoId}`.execute(db)).rows[0]!.n).toBe(antes);
  });

  it("dois caixas com o mesmo número ao mesmo tempo: um só entra", async () => {
    const [a, b] = [await caixaAberto(), await caixaAberto()];
    const numero = env();
    const r = await Promise.allSettled([a, b].map((c) => lancarMovimentoDoCaixa(db, c.ator, { tipo: "sangria", valorCentavos: 1000, motivo: "Cofre", autorizacao: sup, envelope: numero, chave: ch() })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("teto da sangria: 10 vezes o limite da gaveta, sem depender do esperado; o fechamento continua possível", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const teto = (await lerAjustesDoCaixa(db, gerente)).limiteGavetaCentavos * 10;
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: teto + 1, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() }))).message).toMatch(/10 vezes o limite/);
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: teto, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() });
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: teto, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() });
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, chave: ch() });
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).esperadoCentavos).toBeNull();
    await recontarTudo(sessaoId);
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).esperadoCentavos).toBe(10000 - 2 * teto);
    // O alerta de sangria além do esperado não traz o valor.
    const textos = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.sangria_alem' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows;
    expect(textos.length).toBeGreaterThan(0);
    for (const t of textos) expect(t.texto).not.toMatch(/R\$/);
  });

  it("quem autorizou a sangria não reconta o envelope (código e banco); duas recontagens juntas viram uma", async () => {
    const { ator } = await caixaAberto();
    const numero = env();
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 1500, motivo: "Cofre", autorizacao: { login: "gerente", senha: SENHA_DE_TESTE }, envelope: numero, chave: ch() });
    const envelopeId = (await listarEnvelopes(db, gerente)).find((e) => e.numero === numero)!.id;
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId, encontrado: true, contado: { "1000": 1, "500": 1 } }))).message).toMatch(/Quem autorizou/);
    await expect(sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
      VALUES (${envelopeId}, true, 1500, '{}', 0, ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/autorizou a sangria/);
    // Outro gerente da loja reconta; duas vezes ao mesmo tempo, uma só grava.
    const login = `fech.ger.${sufixo}.${++n}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Outro gerente ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const dono = await atorDoCargo(db, "administrador");
    const r = await Promise.allSettled([1, 2].map(() => recontarEnvelope(db, dono, { envelopeId, encontrado: true, contado: { "1000": 1, "500": 1 } })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as Error).message).toMatch(/já foi recontado/);
  });
});

describe("parte 4: surpresa, passagem, pendência e estorno de quitação", () => {
  it("contagem surpresa: o servidor grava o início; o gerente vê a diferença; o operador não faz a do próprio", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const contar = async (contado: Record<string, number>) =>
      contagemSurpresa(db, gerente, { inicioId: (await iniciarContagemSurpresa(db, gerente, { sessaoId })).inicioId, contado });
    expect((await caixasAbertos(db, gerente)).some((c) => c.sessaoId === sessaoId)).toBe(true);
    expect((await erroDe(caixasAbertos(db, ator))).codigo).toBe("sem_permissao");
    expect((await erroDe(iniciarContagemSurpresa(db, ator, { sessaoId }))).codigo).toBe("sem_permissao");
    expect(await contar({ "5000": 2 })).toMatchObject({ esperadoCentavos: 10000, diferencaCentavos: 0 });
    const { inicioId } = await iniciarContagemSurpresa(db, gerente, { sessaoId });
    const falta = await contagemSurpresa(db, gerente, { inicioId, contado: { "5000": 1 } });
    expect(falta.diferencaCentavos).toBe(-5000);
    // Reenvio (também ao mesmo tempo): a mesma contagem, sem gravar nem alertar de novo.
    const r = await Promise.all([contagemSurpresa(db, gerente, { inicioId, contado: { "5000": 1 } }), contagemSurpresa(db, gerente, { inicioId, contado: { "5000": 1 } })]);
    expect(r).toEqual([falta, falta]);
    // Decisão 0069: um alerta com o valor para os sócios e um sem o valor para gerência e administrador.
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE tipo = 'caixa.surpresa' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows[0]!.n).toBe("2");
    // O início é do servidor: o banco recusa um início que não é o gravado (forjado ou de outra pessoa).
    const outro = await iniciarContagemSurpresa(db, gerente, { sessaoId });
    await expect(sql`INSERT INTO caixa_contagem_surpresa (sessao_id, contado_centavos, contado_detalhe, esperado_centavos, diferenca_centavos, inicio_id, inicio, por)
      VALUES (${sessaoId}, 0, '{}', 0, 0, ${outro.inicioId}, clock_timestamp() - interval '10 minutes', ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/Início da contagem inválido/);
    const supervisor = await atorDoCargo(db, "supervisor", sup.login);
    expect((await erroDe(contagemSurpresa(db, supervisor, { inicioId: outro.inicioId, contado: {} }))).codigo).toBe("sem_permissao");
    // O esperado é o do início: o que o caixa recebe enquanto o gerente conta não entra.
    const pedidoId = await pedidoEnviado(3000);
    await receberPagamento(db, ator, { pedidoId, forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 3000, chave: ch() });
    expect((await contagemSurpresa(db, gerente, { inicioId: outro.inicioId, contado: { "5000": 2 } })).diferencaCentavos).toBe(0);
    // Aberta há mais de 30 minutos: recomeçar.
    const velho = (await sql<{ id: number }>`INSERT INTO caixa_contagem_surpresa_inicio (sessao_id, por, em) VALUES (${sessaoId}, ${gerente.usuarioId}, clock_timestamp() - interval '31 minutes') RETURNING id`.execute(db)).rows[0]!.id;
    expect((await erroDe(contagemSurpresa(db, gerente, { inicioId: velho, contado: {} }))).message).toMatch(/mais de 30 minutos/);
    await fecharCaixa(db, ator, { contado: { "5000": 2, "1000": 3 }, deixado: { "5000": 2, "1000": 3 }, chave: ch() });
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).surpresas.map((x) => x.diferencaCentavos)).toEqual([0, -5000, 0]);
    expect((await erroDe(iniciarContagemSurpresa(db, gerente, { sessaoId }))).message).toMatch(/já foi fechado/);
  });

  it("passagem de caixa: todo o dinheiro fica; o próximo abre contando o mesmo, sem motivo", async () => {
    const login = `fech.pass.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Passa ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const a = await atorDoCargo(db, "caixa", login);
    const t = (await criarTerminal(db, gerente, { nome: `Pass ${sufixo}` })).id;
    await abrirCaixa(db, a, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
    expect((await erroDe(fecharCaixa(db, a, { contado: { "5000": 2 }, deixado: { "5000": 1 }, envelope: env(), passagem: true, chave: ch() }))).message).toMatch(/passagem/);
    await fecharCaixa(db, a, { contado: { "5000": 2 }, deixado: { "5000": 2 }, passagem: true, chave: ch() });
    const { ator: b } = await (async () => {
      const l = `fech.pass2.${sufixo}`;
      await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Passa2 ${sufixo}`, login: l, senha: SENHA_DE_TESTE, cargo: "caixa" });
      return { ator: await atorDoCargo(db, "caixa", l) };
    })();
    const s = await abrirCaixa(db, b, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, b)).checklist, chave: ch() });
    expect(s.sessao).not.toBeNull();
  });

  it("conta pela metade no caixa: não fecha sem a pendência; com ela, fica registrada e o gerente é alertado", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const pedidoId = await pedidoEnviado(3000);
    await receberPagamento(db, ator, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() });
    expect((await erroDe(fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() }))).message).toMatch(new RegExp(`pela metade.*comanda ${pedidoId}`));
    await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: { "5000": 2 }, pendencia: "Cliente volta amanhã para pagar o resto", chave: ch() });
    const r = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(r.pendencia).toEqual({ pedidos: [pedidoId], motivo: "Cliente volta amanhã para pagar o resto" });
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE tipo = 'caixa.pendencia' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows[0]!.n).toBe("1");
  });

  it("estorno de quitação: com autorização, no mesmo caixa; o saldo volta e o dinheiro sai da gaveta; uma vez só", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const funcionario = await atorDoCargo(db, "atendente");
    const q = (
      await sql<{ id: number }>`INSERT INTO funcionario_conta_quitacao (funcionario_id, sessao_id, forma, valor_centavos, recebido_centavos, chave, por)
        VALUES (${funcionario.usuarioId}, ${sessaoId}, 'dinheiro', 2000, 2000, ${ch()}, ${ator.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    const saldoAntes = await saldoDoFuncionario(db, funcionario.usuarioId);
    expect(await dinheiroEsperado(db, sessaoId)).toBe(12000);
    expect((await quitacoesDoMeuCaixa(db, ator)).map((x) => [x.id, x.estornada])).toEqual([[q, false]]);
    expect((await erroDe(estornarQuitacao(db, ator, { quitacaoId: q, motivo: "Lançada errada", autorizacao: { login: ator.login, senha: SENHA_DE_TESTE } }))).message).toMatch(/outra pessoa/);
    const r = await estornarQuitacao(db, ator, { quitacaoId: q, motivo: "Lançada errada", autorizacao: sup });
    expect(r[0]!.estornada).toBe(true);
    expect(await saldoDoFuncionario(db, funcionario.usuarioId)).toBe(saldoAntes + 2000);
    expect(await dinheiroEsperado(db, sessaoId)).toBe(10000);
    expect((await erroDe(estornarQuitacao(db, ator, { quitacaoId: q, motivo: "De novo", autorizacao: sup }))).message).toMatch(/já foi estornada/);
    const outro = await caixaAberto();
    expect((await erroDe(estornarQuitacao(db, outro.ator, { quitacaoId: q, motivo: "Outro caixa", autorizacao: sup }))).codigo).toBe("nao_encontrado");
    await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
    const rel = await relatorioDoFechamento(db, gerente, { sessaoId });
    expect(rel).toMatchObject({ esperadoCentavos: 10000, diferencaCentavos: 0 });
    expect(rel.estornosDeQuitacao).toEqual([expect.objectContaining({ forma: "dinheiro", centavos: 2000, motivo: "Lançada errada" })]);
  });
});

describe("parte 4: bloqueio e resumo do dia", () => {
  it("desbloquear pede a senha do próprio operador", async () => {
    const { ator } = await caixaAberto();
    expect((await erroDe(desbloquearCaixa(db, ator, { senha: "errada-123456" }))).message).toMatch(/Senha incorreta/);
    expect(await desbloquearCaixa(db, ator, { senha: SENHA_DE_TESTE })).toEqual({ ok: true });
    expect((await erroDe(desbloquearCaixa(db, atendente, { senha: SENHA_DE_TESTE }))).codigo).toBe("sem_permissao");
  });

  it("resumo do dia soma o recebido por forma; o worker manda uma vez por dia e loja", async () => {
    // O sócio vê tudo (decisão 0069): as contas do resumo com ele; o gerente, com envelope do dia no cofre, não vê o dinheiro.
    const socio = await atorDoCargo(db, "gerente_geral");
    const antes = await resumoDoDia(db, socio, {});
    const { ator } = await caixaAberto();
    const pedidoId = await pedidoEnviado(1700);
    await receberPagamento(db, ator, { pedidoId, forma: "pix", valorCentavos: 1700, chave: ch() });
    const depois = await resumoDoDia(db, socio, {});
    expect(depois.recebidoCentavos! - antes.recebidoCentavos!).toBe(1700);
    // Estornado sai do recebido.
    const outro = await pedidoEnviado(900);
    const pg = await receberPagamento(db, ator, { pedidoId: outro, forma: "dinheiro", valorCentavos: 900, recebidoCentavos: 900, chave: ch() });
    await estornarPagamento(db, ator, { pagamentoId: pg.pagamentos[0]!.id, motivo: "Errado", autorizacao: sup });
    const fim = await resumoDoDia(db, socio, {});
    expect(fim.recebidoCentavos! - antes.recebidoCentavos!).toBe(1700);
    expect(fim.estornadoCentavos! - antes.estornadoCentavos!).toBe(900);
    // Este arquivo deixa envelopes no cofre hoje: para o gerente, o dinheiro em espécie, o total e o estornado esperam.
    const doGerente = await resumoDoDia(db, gerente, {});
    expect(doGerente).toMatchObject({ recebidoCentavos: null, estornadoCentavos: null, diferencaCentavos: null });
    expect(doGerente.recebido.filter((x) => x.forma === "dinheiro").every((x) => x.centavos === null)).toBe(true);
    expect(doGerente.recebido.find((x) => x.forma === "pix")?.centavos).toBe(fim.recebido.find((x) => x.forma === "pix")?.centavos);
    expect((await erroDe(resumoDoDia(db, gerente, { dia: "2026-02-30" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(resumoDoDia(db, ator, {}))).codigo).toBe("sem_permissao");
    await enviarResumosDoDia(db);
    expect(await enviarResumosDoDia(db)).toBe(0);
    // Uma vez por dia e loja: com caixa cego, um alerta completo para os sócios e um sem o dinheiro para gerência e administrador.
    const alertas = (
      await sql<{ para_cargos: string[]; texto: string }>`SELECT para_cargos, texto FROM aviso WHERE tipo = 'caixa.resumo_do_dia' AND dados->>'dia' = ${fim.dia} AND unidade_id = ${gerente.unidadeId} ORDER BY id`.execute(db)
    ).rows;
    expect(alertas.map((x) => x.para_cargos)).toEqual([["gerente_geral", "dono"], ["gerente", "administrador"]]);
    expect(alertas[0]!.texto).toMatch(/recebido R\$/);
    expect(alertas[1]!.texto).toMatch(/recebido depois da recontagem dos envelopes/);
  });
});
